### Overall Assessment

The proposal targets a real, well-scoped problem: combining the strengths of existing agent harnesses without rebuilding an agent runtime from scratch. The core principles—reusing existing tools, keeping a single human-editable routing table, minimizing custom code, and optimizing for cache reuse—are strong and pragmatic.

However, the proposal currently leaves its **most consequential architectural boundary unspecified**, creating a tension between *“keep new code small and work with familiar tools”* and *“control the conversation and route every subagent task across harnesses.”* Resolving that boundary and a few operational gaps below will make the design much easier to build and maintain.

---

### 1. Core Architectural Tension: Launcher + Delegation Bridge vs. Meta-REPL

The proposal describes two things that pull in different directions:
- **Reusing familiar tools with minimal code**, while
- **Running interactively from one command, keeping the user in the “original conversation,” and routing *every* subagent task across harnesses.**

Existing harnesses (Claude Code, Codex, `agy`, Pi) each own their own TUI, session state, permission prompts, and internal subagent loops. Compainy cannot intercept their internal subagents without choosing one of two distinct architectures:

1. **Thin launcher + cross-harness delegation tool (recommended for minimalism):** Compainy classifies the initial prompt, launches the chosen harness directly (preserving its native UX, cache, and tools), and exposes a small CLI or MCP tool (e.g., `compainy delegate --role review ...`) that harnesses are configured/instructed to call for out-of-role work. Compainy does *not* intercept every native subagent—only explicit cross-role/cross-harness delegations.
2. **Outer meta-REPL over headless harness invocations:** Compainy owns the terminal session and conversation log, invoking registered harnesses non-interactively turn-by-turn. This gives Compainy full routing and continuity control, but requires rebuilding a TUI, streaming, approval forwarding, and context management—directly undermining the “small code” and “familiar tools” goals.

**Recommendation:** Explicitly commit to one model in the proposal, and adjust the subagent-routing claim accordingly (e.g., route *cross-role delegations* rather than trying to intercept every internal subagent call).

---

### 2. Gaps & Design Risks

#### A. Multi-role tasks & how the example actually executes
In the motivating example—*“Fix the intermittent test failure and have someone review the fix”*—the prompt contains two roles.
- Does the cheap initial classifier decompose this into two tasks, or does it simply pick the primary role (fixing) and rely on that agent to invoke Compainy for the review?
- If the classifier only picks one target, the proposal should explain how the primary agent knows when and how to delegate to another role (system prompt injection, skill/instruction file, or tool schema).

#### B. Context handoff vs. cache reuse
“Get help from a different agent without manually relaying context” and “keep related work together to encourage cache reuse” are in direct tension:
- **Within a session:** If turn 1 goes to Agent A and turn 2 shifts roles to Agent B, what is passed to Agent B? Passing a full transcript invalidates prompt caches and inflates token costs; passing a brief summary loses detail.
- **Across subagent delegations:** Clarify the handoff contract—e.g., whether cross-harness delegations rely on shared workspace state (files, git diff) plus a focused task brief, rather than syncing full conversation history.
- **Session stickiness:** Define what “keep related work together” means operationally (e.g., sticky routing by default for follow-up turns in the same conversation unless the user or task explicitly switches roles).

#### C. Harness adapter contract & terminal mechanics
To “add another harness without rewriting the router,” the proposal needs to define the minimal contract a registered harness must satisfy:
- **Invocation modes:** Interactive attach vs. non-interactive/headless execution for delegated subtasks.
- **Session persistence:** How Compainy tracks and resumes harness-specific session IDs (critical for cache reuse and follow-ups).
- **Approvals & stdin/stdout:** What happens when a delegated subagent in another harness prompts for tool permission or user confirmation? Nested interactive TUIs fighting over the terminal is a major UX and maintenance hazard.
- **Workspace isolation & safety:** How are conflicting edits prevented if a reviewer or parallel subagent runs against the same working tree (e.g., read-only mode, git worktrees, or strict serialization)?
- **Process lifecycle:** Clean cancellation (Ctrl+C propagation), timeouts, and structured error returns.

#### D. Routing mechanics, overrides, and fallbacks
- **Cheap classification:** Specify what actually performs the classification (a fast/small model call, local heuristics, or a configured default agent) and how it is configured/authenticated. A separate LLM call adds latency, API-key setup friction, and a failure mode for trivial prompts.
- **Role taxonomy:** Define a small, concrete initial set of roles (e.g., `implement`, `review`, `research`, `plan`). Too few roles makes routing pointless; too many makes cheap classification unreliable.
- **Override ergonomics:** Clarify *when* the user overrides a choice. Pausing for confirmation on every command hurts speed; overriding after execution starts wastes tokens. A fast non-blocking default paired with an explicit flag/prefix (e.g., `--role` / `--agent`) and a quick cancel-and-reroute flow avoids both traps.
- **Failure & quota fallbacks:** The routing table currently maps each role to a single target. Supporting an ordered fallback list handles rate limits, auth failures, or an uninstalled harness gracefully.

#### E. “Choosing responsibilities” via benchmark voting
Asking registered agents to research public benchmarks and vote is an interesting idea, but has several practical pitfalls:
- **Model benchmarks ≠ harness effectiveness:** Public leaderboards evaluate raw models under standardized eval harnesses, not how well Claude Code vs. Codex vs. `agy` vs. Pi perform with local tools, repo conventions, or your workflow.
- **Cost, latency, and network assumptions:** Running research + voting across every registered agent could be slow, expensive, and fail in offline/sandboxed setups.
- **Bias and staleness:** Agents may favor themselves, rely on outdated training data, or weigh benchmark scores over what actually matters most to a user—**subscription quotas, per-token pricing, and latency**.
- **Maintenance surface:** Orchestrating multi-agent research and tallying votes adds nontrivial code for a rarely run setup step.

**Recommendation:** Make the routing table work cleanly out of the box with simple editable defaults (or a quick local setup wizard), and treat benchmark-driven voting as an optional/later experiment rather than core design scope.

#### F. Observability & cost visibility
Since a stated goal is making common requests inexpensive, users need lightweight visibility into *which* harness ran, *why* it was chosen, and what cross-harness delegations happened (including failures/retries). Without this, multi-harness setups feel opaque when something is slow or burns unexpected quota.

---

### 3. Concrete Next Steps for the Proposal

Before implementation, tighten the proposal by specifying:
1. **The integration architecture** (recommended: thin CLI launcher + MCP/CLI delegation tool rather than a custom meta-TUI).
2. **The harness registration schema** (command templates/flags for interactive run, headless subtask run, session resume, and read-only/sandbox mode).
3. **The routing table schema** (initial role set, primary target + fallback list, and stickiness rules for follow-up turns).
4. **The cross-harness handoff contract** (how workspace state, task brief, and results flow back into the calling conversation).
5. **The classification & override mechanism** (how cheap routing works without adding setup friction or blocking UX).
6. **MVP scope boundaries** (e.g., deferring benchmark-voting automation and parallel multi-harness execution until core routing and delegation are proven).
