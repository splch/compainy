# Manual tune · 16 December 2026

Only Codex for build won a majority. No live config changed.

## Roles

The [open ballot](roles/brief.txt) produced these groupings.

| Voter | Proposed roles in its own words | Fallback |
|---|---|---|
| [Claude](roles/claude.json) | build, review, ask | build |
| [Codex](roles/codex.json) | inspect, change | inspect |
| [agy](roles/agy.json) | explore, plan, build, review | build |
| [Alfred via Pi](roles/pi.json) | build, review, explore, plan | explore |

All four separated answers from changes. Three proposed review. Two split planning out. Combine planning and research in ask. Break the fallback tie in favor of ask to avoid edits. The user reserved sensitive for Alfred.

## Assignments

The earlier [web ballot](brief.txt) split research and planning. Each voter worked independently in a fresh session. Codex and Pi used medium effort, Claude and agy high. An ambiguous Codex effort setting invalidated a preliminary round.

| Voter | Build | Review | Research | Plan |
|---|---|---|---|---|
| [Claude](claude.json) | Codex | Claude | — | — |
| [Codex](codex.json) | Codex | agy | agy | — |
| [agy](agy.json) | Codex | — | Codex* | Codex |
| [Alfred via Pi](pi.json) | Codex | Claude | agy | Claude |

Three votes required. Dashes indicate abstention. Excluding agy’s unverifiable BrowseComp claim (*) changed no outcome.

- **Build** went to Codex unanimously. [Terminal-Bench](https://www.tbench.ai/?efforts=all) used max effort. [OpenAI](https://openai.com/index/introducing-gpt-6-3-astra/) also reported medium. No local benchmark ran.
- **Review** provisionally went to Claude with two votes. [MacroscopeBench](https://prasso.ai/benchmark) favored Neon for accuracy and Opus for speed and cost. [Kodus](https://kodus.io/en/best-llms-for-code-review/) reported 73 of 245 for Opus, correcting Claude’s denominator.
- **Ask** provisionally went to agy with two research votes. [Parallel](https://parallel.ai/leaderboard) evaluated search with its own tools. Nobody voted on the combined role.
- **Sensitive** stayed with Alfred. Pi’s public web vote tested no privacy guarantees.
