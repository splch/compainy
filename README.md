# Compainy

Compainy routes tasks to agent CLIs. Preview routes offline with Python 3.11+ and `readline`.

```sh
./compainy --dry-run 'How would you fix this?'       # ask -> agy
./compainy --dry-run 'Investigate and fix the test'  # build -> codex
./compainy --dry-run @review 'Check the patch'       # review -> claude
```

## Before running live

Install the CLI on `PATH` and sign in. **Bundled profiles skip approvals.** Codex uses `approval_policy="never"`. Claude and agy use `--dangerously-skip-permissions`. Check [their flags](compainy.toml) and use a trusted directory. Each CLI enforces its own restrictions.

| Role | Default | Access |
| --- | --- | --- |
| `@ask` | agy | Answers, research and plans. Denies writes, commands, MCP, URL execution and downloads. |
| `@build` | codex | Edits and tests with `workspace-write`. |
| `@review` | claude | Checks work with Read, Glob and Grep. |
| `@sensitive` | alfred | Local chat without tools, delegation or remote fallback. |

**Run `./compainy @sensitive` before typing private data.** This avoids shell history. Terminal scrollback remains. Other roles can send prompts, stdin and workspace context remotely. First-line routing can miss private content.

Use a trusted local server for model `alfred`. In `~/.pi/agent/models.json`, set `providers.llama-server.baseUrl` to `http://127.0.0.1:8090/v1` and `apiKey` to a key or environment variable name. The server controls logging and forwarding.

## Chat or print

```sh
./compainy
./compainy @build 'Fix the parser, test it and request independent review'
./compainy -p @ask -- 'What does --dry-run do?'
git diff --cached | ./compainy @review 'Find regressions'
```

A leading `@role` wins. Unclear tasks default to `ask`. Chat keeps the role unless a privacy cue selects Alfred. Switching roles or typing `/new` clears the last 8,000 characters of context. Use `/quit` to exit. Activity goes to stderr. Failed turns leave chat open.

Use `-p`, `--print` or a pipe for one reply on stdout. Stdin follows the task and can start with `@role` when no task is given. Use `--` before literal options.

## Configure

`./compainy tune --dry-run` shows the active file. A user config replaces the bundled file. To copy it without overwriting existing settings, run

```sh
dir="${XDG_CONFIG_HOME:-$HOME/.config}/compainy"
mkdir -p "$dir"
cp -n compainy.toml "$dir/config.toml"
```

Edit `[routes]`. Adding `docs = "claude"` enables `@docs`. Keep `sensitive = "alfred"`.

Each profile’s `print` command reads stdin unless an argument is `"{prompt}"`. Compainy adds `flags` and either `builder` or `readonly`. Supply restrictions yourself.

`./compainy tune` asks each distinct model with a `vote` command to search the public web from a temporary directory. It shares role names and candidate IDs and model labels, including with Pi. Candidates need `interactive` and `print`.

Changing a route requires two or more cited votes and a majority of all invitees. Check the reasons, sources and diff. Compainy checks URL syntax only. Only a terminal reply of `y` or `yes` saves the user config. Alfred stays fixed.

See [delegation and design](DESIGN.md). Run offline tests with `python3 -B -m unittest`.
