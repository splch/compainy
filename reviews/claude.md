# Review: Compainy proposal

## Summary

The goal is clear and worth pursuing: one entry point, reuse of existing agents, a small codebase, and an editable routing table. The proposal says what should happen but not how. Three mechanisms are missing, and they are where most of the difficulty and code will be:

1. How Compainy intercepts or receives subagent tasks inside another harness.
2. Who owns "the original conversation."
3. How context moves between agents.

The benchmark-voting feature is the weakest part, and I'd cut it from v1.

## What works

- **Reuse over rebuild.** This is the right constraint, and it should drive every decision below.
- **A single editable routing table.** It's transparent, debuggable and easy to override. It's better than opaque learned routing.
- **Visible routing with override.** This is essential for trust, especially when costs differ across agents.
- **Concrete success criteria.** Adding a harness without touching the router and avoiding manual context relay are the right targets.

## Major issues

### 1. Subagent routing has no mechanism

"Apply the same routing to every subagent task, including delegations across harnesses" is the central promise, but Compainy has no obvious way to see a subagent call made inside Claude Code or Codex. Those harnesses spawn subagents internally. The realistic options are:

- **Expose Compainy as an MCP server with a `delegate(role, task, context)` tool.** Every harness that supports MCP can call it. This reuses existing tooling and needs very little code. Native in-harness subagents stay native, and only *cross-harness* delegation goes through Compainy.
- Use harness-specific hooks to intercept tool calls. This is fragile, differs per harness, and conflicts with "small and simple."
- Make Compainy the only orchestrator, with harnesses as leaf workers. This loses each harness's own planning strengths.

**Recommendation:** use the MCP delegate tool, and narrow the claim to "Compainy routes delegations that pass through it." Trying to route *every* subagent will grow without limit.

### 2. Who owns "the original conversation" is undefined

There are two very different architectures here:

- **(a) Compainy has its own REPL and calls harnesses headlessly** (e.g. `claude -p`, `codex exec`). You then rebuild a chat UI, history, streaming, interrupts and permission prompts, which contradicts the minimal-code goal. You also lose each harness's native TUI, which is part of the "familiar tools" criterion.
- **(b) Compainy launches the chosen primary harness interactively in the user's terminal**, with the delegate MCP server attached. Other agents run headlessly and return results as tool output. The original conversation is simply the primary harness's session.

Option (b) needs far less code and keeps tools familiar. It also gives "result in the original conversation" almost for free. I'd state it explicitly as the architecture. The trade-off is that the primary agent can't change mid-session without a handoff, which is acceptable.

### 3. Classification can't handle the example task

"Fix the intermittent test failure and have someone review the fix" contains two roles in sequence. Classifying it into a single role is not enough, because something has to decompose it. Under option (b), the primary agent does that and calls `delegate(role="review", ...)`. The proposal should say so. Otherwise, it implies a planner inside Compainy, which is a lot of new logic.

Related: "classify cheaply" needs a definition. The candidates are:

- Keyword rules
- A small-model call
- Defaulting to a primary agent and skipping classification

I'd default to a primary agent unless the user overrides it. Classify only delegated tasks, where the calling agent can simply pass the role, so no classification is needed.

### 4. Context transfer is unspecified

"Without manually relaying context" is a success criterion, but the proposal doesn't say what gets passed. It could be:

- The full transcript
- A summary written by the calling agent
- A diff plus file paths
- A pointer to the shared working directory

This choice drives cost, quality and cache behavior. A reasonable default is a task brief written by the caller, plus a shared working tree, plus explicit artifacts such as a diff or failing test output. Never pass full transcripts by default.

### 5. Cache reuse conflicts with independent review

"Keep related work together to encourage cache reuse" pulls against routing review to a *different* agent, which you want for independence. You need an explicit stickiness rule, such as: continue in the current session unless the role maps to a different target, and resume the target's prior session for follow-up work on the same task. That requires adapters to support session IDs and resume. Not all harnesses do, so make it a declared capability.

## Moderate issues

- **Concurrent edits.** If a delegated agent writes while the primary agent is also active, they share a working tree. Make review-type roles read-only by default, or run writers in a git worktree and hand back a diff.
- **Permissions.** Headless delegated agents usually need pre-approved permissions. The design must say who approves a destructive action by a delegated agent. Don't silently pass `--yolo`-style flags. Map each role to a permission profile, with conservative defaults, in the same table.
- **Loops and budgets.** A can delegate to B, which delegates back to A. Add a depth limit and a per-task cost and time budget.
- **Failure and fallback.** Agents can be missing, unauthenticated, rate-limited or time out. Allow an ordered fallback list per role in the table.
- **Auth.** State that Compainy never handles credentials, and that each harness uses its own login. This keeps scope and security exposure small.
- **Uneven harness capabilities.** Headless mode, session resume, MCP client support and structured output vary across harnesses, and some may be IDE-first. The adapter contract should declare these capabilities instead of assuming parity.
- **CLI drift.** Harness CLIs change often, so adapters are your main maintenance cost. Express them as config, such as command templates plus output-parsing hints, rather than code wherever possible. This also delivers "add a harness without rewriting the router."

## Benchmark voting: cut it or reduce it

Having agents research benchmarks and vote on responsibilities has several problems:

- **Cost.** Each refresh is an expensive multi-agent web task, which works against "inexpensive."
- **Reliability.** Agents may cite stale or invented results, and public benchmarks rarely match a given user's codebase.
- **Conflict of interest.** Agents voting on which agent should handle what is an odd source of truth.
- **Non-determinism.** Refreshing could reshuffle routing unexpectedly.

**Alternative:** ship a sensible default table and let the user edit it. Later, if needed, add a cheap optional step that suggests changes with cited links for the user to approve. Better still, use local signals such as user overrides and review outcomes. Overrides are a strong, free signal about bad routing.

## Gaps to fill in the spec

- **Role taxonomy.** Start with a small fixed set, such as `plan`, `implement`, `review`, `research` and `quick`, and allow custom roles later.
- **Table schema.** Each role needs: target harness, model, permission profile, fallbacks, and optionally a budget.
- **Adapter contract.** Minimum: `invoke(brief, cwd, session?) -> {result, session_id, cost?}`, plus declared capabilities.
- **Override syntax.** For example `@codex …` inline, a `--agent` flag, or a confirmation step before expensive dispatches.
- **Observability.** Show more than the chosen agent: link or log each delegated transcript, and show approximate cost.

## Success criteria

The current criteria are directional but not testable. Suggested concrete versions:

- A new harness can be added with config only, with zero router code changes.
- Routing adds less than *N* ms and less than *X* tokens for a typical request. The best case is none, because there is no classifier call on the primary path.
- A delegated review returns into the primary session with no user copy-paste.
- The core stays under some line count, excluding adapters.

## Suggested v1 scope

1. Config file holding the role table and adapter templates.
2. A launcher that opens the primary harness interactively with Compainy's MCP server attached.
3. A `delegate` MCP tool that looks up the role, runs the target headlessly with a brief, and returns the result, with depth and budget limits.
4. Visible routing plus override.
5. Explicitly deferred: benchmark voting, automatic classification of the initial task, and intercepting native in-harness subagents.

This keeps the codebase small, uses each harness the way it is meant to be used, and still delivers the headline example.
