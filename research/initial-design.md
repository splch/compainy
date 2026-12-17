# Compainy · first version

Design proposal, 16 December 2026. All `compainy` commands below are sketches.

**One role table selects the initial agent and every subagent.** Classify a task once when it starts. Keep follow-ups with the same agent. Let the selected harness draw the terminal, ask for approvals, edit files, and manage its own history.

## One routing table

The classifier chooses a role. The table chooses a profile. Each profile fixes a harness, model, optional named agent and effort setting. Several roles can share one profile. These are illustrative profile names.

```toml
default_role = "build"

[routes]
build    = "codex-main"
review   = "claude-reviewer"
research = "agy-search"
plan     = "pi-planner"
```

```text
new task or subtask → explicit role or cheap classification → routes[role] → profile
follow-up           → existing session
```

1. Accept a known role directly. When delegating, the parent usually knows the role and can supply it in the same tool call. This costs zero extra model calls. Reject unknown role names.
2. For free text, classify the short instruction locally by requested outcome. “Review then fix” needs a writer. “Explain without editing” is planning. Keep pasted data, diffs and conversation history out of classification.
3. For ambiguity, use the visible default role. Optionally allow one small, tool-free classifier call on submission if local rules prove insufficient. Restrict its output to known roles and fall back to the default on timeout or invalid output. Never run a classifier while typing.
4. Resolve the role with the same lookup at every depth. Check provider approval, capabilities and execution mode before launch. If the target cannot run, report the blocked route to the caller. Never silently switch providers. The initial agent runs interactively or in print mode. Delegates run in print mode.

The survey can propose edits to `[routes]` between sessions. Keep the active mapping fixed for the session. No voting, benchmarking or load balancing during dispatch.

### Cache and cost

Keep each role's model, tools and reusable instructions stable. Put variable details such as the task and diff last where the harness permits. Keep follow-ups in the native session and send specialists only the context they need. Avoid injecting timestamps, vote results or a changing roster into the shared prompt prefix.

Stable routing makes prompt reuse more likely. A fresh worker still depends on the harness and [provider's cache rules](https://developers.openai.com/api/docs/guides/prompt-caching). Measure cached input tokens where reported, total cost per completed task and routing latency. Compare those with a fixed lead before adding a separate classifier or persistent worker pool.

## A session

```text
$ compainy
  auto   build   review   research   plan

› Find out why retries hang, fix it, and get a second opinion.
  build → codex-main  ·  change requested  ·  Tab switch role  ·  Enter open
```

As you type, the route updates locally. Enter opens Codex with the task in the current directory. Once the diff is stable, Codex calls `compainy ask review`. The same `review` row that handles a top-level review selects `claude-reviewer`. The reviewer gets the relevant diff, the intended behavior and a focused question. Codex checks the findings, makes any fixes and reports what changed. “Now do the same for billing” goes straight to Codex with the conversation intact.

| Proposed invocation | Behavior |
|---|---|
| `compainy "Review the staged changes"` | Show the route on stderr and open the native session immediately. |
| `compainy @plan "Explain the cache"` | Pin the role and resolve it through the table. |
| `git diff --cached \| compainy -p "Review this patch"` | Choose from the instruction alone. Pass the patch as data. Print only the answer on stdout. |
| `compainy ask research "Which release changed this default?"` | Run a one-shot specialist. The caller gets the answer and sources. |
| `compainy survey` | Ask eligible profiles for independent recommendations and show proposed changes. |

Use the harness's own resume command for saved sessions. Switching a live thread to another harness would require an explicit summary and a new session. The launcher cannot intercept later turns or guarantee that a model will delegate.

## Registration

Discover known executables on PATH. Show availability separately from sign-in and tested capabilities. Register custom profiles in one user-owned TOML file. A profile names the executable and arguments for interactive and/or one-shot use, how to supply the prompt, and the capabilities verified for each mode. Two models in Pi can be two profiles. An interactive-only program can lead. A print-only program can advise.

| Harness | Start a conversation | One-shot interface |
|---|---|---|
| [Claude Code](https://code.claude.com/docs/en/cli-reference) | `claude "…"` | `claude -p "…"` |
| [Codex](https://developers.openai.com/codex/noninteractive) | `codex "…"` | `codex exec "…"` |
| [Antigravity](https://antigravity.google/docs/cli/reference/) | `agy -i "…"` | `agy -p "…"` |
| [Pi](https://docs.pi.dev/latest/cli) | `pi "…"` | `pi -p "…"` |

These show entry points only. Each profile must also handle permissions, option-like prompts and input limits.

## Cross-harness work

Expose one delegation command, `compainy ask ROLE`, with the task on stdin. `ask auto` uses the same cheap classification as a fresh top-level prompt. Parents request roles and never choose a child executable. If nested calls are enabled, they use the same table and share the original task's depth and cost limits.

**Enforcement depends on the harness.** To guarantee routing for every child, an integration must redirect or disable independent spawning and prevent direct launches outside the router. A native TUI with unrestricted shell access can bypass a skill. Label such profiles advisory and exclude them as delegating leads when strict enforcement is required.

A shared skill can teach agents the command. [Codex](https://developers.openai.com/codex/skills), [Pi](https://docs.pi.dev/latest/skills) and [agy](https://antigravity.google/docs/customization-discovery/?tab=cli) recognize `~/.agents/skills/`. [Claude](https://code.claude.com/docs/en/skills) has `~/.claude/skills/`. Make installation optional.

- Only the lead writes to the checkout. For an independent review, configure distinct build and review profiles. Pass a small brief over stdin to the helper command, avoiding transcript forwarding and shell interpolation.
- Default to one level of delegation. Use only approved profiles with restricted tools or isolation. A request to “be read-only” provides no enforcement. [Pi's tool selection](https://docs.pi.dev/latest/cli) illustrates why MCP and extensions also need checking.
- Close interactive input for workers, bound runtime and output, propagate cancellation and report failures. If permission is denied, return control to the lead. Never retry with broader permissions. A sandboxed lead may lack access to a sibling CLI or its credentials.
- For parallel implementation later, use separate worktrees and return patches for the lead to integrate. Worktrees separate edits but provide no security boundary.

## Survey once, measure locally

Run the survey on demand without project content. Give each search-capable profile the same candidates and roles. Request one choice or abstention per role with source URL, benchmark version, date, model, harness and effort. Ignore unregistered choices and unsupported claims. Count one vote per profile per role, show shared sources, and keep existing preferences on ties or missing evidence. Apply changes only after user acceptance. Flag changed models or versions for another survey.

[Terminal-Bench](https://www.tbench.ai/) measures terminal tasks. [ReviewBench](https://review-bench.ai/) measures review findings. Neither ranks the best coordinator for this checkout. [Infrastructure alone shifted one Terminal-Bench evaluation by six percentage points](https://www.anthropic.com/research/infrastructure-noise). Treat votes as suggestions.

For a real benchmark, replay a small set of past tasks on identical snapshots under comparable permissions and time limits. Score fixes by held-out tests, reviews by known bugs caught and false positives, research by supported claims and valid citations. Record elapsed time, failures and available usage data. Compare against always using the user's favorite harness. Keep the simpler default wherever routing fails to improve outcomes.

## Research observations

Local CLI help checked for Claude Code 2.1.346, Codex 0.177.3, agy 1.5.32 and Pi 1.10.0. Only the first three ran live in empty temporary directories. Each was asked independently for a design and evidence for assigning roles.

| CLI | Suggested integration | Permanent role vote | Classification batch |
|---|---|---|---:|
| Claude | TypeScript ACP client with CLI fallback | Abstain | 3.567 s |
| Codex | Python and acpx | Abstain | 4.150 s |
| agy | Python subprocesses and one MCP tool | Abstain | 22.928 s |

In a second exercise each CLI classified the same ten synthetic requests in a single call. All returned the same JSON array. Times are wall clock for one batch per CLI with local defaults and different permission modes. Agreement measures consistency here, not accuracy, per-prompt latency or engineering skill.

| Request | Unanimous label |
|---|---|
| Fix the crash when I reopen an empty project. | build |
| Review this patch for regressions. Don't edit anything. | review |
| Check the latest migration guide and link the breaking changes. | research |
| Find why the retry loop hangs. Explain only, no edits. | plan |
| Review the login flow, then fix the redirect and add a regression test. | build |
| Does the new API still support streaming? Check the official docs before you change our client. | research |
| Make the settings dialog feel faster. | build |
| Now do the same for billing. | continue |
| Read the diff and tell me if the tests actually cover the bug. | review |
| Plan how to split this package without breaking downstream users. | plan |

The streaming example exposes a limitation of one label. A research-first task may still require a writer later. Keep the lead responsible for the full outcome and delegate the lookup.

## Stack choice

Start with one Python 3.11+ script, [tomllib](https://docs.python.org/3/library/tomllib.html) for preferences, [subprocess](https://docs.python.org/3/library/subprocess.html) with argument lists for workers, and `os.execvp` for native handoff on Linux and macOS. Use [prompt_toolkit](https://python-prompt-toolkit.readthedocs.io/en/stable/pages/asking_for_input.html) as the only direct UI dependency for route preview, paste and Tab switching. Plain input plus an explicit override suffices if line count takes priority.

If the goal becomes a single persistent UI with streamed tool events and approvals, evaluate [Toad](https://github.com/batrachianai/toad) and [Agent Client Protocol](https://agentclientprotocol.com/get-started/introduction) first. [acpx](https://github.com/openclaw/acpx/blob/main/docs/agents.md) already maps all four harnesses to ACP runtimes, some via separate adapters. For a lead that cannot call shell commands but supports MCP, expose the same helper as one tool. [PAL clink](https://github.com/BeehiveInnovations/pal-mcp-server/blob/main/docs/tools/clink.md) demonstrates that pattern. Review its permission defaults before reuse.
