// pi -e ./router.ts --model compainy/auto
// Public sessions only. Pi shares history and tools across routes.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"

const router = ["llama-server", "alfred"] as const
const agy = "antigravity/gemini-4-neon" // pi-agy-provider
const codex = "openai-codex/gpt-6.3-astra"
const claude = "claude-code-cli/opus" // claude-code-pi
const intents = {
  ask: "Answer questions, explain, research or plan.",
  build: "Implement, edit, test or run commands.",
  review: "Assess changes or find defects.",
}
const routes: Record<keyof typeof intents, string[]> = {
  ask: [agy, claude],
  build: [codex, claude],
  review: [claude, codex],
}

export default (pi: ExtensionAPI) => pi.registerVirtualModel<{ role: keyof typeof intents, index: number }>({
  provider: "compainy", id: "auto", name: "Compainy",
  async route({ reason, previous, failed, messages, state, signal }, { modelRegistry: models }) {
    if (reason === "continuation" && previous) return { ...previous, thinkingLevel: previous.thinkingLevel ?? "off" }
    if (!failed || !state) {
      const message = messages.findLast(m => m.role === "user")
      const classifier = models.find(...router)
      if (!message || !classifier) throw Error("Compainy requires a user message and " + router.join("/"))
      const systemPrompt = "Return only the role name. " + JSON.stringify(intents)
      const decision = await models.complete(classifier, { systemPrompt, messages: [message] }, { signal })
      const role = decision.content.find(b => b.type === "text")?.text.trim()
      if (!role || !Object.hasOwn(routes, role)) throw Error(decision.errorMessage || "Unknown role from router")
      state = { role: role as keyof typeof intents, index: -1 }
    }
    const targets = routes[state.role]
    const available = models.getAvailable()
    for (let index = state.index + 1; index < targets.length; index++) {
      const model = available.find(m => m.provider + "/" + m.id === targets[index])
      if (model) return { model, thinkingLevel: "off", state: { role: state.role, index } }
    }
    throw Error("No remaining provider for " + state.role + " (" + targets.join(", ") + ")")
  },
})
