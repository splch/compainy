import { estimateContextTokens, estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import { BACKGROUND_CONTEXT, contribute, defineFacet, withAbortSignal, type Provider } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ModelId, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
  type AssistantMessage, clampThinkingLevel, contentText, GenerationTask, getCurrentSystemMessage, hook,
  isContextOverflow, isRetryableAssistantError, lazyStream, loadProvider,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness, type InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode, TypedModels } from "@earendil-works/pi-roam/v1/worker/providers";
import { Auto, compainy } from "./plugin.ts";

import { classify, configure, cooldown, fits, id, next, route, text, type Choice, type State, type Step } from "../core.ts";
import settings from "../compainy.example.json" with { type: "json" };

const config = configure(settings, {
  opus: "anthropic/claude-opus-5-6", astra: "openai-codex/gpt-6.3-astra", neon: "google-ai-ultra/gemini-4-neon",
});
const { checkPrompt: review, fixPrompt: fix } = config;
const phase = (prompt: string) => prompt === review ? "check" : prompt === fix ? "fix" : "work";
const keys = Object.values(config.routes).flat();
const usageLimit = /usage[ _]limit|insufficient_quota|quota exceeded|allowance reached|reached (?:your monthly|today's) .*?(?:allowance|limit)/i;
type Login = InterfaceHeld<typeof ModelProvider>;
type Request = Parameters<Provider["streamSimple"]>;

function subscriptions(held: readonly Login[]) {
  return held.filter(({ kind, granted, ref }) => {
    const { providerType, status, method } = ref.info.value;
    return granted.has("use") && method === "oauth" && status === "signedIn" &&
      kind === `pi.providers.${providerType}` && keys.some(k => k.startsWith(`${providerType}/`));
  }).reverse(); // Nearest place first.
}

// Never echo provider errors: they can contain credentials.
function failureReason(cause: unknown) {
  const errorMessage = cause instanceof Error ? cause.message : String(cause);
  const error = { stopReason: "error", errorMessage } as AssistantMessage;
  if (isContextOverflow(error)) return "conversation too long";
  if (usageLimit.test(errorMessage)) return "usage limit reached"; // Some plans also send 429.
  if (!isRetryableAssistantError(error)) return "request failed";
  return /\b429\b|rate.?limit|too many requests/i.test(errorMessage) ? "rate limited" : "temporarily unavailable";
}

const noUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

// A reviewer may have seen only a brief. Its usage can't measure the full chat.
function fullTokens(messages: Request[1]["messages"]) {
  let reviewing = false;
  return estimateContextTokens(messages.map(m => {
    if (m.role === "user") reviewing = contentText(m.content).trim() === review;
    return reviewing && m.role === "assistant" ? { ...m, usage: noUsage } : m;
  })).tokens;
}

// Drop earlier history and author tool traffic, never the request or reviewer's tool rounds.
function reviewBrief(context: Request[1], start: number, turn: number, authors: AssistantMessage[]) {
  const { messages } = context;
  const system = getCurrentSystemMessage(messages.slice(0, turn));
  const files = new Set<string>();
  for (const { content } of authors) for (const call of content) {
    if (call.type === "toolCall" && config.editTools.includes(call.name) && typeof call.arguments.path === "string")
      files.add(call.arguments.path);
  }
  const answer = authors.at(-1)!;
  const text = `${contentText(answer.content)}\nEdit and write targets: ${JSON.stringify([...files])}`;
  const brief: Request[1]["messages"] = [
    ...(system ? [system] : []), messages[start],
    { ...answer, content: [{ type: "text", text }] },
    { role: "user", timestamp: messages[turn].timestamp,
      content: `${review} Earlier history omitted. Inspect the diff and files directly.` },
    ...messages.slice(turn + 1),
  ];
  // The original token counts include messages we removed.
  return { context: { ...context, messages: brief }, tokens: brief.reduce((n, m) => n + estimateMessageTokens(m), 0) };
}

// A notice ends the review without retrying or starting a fix.
function reviewNotice(model: Request[0], reason: string) {
  const message: AssistantMessage = {
    role: "assistant", api: model.api, provider: model.provider, model: model.id,
    timestamp: Date.now(), stopReason: "stop",
    content: [{ type: "text", text: `Independent review unavailable: ${reason}.` }],
    usage: noUsage,
  };
  return { type: "done", reason: "stop", message } as const;
}

// Honor per-model contextWindow overrides configured on the Roam provider.
async function withWindow(ref: Login["ref"], base: Request[0], signal?: AbortSignal) {
  const budget = AbortSignal.any([AbortSignal.timeout(2000), ...(signal ? [signal] : [])]);
  const watch = await ref.models?.watch(withAbortSignal(budget, BACKGROUND_CONTEXT)).catch(() => undefined);
  try {
    const window = watch?.value.rows.find(m => m.model === base.id)?.contextWindow;
    return window && window > 0 ? { ...base, contextWindow: window } : base;
  } finally {
    await watch?.stop().catch(() => undefined);
  }
}

type Session = { state?: State, choice?: Choice, blocked: Map<string, number> };
const sessionTag = Symbol("compainy");
type TaggedMessage = Request[1]["messages"][number] & { [sessionTag]?: Session };

async function* dispatch(logins: Login[], session: Session | undefined, ...[model, context, options]: Request) {
  const { messages } = context;
  const { signal, reasoning = "off", maxTokens = Infinity } = options ?? {};
  signal?.throwIfAborted();
  const turn = messages.findLastIndex(m => m.role === "user");
  // Compaction disables prompt caching and skips generation hooks.
  const direct = !session && options?.cacheRetention === "none";
  session ??= { blocked: new Map(), choice: direct ? undefined : await classify(config, messages) };
  const step = direct ? "work" : phase(text(messages[turn]));
  const checking = step === "check";
  const inputs = [{ context, tokens: fullTokens(messages) }];
  let authors: AssistantMessage[] = [];
  if (checking) {
    const work = messages.slice(0, turn);
    const start = work.findLastIndex(m => m.role === "user");
    authors = work.slice(start + 1).filter(m => m.role === "assistant");
    if (!authors.length) {
      yield reviewNotice(model, "cannot identify the author");
      return;
    }
    if (start >= 0) {
      const brief = reviewBrief(context, start, turn, authors);
      if (brief.tokens < inputs[0].tokens) inputs.push(brief);
    }
  }
  const last = messages.findLast(m => m.role === "assistant");
  const previous = last && `${last.provider}/${last.model}`;
  const continuing = messages.findLast(m => m.role !== "system")?.role === "toolResult";
  let state = session.state;
  if (!state && step === "fix") {
    const checkTurn = messages.slice(0, turn).findLastIndex(m => m.role === "user" && text(m) === review);
    const maker = checkTurn > 0 ? messages.slice(0, checkTurn).findLast(m => m.role === "assistant") : undefined;
    if (maker?.provider && maker.model) state = { role: config.defaultRole, key: `${maker.provider}/${maker.model}` };
  }
  const models = await Promise.all(logins.map(async entry => {
    const provider = await loadProvider(entry.ref.info.value.providerType).catch(() => undefined);
    if (!provider?.auth.oauth?.isSubscription) return [];
    return provider.getModels().filter(m => keys.includes(id(m))).map(target => ({ ...target, entry, service: provider, target }));
  }));
  const plan = route(config, models.flat(), {
    messages, step, direct, previous, lock: continuing && !direct ? previous : undefined, ceiling: reasoning,
    state, blocked: session.blocked, authors: authors.map(m => m.provider),
    choice: continuing || step !== "work" ? undefined : session.choice,
  });
  const sorted = plan.candidates;
  const ctx = signal ? withAbortSignal(signal, BACKGROUND_CONTEXT) : BACKGROUND_CONTEXT;
  const reserve = Math.min(maxTokens, config.contextReserve);
  // Prefer a reviewer that fits the full chat; keep the active reviewer across tool rounds.
  const attempts = continuing
    ? sorted.flatMap(candidate => inputs.map(input => ({ candidate, input })))
    : inputs.flatMap(input => sorted.map(candidate => ({ candidate, input })));
  const outcomes = new Map<Login, string>();
  const resolved = new Map<Login, Request[0]>();

  for (const { candidate: { entry, target: base, service: provider }, input } of attempts) {
    signal?.throwIfAborted();
    const prev = outcomes.get(entry);
    if (prev && prev !== "conversation too long") continue;
    const { ref } = entry;
    const target = resolved.get(entry) ?? await withWindow(ref, base, signal);
    signal?.throwIfAborted();
    resolved.set(entry, target);
    if (!fits(target, input.tokens, reserve)) { outcomes.set(entry, "conversation too long"); continue; }
    const login = await ref.authorize?.({}, ctx).catch(() => undefined);
    signal?.throwIfAborted();
    if (login?.source !== "OAuth" || !(login.auth.apiKey || login.auth.headers?.Authorization)) {
      outcomes.set(entry, "check sign-in");
      continue;
    }

    // Never replay a request after streaming text or a tool call.
    const level = clampThinkingLevel(target, plan.thinkingLevel);
    let start, sent = false;
    try {
      const events = provider.streamSimple(target, input.context, {
        ...options, apiKey: login.auth.apiKey, headers: login.auth.headers,
        reasoning: level === "off" ? undefined : level,
        maxTokens: Math.min(maxTokens, target.maxTokens),
      });
      for await (const event of events) {
        if (event.type === "error") throw new Error(event.error.errorMessage);
        if (event.type === "start") { start = event; continue; }
        if (!sent && start) yield start;
        sent = true;
        if (event.type === "done") {
          session.state = plan.commit(target);
          session.blocked.delete(id(target));
        }
        yield event;
        if (event.type === "done") return;
      }
      throw new Error("Stream ended without a result.");
    } catch (cause) {
      signal?.throwIfAborted();
      if (sent) throw new Error(`Compainy: ${target.provider} interrupted. Check the last step before retrying.`);
      const until = cooldown(config, cause instanceof Error ? cause.message : String(cause));
      if (until !== undefined) session.blocked.set(id(target), until);
      outcomes.set(entry, failureReason(cause));
    }
  }
  signal?.throwIfAborted();
  if (checking) {
    for (const entry of logins) {
      const provider = entry.ref.info.value.providerType;
      if (!outcomes.has(entry) && !authors.some(m => m.provider === provider) &&
          config.routes[config.checkRole].some(key => key.startsWith(`${provider}/`)))
        outcomes.set(entry, "model unavailable");
    }
    const summary = [...new Set([...outcomes].map(([e, r]) => `${e.ref.info.value.providerType}: ${r}`))].join("; ");
    yield reviewNotice(model, summary || "no independent provider available");
    return;
  }
  const reasons = new Set(outcomes.values());
  // Only compact if no provider failed for another reason.
  if (reasons.has("temporarily unavailable") || reasons.has("rate limited"))
    throw new Error("Compainy: service temporarily unavailable.");
  if (reasons.has("usage limit reached")) throw new Error("Compainy: plan usage limit reached.");
  if (reasons.has("request failed")) throw new Error("Compainy: request failed.");
  if (reasons.has("conversation too long")) throw new Error("Compainy: context window exceeded.");
  throw new Error("Compainy: check subscription sign-ins under Model providers.");
}

export default defineFacet((host, self) => {
  let held: readonly Login[] = [];
  const sessions = new Map<number, Session>();
  thingHarness(self, ModelProvider, things => { held = things; return {}; });
  const stream: Provider["streamSimple"] = (model, context, options) => {
    const session = (context.messages.at(-1) as TaggedMessage | undefined)?.[sessionTag];
    return lazyStream(model, async () => dispatch(subscriptions(held), session, model, context, options), undefined, options?.signal);
  };
  self.contribute(ModelProviderCode, [{ kind: Auto.name, load: async () => ({
    id: "compainy", name: "Compainy", getModels: () => [], stream: stream as Provider["stream"], streamSimple: stream,
    auth: { apiKey: { name: "Roam subscriptions", resolve: async () => undefined } },
  }) }]);

  contribute(host, compainy.id("routing"), object => {
    const typed = object.registry(TypedModels);
    thingHarness(object, Auto, things => ({ hooks: [hook(GenerationTask, {
      async beforeRequest({ messages }, api, ctx) {
        const { model, thinkingLevel } = await api.agent(ctx);
        if (!things.some(t => t.thing === model?.provider)) return;
        const session: Session = sessions.get(api.conversationId) ?? { blocked: new Map() };
        sessions.set(api.conversationId, session);
        const turn = messages.findLastIndex(m => m.role === "user");
        const step = phase(text(messages[turn]));
        const recent = messages.slice(turn + 1);
        if (step === "work" && !recent.some(m => m.role === "toolResult")) {
          session.choice = await classify(config, messages, session.state, async (key, input) => {
            const [provider, ...name] = key.split("/");
            const login = held.findLast(t => t.kind === `pi.providers.${provider}` && t.granted.has("use") && t.ref.info.value.status === "signedIn");
            if (!login || !typed.value) return;
            const model = await typed.value.model(login.thing as ProviderId, name.join("/") as ModelId, "classifier", ctx).catch(() => undefined);
            if (model) return api.models.classify(model, input, { signal: ctx.abortSignal });
          });
          ctx?.abortSignal?.throwIfAborted();
        }
        const edited = recent.some(m => m.role === "toolResult" && !m.isError && config.editTools.includes(m.toolName));
        const start = messages.findLastIndex(m => m.role === "user" && phase(text(m)) === "work");
        const rounds = start < 0 ? config.checks : messages.slice(start).filter(m => m.role === "user" && text(m) === review).length;
        if (step === "check" || edited && new Set(subscriptions(held).map(t => t.kind)).size > 1)
          await api.memo("compainy.turn", { step, effort: session.state?.effort ?? thinkingLevel, edited, rounds }, ctx);
        const last = { ...messages.at(-1)!, [sessionTag]: session };
        return { messages: [...messages.slice(0, -1), last] };
      },
      async onYield(answer, api, ctx) {
        const turn = await api.memo<{ step: Step, effort: string, edited: boolean, rounds: number }>("compainy.turn", ctx);
        if (!turn || answer.api === "compainy") return;
        const action = next(config, turn.step, turn.effort, turn.edited, turn.rounds, text(answer));
        if (action) return { kind: "continue", continue: action === "check" ? review : fix };
      },
    })] }));
  });
});
