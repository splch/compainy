# Compainy

Compainy routes tasks to signed-in agent CLIs on `PATH`. Requires Python 3.11+.

**By default, `@build` can run commands and write files without approval.** Use trusted projects and inputs. Other roles and benchmark voters rely on each CLI’s planning or restricted mode.

```sh
./compainy                                      # chat
./compainy --serve                              # browser chat at the printed URL
./compainy --dry-run 'Push to main'             # route without running a worker
./compainy -p @ask -- 'What does --dry-run do?' # ask once, skip the router
git diff | ./compainy                           # review a diff
git diff | ./compainy @review+                  # compare Claude and Codex
./compainy doctor                               # check config, binaries and Alfred
```

Local Alfred picks a role and reasoning effort. Chat asks you to confirm uncertain choices. Type `@role` alone or before a task to override the choice. Use `-p`, `--print` or a pipe for one reply on stdout. Activity goes to stderr. The router sees stdin only when you omit the task.

Chat resumes the same agent’s session when possible. Role changes and failed resumes use up to 8,000 characters of shared history. Agents may save sessions on disk.

- `Ctrl-C` cancels, `/new` resets and `/quit` exits.
- `/last` replays the latest public reply or status. Replay stays in memory and clears on reset or exit. Over SSH, reattaching to `shpool` in `simple` restore mode replays automatically.

Browser chat listens on localhost (port 8765, configurable with `COMPAINY_PORT`). **Keep the URL secret. Anyone with it can run `@build`.** For remote access use `ssh -L 8765:127.0.0.1:8765 host`. The browser accepts uncertain routes automatically and shows replies when complete. Use `@role` to choose explicitly. Closing the tab leaves the session running.

## Privacy

**Start `./compainy @sensitive` before entering private data.** This role stays local until you switch roles or reset. Entering or leaving private chat clears history. Terminal scrollback remains.

Rules scan the task and stdin for common API keys and private key headers. Matches override explicit roles. Detection is incomplete. Every profile on a private route must be local.

Configure Alfred in `~/.pi/agent/models.json`. Set `providers.llama-server.baseUrl` to `http://127.0.0.1:8090/v1` and `apiKey` to a key or environment variable name. If Alfred is unreachable, untagged requests fall back to `@ask`, which can send them remotely. Remove `router.fallback` to stop instead. Private requests never use this fallback.

## Configuration

`./compainy tune --dry-run` shows the active file. A user config at `${XDG_CONFIG_HOME:-$HOME/.config}/compainy/config.toml` replaces [the defaults](compainy.toml).

- `[router]` sets the profile and prompt. `[intents]` describes roles. `[instructions]` guides top-level tasks. The nearest `.compainy.toml` up to the Git root can override only intents and instructions. Review unfamiliar project prompts.
- `[routes]` maps each role to one profile or an ordered list. Failures try the next profile, which can repeat partial work. Append `+` to run all profiles concurrently. Avoid concurrent writers on the same files.
- Roles in `writers` use `write_flags`. Other roles and all votes use `read_flags`. Keep permissions out of shared `flags`.
- `print` reads stdin unless given `"{prompt}"`. `stream` adds output flags for chat and telemetry. `json_input` enables agy’s stream protocol.
- `history_chars` limits shared history. `max_depth` limits delegation. Profile `timeout` overrides `timeout` or `delegate_timeout` in seconds.

## Maintenance

`./compainy tune` proposes changes when a majority of [benchmark voters](research/tune-2026-12-16/README.md) agree and cite sources. At least two votes are required. Review the diff before approving. Private roles stay fixed.

Enable `telemetry = true` for per-attempt logs in `${XDG_STATE_HOME:-$HOME/.local/state}/compainy/events.jsonl`. Logs exclude prompts, replies and session IDs. `./compainy stats` shows failures, latency, explicit role selections and provider-reported usage. Token and cost totals may be incomplete.

Run offline tests with `python3 -B -m unittest`.
