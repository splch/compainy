# Design

One standard-library Python script owns the terminal and history. Each turn launches a fresh print command or calls Alfred locally. [One table](compainy.toml) routes both user requests and delegated work. The [initial vote](research/tune-2026-12-16/README.md) informed the defaults.

The builder alone should write. It sends a brief to `ask` for research or a diff to `review` for independent review.

- Codex calls the `delegate` MCP tool with `role` and `brief`. The server runs outside the sandbox so delegates can authenticate. It accepts print roles except `build` and `sensitive`.
- Other builders pipe a brief to `compainy -p @ROLE`.

`COMPAINY_CHILD` blocks nested builds. Enforcing delegation also requires the CLI to prevent direct child launches.
