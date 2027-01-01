// pi -e ./router.ts --model compainy/auto --compainy-config ./compainy.example.json
// NODE_DEBUG=compainy traces routing decisions.
// Use only for public sessions. Pi shares history and tools across providers.
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { debuglog } from "node:util"
import type { ExtensionAPI, ExtensionContext, ModelRouteRequest } from "@earendil-works/pi-coding-agent"
import { classify, configure, cooldown, defaults, fits, id, levels, next, route, text, type Config, type State, type Step } from "./core.ts"

const trace = debuglog("compainy")
export const aliases: Record<string, string> = {
  opus: "claude-code-cli/opus", astra: "openai-codex/gpt-6.3-astra",
  neon: "antigravity/gemini-4-neon", fable: "claude-code-cli/fable",
}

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
  return configure(config, aliases, path)
}

export default function (pi: ExtensionAPI) {
  pi.registerFlag("compainy-config", { type: "string", description: "Path to compainy.json" })
  let config = defaults
  const blockedUntil = new Map<string, number>()
  const tried = new Set<string>() // One attempt per model, even with a zero cooldown.
  const canRetry = (key: string) => !tried.has(key) && (blockedUntil.get(key) ?? 0) <= Date.now()
  type Request = ModelRouteRequest<State>
  let last: Request["previous"]
  let alternatives: string[] = []
  let lastAvailable: Request["model"][] = []
  let pending: Request["failed"]
  function block(key: string, error?: string) {
    const until = cooldown(config, error)
    if (until === undefined) return false
    blockedUntil.set(key, until)
    tried.add(key)
    return true
  }
  const authors = new Set<string>()
  let step: Step = "work", rounds = 0, edited = false, moved = false, reply = ""

  pi.on("input", ({ source }) => {
    if (source === "extension") return
    authors.clear()
    step = "work"
    rounds = 0
    edited = moved = false
  })
  pi.on("agent_settled", () => {
    tried.clear()
    last = pending = undefined
  })
  pi.on("message_end", ({ message: m }) => {
    if (m.role === "toolResult" && !m.isError && config.editTools.includes(m.toolName)) edited = true
    if (m.role !== "assistant") return
    reply = text(m)
    const key = `${m.provider}/${m.model}`
    if (m.stopReason === "error") {
      if (m.content.length || !block(key, m.errorMessage)) last = undefined
    } else {
      tried.clear()
      if (step !== "check" && m.provider) authors.add(m.provider)
      if (m.stopReason === "stop" || m.stopReason === "toolUse") blockedUntil.delete(key)
    }
  })
  pi.on("agent_before_settle", ({ outcome, entries, context }, ctx) => {
    if (ctx.model?.provider !== "compainy" || !last) return
    // Omit a terminal plan error only when another eligible model can replay the request.
    if (outcome === "error" && tried.has(id(last.model))) {
      const entry = context.contextEntries.findLast(e => e.messages.length)
      const message = entry?.messages.at(-1)
      if (!entry || message?.role !== "assistant" || message.stopReason !== "error" ||
          last.model.provider !== message.provider || last.model.id !== message.model) return
      if (!ctx.modelRegistry.getAvailable().some(m => alternatives.includes(id(m)) && canRetry(id(m)))) return
      pending = { ...last, message }
      return { entries: [...entries, { type: "context_edit", targetId: entry.sourceEntry.id, replacement: null }], continue: true }
    }
    if (outcome !== "completed") return
    if (step !== "check") authors.add(last.model.provider)
    const action = next(config, step, last.thinkingLevel ?? "off", edited, rounds, reply)
    if (!action) { step = "work"; return }
    if (action === "check") {
      const available = ctx.modelRegistry?.getAvailable() ?? lastAvailable
      const tokens = ctx.getContextUsage?.()?.tokens ?? undefined
      const eligible = available.some(m => config.routes[config.checkRole]?.includes(id(m)) &&
        !authors.has(m.provider) && (tokens === undefined || fits(m, tokens, config.contextReserve)))
      if (!eligible) { step = "work"; return }
      rounds++
    }
    step = action
    edited = false
    moved = true
    const content = action === "check" ? config.checkPrompt : config.fixPrompt
    return { entries: [...entries, { type: "custom_message", customType: `compainy-${step}`, content, display: true }], continue: true }
  })

  pi.registerVirtualModel<State>({
    provider: "compainy", id: "auto", name: "Compainy", thinkingLevels: levels,
    async route(request, ctx) {
      config = loadConfig(ctx, pi.getFlag("compainy-config") as string | undefined)
      const { previous, messages, signal, state } = request
      const direct = request.reason === "direct"
      const failed = direct ? undefined : pending ?? request.failed
      const reason = failed ? "retry" : request.reason
      const registry = ctx.modelRegistry
      const choice = reason !== "user" ? undefined : await classify(config, messages, state, async (key, input) => {
        const [provider, ...name] = key.split("/")
        const model = registry.findOfType("classifier", provider, name.join("/"))
        if (model) return registry.classify(model, input, { signal })
      })
      signal?.throwIfAborted()
      let lock = reason === "continuation" && !moved && previous ? id(previous.model) : undefined
      if (failed && (failed.message.content?.length || !block(id(failed.model), failed.message.errorMessage))) lock = id(failed.model)
      const available = registry.getAvailable()
      const tokens = direct ? undefined : ctx.getContextUsage()?.tokens ?? undefined
      const plan = route(config, available, {
        messages, state, choice, step, direct, lock, previous: previous && id(previous.model),
        ceiling: request.thinkingLevel, effort: failed?.thinkingLevel ?? state?.effort ?? previous?.thinkingLevel,
        tokens, blocked: blockedUntil, authors: [...authors],
      })
      const { candidates, thinkingLevel, role } = plan
      const model = failed && !lock ? candidates.find(m => canRetry(id(m))) ?? candidates[0] : candidates[0]
      if (!model) throw Error(`No available provider for ${direct ? reason : role}`)
      if (!direct) {
        pending = undefined
        moved = false
        last = { model, thinkingLevel }
        alternatives = candidates.map(id)
        lastAvailable = available
      }
      trace("%j", { reason, step, choice, role, key: id(model), thinkingLevel })
      return { model, thinkingLevel, state: plan.commit(model) }
    },
  })
}
