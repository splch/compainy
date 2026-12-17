# Compainy

Compainy routes requests to signed-in agent CLIs on `PATH`. Requires Python 3.11+.

**Bundled CLIs, delegates and `tune` voters have shell and network access without approval.** Use trusted inputs and projects.

```sh
./compainy                                      # chat
./compainy --dry-run 'Push to main'             # run only the router
./compainy -p @ask -- 'What does --dry-run do?' # one reply, skip routing
git diff | ./compainy @review 'Find bugs'
```

Try “write a plan”, “build this”, then “review the changes”. Local Alfred chooses a role each turn. Agents share up to 8,000 characters of history. Use `@role` inline or alone to choose the next agent. `Ctrl-C` cancels, `/new` resets and `/quit` exits.

For SSH, run Compainy inside `shpool` (`simple` restore mode). Reattaching shows the latest reply or the running request’s status without repeating the work. `/last` replays it in any chat. Replay stays in memory, skips private replies and clears on `/new` or exit.

`-p`, `--print` and pipes give one reply on stdout. Activity goes to stderr. The router sees stdin only when you omit the task.

## Alfred and privacy

**Start `./compainy @sensitive` before entering private data.** Other roles can send data remotely. Private chat stays local until you switch roles or reset. Entering or leaving it clears history but leaves terminal scrollback.

The default router and private chat use Alfred without tools or remote fallback. In `~/.pi/agent/models.json`, set `providers.llama-server.baseUrl` to `http://127.0.0.1:8090/v1` and `apiKey` to a key or environment variable name.

## Configure

`${XDG_CONFIG_HOME:-$HOME/.config}/compainy/config.toml` replaces [the defaults](compainy.toml). `./compainy tune --dry-run` shows the active file.

- `[router]` selects a profile and prompt. `[intents]` describes roles. `[routes]` maps them to profiles. `[instructions]` guides top-level requests.
- `history_chars` limits shared history. `max_depth` limits delegation. Roles in `private` require a `local` provider.
- CLI profiles share `flags` across `print` and `vote`. `print` reads stdin unless you specify `"{prompt}"`. `stream` adds chat flags. `json_input` enables agy's stream protocol.

`./compainy tune` proposes route changes based on [benchmark votes](research/tune-2026-12-16/README.md). A majority (at least two voters) must agree and cite sources. Review the diff before approving. Private roles stay fixed.

Run offline tests with `python3 -B -m unittest`.
