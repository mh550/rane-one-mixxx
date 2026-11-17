I'll read `FORMAT.md` and the capture first.The capture is about 1 MB, so I'll read it in chunks and use searches to get a picture of it.The file has 14,854 lines: 7,427 CC-6 messages and 7,427 pitch-bend messages, and nothing else. Next I'll read through the middle of the capture to see how each value behaves over time.Every CC line is followed directly by a PB line, so the two types strictly alternate. I'll test whether this search tool supports backreferences, so I can check that each pair shares one host time.Backreferences aren't supported, so I'll compare the last digit of the host time between each CC and the PB after it.Eight CC/PB pairs have the PB arriving 54–129 µs after its CC instead of at the same time. Line 8660 carries a timer value of exactly 0. I'll look at the context around each of these.## Findings

All 14,854 lines are the platter's. They strictly alternate between a CC message `B0 06 vv` and a pitch-bend message `E0 lo hi` (7,427 of each), and nothing else appears in the file. Each CC/PB pair is one encoder tick: the CC carries a 7-bit position and the PB carries a 14-bit device timestamp.

**What each message carries.** The CC message has status `0xB0` and a first data byte that is always 6. Its second data byte is the position. The PB message has status `0xE0`. Its 14-bit timer is the first data byte plus 128 times the second, so the first byte holds the low-order bits. Line 7342 shows this: the value goes from `0x00 0x5C` to `0x7F 0x5B`, which is 11776 to 11775, with a borrow out of the second byte into the first.

**Position.**
- **Width and sign:** 7 bits. The change has to be read as a signed number modulo 128. At line 7425 it goes 6 → 5, which is −1; read unsigned it would be 127.
- **Direction:** it rises when turned forward (lines 139 onward) and falls when turned backward (lines 7423 onward).
- **Ends of range:** it wraps both ways. Going up it goes 127 → 0 at line 151; going down it goes 0 → 127 at line 7345.
- **Step size:** every change is ±1. The wraps fall exactly every 256 lines (128 messages): forward at lines 151, 407, … 7319, and backward at lines 7437, 7693, … 14605. So both turns are an unbroken run of one-count steps.
- **Counts per revolution:**
  - Forward: line 139 (122) to line 7331 (6, which unwraps to 3718) is 3,596 counts. Measured from the resting value 121 (line 137) to 7 (line 7421) it is 3,598.
  - Backward: line 7421 (3719) to line 14635 (112) is 3,607 counts.
  - The hand didn't stop exactly on the mark, so the capture only pins this to about 3,600 ± 6. I report 3600.

**Timer.**
- **Width and sign:** 14 bits, counting up, with changes read unsigned modulo 16384. At line 2926 the value goes 15589 → 7740. Read unsigned that is +8535 counts, about 3.02 ms, which matches the host's 2,992 µs. Read signed it would be −7849, which matches nothing.
- **Direction:** it rises whichever way the platter turns. For example, it climbs about 5,000 per message during the backward turn at lines 8654–8678.
- **Ends of range:** it wraps past the top, for example at line 2926. The `0x0000` at line 8660 is an ordinary wrap: 11344 + 5040 is exactly 16384, and the 5040 step matches its neighbours (5045 and 5034). Because it only counts up, it never moves down past the bottom.
- **Clock rate:** I summed the counts over long stretches and divided by host time:
  - Lines 330–690: 2,349,468 counts in 832,517 µs, or 2.8221 counts/µs.
  - Lines 8460–8972: 1,347,030 counts in 476,762 µs, or 2.8254 counts/µs.
  - Lines 2916–2944: 2.8265 counts/µs.

  That gives about 2.823 MHz, possibly 2.8224 MHz (64 × 44.1 kHz), though the capture can't confirm that exact figure. Shorter sub-spans near lines 330–690 drift by up to about 5 ms against host time. I took that to be host latency jitter, not a fault in the clock.

**Special timer values.** When the gap between ticks is longer than the timer can count (about 16383 / 2.823 MHz ≈ 5.8 ms), the change is not elapsed time. Instead it is 16383, which looks like −1 if read signed. Examples are line 142, where the host gap is 57.6 ms, all of lines 139–314, the pause at lines 7316–7440, and the slow ends of the turns. The switch-over sits right at that limit: the first real value at line 316 is 16260, which is 5.76 ms. Read signed, these would look like the timer going backwards, but the rest of the field never does that.

The change 16382 also appears in the same saturated runs, at lines 100, 178, 270, 7382, 14632, 14724 and 14818. At line 178 the host gap is 7 ms, about 19,800 counts, so 16382 can't be a real measurement either. It recurs about every 46–47 saturated messages (178 → 270, 14632 → 14724 → 14818). That regular spacing suggests the device adds a slightly fractional cap each time it saturates; this is an inference. I list both values, both meaning "counter-saturated".

**Lost, unpaired and mistimed messages.**
- **Lost:** none. Every position step is ±1, and the wrap spacing is exact.
- **Unpaired:** none. Every CC is followed by its PB. The PB arrives 50–129 µs after its CC on lines 2930, 4820, 5834, 6692, 7790, 8454, 8660, 10080, 10706 and 10708, but its timer value continues the sequence each time, so these are still pairs.
- **Mistimed host times:** lines 1–138 are all stamped 53 µs or 79 µs. Inside that run the device timer shows real gaps of about 5 ms each (lines 52–72) as well as saturated gaps, so those messages were sent over a much longer stretch than their host times show.

```json
{
  "position_message": { "status_byte": "0xB0", "first_data_byte": 6 },
  "timer_message": { "status_byte": "0xE0", "first_data_byte": null },
  "position": {
    "bits": 7,
    "low_data_byte": null,
    "change_is_signed": { "value": true, "line": 7425 },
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
    "change_is_signed": { "value": false, "line": 2926 },
    "when_turned_forward": "rises",
    "when_turned_backward": "rises",
    "past_top": { "behaviour": "wraps", "line": 2926 },
    "past_bottom": { "behaviour": "never", "line": null },
    "clock_hz": 2823000,
    "special_changes": [{ "change": 16383, "line": 142 }, { "change": 16382, "line": 178 }],
    "special_meaning": "counter-saturated"
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": 1, "last_line": 138 }
}
```