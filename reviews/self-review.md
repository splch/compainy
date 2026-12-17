# Compainy review

## Findings

**1. High: a `--dry-run` or `-p` placed after the task is treated as task text, and the real agent runs** (`compainy:199`, `214`)
- **Trigger:** `compainy "Fix the flaky test" --dry-run` in a terminal.
- **Why:** `nargs=argparse.REMAINDER` swallows every option that comes after the first positional word.
- **Expected:** it prints `build -> codex` and calls no model.
- **Actual:** the text becomes `"Fix the flaky test --dry-run"`, it's classified as build, and `execvp` starts Codex with `approval_policy="never"` and workspace-write. The edits happen without approval.
- **Fix:** use `nargs="*"` with `parse_intermixed_args()`, or reject `-p`, `--print` and `--dry-run` in `words` unless a `--` comes before them.
- **Missing test:** `call("fix the code", "--dry-run")` should print the route and must not run the fake `codex`.

**2. Medium: the ask/sensitive checks run before the outcome is considered, so change requests lose their write access** (`compainy:23`, `26`)
- **Trigger:** "Investigate and fix the flaky test" or "Explain the bug, then fix it" → `ask` (agy, read-only). "Make the search case sensitive" → Alfred, which is chat only with no tools.
- **Expected:** `build`. DESIGN.md:20 says to choose from the requested outcome.
- **Actual:** an agent that can't make the change. It fails safe, but the task isn't done.
- **Fix:** only return `ask` early for question words (how, why, what, …). Check the `then|and|[;,] <verb>` build pattern before the imperative ask verbs. Only treat "sensitive" as the route when it appears as a directive ("sensitive:", "this is sensitive").
- **Missing test:** add these phrases to `test_routes`.

**3. Low–medium: flags go in the wrong place when `{prompt}` isn't preceded by its own option** (`compainy:73`)
- **Trigger:** a custom profile with `print = ["mycli", "{prompt}"]` and `readonly = ["--safe"]`. README:40 recommends setting `readonly`.
- **Expected:** `["mycli", "--safe", task]`.
- **Actual:** `["--safe", "mycli", task]`, which fails with `No such file or directory: '--safe'`. A `{prompt}` that isn't last also misplaces the flags.
- **Fix:** `i = args.index("{prompt}"); cut = i-1 if i > 1 and args[i-1].startswith("-") else i`.
- **Missing test:** `test_custom_role` with a `readonly` entry.

**4. Low: a personal config that has no `ask` route crashes unclassified tasks** (`compainy:201`, `232`)
- **Trigger:** the config shape used in `test_custom_role`, run without `@role` (e.g. `compainy -p hello`).
- **Expected:** ask is the default (DESIGN.md:15). The config should be rejected at load time, or merged with the defaults (README:31 says "override").
- **Actual:** it exits with `compainy: 'ask'`.
- **Fix:** validate that `ask` exists and that every route has a profile, next to the sensitive check at line 205.

## Unverified concerns

- **agy votes have no tool restriction** (`compainy.toml:34`, `compainy:68`). The vote command gets `--dangerously-skip-permissions` but not the `readonly` deny list, and it reads web content that could inject instructions. The other three voters are restricted: Codex has a read-only sandbox and no shell, Claude only has `WebSearch,WebFetch`, and Pi only has `web_search`. Whether agy's `--mode plan` blocks commands can't be confirmed from this source. Consider applying `readonly` to agy's vote as well.
- **The MCP env allowlist** (`compainy:250`) only passes `XDG_CONFIG_HOME`. Delegated CLIs that sign in through environment API keys could fail inside `_serve`. The builder would then see only `CalledProcessError`, because line 126 drops the details.
- **The agy stream parser** (`compainy:92-95`) aborts the whole reply on any stdout line that isn't JSON, or on a result event with no `status`.
