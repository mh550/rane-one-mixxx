The file is ~14,855 lines. Let me survey its structure — message type counts, and the beginning, middle, and end.7427 CC + 7427 PB = 14854, but the file has ~14855 lines — there may be one odd message. Let me find it.The file ends at line 14855 with a CC `B00671`. Interesting — the middle shows the PB counter decreasing monotonically while CC wobbles. Let me trace the overall motion: find the forward turn, pause, and backward turn.The PB stream is garbled in many regions but clean in others. Let me find the boundaries between clean and garbled regions.Let me verify the exact total line count and check for any unpaired messages.The CC stream is perfectly clean +1/pair through the whole forward turn. Now let me trace the backward turn by sampling CC values.Clean backward motion through line 14699. Let me see the region 14700–14800 where it apparently breaks.Let me examine the boundaries of the garbled timer regions to understand the mechanism — around lines 380–420, 7140–7260, and 7599–7800.Let me look at the clean→garbled boundary around lines 300–420 and the garbled→clean boundary around 7050–7130.Let me check for any extreme/flag-like timer values and scan the remaining unread regions (around 7050–7130 boundary, and 14699–14724 area I may have misread).Let me verify a few remaining details: whether all CC messages use controller 6, and find the boundary where the timer stream turns clean again before line 14580.I have a complete picture now. All 7427 CC lines are `B006…`, pairing is strict throughout, and I've mapped the clean and garbled stretches of the timer stream. Here are my findings.

## What the two messages are

Every line is one of two messages on channel 1, and they arrive in strict pairs that share a host timestamp: a control change first, then a pitch bend (lines 1–2, 139–140, 7440–7441, and everywhere I sampled; counts are equal, 7427 of each).

- **`B0 06 vv` (CC #6) is the platter's position.** The first data byte is always 6, the second carries the value.
- **`E0 ll hh` (pitch bend) is the device timer.** The value is a 14-bit field spread over both data bytes; value = `d1 + 128·d2`, with the low-order 7 bits in the first data byte (proved by the borrows: line 7340 `E0005C` → line 7342 `E07F5B`, d1 wrapped 0→127 while d2 fell 92→91; same at 14696→14698).

## The position field (d2 of `B006`, 7 bits)

- One data byte, values 0–127.
- The change between messages has to be read as **signed**: during the backward turn it steps down one count per message, e.g. line 7441 (`B0067D`, 125) after line 7439 (`B0067E`, 126) is −1, not 127.
- It **rises when the platter turns forward**: the first sustained motion after the opening burst (lines 139–7307) steps +1 per message.
- It **falls when turned backward**: lines 7425 onwards step −1 per message.
- It **wraps at both ends**: 127→0 going up (line 149 `B0067F` → line 151 `B00600`; also 7317→7319), and 0→127 going down (line 7343 `B00600` → line 7345 `B0067F`; also 7435→7437, 7691→7693, 14603→14605).
- The largest change between consecutive position messages is **1** (every transition I checked, including the wobble and settling stretches, is ±1).
- **Counts per revolution = 3584.** Line 139 and line 7307 both read 122, exactly 3584 one-count steps apart (+1 per message, verified at checkpoints across the whole turn — lines 299, 1001, 2001, 3001, 4001, 5001, 6001, 6501, 7001, 7261 all match the +1 count exactly). Cross-check backward: line 7425 and line 14593 both read 5, again 3584 steps apart.

## The timer field (14-bit pitch-bend value)

- 14 bits, low byte first; normal change is **−1 per message**, so the change must be read **signed** (line 142, 10982→10981, is −1, not 16383; the wrap case at line 358 only makes sense signed, −1247, keeping the counter decreasing).
- It **falls whether the platter turns forward or backward** (forward: lines 140–314; backward: lines 7440–7524), and keeps falling smoothly through the direction reversal at lines 7331–7353 while the position wobbles back and forth. It is a down-counter that ticks once per position count — an odometer, not a wall clock: it advances only when the platter advances (across the 2.75 s silence at lines 138→139 and the 2.3 s pause at 7422→7424 it moves only −1), and it keeps ticking per message even when message spacing stretches to ~200 ms near the mark (lines 7330–7342).
- **Ends of range:** it never moves up past the top (it starts at 16381, just under 16383, and only decreases). At the bottom there is one wrap candidate: line 66 (1317) → line 68 (15193), which as a signed change is −2508, i.e. it carried on from 16383 past 0 — but it sits inside the unreliable opening burst with ~2500 reports lost in between, so this is the one point I can't settle with certainty. In clean delivery it never approaches 0.
- **Clock rate:** there is no fixed clock — the counter's counts per second of host time equal the platter's rotation rate, which the capture shows varying continuously (hand-turned). The steadiest clean stretches give ≈111 counts/s (lines 140–314: 89 counts over 800393 µs) and ≈130 counts/s backward (lines 7440–7524: 43 counts over 331591 µs); it drops to ≈48 counts/s near the final settle (lines 14580–14604) and reaches ≈750 counts/s mid-backward-turn (lines 12000–13000).
- **Special changes:** the norm is −1, but about eight times the count skips one value, giving a change of −2 while the position moves ±1 — first at line 178 (84→82, skipping 83), then 270, 7198, 7290, twice in 7344–7524, 14724, 14818. That is one tick's report never being delivered (the skipped value never appears), so the change spans two tick intervals — not a clock reset, saturation, direction marker, flag, or backwards jump, hence "other".

## Lost, unpaired, and time-unreliable messages

- **Host time unreliable: lines 1–138.** All of them carry `t_us` 53 or 79 — 138 messages "received" within 26 µs, which is a buffer dump, not real send times. (Everywhere else the timestamps advance plausibly and the position stream's pacing is consistent with them.)
- **Lost/reordered:** the timer stream loses or reorders reports while the position stream stays clean. In the burst, timer values jump −1494, −2762, −2608, … (lines 52–70) and −370, −1120 (lines 106, 108) — thousands of reports missing. Through roughly lines 316–7100 and again from ~7525 to ~14500 the timer values arrive out of order (non-monotonic jumps, and a duplicated value: `E0404A` appears at both line 330 and line 392), interleaved with clean islands (700–712, 7104–7524, 14580–14855). The single skipped counts at lines 178, 270, 7198, 7290, 14724, 14818 are isolated lost timer reports.
- **Unpaired: none.** CC and pitch bend alternate strictly (every odd line a CC, every even line a PB, at every point I checked), counts are equal, and each pair shares one `t_us`.

```json
{
  "position_message": { "status_byte": "0xB0", "first_data_byte": 6 },
  "timer_message": { "status_byte": "0xE0", "first_data_byte": null },
  "position": {
    "bits": 7,
    "low_data_byte": null,
    "change_is_signed": { "value": true, "line": 7441 },
    "when_turned_forward": "rises",
    "when_turned_backward": "falls",
    "past_top": { "behaviour": "wraps", "line": 151 },
    "past_bottom": { "behaviour": "wraps", "line": 7345 },
    "largest_change_per_message": 1,
    "counts_per_revolution": 3584
  },
  "timer": {
    "bits": 14,
    "low_data_byte": "first",
    "change_is_signed": { "value": true, "line": 142 },
    "when_turned_forward": "falls",
    "when_turned_backward": "falls",
    "past_top": { "behaviour": "never", "line": null },
    "past_bottom": { "behaviour": "wraps", "line": 68 },
    "clock_hz": 111,
    "special_changes": [{ "change": -2, "line": 178 }],
    "special_meaning": "other"
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": 1, "last_line": 138 }
}
```