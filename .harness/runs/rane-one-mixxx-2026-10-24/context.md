# Context pack for `M6-06`

Chosen by the harness from entries.jsonl in a fixed order; each item names its line. The full record is entries.jsonl / progress-archive.md.

## Michael's answers

- ### 2026-10-26 02:51 (local) (a): reword M5-06 step 4 as you proposed: deck 1 top/centre/bottom and deck 2 top/centre within ±0.5 %; deck 2 bottom pinned as a sag (0.8–7.3 % under 0.5×), reaching 0.5× ±0.5 % in a 250 ms window in sweeps 2 and 3. → INBOX.md

## Discoveries for this feature

- Discovery (M6-05, affects M6-06): After M6-05, takes 03, 04, 05, 06, 27 and 28 replay with zero unhandled messages. Still unhandled: 02's FX rows (ch 9 notes 0–2/16, ch 10 notes 3–5/16, ch 16 note 4) plus the platter CC 6 and pitch bend in 25/26: all M6-06's. mapping-deck's 03/05 replay test now asserts that nothing is unhandled. → entries.jsonl:7
- Discovery (M6-04, affects M6-05, M6-06): M6-04 also did the strip (D34), the Stop Time/torque stores and the FX depth (Pots on both units' mix) and beat knobs; M6-06 is left with the paddles, FX1-6 state, Tap, D32's depth-0-at-paddle-on rule, no-ops, platter placeholders and DEBUG. Only pads (ch 5/6) and ch 9/10 + note 4 ch 16 are still without <control> entries. → entries.jsonl:6
- Discovery (M6-04, affects M6-05, M6-06): init now writes rateRange 0.5 and volume 0 (D35) on both channels: tests that compare h.sets exactly must clear h.sets after loadMapping (mapping-deck's fresh() does). → entries.jsonl:6
- Discovery (M6-04, affects M6-06): Components' Pot maps 7-bit 64 to exactly 0.5 (inValueScale's centre rule), not 64/127. → entries.jsonl:6
- Discovery (M6-03, affects M6-05, M6-06): guardInputs replaces each input with a wrapper, so ComponentContainer.shift() no longer zeroes a held Components push Button. sameNote may hold only components that track their own held key (RaneOne.PushButton/BendButton). This matters for the M6-05 pad-mode buttons. → entries.jsonl:5
- Discovery (M6-03, affects M6-04, M6-05, M6-06): Building blocks for later M6 features: RaneOne.Layered (two notes, release on either), RaneOne.PushButton (tracks its held key), RaneOne.Button (a note-off is a release), RaneOne.noop/count (keys like '90 ch 1 43'), RaneOne.releaseAll (called in shutdown), RaneOne.shifted. → entries.jsonl:5
- Discovery (M6-01, affects M6-02, M6-03, M6-05, M6-06): The One releases buttons with 0x8n note-offs (414 in the census takes) and reports states as 0x9n value 0 (78): the XML needs 0x90 and 0x80 entries per note. → entries.jsonl:3
- Discovery (M6-01, affects M6-06): FX1-6 rows only ever send value 0, all six with each paddle change, and CC 4 = 0 rides along with each paddle-on: mapping FX1-6 to effect enables would turn every effect off at each paddle move (D32 makes them no-ops; depth drops that zero). → entries.jsonl:3
- Discovery (M5-06, affects run): Merging main's tempDir() cleanup missed branch-only call sites (census.test.mjs:312 lost its mkdtempSync import; census-map.test.mjs never converted). Check new test files after merges from main. → entries.jsonl:1

## Lately in the run

- 2026-10-26 04:22 · M6-05 · passes: Pads and pad modes are mapped per D30: RaneOne.PadMode (mode notes 0/13/7/11/12 on ch 5/6, Hot Cue at init) and eight RaneOne.Pad per deck (notes 20–27, Shift 28–35), momentary targets read at the press. There are 84 new XML entries. Takes 03–06/27/28 replay with nothing unhandled. Review fix: a Roll pad writes back the deck's Slip.; tests 1188 → 1213; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/mapping-pads.test.mjs, tests/mapping-deck.test.mjs, docs/decisions.md, … → entries.jsonl:7
- 2026-10-26 04:09 · M6-04 · passes: Pitch fader (14-bit, D27 live-range rate, no takeover), mixer Pots with soft takeover, cue-state buttons, crossfader, front-panel knobs, library encoders, FX depth/beat knobs, strip (D34) and Stop Time/torque stores are mapped and guarded; 40 XML entries. Review fixes: orphan LSB dropped, per-container guarded build, D35 faders start at 0.; tests 1152 → 1188; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/mapping-mixer.test.mjs, tests/mapping-deck.test.mjs, tests/mapping-xml.test.mjs, … → entries.jsonl:6
- 2026-10-26 03:50 · M6-03 · passes: Deck buttons on ch 1/2 and 5/6 (Play, Cue, Sync, Load, Back, pitch bends, Range/keylock, Reverse/censor, Slip/motor-off, pad parameter, loop and auto-loop buttons) and Shift are mapped as Components in RaneOne.Deck, with 108 XML entries (0x9n and 0x8n). Every input is guarded, nothing is sent, and the suite is green.; tests 1074 → 1152; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/mapping-deck.test.mjs, tests/mapping-xml.test.mjs → entries.jsonl:5
