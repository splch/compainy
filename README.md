# Compainy

Compainy has one model do the work in [Pi](https://pi.dev/) and another provider’s model check it. It also sets the thinking level for each prompt.

**Use public sessions only.** Pi shares history and tools across providers.

Set your models and classifier in [compainy.example.json](compainy.example.json), then run:

```sh
pi -e ./router.ts --model compainy/auto --compainy-config ./compainy.example.json
```

To skip the flag, save your config as `~/.pi/agent/compainy.json`, or as `.pi/compainy.json` in a trusted project.

Everything else is optional, including roles, effort levels, and cooldowns. See `defaults` in [router.ts](router.ts). To add a role, give it models in `routes` and a description in `roles`. Add one only where a different model does better, since each handoff loses the last model’s reasoning.

Checks follow `edit` or `write` calls at medium effort or above. They use another provider’s model if one is available, and cost extra quota. Set `"checks": 0` to turn them off.

Run [`/skill:review-models`](.agents/skills/review-models/SKILL.md) here to have your models debate replacements.

## How it works

```mermaid
flowchart TD
    A["Your prompt"] --> B{"Asking for a review?"}
    B -->|No| C["General: learn, plan, and build"]
    B -->|Yes| D["Review: another provider’s model"]
    C --> E{"Edited files at medium<br/>effort or above?"}
    E -->|Yes| F["Check: another provider’s model"]
    F -->|Problems| G["The first model verifies and fixes them"]
    E -->|No| H["Done"]
    F -->|None| H
    G --> H
```

Your thinking level caps every step. If a model is unavailable, hits a plan limit, or runs out of credits, Compainy tries the next model in that role. If none remain, Pi shows the last error.

Set `cooldownErrors` to choose which errors trigger fallback and `cooldownSeconds` to set how long to skip the model (default 60 seconds).
