// pi -e ./router.ts --model compainy/auto --compainy-config ./compainy.example.json
// NODE_DEBUG=compainy traces routing decisions.
// Use only for public sessions. Pi shares history and tools across providers.
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { debuglog } from "node:util"
import type { ExtensionAPI, ExtensionContext, ModelRegistry, ModelRouteRequest } from "@earendil-works/pi-coding-agent"

// compainy.json must set routes and can override the rest.
const defaults = {
  routes: {} as Record<string, string[]>, // Models for each role, in order of preference
  classifier: "", // Picks the role and effort. Without one, new prompts go to defaultRole.
  defaultRole: "ask",
  roles: {
    ask: "Chat, answer questions, explain, research, or plan.",
    build: "Write code, edit files, test, or run commands.",
    review: "Review changes or find bugs.",
  } as Record<string, string>,
  effort: { // Levels: off, low, medium, high
    low: "Simple lookup, explanation, or mechanical change.",
    medium: "Routine multistep work, implementation, or review.",
    high: "Difficult debugging, design, complex reasoning, or high-stakes changes.",
  } as Record<string, string>,
  roleQuestion: "Match the latest prompt to a role. Use history only to resolve references.",
  effortQuestion: "How much reasoning does this prompt need?",

  // What the classifier sees
  promptHead: 12_000, // Characters
  promptTail: 4_000,
  priorPrompt: 300,
  toolNames: 4,

  // Prompts that keep the current role, model, and effort
  followUp: "^(yes|yep|ok(ay)?|sure|continue|proceed|go (ahead|on)|do (it|that)|keep going|next|again)( please)?[.!?]*$",

  // Once cacheTokens are cached, switching roles takes a lead of cachePoints.
  cachePoints: 20,
  cacheTokens: 32_000,
  cacheSeconds: 300, // For models that don't report a cache lifetime

  // Avoid a model for a while after these errors.
  cooldownSeconds: 60,
  cooldownErrors: "\\b(401|402|403|429|503|529)\\b|rate[ _-]?limit|quota|overload|capacity|unauthorized|insufficient credits",

  contextReserve: 16_384, // Tokens to keep free
  directModels: [] as string[], // For compaction and extension calls. Empty allows every routed model.
  directThinking: "off",
}

type Config = typeof defaults
type Request = ModelRouteRequest<{ role: string, key: string }>
const trace = debuglog("compainy")
const levels = ["off", "low", "medium", "high"] as const
const id = (m: Request["model"]) => `${m.provider}/${m.id}`

function loadConfig(ctx: ExtensionContext, flag?: string): Config {
  const local = join(ctx.cwd, ".pi/compainy.json")
  const global = join(process.env.PI_CODING_AGENT_DIR || "~/.pi/agent", "compainy.json")
  const file = flag ?? process.env.COMPAINY_CONFIG ?? (ctx.isProjectTrusted() && existsSync(local) ? local : global)
  const path = resolve(ctx.cwd, file.replace(/^~(?=\/)/, homedir))
  let config: Partial<Config>
  try {
    config = JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    // Omit the parser's message, which quotes the file.
    throw Error(`Cannot load ${path}: ${(error as NodeJS.ErrnoException).code ?? "Invalid JSON"}`)
  }
  const unknown = Object.keys(config).find(key => !(key in defaults))
  if (unknown) throw Error(`${path}: unknown setting ${unknown}`)
  const merged = { ...defaults, ...config, roles: { ...defaults.roles, ...config.roles } }
  if (!merged.routes[merged.defaultRole]) throw Error(`${path}: missing routes.${merged.defaultRole}`)
  return merged
}

// Return null to keep the prior role and effort, or undefined if the classifier fails.
async function classify({ reason, messages, signal, state }: Request, models: ModelRegistry, config: Config) {
  if (reason !== "user") return null
  const prompts = messages.filter(m => m.role === "user").map(({ content }) => typeof content === "string"
    ? content.trim()
    : content.filter(b => b.type === "text").map(b => b.text).join("\n").trim())
  const prompt = prompts.at(-1)
  if (!prompt || (state && new RegExp(config.followUp, "i").test(prompt))) return null
  if (!config.classifier) return { role: config.defaultRole }

  const [provider, ...name] = config.classifier.split("/")
  const model = models.findOfType("classifier", provider, name.join("/"))
  if (!model) return
  const { routes, roles, promptHead, promptTail } = config
  const end = (count: number) => -count || Infinity // slice(-0) would keep everything.
  const input = {
    ...(state && {
      previousRole: state.role,
      prior: (prompts.at(-2) ?? "").slice(end(config.priorPrompt)),
      // Omit tool arguments and output.
      tools: messages.filter(m => m.role === "toolResult").slice(end(config.toolNames))
        .map(m => m.isError ? `${m.toolName}:error` : m.toolName),
    }),
    turns: prompts.length,
    prompt: prompt.length > promptHead + promptTail
      ? `${prompt.slice(0, promptHead)}…${prompt.slice(end(promptTail))}`
      : prompt,
  }
  const criteria = Object.fromEntries(Object.keys(routes).map(role => [role, roles[role] ?? role]))
  const { answers: { role, effort } } = await models.classify(model, { state: input, questions: {
    role: { type: "choice", instructions: config.roleQuestion, criteria },
    effort: { type: "choice", instructions: config.effortQuestion, criteria: config.effort },
  } }, { signal })
  if (role?.type !== "choice" || !Object.hasOwn(routes, role.choice)) return
  return { role: role.choice, scores: role.probabilities, effort: effort?.type === "choice" ? effort.choice : undefined }
}

function cacheMargin({ previous, messages }: Request, config: Config) {
  const last = messages.findLast(m => m.role === "assistant")
  if (!previous || !last || last.stopReason === "error" || last.stopReason === "aborted") return 0
  const ttl = previous.model.promptCache?.short ?? config.cacheSeconds
  if (Date.now() - last.timestamp >= ttl * 1000) return 0
  const cached = last.usage.cacheRead + last.usage.cacheWrite
  return config.cachePoints / 100 * Math.min(1, cached / config.cacheTokens)
}

export default function (pi: ExtensionAPI) {
  pi.registerFlag("compainy-config", { type: "string", description: "Path to compainy.json" })
  let config = defaults
  const blockedUntil = new Map<string, number>()
  const healthy = (key: string) => (blockedUntil.get(key) ?? 0) <= Date.now()
  function coolDown(key: string, error = "") {
    if (!new RegExp(config.cooldownErrors, "i").test(error)) return false
    blockedUntil.set(key, Date.now() + config.cooldownSeconds * 1000)
    return true
  }

  // Catch failures Pi won't retry, such as exhausted credits.
  pi.on("message_end", ({ message: m }) => {
    if (m.role !== "assistant") return
    const key = `${m.provider}/${m.model}`
    if (m.stopReason === "error") coolDown(key, m.errorMessage)
    if (m.stopReason === "stop" || m.stopReason === "toolUse") blockedUntil.delete(key)
  })

  pi.registerVirtualModel<{ role: string, key: string }>({
    provider: "compainy", id: "auto", name: "Compainy", thinkingLevels: levels,
    async route(request, ctx) {
      config = loadConfig(ctx, pi.getFlag("compainy-config") as string | undefined)
      const { routes } = config
      const { reason, previous, failed, messages, thinkingLevel: ceiling } = request
      const state = request.state && routes[request.state.role] ? request.state : undefined
      const choice = await classify({ ...request, state }, ctx.modelRegistry, config)
      request.signal?.throwIfAborted()

      const direct = reason === "direct"
      const prev = previous && id(previous.model)
      let role = state?.role ?? config.defaultRole
      let preferred = direct ? prev : state?.key
      if (choice) {
        const { role: next, scores } = choice
        const canStay = prev && prev === preferred && prev !== routes[next][0] && healthy(prev)
        if (!canStay || next === role || !scores || scores[next] - scores[role] >= cacheMargin(request, config)) {
          role = next
          preferred = undefined
        }
      }

      const available = ctx.modelRegistry.getAvailable()
      const find = (key?: string) => available.find(m => id(m) === key)
      const routed = Object.values(routes).flat()
      const targets = !direct ? routes[role] : config.directModels.length ? config.directModels : routed

      // Keep tool loops and transient retries on the same model.
      const failedId = failed && id(failed.model)
      const blocked = failedId && coolDown(failedId, failed.message.errorMessage)
      const lock = reason === "continuation" ? prev : blocked ? undefined : failedId
      const locked = lock && routed.includes(lock) && find(lock)
      let pool = locked ? [locked] : targets.map(find).filter(m => m !== undefined)
      if (!pool.length) throw Error(`No available provider for ${direct ? reason : role} (${targets.join(", ")})`)

      // Apply each preference only if a model still qualifies.
      function prefer(test: (model: Request["model"]) => boolean) {
        const matches = pool.filter(test)
        if (matches.length) pool = matches
      }
      prefer(m => healthy(id(m)))
      if (messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === "image"))) {
        prefer(m => m.input.includes("image"))
      }
      const tokens = ctx.getContextUsage()?.tokens
      if (tokens && !direct) prefer(m => m.contextWindow >= tokens + config.contextReserve)
      const model = pool.find(m => id(m) === preferred) ?? pool[0]

      const prior = failed?.thinkingLevel ?? previous?.thinkingLevel
      const effort = direct ? config.directThinking : choice === null ? prior : choice?.effort
      const thinkingLevel = levels.find(level => level === effort || level === ceiling) ?? ceiling
      const key = id(model)
      trace("%j", { reason, prev, choice, role, failedId, key, thinkingLevel })
      const unchanged = !targets.includes(key) || (state?.role === role && state.key === key)
      return { model, thinkingLevel, state: unchanged ? state : { role, key } }
    },
  })
}
