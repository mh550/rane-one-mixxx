# Context pack for `M5`

Chosen by the harness from entries.jsonl in a fixed order; each item names its line. The full record is entries.jsonl / progress-archive.md.

## This feature's earlier attempts

- 2026-10-26 02:56 · M5-06 · passes: Step 4 verified as Michael reworded it (answer (a)): deck 1 top/centre/bottom and deck 2 top/centre within ±0.5 %, deck 2 bottom pinned as a 0.8–7.3 % sag (bounds tightened to match), 0.5x ±0.5 % in every 250 ms window in sweeps 2 and 3. Also fixed the red suite: two temp dirs from the main merge now use tempDir().; tests 1058 → 1058; files tests/platter-fader.test.mjs, tests/census.test.mjs, tests/census-map.test.mjs, docs/research/2026-10-24-census-analysis.md → entries.jsonl:1

## Michael's answers

- ### 2026-10-26 02:51 (local) (a): reword M5-06 step 4 as you proposed: deck 1 top/centre/bottom and deck 2 top/centre within ±0.5 %; deck 2 bottom pinned as a sag (0.8–7.3 % under 0.5×), reaching 0.5× ±0.5 % in a 250 ms window in sweeps 2 and 3. → INBOX.md

## Discoveries for this feature

- Discovery (M5-06, affects run): Merging main's tempDir() cleanup missed branch-only call sites (census.test.mjs:312 lost its mkdtempSync import; census-map.test.mjs never converted). Check new test files after merges from main. → entries.jsonl:1
