// pi -e ./router.ts --model compainy/auto
// Public sessions only. Pi shares history and tools across routes.
import type { ExtensionAPI, ExtensionContext, ModelRouteRequest } from "@earendil-works/pi-coding-agent"

const agy = "antigravity/gemini-4-neon" // pi-agy-provider
const codex = "openai-codex/gpt-6.3-astra"
const claude = "claude-code-cli/opus" // claude-code-pi
const routes = { ask: [agy, claude], build: [codex, claude], review: [claude, codex] }
type Role = keyof typeof routes

const criteria = {
  ask: "Chat, answer questions, explain, research or plan.",
  build: "Implement code, edit files, test or run commands.",
  review: "Assess changes or find defects.",
} satisfies Record<Role, string>

type State = { role: Role, index: number }

async function classify({ messages, signal }: ModelRouteRequest<State>, { modelRegistry: models }: ExtensionContext) {
  const content = messages.findLast(m => m.role === "user")?.content
  const clef = models.findOfType("classifier", "openrouter", "cloudflare/clef")
  if (!content || !clef) return
  const prompt = typeof content === "string" ? content : content.flatMap(b => b.type === "text" ? [b.text] : []).join("\n")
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
    const { reason, previous, failed, thinkingLevel, signal } = request
    if (reason === "continuation" && previous) return { ...previous, thinkingLevel: previous.thinkingLevel ?? thinkingLevel }
    if (reason === "direct" && previous) return { ...previous, thinkingLevel: "off" }

    let { state } = request
    if (!failed || !state) {
      const role = reason === "direct" ? "ask" : await classify(request, ctx).catch(() => undefined)
      signal?.throwIfAborted()
      state = { role: role ?? state?.role ?? "ask", index: -1 }
    }

    const { role } = state
    const targets = routes[role]
    const available = ctx.modelRegistry.getAvailable()
    for (let index = state.index + 1; index < targets.length; index++) {
      const model = available.find(m => m.provider + "/" + m.id === targets[index])
      if (model) return { model, thinkingLevel: reason === "direct" ? "off" : thinkingLevel, state: { role, index } }
    }
    throw Error(`No remaining provider for ${role} (${targets.join(", ")})`)
  },
})
