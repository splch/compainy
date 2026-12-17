# Compainy

Compainy picks a CLI for your task and hands it the conversation. You can let it choose locally, name a role, or preview the choice before launching anything.

## Try it offline

From this directory, use Python 3.11+ with `readline`. No pip install is needed.

```sh
./compainy --help
./compainy --dry-run -p 'How would you fix this test?'
# ask -> agy (print)
./compainy --dry-run -p 'Investigate and fix the flaky test'
# build -> codex (print)
./compainy --dry-run -p @review 'Check the patch'
# review -> claude (print)
```

These previews assume the bundled `compainy.toml`. For live use, install the CLI for your chosen route on `PATH` and sign in to it first.

## Before you run a task

**The shipped profiles skip approval prompts.** Codex uses `approval_policy="never"`. Claude and agy use `--dangerously-skip-permissions`. Check the active configuration and work in a directory you trust. The CLI enforces its own restrictions.

| Role | Default | Intended use and access |
| --- | --- | --- |
| `@ask` | agy | Explain, research or plan. Denies file writes, commands, MCP, URL execution and downloads. |
| `@build` | codex | Edit and test with the `workspace-write` sandbox. |
| `@review` | claude | Find defects with Read, Glob and Grep. |
| `@sensitive` | alfred | Chat directly with a local server, without tools, web access or delegation. |

**Choose `@sensitive` before entering private material.** Other routes can send prompts, piped data and workspace context to remote services. Automatic routing uses first-line wording and can miss private content. Start a fresh session with `./compainy @sensitive` and enter the task at the prompt to keep it out of shell history.

Alfred requires a trusted local server serving model `alfred`. In `~/.pi/agent/models.json`, `providers.llama-server` must have `baseUrl` set to `http://127.0.0.1:8090/v1` and an `apiKey` (environment variable name or literal key). Compainy stops locally on failure. It cannot control what the server logs or forwards.

## Choose a route and session

A leading `@role` wins. Otherwise Compainy looks for cues such as “local only”, questions, requests to make changes and requests for review. Unclear tasks go to `ask`. Use `--` before literal options in a prompt.

```sh
./compainy
./compainy @ask 'Explain how this project handles timeouts'
./compainy @build 'Fix the failing parser test and verify the fix'
```

In a terminal, running without a task prompts for one. Follow-ups stay with the selected CLI. Alfred has its own `alfred>` prompt.

Use `-p` or `--print` for one reply. Piped input also selects print mode. Compainy appends stdin after the command-line task, writes the route to stderr and sends the answer to stdout.

```sh
./compainy -p @ask -- 'What does --dry-run do?'
git diff --cached | ./compainy @review 'Flag regressions in these staged changes'
printf '%s\n' '@ask' 'Explain the route table' | ./compainy
```

## Delegate from a build

```sh
./compainy @build 'Fix the parser, run its tests, then request an independent review'
```

The builder is instructed to be the sole writer and avoid native subagents. Codex gets the Compainy MCP tool `delegate`. It takes a `role` (`ask` for research or `review` for a second opinion) and a `brief` containing the relevant context or diff. The tool accepts configured print roles except `build` and `sensitive`. Other builders are instructed to pipe a brief to `compainy -p @ROLE`. Compainy rejects nested builds marked with `COMPAINY_CHILD`.

## Configure roles

`./compainy tune --dry-run` prints the active config path. Compainy uses the file beside the executable unless a user config exists. The user file replaces the entire bundled config. To start with a copy without overwriting existing settings, run

```sh
dir="${XDG_CONFIG_HOME:-$HOME/.config}/compainy"
mkdir -p "$dir"
cp -n compainy.toml "$dir/config.toml"
```

Edit the existing `[routes]` table. For example, add `docs = "claude"` and try `./compainy --dry-run -p @docs 'Check the examples'`. Custom roles are explicit. Keep `sensitive = "alfred"` fixed.

Each `[profiles.NAME]` defines argument arrays. `interactive` gets the task as a final argument and `print` reads stdin unless an explicit `"{prompt}"` argument places it elsewhere. Shared `flags` combine with `builder` for build or `readonly` for other task roles. Check those flags before switching profiles. Missing restrictions are not supplied automatically.

## Tune the routes

`./compainy tune` makes live requests. It asks each distinct voting model to search the public web from a temporary directory. The survey includes role names and candidate profile IDs and model labels. The bundled Pi vote uses web search too. A `vote` command opts a profile into voting. Candidates need both `interactive` and `print`.

A change needs a strict majority of all invited voters, including abstentions in the total, and at least two votes with reasons and source URLs. Compainy checks URL format only. Inspect the evidence and proposed diff. Only `y` or `yes` at a terminal saves changes to the user config. Piped approval never applies changes. Alfred stays fixed.

## Offline tests

```sh
python3 -B -m unittest test_compainy.py
```

The suite uses temporary homes and fake CLIs. It needs no logins or model access.
