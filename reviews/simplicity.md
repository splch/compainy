# Compainy deletion review

The script is already tight. Realistic savings are about 15–19 lines out of 276, and only about 3 of those come with no tradeoff.

**Ranked reductions**

1. **Remove agy's special stream format (about −9 lines, tradeoff).** Give `profiles.agy.print` `-p "{prompt}"`, the same form `vote` already uses. Then `run` (compainy:85-87, 90-96) shrinks to one `subprocess.run`, and the `"--input-format"` test at compainy:258 goes away. The cost: the prompt goes on the command line, where a single argument is capped at about 128 KiB and other users can see it with `ps`. You also rely on the exit code instead of the explicit `SUCCESS` check.
2. **Simplify tune's plumbing (about −5 lines, tradeoff).**
   - Survey voters one after another instead of through `ThreadPoolExecutor` (−2). Tune gets slower.
   - Replace the temp-file-and-`os.replace` save with `CONFIG.write_text` (−3). A crash mid-write could leave a partial config.
   - Keep the majority rule, the two-cited-votes rule and the TOML round-trip check.
3. **Delete redundant guards (−3 lines, no tradeoff).**
   - The `isinstance(args, list)` check (compainy:70-71) is redundant. A bad value already raises `TypeError` or `IndexError`, which the top-level handler reports.
   - The `PATH` change (compainy:246) is unused, because the delegate instruction already uses the absolute `EXE` path.
4. **Send build print mode through `run` (−2 lines, tradeoff).** This would remove compainy:260-261. The cost: build output is buffered instead of shown live, and the timeout drops from 900s to 480s.

**Must stay**
- `serve`, which is how Codex delegates from inside its sandbox, plus `COMPAINY_CHILD`.
- `alfred`, which stops if the local server is down, never falls back, and checks the server URL.
- The rule reserving `sensitive` for Alfred.
- The sensitive-keyword line in `classify`.
- `@role` handling from both arguments and piped input.
- The top-level error mapping.

**Note:** Nothing in the code or DESIGN.md runs tune monthly. DESIGN.md says "on demand," so a monthly schedule would add code rather than remove it.
