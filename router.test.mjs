// Run offline: node --test router.test.mjs
import assert from "node:assert/strict"
import test from "node:test"
import compainy from "./router.ts"

const model = (provider, id) => ({ provider, id, input: ["text"], contextWindow: 128_000 })
const ask = model("antigravity", "gemini-4-neon")
const build = model("openai-codex", "gpt-6.3-astra")
const review = { ...model("claude-code-cli", "fable"), input: ["text", "image"], contextWindow: 256_000 }
const user = content => ({ role: "user", content })

function setup(models = [ask, build, review]) {
  const calls = []
  let route, messageEnd
  compainy({
    registerVirtualModel(definition) { route = definition.route },
    on(event, handler) { if (event === "message_end") messageEnd = handler },
  })

  function run({ role = "build", effort = "medium", probabilities = {}, tokens, ...request } = {}) {
    const modelRegistry = {
      getAvailable: () => models,
      getAvailableOfType: async () => [{ id: "cloudflare/clef" }],
      async classify(_, input) {
        calls.push(input)
        if (role === null) throw Error("offline")
        const answers = {
          role: { type: "choice", choice: role, probabilities },
          effort: { type: "choice", choice: effort },
        }
        return { stopReason: "stop", answers }
      },
    }
    const ctx = { modelRegistry, getContextUsage: () => ({ tokens }) }
    return route({ reason: "user", messages: [user("Change it")], thinkingLevel: "high", ...request }, ctx)
  }
  const pick = async request => (await run(request)).model.id
  return { run, pick, calls, messageEnd }
}

test("Clef sees the final instruction but not assistant or tool output", async () => {
  const { run, calls } = setup()
  const { state } = await run()
  const prompt = "x".repeat(100_000) + "review this patch"
  const messages = [
    user("Build it"),
    { role: "assistant", content: "private reply" },
    { role: "toolResult", toolName: "bash", content: "private output" },
    user([{ type: "text", text: prompt }]),
  ]
  const result = await run({ messages, state, role: "review", effort: "low" })
  assert.equal(result.model.id, review.id)
  assert.equal(result.thinkingLevel, "low")
  const input = JSON.stringify(calls.at(-1))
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

test("fall back on classifier errors, but honor cancellation", async () => {
  const { run, pick } = setup()
  const { state } = await run()
  assert.equal(await pick({ role: null }), ask.id)
  assert.equal(await pick({ state, role: "constructor" }), build.id)
  await assert.rejects(run({ role: null, signal: AbortSignal.abort() }), { name: "AbortError" })
})

test("a warm cache favors the current role in close calls", async () => {
  const { run, pick } = setup()
  const { state, ...previous } = await run()
  function choose(cacheRead, ageMs, score) {
    const last = { role: "assistant", timestamp: Date.now() - ageMs, usage: { cacheRead, cacheWrite: 0 } }
    const probabilities = { review: score, build: 1 - score }
    return pick({ previous, state, role: "review", probabilities, messages: [last, user("Check it")] })
  }
  assert.equal(await choose(50_000, 0, 0.51), build.id)
  assert.equal(await choose(50_000, 0, 0.9), review.id)
  assert.equal(await choose(50_000, 3_600_000, 0.51), review.id)
  assert.equal(await choose(0, 0, 0.51), review.id)
})

test("tool loops, follow-ups, and transient retries stay on the current model", async () => {
  const { run, calls } = setup()
  const { state, ...previous } = await run({ effort: "low" })
  const initialCalls = calls.length
  const failed = { ...previous, message: { errorMessage: "connection reset" } }
  for (const request of [
    { reason: "continuation", previous, tokens: 150_000 },
    { messages: [user("Go ahead!")], previous, role: "ask" },
    { reason: "retry", failed },
  ]) {
    const result = await run({ state, ...request })
    assert.equal(result.model.id, previous.model.id)
    assert.equal(result.thinkingLevel, previous.thinkingLevel)
  }
  const direct = await run({ reason: "direct", previous })
  assert.equal(direct.model.id, previous.model.id)
  assert.equal(direct.thinkingLevel, "off")
  assert.equal(calls.length, initialCalls)
})

test("a rate limit triggers failover until the cooldown ends", async t => {
  const { run, pick } = setup()
  let now = 100_000
  t.mock.method(Date, "now", () => now)

  const { state, ...previous } = await run({ effort: "low" })
  const failed = { ...previous, message: { errorMessage: "429 rate limit" } }
  const fallback = await run({ reason: "retry", state, failed })
  assert.equal(fallback.model.id, review.id)
  assert.equal(fallback.thinkingLevel, previous.thinkingLevel)
  assert.equal(await pick(), review.id)
  assert.notEqual(await pick({ reason: "direct", previous }), previous.model.id)

  now += 3_600_000
  assert.equal(await pick(), previous.model.id)
})

test("a successful response clears the cooldown early", async () => {
  const { run, pick, messageEnd } = setup()
  const { state, ...previous } = await run()
  const message = { role: "assistant", provider: build.provider, model: build.id }
  messageEnd({ message: { ...message, stopReason: "error", errorMessage: "insufficient credits" } })
  assert.equal(await pick({ previous, state }), review.id)
  assert.equal(await pick({ reason: "continuation", previous, state }), build.id)
  messageEnd({ message: { ...message, stopReason: "stop" } })
  assert.equal(await pick(), build.id)
})

test("prefer vision and context fit without excluding the only model", async () => {
  const { pick } = setup()
  assert.equal(await pick({ messages: [user([{ type: "image" }])] }), review.id)
  assert.equal(await pick({ tokens: 150_000 }), review.id)
  assert.equal(await setup([build]).pick({ tokens: 150_000 }), build.id)
  await assert.rejects(setup([ask]).pick())
})
