// EVAL='{"split":"tune","configs":["compainy.example.json"],"classifiers":[]}' pi -ne -e .agents/skills/review-models/eval.ts --no-mcp --no-session -p x </dev/null
// Scores classifiers and configs on the made-up prompts in prompts.json, through the real router.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent"
import compainy from "../../../router.ts"

type Case = [role: string, effort: string, prompt: string, before?: { role: string, prompt: string, tools: string[] }]
const levels = ["off", "low", "medium", "high"]

async function score(ctx: ExtensionContext, cases: Case[], flag: string) {
  let route: any, answers: any
  compainy({ registerFlag() {}, on() {}, getFlag: () => flag, registerVirtualModel: (m: any) => { route = m.route } } as any)
  const { routes } = JSON.parse(readFileSync(flag, "utf8"))
  const models = Object.values(routes).flat().map(key => {
    const [provider, ...id] = (key as string).split("/")
    return { provider, id: id.join("/"), input: ["text", "image"], contextWindow: 1e6 }
  })
  const modelRegistry = {
    getAvailable: () => models,
    findOfType: (...args: any) => (ctx.modelRegistry.findOfType as any)(...args),
    async classify(...args: any) {
      answers = await (ctx.modelRegistry.classify as any)(...args)
      return answers
    },
  }
  const fake = { modelRegistry, cwd: ctx.cwd, isProjectTrusted: () => false, getContextUsage: () => undefined }
  let role = 0, effort = 0, near = 0, failed = 0
  const times: number[] = [], misses: string[] = []
  for (const [wantRole, wantEffort, prompt, before] of cases) {
    const messages = [
      ...(before ? [{ role: "user", content: before.prompt }, ...before.tools.map(toolName => ({ role: "toolResult", toolName }))] : []),
      { role: "user", content: prompt },
    ]
    const started = performance.now()
    const result = await route({ reason: "user", thinkingLevel: "high", messages, state: before && { role: before.role, key: "" } }, fake)
    times.push(performance.now() - started)
    if (answers?.stopReason !== "stop") failed++
    const gap = Math.abs(levels.indexOf(result.thinkingLevel) - levels.indexOf(wantEffort))
    if (result.state?.role === wantRole) role++
    if (gap === 0) effort++
    if (gap <= 1) near++
    if (result.state?.role !== wantRole || gap) misses.push(`${wantRole}/${wantEffort} got ${result.state?.role}/${result.thinkingLevel}: ${prompt.slice(0, 60)}`)
  }
  times.sort((a, b) => a - b)
  const at = (q: number) => Math.round(times[Math.floor(q * (times.length - 1))])
  return { role, effort, near, failed, of: cases.length, p50: at(.5), p95: at(.95), misses, error: failed ? answers?.errorMessage : undefined }
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_, ctx) => {
    const { split = "tune", configs = ["compainy.example.json"], classifiers = [], verbose } = JSON.parse(process.env.EVAL ?? "{}")
    const cases = JSON.parse(readFileSync(join(import.meta.dirname, "prompts.json"), "utf8"))[split]
    const dir = mkdtempSync(join(tmpdir(), "compainy-eval-"))
    await Promise.all(configs.map(async (file: string, n: number) => {
      const config = JSON.parse(readFileSync(file, "utf8"))
      await Promise.all((classifiers.length ? classifiers : [config.classifier]).map(async (classifier: string, i: number) => {
        const flag = join(dir, `${n}-${i}.json`)
        writeFileSync(flag, JSON.stringify({ ...config, classifier }))
        const { misses, ...totals } = await score(ctx, cases, flag)
        process.stderr.write(JSON.stringify({ file, classifier, ...totals }) + (verbose ? `\n  ${misses.join("\n  ")}` : "") + "\n")
      }))
    }))
    rmSync(dir, { recursive: true })
    process.exit()
  })
}
