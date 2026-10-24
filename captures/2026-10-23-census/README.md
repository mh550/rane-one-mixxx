# Capture session 2026-10-23-census

Recorded with `tools/capture-session` (spec §6; docs/plans/2026-10-19-M2-capture-replay.md). Nothing was sent to the One.

- Date: 2026-10-23
- Tool: tools/capture-session at b719ebd
- Port: Rane ONE MIDI 1 = hw:2,0,0
- Setup: 'stop time' at the 12 o'clock position (in the middle of the range) on box decks. Motor Torque is set to 'Low' (the other toggle option is 'High' and it's a binary choice). Both platters point to 12 o'clock.

## Steps

- `01-power-on.jsonl` · §6.1 Power-on dump · 193 messages, 10.0 s · note: -
- `02-census-mixer.jsonl` · §6.2 Census, mixer and FX · 5415 messages, 205.8 s · note: The effects are applied to the decks with 'paddles'-- each has a gradient-based increasing effect as you pull the paddle down more. setting the paddle 'up' locks it in place mechanically and keeps the effect on, until you toggle it back. The effects buttons are applied with the FX1 through FX6 buttons-- I toggled through each one at a time, and then i pressed combinations of them at the same time-- which actits at the same time. The magnitude of the effect is controlled with a knob above them, and there's a free-spinning 'beat' knob in the same area. There's also a 'tap' button related to the FX, which I pressed but I don't know what it does. I did forget to do these while holding shift though-- so maybe we need to go through that again later.
- `03-census-d1-controls.jsonl` · §6.2 Census, deck 1 controls · 6592 messages, 164.6 s · note: i don't know what the deck switch /layer buttons are. but i ran through the est.
- `04-census-d1-pads.jsonl` · §6.2 Census, deck 1 pads · 174 messages, 74.4 s · note: -
- `05-census-d2-controls.jsonl` · §6.2 Census, deck 2 controls · 6734 messages, 114.4 s · note: note: in both deck 1 and deck 2, I omitted the play button from my recordingg.[1;5D[1;5D[1;5D[1;5D[1;5D
- `06-census-d2-pads.jsonl` · §6.2 Census, deck 2 pads · 190 messages, 75.6 s · note: -
- `07-hand-d1-slow.jsonl` · §6.3 Platter by hand, slow turns, deck 1 · 14854 messages, 45.7 s · note: -
- `08-hand-d1-fast.jsonl` · §6.3 Platter by hand, fast turns, deck 1 · 4662 messages, 6.9 s · note: -
- `09-hand-d1-ten.jsonl` · §6.3 Platter by hand, ten turns, deck 1 · 25566 messages, 32.7 s · note: I steadied the platter at the end, until it exactly aligned with the chassis mark. THe final position is the true spot that aligned.
- `10-hand-d1-touch.jsonl` · §6.3 Platter top, touch and release, deck 1 · 12 messages, 8.7 s · note: i don't know what this was supposed to do. I just tapped the 'vinyl' disc 5 times.
- `11-hand-d1-alt.jsonl` · §6.3 Platter in other jog modes, deck 1 · 3280 messages, 25.2 s · note: no jog mode i know of, so i didn't do that. There is a deck couter area of the controls, though, which I did not touch. It has a knob with a minimum of 'slow' and a maximum value of 'fast', and deck 1 reverse (off(current setting)/on), and deck 2 reverse (off(current setting)/on).
- `12-hand-d2-slow.jsonl` · §6.3 Platter by hand, slow turns, deck 2 · 13262 messages, 22.8 s · note: -
- `13-hand-d2-ten.jsonl` · §6.3 Platter by hand, ten turns, deck 2 · 26320 messages, 26.3 s · note: -
- `14-hand-d2-touch.jsonl` · §6.3 Platter top, touch and release, deck 2 · 6 messages, 10.7 s · note: same note as the other touch platter one for deck 1.
- `15-motor-d1-33.jsonl` · §6.4 Motor on at 33, deck 1 · 126224 messages, 65.0 s · note: -
- `16-motor-d1-45.jsonl` · §6.4 Motor on, 33 to 45 and back, deck 1 · 128 messages, 1.6 s · note: This waS not a real take. This is the Rane One mk1, which doesn't have a hardware-level 33/45 rpm motor speed toggle. It is selected on the software level, in the settings on serato.
- `17-motor-d1-hold.jsonl` · §6.4 Motor on, record held still, deck 1 · 18888 messages, 14.3 s · note: -
- `18-motor-d1-backspin.jsonl` · §6.4 Motor on, backspin, deck 1 · 13066 messages, 6.8 s · note: note: on this test I realized 'reverse' was on for this deck. So every prior test with this deck's platter had the motor running on 'reverse'. This was set not from the deck contour setting, as the switch was 'off'. This was set from the pad on the deck which toggles reverse. I disabled it, and then ran the test with the capture results you see for this one.
- `19-motor-d1-stop-min.jsonl` · §6.4 Motor stop, Stop Time at minimum, deck 1 · 14709 messages, 10.7 s · note: -
- `20-motor-d1-stop-max.jsonl` · §6.4 Motor stop, Stop Time at maximum, deck 1 · 29385 messages, 34.4 s · note: -
- `21-motor-d2-33.jsonl` · §6.4 Motor on at 33, deck 2 · 125702 messages, 65.0 s · note: -
- `22-motor-d2-45.jsonl` · §6.4 Motor on, 33 to 45 and back, deck 2 · 2188 messages, 1.0 s · note: again, this was skipped for the same reason as deck 1.
- `23-pitch-d1.jsonl` · §6.5 Pitch fader, deck 1 · 164656 messages, 83.4 s · note: Platter speed changes with the fader. I also did this 3x, pressing the 'range' button in between runs. In serato DJ, pressing the range button changes the range of the fader, from at least 3 different ranges. So I tried to replicate this, but I don't know if I saw a difference between the platter speeds between each range button press-- so maybe that range is controlled at the software level.
- `24-pitch-d2.jsonl` · §6.5 Pitch fader, deck 2 · 115912 messages, 57.5 s · note: did the same procedure as I did with deck 1, with pressing the range button in between each run, doing the pitch fader run 3x.
- `25-motor-toggle.jsonl` · §6.6 Shift+Slip motor toggle and torque switch · 34416 messages, 54.7 s · note: no platter changes. but torque isn't something you see while the platter is still moving, so our test wouldn't visually show a torque change.
- `26-strip.jsonl` · §6.7 Strip search · 11580 messages, 51.0 s · note: -
- `27-census-d1-pads-shift.jsonl` · §6.2 Census, deck 1 pads with Shift in the other modes (extra) · 80 messages, 34.2 s · note: -
- `28-census-d2-pads-shift.jsonl` · §6.2 Census, deck 2 pads with Shift in the other modes (extra) · 80 messages, 20.8 s · note: -
- `29-hand-d2-fast.jsonl` · §6.3 Platter by hand, fast turns, deck 2 (extra) · 5824 messages, 7.3 s · note: -
- `30-hand-d2-alt.jsonl` · §6.3 Platter in other jog modes, deck 2 (extra) · 4120 messages, 16.2 s · note: again, no jog mode that I know of.
- `31-motor-d2-hold.jsonl` · §6.4 Motor on, record held still, deck 2 (extra) · 19373 messages, 14.9 s · note: -
- `32-motor-d2-backspin.jsonl` · §6.4 Motor on, backspin, deck 2 (extra) · 14666 messages, 7.4 s · note: -
- `33-motor-d2-stop-min.jsonl` · §6.4 Motor stop, Stop Time at minimum, deck 2 (extra) · 18387 messages, 17.6 s · note: -
- `34-motor-d2-stop-max.jsonl` · §6.4 Motor stop, Stop Time at maximum, deck 2 (extra) · 37767 messages, 35.0 s · note: -
