// node --test
import assert from "node:assert/strict"
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import compainy from "./router.ts"

const model = (provider, id) => ({ provider, id, input: ["text"], contextWindow: 128_000 })
const general = model("claude-code-cli", "opus")
const research = model("antigravity", "gemini-4-neon")
const review = model("openai-codex", "gpt-6.3-astra")
const fallback = { ...model("claude-code-cli", "fable"), input: ["text", "image"], contextWindow: 256_000 }
const user = content => ({ role: "user", content })

const example = join(import.meta.dirname, "compainy.example.json")

function setup(models = [general, review, fallback], options = { flag: example }) {
  const calls = []
  const handlers = {}
  let route
  compainy({
    registerFlag(name) { assert.equal(name, "compainy-config") },
    getFlag() { return options.flag },
    registerVirtualModel(definition) { route = definition.route },
    on(event, handler) { handlers[event] = handler },
  })

  function run({ role = "review", effort = "medium", probabilities = {}, tokens, ...request } = {}) {
    const modelRegistry = {
      getAvailable: () => models,
      findOfType: (type, provider, id) => ({ type, provider, id }),
      async classify(model, input) {
        calls.push({ model, input })
        if (role === null) return { stopReason: "error", answers: {} }
        const answers = {
          role: { type: "choice", choice: role, probabilities },
          effort: { type: "choice", choice: effort },
        }
        return { stopReason: "stop", answers }
      },
    }
    const ctx = {
      modelRegistry,
      cwd: options.cwd ?? process.cwd(),
      isProjectTrusted: () => options.trusted ?? false,
      getContextUsage: () => ({ tokens }),
    }
    return route({ reason: "user", messages: [user("Change it")], thinkingLevel: "high", ...request }, ctx)
  }
  const pick = async request => (await run(request)).model.id
  function fail({ provider, id }, errorMessage) {
    const message = { role: "assistant", provider, model: id, content: [], stopReason: "error", errorMessage }
    handlers.message_end({ message })
    const context = { contextEntries: [{ sourceEntry: { id: "failed" }, messages: [message] }] }
    return handlers.agent_before_settle({ outcome: "error", entries: [], context }, {
      model: { provider: "compainy" }, modelRegistry: { getAvailable: () => models },
    })
  }
  return { run, pick, calls, fail, messageEnd: handlers.message_end, handlers }
}

function workspace(t) {
  const { path, remove } = mkdtempDisposableSync(join(tmpdir(), "compainy-"))
  t.after(remove)
  return path
}

const config = (primary, classifier, code = "custom/code") => JSON.stringify({ classifier, routes: {
  general: [primary], review: [code],
} })

function setupWith(t, settings, models) {
  const flag = join(workspace(t), "compainy.json")
  writeFileSync(flag, JSON.stringify({ ...JSON.parse(readFileSync(example, "utf8")), ...settings }))
  return setup(models, { flag })
}

test("config precedence respects project trust", async t => {
  const cwd = workspace(t)
  mkdirSync(join(cwd, ".pi"))
  const env = { PI_CODING_AGENT_DIR: cwd }
  t.mock.property(process, "env", env)
  const options = { cwd }
  const files = { global: "compainy.json", project: ".pi/compainy.json", env: "env.json", flag: "flag.json" }
  for (const [name, file] of Object.entries(files)) writeFileSync(join(cwd, file), config(`custom/${name}`))
  const { pick } = setup(Object.keys(files).map(name => model("custom", name)), options)
  assert.equal(await pick(), "global")
  options.trusted = true
  assert.equal(await pick(), "project")
  env.COMPAINY_CONFIG = files.env
  assert.equal(await pick(), "env")
  options.flag = files.flag
  assert.equal(await pick(), "flag")
})

test("reloading config drops removed models and classifiers", async t => {
  const flag = join(workspace(t), "routes.json")
  const models = ["chat", "code", "other"].map(name => model("custom", name))
  const { run, pick, calls } = setup(models, { flag })
  writeFileSync(flag, config("custom/chat", "decisions/nested/id"))
  const { state, ...previous } = await run()
  assert.equal(previous.model.id, "code")
  assert.deepEqual(calls[0].model, { type: "classifier", provider: "decisions", id: "nested/id" })
  writeFileSync(flag, config("custom/other", undefined, "custom/chat"))
  assert.equal(await pick(), "other")
  assert.equal(await pick({ state, previous }), "other")
  assert.equal(await pick({ reason: "direct", previous }), "other")
  assert.equal(await pick({ state, previous, reason: "continuation" }), "chat")
  assert.equal(calls.length, 1)
})

test("config errors name the file and clear after repair", async t => {
  const flag = join(workspace(t), "bad.json")
  const { run, pick } = setup([model("custom", "chat")], { flag })
  await assert.rejects(run(), /bad\.json.*ENOENT/)
  for (const [text, error] of [
    ["private input", /bad\.json: Invalid JSON$/],
    ["{}", /bad\.json: missing routes\.general/],
    ['{ "route": {} }', /bad\.json: unknown setting route/],
  ]) {
    writeFileSync(flag, text)
    await assert.rejects(run(), error)
  }
  writeFileSync(flag, config("custom/chat"))
  assert.equal(await pick(), "chat")
})

test("classifier input keeps the final instruction and omits private output", async () => {
  const { run, calls } = setup()
  const { state } = await run({ role: "general" })
  const prompt = "x".repeat(100_000) + "review this patch"
  const messages = [
    user("Build it"),
    { role: "assistant", content: "private reply" },
    { role: "toolResult", toolName: "bash", content: "private output" },
    user([{ type: "text", text: prompt }]),
  ]
  const result = await run({ messages, state, role: "review", effort: "low" })
  assert.equal(result.model.id, review.id)
  assert.equal(result.state.role, "review")
  assert.equal(result.thinkingLevel, "low")
  const input = JSON.stringify(calls.at(-1).input)
  assert.match(input, /review this patch/)
  assert.doesNotMatch(input, /private/)
  assert.ok(input.length < prompt.length)
})

test("the user's thinking level caps effort", async () => {
  const { run } = setup()
  for (const thinkingLevel of ["off", "low", "medium", "high"]) {
    const result = await run({ thinkingLevel, effort: "high" })
    assert.equal(result.thinkingLevel, thinkingLevel)
  }
})

test("routing survives classifier errors and honors cancellation", async () => {
  const { run, pick } = setup()
  const { state } = await run()
  assert.equal(await pick({ role: null }), general.id)
  assert.equal(await pick({ state, role: null, messages: [user("Also look at server.ts")] }), review.id)
  assert.equal(await pick({ state, role: "constructor" }), review.id)
  await assert.rejects(run({ role: null, signal: AbortSignal.abort() }), { name: "AbortError" })
})

test("a warm cache favors the current role in close calls", async t => {
  const models = [general, review, fallback]
  const sticky = setupWith(t, { cachePoints: 20 }, models)
  const { state, ...previous } = await sticky.run()
  function choose(cacheRead, ageMs, score, { pick } = sticky) {
    const last = { role: "assistant", timestamp: Date.now() - ageMs, usage: { cacheRead, cacheWrite: 0 } }
    const probabilities = { general: score, review: 1 - score }
    return pick({ previous, state, role: "general", probabilities, messages: [last, user("Explain it")] })
  }
  assert.equal(await choose(50_000, 0, 0.51), review.id)
  assert.equal(await choose(50_000, 0, 0.9), general.id)
  assert.equal(await choose(50_000, 3_600_000, 0.51), general.id)
  assert.equal(await choose(0, 0, 0.51), general.id)
  assert.equal(await choose(50_000, 0, 0.51, setup(models)), general.id) // Off by default
  models.splice(models.indexOf(review), 1)
  assert.equal(await choose(50_000, 0, 0.51), general.id)
})

test("tool loops, follow-ups, and transient retries stay on the current model", async () => {
  const { run, calls } = setup()
  const { state, ...previous } = await run({ effort: "low" })
  const failed = { ...previous, message: { errorMessage: "connection reset" } }
  assert.equal((await run({ reason: "continuation", state, previous, tokens: 150_000 })).model, fallback)
  for (const request of [
    { reason: "continuation", previous, tokens: 80_000 },
    { messages: [user("Go ahead!")], previous, role: "general" },
    { reason: "retry", failed },
  ]) {
    const result = await run({ state, ...request })
    assert.equal(result.model.id, previous.model.id)
    assert.equal(result.thinkingLevel, previous.thinkingLevel)
  }
  const direct = await run({ reason: "direct", previous })
  assert.equal(direct.model.id, previous.model.id)
  assert.equal(direct.thinkingLevel, "off")
  assert.equal(calls.length, 1)
})

test("a rate limit diverts requests for one minute", async t => {
  const { run, pick } = setup()
  t.mock.timers.enable({ apis: ["Date"] })

  const { state, ...previous } = await run({ effort: "low" })
  const failed = { ...previous, message: { errorMessage: "429 rate limit" } }
  const retry = await run({ reason: "retry", state, failed })
  assert.equal(retry.model.id, fallback.id)
  assert.equal(retry.thinkingLevel, previous.thinkingLevel)
  assert.equal(await pick(), fallback.id)
  assert.notEqual(await pick({ reason: "direct", previous }), previous.model.id)

  t.mock.timers.tick(60_000)
  assert.equal(await pick(), previous.model.id)
})

test("a weekly limit switches models without reclassifying the prompt", async t => {
  t.mock.timers.enable({ apis: ["Date"] })
  const s = setup()
  const first = await s.run({ role: "general", effort: "low" })
  const weeklyLimit = "claude-code-pi: You've hit your weekly limit · resets Dec 31, 10pm (America/Los_Angeles) · out of usage credits"
  assert.deepEqual(s.fail(first.model, weeklyLimit), {
    entries: [{ type: "context_edit", targetId: "failed", replacement: null }], continue: true,
  })
  const next = await s.run({ state: first.state })
  assert.equal(next.model, review)
  assert.equal(next.state.role, "general")
  assert.equal(next.thinkingLevel, "low")
  assert.equal(s.calls.length, 1)
  s.handlers.agent_settled()
  assert.equal(await s.pick({ role: "general" }), review.id)
  t.mock.timers.tick(60_000)
  assert.equal(await s.pick({ role: "general" }), general.id)
})

test("after a tool call, fallback tries each model once even with no cooldown", async t => {
  const s = setupWith(t, { cooldownSeconds: 0 })
  const { state, ...previous } = await s.run({ role: "general" })
  assert.ok(s.fail(previous.model, "You've hit your weekly limit"))
  const next = await s.run({ reason: "continuation", previous, state })
  assert.equal(next.model, review)
  assert.equal(s.fail(next.model, "usage_limit_exceeded"), undefined)
})

test("unrelated errors and exhausted roles stop the run", async () => {
  const s = setup([general, review])
  await s.run({ role: "general" })
  assert.equal(s.fail(general, "context length limit exceeded"), undefined)
  await s.run()
  assert.ok(s.fail(review, "out of usage credits"))
  const only = setup([review])
  await only.run()
  assert.equal(only.fail(review, "out of usage credits"), undefined)
  assert.equal(await s.pick({ reason: "direct", previous: { model: review } }), general.id)
})

test("a transient retry that ends in a bad request stops", async () => {
  const models = [general]
  const s = setup(models)
  const { state, ...previous } = await s.run({ role: "general" })
  const failed = { ...previous, message: { errorMessage: "429" } }
  await s.run({ reason: "retry", failed, state })
  models.push(review)
  assert.equal(s.fail(general, "bad request"), undefined)
})

test("a successful response clears the cooldown early", async () => {
  const { run, pick, messageEnd } = setup()
  const { state, ...previous } = await run()
  const message = { role: "assistant", content: [], provider: review.provider, model: review.id }
  messageEnd({ message: { ...message, stopReason: "error", errorMessage: "insufficient credits" } })
  assert.equal(await pick({ previous, state }), fallback.id)
  assert.equal(await pick({ reason: "continuation", previous, state }), review.id)
  messageEnd({ message: { ...message, stopReason: "stop" } })
  assert.equal(await pick(), review.id)
})

test("vision and context preferences never empty the pool", async () => {
  const { pick } = setup()
  assert.equal(await pick({ messages: [user([{ type: "image" }])] }), general.id)
  assert.equal(await pick({ messages: [user([{ type: "text", text: "Build this" }, { type: "image" }])] }), fallback.id)
  assert.equal(await pick({ tokens: 150_000 }), fallback.id)
  assert.equal(await setup([review]).pick({ tokens: 150_000 }), review.id)
  assert.equal(await setup([fallback]).pick(), fallback.id)
  await assert.rejects(setup([]).pick(), /No available provider for review/)
})

test("custom roles and settings override the defaults", async t => {
  const { run, pick, calls, messageEnd } = setupWith(t, {
    defaultRole: "docs",
    routes: { docs: ["claude-code-cli/fable"], review: ["openai-codex/gpt-6.3-astra", "claude-code-cli/fable"] },
    roles: { docs: "Write docs." },
    effort: { off: "Trivial.", high: "Hard." },
    followUp: "^onward$",
    promptHead: 6, promptTail: 1, priorPrompt: 0, toolNames: 0,
    cooldownSeconds: 5, cooldownErrors: "teapot",
    directModels: ["claude-code-cli/fable"], directThinking: "medium",
  })
  t.mock.timers.enable({ apis: ["Date"] })
  const { state, ...previous } = await run({ effort: "off" })
  assert.equal(previous.model.id, review.id)
  assert.equal(previous.thinkingLevel, "off")
  const { role, effort } = calls[0].input.questions
  assert.deepEqual(role.criteria, { docs: "Write docs.", review: "Judge existing code, a diff, or a pull request and report problems, without being asked to fix them." })
  assert.deepEqual(effort.criteria, { off: "Trivial.", high: "Hard." })
  assert.equal(await pick({ role: null }), fallback.id)

  await run({ state, previous, messages: [user("Onward")] })
  assert.equal(calls.length, 2)
  await run({ state, previous, messages: [user("earlier"), { role: "toolResult", toolName: "bash" }, user("0123456789")] })
  const { prompt, prior, tools } = calls[2].input.state
  assert.deepEqual([prompt, prior, tools], ["012345…9", "", []])

  const direct = await run({ reason: "direct", previous })
  assert.equal(direct.model.id, fallback.id)
  assert.equal(direct.thinkingLevel, "medium")

  const message = { role: "assistant", content: [], provider: review.provider, model: review.id, stopReason: "error" }
  messageEnd({ message: { ...message, errorMessage: "429" } })
  assert.equal(await pick(), review.id)
  messageEnd({ message: { ...message, errorMessage: "I'm a TEAPOT" } })
  assert.equal(await pick(), fallback.id)
  t.mock.timers.tick(5_000)
  assert.equal(await pick(), review.id)
})

const edit = { message: { role: "toolResult", toolName: "edit" } }
const says = text => ({ message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text }] } })
const settle = ({ handlers }, outcome = "completed", provider = "compainy") =>
  handlers.agent_before_settle({ outcome, entries: [] }, { model: { provider } })

async function startCheck() {
  const s = setup([general, review, fallback, research])
  s.handlers.input({ source: "interactive" })
  const { state, ...previous } = await s.run({ role: "general" })
  s.messageEnd(edit)
  s.messageEnd(says("Done"))
  const check = settle(s)
  assert.equal(check.continue, true)
  assert.match(check.entries[0].content, /^Check the work/)

  const reviewer = await s.run({ reason: "continuation", state, previous })
  assert.equal(reviewer.model.id, review.id)
  assert.equal(reviewer.thinkingLevel, "high")
  assert.equal(reviewer.state, state)
  return { s, state, previous, reviewer }
}

test("a credit limit switches reviewers without changing who fixes the work", async () => {
  const { s, state, previous, reviewer } = await startCheck()
  assert.ok(s.fail(reviewer.model, "out of usage credits"))
  await s.run({ reason: "direct" }) // Compaction must not consume the retry.
  const next = await s.run({ reason: "continuation", state, previous })
  assert.equal(next.model, research)
  assert.equal(next.state, state)
  assert.equal(next.thinkingLevel, "high")
  s.messageEnd(says("Missed an edge case"))
  assert.match(settle(s).entries[0].content, /^Verify each problem/)
  assert.equal(await s.pick({ reason: "continuation", state, previous: next }), general.id)
})

test("another provider checks edited work, and the original model fixes it", async () => {
  const { s, state, reviewer } = await startCheck()
  const during = { reason: "continuation", state, previous: { model: reviewer.model, thinkingLevel: "high" } }
  assert.equal(await s.pick(during), review.id)
  const failed = { ...during.previous, message: { errorMessage: "429" } }
  assert.equal(await s.pick({ reason: "retry", state, failed }), research.id)

  s.messageEnd(says("1. It loses cents."))
  assert.match(settle(s).entries[0].content, /^Verify each problem/)
  assert.equal(await s.pick(during), general.id)
  s.messageEnd(edit)
  s.messageEnd(says("Fixed"))
  assert.equal(settle(s), undefined)
  assert.equal(s.calls.length, 1)
})

test("checks stop when work passes and skip work that doesn't need them", async () => {
  const s = setup()
  const work = async (effort, message = edit) => {
    s.handlers.input({ source: "interactive" })
    await s.run({ role: "general", effort })
    s.messageEnd(message)
  }
  await work("medium")
  assert.ok(settle(s))
  s.messageEnd(says("`No problems found.` Added a toggle."))
  assert.equal(settle(s), undefined)
  s.handlers.input({ source: "extension" })
  assert.equal((await s.run({ role: "general", effort: "medium" })).model, general)
  await work("medium")
  assert.ok(settle(s))
  s.messageEnd(says("No problems found in worker.ts, except server.ts is broken."))
  assert.match(settle(s).entries[0].content, /^Verify each problem/)
  await work("medium")
  assert.ok(settle(s))
  s.messageEnd(says("Checked worker.ts:\nNo problems found in worker.ts.\nChecked server.ts:\n1. Crash."))
  assert.match(settle(s).entries[0].content, /^Verify each problem/)
  await work("medium")
  assert.ok(settle(s))
  s.messageEnd(says("**No problems found.** Added a toggle."))
  assert.equal(settle(s), undefined)
  await work("medium")
  assert.equal(s.handlers.agent_before_settle({ outcome: "completed", entries: [] }, {
    model: { provider: "compainy" }, modelRegistry: { getAvailable: () => [general, review] },
    getContextUsage: () => ({ tokens: 120_000 }),
  }), undefined)
  await work("low")
  assert.equal(settle(s), undefined)
  await work("high", { message: { ...edit.message, isError: true } })
  assert.equal(settle(s), undefined)
  await work("high", { message: { ...edit.message, toolName: "read" } })
  assert.equal(settle(s), undefined)
  await work("high")
  assert.equal(settle(s, "aborted"), undefined)
  assert.equal(settle(s, "completed", "openai-codex"), undefined)
  assert.ok(settle(s))
})

test("a provider never reviews its own work while another is available", async () => {
  const { run, pick } = setup([review, fallback])
  const { state, ...previous } = await run({ role: "general" })
  assert.equal(previous.model.id, review.id)
  const first = await run({ role: "review", state, previous })
  assert.equal(first.model.id, fallback.id)
  assert.equal(await pick({ role: "review", state: first.state, previous: first }), fallback.id)
  assert.equal(await setup([review]).pick({ role: "review", state, previous }), review.id)
})

test("automatic checks exclude all authors, including other models from the same provider", async () => {
  const s = setup()
  const first = await s.run({ role: "general" })
  s.messageEnd({ message: { ...says("").message, provider: general.provider, model: general.id } })
  assert.ok(s.fail(first.model, "429"))
  const second = await s.run({ state: first.state })
  assert.equal(second.model, review)
  s.messageEnd(edit)
  assert.equal(settle(s), undefined)
})

test("a limit after partial output cannot trigger a replay", async () => {
  const s = setup()
  await s.run({ role: "general" })
  s.messageEnd({ message: { ...says("partial").message, provider: general.provider, model: general.id,
    stopReason: "error", errorMessage: "429" } })
  assert.equal(settle(s, "error"), undefined)
})
