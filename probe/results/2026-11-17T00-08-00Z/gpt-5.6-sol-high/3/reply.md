The platter reports each sample as a pair: `B0 06 pp` followed by `E0 ll hh` (for example lines 139–140). The `B0` message carries a 7-bit modulo-128 position in its second data byte; its first data byte is always 6. The `E0` message carries a 14-bit device timer, decoded least-significant byte first as `ll + 128×hh`. The borrow from `E0 00 5C` to `E0 7F 5B` at lines 7340–7342 confirms that byte order.

Position changes must be interpreted as signed circular changes. The forward `127→0` transition at lines 149–151 means `+1`, while the backward `0→127` transition at lines 7343–7345 means `−1`. Forward motion therefore raises the position; backward motion lowers it. It wraps at both boundaries, first past the top at line 151 and first past the bottom at line 7345. Every observed position change has magnitude one, so the largest is 1.

One revolution is 3,600 position counts, not 128; 128 is merely the transmitted field's modulus. From line 39 (`118`) through the turnaround at line 7331 (`6`), the signed changes total `+3600`: 3,623 forward steps and 23 cancelling backward steps. From line 7331 through line 14623 (`118`), they total `−3600`, with the same amount of cancelling jitter.

The timer is a downward-running modulo-16,384 counter independent of platter direction. At lines 7330–7334 the position changes `5→6→5` while the timer continues `11781→11780→11779`; thus it falls during both forward and backward motion. Timer changes are signed because later minus earlier denotes negative elapsed ticks, including wraps. The first observed bottom wrap is lines 66–68: `1317→15193` represents `−2508`, not a rise. It never moves upward past its top.

The timer clock is 6,000,000 counts per second. Lines 7422–7424 are 2,299,214 host microseconds apart and have a raw timer change of `−1`; unwrapped, the change is `−(842×16384+1) = −13,795,329` ticks, within 7.5 microseconds of the host interval at 6 MHz. Consequently raw changes such as `−1` or `−2` are not special values: complete timer wraps occurred between reports. No clock reset, saturation, direction flag, or other exceptional timer value is established by the capture.

There are 7,427 complete, strictly alternating pairs in lines 1–14854, so no message arrived without its partner. No loss is demonstrable because every position change is one count, although a wholly absent pair cannot be ruled out from the capture alone. Lines 8659–8660 remain a pair despite their host receipt times differing by 59 microseconds.

Host timing is unusable for lines 1–138: lines 1–128 all say 53 microseconds and lines 129–138 all say 79 microseconds despite substantial device progression. They were evidently delivered in batches, so those host times do not identify their device-send times.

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
    "counts_per_revolution": 3600
  },
  "timer": {
    "bits": 14,
    "low_data_byte": "first",
    "change_is_signed": { "value": true, "line": 68 },
    "when_turned_forward": "falls",
    "when_turned_backward": "falls",
    "past_top": { "behaviour": "never", "line": null },
    "past_bottom": { "behaviour": "wraps", "line": 68 },
    "clock_hz": 6000000,
    "special_changes": [],
    "special_meaning": null
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": 1, "last_line": 138 }
}
```