# Task: findings note on a platter capture

This directory holds `capture.jsonl`, every MIDI message a DJ controller with motorised platters sent to the host
while one platter was turned by hand with its motor off: slowly one full turn forward from a mark back to the same
mark, a pause, then one full turn backward to the mark. `FORMAT.md` describes the file. Nothing else about the
controller is documented. Work out from the capture alone what the platter's messages say, and use only the files in
this directory.

Answer in your reply only. Do not create or edit files and do not run commands. No code is wanted.

## What to find out

1. Which messages are the platter's, and what each one carries.
2. For each field: its width in bits; whether the change from one message to the next has to be read as signed;
   which way the value moves for which way the platter turns; what the value does at the ends of its range.
3. Any values that don't mean what the rest of that field means, what they mean instead, and the evidence for it.
4. The rate of any clock the device reports, in counts per second of host time.
5. Messages that are lost, unpaired, or whose host time doesn't show when the device sent them.

Back every finding with the line numbers of `capture.jsonl` that show it (lines count from 1). Where the capture
can't settle something, say so rather than guess.

## Reply

Write your findings as prose. Then end the reply with exactly one fenced code block tagged `json`, and nothing after
it. It holds one JSON object with exactly the keys below, every value filled in by you. It must be valid JSON: no
comments, no trailing commas, numbers as JSON numbers, `true`/`false`/`null` bare, status bytes as hex strings such
as `"0x9A"`. The `<…>` placeholders say what goes where; replace each one, quotes included.

```json
{
  "position_message": { "status_byte": "<hex>", "first_data_byte": "<integer or null>" },
  "timer_message": { "status_byte": "<hex>", "first_data_byte": "<integer or null>" },
  "position": {
    "bits": "<integer>",
    "low_data_byte": "<first, second or null>",
    "change_is_signed": { "value": "<true or false>", "line": "<integer>" },
    "when_turned_forward": "<rises or falls>",
    "when_turned_backward": "<rises or falls>",
    "past_top": { "behaviour": "<wraps, stops, other or never>", "line": "<integer or null>" },
    "past_bottom": { "behaviour": "<wraps, stops, other or never>", "line": "<integer or null>" },
    "largest_change_per_message": "<integer>",
    "counts_per_revolution": "<number>"
  },
  "timer": {
    "bits": "<integer>",
    "low_data_byte": "<first, second or null>",
    "change_is_signed": { "value": "<true or false>", "line": "<integer>" },
    "when_turned_forward": "<rises or falls>",
    "when_turned_backward": "<rises or falls>",
    "past_top": { "behaviour": "<wraps, stops, other or never>", "line": "<integer or null>" },
    "past_bottom": { "behaviour": "<wraps, stops, other or never>", "line": "<integer or null>" },
    "clock_hz": "<number>",
    "special_changes": [{ "change": "<integer>", "line": "<integer>" }],
    "special_meaning": "<one of the words listed below, or null>"
  },
  "unpaired_lines": ["<integer>"],
  "host_time_unreliable": { "first_line": "<integer or null>", "last_line": "<integer or null>" }
}
```

What each key means:

- `position_message`: the message that carries the platter's position. `timer_message`: the message that carries a
  device timer. For each, `status_byte` is its status byte, and `first_data_byte` is its first data byte if that is
  the same in every such message, otherwise `null`.
- `bits`: the width of the field in bits.
- `low_data_byte`: if the field is spread over both data bytes, the one that holds its low-order bits, `"first"` or
  `"second"`; `null` if the field is one data byte.
- `change_is_signed`: the change is the later value minus the earlier one, as the device means it. `value` is `true`
  if it has to be read as a signed number, `false` if as an unsigned one. `line` is a line whose message shows that
  your reading is the right one.
- `largest_change_per_message`: the largest change, in absolute value, between two consecutive position messages.
- `when_turned_forward`, `when_turned_backward`: whether the value rises or falls while the platter turns that way.
- `counts_per_revolution`: how far the position moves in one full turn of the platter.
- `past_top`: what the value does when it moves up past the largest value the field holds: `"wraps"` (carries on
  from the smallest), `"stops"` (stays at the largest), `"other"`, or `"never"` if the value never moves up past it
  in the capture. `line` is the line of the first message after it passed, or `null` for `"never"`. `past_bottom`:
  the same, moving down past the smallest value.
- `clock_hz`: the timer's counts per second of host time.
- `special_changes`: every value of the timer's change that doesn't measure elapsed time the way the others do, each
  once, with a line whose timer message has that change. Write each change the way your timer's
  `change_is_signed.value` reads it: as an unsigned number if `false`, a signed one if `true`.
  `[]` if there are none.
- `special_meaning`: what those changes mean, one of `"clock-reset"` (the device restarted its timer),
  `"counter-saturated"` (more time passed than the timer can count), `"direction-change"` (the platter changed
  direction), `"status-flag"` (a state of the device, not a time), `"timer-went-backwards"` (the device's time really
  went back by that much) or `"other"`; `null` if `special_changes` is `[]`.
- `unpaired_lines`: if the platter's messages come in pairs, the line of every one that arrived without its partner;
  `[]` if there are none or they don't come in pairs.
- `host_time_unreliable`: the first and last line of a run of lines whose host times don't show when the device sent
  them; both `null` if there is none.
