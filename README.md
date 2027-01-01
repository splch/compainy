# Compainy

Compainy chooses a model and thinking level for each prompt. After a successful `edit` or `write` at medium effort or above, it asks a different provider to check the work. The original model verifies and fixes reported problems.

**Use only with data you can share.** Providers may receive chat history and tool results. The classifier receives prompt excerpts and recent tool names. Classification and review can cost extra.

## Pi

```sh
pi -e ./router.ts --model compainy/auto --compainy-config ./compainy.example.json
```

To skip the flag, save your config as `~/.pi/agent/compainy.json` or `.pi/compainy.json` in a trusted project. Use `NODE_DEBUG=compainy` to trace decisions.

## Pi Roam

Run `npm install` and `npm run build` with Node 26.15.1 or newer. Install **`dist/roam/`**, not the source folder. This self-contained plugin keeps the `home.compainy` ID. See [Roam setup](roam/README.md). To ship it separately, run `npm pack ./dist/roam`.

## Routing

[compainy.example.json](compainy.example.json) supplies both the Pi example and Roam’s build-time policy. List aliases or `provider/model` IDs in preference order. The adapters map `opus`, `astra`, and `neon` to their own providers. Pi also maps `fable`. Missing models drop out.

The classifier chooses general work, research, or review. If it fails, local rules take over. Omit `classifier` to use `defaultRole`. Your thinking level caps every step. Set `checks` to `0` to skip automatic reviews. See [core.ts](core.ts) for defaults, including the 60-second cooldown.

## Another host

`npm pack` builds a dependency-free ESM package with types and the Pi extension. The core needs no credentials, storage, or network access. Keep `state` per conversation.

```js
import { configure, classify, route } from 'compainy'

const config = configure(settings, aliases)
const choice = await classify(config, messages, state, askClassifier)
const plan = route(config, models, { messages, state, choice, ceiling: 'high', tokens })
// Dispatch candidates in order. Never replay after streaming output.
const model = plan.candidates[0]
if (model) state = plan.commit(model)
```

Only classify new prompts. Pass `lock` with the current `provider/model` during tool calls. Use `cooldown` for failed attempts and `next` to decide whether to check or fix. Pass all author provider IDs in `authors` when routing a check. The host handles compaction, streaming, and tools.

Run `npm test` to type-check and exercise both adapters without sending prompts. Run [`/skill:review-models`](.agents/skills/review-models/SKILL.md) in Pi to evaluate replacements.
