# Test fixtures

| File | Source | What it holds |
|---|---|---|
| `three-notes.mid` | synthetic | The M1-05 replay fixture: three note-ons on channel 1, 100 ms apart, each with a real note-off 50 ms later (`tests/fixtures-three-notes.test.mjs`). |
| `census-small.jsonl` | **synthetic**, hand-made for `tests/census.test.mjs` (M2-05); not a capture of any device | 140 M2 JSONL lines, 1 ms apart, on two channels. Channel 1: note 10 on (127) then off (the only note with a release), note 11 on (100) never released, pitch bend 0, 8192, 16383. Channel 2: CC 7 swept 0..127, and the 14-bit pair CC 9/41 sent as adjacent MSB, LSB pairs giving 0, 8192, 16383. |

JSONL lines have exactly the seven keys of the M2 format (`docs/plans/2026-10-19-M2-capture-replay.md`), so a
fixture can't carry a `note` key; this file is where a fixture says it is synthetic.
