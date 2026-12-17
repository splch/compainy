# Compainy

One command, one editable table. The selected harness owns the terminal, permissions and conversation.

```toml
[routes]
ask       = "agy"
build     = "codex"
review    = "claude"
sensitive = "alfred"
```

These are [proposed assignments](research/tune-2026-12-16/README.md). Each name selects a configured harness and model. Change the table to swap agents or add a role.

- **ask** — Explain, investigate, research or plan without editing. Default when unclear.
- **build** — Make and verify a change.
- **review** — Independently check existing work and report defects.
- **sensitive** — Keep the entire task local with Alfred, including any delegation. No web or remote fallback. Stop if isolation is unavailable.

`compainy` reads a prompt or takes it from the command line. Choose the role locally from the requested outcome. An explicit `@role` wins. Select `@sensitive` before giving private input. Follow-ups stay in the native session.

Subagents use the same lookup. For “fix and review,” the builder pipes a brief and diff to `compainy -p @review`. Findings return on stdout. Only the builder writes. Native child launches must be redirected or disabled to guarantee coverage.

Run `compainy tune` on demand. Ask each model once to search the web and defend its votes for the configured roles. Propose changes backed by a strict majority of invited models and at least two cited votes. Keep `sensitive` fixed. Show the diff before applying.

Use one Python script with standard library TOML and process execution. Reuse each harness’s interactive and print commands.
