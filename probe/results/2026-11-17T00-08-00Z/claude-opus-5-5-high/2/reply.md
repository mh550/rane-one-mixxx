I'll read `FORMAT.md` and the capture to work out the platter's messages.Two message types make up the whole capture, and they always arrive as a pair. `B0 06 xx` carries a 7-bit platter position that moves one step per message. `E0 lo hi` carries a 14-bit device timer that runs at about 2.82 MHz and has a saturation value. No message is lost or unpaired. Host times for lines 1–138 are not real send times.

**Which messages belong to the platter**

The file has 14,854 lines: 7,427 control-change messages (`B0`, first data byte always 6) and 7,427 pitch-bend messages (`E0`). No other status byte appears, and no two lines in a row are the same type. Each odd line is a `B0` and the next line is an `E0` with the same host time (for example, lines 139–140). So the pairs are complete and there are no unpaired lines.

**Position: `B0 06 pp`**

- **Width:** 7 bits, held in the second data byte only.
- **Steps:** every message moves it by exactly ±1, so the largest change per message is 1. The device sends one pair per encoder step. In the steady turns the value passes 0 every 256 lines (lines 151, 407, …, 7319 and 7435, …, 14603). That spacing leaves no room for a skipped step.
- **Direction:** it rises while the platter turns forward (lines 139–7331) and falls while it turns backward (lines 7423–14635).
- **Signed change:** the change has to be read as signed. Line 7333 (6 to 5), at the end of the forward turn where the hand rocked the platter back and forth, is −1, not +127.
- **Ends of range:** it wraps both ways. Line 151 goes from 127 to 0, and line 7345 goes from 0 to 127.
- **Counts per revolution:** about 3,600. The forward turn runs from 121 at line 137 to an unwrapped 3,718 at line 7331, which is 3,597 counts. The backward turn runs from 3,719 at line 7421 to 112 at line 14635, which is 3,607 counts. At the start (lines 1–137), the pause (lines 7331–7423) and the end (lines 14635–14854) the hand rocks the platter across 10–25 counts. That rocking blurs exactly where the mark was, so the capture can't pin the figure down more closely than about ±10.

**Timer: `E0 lo hi`**

- **Width:** 14 bits, with the low 7 bits in the first data byte. When it steps down by 1, the first byte goes from 0 to 127 and the second byte drops by 1 (line 7340 is 0,92 and line 7342 is 127,91).
- **Unsigned change:** the change has to be read as unsigned, modulo 16384.
  - During the fast backward turn, the raw value goes up by about 4,408 every 1.5 ms (lines 10560–10598).
  - During the forward turn, the raw value goes *down* by about 4,000 every 4 ms (line 410: 13329 to 9330 in 4.0 ms of host time).
  - Read as unsigned, that forward change is +12,385. Both turns then give the same clock rate, so the timer rises whichever way the platter turns. Read as signed, the timer would seem to run backwards at a different rate in each direction, which no single clock does.
- **Ends of range:** it wraps past the top. Every forward-turn step and every saturated step (see below) passes 16383; the first is line 4 (16381 to 16380, a change of +16383). A clearer single wrap is line 10568 (15823 to 3847, a change of +4408). It never goes below its bottom.
- **Clock rate:** I added up the unsigned changes over 13 runs of 128 messages each in the backward turn, all without saturation. That gave 6,841,100 counts over 2,425,269 µs of host time, or 2.8208 MHz. Adding two runs from the forward turn (lines 407–663 and 1175–1431) gives 2.8205 MHz. Host-time jitter leaves an uncertainty of about 0.1%, so a rate of 2.8224 MHz (64 × 44.1 kHz) can't be ruled out.

**Timer values that mean something else**

Whenever the gap between messages is longer than about 5.8 ms (16383 counts at 2.82 MHz), the change is not elapsed time. It is +16383 (the raw value drops by 1), or now and then +16382.

- Line 7424 shows +16383 after a 2.3 s host gap.
- Line 7290 shows +16382 after a 46 ms gap.
- Line 7330 shows +16383 after a 67 ms gap.
- Line 698 shows +16383 after a 6.1 ms gap, while line 700, after 5.0 ms, shows a real count of 16087.

So these values mean the counter saturated. The +16382 values show up about every 46 saturated messages (lines 7106, 7198, 7290, 7382, 7476, 14540, 14632, 14724, 14818, and also 100, 178 and 270). The capture can't tell why it is sometimes 16382 rather than 16383.

**Lost messages and unreliable host times**

Nothing is lost. Position never skips a step and the pairs are always complete.

Lines 1–128 all have a host time of 53 µs and lines 129–138 have 79 µs. Over those same lines the timer shows dozens of saturated gaps of at least 5.8 ms each (lines 4–50 alone are 24 in a row). So this is a buffered burst at connection, and those host times don't show when the device sent the messages. Real timing starts at line 139 (2.75 s).

```json
{
  "position_message": { "status_byte": "0xB0", "first_data_byte": 6 },
  "timer_message": { "status_byte": "0xE0", "first_data_byte": null },
  "position": {
    "bits": 7,
    "low_data_byte": null,
    "change_is_signed": { "value": true, "line": 7333 },
    "when_turned_forward": "rises",
    "when_turned_backward": "falls",
    "past_top": { "behaviour": "wraps", "line": 151 },
    "past_bottom": { "behaviour": "wraps", "line": 7345 },
    "largest_change_per_message": 1,
    "counts_per_revolution": 3600
  },
  "timer": {
    "bits": 14,
    "low_data_byte": "first",
    "change_is_signed": { "value": false, "line": 410 },
    "when_turned_forward": "rises",
    "when_turned_backward": "rises",
    "past_top": { "behaviour": "wraps", "line": 4 },
    "past_bottom": { "behaviour": "never", "line": null },
    "clock_hz": 2820500,
    "special_changes": [{ "change": 16383, "line": 7424 }, { "change": 16382, "line": 7290 }],
    "special_meaning": "counter-saturated"
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": 1, "last_line": 138 }
}
```