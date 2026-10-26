# The 2026-10-23 capture session, analysed (M5)

- **Captures:** `captures/2026-10-23-census/` (34 takes, Michael's per-take notes in its `README.md`). Setup for the
  whole session: Stop Time at 12 o'clock on both decks, motor torque LOW. Every take name below is a file in that
  directory.
- **Plan:** `docs/plans/2026-10-24-M5-truth.md` (questions → takes → commands). Every number names the take and the
  command that printed it, so it can be re-run. `t` is seconds into the take (`t_us / 1e6`).
- **Status:** facts about one unit on one evening. Where a take can't settle something it says UNVERIFIED and why;
  where it contradicts `2026-10-19-prior-art.md` or the MK2 djay map, the capture wins.
- **Written by:** M5-03 (Census, Power-on dump, Strip search), M5-04 (Platter format), M5-05 (Motor, Shift+Slip and Stop
  Time, Other deck's stray pairs, Not data), M5-06 (Pitch fader and Range). The other sections are filled by the feature named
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

Written by M5-04. Commands are `tools/analyze-platter <take> [--deck 2] …` (with `--markers` and `--period`,
added by M5-04) and `tools/take-events <take>` (new in M5-04); the take is `captures/2026-10-23-census/<take>`.
Every hand take was recorded with the motor off. Deck 1's reverse pad (ON until take 18) doesn't matter here,
except that take 15 runs backward.

**Both decks, one format.** Deck 1 is CC 6 + pitch bend on MIDI channel 1, deck 2 the same on channel 2, nothing
else changes. Each CC 6 is followed directly by its pitch bend: 07 (`analyze-platter 07-hand-d1-slow.jsonl`)
7,427 of 7,427 (7,426 in the same host ms); 12 (`--deck 2`) 6,631 of 6,631 (6,630); 09 12,783 of 12,783 (12,780); 13
(`--deck 2`) 13,160 of 13,160 (13,160); 21 (`--deck 2`) 62,849 of 62,850 (62,846). CC 6 is the 7-bit running tick counter on both
decks: it wraps 127 → 0 forward and 0 → 127 backward (07: deltas −1 ×3,719, +1 ×3,707; 12: −2 ×364, −1 ×2,870,
+1 ×3,198, +2 ×198), at most ±5 per message in the ten turns (09, 13). The pitch bend is the 14-bit timestamp on
both decks, about 2,822,400 counts/s (the timer rate per deck is M5-05's). The decoder agrees:
`tests/platter-decoder.test.mjs` decodes 09 (deck 1), 13 and 12 (deck 2) with 0 timer unwrap errors.

**Start backlog (new).** Several takes begin with a burst that the host received in the first millisecond, before
anything the take asked for. The One (or the driver) held these messages while no one had the port open, and the
capture tool opened the port when Michael pressed Enter. `analyze-platter` now names it on a `start backlog:` line:
07: 138 messages, net −4 ticks; 09: 182, +14; 29: 74, +10; 11: 24, +9; 15: 128, −91; 21: 256, +162; 24: 256, 0. The
hand takes' backlogs are mostly saturation markers, the platter being nudged onto the mark before Enter: 09's 90
timestamp deltas are −1 ×88 and −2 ×2; 29's 36 are −1 ×35 and −2 ×1; 07's 68 are −1 ×54, −2 ×1 and 13 timed (a
one-off `node` read; `--markers` gives the −1s: 54, 35, and 11 in 11). 09's first message after the backlog is at 3.731 s. Takes 12 and 13 have none. The
motor takes' backlogs come in two sizes: 128–130 messages (15; 19 and 22: 130) and 256–259 (21, 24; 17, 18, 32 and
33: 258; 31: 259), about 64 or 128 CC 6 + pitch bend pairs plus a note or two (`analyze-platter --deck N` on each).
That might be a buffer limit; if so, a backlog holds only part of what was sent (UNVERIFIED). For M5-05 and M5-08:
the motor takes' first 20–320 ms (`scratching` in 21 before Play, M5-02) are this backlog played back at once.
`--phases 0.001-<to>` leaves it out.

**Ticks per revolution: 3600.** Mark-to-mark ten turns, then a second, independent measure with no mark.
- Take 09, deck 1 (`analyze-platter 09-hand-d1-ten.jsonl`): **net ticks +36,008** over the whole take, which is
  the tool's number. Of these, +14 are in the start backlog, which was before Enter, so they were the alignment
  (`--phases 0.001-31`: **+35,994**). Take 13, deck 2 (`analyze-platter 13-hand-d2-ten.jsonl --deck 2`): **net
  ticks +35,987**, no backlog. Per turn: 3599.4 (09 after the backlog; 3600.8 with it) and 3598.7 (13).
- Mark error. Michael's note on 09: "I steadied the platter at the end, until it exactly aligned with the chassis
  mark." The capture prompt had him align the mark before Enter, too. At 3600 ticks/rev, 09 ends 6 ticks short of
  ten turns (0.6°, 0.9 mm at the edge of a 7-inch record, where one tick is 0.155 mm). 13 ends 13 short (1.3°,
  2.0 mm). Counting the backlog in, 09 is 8 over (1.2 mm). Both ends sit within about 2 mm of the mark.
- **3584 is excluded.** Ten turns at 3584 are 35,840 ticks. The takes would then be 154 (09) and 147 (13) ticks
  past the mark: 15° and about 23 mm, which is not "exactly aligned".
- **3598 is not excluded by the marks alone.** Ten turns at 3598 put 09 14 ticks (2.2 mm) and 13 7 ticks past the
  mark: about as close as 3600 puts them.
- **3598 is excluded by the revolution period.** In the steady motor takes, the per-tick device interval carries a
  small pattern that repeats once per revolution. Folding it at a trial period and comparing the take's two halves
  gives the true period: if the trial is off by d ticks/rev, the pattern drifts d ticks per revolution
  (`tools/lib/platter-format.mjs`, `revolutionPeriod`; the tests check that it finds a synthetic 3598 and 3600 from
  either trial). `analyze-platter 21-motor-d2-33.jsonl --deck 2 --phases 4-63 --period 3600`: **3600.0
  ticks/rev** (pattern shift 0.1 ticks over 16.4 revolutions, correlation 0.88). With `--period 3598`: 3600.0 (shift
  33.4). Take 15 (deck 1, running backward) gives the same with `--phases 4-63`: **3600.0** from 3600 (shift 0.3,
  correlation 0.99) and from 3598 (shift −32.1). At 3598 the shift would be about ±33 ticks, and it is 0.1–0.3. The
  pitch takes are weaker because the fader sweeps blur the pattern: 24 (`--deck 2 --phases 3-56`) 3599.2
  (correlation 0.47), 23 (`--phases 3-82`) 3600.9 (0.10). Not used.
- **Precision.** Measurement noise moves the result the same way from any trial: the M5-04 review showed this, and
  `tests/platter-format.test.mjs` checks it on synthetic jitter. So agreement between trials says nothing about
  precision. Independent sub-windows do. Take 15 (`--period 3600`): `--phases 4-24` 3599.8, `24-44` 3600.0,
  `44-63` 3600.0, `4-33` 3600.0, `33-63` 3600.0. Deck 1 is good to about ±0.2. Take 21 (`--deck 2 --period 3600`)
  is noisier (correlation 0.67–0.78 in sub-windows): `4-24` 3598.6, `24-44` 3599.8, `44-63` 3599.2, `4-33` 3599.3,
  `33-63` 3600.1. Its two halves differ by 0.8, so the whole take's 3600.0 is good to about ±0.5. Synthetic jitter
  at that correlation (0.89) gives errors up to ±1.9 for one noise sequence, unbiased over eight.
- So `TICKS_PER_REV` 3600 is VERIFIED: firmly on deck 1 (the period, 3599.8–3600.0 in every window), and on deck 2
  by its ten turns (3598.7) together with its period (3600.0 ± 0.5, so 3598 is 2 ticks away, four times that). The
  same encoder part on both decks is likely but not shown. The quick capture's 3598.2 at an assumed 33⅓ means the motor ran about 0.05 % slow; it never meant
  a 3598-tick encoder. The motor's real rpm on each deck is M5-05's.

**Saturation (spec §5 M5 check 2): saturation confirmed, with one exception.** The question: does an unsigned
timestamp delta of 16383 (−1) mean "16,383 counts (5.8 ms) or more since the last message"? Host gaps can't settle
it (the start backlog delivers markers 0 ms apart, and host time jitters by about 1 ms), so the check uses device
time. A −1 can be tested only when both its neighbours are timed (a valid delta, ticks ≠ 0, host gap ≤ 20 ms, not in
the backlog). For such a −1, `--markers` prints the neighbours' per-tick interval × the −1's ticks as a fraction of
16,383, and flags it if that fraction is under 1/4. Between two consecutive timed deltas, the per-tick interval
changed at most 3.53× in the census (take 29 at 1.362 s; 3.30× in 31, 2.65× in 32, 2.43× in 13; a one-off `node`
read), so a real ≥ 5.8 ms interval can't sit between neighbours under 1/4 of it. (M5-04 first used the quick
capture's 1.40×; the review found the census breaks it.)

| Take | −1 | −2 | 16,304–16,381 | −1 with timed neighbours (fraction of 16,383) | flagged (< 1/4) | −1 after a host gap < 5.8 ms (backlog apart) | −1 in the backlog |
|---|---|---|---|---|---|---|---|
| 07 (`--markers`) | 554 | 12 | 3 | 3 (0.97, 0.99, 0.99) | 0 | 2 (5.01 ms at 3.569 s, 4.97 ms at 25.326 s) | 54 |
| 12 (`--deck 2 --markers`) | 156 | 2 | 1 | 1 (0.98) | 0 | 0 | 0 |
| 29 (`--deck 2 --markers`) | 77 | 1 | 1 | 0 | 0 | 0 | 35 |

- **What this tests, and what it doesn't.** Almost every −1 sits among other −1s (slow motion), so the device-time
  test reaches few of them: 4 in the three takes the plan named, 11 in the whole session (every platter take on
  its own deck with `--markers`). Of those 11, **7 read 0.97–0.99** of the limit (07 ×3, 09, 11 ×2, 12), which is
  what a saturating counter gives as the interval crosses 5.8 ms. **1 reads 0.80** (32 at 3.391 s, a backspin):
  within the 3.53× spread, so it is consistent with saturation without proving it. **3 read 0.17–0.18**: the
  exception below. Take 29 contributes no testable −1. "0 flagged in 07, 12, 29" is therefore weak evidence on its
  own: 4 tests, all consistent.
- **The stronger evidence is the band.** Deltas in 16,304–16,381: **5, not the 0 the plan expected**, and each is
  an interval of 5.78–5.80 ms next to a −1 or another near-limit delta: 07 16,359 at 4.443 s (before 16,278, after
  −1), 16,373 at 4.507 s (before 15,497, after 16,274), 16,369 at 32.241 s (before 16,241, after −1); 12 16,338 at
  9.504 s (before −1, after 16,199); 29 16,372 at 5.074 s (before 15,487, after −1). Intervals grow up to the limit
  and then turn into −1. A counter that saturates at 16,383 makes exactly this. The band rules out only a saturation
  point below 16,304, which the quick capture's "no delta above 16,304" had suggested. If −1 were a wrapped value,
  it would be about as rare as each value in the band (5 deltas over 78 values in the three takes), not 554 in 07.
- The two host gaps under 5.8 ms (07: 5.01 and 4.97 ms) are within the host's jitter. The quick capture had 11 ms
  host gaps over 4.28 ms of device time.
- −2 (16382) is far more common than any single value of the band (07: 12 against 3 over 78 values), so it acts as
  a marker too. That matches `TIMER_MARKER_MIN` 16382 in the decoder. In 07, 09 and 12, 22 of the 23 −2s follow a
  −1 (a one-off `node` read).
- **Exception: −1 on a backward pass through CC 0 at speed.** Three −1s in the session are flagged: 08 at 4.284 s
  (CC 0 → 127, neighbours 2,931 and 3,011 counts per tick, 0.18 of the limit); 15 at 5.207 s (CC 1 → 127, −2
  ticks, neighbours 2,819 and 2,814) and at 37.989 s (CC 0 → 126, neighbours 2,823 and 2,824). They come about 1 ms
  after the message before, and the delta after them is normal. All three are backward passes through CC 0.
  `--markers` counts those passes (`passes through CC 0 with timed neighbours:`). Summed over every platter take on
  its own deck, there are **1,306 backward passes, 3 of them at −1, and 5,077 forward passes, 0 at −1**. At the
  backward rate about 12 forward ones would be expected, so the glitch looks tied to the backward direction.
  Nearly all of the backward passes are take 15 (984), deck 1 at motor speed with reverse on. These three are not
  saturation: the device mis-times one message. Today the decoder reads them as markers, so the estimator bounds
  the ratio at 0.17 for one sample. `tools/platter-run 15-motor-d1-33.jsonl` shows it: `backspin` → `scratching`
  (ratio −0.172, host) → `backspin` 1 ms later, at 5.207 s and again at 37.989 s (no control flip, because the
  platter has control throughout). In forward play it would be one sample at 0.17 inside `motor_at_speed`, if the
  glitch happened forward at all. Proposal for M5-07, test first: when a −1's timed neighbours read under 1/4 of
  the limit, treat it like a lost pitch bend (keep the timed ratio), and pin take 15. M5-04 changes no code.
*Done in M5-07 (D28):* the decoder can't wait for the neighbour after, so it tests the one before: a −1 under 2.9 ms
of host time after a timed delta, whose ticks at that delta's per-tick interval come to under 0.25 of the limit
(`MARKER_GLITCH_FRACTION`), gets an `untrusted` sample, and the estimator keeps the timed ratio. Over every platter
take on its own deck that catches exactly these three (`tests/platter-decoder.test.mjs`); every other −1 after a
timed delta reads 0.69 or more (18 at 2.710 s). `tools/platter-run 15-motor-d1-33.jsonl` now prints `2 mis-timed
markers` and no state change at 5.207 or 37.989 s.

**Touch (takes 10 and 14): no touch message.** Michael tapped the vinyl disc five times on each deck (motor off).
`tools/take-events 10-hand-d1-touch.jsonl` lists all 12 messages: CC 6 and its pitch bend on ch 1, at 2.899 s (CC 71),
3.138 s (70), 3.185 s (69), 3.237 s (68), 3.306 s (67) and 4.754 s (66). Each pitch bend is 1 below the last (14,733
→ 14,728), so every one is a −1 marker. `take-events 14-hand-d2-touch.jsonl`: 6 messages, CC 6 + pitch bend on ch
2 at 4.867 s (CC 19), 7.562 s (20) and 7.594 s (21), the pitch bends 1,430 → 1,428. `--no-platter` shows 0 other
messages in either take (`tests/take-events.test.mjs` pins 14). Every message, as `take-events` prints it (time,
type, channel, controller and value; a pitch bend's 14-bit value):

```
captures/2026-10-23-census/10-hand-d1-touch.jsonl: 12 messages, 12 shown
2.899079 s  cc ch 1 6 71
2.899079 s  pb ch 1 14733
3.137678 s  cc ch 1 6 70
3.137678 s  pb ch 1 14732
3.184787 s  cc ch 1 6 69
3.184787 s  pb ch 1 14731
3.236982 s  cc ch 1 6 68
3.236982 s  pb ch 1 14730
3.305912 s  cc ch 1 6 67
3.305912 s  pb ch 1 14729
4.753753 s  cc ch 1 6 66
4.753753 s  pb ch 1 14728
captures/2026-10-23-census/14-hand-d2-touch.jsonl: 6 messages, 6 shown
4.867399 s  cc ch 2 6 19
4.867399 s  pb ch 2 1430
7.561617 s  cc ch 2 6 20
7.561617 s  pb ch 2 1429
7.593632 s  cc ch 2 6 21
7.593632 s  pb ch 2 1428
```

So **no message other than the platter's own**. Counting the first message (a change from before the take began),
take 10 has 6 one-tick moves and take 14 has 3, for five taps each. So some taps moved the platter a tick and some
moved nothing (at least 2 in 14). Nothing else was sent. Spec §2's "no touch message"
is VERIFIED for taps on the vinyl top with the motor off. With the motor on, and on the platter edge, it is
UNVERIFIED (round 2).

**Alt jog (takes 11 and 30): hand turns with Shift held, nothing new.** Michael knows no other jog mode on the MK1.
`take-events 11-hand-d1-alt.jsonl --no-platter`: 2 messages, Shift (note 50 ch 16) on at 5.535 s and off at
15.809 s. Everything else is 3,278 CC 6/pitch bend messages on ch 1, 1,625 pairs of them while Shift is held, with CC 6 deltas
−1 ×810 and +1 ×828 (`analyze-platter 11-hand-d1-alt.jsonl`), net +18. `take-events 30-hand-d2-alt.jsonl
--no-platter`: Shift on at 2.242 s, off at 13.503 s. All 2,059 pairs on ch 2 fall inside it (−1 ×1,019, +1
×1,039, net +20, `--deck 2`). With Shift held, the platter sends the same CC 6 + pitch bend on the same channel, so
Shift changes nothing in the platter's messages. Shift+platter is the mapping's to give a meaning (M6). The deck
contour section was not touched (Michael's note on 11): round 2.

## Motor

Written by M5-05. Commands are `tools/platter-windows <take> [--deck 2] --from <s> --to <s> --window-ms <ms>
[--cross <ratio>,…]` (new in M5-05: the core's decoder, estimator and state machine over fixed host-time windows,
and the first estimator update past each `--cross` threshold after `--from`), `tools/analyze-platter` and
`tools/platter-run`; the take is `captures/2026-10-23-census/<take>`. A **ratio** is the platter's speed over 33⅓
rpm at 3600 ticks/rev (2000 ticks/s), signed: backward is negative. **Device ratio** counts only timed deltas (−1/−2
markers left out); **host ratio** is net ticks over host seconds. Everything here is at **torque LOW** and, unless a
take moves it, the pitch fader at its centre: every fader move in the census ends at exactly 8192 (CC 9 = 64, CC 41
= 0; last messages of 03, 05, 23 and 24 in `tools/take-events <take>`), and the power-on dump reports 8192 on both
decks (01 at 1.999 s). Torque HIGH was never captured against a hand (take 25 flips it only while deck 1 spins
freely: § Shift+Slip and Stop Time). Nothing was sent to the One.

**Play is note 0 on the deck's channel.** Every motor start and stop in the session follows a note 0 press on that
deck's channel, and no other message comes between them (`tools/take-events <take> --no-platter`). The note-on
times, and what the platter did next (`--cross` from the note-on):

| Take | Deck | Note-on (s) | Press (ms) | What follows |
|---|---|---|---|---|
| 15 | 1 (reverse on) | 1.774 | 85.5 | start: passes −0.1 39 ms later |
| 21 | 2 | 2.103 | 70.3 | start: 0.1 after 23 ms |
| 23 | 1 | 3.368 | 59.9 | start: 0.1 after 43 ms |
| 24 | 2 | 1.979 | 60.0 | start: 0.1 after 41 ms |
| 20 | 1 | 2.226 / 11.680 | 84.8 / 90.4 | start (0.1 after 49 ms), then stop: leaves 0.99 128 ms after the second |
| 34 | 2 | 1.778 / 15.610 | 69.9 / 100.2 | start (0.1 after 37 ms), then stop: 0.99 after 86 ms |
| 19 | 1 | 7.043 | 80.3 | stop (the motor was running when the take began): 0.99 after 36 ms |
| 33 | 2 | 8.912 | 195.1 | stop: 0.99 after 35 ms |
| 25 | 1 | 24.855 / 39.780 | 90.5 / 50.2 | start (0.1 after 49 ms), then stop (0.99 after 93 ms) |

So note 0 is Play/Stop: one press toggles the motor, and the One runs its motor itself (the host sends nothing).
`reference/rane-one-mk1-controls.csv` names it `Deck 1 Play` / `Deck 2 Play`, confidence `capture`, citing these
takes (`tests/census-map.test.mjs` checks the citations). Takes 17, 21 and 31 also open with a note 0 message
inside the start backlog (17: `off ch 1 0` at 0.000 s; 21: `off ch 2 0`; 31: on and off 17 µs apart): those are
presses from before the port opened, not motor events of the take (§ Not data).

**Speed at pitch centre, both decks (timer rate and rpm).** The motor phase of the two 65 s takes, 4–63 s (after
spin-up, before the take ends; the start backlog is outside it):

| | 15, deck 1 (reverse on) | 21, deck 2 |
|---|---|---|
| `analyze-platter <take> [--deck 2] --phases 4-63` | net −117,950 ticks, timer 166,521,757 (2,822,403/s, −1411.8 per tick), 2 markers | net +117,792 ticks, timer 166,527,588 (2,822,501/s, 1413.7 per tick), 0 markers |
| ticks per host second | −1999.2 | 1996.5 |
| `platter-windows <take> [--deck 2] --from 4 --to 63` host ratio | −0.99958 | +0.99824 |
| device ratio | **−0.99954** | **+0.99820** |
| actual rpm (|device ratio| × 33⅓) | **33.318** | **33.273** |
| per-message device ratio range | −1.0178 to −0.9952 | +0.9742 to +1.0153 |
| estimator range (every update) | −1.0030 to −0.9968, plus 2 updates at −0.172 (5.207, 37.989 s: the spurious −1s of § Platter format; none since M5-07, D28) | +0.9755 to +1.0032 |
| 50 ms windows (1,180), device ratio | −1.0026 to −0.9971: all within ±0.31 % of the take's mean | +0.9759 to +1.0033: 99 more than 0.5 % off the mean, 20 more than 1 %, worst 2.24 % |
| 200 ms windows (295) | within ±0.27 % | 24 over 0.5 %, 3 over 1 %, worst 1.51 % |

(The window spreads are a one-off `node` read of `platter-windows --json` over 4–63 s with `--window-ms 50` and
`200`; `--window-ms 200` lists the windows themselves.)

- **TIMER_HZ 2,822,400 holds on both decks within 0.01 %.** Timer counts per host second: deck 1 2,822,403
  (+0.0001 %), deck 2 2,822,501 (+0.0036 %). The quick capture read 2,822,469 on deck 1. The 35 ppm between the decks is within
  the measure's own error (`analyze-platter` divides by the 59 s phase, not the span of its samples: ±1 ms of 59 s is
  17 ppm at each end), so it says nothing about the clocks. *M5-07 (review):* most of it is 15's two mis-timed −1s
  (D28), each of which lost one message's interval (about 2,822 counts); put back, 15 reads about 2,822,497, a few
  ppm from deck 2.
- **Deck 1 runs 0.05 % slow, deck 2 0.18 % slow at pitch centre.** The other motor phases at the centre agree
  (`platter-windows <take> [--deck 2] --from <s> --to <s>`, device ratio): deck 1 forward 0.99955 (19, 0.5–7 s),
  0.99964 (20, 3–11.6 s), 0.99964 (23, 4–11.4 s), 0.99941 (25, 26–39 s); deck 2 0.99710 (24, 3–8.3 s), 0.99832 (33,
  0.5–8.9 s), 0.99827 (34, 3–15.5 s). So deck 1 is 33.31–33.32 rpm and deck 2 33.24–33.28 rpm, from take to take.
  `RPM_33` 100/3 is right as the nominal value; neither motor runs at exactly 33⅓. Hybrid playback with an
  expectedRatio of 1.0 starts each deck 0.05–0.3 % off its platter (deck 2's 0.3 % is 0.9 s over 5 minutes). It
  stays far inside `HANDBACK_TOL` (1 %); whether M7 trims the expected speed per deck is M5-06's and M7's call.
- **Deck 2's motor sags; deck 1's barely.** Deck 2 dips below its mean for 0.2–0.4 s at a time, irregularly (4.4–5.2
  s down to 0.9755, 10.6–11.0, 12.4–12.8, 23.2, 31.8–32.2, 33.6–34.0, 35.8–36.2, 41, 42.8–43.2, 45, 49.8–50.2,
  51.8–52.2, 58.6–59.2, 61 s: the 27 windows of 200 ms whose estimator minimum is under 0.99 in `platter-windows
  21-motor-d2-33.jsonl --deck 2 --from 4 --to 63 --window-ms 200`). Deck 2's other takes dip too: estimator minimum
  0.9812 (24, 3–8.3 s), 0.9893 (33, 0.5–8.9 s), 0.9879 (34, 3–15.5 s). Deck 1 dips at most 0.64 % under its mean:
  15 (reverse) stays within ±0.31 % (50 ms windows), the forward takes reach 0.9930 (25, 31.4 s, `--from 26 --to 34.5`,
  before the torque flip) and 0.9960 (23, 4–11.4 s).
  The quick capture's deck 1 read 0.9945–1.0041. Hold on to this for D25: the worst sag is 2.45 % under 1.0, so
  `TAKEOVER_TOL` 0.03 clears it by 0.55 %, and the core never took control in 21 (`platter-run
  21-motor-d2-33.jsonl --deck 2`: `motor_at_speed` from 2.526 s to the end, no control change at all). **A `TAKEOVER_TOL`
  below about 0.025 would hand deck 2 to the platter during its sags** (a user setting under D25 needs that floor
  in its help text). Whether the sag is the motor, the slipmat or this unit is UNVERIFIED (round 2: a second
  untouched 60 s on deck 2).
- `tests/platter-speed.test.mjs` pins it: 21 (deck 2) and 15 (deck 1, mirrored) hold +1.00 / −1.00 ± 0.01 in every
  1 s window, by device ratio and by the estimator's mean; their span ratios are +0.99820 and −0.99954 (± 0.0002);
  every estimator update of 15 in 4–63 s is within ±0.01 of −1 except the two at 5.207 and 37.989 s; every update of
  21 is within `TAKEOVER_TOL` of 1, and some are more than 0.02 off.

**Direction with deck 1's reverse on (brief B4).** Michael's note on 18: deck 1's reverse (set from a deck button,
not the contour switch) was on for every deck 1 motor take before 18, and he turned it off for 18. The takes agree:
15 net −126,082 ticks over the whole take (`analyze-platter 15-motor-d1-33.jsonl`), 17 net −18,517
(`analyze-platter 17-motor-d1-hold.jsonl`), against 21's +125,540 (`--deck 2`) and every deck 1 take from 18
on, forward (18–20, 23, 25). The reverse motor turns at the forward motor's speed mirrored: −0.99954 in 15 against
+0.99941 to +0.99964 forward on the same deck. The CC 6 counter counts down and the timestamp still rises (15: CC 6
deltas −2 ×57,387, −1 ×683, −3 ×831 in 4–63 s, timer deltas all about +2,824), so the decoder needs no change for it.
Takes 15 and 17 are mirrored-direction data: the core reads them as `backspin` with an expectedRatio of +1
(`platter-run 15-motor-d1-33.jsonl`: `backspin` from 2.782 s), which is right for what it is told; M5-08 runs them with
−1 expected (D29: the state machine mirrors itself for a negative expectedRatio; § Platter runs).

**Does the reverse button send MIDI? (brief B5).** Note 16 on ch 1/2 (the MK2 map's `turntableN.reverse`) is in
the deck census takes, not the pad takes: `take-events 03-census-d1-controls.jsonl` has one press on ch 1 (81.946 s)
and one Shift+press (note 17, 83.088 s); `05-census-d2-controls.jsonl` has two presses on ch 2 (43.143, 92.601 s)
and two of note 17 (44.440, 93.823 s). Takes 04 and 06 (pads) have no note 16 or 17 on ch 1/2, nor do 15, 17 or 18.
The power-on dump sends `off ch 1 16` and `off ch 2 16` (01 at 1.993 and 1.998 s). The press counts fit Michael's
story: one press of note 16 on deck 1 in 03 would leave deck 1's reverse on until he turned it off before 18 (between
takes, so no capture holds that press), and two on deck 2 would leave deck 2 forward, as 21 shows. That holds only if
note 17 (Shift+Reverse) does not toggle it too. So **note 16 is probably the reverse button, sending a plain note
on/off and no direction message; UNVERIFIED** (no take holds a press beside a change of direction). The controls
CSV keeps `Deck N Reverse (MK2 name)` at confidence `mk2`. Round 2: motor running, press Reverse, 5 s, press again.
The sources disagree on which control it is: Michael's note on 18 says "the pad on the deck which toggles reverse",
note 16 on ch 1/2 sits with the deck buttons in 03/05 (not with the pads in 04/06), and round 2 step 4 points at
`off ch5 10`, the first message of 15. Round 2 step 4 (the pad, named and pressed with the motor running) settles
which, if any, is the reverse control (M5-10 review M9).

**Hold (spec §5 M5 check 1).** A hand holds the record still while the motor runs. Held seconds from `platter-run`
(17 with `--expected 0:1`; 31 as is): 17 `held` 2.817–7.811 s, 31 `held` 4.017–9.228 s.

| | quick capture (deck 1) | 17, deck 1 (reverse on), 3–7.5 s | 31, deck 2, 4–9 s |
|---|---|---|---|
| `analyze-platter <take> [--deck 2] --phases …` messages/s | ≈ 16 | **16.4** (74 in 4.5 s) | **10.2** (51 in 5 s) |
| CC 6 deltas | ±1 | −1 ×39, +1 ×35 (net −4) | −1 ×17, +1 ×34 (net +17) |
| timestamp deltas (share of markers) | −1 | −1 ×73, −2 ×1: **100 % markers** | −1 ×50, −2 ×1: **100 % markers** |
| host gap between pairs (one-off `node` read of the pairs) | — | median 40 ms, max 249 ms, 30 over 50 ms | median 48 ms, max 515 ms, 24 over 50 ms |
| `platter-windows … --window-ms 200`, max \|host ratio\| (what `HELD_RATIO` reads) | ≤ 0.0225 | **0.0175** (3–7.5 s) | **0.0125** (4–9 s) |
| estimator range, `--from 3.2 --to 7.4` / `--from 4.2 --to 8.9` | −0.0116 to +0.0225 | −0.0100 to +0.0175 | −0.0125 to +0.0100 |

- **The pattern repeats on both decks**: only ±1 tick moves, every timestamp a saturation marker. Deck 2 sends it
  less often (10/s against 16/s). 31 creeps forward, the motor's direction (+17 ticks in 5 s: 3.4 ticks/s, 0.0017×),
  probably the motor pushing against the hand (UNVERIFIED); 17 doesn't creep (net −4 in 4.5 s, 0 over 3.2–7.4 s).
- `HELD_RATIO` 0.1 reads at most 0.0175 on a held record: 5.7× margin on deck 1, 8× on deck 2. `HELD_EXIT_RATIO` 0.2
  is never approached while held. The grab and release are fast: 17 goes `scratching` → `held` in 130 ms (2.687 →
  2.817 s, with `--expected 0:1`; its reverse motor reads as `backspin` before that; § Platter runs' D29 run,
  `--expected 0:-1`, grabs at 2.670 s, 147 ms before `held`), 31's in 175 ms (3.842 → 4.017 s); 31's release goes `scratching` 9.228 →
  `settling` 9.275 → `motor_at_speed` 9.592 s.
- `STALL_MS` 50: the held pairs are 40–48 ms apart at the median, and 41 % (17: 30 of 73) and 48 % (31: 24 of 50) of
  the gaps are longer than 50 ms (up to 515 ms on deck 2). So the estimator falls back to host time between pairs while held, as designed (D24); the
  held reading above includes that.
- At 45 rpm and torque HIGH, and with a hand on the platter edge instead of the record: UNVERIFIED (45 is a Serato
  setting, D26; HIGH and the edge are round 2).

**Stopped (spec §5 M5 check 3): the motor-off movement is motion, not noise.** After each stop the platter rolls
back a few ticks, slower and slower, then goes silent: the CC 6 values in the tails (`take-events <take> --from
<s>`) step by one in one direction, never ±1 back and forth.

| Take | Stop Time | last forward tick | then | net from that tick | messages after |
|---|---|---|---|---|---|
| 19 (deck 1) | min | 7.989 s (CC 15) | 15 → 2, 13 steps back in 0.61 s (gaps 31–117 ms: speeding up, then slowing) | **−13** | none from 8.596 s to the take's end at 10.7 s |
| 33 (deck 2) | min | 9.361 s (35) | 35 → 32 in 0.33 s | **−3** | none from 9.689 s (take 17.6 s) |
| 20 (deck 1) | max | 18.803 s (66) | 66 → 53 in 0.69 s, then 53 → 56 in 0.56 s | **−10** | none from 20.056 s (take 34.4 s) |
| 34 (deck 2) | max | 21.977 s (87) | nothing | **0** | none from 21.977 s (take 35.0 s) |

- Over 200 ms windows from the stop's 0.03 crossing (`platter-windows <take> [--deck 2] --from 7.789 / 9.332 /
  18.525 / 21.978 --window-ms 200`), the largest \|host ratio\| is 0.0200 (20, the end of the spin-down itself), and in
  the roll-back 0.0150 (19, 6 ticks in 200 ms). The estimator stays within −0.0150 to +0.0294.
- The net count drifts (−13, −3, −10, 0) and doesn't come back, so it is the platter moving (why it rolls back,
  brake, belt or mat, is UNVERIFIED), not the encoder flickering between two counts. The quick capture's
  "±0.018 dither" was the same kind of motion. Once it stops, the One sends nothing at all.
- `STOPPED_RATIO` 0.03 sits 2× above the roll-back (0.015) and `MOVE_RATIO` 0.05 3.3× above it. `STOP_MS` 250: the
  roll-back lasts 0.3–0.7 s at under 0.015×, and the core reads it as `stopped` already (`platter-run`: 19 `stopped`
  at 8.040 s with `--expected 0:1,7.042559:0`, 20 at 18.786 s). M7 should know that a stopped deck moves back up to 13 ticks
  (1.3°, 2 mm at the record's edge) after the motor stops: under `MOVE_RATIO`, so it doesn't move the track.

**Spin-up after Play (torque LOW).** `platter-windows <take> [--deck 2] --from <note-on s> --to <+1.5 s>
--window-ms 100 --cross 0.1,0.5,0.9,0.99` (negative thresholds for 15):

| Take | Deck | 0.1 | 0.5 | 0.9 | 0.99 | 100 ms windows from the press (host ratio) |
|---|---|---|---|---|---|---|
| 21 | 2 | 24 ms | 125 ms | 216 ms | **272 ms** | 0.385, 0.655, 0.965, 0.995, 1.000 |
| 23 | 1 | 43 ms | 120 ms | 210 ms | **261 ms** | 0.160, 0.675, 0.975, 1.000, 1.005 |
| 24 | 2 | 41 ms | 115 ms | 208 ms | **263 ms** | 0.180, 0.690, 0.965, 1.000, 1.005 |
| 25 | 1 | 49 ms | 125 ms | 214 ms | **265 ms** | (`--from 24.855357 --to 26`) |
| 20 | 1 (Stop Time 0) | 49 ms | 124 ms | 215 ms | **271 ms** | |
| 34 | 2 (Stop Time 0) | 37 ms | 114 ms | 205 ms | **266 ms** | |
| 15 | 1 (reverse) | 39 ms | 206 ms | 412 ms | **491 ms** | −0.140, −0.460, −0.590, −0.775, −0.955, −1.005 |

- **Shape:** a straight ramp. Forward, the ratio climbs 4–5 per second from 0.1 to 0.9 (165–193 ms) and lands on
  speed with an overshoot of under 0.5 % (estimator max 1.0030–1.0039 in the first 1.5 s of 21, 23 and 24). In reverse (15) the ramp
  is half as steep, about 2.1 per second (0.1 → 0.9 in 373 ms). One reverse take only: whether the One always spins up more gently
  backward is UNVERIFIED.
- **`HELD_START_MS` 150** (how long after Play the core waits for 0.1 before calling the record held): measured 24–49
  ms. 3× margin. That only shows a free platter isn't read as held: no take held the record through a Play press
  (T5a, and T6's timeout, never ran; every grab in 17 and 31 came with the motor already at speed), so the held-through-
  Play path is UNVERIFIED (round 2 step 2). **`SPINUP_MS` 1000** (the deadline for reaching speed): measured 261–272 ms forward (7 starts) and 491 ms in
  reverse. 2× margin even in reverse. The state machine took control back at speed 150 ms (`SETTLE_MS`) after 0.99:
  21 `motor_at_speed` at 2.526 s.

**Spin-down after Stop (torque LOW), by Stop Time.** Stop Time is CC 72 on the deck's channel: 0 at the minimum,
127 at the maximum (`take-events 20-motor-d1-stop-max.jsonl --no-platter`: 127 at 5.803 s; 34: 127 at 8.654 s),
60 at 12 o'clock (the power-on dump, 01 at 1.999 s, both decks). `platter-windows <take> [--deck 2] --from <stop
note-on s> --cross 0.99,0.9,0.5,0.1,0.05,0.03`:

| Take | Deck | Stop Time | 0.99 | 0.9 | 0.5 | 0.1 | 0.03 | Shape (250 ms windows, host ratio) |
|---|---|---|---|---|---|---|---|---|
| 19 | 1 | min (0) | 36 ms | 50 ms | 118 ms | **384 ms** | 746 ms | brake, then coast: 0.48, 0.094, 0.048, 0.014 |
| 33 | 2 | min (0) | 35 ms | 49 ms | 113 ms | **214 ms** | 420 ms | 0.458, 0.038, 0.000 |
| 25 | 1 | 61 (left there by 20, 31.875 s) | 93 ms | 330 ms | 1.51 s | **2.71 s** | 3.15 s | straight ramp, ≈ 0.34 per second |
| 20 | 1 | max (127) | 128 ms | 713 ms | 3.52 s | **6.28 s** | 6.85 s | straight ramp: 0.992, 0.944, 0.914, 0.874, … 0.086, 0.052 |
| 34 | 2 | max (127) | 86 ms | 720 ms | 3.50 s | **6.20 s** | 6.37 s | straight ramp, 0.986, 0.946, … 0.106, 0.032 |

- At the maximum the speed falls in a straight line at 0.145 per second (0.99 → 0.1 in 6.15 s on deck 1, 6.11 s on
  deck 2); at 12 o'clock at 0.34 per second; at the minimum the motor brakes to under 0.1 within 0.2–0.4 s and the
  platter coasts the rest. The two decks agree within 2 % at the maximum. Both minimum takes stop within 0.75 s.
- **T8 (spin-down under platter control) gets numbers:** the One shapes the spin-down itself from the Stop Time knob,
  0.2–6.3 s to 0.1×, and the host only sees CC 72 and the platter slowing. Following the platter through the
  spin-down (T8 as built) plays exactly the curve the One makes at any knob position; the alternative (Mixxx's own
  brake) would have to model CC 72 from these three points. Under the core today the stop hands the deck to the
  platter at the press and back to the clock at `stopped`: 1.0 s later at the minimum (19: 7.043 → 8.040 s), 7.1 s at
  the maximum (20: 11.680 → 18.786 s). Which one plays better is still M7's choice.

**Backspin (takes 18 and 32; deck 1 forward again).** A hand flings the record backward while the motor runs.
`platter-windows <take> [--deck 2] --window-ms 250` for the shape; crossings with `--from 2.5 --to 3.3 --cross
0.99,0,-0.4,-0.5` (18; 32 `--from 1.5 --to 2.1`) into the backspin and `--from 3.3 --cross -0.5,-0.4,0,0.99,1.01`
(18; 32 `--from 2.1`) out of it; states from `platter-run <take> [--deck 2] --expected 0:1` (the motor was already
running, no press in either take).

| | 18, deck 1 | 32, deck 2 |
|---|---|---|
| lowest ratio (estimator; per message) | **−2.154**; −2.156 (3.0–3.25 s) | **−2.346**; −2.349 (2.0–2.25 s) |
| under −0.5 | 2.778 → 3.796 s: **1.02 s** | 1.845 → 3.096 s: **1.25 s** |
| under −0.4 | 2.774 → 4.202 s: **1.43 s** | 1.807 → 3.139 s: **1.33 s** |
| from −0.5 back to −0.4 | 406 ms (a slow drag at −0.45) | 43 ms |
| through 0 to 0.99 (re-acceleration) | 4.596 → 4.744 s: **148 ms** | 3.371 → 3.443 s: **72 ms** |
| overshoot after | 1.0180 (4.75–5.0 s), past 1.01 at 4.786 s | 1.0100 (3.5–3.75 s), never past 1.01 by the estimator |
| core states | `scratching` 2.634, `held` 2.710, `backspin` 2.778–4.202, `held` 4.620, `settling` 4.744, `motor_at_speed` **5.339** | `backspin` 1.845–3.139, `held` 3.381, `settling` 3.443, `motor_at_speed` **3.593** |

- **`BACKSPIN_RATIO` −0.5** catches both backspins within 4 ms (18) and 38 ms (32) of the hand's pull passing −0.4,
  well before the peak (−2.15 and −2.35). **`BACKSPIN_EXIT_RATIO` −0.4** ends them as the record slows: 18 leaves
  `backspin` at −0.398 after 406 ms between −0.5 and −0.4: the hysteresis band kept that drag in one state. No control flip
  under 20 ms in either take (control does change, platter from the grab to the clock after `settling`).
- After the backspin the record goes from 0 to speed in 72–148 ms, faster than the motor's spin-up from rest
  (≈ 265 ms): the hand probably pushed it forward on release (UNVERIFIED: no note of it). The overshoot (up to 1.8 % on deck 1) is above `HANDBACK_TOL` (1 %), so
  handback waited for it: 595 ms from `settling` to `motor_at_speed` in 18, 150 ms in 32. That is a D25 trade-off
  for Michael to tune: a looser `HANDBACK_TOL` hands back sooner but while the motor is still 1–2 % fast.

**For M5-07 (the constants these takes reach; M5-05 changes no value):**
- `TIMER_HZ` 2,822,400: holds on both decks (+0.0001 %, +0.0036 %). `RPM_33` 100/3: right as the nominal; the real
  motors at pitch centre run 33.31–33.32 rpm (deck 1) and 33.24–33.28 rpm (deck 2).
- `TAKEOVER_TOL` 0.03: deck 1's estimator dips at most 0.64 % under its speed (25); deck 2 sags to 2.45 % under 1.0, so a
  floor of about 0.025 (D25 help text). `HANDBACK_TOL` 0.01: deck 1's 50 ms windows within ±0.31 % (15); deck 2's leave
  1 % off 1.0 in 45 of 1,180 (20 off its mean; the state machine compares with 1.0, D27); after a backspin the motor overshoots 1.0–1.8 %. `SETTLE_MS` 150: handback came 150–595 ms
  after `settling` began (32, 18).
- `SPINUP_MS` 1000: 261–272 ms forward, 491 ms in reverse. `HELD_START_MS` 150: 24–49 ms (T5a UNVERIFIED, round 2 step 2).
- `HELD_RATIO` 0.1, `HELD_EXIT_RATIO` 0.2, `HOST_WINDOW_MS` 200: a held record reads ≤ 0.0175 over 200 ms on both
  decks. `STALL_MS` 50: held pairs come 40–48 ms apart at the median, up to 515 ms.
- `BACKSPIN_RATIO` −0.5, `BACKSPIN_EXIT_RATIO` −0.4: both backspins caught (peaks −2.15, −2.35), each ended once.
- `STOPPED_RATIO` 0.03, `MOVE_RATIO` 0.05, `STOP_MS` 250: the post-stop roll-back reads ≤ 0.015 and is `stopped`
  within it.
- Not reached here: torque HIGH, 45 rpm (D26), a hand on the platter edge.

## Shift+Slip and Stop Time

Written by M5-05. Commands: `tools/take-events 25-motor-toggle.jsonl --no-platter` (the messages) and
`tools/platter-windows 25-motor-toggle.jsonl [--deck 2] --window-ms 1000` (the platter). Nothing was sent to the One.

**Take 25, every message that isn't a platter pair** (22 in all):

| Time (s) | Message | What |
|---|---|---|
| 3.150 / 3.846 | `on` / `off ch 16 50` | Shift held 0.70 s |
| 3.511 / 3.731 | `on` / `off ch 5 10` | Shift+Slip, deck 1 (motor-off mode on, by Michael's account) |
| 11.110 / 11.656 | `on` / `off ch 16 50` | Shift |
| 11.330 / 11.536 | `on` / `off ch 5 10` | Shift+Slip, deck 1 (off again) |
| 16.410 / 16.941 | `on` / `off ch 16 50` | Shift |
| 16.685 / 16.871 | `on` / `off ch 6 10` | Shift+Slip, deck 2 (on) |
| 20.427 / 20.958 | `on` / `off ch 16 50` | Shift |
| 20.698 / 20.868 | `on` / `off ch 6 10` | Shift+Slip, deck 2 (off again) |
| 24.855 / 24.946 | `on` / `off ch 1 0` | Play, deck 1: the motor starts |
| 34.571 | `cc ch 15 96 127` | torque switch to HIGH |
| 37.606 | `cc ch 15 96 0` | torque switch back to LOW |
| 39.780 / 39.830 | `on` / `off ch 1 0` | Play, deck 1: the motor stops |

- **What the One sends when motor-off mode is toggled, with the motors stopped: only the Shift+Slip note**, note 10 on ch 5 (deck 1) or ch 6 (deck 2), on
  and off, inside a Shift press (note 50 ch 16). Plain Slip is note 9 (census 03). No CC, no other note, no state
  message follows, on any channel, and the One sends the same note to turn the mode on and off: the host can't tell
  the two apart except by counting presses from a known state. The power-on dump (01) holds no such state either
  (its note-offs include Slip, `off ch 5 9` and `off ch 6 9` at 1.993 and 1.998 s, and nothing for note 10). Take 15 opens with `off ch 5
  10` in its start backlog (0.000 s), the release of a press from before the take. No take shows the mode doing
  anything (both motors were stopped throughout), so that note 10 *is* the motor-off toggle rests on Michael's
  account: UNVERIFIED by capture.
- **The `cc ch 15 96` of this take is the rear torque switch, not motor-off** (127 = HIGH, 0 = LOW; M5-03 named it,
  the power-on dump sends 0 with torque LOW). It moved while deck 1 spun freely, and the speed didn't change: 1 s
  windows from 34 to 38 s read 1.0005, 0.9985, 1.0002 and 0.9989 (device ratio), the same ±0.2 % as before (26–33 s).
  Torque matters against a hand, which this take didn't do. Torque HIGH with a hand on the record: round 2.
- **What the platter did:** nothing until Play. Deck 1 sends no platter message from 0 to 24.86 s, and deck 2 none
  in the whole take apart from its start backlog (64 pairs in the first ms: § Other deck's stray pairs). Both motors
  were stopped through all four Shift+Slip presses, so the take can't show motor-off mode acting on a spinning
  platter or on Play. After the two presses per deck (on, then off), Play started deck 1 normally at 24.855 s: 0.1
  after 49 ms, 0.99 after 265 ms (as § Motor's spin-ups), 0.99941 from 26 to 39 s. That fits Michael's account (a
  second Shift+Slip turns the mode off) without proving it. **What Play does in motor-off mode (does the platter
  stay still, does Play still send note 0, does the platter still send CC 6 when turned by hand) is UNVERIFIED:**
  round 2, Shift+Slip once, then Play, turn the platter by hand, Play, Shift+Slip again.
- For M6/M7: map note 10 on ch 5/6 to nothing that changes Mixxx's playback model on its own. A host that wants to
  know the mode has to track the presses (and can lose count across a power cycle). Whether the platter's motion in
  that mode (hand turns with the motor off) is the same as the hand takes (07–14, motor off but not in motor-off
  mode) is round 2.

**Stop Time** is CC 72 on the deck's channel, 0 at the minimum, 127 at the maximum, 60 at 12 o'clock on both decks
(power-on dump). The knob sends a value per step as it turns (19: 58 → 0 in 59 messages, 3.49–4.57 s; 20: 1 → 127,
4.40–5.80 s, then back 126 → 61 at 22.2–31.9 s, after the stop; 33: 60 → 0, 3.54–5.07 s; 34: 1 → 127, 5.81–8.65 s,
then 126 → 65 at 23.97–27.29 s; `take-events <take> --no-platter`). The One applies it
to its own spin-down; the host only reads it. Spin-down times by setting are in § Motor: to 0.1× in 0.2–0.4 s at the
minimum, 2.7 s at 12 o'clock and 6.2–6.3 s at the maximum, a straight ramp except at the minimum. The motor's
spin-up doesn't depend on it: 20 and 34 start with the knob at 0 (left there by 19 and 33) and reach 0.99 in 271 and
266 ms, the same as 21, 23 and 24 (261–272 ms; § Motor), where the knob was last seen at 60 (deck 2, power-on dump; no CC 72
before 21) and 61 (deck 1, end of 20). Stop Time with Shift: not captured (round 2).

## Pitch fader and Range

Written by M5-06 (plan question B6). Commands: `tools/fader-sweeps <take> [--deck 2] [--json]` (new: every stretch
where the fader stood still for 400 ms or more, the core's `motorRatioFromFader` there, the platter's device-timed
ratio from 300 ms after the fader stopped, the 1-Euro estimator's mean and its lowest and highest 200 ms window, the
Range presses and every other message, and the lag fit) and `tools/platter-run <take> [--deck 2] --expected
fader[:<ms>]` (new: expectedRatio toggled by Play and, while on, the fader's ratio `<ms>` ago). Takes 23 (deck 1) and
24 (deck 2), torque LOW, Stop Time at 12 o'clock; Michael's prompt was "to one end, then to the other end, then
back to centre", three times, Range pressed between the runs.

**The fader is a 14-bit pair, CC 9 (MSB) then CC 41 (LSB), on the deck's channel,** always adjacent with CC 9 first
and almost always in the same µs (23: 4,476 pairs on ch 1, 24: 4,150 on ch 2; 9 and 11 have the LSB 20–190 µs later,
e.g. 23 at 37.737299 → 37.737359 s), so a value is `CC 9 << 7 | CC 41`, taken on the LSB. **The firmware snaps
three zones** (every value either take sends, from `fader-sweeps --json`'s holds and a one-off `node` count of the
values): the bottom end reads 0 and the next value up is 19 (1–18 never appear, both takes); the top reads 16,383
and the next value down is 16,252 (23) or 16,253 (24) (16,254–16,382 never appear); and the centre detent reads
exactly 8,192: all 12 times the fader reaches the centre it reads 8,192, the 10 times it crosses to the other side
too, even at 20–26 counts a step (24 at 33.580
s: 8,218 → 8,192 → 8,166), and 8,191, 8,193, 8,194 and 8,196 never appear (8,195 once in 24). So there is a small
centre dead band and end zones in the MIDI; the motor follows the values (the holds below), so the mapping just maps
the value. The power-on dump reports 8,192 on both decks (01 at 1.999 s), but **a take gets no fader value until the
fader moves** (23's first at 11.499 s, 24's at 8.362 s): the host can't know where it is before that. A moving
fader sends a value every 8 ms (deck 1, median; 95 % within 20.1 ms) or 6 ms (deck 2; 95 % within 16.0 ms), counting the gaps between
consecutive 14-bit values (`faderValues` in `tools/lib/fader-sweeps.mjs`) under 1 s, so the pauses between sweeps are
left out, a median
21–22 counts apart; the fastest 100 ms of either take moves 781 (23) and 1,212 (24) counts, 0.048 and 0.074 of
ratio: these were slow sweeps.

**The holds** (`tools/fader-sweeps 23-pitch-d1.jsonl`, `… 24-pitch-d2.jsonl --deck 2`). "Device" is the platter's
device-timed ratio over the hold after its first 300 ms; "estimator" is the 1-Euro's mean over the same stretch and
the range of its 200 ms window means; "off" is device against `motorRatioFromFader`:

| Take | Sweep | Fader (s) | Value | Function | Device | Off | Estimator mean (200 ms windows) |
|---|---|---|---|---|---|---|---|
| 23 | 1 | 19.086–22.059 | 16383 | 1.5 | 1.49929 | −0.05 % | 1.49929 (1.49784–1.50085) |
| 23 | 1 | 27.075–28.534 | 8192 | 1 | 0.99948 | −0.05 % | 0.99948 (0.99893–1.00031) |
| 23 | 1 | 34.514–36.661 | 0 | 0.5 | 0.49983 | −0.03 % | 0.49985 (0.49915–0.50032) |
| 23 | 1 | 40.958–48.149 | 8192 | 1 | 0.99946 | −0.05 % | 0.99945 (0.99825–1.00067) |
| 23 | 2 | 51.907–53.823 | 16383 | 1.5 | 1.49916 | −0.06 % | 1.49920 (1.49781–1.50064) |
| 23 | 2 | 56.751–58.073 | 8192 | 1 | 0.99954 | −0.05 % | 0.99952 (0.99820–1.00047) |
| 23 | 2 | 61.489–62.879 | 0 | 0.5 | 0.49953 | −0.09 % | 0.49952 (0.49888–0.49988) |
| 23 | 2 | 64.357–66.939 | 8192 | 1 | 0.99973 | −0.03 % | 0.99972 (0.99873–1.00090) |
| 23 | 3 | 69.749–71.163 | 16383 | 1.5 | 1.49915 | −0.06 % | 1.49914 (1.49806–1.50005) |
| 23 | 3 | 73.101–73.654 | 8192 | 1 | 0.99787 | −0.21 % | 0.99786 (one window) |
| 23 | 3 | 76.685–77.584 | 0 | 0.5 | 0.49976 | −0.05 % | 0.49978 (0.49975–0.49978) |
| 23 | 3 | 79.704–83.354 | 8192 | 1 | 0.99957 | −0.04 % | 0.99957 (0.99852–1.00088) |
| 24 | 1 | 13.136–15.091 | 16383 | 1.5 | 1.49807 | −0.13 % | 1.49806 (1.49348–1.50102) |
| 24 | 1 | 16.734–17.169 | 8192 | 1 | 0.99543 | −0.46 % | 0.99515 (under one window) |
| 24 | 1 | 20.824–22.400 | 0 | 0.5 | **0.46379** | **−7.24 %** | 0.46367 (0.45892–0.46779) |
| 24 | 1 | 24.638–27.925 | 8192 | 1 | 0.99887 | −0.11 % | 0.99891 (0.99242–1.00572) |
| 24 | 2 | 30.947–32.304 | 16383 | 1.5 | 1.49938 | −0.04 % | 1.49941 (1.49713–1.50264) |
| 24 | 2 | 36.701–38.384 | 0 | 0.5 | 0.49588 | −0.82 % | 0.49599 (0.49007–0.50066) |
| 24 | 2 | 40.572–43.719 | 8192 | 1 | 0.99651 | −0.35 % | 0.99645 (0.98589–1.00579) |
| 24 | 3 | 46.971–48.447 | 16383 | 1.5 | 1.49917 | −0.06 % | 1.49918 (1.49858–1.50028) |
| 24 | 3 | 51.347–52.741 | 0 | 0.5 | 0.49346 | −1.31 % | 0.49361 (0.48854–0.49987) |
| 24 | 3 | 54.666–57.453 | 8192 | 1 | 0.99619 | −0.38 % | 0.99621 (0.98803–1.00474) |

(Deck 2 never held the fader at the centre between sweep 2's top and bottom: it passed through, so sweep 2 of 24 has
no centre row.)

- **The range is ±50 % on both decks, in every sweep: 16,383 turns the platter at 1.5× (50 rpm), 0 at 0.5×
  (16⅔ rpm), 8,192 at 1×.** Deck 1's holds are all within 0.21 % of `1 + 0.5 × (value − 8192)/8192` (8191 above the
  centre), and within 0.09 % but for the 0.55 s centre hold at 73.1 s; they sit 0.03–0.09 % under it, which is deck 1's
  0.05 % slow centre (§ Motor) carried across the range: the motor's ratio is its centre speed times the fader's.
  Deck 2's top and centre holds are within 0.46 %.
- **16,383 is the fast end** (`FADER_DIRECTION` +1). Which physical end of the fader that is, top or bottom, the takes
  can't say: the prompt said "one end", both decks went to 16,383 first, and no note records where Michael's hand
  was. UNVERIFIED (round 2: move the fader to the top, say so). For the mapping it doesn't matter: it maps the value,
  and the motor follows the value.
- **Deck 2 sags at the slow end.** At 0 it reads 0.464 (sweep 1), 0.496 and 0.493: 0.8–7.2 % under 0.5× by device time (7.3 % by the
estimator). It is in the ticks, not the timer: net ticks over host time (`tools/platter-windows 24-pitch-d2.jsonl
  --deck 2 --window-ms 250`) read 0.460–0.466× for 21.25–22.25 s in sweep 1, and 0.498–0.502× at 37.0–37.5 s and
  51.5–52.0 s before falling to 0.488–0.496× (`tests/platter-fader.test.mjs`, "in the ticks themselves"). The
  device ratio of 200 ms windows shows it reaching 0.5000 and then falling away (`tools/platter-windows 24-pitch-d2.jsonl
  --deck 2 --from 51.2 --to 52.8`: 0.5002, 0.5000, 0.4994, then 0.4948, 0.4869; `--from 20.6 --to 22.6`: from 0.5019
  down to 0.4557). Over the whole take, at the best-fit delay below, deck 2's 10 ms windows run a mean 2.80 % and
  3.11 % under its centre speed × the function in the fader's bottom two eighths (0–4,095), 1.27 % in the third and
  0.32 % in the fourth, and within 0.31 % in the top four; deck 1's are within 0.15 % in every eighth (`fader-sweeps`,
  "off the fit" line). So deck 2's sag (§ Motor: dips to 0.9755 at the centre) is worse when it turns
  slowly, at torque LOW. Whether torque HIGH fixes it is UNVERIFIED (round 2). No function of the fader value can fit
  three different speeds at one value, so `tests/platter-fader.test.mjs` pins deck 2's bottom as it is: 0.8–7.3 %
  under 0.5×, never over, and within 0.5 % of 0.5× in every 250 ms host-time window before the sag in sweeps 2 and 3
  (Michael's answer (a), 2026-10-26: M5-06 step 4 is pinned this way).

**Range sends note 43 and nothing else, and changes nothing on the motor.** `tools/fader-sweeps` lists every message
that is not a platter pair or the deck's fader: in each take exactly one Play press (note 0: 23 at 3.368 s, 24 at
1.979 s) and two Range presses (note 43 on the deck's channel: 23 at 46.363 s for 160 ms and 65.640 s for 140 ms; 24 at
26.690 s for 220 ms and 42.336 s for 170 ms), on and off each. No CC, no other note, no LED-state reply. The fader
keeps sending the same 0–16,383 after each press, and each end turns the platter at the same speed in all three
sweeps: deck 1's top 1.49929, 1.49916, 1.49915 (spread 0.01 %) and bottom 0.49983, 0.49953, 0.49976 (0.06 %); deck 2's top
1.49807, 1.49938, 1.49917. This is what Michael saw: no platter difference between Range settings. So on the MK1 the
Range button is a host-side setting (Serato's software range); the motor's range is fixed at ±50 %. Shift+Range is
note 13 (§ Census). Whether a longer press or a press with the motor stopped does anything is UNVERIFIED and not
needed: the motor ignored two presses with it running.

**The motor's lag behind the fader.** The fader's slow sweeps have no true steps, so two measures:

- **Best fit:** the delay `d` for which the centre speed × `motorRatioFromFader(fader at t − d)` best fits the
  platter's 10 ms device windows, over the whole take: **25 ms on deck 1** (rms 0.0017; 0 ms 0.0034, 50 ms 0.0036,
  100 ms 0.0095) and **45 ms on deck 2** (rms 0.0130, most of it the sag; 0 ms 0.0157, 100 ms 0.0163). Deck 2's is
  weakly set: 40–55 ms all fit within 0.0001 (a one-off fit above the centre only gives 35–40 ms). The same fit on
  every estimator update, which is what the state machine compares, gives **35 ms and 55 ms** (rms 0.0015, 0.0129):
  the 1-Euro adds about 10 ms.
- **The steepest sections:** the six steepest 100 ms of each take (at least 3 s apart), from the fader's first
  message: the fader's ratio covers 90 % of its change in 88–96 ms (by construction on a slow ramp: the sections are
  100 ms long), the platter in 102–136 ms on deck 1 (lag 8–46
  ms: 54.82, 59.21, 63.94, 67.86, 71.56, 77.81 s give 8, 18, 37, 28, 34, 46 ms) and 136–226 ms on deck 2 (lag 46, 56
  and 60 ms above the centre at 15.37, 32.84, 49.00 s; 72, 118 and 136 ms below it at 53.84, 39.22, 22.50 s, where the
  sag slows the climb). Each lag includes 4–6 ms of the centred 10 ms window and is not corrected for it
  (`tests/fader-sweeps.test.mjs` reads a 40 ms synthetic lag as 46), so deck 1's are about 3–41 ms.

So the motor follows the fader 20–50 ms behind it above the centre, and up to ~140 ms on deck 2 below it. The
sweeps were slow (≤ 0.074 of ratio per 100 ms); a fast slam of the fader is not in the takes, and the motor's
spin-up (0 → 0.99 in 261–272 ms, § Motor, about 4× per second) bounds how fast a slam can be followed.

**What it means for the switch-over (`FADER_LAG_MS`, `RETARGET_MS`).** With expectedRatio following the fader
(`tools/platter-run <take> [--deck 2] --expected fader:<ms>` counts the takeovers, here the entries to `scratching`,
so 24's `settling` → `scratching` re-entry at 52.64 s counts: § Platter runs counts hand-overs to the platter and
gives 24 at 35 ms 5, not 6; the
`RETARGET_MS` 50 rows and the largest deviation that every update of some 10 ms (`TAKEOVER_MS`) after 5 s keeps are a
one-off `node` read of `runCore` with `faderExpected`, the functions behind that option, pinned in
`tests/platter-fader.test.mjs`):

| Fader read | 23, deck 1: takeovers | largest 10 ms deviation | 24, deck 2: takeovers | with `RETARGET_MS` 50 |
|---|---|---|---|---|
| now | 1 (77.668 s, a slow rise at 0.52×) | 3.79 % | 7 (20.97, 24.11, 35.33, 37.98, 49.09, 52.19, 52.64 s) | 7 |
| 25 ms late | 0 | 2.28 % | 6 | 5 |
| **35 ms late** | **0** | **1.65 %** | 6 | 6 |
| 45 ms late | 0 | 1.01 % | 7 | 7 |
| 50 ms late | 0 | 0.93 % | 7 | 7 |

(`TAKEOVER_TOL` is 3 %, `TAKEOVER_MS` 10.) **The lag is handled by reading the fader late, not by `RETARGET_MS`:**
`RETARGET_MS` keeps only the expectedRatio from before the *last* change, and a moving fader changes it every 6–8 ms,
so 50–300 ms remove a takeover only at 25 ms on deck 2 (6 → 5) and nowhere else, and with the fader read now they
only move deck 1's by 11 ms. **Recommendation, now `DEFAULTS.FADER_LAG_MS` 35** (for the M7 glue; the core doesn't
read it): the estimator-path fit on deck 1, where 23 keeps 1.35 % of margin against the 3 % tolerance; 25 ms keeps
only 0.72 % and a faster move than these slow sweeps would cross it. `RETARGET_MS` stays 0. Deck 2 is not settled
by any delay. Read 25 ms late or later, every takeover is below the centre (expectedRatio 0.50–0.91), each at −3.0
to −3.4 %; read now, one is above it (49.09 s at 1.13×, +3.2 %: lag on a fast fall). Four sit at the bottom (0.50×:
20.97, 37.98, 52.19, 52.64 s at every delay), the rest at 0.69–0.91× on the way down or up, where sag and lag add,
and later reads trade some for others (35 ms: 24.1 s goes, 50.21 s comes; 45–50 ms: 18.5 and 50.2 s come). Hand-free, deck 2 below the centre is under platter control for 15.5–18.3 % of the core's
updates after 5 s (a one-off `node` read). That needs torque HIGH (round 2) or a wider `TAKEOVER_TOL` (a D25
setting), not a lag.

**For Mixxx (D27).** Mixxx plays at `rate_ratio = 1 + rate × rateRange × rate_dir`: 2.5.6's
`common-controller-scripts.js` (the BPM tap, lines 568–572) sets `rate = (ratio − 1) / rateRange × rate_dir`, the
inverse, so the formula is inferred, to be checked in the M6 Mixxx run. A mapping can set `rateRange` (2.5.6's Denon
MC4000 script cycles 0.08, 0.16 and 0.5; Traktor Kontrol S4 MK3's sets 1.0 on a long press, and uses `rate_ratio`
as its motor platters' expected speed, the alternative D27 names). With `rateRange` 0.5, `rate_ratio` equals
`motorRatioFromFader` (to deck 1's 0.05 % and deck 2's 0.2–0.3 % motor trim). D27 *default* records the choice.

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

Written by M5-05 (brief B9). `tools/analyze-platter <take> --deck <the other deck>`:

| Take | Other deck | Pairs | When | CC 6 deltas | Timer per tick | Reading |
|---|---|---|---|---|---|---|
| 23 (deck 1 take) | 2 | 128 | all in the first ms (0.000059–0.000090 s) | +2 ×123, +1 ×2, +3 ×2: net +254 | 1414.9 | start backlog: deck 2 spinning at speed (0.997×) |
| 24 (deck 2 take) | 1 | 128 | first ms (0.000061–0.000113 s) | +2 ×82, +1 ×22, +3 ×23: net +255 | 1406.3 | start backlog: deck 1 at speed (1.003×) |
| 25 | 2 | 64 | first ms (0.000087 s) | +2 ×63: net +126 | 1416.0 | start backlog: deck 2 at speed (0.997×) |
| 26 (strip) | 1 | 1 | 17.257 s | none (a single pair) | — | one tick event, mid-take |

(Pairs are CC 6 messages, each with its pitch bend. The timer per tick is analyze-platter's net timer over net
ticks; 1411.2 is ratio 1.)

- **None of them is creep.** The three big ones are the start backlogs of their takes (256, 256 and 128 messages,
  § Platter format): what the One held while no one read its port, and the other deck was still turning at motor speed when they were sent
  (timestamps about 2,826 counts per 2 ticks). They say nothing about the take itself. 26's one pair, mid-take, is a
  lone deck 1 message while Michael used the strip (a lone pair has no delta, so how far it moved is unknown): a bump
  of the deck, not a drift. Michael saw
  no deck 1 creep, and no take shows any.
- **For M7:** when Mixxx opens the port it may get up to about 260 messages (259 in 31) of buffered motion in the first ms (§ Platter
  format, start backlog), including the other deck's. The core then reads a deck as `scratching` for up to 0.3 s
  before any press (M5-02 on 21). A deck that isn't playing must not move its track on that burst: M7 should ignore
  platter messages for the first few ms after the port opens, or reset the decoder after the first heartbeat.
  `MOVE_RATIO` alone doesn't stop it, since the backlog reads at speed.

## Platter runs

Written by M5-08 (spec §5 M5 open question 6). Every platter take through the whole core (decoder → estimator →
state machine, a heartbeat every 20 ms) with **`tools/platter-run-all`** (new): one line per take with the
arguments, the glitch count, the takeovers (`to platter`: control from the clock to the platter), the decoder's
counts and the states in order, and a last line `24 takes: 0 control flips under 20 ms`. Each row re-runs alone as
`tools/platter-run captures/2026-10-23-census/<take> <arguments>`; the table of arguments is
`tools/lib/platter-run-all.mjs` (`tests/platter-run-all.test.mjs` re-runs 15, 24 and 29 alone and checks they give the same states). A
**glitch** is a control flip (clock ↔ platter) that flips back within 20 ms. Times are seconds of the take; "Play"
is a note 0 press on the deck's channel (§ Motor).

How the arguments were chosen:
- `--deck` is the take's deck (25 and 26 are deck 1's: Play on ch 1, the strip). The other deck's pairs in 23–26
  are start backlogs (§ Other deck's stray pairs) and are not run.
- `--expected` (expectedRatio: the speed the untouched platter should turn at) is left to Play's presses unless the
  take needs more. **17, 18, 19, 31, 32, 33 begin with the motor already running** (no press starts it; 31's
  on/off at 0.000 s is from before the port opened, § Not data), so they start at 1. 19 and 33 then drop to 0 at
  their stop press (7.042559 s and 8.912328 s, the note-ons in `tools/take-events <take> --no-platter`).
  **15 and 17 ran with deck 1's reverse pad on**, so the motor turns at −1: `--expected` takes a negative ratio
  and the state machine mirrors itself for it (**D29 *default***, new; before it, 15 read as `scratching` then
  `backspin` under platter control from 2.781 s to the end, 62.2 s). 23 and 24 follow the pitch fader 35 ms late (`--expected fader:35`, D27 and
  `FADER_LAG_MS`), as the M7 glue will.

| Take | What Michael did | Arguments | States (`tools/platter-run-all`) | Glitches |
|---|---|---|---|---|
| 07 | deck 1 by hand, slow, forward then back | `--deck 1` | stopped; scratching forward 3.045–16.180 (+0.055 at entry); stopped; scratching back 25.224–32.900; stopped | 0 |
| 08 | deck 1 by hand, fast | `--deck 1` | stopped; scratching forward 1.167–2.918 (+0.141); stopped; back 3.349–5.000; stopped | 0 |
| 09 | deck 1, ten turns mark to mark, steadied onto the mark | `--deck 1` | stopped; scratching 3.858–17.920 (the ten turns); stopped; two small moves 18.387–18.840 (+) and 18.994–19.680 (−), the steadying; stopped | 0 |
| 10 | five taps on deck 1's record, motor off | `--deck 1` | stopped throughout (6 samples, five −1 tick moves, each a saturation marker: none past `MOVE_RATIO`) | 0 |
| 11 | deck 1 by hand with Shift held | `--deck 1` | four short turns, each stopped between: back 6.162, forward 8.160, forward 10.210, back 13.600; stopped from 14.128 | 0 |
| 12 | deck 2 by hand, slow | `--deck 2` | stopped; scratching forward 4.468–10.208 (+0.100); stopped; back 12.980–17.425; stopped | 0 |
| 13 | deck 2, ten turns | `--deck 2` | stopped; scratching 4.094–20.168 (one run, the ten turns); stopped | 0 |
| 14 | five taps on deck 2's record | `--deck 2` | stopped throughout (3 samples, two +1 tick moves) | 0 |
| 15 | deck 1 motor on, 33, 60 s (reverse pad on) | `--deck 1 --expected 0:0,1.773677:-1` | start backlog scratching 0.020–0.320 (−0.827, before Play); stopped; Play 1.774; motor_at_speed from 2.415 (−1.004) to the end at 65.000 | 0 |
| 17 | deck 1 motor on, record held still (reverse on) | `--deck 1 --expected 0:-1` | motor_at_speed 0.154 (−1.000); grabbed 2.670 → held 2.817–7.811; released → settling 7.848; motor_at_speed 8.634 to the end | 0 |
| 18 | deck 1 motor on, backspin (reverse off) | `--deck 1 --expected 0:1` | motor_at_speed 0.155; grabbed 2.634, held 2.710, pulled back 2.757 → **backspin 2.778–4.202**; scratching; held 4.620; released 4.708 → settling 4.744; motor_at_speed 5.339 | 0 |
| 19 | deck 1 running, stopped by Play, Stop Time min | `--deck 1 --expected 0:1,7.042559:0` | motor_at_speed 0.154; Play 7.043 → scratching (the spin-down under the platter, T8) → **stopped 8.040** to the end | 0 |
| 20 | deck 1 Play, run, Play, Stop Time max | `--deck 1` | Play 2.226; motor_at_speed 2.647; Play 11.680 → scratching (spin-down) → **stopped 18.786** | 0 |
| 21 | deck 2 motor on, 33, 60 s | `--deck 2` | start backlog scratching 0.020–0.320 (+0.861); stopped; Play 2.103; motor_at_speed from 2.526 to the end at 65.000 | 0 |
| 23 | deck 1 pitch fader, three sweeps, Range between | `--deck 1 --expected fader:35` | Play 3.368; motor_at_speed from 3.779 to the end at 83.354, through every sweep: **0 takeovers** | 0 |
| 24 | deck 2 pitch fader, the same | `--deck 2 --expected fader:35` | Play 1.979; motor_at_speed 2.393; **5 takeovers**, each at the fader's slow end and back at speed: 20.967–23.311, 35.213–36.988, 37.977–39.993, 50.206–51.088, 52.190–54.377 (settling ↔ scratching once inside it, 52.504–52.639) | 0 |
| 25 | Shift+Slip and the torque switch, motors stopped; deck 1 played once | `--deck 1` | stopped to Play 24.855; motor_at_speed 25.270; Play 39.780 → scratching (spin-down) → **stopped 43.180** to the end | 0 |
| 26 | strip search | `--deck 1` | stopped throughout (one stray deck 1 pair at 17.257) | 0 |
| 29 | deck 2 by hand, fast | `--deck 2` | stopped; scratching forward 1.368–3.280 (+0.428); stopped; back 3.501–5.420; stopped | 0 |
| 30 | deck 2 by hand with Shift held | `--deck 2` | three short turns: back 2.774–4.622, forward 7.299–9.302, back 10.133–12.301; stopped | 0 |
| 31 | deck 2 motor on, record held still | `--deck 2 --expected 0:1` | motor_at_speed 0.154; grabbed 3.842 → held 4.017–9.228; released → settling 9.275; motor_at_speed 9.592 | 0 |
| 32 | deck 2 motor on, backspin | `--deck 2 --expected 0:1` | motor_at_speed 0.154; grabbed 1.695 → **backspin 1.845–3.139**; scratching; held 3.381; released 3.389 → settling 3.443; motor_at_speed 3.593 | 0 |
| 33 | deck 2 running, stopped by Play, Stop Time min | `--deck 2 --expected 0:1,8.912328:0` | motor_at_speed 0.154; Play 8.912 → scratching (spin-down) → **stopped 9.583** | 0 |
| 34 | deck 2 Play, run, Play, Stop Time max | `--deck 2` | Play 1.778; motor_at_speed 2.194; Play 15.610 → scratching (spin-down) → **stopped 22.238** | 0 |

16 and 22 are not data (§ Not data). Pinned in `tests/platter-run.test.mjs` with the same arguments: 18 and 32
reach `backspin` (after `scratching`) and end at speed; 17 and 31 reach `held` with expectedRatio −1/+1 and go
through exactly stopped → motor_at_speed → scratching → held → scratching → settling → motor_at_speed; 19, 20, 33
and 34 end in `stopped` with expectedRatio 0; 15 (at −1) and 21 hold `motor_at_speed` on every update from entry
(≤ 3 s) to the end, over 60 s, with no control flip; 25 runs stopped → motor_at_speed → scratching → stopped.

What this says:
- **The glitch count is 0 on every take**, so no constant changes for it and no round 2 test is needed for it.
  Each takeover in the table is a real event (a hand on the record, a stop press, a fader at deck 2's slow end, the
  start backlog) and lasts 50 ms or more.
- **Every timeline is what Michael played** (README notes and § Motor): hand turns read as scratching in the
  direction turned with stopped between, the ten turns as one run (13) or the run plus the steadying (09), the taps
  as nothing, every grab, hold, backspin, release and stop where the take has it.
- **24's five takeovers are deck 2's slow-end sag** (§ Pitch fader and Range: 0.464–0.496× at value 0, 2.8–3.1 %
  slow in the bottom quarter): the hybrid hands deck 2 to the platter while the fader sits low and gives it back
  once the fader comes up. The music follows the platter there, so the deck stays in time with the record; the
  cost is the platter's jitter instead of the clock. 23 (deck 1) has none. D27's question stands.
- **A stop press hands the deck to the platter for the spin-down** (T8: expectedRatio 0 while the platter still
  turns): 19 0.997 s, 20 7.106 s, 25 3.400 s, 33 0.671 s, 34 6.628 s, then `stopped`. That is the plan's T8 and
  M7's choice (spec T8), not a glitch.
- **The start backlog** (15, 21: `scratching` for 0.30 s before any press) is the One's buffered motion from before
  the port opened (§ Platter format); M7 must not let it move a stopped deck (§ Other deck's stray pairs).
- Decoder counts per take (the `|` fields): 0 timer unwrap errors everywhere; `untrusted` 1 in 15 and 21 (the gap
  after the start backlog, 1.8 s and 2.1 s), 0 elsewhere; mis-timed markers 1 in 08 and 2 in 15 (D28), 0
  elsewhere.

**WRAP_JUMP 1.8 (M4-08 review #1) on the fast takes.** The decoder now keeps two stats (M5-08): `maxShrink`, the
largest shrink of the per-tick device interval from one timed delta to the next, and `maxGapShrink`, the largest
after a host gap of 2.9 ms or more, the only ones the wrap check judges; `tools/platter-run-all` prints both as
`shrink …x, after a gap …x`.

| Take | Unwrap errors | Wrap check fired (`untrusted`) | Largest shrink | Largest after a ≥ 2.9 ms gap |
|---|---|---|---|---|
| 08 (deck 1 fast) | 0 | 0 | 1.40× (1.177 s) | 1.29× (1.160 s) |
| 29 (deck 2 fast) | 0 | 0 | 2.63× (1.359 s) | 1.34× (4.968 s) |
| every platter take | 0 | 0 (the 2 untrusted are host gaps over 20 ms) | 21.44× (17, inside the start backlog at 0.0003 s); 2.63× (29) outside the first 1.2 ms | 1.48× (32 at 3.387 s) |

So **WRAP_JUMP 1.8 stands**: no shrink the check judges comes within 0.32 of it, and the fast scratches that shrink
the interval further (29's 2.63×, 31's 2.44× on the release from the hold at 9.235 s) all come under 2.9 ms apart,
where the check doesn't apply. The large shrinks of 17 (21.44×), 19 (11.73×), 31 (7.51×), 32 (5.31×) and 18
(3.76×) are all in the first 1.2 ms, the start backlog. Pinned in `tests/platter-decoder.test.mjs` ("M5-08: …").
A real wrap behind lost messages stays UNVERIFIED: no take lost one (M7).

## Not data

Takes 16 and 22 (the MK1 has no 33/45 switch; Michael's notes). Also (M5-05): the note messages inside a take's
start backlog (17: `off ch 1 0`; 21: `off ch 2 0`; 31: Play on and off 17 µs apart; 15: `off ch 5 10`) are presses
from before the port opened, not events of the take; `platter-run`'s default expectedRatio counts 31's as a press,
which happens to match a motor already running. 17, 18, 19, 32 and 33 begin with the motor already running and no
press: their runs need `--expected`.

## What M5 could not answer

M5-09 collects these. From M5-03: the MK1's printed pad-mode names; the FX1–FX6 buttons (no press message); the
FX section with Shift; which ch 15 knob is CC 35 and which 36; the trim/EQ order of CC 22–25; the deck 1 library
encoder with Shift; the power-on state CCs with no census row; whether the strip sends 0 on a lift; whether the
headphone cue buttons (note 27) latch as a pair. From M5-06: which physical end of the pitch fader is 16,383 (the fast
end); the motor's lag on a fast fader move (23/24 are slow sweeps); whether deck 2's slow-end sag goes away at torque
HIGH (round 2 item 14 in the plan).
