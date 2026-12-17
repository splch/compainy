# Initial design · 16 December 2026

Historical proposal summary. See [current design](../README.md) for implemented behavior.

Use one Python launcher and TOML table. Route explicit roles directly and classify short instructions locally. Exclude diffs and history. Preview the selection, allow overrides and report blocked routes. Keep the table stable during a session.

Let the native CLI handle follow-ups, history and approvals. A lead fixing a hang would send the diff and intended behavior to a separate reviewer, verify findings and report back. Stable prompts may help [cache reuse](https://developers.openai.com/api/docs/guides/prompt-caching).

## Interfaces considered

| Harness | Start a conversation | One-shot interface |
|---|---|---|
| [Claude Code](https://code.claude.com/docs/en/cli-reference) | `claude "…"` | `claude -p "…"` |
| [Codex](https://developers.openai.com/codex/noninteractive) | `codex "…"` | `codex exec "…"` |
| [Antigravity](https://antigravity.google/docs/cli/reference/) | `agy -i "…"` | `agy -p "…"` |
| [Pi](https://docs.pi.dev/latest/cli) | `pi "…"` | `pi -p "…"` |

Register argument lists, permissions and input limits per mode. Use one MCP tool or stdin command for delegates. A sandbox can block sibling credentials. Shell access can bypass delegation rules. Restrict tools, extensions and MCP. Limit depth, time, cost and output. Keep the lead as sole writer.

For a persistent UI, consider [Toad](https://github.com/batrachianai/toad), [ACP](https://agentclientprotocol.com/get-started/introduction) and [acpx](https://github.com/openclaw/acpx/blob/main/docs/agents.md). [PAL clink](https://github.com/BeehiveInnovations/pal-mcp-server/blob/main/docs/tools/clink.md) demonstrates MCP delegation.

## Evaluation

Survey models independently without project content. Require dated sources and user approval. [Terminal-Bench](https://www.tbench.ai/) and [ReviewBench](https://review-bench.ai/) cover different tasks. [Infrastructure affects results](https://www.anthropic.com/research/infrastructure-noise).

Replay past tasks under equal limits against a fixed lead. Compare held-out tests, review accuracy, citations, failures, latency, cached tokens and cost.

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
