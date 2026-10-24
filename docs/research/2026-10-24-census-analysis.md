# The 2026-10-23 capture session, analysed (M5)

- **Captures:** `captures/2026-10-23-census/` (34 takes, Michael's per-take notes in its `README.md`). Setup for the
  whole session: Stop Time at 12 o'clock on both decks, motor torque LOW. Every take name below is a file in that
  directory.
- **Plan:** `docs/plans/2026-10-24-M5-truth.md` (questions → takes → commands). Every number names the take and the
  command that printed it, so it can be re-run. `t` is seconds into the take (`t_us / 1e6`).
- **Status:** facts about one unit on one evening. Where a take can't settle something it says UNVERIFIED and why;
  where it contradicts `2026-10-19-prior-art.md` or the MK2 djay map, the capture wins.
- **Written by:** M5-03 (Census, Power-on dump, Strip search). The other sections are filled by the feature named
  in each.

## Census

**Files** (all committed, all reproduced byte for byte by `tests/census-map.test.mjs`, the date in their first
comment line aside):
- `reference/rane-one-mk1-midi-map.csv`: `tools/census 02-census-mixer.jsonl 03-census-d1-controls.jsonl
  04-census-d1-pads.jsonl 05-census-d2-controls.jsonl 06-census-d2-pads.jsonl 27-census-d1-pads-shift.jsonl
  28-census-d2-pads-shift.jsonl --shift 16:50 --out reference/rane-one-mk1-midi-map.csv --force` (full paths in
  its first line). It printed: 19,265 messages from 7 files, **134 rows**, SysEx 0, system 0. Shift column: 41
  rows `true`, 78 `false`, 15 `both`.
- `reference/rane-one-mk1-vs-mk2.csv`: `tools/census --diff reference/rane-one-mk2-djay-midi-map.csv --out
  reference/rane-one-mk1-vs-mk2.csv --force` (M5-03 taught `--diff` to write `--out` with this comment line).
  It printed: both 125, only-mk1 12, only-mk2 75.
- `reference/rane-one-mk1-controls.csv`: hand-written, one name per map row (134) plus 7 controls seen only in
  their own takes (Play ×2, the platter's CC 6 and pitch bend ×2 each, the torque switch). Columns
  `status,channel,number,name,evidence,confidence`; its comment lines define the evidence and confidence rules.
  The test checks every evidence item: the take has that control's message inside the time range, or the MK2 map
  has the keyPath. Confidence: 57 `capture`, 72 `mk2`, 12 `unknown` (`grep -c ',capture$'` etc.).

**Distinct controls per channel** (map rows; a 14-bit pair is one row):

| Channel | Notes | CCs | 14-bit pairs | What |
|---|---|---|---|---|
| 1 | 15 | 10 | 1 (CC 9/41) | deck 1 transport, pitch, Range, Stop Time, strip; mixer channel 1 (CC 22–28, note 27) |
| 2 | 15 | 11 | 1 (CC 9/41) | the same for deck 2, plus CC 1 (deck 2's library encoder turned with Shift; deck 1 was not turned with Shift) |
| 5 | 33 | 0 | 0 | deck 1 pads, pad modes, Slip, pad parameter and loop buttons |
| 6 | 33 | 0 | 0 | the same for deck 2 |
| 9 | 4 | 0 | 0 | FX paddle deck 1 (note 16), FX 1–3 state (notes 0–2) |
| 10 | 4 | 0 | 0 | FX paddle deck 2 (note 16), FX 4–6 state (notes 3–5) |
| 15 | 0 | 2 | 0 | CC 35, 36 (front panel knobs, UNVERIFIED which) |
| 16 | 2 | 3 | 0 | Shift (note 50), FX Tap (note 4), FX beat (CC 3), FX depth (CC 4), crossfader (CC 8) |

Deck 1 is channel 1 (pads 5), deck 2 is channel 2 (pads 6), in every take that touches a deck.

**Shift is note 50 on channel 16** (`capture`): in 03 it is pressed 28 times between 9.60 and 131.44 s, and each
press brackets the second press of a deck button the prompt asked for ("press, hold 1 s, release, then again with
Shift held"); in 05, 17 times (4.00–96.64 s). With Shift held, most deck buttons send **a different note**: Cue 1 →
5, Sync 2 → 3, Load 6 → 8, Back 7 → 18, Reverse 16 → 17, Range 43 → 13, Slip 9 → 10 (ch 5/6), pads 20–27 → 28–35,
pad parameter 40/41 → 42/43, loop 52/53/63 → 54/55/65 (all from 03 and 05, in prompt order: each unshifted press is
followed by the shifted one, before the next button). The pitch bend buttons (11, 12), the pad-mode buttons (0, 7, 11, 12, 13 on
deck 1; 0, 7, 12, 13 on deck 2, whose mode 11 was never pressed with Shift), Shift itself and deck 1's CC 72 send the
same number either way (`both`; deck 2's CC 72 was not turned with Shift: round 2). Shift is a layer the One applies itself;
the host needs no Shift state to tell the layers apart (it still sees note 50).

**Pads and pad modes** (04, 06, 27, 28; `tools/census` rows and the controls CSV):
- Pads are notes 20–27 (pads 1–8) and, with Shift, 28–35, in **every** mode: the pad notes don't change with the
  mode, so the mode is host state. 04 presses each mode button and then pads 20→27 in order; 27 and 28 press each
  mode and then 28→35 with Shift held (`capture`).
- Five pad-mode buttons: notes **0, 13, 7, 11, 12** on ch 5/6, the order Michael pressed them in 06 (04 skips 11;
  27 has it at 16.8 s). Each mode pressed with Shift sends the same note (04 at 43.5–64.5 s; deck 2's mode 11 was not
  pressed with Shift in 06 or 28). The capture-session prompt names
  no modes, so the names are the MK2 map's: 0 Hot Cue, 13 Saved Loop, 7 Roll, 11 Sampler, 12 Stems (`mk2`). The
  MK1's printed mode names are UNVERIFIED (round 2: a photo of the pad section would settle them).

**Notes that send no release** (`sends_on_release` false: note ch1 18, ch2 3, ch2 5, ch2 13, ch6 54, ch6 65):
none really. Each is a Shift-layer press whose release went out on the **unshifted** number because Michael let go
of Shift first: e.g. 03 has `on ch1 18` at 117.78 s and its release as `off ch1 7` at 118.58 s
(`grep -E '"bytes":"(9|8)0(12|07)' 03-census-d1-controls.jsonl`). Every such press in 02–06 and 27–28 has a
matching "release without press" on its unshifted partner at the release time (ch5 28–35 → 20–27 in 03, ch2 5 → 1,
3 → 2, 13 → 43, 17 → 16, ch6 65 → 63, 54 → 52 in 05). The other rows (`true`) release on their own number. Two
consequences for M6: a handler must treat the release of either layer as the release of the button, and a
Shift-layer press may never see its own release.

**The mixer cue buttons (note 27, ch 1/2) report state, not presses:** 02 at 32.63–36.17 s has `on ch2 27` twice
with no release between, then `on ch1 27` arriving together with `off ch2 27` (34.92 s, 35.07 s). Read: the two
headphone-cue buttons behave as a pair the One latches, and each change reports both. UNVERIFIED (one short
sequence); M6 should map note 27 values as states (127 on, 0 off), not as momentary presses.

**The 14-bit pitch fader, CC 9/41 on channels 1 and 2** (`capture`): `tools/census` paired them (03: CC 9 ×1362,
CC 41 ×1362, all adjacent; 05: ×1395). **CC 9 is the MSB and comes first:** CC 9 → CC 41 neighbours outnumber
41 → 9 by exactly one in each take (23: 4,476 vs 4,475; 24: 4,150 vs 4,149; 03: 1,362 vs 1,361; 05: 1,395 vs
1,394), and the two halves share one `t_us` in 4,467 of 4,476 pairs in 23. Combined values run 0–16,383 in 03, 05,
23 and 24. The power-on dump sends CC 9 = 64, CC 41 = 0 on both decks (8192, the centre). Which end is 0 and how
the motor follows the fader is M5-06's (§ Pitch fader and Range).

**The strip search is a second 14-bit pair, CC 43 (MSB) / CC 75 (LSB)** (`capture`, take 26; see § Strip search).
`tools/census` lists them as two rows because its pair rule only looks at CC 0–31 + 32 (the MIDI convention, M2
plan); the controls CSV names them as the MSB and LSB.

**FX section (take 02) against Michael's note** ("paddles … locks in the up position; FX1–FX6 buttons; a depth knob
above them; a free-spinning beat knob; a tap button"):

| Michael's control | Row(s) | Evidence in 02 | Confidence |
|---|---|---|---|
| FX paddle, deck 1 / deck 2 | note 16 ch 9 / ch 10, 127 on, 0 off | 3 on/off each, 38.47–51.29 s | `mk2` (which paddle is which deck: MK2 FxEnabled1/2) |
| FX1–FX6 buttons | notes 0–2 ch 9, 3–5 ch 10 | **value 0 only**, 12 each, always all six together with each paddle change (and, on paddle-on, CC 16/4 = 0) | `mk2` |
| depth knob | CC 4 ch 16, 0–127 | sweeps at 115.17, 157.33, 167.55, 174.60–181.88 s; also a single 0 with each paddle-on | `mk2` |
| beat knob (endless) | CC 3 ch 16, relative 63/65 | 132 messages, 119.35–166.87 s; the only relative control in 02 | `capture` |
| Tap | note 4 ch 16, 127/0 | 5 presses, 170.69–180.67 s; Michael's note says he pressed Tap, not when | `mk2` (MK2 fxBpmTap) |

The FX1–FX6 buttons **sent no message of their own** when Michael pressed them: 02 has no note-on above 0 on
ch 9/10 except the paddles, and nothing at all between 0 and 32 s or 52 and 115 s other than mixer CCs. Their only
trace is the all-zero state report that rides along with each paddle change. Either the One sends FX button presses
only when a host has enabled them (e.g. after Serato's handshake, which D8 keeps out of scope), or the presses
fell outside the take. UNVERIFIED → round 2 (FX buttons alone and with a paddle down, and the whole FX section
with Shift, which 02 lacks).

**Mixer knobs** (02, `mk2` or `unknown`): Michael swept each channel's knobs in the order CC 26, 25, 24, 23, 22.
CC 26 is the filter (MK2), CC 28 the channel fader (0 at power-on), CC 16/8 the crossfader (64 at power-on). CC 22 is
the only channel knob not at 64 at power-on (36 on ch 1, 48 on ch 2), so it is read as the trim (gain), and
23/24/25 as EQ high/mid/low from the bottom-up sweep order: names only, UNVERIFIED (round 2). CC 35/36 on ch 15
(02 at 185.11–196.86 s) are the "cue/headphone" knobs the prompt ended on, which one is which is UNVERIFIED. No
message was seen for a master knob (it may be analogue).

**Not in the census takes, named from their own takes** (rows of the controls CSV only): Play (note 0 ch 1/2;
15 at 1.77 s, 21 at 2.10 s; Michael omitted it from 03/05), the platter (CC 6 + pitch bend ch 1/2; 07, 12), and
**CC 96 on ch 15, the rear torque switch**: in 25 it goes 127 at 34.57 s and 0 at 37.61 s, between the two Play
presses (24.86 s, 39.78 s), where the prompt says "flip the rear torque switch to the other position and back"; the
power-on dump sends it as 0 while the switch was LOW. So 0 = LOW, 127 = HIGH (`capture`; M5-05 cites it for B9).

**Power-on dump (take 01), in short** (details in § Power-on dump): 193 messages in two bursts (1.993–2.020 s and
3.003 s) on channels 1, 2, 5, 6, 9, 10, 15 and 16: every button as released, every knob and fader at its position,
plus 20 state CCs and note 65 on ch 16 with no census row. It contains CLAUDE.md's note-off burst (0-based channels 0, 4, 8, 9, 15 = 1,
5, 9, 10, 16) and more (deck 2's channels 2 and 6, and CCs): a state dump.

**MK2 diff in short** (`reference/rane-one-mk1-vs-mk2.csv`): 125 `both` lines. The 12 `only-mk1` rows are the Shift
layers the MK2 map files elsewhere (ch 1/2 notes 8, 17; ch 5/6 notes 10, 42, 43) and the strip's CC 75. The 75
`only-mk2` lines are the MK2's small pads (ch 5/6 notes 100–108), stems/unmixer notes 49, 69–73, 82–84, its
front-panel and FX-unit CCs on ch 15/16, and note 36 on ch 5/6: controls the MK1 lacks or the census didn't touch.
`same_kind` is false where the numbers coincide across kinds: CC 43 (strip) vs MK2 note 43, CC 72 (Stop Time) vs
MK2 note 72, CC 1 on ch 2 vs MK2 note 1, and CC/note 4 on ch 16.

## Power-on dump

Take 01 (`tools/census 01-power-on.jsonl`: 193 messages, 110 rows, SysEx 0, system 0; `grep -c . 01-power-on.jsonl`
= 193). It came in **two bursts**: 133 messages at 1.993–2.020 s after the port appeared and 60 at 3.003 s.

- **Every button reports released:** note-offs (`8n`, velocity 0) on channels 1, 2, 5, 6 and 16 for each button
  the census found (deck buttons, Play note 0, pads 20–27, mode buttons, Shift note 50, Tap note 4) plus note 65 on
  ch 16 (not in the census); the FX notes 0–5 and 16 on ch 9/10 come as **note-on with velocity 0** (`9n xx 00`),
  notes 0–5 six times each and note 16 three times, the way they come in 02.
- **Every knob and fader reports its position:** EQ/filter 64, trim 36 (ch 1) / 48 (ch 2), channel faders 0,
  crossfader 64, pitch fader CC 9 = 64 / CC 41 = 0 (centre), Stop Time CC 72 = 60 on both decks (Michael set it to
  12 o'clock), FX depth 0, CC 35/36 on ch 15 = 62/64, torque CC 96 ch 15 = 0 (LOW). Most CCs are sent once in
  each burst.
- **Plus state values with no control in the census:** ch 15 CC 45, 47, 74, 75, 76, 77, 90, 91, 92, 93; ch 16 CC
  29, 30, 45, 72, 73, 74, 87, 90, 91, 96. The MK2 map files most of these numbers under "Front Panel Controls" or
  "Unknowns". What they are is UNVERIFIED (the deck contour knob and reverse switches, untouched all session, are
  candidates: round 2).
- **Against CLAUDE.md's note** (2026-10-19: "a burst of Note-offs (channels 0, 4, 8, 9, 15)" on the first port
  open): those 0-based channels are 1, 5, 9, 10 and 16 here, and all of them are in this dump. This dump is larger:
  it also has deck 2's channels 2 and 6, and CCs on 1, 2, 15 and 16. It is a **state dump**, not stray note-offs:
  M6 can read its CCs as the controls' initial positions (Mixxx's soft takeover still needs them). Whether it
  arrives on every port open or only after power-on stays UNVERIFIED (CLAUDE.md saw nothing on a second listen).

## Platter format

M5-04 fills this section.

## Motor

M5-05 fills this section.

## Shift+Slip and Stop Time

M5-05 fills this section. From the census (M5-03): Slip is note 9 and Shift+Slip note 10 on ch 5/6 (25 at 3.51 and
11.33 s for deck 1, 16.69 and 20.70 s for deck 2); the Stop Time knob is CC 72 on the deck's channel (19 at
3.49–4.57 s sweeps 58 → 0; 33 at 3.54–5.07 s, 60 → 0).

## Pitch fader and Range

M5-06 fills this section. From the census (M5-03): Range is note 43 on the deck's channel, pressed twice in 23
(46.36 s, 65.64 s) and twice in 24 (26.69 s, 42.34 s), each between two fader sweeps; Shift+Range sends note 13
(MK2: key lock).

## Strip search

Take 26 (`tools/census 26-strip.jsonl`: 11,580 messages, 6 rows): the strip sends **CC 43 (MSB) then CC 75 (LSB)** on
the deck's channel (ch 1: 2,594 of each, 7.05–24.20 s; ch 2: 3,195 of each, 30.36–47.87 s), always adjacent (ch 1:
43 → 75 2,594 times, 75 → 43 2,593), combined 0–16,383. The left end reads 0 (7.05 s: 43 = 0, 75 = 0), the right end
16,383 (13.88 s: 127/127), the middle about 8,200–8,800 (11.01–11.82 s; the value wanders while the finger rests).
**Release: UNVERIFIED.** No note or other message marks a lift. The values show three patterns: a lone 0 (7.05,
30.36 s); a 0 that starts the slide (17.29 s, then 1 at 17.86 s); a run that ends in a jump to 0 (24.193 s 627 →
24.197 s 0; 39.614 s 45 → 39.616 s 0; 47.781 s 5,125 → 47.871 s 0); and at the right end the same 16,383 sent twice about 0.77 s apart (13.875/14.650 s, 36.636/37.395 s),
which fits "touch 1 s" from the prompt. So lifting the finger may send 0 (a touch at the far left would look the
same), or the 0s are the finger's own positions. (Gaps and values: a one-off `node` read of 26's CC 43/75, combining
each LSB with the last MSB.) The one `cc ch1 6` + pitch bend pair at 17.26 s is a stray platter pair (§ Other
deck's stray pairs). For M6: map the pair as 14-bit (`value = msb << 7 | lsb`, update on the LSB) to a seek
position, and don't treat 0 as a lift until round 2 shows it (touch the middle, hold 2 s, lift, with the times
noted).

## Other deck's stray pairs

M5-05 fills this section.

## Platter runs

M5-08 fills this section.

## Not data

Takes 16 and 22 (the MK1 has no 33/45 switch; Michael's notes). M5-05 adds anything else.

## What M5 could not answer

M5-09 collects these. From M5-03: the MK1's printed pad-mode names; the FX1–FX6 buttons (no press message); the
FX section with Shift; which ch 15 knob is CC 35 and which 36; the trim/EQ order of CC 22–25; the deck 1 library
encoder with Shift; the power-on state CCs with no census row; whether the strip sends 0 on a lift; whether the
headphone cue buttons (note 27) latch as a pair.
