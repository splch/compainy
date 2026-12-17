# Early implementation review · summary

Regression cases from the original review

- Trailing `--dry-run` accidentally launched a writer. Recognize options anywhere before `--`.
- “Investigate and fix” and “make the search case sensitive” need a writer.
- Insert flags after the executable and before the prompt option.
- Identify missing routes and profiles in config errors.

Also check agy voter restrictions, credentials available to MCP delegates and malformed stream events.
