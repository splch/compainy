# Compainy

Compainy routes [Pi](https://pi.dev/) prompts to your preferred models for questions, coding, and code review.

**Use public sessions only.** Pi shares history and tools across providers.

Set your models and classifier in [compainy.example.json](compainy.example.json), then run:

```sh
pi -e ./router.ts --model compainy/auto --compainy-config ./compainy.example.json
```

To skip the flag, save your config as `~/.pi/agent/compainy.json`, or as `.pi/compainy.json` in a trusted project.

Everything else is optional, including roles, effort levels, and cooldowns. See `defaults` in [router.ts](router.ts). To add a role, give it models in `routes` and a description in `roles`.

Run [`/skill:review-models`](.agents/skills/review-models/SKILL.md) here to have your models debate replacements.

## How it works

```mermaid
flowchart TD
    A{"New prompt?"} -->|Yes| B["Classify its role and effort"]
    A -->|"No: tool loop, retry,<br/>or short follow-up"| C["Keep the current model and effort"]
    B --> D["Use the role’s first suitable model,<br/>or the current one if its cache is warm<br/>and the scores are close"]
    C -->|If unavailable| D
    C & D --> E["Cap effort at your thinking level"]
```
