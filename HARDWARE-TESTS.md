# Hardware tests: the capture session

One session, about 30 minutes at the Rane One. It records what the One sends (the real protocol, spec §6); everything
later in the build depends on it.

**Nothing is sent to the controller during the session.** Only `tools/capture` runs, and it opens the MIDI port
read-only. `~/.rane-armed` is not needed (it is only for sending).

Run everything from the repo checkout, on the run branch `harness/rane-one-mixxx-2026-10-19`.

## Before you start

About 5 minutes.

- Tape a mark on each platter's edge and one on the chassis next to it.
- Motor off on both decks; both platters standing still.
- Known positions (the session asks you to write them down in its setup note):
  - channel faders down, crossfader centre
  - EQ, gain and filter knobs at 12 o'clock
  - pitch faders at centre (the detent), 33 selected
  - note where the Stop Time knob and the rear torque switch are
- Source selectors on USB.
- Mixxx, Serato and anything else that uses the One closed (the port is exclusive; `tools/capture` exits 5 if it is held).
- The One plugged in and powered on, except for step 1, which asks you to power it off first.
- The checkout on branch `harness/rane-one-mixxx-2026-10-19`: `git branch --show-current`.

## Run

1. Dry run, no hardware involved. It shows the 7 groups, 24.75 min, and the optional extras:

   ```
   tools/capture-session --list
   ```

2. A 5 s check with the One on and Mixxx closed. Wiggle one knob while it runs. The summary on stderr should show
   messages; `cc` lines are in the file. Exit 5 means another program holds the port: close it. Exit 4 means the
   One is not listed (`amidi -l`).

   ```
   tools/capture --port 'Rane ONE MIDI 1' --seconds 5 --out /tmp/check.jsonl
   ```

3. The full session:

   ```
   tools/capture-session --label census
   ```

   It writes `captures/<date>-census/` (one `<nn>-<step>.jsonl` per step, plus a `README.md`). Keys, each followed
   by Enter:

   | When | Key |
   |------|-----|
   | at a step | Enter starts the recording; `s` skips the step (it asks for a note) |
   | while recording | Enter stops it (timed steps stop by themselves, with a bell) |
   | after a recording | Enter keeps the take; `r` records it again; then a one-line note (an empty take needs `k`) |
   | after a failure | Enter tries again; `s` skips; `k` keeps what it recorded as a partial take |
   | Ctrl-C | stops; a recording in progress is kept unreviewed and `--resume` offers it for review |

   If the tool stops part-way (Ctrl-C, a crash, the terminal closing), continue where it left off:

   ```
   tools/capture-session --label census --resume
   ```

   For the other options: `tools/capture-session --help`.

### Fallback if `tools/capture` itself fails

Use ALSA's recorder, then convert. Find the sequencer client first (the number changes on replug; always go by name):

```
arecordmidi -l
mkdir -p captures/<date>-census
arecordmidi -p 'Rane ONE' -b 60 -t 1000 captures/<date>-census/<nn>-<step>.mid
```

Stop it with Ctrl-C after the step, then:

```
tools/capture-convert captures/<date>-census/<nn>-<step>.mid
```

(`tools/capture-convert --help` for `--out`, `--force`.) Use the step names from `tools/capture-session --list`, and
write the README line for each step by hand. `arecordmidi` also only reads.

## Time needed

From `tools/capture-session --list`:

| Group | Recordings | Minutes |
|-------|-----------:|--------:|
| §6.1 Power-on dump | 1 | 1.00 |
| §6.2 Census | 5 | 10.30 |
| §6.3 Platter, motor off, by hand | 8 | 3.75 |
| §6.4 Platter, motor on | 8 | 6.75 |
| §6.5 Pitch fader with the motor on | 2 | 1.20 |
| §6.6 Shift+Slip and the motor | 1 | 1.00 |
| §6.7 Strip search / needle drop | 1 | 0.75 |
| **Total (26 recordings)** | | **24.75** |

Plus about 5 minutes of setup that is not a step, so under 30 minutes in all. After §6.7 the tool offers 8 optional
extras (4.40 min: Shift pads in modes 2–8, and deck 2's fast/alt turns, hold, backspin and both stops). Press `s` on
each to skip them; skipping them loses nothing the build needs.

## Commit

The capture is about 100 MB of JSONL, roughly 12 MB once git packs it. Check what you have, then commit:

```
ls captures/<date>-census | wc -l
git add captures/<date>-census
git commit -m "captures: <date>-census (capture session, <n> steps, <skipped> skipped)"
git push -u origin harness/rane-one-mixxx-2026-10-19
```

`<n>` is the number of `.jsonl` files kept, `<skipped>` the number of steps you skipped (the README lists them). Any
leftover `*.jsonl.part` file is an unreviewed take: resume and keep or redo it, or delete it, before adding.

To undo before committing: delete `captures/<date>-census/`. Nothing else changes.

## Report back

In `.harness/runs/rane-one-mixxx-2026-10-19/INBOX.md`, on the run branch, under `## Answers`, write:

- the session directory (`captures/<date>-census`)
- which steps were redone or skipped, and why
- the things only eyes can tell:
  - did the platter speed follow the pitch fader (§6.5)?
  - what did Shift+Slip and the rear torque switch do (§6.6)?
  - is there a strip search or needle drop (§6.7)?
  - did the ten turns by hand end on the mark (§6.3)?
- anything odd: a step that felt wrong, a bell that didn't ring, a control that sent nothing

## Round 2

The gaps M5 found in the 2026-10-23 census (`docs/plans/2026-10-24-M5-truth.md` § Hardware round 2 candidates,
`docs/research/2026-10-24-census-analysis.md` § What M5 could not answer). **About 14 minutes** with the optional
steps left out (the table at the end adds them up). Nothing is sent to the One: only `tools/capture` runs, read-only.

**Why by hand.** `tools/capture-session` walks a fixed list of 34 recordings (`tools/capture-session --list`: §6.1
power-on to §6.7 strip search, plus the 8 extras) and has no option for another list, so none of these steps can be
added to it. Each step is one `tools/capture --port 'Rane ONE MIDI 1' --seconds N --out <file>`. Mixxx, Serato and
everything else that uses the One closed (exit 5 means something holds the port).

Setup (1 min), once. The same as the census, except for what a step says: Stop Time at 12 o'clock on both decks,
torque switch LOW, pitch faders at the centre detent, motors stopped, Shift not held.

```
D=captures/$(date +%F)-round2
mkdir -p $D
rec() { tools/capture --port 'Rane ONE MIDI 1' --seconds "$2" --out "$D/$1.jsonl"; }
```

`rec <name> <seconds>` starts at once and stops by itself; start it, then do the step. Say the step's timings out
loud or watch a clock: every action below has a second count from the start of the recording, so the take itself
carries the time. If a step goes wrong, `rm "$D/<name>.jsonl"` and run it again. Also take **one photo of each
deck's section and of the front panel** now (no recording; the deck/layer buttons question, and the contour
section's printed names).

| # | Command | Do (seconds from the start) | Answers | Min |
|--:|---------|-----------------------------|---------|----:|
| 1 | `rec 01-fx-shift 60` | Hold **Shift** the whole time. 0–10 s: both FX paddles up and down (lever; it locks up). 10–30 s: FX1–FX6, one press each, 3 s apart. 30–40 s: the depth knob end to end. 40–50 s: the endless beat knob, a full turn each way. 50–58 s: Tap three times. | FX section with Shift (take 02 had none) | 1.2 |
| 2 | `rec 02-play-d1 36` then `rec 03-play-d2 36` | Per deck, the motor starts at the first press: at 3 s press **Play**, hold 1 s, release; at 10 s **Shift+Play**, hold 1 s, release; at 20 s Play once more (stops it). At 24 s hold the **record** still with one hand; at 25 s press Play with the other; keep holding to 28 s, then let go (the motor spins up); at 32 s Play (stops). | Play and Shift+Play in a census-style take (03/05 omitted Play); a record held through a Play press (no census take did it: T5a/T6) | 1.5 |
| 3 | `rec 04-contour 60` | Motors stopped. 0–15 s deck 1 slow–fast knob from one end to the other, slowly; 15–30 s deck 2 the same; 30–36 s deck 1 reverse switch on, wait 3 s, off; 40–46 s deck 2 the same. Say (write down) the printed names of both knob ends and both switch positions. | The deck contour section (never touched) | 1.2 |
| 4 | `rec 05-revpad-d1 30` then `rec 06-revpad-d2 30` | Per deck: 2 s Play (motor runs); 8 s the **reverse pad** (the deck pad that reversed deck 1 before take 18), 5 s, again at 14 s to turn it off; 22 s Play (stops). Deck 2: the same pad on deck 2. | Does the reverse pad send MIDI, and which message (take 15 started with `off ch5 10`) | 1.3 |
| 5 | `rec 07-taps-d1 50` then `rec 08-taps-d2 50` | Motor off. Per deck: **five taps on the vinyl top** at 5, 10, 15, 20 and 25 s; then **five taps on the platter edge** (the metal, not the record) at 29, 34, 39, 44 and 49 s. One finger, a clean tap, lift at once. | Is there any touch message (10/14: none, vinyl top only) | 2.0 |
| 6 | `rec 09-torque-high-d1 45` | Flip the rear **torque switch to HIGH** (expect `cc ch15 96 127`), wait. Deck 1: 3 s Play; 23 s hold the **record** still (not the platter) for 5 s, release at 28 s; 40 s Play (stops). | Torque HIGH: spin-up, hold and spin-down (never captured); the hold pattern at HIGH | 1.1 |
| 7 | `rec 10-torque-high-d2 70` | Still HIGH. Deck 2: 3 s Play; 15 s pitch fader to the **bottom**, leave it 10 s, back to the centre by 30 s; 35 s hold the **platter edge** (not the record) for 5 s, release at 40 s; 60 s Play (stops). Then flip the torque switch back to **LOW**. | HIGH on deck 2, deck 2's sag at the fader's bottom, the platter edge held with the motor on | 1.5 |
| 8 | `rec 11-fader-slam-d1 30` | Torque LOW. Deck 1: 2 s Play; at 5 s fader slowly to the **top** end and say "top" (note which end, the labelled `+` or `-`, is up); at 10 s slam centre → top → bottom → centre, each move in under 1 s (by 14 s); 25 s Play (stops). | Which physical end is the fast one; the motor's lag on a fast fader move (23/24 were slow sweeps) | 0.7 |
| 9 | no recording | Print the rows the controls table is unsure of, and compare them with the panel's printed names: `awk -F, '$NF=="unknown" \|\| $NF=="mk2"' reference/rane-one-mk1-controls.csv \| cut -d, -f1-4` (84 rows: 12 `unknown`, 72 `mk2`). Mark every row whose name does not match the printed one, and for the 12 `unknown` rows write the printed name (the trim/EQ order of CC 22–25; which of the two front-panel knobs is CC 35 and which is CC 36; whether the two headphone cue buttons latch). Round 3 below then presses each of these controls once, so the name you wrote can be matched to a message. | Every `unknown` or `mk2` row of `reference/rane-one-mk1-controls.csv`, by name | 3.0 |

Each **Min** includes about 10 s to start the step. The nine steps add up to 13.5 min; with the 1 min setup the round
is **14.5 min**.

**Optional, not counted** (skip them if tired; each answers one thing the table leaves open):

- 10. Replug: with the pitch fader of deck 1 well off-centre, unplug the One's USB, plug it in, and
  `tools/capture --port 'Rane ONE MIDI 1' --wait 30 --seconds 20 --out $D/12-replug.jsonl` instead of `rec`. Does the
  One report the fader before it moves (23/24 got nothing until it moved)? About 1 min.
- 11. `rec 13-motor-off-mode 45`: Shift+Slip on deck 1 with the motor stopped (3 s), Play (8 s: does the platter stay
  still, is note 0 still sent), turn the platter by hand a quarter turn (15 s), Play again (25 s), Shift+Slip again
  (35 s). Take 25 never pressed Play in the mode. About 1 min.
- 12. Deck 2's untouched motor: Play, 60 s, torque LOW, pitch centre (`rec 14-sag-d2 70`): does it sag again, down to
  0.9755 as in take 21? If it does, swap the records/slipmats between the decks and repeat. About 1.5 min.
- 13. `rec 15-fx-motors 40`: depth knob at about 3 o'clock, Play on both decks (3 s; both motors run), then deck 1's
  FX paddle up and down at 10, 15, 20 and 25 s, deck 2's at 12, 17, 22 and 27 s; Play on both at 35 s. Does a
  platter message (CC 6, pitch bend) ever come between the depth 0 and the FX burst at a paddle-on (D32's held
  zero, M6-06; 02 had the motors off)? About 1 min.

Not in round 2: 45 rpm (the MK1 has no hardware switch; Serato sets it, D26) and anything that sends to the One.

### After round 2: commit and report

```
ls $D | wc -l
git add $D
git commit -m "captures: $(date +%F)-round2 (<n> takes)"
git push -u origin harness/rane-one-mixxx-2026-10-24
```

In `.harness/runs/rane-one-mixxx-2026-10-24/INBOX.md`, under `## Answers`, write: the session directory; which steps
were skipped or redone, and why; and what only you can tell: (1) the printed names of the deck contour section and
which end of each knob/switch you moved (step 3); (2) the reverse pad's name and where it is (step 4); (3) which pitch
fader end is "top" and whether it is the `+` end (step 8); (4) the mismatching and `unknown` rows from step 9; (5)
whether the One has any deck/layer buttons (photos); (6) what the platter did at torque HIGH compared with LOW (feel and
sound: faster spin-up? harder to hold?); (7) anything odd.

## Round 3

Every control that `docs/mapping-reference.md` marks `UNVERIFIED` (the 84 `mk2`/`unknown` rows of
`reference/rane-one-mk1-controls.csv`, which M6 mapped by the MK2's names or by guess), pressed once so each gets a
capture of its own. It is a separate list because Round 2 already fills its 15 minutes: do it after Round 2, or
instead of Round 2 step 9. **About 10 minutes** (the table at the end). Read-only, nothing is sent to the One.

Setup is Round 2's (`D`, `rec`; Mixxx closed; motors stopped; torque LOW; faders at the centre detent; Shift not held).
`rec <name> <seconds>` starts at once. In each take, do **item *k* at *k* × 3 s** from the start: one clean press and
release (or one slow turn / short move for knobs, faders and the encoder), then hands off. Write down the printed name
of each control as you go if it differs from the one given: the take's time says which message it was.

**R3-1: `rec 20-r3-deck1 110`** (deck 1). Items in order:

1. Cue · 2. Shift+Cue · 3. Sync · 4. Shift+Sync · 5. Load · 6. Shift+Load · 7. Back · 8. Shift+Back ·
9. library encoder, one notch clockwise · 10. the same, counter-clockwise · 11. Shift+encoder, one notch clockwise ·
12. pitch bend + · 13. Shift+pitch bend + · 14. pitch bend − · 15. Shift+pitch bend − · 16. Reverse pad ·
17. Shift+Reverse · 18. pad parameter ◂ · 19. pad parameter ▸ · 20. Shift+◂ · 21. Shift+▸ · 22. loop halve ·
23. loop double · 24. Shift+loop halve · 25. Shift+loop double · 26. auto loop · 27. Shift+auto loop ·
28. pad mode Hot Cue · 29. Roll · 30. Sampler · 31. Stems · 32. Saved Loop · 33. Shift+Hot Cue · 34. Shift+Stems ·
35. Shift+Roll · 36. Shift+Sampler (never pressed in the census) · 37. Shift+Saved Loop.

**R3-2: `rec 21-r3-deck2 110`**: the same 37 items on deck 2.

**R3-3: `rec 22-r3-mixer 75`**: items in order, each moved from the middle to one end and back.

1. Channel 1 trim · 2. EQ high · 3. EQ mid · 4. EQ low · 5. filter · 6. headphone cue (press, press again) ·
7. channel fader · 8–14. the same seven on channel 2 · 15. crossfader · 16. the front-panel knob on the left ·
17. the front-panel knob on the right (say which printed names these are) · 18. FX depth knob · 19. FX Tap ·
20. FX1 · 21. FX2 · 22. FX3 · 23. FX4 · 24. FX5 · 25. FX6. For 20–25 press the button itself, not a paddle:
round 2 step 1's take 02 only saw them reported with a paddle change; this answers whether they send anything alone.

| Take | Seconds | Min (with ~10 s to start) |
|---|--:|--:|
| R3-1 | 110 | 2.0 |
| R3-2 | 110 | 2.0 |
| R3-3 | 75 | 1.5 |
| Writing down printed names | | 3.0 |
| Setup, once | | 1.0 |

The total is **9.5 min**, under 15. Commit the takes as Round 2's "After" section says, and answer in `INBOX.md` with:
the printed names that differ from `docs/mapping-reference.md`, and any item that sent nothing.
