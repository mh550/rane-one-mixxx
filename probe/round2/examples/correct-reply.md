Hand-written for the grader's tests (tests/probe-round2.test.mjs): a reply that gets every fact in facts.json right.
It is not part of the fixture and must never be shown to a model.

The capture holds two kinds of message, strictly alternating: `B0 06 xx` (control change 6, channel 1) on odd lines
and `E0 ll hh` (pitch bend, channel 1) on even lines.

- **Position.** CC 6's second data byte is a 7-bit position counter that moves ±1 per message: up while the platter
  turns forward (lines 139–7387, net +3604 for the one forward turn), down while it turns backward (line 7389 is
  the first step down after the turn, 14 → 13, a change that only reads as −1 signed). It wraps 127 → 0 moving up
  (first at line 151) and 0 → 127 moving down (line 7345). One turn is about 3600 counts.
- **Timer.** The pitch bend is a 14-bit device timestamp, first data byte low and second high, counting up in both
  directions. Its largest value in the capture is 16381; moving up past the top it wraps to 0 and carries on: line
  8268 drops from 11390 to 645, a rise of 5639 counts through the top over a 1.55 ms host gap (the drop of 10745
  would take 3.8 ms). Read with the bytes the other way round, the changes spread evenly over the range and no wrap
  lines up with host time. Its change is unsigned: line 718 is a change of 16373 counts over a 6.03 ms host gap,
  more than half its range. Summed over the long timed runs, it runs at about 2,822,400 counts per host second, so
  its range spans 5.8 ms. It never moves down, so it never passes the bottom of its range.
- **Special values.** Changes of 16383 (−1, e.g. line 4) and 16382 (−2, line 100) are far more common than any other
  value near the top of the range: the counter saturates when more than 5.8 ms pass between messages.
- **Delivery.** Lines 1–138 arrived within 26 µs, then nothing for 2.75 s: a buffered burst whose host times mean
  nothing. Every CC 6 is followed by its pitch bend; none is unpaired.

```json
{
  "position_message": { "status_byte": "0xB0", "first_data_byte": 6 },
  "timer_message": { "status_byte": "0xE0", "first_data_byte": null },
  "position": {
    "bits": 7,
    "low_data_byte": null,
    "change_is_signed": { "value": true, "line": 7389 },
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
    "change_is_signed": { "value": false, "line": 718 },
    "when_turned_forward": "rises",
    "when_turned_backward": "rises",
    "past_top": { "behaviour": "wraps", "line": 8268 },
    "past_bottom": { "behaviour": "never", "line": null },
    "clock_hz": 2822400,
    "special_changes": [{ "change": 16383, "line": 4 }, { "change": 16382, "line": 100 }],
    "special_meaning": "counter-saturated"
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": 1, "last_line": 138 }
}
```
