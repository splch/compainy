// pi -e ./router.ts --model compainy/auto
// Set NODE_DEBUG=compainy to trace decisions.
// Public sessions only: Pi shares history and tools across providers.
import { debuglog } from "node:util"
import type { ExtensionAPI, ExtensionContext, ModelRouteRequest } from "@earendil-works/pi-coding-agent"

const trace = debuglog("compainy")
const agy = "antigravity/gemini-4-neon" // pi-agy-provider
const codex = "openai-codex/gpt-6.3-astra"
const claude = "claude-code-cli/fable" // claude-code-pi
const routes = { ask: [agy, claude], build: [codex, claude], review: [claude, codex] }
const configured = [...new Set(Object.values(routes).flat())]
const levels = ["off", "low", "medium", "high"] as const

type Role = keyof typeof routes
type State = { role: Role, index: number }
type Request = ModelRouteRequest<State>
type Model = Request["model"]
const id = (m: Model) => `${m.provider}/${m.id}`

const questions = {
  role: {
    type: "choice",
    instructions: "Which role best fits the latest prompt? Use history only to resolve references.",
    criteria: {
      ask: "Chat, answer questions, explain, research, or plan.",
      build: "Implement code, edit files, test, or run commands.",
      review: "Assess changes or find defects.",
    } satisfies Record<Role, string>,
  },
  effort: {
    type: "choice",
    instructions: "How much reasoning does the latest prompt need?",
    criteria: {
      low: "Simple lookup, explanation, or mechanical change.",
      medium: "Routine multi-step work, implementation, or review.",
      high: "Subtle debugging, design, complex reasoning, or high-stakes changes.",
    },
  },
} as const

const followUp = /^(yes|yep|ok(?:ay)?|sure|continue|proceed|go (ahead|on)|do (it|that)|keep going|next|again)( please)?[.!?]*$/i
const providerBlocked = /\b(401|402|403|429|503|529)\b|rate[ _-]?limit|quota|overload|capacity|unauthorized|insufficient credits/i

async function classify({ messages, signal, state }: Request, { modelRegistry: models }: ExtensionContext) {
  const turns = messages.filter(m => m.role === "user")
  function text(index: number) {
    const content = turns.at(index)?.content ?? ""
    if (typeof content === "string") return content.trim()
    return content.filter(b => b.type === "text").map(b => b.text).join("\n").trim()
  }
  const prompt = text(-1)
  if (!prompt || (state && followUp.test(prompt))) return null // Skip Clef and keep the prior effort.

  const classifiers = await models.getAvailableOfType("classifier", "openrouter", { signal })
  const clef = classifiers.find(m => m.id === "cloudflare/clef")
  if (!clef) return

  // Exclude assistant text, tool arguments, and tool output.
  const tools = messages.filter(m => m.role === "toolResult").slice(-4)
    .map(m => m.isError ? `${m.toolName}:error` : m.toolName)
  const input = {
    ...(state && { previousRole: state.role, prior: text(-2).slice(-300), tools }),
    turns: turns.length,
    prompt: prompt.length > 16_000 ? prompt.slice(0, 12_000) + "…" + prompt.slice(-3_999) : prompt,
  }
  const { answers, stopReason } = await models.classify(clef, { state: input, questions }, { signal })
  const { role, effort } = answers
  if (stopReason !== "stop" || role?.type !== "choice" || !Object.hasOwn(routes, role.choice)) return
  const validEffort = effort?.type === "choice" && Object.hasOwn(questions.effort.criteria, effort.choice)
  return { role: role.choice as Role, probabilities: role.probabilities, effort: validEffort ? effort.choice : undefined }
}

// A warm prefix raises the lead needed to switch roles, up to 20 points at 32k tokens.
function cacheMargin({ previous, messages }: Request) {
  const last = messages.findLast(m => m.role === "assistant")
  if (!previous || !last || last.stopReason === "error" || last.stopReason === "aborted") return 0
  const ttl = previous.model.promptCache?.short ?? 300
  if (Date.now() - last.timestamp >= ttl * 1000) return 0
  const cached = last.usage.cacheRead + last.usage.cacheWrite
  return 0.2 * Math.min(1, cached / 32_000)
}

export default function (pi: ExtensionAPI) {
  const blockedUntil = new Map<string, number>()
  const healthy = (key: string) => (blockedUntil.get(key) ?? 0) <= Date.now()
  function coolDown(key: string, error = "") {
    if (!configured.includes(key) || !providerBlocked.test(error)) return false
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

  // Apply preferences in order. Keep at least one candidate.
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
      const choice = reason === "user" ? await classify(request, ctx).catch(() => undefined) : null
      signal?.throwIfAborted()

      const prev = previous && id(previous.model)
      const failedId = failed && id(failed.model)
      const blocked = failedId && coolDown(failedId, failed.message.errorMessage)
      const available = new Map(ctx.modelRegistry.getAvailable().map(m => [id(m), m]))
      const filters: string[] = []
      let role = state?.role ?? "ask"
      let preferred = reason === "direct" ? prev : state && routes[role][state.index]
      if (choice) {
        const { role: next, probabilities: scores } = choice
        const primary = routes[next][0]
        const canStay = prev && prev === preferred && prev !== primary && available.has(prev) && healthy(prev)
        if (canStay && next !== role && scores && scores[next] - scores[role] < cacheMargin(request)) {
          filters.push("cache")
        } else {
          role = next
          preferred = primary
        }
      }

      // Keep tool loops and transient retries on the same model.
      const task = reason === "direct" ? "direct" : role
      const targets = task === "direct" ? configured : routes[task]
      const lock = reason === "continuation" ? prev : !blocked && failedId
      let model = lock && configured.includes(lock) ? available.get(lock) : undefined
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
      const clef = reason !== "user" ? undefined : choice === null ? "skipped" : choice ?? "unavailable"
      trace("%j", { reason, prev, clef, role, filters, failedId, chosen, thinkingLevel, ms: Date.now() - started })

      if (reason === "direct") return { model, thinkingLevel }
      const index = targets.indexOf(chosen)
      const unchanged = index < 0 || (state?.role === role && state.index === index)
      return { model, thinkingLevel, state: unchanged ? state : { role, index } }
    },
  })
}
