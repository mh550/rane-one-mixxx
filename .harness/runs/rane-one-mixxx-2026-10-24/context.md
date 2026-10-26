# Context pack for `M6-04`

Chosen by the harness from entries.jsonl in a fixed order; each item names its line. The full record is entries.jsonl / progress-archive.md.

## Michael's answers

- ### 2026-10-26 02:51 (local) (a): reword M5-06 step 4 as you proposed: deck 1 top/centre/bottom and deck 2 top/centre within ±0.5 %; deck 2 bottom pinned as a sag (0.8–7.3 % under 0.5×), reaching 0.5× ±0.5 % in a 250 ms window in sweeps 2 and 3. → INBOX.md

## Discoveries for this feature

- Discovery (M6-03, affects M6-04, M6-05, M6-06): Building blocks for later M6 features: RaneOne.Layered (two notes, release on either), RaneOne.PushButton (tracks its held key), RaneOne.Button (a note-off is a release), RaneOne.noop/count (keys like '90 ch 1 43'), RaneOne.releaseAll (called in shutdown), RaneOne.shifted. → entries.jsonl:5
- Discovery (M6-01, affects M6-02, M6-04): Components' Pot calls engine.softTakeover only from its first input (Pot.input -> connect), so a takeover test must send a value first. → entries.jsonl:3
- Discovery (M6-01, affects M6-04, M6-05): Mixxx 2.5.6 has no [Mixer] group in shipped mappings or skins ([Master] still), and no beatjump_size_halve/double. → entries.jsonl:3
- Discovery (M5-06, affects run): Merging main's tempDir() cleanup missed branch-only call sites (census.test.mjs:312 lost its mkdtempSync import; census-map.test.mjs never converted). Check new test files after merges from main. → entries.jsonl:1

## Lately in the run

- 2026-10-26 03:50 · M6-03 · passes: Deck buttons on ch 1/2 and 5/6 (Play, Cue, Sync, Load, Back, pitch bends, Range/keylock, Reverse/censor, Slip/motor-off, pad parameter, loop and auto-loop buttons) and Shift are mapped as Components in RaneOne.Deck, with 108 XML entries (0x9n and 0x8n). Every input is guarded, nothing is sent, and the suite is green.; tests 1074 → 1152; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/mapping-deck.test.mjs, tests/mapping-xml.test.mjs → entries.jsonl:5
- 2026-10-26 03:28 · M6-02 · passes: M6-02 passes; commit `3007be8` is pushed to `harness/rane-one-mixxx-2026-10-24`. The suite is green: 1058 → 1074 tests. - **Harness:** `tests/helpers/fake-mixxx.mjs` loads Mixxx 2.5.6's own scripts and Components library from the Flatpak, records engine calls, and makes `midi` sends throw. Without the Flatpak its tests skip with the reason. - **Real mapping:** it has no controls yet, so the three…; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/fixtures/README.md, tests/fixtures/mapping-harness/Probe.midi.xml, tests/fixtures/mapping-harness/probe-scripts.js, … → entries.jsonl:4
- 2026-10-26 03:13 · M6-01 · passes: Wrote docs/plans/2026-10-24-M6-mapping.md: a 137-row control table generated from the controls CSV (every row except the platter pair), the script structure (decks, mixer, FX, Shift by note vs by state, 14-bit rule, guarded inputs), the fake-Mixxx harness, the dev-Mixxx replay check, out of scope. D30-D34 defaults added. Suite 1058 green.; tests 1058 → 1058; files docs/plans/2026-10-24-M6-mapping.md, docs/decisions.md → entries.jsonl:3
