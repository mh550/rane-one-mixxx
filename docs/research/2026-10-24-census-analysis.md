# The 2026-10-23 capture session, analysed (M5)

- **Captures:** `captures/2026-10-23-census/` (34 takes, Michael's per-take notes in its `README.md`). Setup for the
  whole session: Stop Time at 12 o'clock on both decks, motor torque LOW. Every take name below is a file in that
  directory.
- **Plan:** `docs/plans/2026-10-24-M5-truth.md` (questions → takes → commands). Every number names the take and the
  command that printed it, so it can be re-run. `t` is seconds into the take (`t_us / 1e6`).
- **Status:** facts about one unit on one evening. Where a take can't settle something it says UNVERIFIED and why;
  where it contradicts `2026-10-19-prior-art.md` or the MK2 djay map, the capture wins.
- **Written by:** M5-03 (Census, Power-on dump, Strip search), M5-04 (Platter format). The other sections are filled by the feature named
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
one-off `node` read; `--markers` gives the −1s: 54, 35, and 11 in 11). 09's first message after the backlog is at 3.731 s. Takes 12 and 13 have none. 128 and
256 might be a buffer limit; if so, a backlog holds only part of what was sent (UNVERIFIED). For M5-05 and M5-08:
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
