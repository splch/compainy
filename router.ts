// pi -e ./router.ts --model compainy/auto
// Public sessions only. Pi shares history and tools across routes.
import type { ExtensionAPI, ExtensionContext, ModelRouteRequest } from "@earendil-works/pi-coding-agent"

const agy = "antigravity/gemini-4-neon" // pi-agy-provider
const codex = "openai-codex/gpt-6.3-astra"
const claude = "claude-code-cli/fable" // claude-code-pi
const routes = { ask: [agy, claude], build: [codex, claude], review: [claude, codex] }
const configured = Object.values(routes).flat()
type Role = keyof typeof routes

const criteria = {
  ask: "Chat, answer questions, explain, research or plan.",
  build: "Implement code, edit files, test or run commands.",
  review: "Assess changes or find defects.",
} satisfies Record<Role, string>

type State = { role: Role, index: number }

const followUp = /^(yes|yep|ok(?:ay)?|sure|continue|proceed|go (ahead|on)|do (it|that)|keep going|next|again)( please)?[.!?]*$/i
const providerBlocked = /\b(401|402|403|429|503|529)\b|rate[ _-]?limit|quota|overload|capacity|unauthorized|insufficient credits/i

async function classify({ messages, signal, state }: ModelRouteRequest<State>, { modelRegistry: models }: ExtensionContext) {
  const content = messages.findLast(m => m.role === "user")?.content ?? ""
  const text = typeof content === "string" ? content : content.flatMap(b => b.type === "text" ? [b.text] : []).join("\n")
  const prompt = text.trim()
  if (!prompt || (state && followUp.test(prompt))) return

  const classifiers = await models.getAvailableOfType("classifier", "openrouter", { signal })
  const clef = classifiers.find(m => m.id === "cloudflare/clef")
  if (!clef) return
  const { answers, stopReason } = await models.classify(clef, {
    state: { prompt: prompt.slice(0, 16_000) },
    questions: { role: { type: "choice", instructions: "Which role best fits the request?", criteria } },
  }, { signal })
  const role = stopReason === "stop" && answers.role?.type === "choice" && answers.role.choice
  if (role && Object.hasOwn(routes, role)) return role as Role
}

export default (pi: ExtensionAPI) => pi.registerVirtualModel<State>({
  provider: "compainy", id: "auto", name: "Compainy",
  thinkingLevels: ["off", "low", "medium", "high"],
  async route(request, ctx) {
    const { reason, previous, failed, thinkingLevel, signal, state } = request
    let role = state?.role ?? "ask"
    if (reason === "user") {
      role = await classify(request, ctx).catch(() => undefined) ?? role
      signal?.throwIfAborted()
    }

    const available = new Map(ctx.modelRegistry.getAvailable().map(m => [`${m.provider}/${m.id}`, m]))
    if (reason === "continuation" || reason === "direct") {
      const id = previous && `${previous.model.provider}/${previous.model.id}`
      const sticky = id && configured.includes(id) ? available.get(id) : undefined
      if (reason === "direct") {
        const model = sticky ?? configured.map(id => available.get(id)).find(Boolean)
        if (!model) throw Error("No configured model available for direct request")
        return { model, thinkingLevel: "off" }
      }
      if (sticky) return { model: sticky, thinkingLevel: previous?.thinkingLevel ?? thinkingLevel, state }
    }

    const targets = routes[role]
    const candidates = targets.map(id => available.get(id))
    let index = reason === "user" ? 0 : state?.index ?? 0
    const failedId = failed && `${failed.model.provider}/${failed.model.id}`
    if (reason === "retry" && failed) {
      // Stay on the failed model after compaction or transient transport errors.
      index = targets.findIndex(id => id === failedId)
      if (providerBlocked.test(failed.message.errorMessage ?? "")) {
        const next = candidates.findIndex((model, i) => i > index && model)
        if (next >= 0) index = next
      }
    }
    if (!candidates[index]) index = candidates.findIndex(Boolean)
    const model = candidates[index]
    if (!model) throw Error(`No available provider for ${role} (${targets.join(", ")})`)
    return {
      model,
      thinkingLevel: targets[index] === failedId ? failed?.thinkingLevel ?? thinkingLevel : thinkingLevel,
      state: state?.role === role && state.index === index ? state : { role, index },
    }
  },
})
