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
  defaultRole: "general",
  roles: { // Add one only where a different model does better.
    general: "Answer, explain, research, plan, write or change code, debug, test, or run commands.",
    review: "Judge existing code, a diff, or a pull request and report problems, without being asked to fix them.",
  } as Record<string, string>,
  effort: { // Levels: off, low, medium, high
    low: "Quick answer or mechanical change with an obvious result, such as a fact, definition, greeting, rename, or command.",
    medium: "Several steps or some judgment, such as a typical feature, clear bug, code walkthrough, comparison, or web research.",
    high: "Any review of code or changes, or work that is hard to get right, such as an unknown or intermittent cause, concurrency, security, a proof, architecture, a migration, or a large rewrite.",
  } as Record<string, string>,
  roleQuestion: "What does the latest `prompt` ask for? Use `previousRole`, `prior`, and `tools` only to resolve references.",
  effortQuestion: "How much reasoning does the latest `prompt` need?",

  // What the classifier sees
  promptHead: 12_000, // Characters
  promptTail: 4_000,
  priorPrompt: 300,
  toolNames: 4,

  // After a run uses editTools at medium effort or above, a model checks the work, from another provider if available.
  // The original model then fixes the real problems.
  checks: 1, // Rounds per prompt. 0 turns this off.
  checkRole: "review",
  editTools: ["edit", "write"],
  checkPrompt: "Check the work above against my request. Don't trust its claims: read the changed files and run the relevant tests. Look for missed requirements, wrong assumptions, bugs, and broken existing behavior. Don't edit files. List each problem with evidence. If there are none, reply `No problems found.` and sum up the change in a sentence.",
  fixPrompt: "Verify each problem reported above. Fix the real ones and run the relevant tests. Then sum up the finished work, and say which reports you rejected and why.",
  checkPassed: "^\\W*no problems found",

  // Prompts that keep the current role, model, and effort
  followUp: "^(yes|yep|ok(ay)?|sure|continue|proceed|go (ahead|on)|do (it|that)|keep going|next|again)( please)?[.!?]*$",

  // Once cacheTokens are cached, switching roles takes a lead of cachePoints. 0 ignores the cache.
  cachePoints: 0,
  cacheTokens: 32_000,
  cacheSeconds: 300, // For models that don't report a cache lifetime

  // Try the next model on these errors.
  cooldownSeconds: 60,
  cooldownErrors: [
    "\\b(401|402|403|429|503|529)\\b|quota|overload|capacity|unauthorized",
    "(rate|usage)[ _-]?limit|(daily|weekly|monthly|session|plan) limit|hit your limit",
    "(insufficient|out of) (usage )?credits|credit balance is too low",
  ].join("|"),

  contextReserve: 16_384, // Tokens to keep free
  directModels: [] as string[], // For compaction and extension calls. Empty allows every routed model.
  directThinking: "off",
}

type Config = typeof defaults
type State = { role: string, key: string, maker?: string } // maker: the last model used outside checkRole
type Request = ModelRouteRequest<State>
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
  const tried = new Set<string>() // One attempt per model, even with a zero cooldown.
  const healthy = (key: string) => (blockedUntil.get(key) ?? 0) <= Date.now()
  const canRetry = (key: string) => healthy(key) && !tried.has(key)
  function coolDown(key: string, error = "") {
    if (!new RegExp(config.cooldownErrors, "i").test(error)) return false
    blockedUntil.set(key, Date.now() + config.cooldownSeconds * 1000)
    tried.add(key)
    return true
  }

  let lastRoute: { model: Request["model"], thinkingLevel: Request["thinkingLevel"], targets: string[] } | undefined
  let pendingRetry: Request["failed"]
  pi.on("agent_settled", () => {
    tried.clear()
    lastRoute = undefined
    pendingRetry = undefined
  })

  let step: "work" | "check" | "fix" = "work"
  let moved = false // The step changed since the last request.
  let edited = false
  let rounds = 0
  let level = "off" // Effort of the work
  let reply = ""
  pi.on("input", ({ source }) => {
    if (source === "extension") return
    step = "work"
    moved = edited = false
    rounds = 0
  })
  pi.on("agent_before_settle", ({ outcome, entries, context }, ctx) => {
    if (ctx.model?.provider !== "compainy") return
    // Pi doesn't retry exhausted plans. Omit the error to replay the prompt or tool results.
    if (outcome === "error" && lastRoute && tried.has(id(lastRoute.model))) {
      const { model, thinkingLevel, targets } = lastRoute
      const last = context.contextEntries.findLast(entry => entry.messages.length)
      const message = last?.messages.at(-1)
      if (!last || message?.role !== "assistant" || message.stopReason !== "error") return
      if (model.provider !== message.provider || model.id !== message.model) return
      const available = ctx.modelRegistry.getAvailable()
      if (!available.some(m => targets.includes(id(m)) && canRetry(id(m)))) return
      pendingRetry = { model, thinkingLevel, message }
      return {
        entries: [...entries, { type: "context_edit", targetId: last.sourceEntry.id, replacement: null }],
        continue: true,
      }
    }
    if (outcome !== "completed") return
    if (step !== "check") {
      if (!edited || rounds >= config.checks || !config.routes[config.checkRole] || level === "off" || level === "low") return
      step = "check"
      rounds++
    } else if (new RegExp(config.checkPassed, "i").test(reply)) {
      step = "work"
      return
    } else {
      step = "fix"
    }
    moved = true
    edited = false
    const content = step === "check" ? config.checkPrompt : config.fixPrompt
    return { entries: [...entries, { type: "custom_message", customType: `compainy-${step}`, content, display: true }], continue: true }
  })

  pi.on("message_end", ({ message: m }) => {
    if (m.role === "toolResult" && !m.isError && config.editTools.includes(m.toolName)) edited = true
    if (m.role !== "assistant") return
    reply = m.content.filter(b => b.type === "text").map(b => b.text).join("\n")
    const key = `${m.provider}/${m.model}`
    if (m.stopReason === "error") {
      if (!coolDown(key, m.errorMessage)) lastRoute = undefined
      return
    }
    tried.clear()
    if (m.stopReason === "stop" || m.stopReason === "toolUse") blockedUntil.delete(key)
  })

  pi.registerVirtualModel<State>({
    provider: "compainy", id: "auto", name: "Compainy", thinkingLevels: levels,
    async route(request, ctx) {
      config = loadConfig(ctx, pi.getFlag("compainy-config") as string | undefined)
      if (pendingRetry && request.reason !== "direct") {
        request = { ...request, reason: "retry", failed: pendingRetry }
        pendingRetry = undefined
      }
      const { routes } = config
      const { reason, previous, failed, messages, thinkingLevel: ceiling } = request
      const state = request.state && routes[request.state.role] ? request.state : undefined
      const choice = await classify({ ...request, state }, ctx.modelRegistry, config)
      request.signal?.throwIfAborted()

      const available = ctx.modelRegistry.getAvailable()
      const find = (key?: string) => available.find(m => id(m) === key)
      const direct = reason === "direct"
      const checking = !direct && step === "check"
      const handoff = !direct && moved
      if (handoff) moved = false
      const prev = previous && id(previous.model)
      const maker = state?.role === config.checkRole ? state.maker : state?.key
      let role = checking ? config.checkRole : state?.role ?? config.defaultRole
      let preferred = direct ? prev : checking ? undefined : state?.key
      if (choice) {
        const { role: next, scores } = choice
        const canStay = prev && prev === preferred && prev !== routes[next][0] && find(prev) && healthy(prev)
        if (!canStay || next === role || !scores || scores[next] - scores[role] >= cacheMargin(request, config)) {
          role = next
          preferred = undefined
        }
      }

      const routed = Object.values(routes).flat()
      const targets = !direct ? routes[role] : config.directModels.length ? config.directModels : routed

      // Keep tool loops and transient retries on the same model.
      const failedId = failed && id(failed.model)
      const blocked = failedId && coolDown(failedId, failed.message.errorMessage)
      const lock = reason === "continuation" ? !handoff && prev : !blocked && failedId
      const locked = lock && routed.includes(lock) && find(lock)
      let pool = locked ? [locked] : targets.map(find).filter(m => m !== undefined)
      if (!pool.length) throw Error(`No available provider for ${direct ? reason : role} (${targets.join(", ")})`)

      // Apply each preference only if a model still qualifies.
      function prefer(test: (model: Request["model"]) => boolean) {
        const matches = pool.filter(test)
        if (matches.length) pool = matches
      }
      prefer(m => blocked ? canRetry(id(m)) : healthy(id(m)))
      if (maker && !direct && role === config.checkRole) prefer(m => m.provider !== maker.split("/")[0])
      if (messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === "image"))) {
        prefer(m => m.input.includes("image"))
      }
      const tokens = ctx.getContextUsage()?.tokens
      if (tokens && !direct) prefer(m => m.contextWindow >= tokens + config.contextReserve)
      const model = pool.find(m => id(m) === preferred) ?? pool[0]

      const prior = failed?.thinkingLevel ?? previous?.thinkingLevel
      const effort = direct ? config.directThinking : checking ? "high" : choice === null ? prior : choice?.effort
      const thinkingLevel = levels.find(level => level === effort || level === ceiling) ?? ceiling
      const key = id(model)
      if (!direct) {
        lastRoute = { model, thinkingLevel, targets }
        if (step === "work") level = thinkingLevel
      }
      trace("%j", { reason, step, prev, choice, role, failedId, key, thinkingLevel })
      const unchanged = checking || !targets.includes(key) || (state?.role === role && state.key === key)
      return { model, thinkingLevel, state: unchanged ? state : { role, key, maker: role === config.checkRole ? maker : key } }
    },
  })
}
