# Context pack for `M6-07`

Chosen by the harness from entries.jsonl in a fixed order; each item names its line. The full record is entries.jsonl / progress-archive.md.

## Michael's answers

- ### 2026-10-26 02:51 (local) (a): reword M5-06 step 4 as you proposed: deck 1 top/centre/bottom and deck 2 top/centre within ±0.5 %; deck 2 bottom pinned as a sag (0.8–7.3 % under 0.5×), reaching 0.5× ±0.5 % in a 250 ms window in sweeps 2 and 3. → INBOX.md

## Discoveries for this feature

- Discovery (M6-06, affects M6-07): With RaneOne.DEBUG on, init connects about 214 (group, key) pairs and logs 'RaneOne: <g>,<k> = <v>'. playposition is left out because it moves all the time during play, so M6-07 sees no log line for the strip. If Mixxx refuses one connection, the others still connect. → entries.jsonl:8
- Discovery (M6-06, affects M7, M6-07): RaneOne.heard runs before every input (it settles D32's held depth zero). Platter messages are skipped there so the 1 ms motor traffic can't apply the paddle-on zero; only the 50 ms timer can. Whether a platter message can come between the zero and the burst is UNVERIFIED (round 2, optional step 13). → entries.jsonl:8
- Discovery (M6-05, affects M6-07, M6-08, M6-09): Pad mode state is RaneOne.deckN.padMode.mode (the PadMode component, not in sameNote); the pads are RaneOne.deckN.pads.pad1..8. Mixxx 2.5's roll forces slip_enabled 1 and then 0, so Pad saves the deck's Slip and writes it back after the roll. → entries.jsonl:7
- Discovery (M6-04, affects M6-07): Review M5: PitchFader warns once per deck when rateRange < 0.5; whether applying Preferences resets rateRange is still for M6-07 to check (D27). → entries.jsonl:6
- Discovery (M6-03, affects M6-07, M7): Mixxx 2.5.6 forces reverse and slip_enabled to 0 when reverseroll is released (RateControl::slotReverseRollActivate, per the reviewer reading the 2.5.6 source). RaneOne.ReverseRoll writes back the earlier values. It assumes the slot runs inside setValue (direct connection); M6-07's dev-Mixxx replay can confirm. → entries.jsonl:5
- Discovery (M5-06, affects run): Merging main's tempDir() cleanup missed branch-only call sites (census.test.mjs:312 lost its mkdtempSync import; census-map.test.mjs never converted). Check new test files after merges from main. → entries.jsonl:1

## Lately in the run

- 2026-10-26 04:51 · M6-06 · passes: FX section mapped per D32 (paddles set their unit's enable, FX1–6 counted no-ops, Tap on the paddled deck, depth's held paddle-on zero), platter CC 6/pitch bend to counting M7 placeholders, RaneOne.DEBUG log and install-mapping --debug. M6-02's todo check is on; 9 takes replay with 0 unhandled, 0 thrown.; tests 1213 → 1249; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/mapping-fx.test.mjs, tests/helpers/fake-mixxx.mjs, tools/install-mapping, … → entries.jsonl:8
- 2026-10-26 04:22 · M6-05 · passes: Pads and pad modes are mapped per D30: RaneOne.PadMode (mode notes 0/13/7/11/12 on ch 5/6, Hot Cue at init) and eight RaneOne.Pad per deck (notes 20–27, Shift 28–35), momentary targets read at the press. There are 84 new XML entries. Takes 03–06/27/28 replay with nothing unhandled. Review fix: a Roll pad writes back the deck's Slip.; tests 1188 → 1213; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/mapping-pads.test.mjs, tests/mapping-deck.test.mjs, docs/decisions.md, … → entries.jsonl:7
- 2026-10-26 04:09 · M6-04 · passes: Pitch fader (14-bit, D27 live-range rate, no takeover), mixer Pots with soft takeover, cue-state buttons, crossfader, front-panel knobs, library encoders, FX depth/beat knobs, strip (D34) and Stop Time/torque stores are mapped and guarded; 40 XML entries. Review fixes: orphan LSB dropped, per-container guarded build, D35 faders start at 0.; tests 1152 → 1188; files mapping/Rane-One-scripts.js, mapping/Rane-One.midi.xml, tests/mapping-mixer.test.mjs, tests/mapping-deck.test.mjs, tests/mapping-xml.test.mjs, … → entries.jsonl:6
