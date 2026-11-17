The platter emits paired channel-1 messages. `B0 06 xx` carries a 7-bit position in its second data byte; the fixed first byte is 6. `E0 ll hh` carries a 14-bit device timer, with the first data byte holding the low seven bits and the second holding the high seven bits. Their pairing is visible throughout, from lines 1–2 through 14853–14854.

Position changes must be interpreted as signed modulo-128 changes. Thus 127→0 at line 151 is +1, while 0→127 at line 7437 is −1. Forward motion raises position and backward motion lowers it; lines 139–151 show forward counting and wrapping, while lines 7431–7441 show backward counting and wrapping. It wraps at both ends rather than stopping. Every observed consecutive position change has magnitude one, so there is no visible skipped position count. Summing the signed changes over each mark-to-mark traversal gives 3,600 counts per revolution; the forward turnaround is shown around lines 7385–7389, and the corresponding backward traversal ends around lines 14631–14637.

The timer is an unsigned modulo-16384 accumulator. For example, the high-to-low transition at line 52 is a forward wrap, not a negative change. It rises with time in either platter direction: lines 2800–2802 demonstrate this during forward motion and lines 12000–12004 during backward motion. Across lines 12000–12020 it advances 34,001 counts during 12,141 microseconds of host time, establishing a nominal 2,800,000-count-per-second clock, with the small discrepancy attributable to host-receipt timing.

A timer change of 16,383 is exceptional: it is the all-ones saturation value rather than an ordinary elapsed-time measurement. At line 140 it follows approximately 2.75 seconds of host time, vastly exceeding the timer’s roughly 5.85 ms measurable span at 2.8 MHz; repeated one-count raw decreases during other long gaps, such as lines 7287–7290, support the same interpretation. Values such as 16,382 are not proven special by the capture, so they are not classified as such.

No message arrived without its alternating partner, and no complete lost pair can be established from the capture. Complete-pair loss cannot be ruled out in principle, but the one-count position sequence supplies no evidence for it. Host times are unreliable for lines 1–138: dozens of distinct timer/position samples are assigned only 53 or 79 microseconds, followed by line 139 at 2,751,562 microseconds, showing that this initial run was delivered or timestamped in a batch rather than at device-send time.

```json
{
  "position_message": { "status_byte": "0xB0", "first_data_byte": 6 },
  "timer_message": { "status_byte": "0xE0", "first_data_byte": null },
  "position": {
    "bits": 7,
    "low_data_byte": null,
    "change_is_signed": { "value": true, "line": 151 },
    "when_turned_forward": "rises",
    "when_turned_backward": "falls",
    "past_top": { "behaviour": "wraps", "line": 151 },
    "past_bottom": { "behaviour": "wraps", "line": 7437 },
    "largest_change_per_message": 1,
    "counts_per_revolution": 3600
  },
  "timer": {
    "bits": 14,
    "low_data_byte": "first",
    "change_is_signed": { "value": false, "line": 52 },
    "when_turned_forward": "rises",
    "when_turned_backward": "rises",
    "past_top": { "behaviour": "wraps", "line": 52 },
    "past_bottom": { "behaviour": "never", "line": null },
    "clock_hz": 2800000,
    "special_changes": [{ "change": 16383, "line": 140 }],
    "special_meaning": "counter-saturated"
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": 1, "last_line": 138 }
}
```