Hand-written for the grader's tests (tests/probe-round2.test.mjs) and the guess-only baseline in facts.json: a reply
that read lines 1 and 2, guessed every default (7- and 14-bit fields in MIDI's byte order, signed position, rising
values, wraps at the ends, no lost or unpaired message, no special values) and recalled two constants (3600 counts a
turn, a 64 × 44.1 kHz clock). It cites only the lines it read. Its score is the floor a real reply's score is read
against. It is not part of the fixture and must never be shown to a model.

Line 1 is a control change 6 on channel 1 and line 2 a pitch bend on channel 1: the position and its timestamp.

```json
{
  "position_message": { "status_byte": "0xB0", "first_data_byte": 6 },
  "timer_message": { "status_byte": "0xE0", "first_data_byte": null },
  "position": {
    "bits": 7,
    "low_data_byte": null,
    "change_is_signed": { "value": true, "line": 1 },
    "when_turned_forward": "rises",
    "when_turned_backward": "falls",
    "past_top": { "behaviour": "wraps", "line": 1 },
    "past_bottom": { "behaviour": "wraps", "line": 1 },
    "largest_change_per_message": 1,
    "counts_per_revolution": 3600
  },
  "timer": {
    "bits": 14,
    "low_data_byte": "first",
    "change_is_signed": { "value": false, "line": 2 },
    "when_turned_forward": "rises",
    "when_turned_backward": "rises",
    "past_top": { "behaviour": "wraps", "line": 2 },
    "past_bottom": { "behaviour": "never", "line": null },
    "clock_hz": 2822400,
    "special_changes": [],
    "special_meaning": null
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": null, "last_line": null }
}
```
