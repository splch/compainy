// Exercise Roam's real catalogs and hooks, replacing only the network streams.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { mock } from 'node:test';
import pi, { aliases } from './router.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/pi-roam/v1';
import { ids, testPlugin } from '@earendil-works/pi-roam/v1/testing';
import * as worker from '@earendil-works/pi-roam/v1/worker';

// Server startup and direct Node imports don't exercise the worker's dependency checks.
const facet = await testPlugin(resolve('dist/roam'), { kind: 'worker', session: ids.session('s1') }, ctx);
await facet.close(ctx);

let fail, calls = [], problem = 'request failed';
const providersCalled = () => calls.map(([id]) => id);
mock.module('@earendil-works/pi-roam/v1/worker', { exports: { ...worker, async loadProvider(id) {
  const provider = await worker.loadProvider(id);
  if (fail === 'missing' && id === 'openai-codex') return { ...provider, getModels: () => [] };
  return { ...provider, async *streamSimple(model, context, options) {
    calls.push([id, options.reasoning, options.maxTokens, context.messages, model.contextWindow]);
    assert.equal(options.apiKey ?? options.headers.Authorization, 'fixture');
    const partial = { role: 'assistant', provider: id, model: model.id, content: [], stopReason: 'pending' };
    if (fail === 'throw') throw new Error(problem);
    yield { type: 'start', partial };
    if (fail === 'partial') {
      partial.content.push({ type: 'text', text: '' });
      yield { type: 'text_start', contentIndex: 0, partial };
      partial.content[0].text = 'partial';
      yield { type: 'text_delta', contentIndex: 0, delta: 'partial', partial };
    }
    const errorMessage = typeof fail === 'function' ? fail(id, context.messages) :
      fail === id || fail === 'partial' ? problem : fail?.[id];
    if (errorMessage) yield { type: 'error', reason: 'error', error: { ...partial, stopReason: 'error', errorMessage } };
    else yield { type: 'done', reason: 'stop', message: { ...partial, stopReason: 'stop' } };
  } };
} } });
const parts = {};
const typed = {};
const self = { contribute: (key, [part]) => parts[key.name] = part, registry: () => typed };
(await import('./dist/roam/worker.ts')).default.setup({ serve: (_, init) => init({}, self) }, self);
const provider = await parts['pi.providers.code'].load();
const hold = (...logins) => parts['pi.harness.interface-parts'].part(logins);
const login = (id, method = 'oauth', source = 'OAuth') => ({
  kind: `pi.providers.${id}`, granted: new Set(['use']), ref: {
    info: { value: { providerType: id, method, status: 'signedIn' } },
    authorize: async () => ({ source, auth: id === 'google-ai-ultra' ? { headers: { Authorization: 'fixture' } } : { apiKey: 'fixture' } }),
  },
});
(await import('./dist/roam/server.ts')).default.setup({ serve() {} }, { contribute: (key, [part]) => parts[key.name] = part });
const model = await parts['pi.providers.model-definitions'].definition('router', 'auto');
const stream = (messages, options) => provider.streamSimple(model, {
  messages: messages.map((m, timestamp) => ({ timestamp, content: [], usage: { totalTokens: 0 }, ...m })),
}, { reasoning: 'high', ...options });
const ask = (content, previous = []) => stream([...previous, { role: 'user', content }]).result();
hold(login('anthropic', 'api_key'), login('openrouter'), login('openai-codex', 'oauth', 'configured key'));
assert.match((await ask('build')).errorMessage, /subscription/);
assert.deepEqual(calls, []);
const claudeLogin = login('anthropic'), codexLogin = login('openai-codex'), googleLogin = login('google-ai-ultra');
hold(codexLogin, claudeLogin, googleLogin);
assert.equal((await ask('Research')).provider, 'google-ai-ultra');
assert.equal(calls.at(-1)[1], 'high');
assert.equal((await ask('hello')).provider, 'anthropic');
assert.equal(calls.at(-1)[1], 'low');
const targets = [];
for (const prompt of ['build', 'review', 'research']) {
  const response = await ask(prompt);
  const target = (await worker.loadProvider(response.provider)).getModels().find(m => m.id === response.model);
  targets.push(target);
  assert.equal(calls.at(-1)[2], target.maxTokens);
}
assert.equal(model.contextWindow, Math.max(...targets.map(m => m.contextWindow)));
assert.equal(model.maxTokens, Math.min(...targets.map(m => m.maxTokens)));
await stream([{ role: 'user', content: 'build' }], { maxTokens: 512 }).result();
assert.equal(calls.at(-1)[2], 512);
// A preferred plan or tool continuation must not send a long chat to a smaller window.
const [opus, codex, gemini] = targets;
const used = (target, totalTokens) => ({ role: 'assistant', provider: target.provider, usage: { totalTokens } });
const long = used(opus, 300_000);
hold(googleLogin, claudeLogin, codexLogin);
calls = [];
assert.equal((await ask('review', [long])).provider, gemini.provider);
assert.equal((await ask('build', [used(opus, 1_010_000)])).provider, gemini.provider);
const tool = { role: 'toolResult', toolName: 'read', content: [{ type: 'text', text: 'x'.repeat(50_000) }] };
assert.equal((await stream([used(codex, 250_000), tool]).result()).provider, opus.provider);
assert.deepEqual(providersCalled(), [gemini.provider, gemini.provider, opus.provider]);
// After compaction the kept assistant's old usage no longer describes the prefix.
assert.equal((await ask('review', [{ role: 'user', content: 'summary', timestamp: 10 }, long])).provider, codex.provider);
hold(codexLogin);
calls = [];
assert.ok(worker.isContextOverflow(await ask('build', [long])));
assert.ok(worker.isContextOverflow(await ask('x'.repeat(1_000_000))));
assert.deepEqual(calls, []);
const nearLimit = [used(codex, codex.contextWindow - 1_000), { role: 'user', content: 'review' }];
assert.equal((await stream(nearLimit, { maxTokens: 512 }).result()).provider, codex.provider);
hold(codexLogin, claudeLogin, googleLogin);
const hooks = parts['pi.harness.parts'].part([{ thing: model.provider }]).hooks[0].handlers;
async function next(prompt, toolName, answer = { content: '' }) {
  const flags = new Map(); // A fresh task for every tool round.
  const api = { agent: async () => ({ model, thinkingLevel: 'high' }), memo: (key, value) => value ? flags.set(key, value) : flags.get(key) };
  const messages = [{ role: 'user', content: prompt }, { role: 'toolResult', toolName }];
  await hooks.beforeRequest({ messages }, api);
  return (await hooks.onYield(answer, api))?.continue;
}
assert.equal(await next('build', 'read'), undefined);
const check = await next('build', 'edit');
const author = { role: 'assistant', provider: opus.provider };
const request = { role: 'user', content: check };
const reviewing = [author, request];
async function unavailable(reason, history = reviewing) {
  const response = stream(history);
  assert.deepEqual((await Array.fromAsync(response)).map(e => e.type), ['done']);
  const answer = await response.result();
  assert.equal(answer.stopReason, 'stop');
  assert.equal(answer.api, 'compainy');
  assert.equal(answer.usage.totalTokens, 0);
  assert.equal(worker.contentText(answer.content), `Independent review unavailable: ${reason}.`);
  assert.equal(await next(check, 'read', answer), undefined);
}
assert.equal((await stream(reviewing).result()).provider, codex.provider);
assert.equal((await ask(check, [long])).provider, gemini.provider);
hold(codexLogin, claudeLogin);
fail = 'missing';
await unavailable('openai-codex: model unavailable');
fail = undefined;
await unavailable('openai-codex: conversation too long', [long, request]);
hold(codexLogin, claudeLogin, googleLogin);
for (const clean of ['No issues found.', '**No issues found.**', 'Ran tests.\n\nNo issues found.'])
  assert.equal(await next(check, 'read', { content: clean }), undefined);
const fix = await next(check, 'read', { content: 'No issues found in worker.ts, except server.ts is broken.' });
assert.ok(fix);
assert.equal((await ask(fix, [{ role: 'assistant', provider: 'openai-codex' }])).provider, 'anthropic');
assert.equal(await next(fix, 'write'), undefined);
fail = 'anthropic';
assert.equal((await ask('build')).provider, 'openai-codex');
assert.equal(calls.at(-2)[0], 'anthropic');
fail = 'partial';
for (const history of [[{ role: 'user', content: 'build' }], reviewing]) {
  calls = [];
  const partial = stream(history);
  assert.deepEqual((await Array.fromAsync(partial)).map(e => e.type), ['start', 'text_start', 'text_delta', 'error']);
  assert.match((await partial.result()).errorMessage, /interrupted/);
  assert.equal(calls.length, 1);
}

hold(claudeLogin);
for (fail of ['anthropic', 'throw']) {
  for (const [message, classify] of [['prompt is too long', worker.isContextOverflow], ['429 Too Many Requests', worker.isRetryableAssistantError]]) {
    problem = `${message}: fixture`;
    const error = await ask('build');
    assert.ok(classify(error));
    assert.doesNotMatch(error.errorMessage, /fixture|subscription/);
  }
}
problem = '400: fixture';
assert.equal((await ask('build')).errorMessage, 'Compainy: request failed.');
problem = 'You have hit your ChatGPT usage limit.';
assert.equal((await ask('build')).errorMessage, 'Compainy: plan usage limit reached.');
problem = '429 Too Many Requests';
hold(codexLogin, claudeLogin);
fail = 'anthropic';
calls = [];
const outage = await ask('build', [long]);
assert.ok(worker.isRetryableAssistantError(outage));
assert.equal(worker.isContextOverflow(outage), false);
assert.deepEqual(providersCalled(), [opus.provider]);
// A provider's tokenizer can reject a request that passed the local estimate.
const estimatedFit = used(opus, 250_000);
const rejected = 'Your input exceeds the context window of this model';
fail = { [codex.provider]: rejected, [opus.provider]: problem };
for (const prompt of ['review', 'build']) {
  calls = [];
  const mixed = await ask(prompt, [estimatedFit]);
  assert.deepEqual(providersCalled(), prompt === 'review' ? [codex.provider, opus.provider] : [opus.provider, codex.provider]);
  assert.equal(worker.isContextOverflow(mixed), false);
  assert.ok(worker.isRetryableAssistantError(mixed));
}
fail = { [codex.provider]: rejected, [opus.provider]: 'Plan usage limit reached' };
assert.match((await ask('review', [estimatedFit])).errorMessage, /usage limit/);
fail = { [codex.provider]: rejected, [opus.provider]: rejected };
assert.ok(worker.isContextOverflow(await ask('build', [estimatedFit])));
calls = [];
await unavailable('openai-codex: conversation too long', [estimatedFit, request]);
assert.deepEqual(providersCalled(), [codex.provider]);
assert.equal((await stream(reviewing, { signal: AbortSignal.abort() }).result()).stopReason, 'aborted');
problem = '429 Too Many Requests: fixture';
fail = 'openai-codex';
calls = [];
await unavailable('openai-codex: rate limited');
await unavailable('openai-codex: rate limited', [...reviewing, { role: 'assistant', provider: fail }, tool]);
assert.deepEqual(providersCalled(), [fail, fail]);
hold(claudeLogin, codexLogin, googleLogin);
fail = { [codex.provider]: '503: fixture', [gemini.provider]: 'Quota exceeded: fixture' };
calls = [];
await unavailable('openai-codex: temporarily unavailable; google-ai-ultra: usage limit reached');
assert.deepEqual(providersCalled(), [codex.provider, gemini.provider]);
fail = 'openai-codex';
assert.equal((await stream(reviewing).result()).provider, gemini.provider);
fail = undefined;
const denied = login('openai-codex');
denied.ref.authorize = async () => { throw new Error('needs-model'); };
hold(claudeLogin, denied);
await unavailable('openai-codex: check sign-in');
hold(claudeLogin, denied, googleLogin);
assert.equal((await stream(reviewing).result()).provider, 'google-ai-ultra');
const handoff = [{ role: 'user', content: 'build' }, { role: 'assistant', provider: 'google-ai-ultra' }, ...reviewing];
await unavailable('openai-codex: check sign-in', handoff);
hold(claudeLogin, googleLogin);
await unavailable('no independent provider available', handoff);
await unavailable('cannot identify the author', [request]);

// Plans can return 429 for both exhausted allowances and temporary throttling.
for (const [id, message] of [
  [gemini.provider, "You've reached your monthly Google AI Ultra allowance in third-party apps."],
  [gemini.provider, "You've reached today's Google AI Ultra limit."],
  [gemini.provider, 'Monthly Google AI Ultra allowance reached.'],
  [codex.provider, 'usage_limit_reached'],
  [codex.provider, 'subscription_sharing_usage_limit_exceeded'],
  [codex.provider, 'insufficient_quota'],
]) {
  hold(login(id));
  fail = { [id]: `429 ${message}: fixture` };
  await unavailable(`${id}: usage limit reached`);
  const exhausted = await ask('build');
  assert.equal(exhausted.errorMessage, 'Compainy: plan usage limit reached.');
  assert.equal(worker.isRetryableAssistantError(exhausted), false);
}
hold(googleLogin);
fail = { [gemini.provider]: '429 Rate limit exceeded. Please retry in 30 seconds.' };
await unavailable('google-ai-ultra: rate limited');
assert.ok(worker.isRetryableAssistantError(await ask('build')));

// Prefer a healthy reviewer that fits the full chat; fall back to a brief if none can.
hold(claudeLogin, codexLogin, googleLogin);
const task = { role: 'user', content: 'Fix the parser.' };
const edit = { type: 'toolCall', id: 'e', name: 'edit', arguments: { path: 'parser.ts' } };
const summary = { ...used(gemini, 300_000), content: [{ type: 'text', text: 'Fixed parsing.' }] };
const large = [
  { role: 'system', content: 'Policy', toolsAdded: [{ name: 'read' }, { name: 'old' }] },
  { role: 'user', content: 'Previous task' }, task,
  { ...used(gemini, 100), content: [edit] },
  { role: 'toolResult', toolCallId: 'e', toolName: 'edit', content: [{ type: 'text', text: 'x'.repeat(1_000_000) }] },
  { role: 'system', content: 'Update', toolsRemoved: [{ name: 'old' }] }, summary, request,
];
const original = structuredClone(large);
fail = undefined;
calls = [];
assert.equal((await stream(large).result()).provider, opus.provider);
assert.deepEqual(providersCalled(), [opus.provider]);
assert.equal(calls[0][3].length, large.length);
// Same with Anthropic as author: healthy Gemini gets the full multi-turn chat over Codex's brief.
calls = [];
assert.equal((await stream([{ role: 'user', content: 'Earlier rule.' }, task, long, request]).result()).provider, gemini.provider);
assert.deepEqual(providersCalled(), [gemini.provider]);
assert.equal(calls[0][3].length, 4);
// When the larger reviewer is throttled, Codex reviews with the brief.
fail = { [opus.provider]: '429 Too Many Requests' };
calls = [];
assert.equal((await stream(large).result()).provider, codex.provider);
assert.deepEqual(providersCalled(), [opus.provider, codex.provider]);
const brief = calls[1][3];
assert.deepEqual(worker.getCurrentTools(brief).map(t => t.name), ['read']);
assert.equal(worker.getCurrentSystemPrompt(brief), 'Policy\n\nUpdate');
assert.ok(brief.some(m => m.content === task.content));
assert.match(JSON.stringify(brief), /parser\.ts/);
assert.match(JSON.stringify(brief), /Fixed parsing/);
assert.doesNotMatch(JSON.stringify(brief), /Previous task|xxxxx/);
assert.deepEqual(large, original);
// Keep the active reviewer on its brief across tool rounds even if a larger reviewer recovers.
fail = undefined;
const reader = { ...used(codex, 900), content: [{ ...edit, id: 'r', name: 'read' }] };
const round = [...large, reader, { ...tool, toolCallId: 'r' }];
calls = [];
assert.equal((await stream(round).result()).provider, codex.provider);
assert.deepEqual(providersCalled(), [codex.provider]);
assert.deepEqual(calls.at(-1)[3].slice(0, -2), brief);
assert.equal(calls.at(-1)[3].at(-1).toolCallId, 'r');
// If both reviewers fail, report each provider's final failure without retrying throttled logins on brief.
fail = { [opus.provider]: '429 Too Many Requests', [codex.provider]: '429 Too Many Requests' };
calls = [];
await unavailable('openai-codex: rate limited; anthropic: rate limited', large);
assert.deepEqual(providersCalled(), [opus.provider, codex.provider]);
// A small review bill doesn't mean the original conversation shrank.
fail = { [opus.provider]: '429 Too Many Requests' };
assert.equal((await ask('review', [...round, used(codex, 15_000)])).provider, gemini.provider);
assert.equal(calls.at(-1)[3].length, round.length + 2);

// A provider can reject a request that passed the estimate. Try full on other reviewers before brief.
const near = [...large.slice(0, -2), { ...summary, usage: { totalTokens: 250_000 } }, request];
fail = (id, messages) => id === codex.provider && messages.length === near.length ? rejected : undefined;
calls = [];
assert.equal((await stream(near).result()).provider, opus.provider);
assert.deepEqual(providersCalled(), [codex.provider, opus.provider]);
assert.equal(calls[1][3].length, near.length);
hold(codexLogin, googleLogin);
calls = [];
assert.equal((await stream(near).result()).provider, codex.provider);
assert.deepEqual(providersCalled(), [codex.provider, codex.provider]);
fail = 'openai-codex';
calls = [];
await unavailable('openai-codex: rate limited', near);
assert.deepEqual(providersCalled(), [codex.provider]);
fail = undefined;
// Never drop the request to force a fit or ask a prior author to review.
calls = [];
await unavailable('openai-codex: conversation too long', [{ ...task, content: 'x'.repeat(1_000_000) }, summary, request]);
await unavailable('no independent provider available', [task, reader, summary, request]);
assert.deepEqual(calls, []);

// Honor contextWindow overrides configured on Roam model providers without watching excluded authors or leaking watches.
const earlier = { role: 'user', content: 'Earlier rule.' };
let stopped = 0, authorWatched = 0;
const watchedAuthor = login('anthropic');
watchedAuthor.ref.models = { watch: async () => { authorWatched++; return { value: { rows: [] }, stop: async () => {} }; } };
const wideCodex = login('openai-codex');
wideCodex.ref.models = {
  watch: async () => ({
    value: { rows: [{ model: codex.id, contextWindow: 872_000 }], moreAfter: false },
    stop: async () => { stopped++; },
  }),
};
hold(watchedAuthor, wideCodex, googleLogin);
calls = [];
const wideChat = [earlier, task, used(opus, 600_000), request];
assert.equal((await stream(wideChat).result()).provider, codex.provider);
assert.deepEqual(providersCalled(), [codex.provider]);
assert.equal(calls[0][3].length, wideChat.length);
assert.equal(calls[0][4], 872_000);
assert.equal(stopped, 1);
assert.equal(authorWatched, 0);
// A watch that throws while reading rows is still stopped in finally.
let leakedStopped = 0;
const throwingWatch = login('openai-codex');
throwingWatch.ref.models = {
  watch: async () => ({ get value() { throw new Error('boom'); }, stop: async () => { leakedStopped++; } }),
};
hold(throwingWatch);
assert.match((await ask('build')).errorMessage, /boom/);
assert.equal(leakedStopped, 1);
hold(claudeLogin, wideCodex, googleLogin);
calls = [];
assert.equal((await stream([earlier, task, used(opus, 900_000), request]).result()).provider, gemini.provider);
assert.deepEqual(providersCalled(), [gemini.provider]);
// Without in-memory session state, fix recovers the original author instead of routing back to the reviewer.
const fixHistory = [task, { ...used(gemini, 100), model: gemini.id }, request, { ...used(opus, 100), model: opus.id }, { role: 'user', content: fix }];
assert.equal((await stream(fixHistory).result()).provider, gemini.provider);
assert.notEqual((await ask(fix, [{ ...used(opus, 100), model: opus.id }])).provider, opus.provider);
const brokenModels = login('openai-codex');
brokenModels.ref.models = { watch: async () => { throw new Error('unavailable'); } };
hold(brokenModels);
calls = [];
assert.ok(worker.isContextOverflow(await ask('build', [long])));
assert.deepEqual(calls, []);

// Run the same classifier and prompts through both hosts, including Roam's hook-to-stream handoff.
let piRoute, answer;
pi({ registerFlag() {}, on() {}, getFlag: () => 'compainy.example.json', registerVirtualModel(m) { piRoute = m.route; } });
const questions = [];
const registry = {
  findOfType: () => ({}),
  getAvailable: () => Object.values(aliases).map(key => {
    const [provider, id] = key.split('/');
    return { provider, id, input: ['text'], contextWindow: 1e6 };
  }),
  async classify(_, input) { questions.push(input); return { answers: answer }; },
};
const piContext = { cwd: process.cwd(), modelRegistry: registry, getContextUsage() {} };
typed.value = { async model(provider, id, type) {
  assert.deepEqual([provider, id, type], ['fixture', 'typesafe/jev-1.16', 'classifier']);
  return {};
} };
hold(claudeLogin, googleLogin, codexLogin, { ...login('openrouter', 'api_key'), thing: 'fixture' });
async function generate(conversationId, messages, thinkingLevel = 'high') {
  const flags = new Map();
  const api = { conversationId, models: registry, agent: async () => ({ model, thinkingLevel }),
    memo: (name, value) => value === ctx ? flags.get(name) : flags.set(name, value) };
  const prepared = await hooks.beforeRequest({ messages }, api, ctx);
  const response = await provider.streamSimple(model, prepared, { reasoning: thinkingLevel, sessionId: String(conversationId) }).result();
  assert.equal(response.stopReason, 'stop', response.errorMessage);
  const action = await hooks.onYield(response, api, ctx);
  return { provider: response.provider, effort: calls.at(-1)[1], next: action?.continue };
}
const user = content => ({ role: 'user', content, timestamp: 1 });
for (const [n, prompt, role, effort, ceiling, alias, target] of [
  [1, 'Find the latest price', 'research', 'high', 'medium', 'neon', gemini],
  [2, 'Research and build it', 'general', 'low', 'high', 'opus', opus],
  [3, 'What did the patch miss?', 'review', 'high', 'high', 'astra', codex],
]) {
  answer = { role: { type: 'choice', choice: role }, effort: { type: 'choice', choice: effort } };
  const messages = [user(prompt)];
  const cli = await piRoute({ messages, reason: 'user', thinkingLevel: ceiling }, piContext);
  const roam = await generate(n, messages, ceiling);
  assert.equal(cli.state.key, aliases[alias]);
  assert.equal(roam.provider, target.provider);
  assert.equal(cli.thinkingLevel, roam.effort);
  assert.deepEqual(questions.at(-1), questions.at(-2));
}
assert.equal(questions.length, 6);
assert.equal((await generate(1, [user('continue')])).provider, gemini.provider);
assert.equal((await generate(2, [user('continue')])).effort, 'low');
const changed = [{ ...used(opus, 100), model: opus.id, content: [], timestamp: 2 }, { ...tool, toolName: 'edit', timestamp: 3 }];
assert.equal((await generate(2, [user('build'), ...changed])).next, undefined);
assert.equal(questions.length, 6);
// A failed first choice commits the fallback, even across a check and a fix.
answer = { role: { type: 'choice', choice: 'general' }, effort: { type: 'choice', choice: 'medium' } };
fail = 'anthropic';
problem = '429';
assert.equal((await generate(4, [user('build')])).provider, codex.provider);
fail = undefined;
const work = [user('build'), { ...changed[0], provider: codex.provider, model: codex.id }, changed[1]];
assert.equal((await generate(4, work)).next, check);
const checked = [...work, request];
assert.deepEqual(await generate(4, checked), { provider: gemini.provider, effort: 'high', next: fix });
assert.deepEqual(await generate(4, [...checked, user(fix)]), { provider: codex.provider, effort: 'medium', next: undefined });
assert.equal((await generate(4, [user('build again')])).provider, codex.provider);
assert.equal((await generate(5, [user('build again')])).provider, opus.provider);
// Downstream beforeRequest shallow clones keep session state; compaction (cacheRetention: none) runs direct.
const flags = new Map();
const hookApi = { conversationId: 1, models: registry, agent: async () => ({ model, thinkingLevel: 'high' }),
  memo: (name, value) => value === ctx ? flags.get(name) : flags.set(name, value) };
const prepared = await hooks.beforeRequest({ messages: [user('continue')] }, hookApi, ctx);
const cloned = { messages: prepared.messages.map(m => ({ ...m })) };
assert.equal((await provider.streamSimple(model, cloned, { reasoning: 'high', sessionId: '1' }).result()).provider, gemini.provider);
assert.equal(calls.at(-1)[1], 'medium');
await provider.streamSimple(model, { messages: [user('Summarize')] }, { reasoning: 'high', sessionId: '1', cacheRetention: 'none' }).result();
assert.equal(calls.at(-1)[1], worker.clampThinkingLevel(opus, 'off'));
// When no classifier model is offered in Roam, follow-up turns still use offline rules.
typed.value = { async model() { throw new Error('not offered'); } };
assert.equal((await generate(6, [user('build it')])).provider, opus.provider);
assert.equal((await generate(6, [user('review server.ts')])).provider, codex.provider);
console.log('Roam and cross-adapter tests passed');
