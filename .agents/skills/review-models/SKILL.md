---
name: review-models
description: Have Compainy’s models propose and debate replacements.
---

Share only public data.

1. Find classifiers and models in `pi --list-models` and Pi’s `models-store.json`. Gather recent primary sources.
2. Ask each distinct primary in parallel to pick a classifier and rank models for each configured role, and whether any role should be added or dropped. Require source links. Hide the current lineup.
3. Anonymize proposals. Give each model one fresh session to challenge them.
4. Verify sources. Test proposed route models in Pi. Score classifiers and wording with [eval.ts](eval.ts): tune on `tune`, then run `test` once.
5. Show the `compainy.json` diff, evidence, and dissent. Await approval before editing.
