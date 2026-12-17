# Manual tune · 16 December 2026

**Proposed first run** — Codex builds, Claude reviews, agy answers questions and Alfred handles sensitive work locally. Only the build assignment won a majority. No live configuration changed.

## Which roles belong in the default table?

The [role ballot](roles/brief.txt) gave no candidate list. I grouped equivalent outcomes across the four responses.

| Voter | Proposed roles in its own words | Fallback |
|---|---|---|
| [Claude](roles/claude.json) | build, review, ask | build |
| [Codex](roles/codex.json) | inspect, change | inspect |
| [agy](roles/agy.json) | explore, plan, build, review | build |
| [Alfred via Pi](roles/pi.json) | build, review, explore, plan | explore |

All four separated changes from answers. Three separated independent review. Only two split planning out. Use **build**, **ask** (including planning and research), and **review**. Choose ask on the 2–2 fallback tie so an ambiguous request leaves files untouched. The user reserved **sensitive** for Alfred outside the vote.

## Who should do the work?

This [web research ballot](brief.txt) came first, so it asked about planning and research separately. The links below preserve the models’ original defenses, including claims that did not hold up.

| Voter | Build | Review | Research | Plan |
|---|---|---|---|---|
| [Claude](claude.json) | Codex | Claude | — | — |
| [Codex](codex.json) | Codex | agy | agy | — |
| [agy](agy.json) | Codex | — | Codex* | Codex |
| [Alfred via Pi](pi.json) | Codex | Claude | agy | Claude |

A dash means abstention. Three of four votes were required. *I could not verify agy’s BrowseComp numbers from its sources, so I exclude that research vote. No outcome changes.*

- **Codex for build, 4/4.** [Terminal-Bench 4.1](https://www.tbench.ai/?efforts=all) supports a strong terminal coding result at max effort. [OpenAI’s report](https://openai.com/index/introducing-gpt-6-3-astra/) also discusses medium effort. The published runs differ from this local setup.
- **Claude for review, provisional.** Two votes and an independent profile from the builder. [MacroscopeBench](https://prasso.ai/benchmark) found Neon High more accurate but Opus 5.5 High faster and cheaper in its review environment. [Kodus](https://kodus.io/en/best-llms-for-code-review/) currently reports 73 of 245 for Opus, correcting the denominator in Claude's ballot.
- **agy for ask, provisional.** Two research votes. [Parallel’s December 9 search evaluation](https://parallel.ai/leaderboard) favors Gemini 4 Neon using Parallel’s tools. It does not establish superiority on planning or local code questions. The combined ask role was not voted on directly.
- **Alfred for sensitive, fixed.** Alfred is the current local model behind Pi. Its public research session used a web extension and no project content. That session does not establish private-mode isolation.

Each voter ran in a fresh session without seeing the others’ answers. I discarded a preliminary round after the Codex CLI reported an ambiguous effort setting. The counted round explicitly used Codex and Pi at medium, Claude and agy at high. These are recommendations based on published evidence. No local coding benchmark was run.
