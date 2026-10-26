# Context pack for `M6-08`

Chosen by the harness from entries.jsonl in a fixed order; each item names its line. The full record is entries.jsonl / progress-archive.md.

## Michael's answers

- ### 2026-10-26 02:51 (local) (a): reword M5-06 step 4 as you proposed: deck 1 top/centre/bottom and deck 2 top/centre within ±0.5 %; deck 2 bottom pinned as a sag (0.8–7.3 % under 0.5×), reaching 0.5× ±0.5 % in a 250 ms window in sweeps 2 and 3. → INBOX.md

## Discoveries for this feature

- Discovery (M6-05, affects M6-07, M6-08, M6-09): Pad mode state is RaneOne.deckN.padMode.mode (the PadMode component, not in sameNote); the pads are RaneOne.deckN.pads.pad1..8. Mixxx 2.5's roll forces slip_enabled 1 and then 0, so Pad saves the deck's Slip and writes it back after the roll. → entries.jsonl:7
- Discovery (M5-06, affects run): Merging main's tempDir() cleanup missed branch-only call sites (census.test.mjs:312 lost its mkdtempSync import; census-map.test.mjs never converted). Check new test files after merges from main. → entries.jsonl:1

## What it builds on

- 2026-10-26 04:51 · M6-06 · passes: FX section mapped per D32 (paddles set their unit's enable, FX1–6 counted no-ops, Tap on the paddled deck, depth's held paddle-on zero), platter CC 6/pitch bend to counting M7 placeholders, RaneOne.DEBUG log and install-mapping --debug. M6-02's todo check is on; 9 takes replay with 0 unhandled, 0 thrown.; tests 1213 → 1249; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/mapping-fx.test.mjs, tests/helpers/fake-mixxx.mjs, tools/install-mapping, … → entries.jsonl:8

## Lately in the run

- 2026-10-26 05:02 · M6-07 · passes: Seven census takes replayed through Midi Through into the dev Mixxx 2.5.6 (debug mapping, null sink): all exit 0, RaneOne: init, 0 controller warnings. Every row the Node harness says changes a control logged it in Mixxx; 0 gaps, 0 expected keys missing. D27's rate_ratio formula holds exactly (1.5/1/0.5). Mixxx stopped. Tests 1249 → 1250.; tests 1249 → 1250; files .harness/runs/rane-one-mixxx-2026-10-24/checks/M6-replay.md, .harness/runs/rane-one-mixxx-2026-10-24/checks/M6-replay-compare.mjs, mapping/Rane-One-scripts.js, tests/mapping-fx.test.mjs, docs/decisions.md, … → entries.jsonl:9
- 2026-10-26 04:22 · M6-05 · passes: Pads and pad modes are mapped per D30: RaneOne.PadMode (mode notes 0/13/7/11/12 on ch 5/6, Hot Cue at init) and eight RaneOne.Pad per deck (notes 20–27, Shift 28–35), momentary targets read at the press. There are 84 new XML entries. Takes 03–06/27/28 replay with nothing unhandled. Review fix: a Roll pad writes back the deck's Slip.; tests 1188 → 1213; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/mapping-pads.test.mjs, tests/mapping-deck.test.mjs, docs/decisions.md, … → entries.jsonl:7
