// EVAL='{"split":"tune","configs":["compainy.example.json"],"classifiers":[]}' pi -ne -e .agents/skills/review-models/eval.ts --no-mcp --no-session -p x </dev/null
// Scores classifiers and configs on the made-up prompts in prompts.json, through the real router.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent"
import { classify, configure, route, type Config } from "../../../core.ts"

type Case = [role: string, effort: string, prompt: string, before?: { role: string, prompt: string, tools: string[] }]
const levels = ["off", "low", "medium", "high"]

async function score(ctx: ExtensionContext, cases: Case[], config: Config) {
  const [provider, ...id] = config.classifier.split("/")
  const model = ctx.modelRegistry.findOfType("classifier", provider, id.join("/"))
  if (!model) throw Error(`Missing classifier: ${config.classifier}`)
  let error: string | undefined
  let role = 0, effort = 0, near = 0, failed = 0
  const times: number[] = [], misses: string[] = []
  for (const [wantRole, wantEffort, prompt, before] of cases) {
    const messages = [
      ...(before ? [{ role: "user", content: before.prompt }, ...before.tools.map(toolName => ({ role: "toolResult", toolName }))] : []),
      { role: "user", content: prompt },
    ]
    const started = performance.now()
    const state = before && { role: before.role, key: "" }
    const choice = await classify(config, messages, state, async (_, input) => {
      const result = await ctx.modelRegistry.classify(model, input)
      if (result.stopReason !== "stop") { failed++; error = result.errorMessage }
      return result
    })
    const result = route(config, [], { messages, state, choice, ceiling: "high" })
    times.push(performance.now() - started)
    const got = result.role
    const gap = Math.abs(levels.indexOf(result.thinkingLevel) - levels.indexOf(wantEffort))
    if (got === wantRole) role++
    if (gap === 0) effort++
    if (gap <= 1) near++
    if (got !== wantRole || gap) misses.push(`${wantRole}/${wantEffort} got ${got}/${result.thinkingLevel}: ${prompt.slice(0, 60)}`)
  }
  times.sort((a, b) => a - b)
  const at = (q: number) => Math.round(times[Math.floor(q * (times.length - 1))])
  return { role, effort, near, failed, of: cases.length, p50: at(.5), p95: at(.95), misses, error }
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_, ctx) => {
    const { split = "tune", configs = ["compainy.example.json"], classifiers = [], verbose } = JSON.parse(process.env.EVAL ?? "{}")
    const cases = JSON.parse(readFileSync(join(import.meta.dirname, "prompts.json"), "utf8"))[split]
    await Promise.all(configs.map(async (file: string) => {
      const config = JSON.parse(readFileSync(file, "utf8"))
      await Promise.all((classifiers.length ? classifiers : [config.classifier]).map(async (classifier: string) => {
        const { misses, ...totals } = await score(ctx, cases, configure({ ...config, classifier }))
        process.stderr.write(JSON.stringify({ file, classifier, ...totals }) + (verbose ? `\n  ${misses.join("\n  ")}` : "") + "\n")
      }))
    }))
    process.exit()
  })
}
