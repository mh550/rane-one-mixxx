I'll read the format description and the capture first.**What the capture shows:** the platter sends two messages per step. Control change 6 on channel 1 (`B0 06 xx`) carries a 7‑bit position counter. Pitch bend on channel 1 (`E0 lo hi`) carries a 14‑bit timer that counts at about 2.815 MHz. I worked this out by reading and searching `capture.jsonl` only. No commands were run and no files were changed.

**Which messages, and how they pair**
- The file has 14,854 lines. Every line is either `B006xx` or `E0xxxx`, 7,427 of each, strictly alternating. It starts with a CC on line 1 and ends with a pitch bend on line 14854.
- Each CC and the pitch bend after it normally share the same `t_us`, so they form a pair.
- In 10 pairs the pitch bend arrives 50–130 µs after its CC: lines 2930, 4820, 5834, 6692, 7790, 8454, 8660, 10080, 10706 and 10708. In each of these, both fields carry on smoothly from their neighbours. For example, the timer changes around line 2930 are 8520, 8500, 8487. So they are still complete pairs.
- No message is lost or unpaired. A lost single message would break the alternation. A lost pair would make the position change by 0 or ±2, and a search over all consecutive CC values found no change other than ±1.

**Position (CC 6, second data byte)**
- It is 7 bits wide and changes by exactly ±1 per message, so the largest change is 1. The device sends one pair per encoder count.
- **Forward:** it rises (line 139 onward). **Backward:** it falls (line 7437 onward).
- **Past 127:** it wraps to 0, first at line 151 and then every 256 lines while turning steadily (407, 663, …).
- **Past 0:** it wraps to 127, first at line 7345 (the platter rocked back at the mark), and again at 7437, 7693, … during the backward turn.
- **Signed change:** the change has to be read as signed 7‑bit. At line 8461, during the backward turn, 0 → 127 is −1, not +127.
- **Counts per revolution:** about 3600.
  - Forward: from about 120 (lines 129–139), through 29 upward wraps (lines 151–7319), to about 6 during the pause (lines 7405–7425). That gives about 3598.
  - Backward: from about 5, through 29 downward wraps (lines 7437–14605), to about 113 at the end (lines 14851–14853). That gives about 3604.
  - The mark was set by hand and the platter wanders at both ends, so the capture can't pin this down more closely than a few counts.

**Timer (pitch bend, value = first data byte + 128 × second)**
- **Unsigned:** the change has to be read unsigned modulo 16384. Line 316 changes 10893 → 10769. Read unsigned that is +16260 counts, about 5.78 ms, which fits the 6.03 ms host gap. Read signed it would be −124, meaning time went backwards.
- **Direction:** it rises whichever way the platter turns, for example 0 → 5034 at line 8662 during the backward turn. Being unsigned, it never moves down past 0.
- **Past 16383:** it wraps. Taken literally, the first wrap is at line 4 (16381 + 16383 → 16380), which is one of the special changes below. The first wrap that measures real elapsed time is at line 52 (+14890).
- **Clock rate: about 2.8147 million counts per second of host time.**
  - Lines 8660 → 14400 contain no saturated changes. That stretch is 8651 + 911 × 16384 = 14,934,475 counts over 5.3065 s of host time, which gives 2.8144 MHz.
  - Lines 7600 → 14400 give 2.8150 MHz.
  - The wrap counts are confirmed by summing the actual changes on shorter stretches. For lines 8660–8972, the estimate was 810,209 against the exact 810,278.
  - At this rate the 14‑bit timer spans about 5.82 ms.

**Special timer changes: 16383 and 16382**
- These two values mean the counter saturated, not elapsed time. They appear exactly when more than about 5.82 ms passes between messages:
  - throughout the slow ends of each turn;
  - throughout the pause, for example line 7424 is 16383 after a 2.3 s host gap;
  - line 7290 is 16382 after a 46 ms host gap.
- At the edge of saturation, real values just below the top appear: 16260 (line 316), 16150 (line 7104) and 16369 (line 14450), each at host gaps of about 6 ms.
- 16382 turns up every 46–47 messages within runs of saturated changes (lines 7198, 7290, 7382, 7476 and 14540, 14632, 14724, 14818). My guess is that the device adds a fixed ~5.82 ms to its timer for each saturated message, but the capture can't prove that.
- Read signed, these would be −1 and −2. That reading doesn't fit, because every other change is unsigned and some reach 16369.

**Host times that don't show when the device sent the message**
- Lines 1–128 are all stamped 53 µs and lines 129–138 are stamped 79 µs. The timer shows these 69 pairs span at least several hundred milliseconds of device time, so this is a buffered burst.
- Separately, in the fastest stretches (for example lines 11500–11580) the device sends about every 1.28 ms but host times arrive in 1–2 ms steps. That is about 1 ms of jitter, not a run.

```json
{
  "position_message": { "status_byte": "0xB0", "first_data_byte": 6 },
  "timer_message": { "status_byte": "0xE0", "first_data_byte": null },
  "position": {
    "bits": 7,
    "low_data_byte": null,
    "change_is_signed": { "value": true, "line": 8461 },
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
    "change_is_signed": { "value": false, "line": 316 },
    "when_turned_forward": "rises",
    "when_turned_backward": "rises",
    "past_top": { "behaviour": "wraps", "line": 4 },
    "past_bottom": { "behaviour": "never", "line": null },
    "clock_hz": 2814700,
    "special_changes": [{ "change": 16383, "line": 7424 }, { "change": 16382, "line": 7290 }],
    "special_meaning": "counter-saturated"
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": 1, "last_line": 138 }
}
```