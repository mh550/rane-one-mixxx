<!-- harness: rendered from entries.jsonl after every session; edits here are overwritten -->
# Progress log · run rane-one-mixxx-2026-10-24

What this is: the shared memory of this harness run. Every session appends one entry **at the top** (newest
first) when it finishes: what it built, what it verified (commands and numbers), what it could not do, and
questions for Michael. Sessions start with an empty context; this file, `feature_list.json`, `brief.md`,
`CLAUDE.md`, `docs/spec.md` and `docs/decisions.md` are all they know.

How to read `feature_list.json`: features are in priority order; the harness hands a session the first
feature whose `passes` is false and whose `after` dependencies all pass. A session edits only its own
feature's `passes`. Steps are what the verifier re-runs, so meet them literally (names, numbers, commands).

How Michael steers: edit `INBOX.md` on this branch (`status: pause|stop`; answers under `## Answers`).
Every session reads it at startup. Michael's brief for this run is `brief.md` next to this file; it wins
over the spec on scope: **M5 then M6, nothing else, no M7 platter wiring.**

---

### 2026-10-26 03:01 · verify M5 · passes

All 10 M5 features hold. Suite 1058/1058 green; census CSVs and diff regenerate identically; platter-run-all gives 0 glitches on 24 takes; ticks/rev, rates, fader sweeps and spin tables re-derived. M5-06 step 4 judged by Michael's reworded answer (a).

| Feature | Step | What you ran or read | What you saw | Holds |
|---|---|---|---|---|
| M5-01 | 1 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-01 | 2 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-01 | 3 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-01 | 4 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-01 | 5 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-01 | 6 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-01 | 7 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |
| M5-02 | 1 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-02 | 2 | tools/analyze-platter 12-hand-d2-slow.jsonl --deck 2; same without --deck | CC 6 deltas -1 x2870, +1 x3198 (+-2 minor), net -4; without --deck 0 CC 6; --help says default 1 | yes |
| M5-02 | 3 | tools/platter-run 21-motor-d2-33.jsonl --deck 2 | runs to end, 'control flips under 20 ms: 0', 0 timer unwrap errors | yes |
| M5-02 | 4 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-02 | 5 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |
| M5-03 | 1 | tools/census on the 7 takes --shift 16:50 and --diff vs MK2, diffed against committed CSVs | identical (134 rows; both 125/only-mk1 12/only-mk2 75) | yes |
| M5-03 | 2 | read controls CSV; script: every map row has one controls row | 141 rows, 0 missing, 0 duplicates; capture 57 / mk2 72 / unknown 12 | yes |
| M5-03 | 3 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-03 | 4 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-03 | 5 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-03 | 6 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |
| M5-04 | 1 | analyze-platter 09 and 13 --deck 2 | net +36008 and +35987; doc gives 3600, mark error, 3584 excluded, 3598 excluded by period | yes |
| M5-04 | 2 | analyze-platter 07 --markers; read doc saturation table | 3 timed -1 at 0.97-0.99, 5 band deltas, 3 exceptions on backward CC0 passes; 'saturation confirmed with one exception'; D24 marked VERIFIED/amended | yes |
| M5-04 | 3 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-04 | 4 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-04 | 5 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-04 | 6 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-04 | 7 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |
| M5-05 | 1 | analyze-platter 15 and 21 --phases 4-63 | timer 2,822,403/s and 2,822,501/s, net -117950/+117792; matches doc table (33.318/33.273 rpm) | yes |
| M5-05 | 2 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-05 | 3 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-05 | 4 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-05 | 5 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-05 | 6 | take-events 25 --no-platter; read doc | Shift 50 ch16, note 10 ch5/6, cc ch15 96 at 34.571/37.606 s as documented; reverse pad marked UNVERIFIED round 2 | yes |
| M5-05 | 7 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-05 | 8 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-05 | 9 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |
| M5-06 | 1 | tools/fader-sweeps 23 and 24 --deck 2 | holds table identical to doc: +-50 % range, 16383 -> 1.5, 0 -> 0.5; deck 2 bottom 0.464 sag | yes |
| M5-06 | 2 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-06 | 3 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-06 | 4 | read tests/platter-fader.test.mjs, doc; node --test | passes; top/centre within 0.5 %; deck 2 bottom pinned as sag per Michael's answer (a) reword (feature text itself not edited) | yes |
| M5-06 | 5 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-06 | 6 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |
| M5-07 | 1 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-07 | 2 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-07 | 3 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-07 | 4 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-07 | 5 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |
| M5-08 | 1 | tools/platter-run-all | 24 rows (07-15,17-21,23-26,29-34), 'glitches 0' on every take, 24 takes: 0 control flips under 20 ms | yes |
| M5-08 | 2 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-08 | 3 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-08 | 4 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-08 | 5 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |
| M5-09 | 1 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-09 | 2 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-09 | 3 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-09 | 4 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-09 | 5 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |
| M5-10 | 1 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-10 | 2 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-10 | 3 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-10 | 4 | read artifact named in step + named test files (node --test platter-*/census* all pass) and spot-checked tool output | artifact present and matches the step; cited numbers re-derived where tools applied | yes |
| M5-10 | 5 | npm test (check.sh, cached green) | 1058 tests, 1058 pass, 0 fail | yes |

- *025628-verify-M5 · claude-sonnet-5-5*

### 2026-10-26 02:56 · M5-06 · passes

Step 4 verified as Michael reworded it (answer (a)): deck 1 top/centre/bottom and deck 2 top/centre within ±0.5 %, deck 2 bottom pinned as a 0.8–7.3 % sag (bounds tightened to match), 0.5x ±0.5 % in every 250 ms window in sweeps 2 and 3. Also fixed the red suite: two temp dirs from the main merge now use tempDir().

- **Files:** tests/platter-fader.test.mjs, tests/census.test.mjs, tests/census-map.test.mjs, docs/research/2026-10-24-census-analysis.md
- **Verified:** check.sh green, 1058 tests (red at start: census --diff --out ReferenceError mkdtempSync, temp-cleanup census-map x2). Steps 1-3, 5 re-read in doc § Pitch fader and Range and D27; step 4 by tests/platter-fader.test.mjs (16 pass).
- **Tests:** 1058 → 1058
- **Discovery** (affects run): Merging main's tempDir() cleanup missed branch-only call sites (census.test.mjs:312 lost its mkdtempSync import; census-map.test.mjs never converted). Check new test files after merges from main.
- **Proposed change:** M5-06 step 4 text: use Michael's answer (a) wording; also 'whether 0 is the top' can't be read from the takes (16383 is the fast end, physical end UNVERIFIED, round 2).
- *01-M5-06 · claude-opus-5-5*
