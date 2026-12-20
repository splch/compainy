# Compainy

Compainy routes [Pi](https://pi.dev/) prompts to your preferred models for questions, coding, and code review.

**Use public sessions only.** Pi shares history and tools across providers.

Set your models and classifier in [compainy.example.json](compainy.example.json), then run:

```sh
pi -e ./router.ts --model compainy/auto --compainy-config ./compainy.example.json
```

Run [`/skill:review-models`](.agents/skills/review-models/SKILL.md) here to have your models debate replacements.

## How it works

```mermaid
flowchart TD
    A["Pi requests compainy/auto"] --> B{"Tool loop, short follow-up,<br/>or transient retry?"}
    B -->|Yes| C["Try to keep the current model and effort"]
    B -->|No| D["Classify the prompt's role<br/>(ask, build, review) and effort"]
    D --> E{"Warm prompt cache<br/>and close scores?"}
    E -->|Yes| F["Favor the current role and model"]
    E -->|No| G["Use the new role's models"]
    F & G --> H["Prefer models that are off cooldown,<br/>accept images if needed,<br/>and fit the context"]
    H --> I["Pick the favored model if it remains,<br/>else the first"]
    C & I --> J["Cap effort at your thinking level"]
```
