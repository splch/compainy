export const defaults = {
  routes: {} as Record<string, string[]>, // Models for each role, in order of preference
  classifier: "", // Picks the role and effort. Without one, new prompts go to defaultRole.
  defaultRole: "general",
  roles: { // Add one only where a different model does better.
    general: "Answer, explain, plan, debug, or change something, even if asked to research first.",
    research: "Research outside information and report findings without building or changing anything.",
    review: "Judge existing code, a diff, or a pull request and report problems, without being asked to fix them.",
  } as Record<string, string>,
  effort: { // Up to the user’s thinking level
    low: "Quick answer or mechanical change with an obvious result, such as a fact, definition, greeting, rename, or command.",
    medium: "Several steps or some judgment, such as a typical feature, clear bug, code walkthrough, comparison, or applying earlier findings.",
    high: "Web research, any review of code or changes, or work that is hard to get right, such as an unknown or intermittent cause, concurrency, security, a proof, architecture, a migration, or a large rewrite.",
  } as Record<string, string>,
  roleQuestion: "What does the latest `prompt` ask for? Use `previousRole`, `prior`, and `tools` only to resolve references.",
  effortQuestion: "How much reasoning does the latest `prompt` need?",

  // What the classifier sees
  promptHead: 12_000, // Characters
  promptTail: 4_000,
  priorPrompt: 300,
  toolNames: 4,

  // Check successful edits at medium effort or above with an independent provider.
  checks: 1, // Rounds per prompt. 0 turns this off.
  checkRole: "review",
  editTools: ["edit", "write"],
  checkPrompt: "Check the work above against my request. Don't trust its claims: read the changed files and run the relevant tests. Look for missed requirements, wrong assumptions, bugs, and broken existing behavior. Don't edit files. List each problem with evidence. If there are none, reply `No problems found.` and sum up the change in a sentence.",
  fixPrompt: "Verify each problem reported above. Fix the real ones and run the relevant tests. Then sum up the finished work, and say which reports you rejected and why.",
  checkPassed: "^[\\s*_`'\"]*no problems found(?:[.!?*_`'\"]+(?:\\s|$)|$)|(?:^|\\n)[ \\t*_`'\"]*no (?:problems|issues) found[.!?*_`'\"]*$",

  // Prompts that keep the current role, model, and effort
  followUp: "^(yes|yep|ok(ay)?|sure|continue|proceed|go (ahead|on)|do (it|that)|keep going|next|again)( please)?[.!?]*$",

  // Once cacheTokens are cached, switching roles takes a lead of cachePoints. 0 ignores the cache.
  cachePoints: 0,
  cacheTokens: 32_000,
  cacheSeconds: 300, // For models that don't report a cache lifetime

  // Try the next model on these errors.
  cooldownSeconds: 60,
  cooldownErrors: [
    "\\b(401|402|403|429|503|529)\\b|quota|allowance|overload|capacity|unauthorized",
    "(rate|usage)[ _-]?limit|(daily|weekly|monthly|session|plan) limit|hit your limit",
    "(insufficient|out of) (usage )?credits|credit balance is too low",
  ].join("|"),

  contextReserve: 16_384, // Tokens to keep free
  directModels: [] as string[], // For compaction and extension calls. Empty allows every routed model.
  directThinking: "off",
}

export type Config = typeof defaults
export const levels = ["off", "minimal", "low", "medium", "high"] as const
export type State = { role: string, key: string, maker?: string, effort?: string }
export type Step = "work" | "check" | "fix"
export type Message = {
  role: string, content?: string | readonly { type: string, text?: string }[], toolName?: string, isError?: boolean,
  timestamp?: number, stopReason?: string, usage?: { cacheRead: number, cacheWrite: number }
}
export type Model = { provider: string, id: string, input: readonly string[], contextWindow: number, promptCache?: { short?: number } }
export const id = (m: Pick<Model, "provider" | "id">) => `${m.provider}/${m.id}`
export const text = (m?: Message) => typeof m?.content === "string" ? m.content.trim() :
  m?.content?.filter(b => b.type === "text").map(b => b.text).join("\n").trim() ?? ""

export function configure(settings: Partial<Config>, aliases: Record<string, string> = {}, path = "compainy"): Config {
  const unknown = Object.keys(settings).find(k => !Object.hasOwn(defaults, k))
  if (unknown) throw Error(`${path}: unknown setting ${unknown}`)
  const config = { ...defaults, ...settings, roles: { ...defaults.roles, ...settings.roles } }
  if (!Object.hasOwn(config.routes, config.defaultRole)) throw Error(`${path}: missing routes.${config.defaultRole}`)
  const resolve = (key: string) => Object.hasOwn(aliases, key) ? aliases[key] : key
  config.routes = Object.fromEntries(Object.entries(config.routes).map(([role, keys]) => [role, keys.map(resolve)]))
  config.directModels = config.directModels.map(resolve)
  return config
}

type Answer = { type: string, choice?: string, probabilities?: Record<string, number> }
export type Classify = (name: string, input: ReturnType<typeof questions>) => Promise<{ answers: Record<string, Answer> } | undefined>
function questions(c: Config, messages: readonly Message[], prompts: string[], prior?: State) {
  const prompt = prompts.at(-1)!
  const tail = (n: number) => -n || Infinity // slice(-0) would keep everything.
  const criteria = Object.fromEntries(Object.keys(c.routes).map(role => [role, c.roles[role] ?? role]))
  return {
    state: {
      ...(prior && {
        previousRole: prior.role, prior: (prompts.at(-2) ?? "").slice(tail(c.priorPrompt)),
        tools: messages.filter(m => m.role === "toolResult").slice(tail(c.toolNames))
          .map(m => `${m.toolName}${m.isError ? ":error" : ""}`),
      }),
      turns: prompts.length,
      prompt: prompt.length > c.promptHead + c.promptTail ? `${prompt.slice(0, c.promptHead)}…${prompt.slice(tail(c.promptTail))}` : prompt,
    },
    questions: {
      role: { type: "choice" as const, instructions: c.roleQuestion, criteria },
      effort: { type: "choice" as const, instructions: c.effortQuestion, criteria: c.effort },
    },
  }
}

export type Choice = { role: string, effort?: string, scores?: Record<string, number> }
// Only call for new user prompts. An absent choice keeps the last decision.
export async function classify(c: Config, messages: readonly Message[], prior?: State, ask?: Classify): Promise<Choice | undefined> {
  const prompts = messages.filter(m => m.role === "user").map(text)
  const prompt = prompts.at(-1)
  if (!prompt || (prior && new RegExp(c.followUp, "i").test(prompt))) return
  if (!c.classifier) return { role: c.defaultRole }
  let failed = false
  const result = await ask?.(c.classifier, questions(c, messages, prompts, prior)).catch(() => { failed = true; return undefined })
  if (result !== undefined || failed) {
    const { role, effort } = result?.answers ?? {}
    if (role?.type === "choice" && role.choice && Object.hasOwn(c.routes, role.choice))
      return { role: role.choice, scores: role.probabilities, effort: effort?.choice }
    return
  }
  // Offline fallback when no classifier model is available. A request to implement research is still work.
  const task = /\b(build|implement|change|fix)\b/i.test(prompt) ? c.defaultRole :
    /\b(review|audit|critique)\b/i.test(prompt) ? c.checkRole :
    /\b(research|compare|sources)\b/i.test(prompt) ? "research" : c.defaultRole
  return { role: Object.hasOwn(c.routes, task) ? task : c.defaultRole,
    effort: /^(hi|hello|thanks|ok|yes|no)[.!? ]*$/i.test(prompt) ? "low" : undefined }
}

export function cooldown(c: Config, error = "", now = Date.now()) {
  if (new RegExp(c.cooldownErrors, "i").test(error)) return now + c.cooldownSeconds * 1000
}

export function next(c: Config, step: Step, effort: string, edited: boolean, rounds: number, reply: string) {
  if (step === "check") return new RegExp(c.checkPassed, "i").test(reply) ? undefined : "fix"
  if (edited && rounds < c.checks && c.routes[c.checkRole] && ["medium", "high"].includes(effort)) return "check"
}

export const fits = (m: Model, tokens: number, reserve: number) => tokens + reserve <= m.contextWindow

export type Request = {
  messages: readonly Message[], ceiling: string, choice?: Choice, state?: State, step?: Step,
  previous?: string, effort?: string, direct?: boolean, lock?: string, authors?: readonly string[],
  blocked?: ReadonlyMap<string, number>, now?: number, tokens?: number, reserve?: number,
}

// Return all eligible attempts in order. Only commit the state of the model actually used.
export function route<T extends Model>(c: Config, models: readonly T[], request: Request) {
  const { messages, ceiling, choice, previous, direct, lock, blocked, now = Date.now() } = request
  const state = request.state && Object.hasOwn(c.routes, request.state.role) ? request.state : undefined
  const checking = request.step === "check" && !direct
  const healthy = (key: string) => (blocked?.get(key) ?? 0) <= now
  let role = checking ? c.checkRole : state?.role ?? c.defaultRole
  let preferred = direct ? previous : checking ? undefined : state?.key
  if (choice && !checking && !direct) {
    const last = messages.findLast(m => m.role === "assistant")
    const model = models.find(m => id(m) === previous)
    const ttl = model?.promptCache?.short ?? c.cacheSeconds
    const warm = last?.timestamp !== undefined && now - last.timestamp < ttl * 1000 && !["error", "aborted"].includes(last.stopReason ?? "")
    const cached = warm && last.usage ? last.usage.cacheRead + last.usage.cacheWrite : 0
    const margin = c.cachePoints / 100 * Math.min(1, cached / c.cacheTokens)
    const stay = model && previous && previous === preferred && healthy(previous) && previous !== c.routes[choice.role][0] &&
      choice.role !== role && choice.scores && choice.scores[choice.role] - choice.scores[role] < margin
    if (!stay) { role = choice.role; preferred = undefined }
  }
  const all = Object.values(c.routes).flat()
  const targets = direct ? c.directModels.length ? c.directModels : all : c.routes[role]
  const keys = lock && all.includes(lock) ? [lock, ...targets.filter(k => k !== lock)] : targets
  const image = messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === "image"))
  const maker = state?.role === c.checkRole ? state.maker : state?.key
  const authors = request.authors ?? (maker ? [maker.split("/")[0]] : [])
  const pool = models.filter(m => keys.includes(id(m)) && (!checking || authors.length && !authors.includes(m.provider)))
  function rank(m: T) {
    const key = id(m)
    const tooLarge = request.tokens !== undefined && !fits(m, request.tokens, request.reserve ?? c.contextReserve)
    const same = !direct && (role === c.checkRole
      ? m.provider === maker?.split("/")[0]
      : request.step === "fix" && !preferred && !lock && m.provider === previous?.split("/")[0])
    return [tooLarge, key !== lock, !healthy(key), same, image && !m.input.includes("image"), key !== preferred, keys.indexOf(key)]
  }
  // Stable sorting preserves host order for two accounts with the same model.
  const candidates = pool.sort((a, b) => {
    const left = rank(a), right = rank(b)
    for (const [i, value] of left.entries()) if (value !== right[i]) return Number(value) - Number(right[i])
    return 0
  })
  const effort = direct ? c.directThinking : checking ? "high" : choice ? choice.effort : request.effort ?? state?.effort
  const thinkingLevel = levels.find(level => level === effort || level === ceiling) ?? "high"
  function commit(model: Model) {
    const key = id(model)
    if (checking || direct || !targets.includes(key) ||
        (state?.role === role && state.key === key && state.effort === thinkingLevel)) return state
    return { role, key, effort: thinkingLevel, maker: role === c.checkRole ? maker : key }
  }
  return { role, thinkingLevel, candidates, commit }
}
