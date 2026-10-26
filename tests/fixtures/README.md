# Test fixtures

| File | Source | What it holds |
|---|---|---|
| `three-notes.mid` | synthetic | The M1-05 replay fixture: three note-ons on channel 1, 100 ms apart, each with a real note-off 50 ms later (`tests/fixtures-three-notes.test.mjs`). |
| `census-small.jsonl` | **synthetic**, hand-made for `tests/census.test.mjs` (M2-05); not a capture of any device | 140 M2 JSONL lines, 1 ms apart, on two channels. Channel 1: note 10 on (127) then off (the only note with a release), note 11 on (100) never released, pitch bend 0, 8192, 16383. Channel 2: CC 7 swept 0..127, and the 14-bit pair CC 9/41 sent as adjacent MSB, LSB pairs giving 0, 8192, 16383. |
| `motion/*.json` | **synthetic** motion scripts for `tools/synth-platter` (M4-04) | `constant33`, `constant45` (10 s at 1.0, ±1 tick jitter), `step` (2 s at 1.0, 2 s at 0.5), `scratch` (1 s motor, 2 s of a 200-tick, 0.5 s sine, 1 s motor), `backspin` (1 s motor, then −3 decaying with 0.4 s), `slow` (5 s at 0.02: every timestamp a marker), `drop-and-burst` (10 % of 4 s dropped, then a 40 ms host stall). Their JSONL is generated into a temp dir by `tests/helpers/synth.mjs`, never committed. |
| `mapping-harness/` | **synthetic**, hand-made for `tests/mapping-harness.test.mjs` (M6-02); not a capture of any device | `Probe.midi.xml` and `probe-scripts.js`, a five-entry mapping (a Components Button and Pot, a plain handler, a handler that tries to send) that tests the fake Mixxx itself; `three-messages.jsonl`: ch 1 note 1 on (127), its note-off 50 ms later, CC 22 = 100 50 ms after that. |
| `mixxx-2.5.6-connected-keys.txt` | **derived** from the mapping, not a capture (M6-09) | every (group, key) `RaneOne.init` connects with `RaneOne.DEBUG` on and 8 samplers, at the mapping M6-07 ran in the dev Mixxx 2.5.6 under `--controller-abort-on-warning`, so each exists in 2.5.6; `tests/m6-review.test.mjs` (I3) checks the mapping uses no other key. |

JSONL lines have exactly the seven keys of the M2 format (`docs/plans/2026-10-19-M2-capture-replay.md`), so a
fixture can't carry a `note` key; this file is where a fixture says it is synthetic.
