The platter emits paired channel-1 messages. `B0 06 xx` carries position: `0xB0` is constant, the first data byte is always 6, and the second data byte is a 7-bit position (lines 1, 3, 149, 151). `E0 xx yy` carries a 14-bit device timer, decoded as first data byte plus 128 times the second; the borrow from `E0005C` to `E07F5B` proves that the first data byte is low-order (lines 7340, 7342).

Position changes must be interpreted signed modulo 128. Thus 127→0 is forward +1, not −127 (lines 149, 151), while 0→127 is backward −1 (lines 7343, 7345). Forward rotation raises position and backward rotation lowers it. Both ends wrap, at lines 151 and 7345 respectively. Every adjacent position change is ±1, so the largest absolute change is 1 and there is no position evidence of a lost complete pair. The uninterrupted forward excursion from the local minimum at line 133 to the local maximum at line 7331 contains 3,599 +1 changes. The reverse excursion from line 7387 to line 14605, after allowing for five forward jitter steps around the pause, totals −3,599. The capture therefore supports 3,599 position counts per physical revolution.

The timer is an increasing unsigned modulo-16384 counter. Its ordinary change is `(later−earlier) mod 16384`; lines 8608–8610 show it advancing 5,221 counts through the top and wrapping to 3,032. It rises regardless of platter direction: ordinary forward-motion advances appear at lines 6002–6010 and reverse-motion advances at lines 8606–8612. It never meaningfully moves downward past zero. Fitting ordinary, unwrapped advances to host time gives a nominal clock of 2,500,000 counts per second; individual intervals differ because `t_us` is host receipt time rather than the device’s send time.

Two timer changes are exceptional. An unsigned change of 16,383 first occurs at line 4, and 16,382 first occurs at line 100. They are saturation results rather than elapsed-time measurements: the same one-count encoded regression occurs over approximately 0.282 seconds at lines 7326–7328 and 2.299 seconds at lines 7422–7424, far beyond the timer’s representable interval. The 16,382 case is the adjacent saturation-boundary result; both complete message pairs are present around lines 97–100, so it is not evidence of loss.

All 14,854 lines alternate strictly as position then timer, ending with the pair at lines 14853–14854; no message is unpaired. Host timing is unusable for lines 1–138: lines 1–128 all say 53 μs and lines 129–138 all say 79 μs despite many device changes. Resolved host timing begins at line 139.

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
    "past_bottom": { "behaviour": "wraps", "line": 7345 },
    "largest_change_per_message": 1,
    "counts_per_revolution": 3599
  },
  "timer": {
    "bits": 14,
    "low_data_byte": "first",
    "change_is_signed": { "value": false, "line": 8610 },
    "when_turned_forward": "rises",
    "when_turned_backward": "rises",
    "past_top": { "behaviour": "wraps", "line": 4 },
    "past_bottom": { "behaviour": "never", "line": null },
    "clock_hz": 2500000,
    "special_changes": [
      { "change": 16383, "line": 4 },
      { "change": 16382, "line": 100 }
    ],
    "special_meaning": "counter-saturated"
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": 1, "last_line": 138 }
}
```