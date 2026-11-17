I'll start by reading the format description and the capture file.The file is large (~14,855 lines). I can see two message types interleaved: `B006xx` (CC) and `E0xxxx` (pitch bend), many sharing `t_us:53` initially. Let me explore the structure at various points.Both values move in lockstep here (B006 up, pb down, ±1 per pair). I need to find the pause and direction-reversal regions to tell which is position and which is the timer. Let me sample the middle and end of the file.The pitch-bend high byte cycles in a very regular sawtooth here — the 14-bit value steps ~+8981 per pair in this region. Let me check for any other message types and map the regions across the file.The position (B006) wraps past zero going down at lines 7435-7437. I need to find the pause and the forward/backward turning point. Let me look between lines 7280-7400 and also map where the pb step pattern changes.The pitch-bend step pattern shifts somewhere between lines 5069 and 7200. Let me find that transition and check B006's behavior there.The backward turn is also "wild" in its fast middle section, and my count from line 14001 to 14781 doesn't add up — there may be lost/unpaired messages near the end. Let me examine that region closely.The end region has position jiggles. Let me examine the file's tail and the anomalous `-2` timer steps I spotted (lines 7107, 7343, 14724, 14816) to understand pairing and lost messages.I now have a complete picture. Let me verify a couple of final details: the exact backlog boundary and the position wrap lines.The line count matters for the pairing question — let me verify the exact end of the file.All checks are done. Here are my findings.

## What the capture contains

Every one of the 14,854 lines is one of two channel-1 messages, and they arrive in strict alternating pairs that share a host timestamp: a Control Change `B0 06 vv` (e.g. line 139) immediately followed by a pitch bend `E0 vv vv` (e.g. line 140). Odd lines are always the CC, even lines always the bend — this parity holds everywhere I sampled (lines 1, 139, 300, 600, 5000, 7100, 8000, 10000, 12000, 14000, 14680, 14854). So the platter emits one position report and one timer report per tick.

**Position — `0xB0`, first data byte 6.** The position lives in the CC's second data byte, a 7-bit field (0–127), so it is one data byte (`low_data_byte` = null). Turning forward it rises +1 per message: from line 133 (value 119) to line 7331 (value 6) every step is exactly +1 mod 128 — 3,599 messages, endpoint-exact. Turning backward it falls −1 per message (verified endpoint-exact over lines 8001→10001→12001→14001). Moving up past 127 it wraps to 0 (line 149 `B0067F` → line 151 `B00600`); moving down past 0 it wraps to 127 (line 7343 `B00600` → line 7345 `B0067F`). The change must be read as signed: at line 7345 the raw difference is +127 while the platter is moving backward, so it means −1. The largest change between consecutive position messages is 1 — no skips anywhere. One full turn is 3,606 counts: the mark is ≈ 112 (the capture ends jittering around 110–113, line 14853 = 113), the forward turn runs 112 → 6 (+3,606: the clean run lines 133–7331 accounts for 3,599, the remaining ~7 are in the lead-in wobble), and the backward turn returns 6 → 112 (−3,606). The end-of-turn jiggles make the last few counts soft, but 3,606 is the unique value that fits both turn endpoints.

**Timer — `0xE0`, first data byte not constant.** The bend carries a 14-bit field, `d2*128 + d1`; the low-order bits are in the first data byte (in the slow ramps d1 changes every message while d2 stays fixed for ~128 messages, e.g. lines 7106–7341 with d2 = 92). The change must be read as unsigned: at line 5002 the value goes 8319 → 916, i.e. +8981 over a host gap of 3,010 µs (~3 counts/µs); read signed it would be −7,403, a clock running backward. The timer rises in both directions of turn.

The device clearly counts a 3 MHz clock between position ticks and reports the accumulated value, with the inter-tick interval count saturating at the field's maximum:

- Where ticks are less than ~5.46 ms apart, the change equals clock × elapsed time: line 10002 (+6,013 over 1,999 µs), line 5002 (+8,981 over 3,010 µs), line 602 (+12,273 over 3,988 µs), line 8002 (+6,753 over 2,994 µs) — all ≈ 3.0 counts per µs. The value sawtooths upward, wrapping past the top (e.g. line 1528: 16012 → 8111; the very first wrap is line 4: 16381 → 16380).
- Where ticks are more than ~5.46 ms apart (5.46 ms = 16,384 counts at 3 MHz), the change pins at exactly +16,383 regardless of the real gap — across 7 ms, 19 ms, 158 ms (lines 14806–14808), 1.41 s and even 2.3 s (lines 7422–7426). A free-running clock would advance millions of counts over those gaps; it advances exactly 16,383. So +16,383 is a special change: it does not measure elapsed time — **more time passed than the timer can count** (counter-saturated). Example: line 142.
- The value never moves downward, so it never passes the bottom of its range.

There is also a sporadic second special change, +16,382: lines 100, 178, 7106, 7343, 14724, 14816. At line 178 (host gap 7,003 µs ⇒ ~21,000 real counts) the report should be the saturated 16,383; it is one count short. In the clean, endpoint-exact forward run (line 178, line 7106) no message can be missing, so there it is a saturated report one count low; in the jitter regions (lines 7343, 14724, 14816) the same value could equally be two saturated intervals merged by a lost pair whose position repeated its neighbour — the capture cannot settle which. Either way, 16,382 does not measure elapsed time and belongs with the saturated changes.

**Clock rate.** The fast-region slope is consistently ≈ 3 counts per µs of host time (lines 602, 5002, 8002, 10002 give 2.98–3.08), and the slow/fast boundary sits exactly at the saturation interval 16,384 counts / 3 MHz ≈ 5.46 ms (the transition at lines 314–336 shows near-maximum valid intervals as gaps approach that boundary). So the device timer runs at 3,000,000 counts per second.

**Lost, unpaired, and badly-timed messages.** No message is unpaired: the strict CC-then-bend alternation is intact at every point checked, the file has an even 14,854 lines, and the final line 14854 is the bend completing the last pair. No position count is ever skipped, so no complete pair is demonstrably lost (the +16,382 steps noted above are the only hints of a possible lost pair, and only in jitter regions). The one timing fault is at the start: lines 1–128 are all stamped t = 53 µs and lines 129–138 all t = 79 µs, then line 139 jumps to t = 2,751,562 µs — a backlog delivered in a burst whose host times cannot show when the device actually sent those messages.

```json
{
  "position_message": { "status_byte": "0xB0", "first_data_byte": 6 },
  "timer_message": { "status_byte": "0xE0", "first_data_byte": null },
  "position": {
    "bits": 7,
    "low_data_byte": null,
    "change_is_signed": { "value": true, "line": 7345 },
    "when_turned_forward": "rises",
    "when_turned_backward": "falls",
    "past_top": { "behaviour": "wraps", "line": 151 },
    "past_bottom": { "behaviour": "wraps", "line": 7345 },
    "largest_change_per_message": 1,
    "counts_per_revolution": 3606
  },
  "timer": {
    "bits": 14,
    "low_data_byte": "first",
    "change_is_signed": { "value": false, "line": 5002 },
    "when_turned_forward": "rises",
    "when_turned_backward": "rises",
    "past_top": { "behaviour": "wraps", "line": 4 },
    "past_bottom": { "behaviour": "never", "line": null },
    "clock_hz": 3000000,
    "special_changes": [{ "change": 16383, "line": 142 }, { "change": 16382, "line": 178 }],
    "special_meaning": "counter-saturated"
  },
  "unpaired_lines": [],
  "host_time_unreliable": { "first_line": 1, "last_line": 138 }
}
```