# Compainy

One Python 3.11+ command routes tasks to signed-in agent CLIs on `PATH`. Preview with `--dry-run`.

**Bundled agents have full shell and network access without approval prompts.** This includes delegates and `tune` voters. Use trusted inputs and projects. Agents can change files outside the repo, use credentials and push commits.

```sh
./compainy                                      # chat
./compainy --dry-run 'Push to main'             # build -> codex
./compainy -p @ask -- 'What does --dry-run do?' # agy
git diff | ./compainy @review 'Find bugs'       # claude
```

A leading `@role` wins. Unclear tasks go to `@ask`. Chat keeps the role and the last 8,000 characters until you switch roles or type `/new`. Use `/quit` to exit. Builders can pipe briefs or diffs to `compainy -p @ask` or `compainy -p @review`.

Use `-p`, `--print` or a pipe for one reply on stdout. Stdin follows the task. Activity goes to stderr.

## Private chat

Start `./compainy @sensitive` before entering private data. Automatic routing checks only the first line. Other roles can send prompts, stdin and workspace context remotely. Terminal scrollback remains.

Alfred runs locally without tools or remote fallback. In `~/.pi/agent/models.json`, set `providers.llama-server.baseUrl` to `http://127.0.0.1:8090/v1` and `apiKey` to a key or environment variable name. Use a trusted server.

## Configure

`./compainy tune --dry-run` shows the active file. `${XDG_CONFIG_HOME:-$HOME/.config}/compainy/config.toml` replaces [the defaults](compainy.toml). Add `docs = "claude"` under `[routes]` to enable `@docs`.

Profiles use `print`, optional `vote` and shared `flags`. Move any old `builder` or `readonly` flags you want to keep into separate profiles. Print reads stdin unless an argument is `"{prompt}"`.

`./compainy tune` asks each voting model to search the web from a temporary directory. It proposes route changes by cited majority of all invitees (at least two votes). Verify sources and the diff before answering `yes` to save. Alfred stays fixed.

[Initial vote](research/tune-2026-12-16/README.md) · Offline tests with `python3 -B -m unittest`
