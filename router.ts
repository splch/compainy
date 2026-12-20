// pi -e ./router.ts --model compainy/auto --compainy-config ./compainy.example.json
// NODE_DEBUG=compainy traces routing decisions.
// Use only for public sessions. Pi shares history and tools across providers.
import { readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { debuglog } from "node:util"
import type { ExtensionAPI, ExtensionContext, ModelRegistry, ModelRouteRequest } from "@earendil-works/pi-coding-agent"

const trace = debuglog("compainy")
const roles = ["ask", "build", "review"] as const
const levels = ["off", "low", "medium", "high"] as const

type Role = typeof roles[number]
type State = { role: Role, key: string }
type Config = { routes: Record<Role | "direct", string[]>, classifier?: string }
type Request = ModelRouteRequest<State>
type Model = Request["model"]
const id = (m: Model) => `${m.provider}/${m.id}`

function validId(value: unknown) {
  return typeof value === "string" && /^[^/\s]+\/\S+$/.test(value) && value !== "compainy/auto"
}

function readConfig(path: string): Config {
  const { routes, classifier } = JSON.parse(readFileSync(path, "utf8")) ?? {}
  for (const role of roles) {
    const list = routes?.[role]
    if (!Array.isArray(list) || !list.length || !list.every(validId)) {
      throw Error(`routes.${role} must be a nonempty array of provider/model IDs`)
    }
  }
  if (classifier !== undefined && !validId(classifier)) throw Error("classifier must be a provider/model ID")
  routes.direct = [...new Set(roles.flatMap(role => routes[role]))]
  return { routes, classifier }
}

function configLoader(pi: ExtensionAPI) {
  let cache: { stamp: string, config: Config } | undefined
  return (ctx: ExtensionContext) => {
    const override = pi.getFlag("compainy-config") ?? process.env.COMPAINY_CONFIG
    const agentDir = process.env.PI_CODING_AGENT_DIR || "~/.pi/agent"
    const file = typeof override === "string" ? override : join(agentDir, "compainy.json")
    let path = file.startsWith("~/") ? join(homedir(), file.slice(2)) : resolve(ctx.cwd, file)
    try {
      let stat
      if (override === undefined && ctx.isProjectTrusted()) {
        const local = join(ctx.cwd, ".pi", "compainy.json")
        stat = statSync(local, { bigint: true, throwIfNoEntry: false })
        if (stat) path = local
      }
      const { ino, mtimeNs } = stat ?? statSync(path, { bigint: true })
      const stamp = `${path}:${ino}:${mtimeNs}`
      if (cache?.stamp !== stamp) cache = { stamp, config: readConfig(path) }
      return cache.config
    } catch (error) {
      const detail = error instanceof SyntaxError ? "Invalid JSON" : error instanceof Error ? error.message : error
      throw Error(`Cannot load ${path}: ${detail}. See compainy.example.json`)
    }
  }
}

const questions = {
  role: {
    type: "choice",
    instructions: "Match the latest prompt to a role. Use history only to resolve references.",
    criteria: {
      ask: "Chat, answer questions, explain, research, or plan.",
      build: "Write code, edit files, test, or run commands.",
      review: "Review changes or find bugs.",
    } satisfies Record<Role, string>,
  },
  effort: {
    type: "choice",
    instructions: "How much reasoning does this prompt need?",
    criteria: {
      low: "Simple lookup, explanation, or mechanical change.",
      medium: "Routine multistep work, implementation, or review.",
      high: "Difficult debugging, design, complex reasoning, or high-stakes changes.",
    },
  },
} as const

const followUp = /^(yes|yep|ok(?:ay)?|sure|continue|proceed|go (ahead|on)|do (it|that)|keep going|next|again)( please)?[.!?]*$/i
const providerBlocked = /\b(401|402|403|429|503|529)\b|rate[ _-]?limit|quota|overload|capacity|unauthorized|insufficient credits/i

// Return null to keep prior effort or undefined to use the user's limit.
async function classify({ reason, messages, signal, state }: Request, models: ModelRegistry, classifier?: string) {
  if (reason !== "user") return null
  const turns = messages.filter(m => m.role === "user")
  function text(index: number) {
    const content = turns.at(index)?.content ?? ""
    if (typeof content === "string") return content.trim()
    return content.filter(b => b.type === "text").map(b => b.text).join("\n").trim()
  }
  const prompt = text(-1)
  if (!prompt || (state && followUp.test(prompt))) return null
  if (!classifier) return

  const [provider, ...name] = classifier.split("/")
  const model = models.findOfType("classifier", provider, name.join("/"))
  if (!model) return

  // Omit tool arguments and output.
  const tools = messages.filter(m => m.role === "toolResult").slice(-4)
    .map(m => m.isError ? `${m.toolName}:error` : m.toolName)
  const input = {
    ...(state && { previousRole: state.role, prior: text(-2).slice(-300), tools }),
    turns: turns.length,
    prompt: prompt.length > 16_000 ? prompt.slice(0, 12_000) + "…" + prompt.slice(-3_999) : prompt,
  }
  const { answers, stopReason } = await models.classify(model, { state: input, questions }, { signal })
  const { role, effort } = answers
  if (stopReason !== "stop" || role?.type !== "choice" || !Object.hasOwn(questions.role.criteria, role.choice)) return
  const validEffort = effort?.type === "choice" && Object.hasOwn(questions.effort.criteria, effort.choice)
  return { role: role.choice as Role, probabilities: role.probabilities, effort: validEffort ? effort.choice : undefined }
}

// At 32k cached tokens, switching roles takes a 20-point lead.
function cacheMargin({ previous, messages }: Request) {
  const last = messages.findLast(m => m.role === "assistant")
  if (!previous || !last || last.stopReason === "error" || last.stopReason === "aborted") return 0
  const ttl = previous.model.promptCache?.short ?? 300
  if (Date.now() - last.timestamp >= ttl * 1000) return 0
  const cached = last.usage.cacheRead + last.usage.cacheWrite
  return 0.2 * Math.min(1, cached / 32_000)
}

export default function (pi: ExtensionAPI) {
  pi.registerFlag("compainy-config", { type: "string", description: "Path to compainy.json" })
  const loadConfig = configLoader(pi)
  const blockedUntil = new Map<string, number>()
  const healthy = (key: string) => (blockedUntil.get(key) ?? 0) <= Date.now()
  function coolDown(key: string, error = "") {
    if (!providerBlocked.test(error)) return false
    blockedUntil.set(key, Date.now() + 60_000)
    return true
  }

  // Catch failures Pi won't retry, such as exhausted credits.
  pi.on("message_end", ({ message: m }) => {
    if (m.role !== "assistant") return
    const key = `${m.provider}/${m.model}`
    if (m.stopReason === "error") coolDown(key, m.errorMessage)
    if (m.stopReason === "stop" || m.stopReason === "toolUse") blockedUntil.delete(key)
  })

  // Apply each preference only if a model still qualifies.
  function narrow(pool: Model[], { messages, reason }: Request, ctx: ExtensionContext, filters: string[]) {
    function prefer(label: string, test: (model: Model) => boolean) {
      const matches = pool.filter(test)
      if (!matches.length || matches.length === pool.length) return
      filters.push(label)
      pool = matches
    }
    prefer("cooldown", m => healthy(id(m)))
    if (messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === "image"))) {
      prefer("vision", m => m.input.includes("image"))
    }
    if (pool.length > 1 && reason !== "direct") {
      const tokens = ctx.getContextUsage()?.tokens
      if (tokens) prefer("context", m => m.contextWindow >= tokens + 16_384) // Pi's default compaction reserve
    }
    return pool
  }

  pi.registerVirtualModel<State>({
    provider: "compainy", id: "auto", name: "Compainy", thinkingLevels: levels,
    async route(request, ctx) {
      const { reason, previous, failed, signal, state, thinkingLevel: ceiling } = request
      const started = Date.now()
      const { routes, classifier } = loadConfig(ctx)
      const choice = await classify(request, ctx.modelRegistry, classifier).catch(() => undefined)
      signal?.throwIfAborted()

      const prev = previous && id(previous.model)
      const failedId = failed && id(failed.model)
      const blocked = failedId && coolDown(failedId, failed.message.errorMessage)
      const available = new Map(ctx.modelRegistry.getAvailable().map(m => [id(m), m]))
      const filters: string[] = []
      let role = state?.role ?? "ask"
      if (!classifier && choice === undefined) role = "ask"
      let preferred = reason === "direct" ? prev : state?.key
      if (choice) {
        const { role: next, probabilities: scores } = choice
        const canStay = prev && prev === preferred && routes[role].includes(prev)
          && prev !== routes[next][0] && available.has(prev) && healthy(prev)
        if (canStay && next !== role && scores && scores[next] - scores[role] < cacheMargin(request)) {
          filters.push("cache")
        } else {
          role = next
          preferred = undefined
        }
      }

      // Keep tool loops and transient retries on the same model.
      const task = reason === "direct" ? "direct" : role
      const targets = routes[task]
      const lock = reason === "continuation" ? prev : !blocked && failedId
      let model = lock && routes.direct.includes(lock) ? available.get(lock) : undefined
      if (!model) {
        const candidates = targets.map(key => available.get(key)).filter(m => m !== undefined)
        if (!candidates.length) throw Error(`No available provider for ${task} (${targets.join(", ")})`)
        const pool = narrow(candidates, request, ctx, filters)
        model = pool.find(m => id(m) === preferred) ?? pool[0]
      }

      const priorEffort = failed?.thinkingLevel ?? previous?.thinkingLevel
      const suggested = choice === null ? priorEffort : choice?.effort
      const capped = levels.find(level => level === suggested || level === ceiling) ?? ceiling
      const thinkingLevel = reason === "direct" ? "off" : capped
      const chosen = id(model)
      const classification = reason !== "user" ? undefined : choice === null ? "skipped" : choice ?? "unavailable"
      trace("%j", { reason, prev, classification, role, filters, failedId, chosen, thinkingLevel, ms: Date.now() - started })

      if (reason === "direct") return { model, thinkingLevel }
      const unchanged = !targets.includes(chosen) || (state?.role === role && state.key === chosen)
      return { model, thinkingLevel, state: unchanged ? state : { role, key: chosen } }
    },
  })
}
