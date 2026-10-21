# The quick capture, analysed (M4-01)

- **Capture:** `captures/2026-10-19-quick/platter.jsonl` (58,650 messages over 48.39 s; deck 1: slow turn forward
  and back by hand, motor on 15 s, hold 3 s, stop). It is `platter.mid` converted by `tools/capture-convert`.
  `arecordmidi` wrote it with 1 ms resolution, so `t_us` is host time rounded to the millisecond.
- **Tool:** `tools/analyze-platter` (M4-01). Every number below is printed by
  `tools/analyze-platter captures/2026-10-19-quick/platter.jsonl --phases 2-8,9-15,20-36,38-41,41-44,45-49`
  unless the line names another command. The output is pasted at the end.
- **Conventions:** a phase is `[from, to)` in seconds of `t_us`, clipped to the capture's first and last message
  (2.651 s and 48.39 s), so rates are per second of data. A delta is the change from the previous message of the
  same kind: CC 6 deltas are taken mod 128 and timestamp deltas mod 16384, both signed, in [−m/2, m/2), for the
  histograms. The net timer is the sum of the **unsigned** deltas (the timestamp is a clock) without the −1s, which
  are counted apart ("at −1"). "Ticks per revolution" means net ticks / (seconds · 33⅓ / 60), i.e. it assumes the
  motor turned at exactly 33⅓.
- **Status:** these are facts about one capture of one deck on one unit. Anything this capture can't show is
  marked UNVERIFIED. Where it contradicts `2026-10-19-prior-art.md` §2, the capture wins (decision D19).

## What the capture shows

| Phase (s) | What Michael did | CC 6 msgs/s (whole seconds) | CC 6 delta per msg | timestamp delta per msg | net ticks | ticks/rev at 33⅓ |
|---|---|---|---|---|---|---|
| 2–8 (data from 2.651) | slow turn forward by hand | 664.2 (402–908) | +1 ×3536, +2 ×16 | scattered, 2031 distinct values | +3568 | (hand) |
| 9–15 | slow turn back by hand | 607.8 (217–762) | −1 ×3610, −2 ×33, +1 ×4 | scattered, −1 ×53 | −3672 | (hand) |
| 20–36 | motor on, untouched | **998.3 (998–999)** | **+2 ×15679** of 15972 (+1 ×127, +3 ×165, +4 ×1) | **2819–2826 for 9665 of 15972**, net 45,159,496 | **+31,984** | **3598.2** |
| 38–41 | record held still, motor on | 16.7 (16–18) | −1 ×24, +1 ×26 | **−1 ×49**, −2 ×1 | +2 | — |
| 41–44 | released, motor | 892.3 (680–999) | +2 ×2590, +1 ×47, +3 ×39, −1 ×1 | 2818–2825 most often | +5343 | 3205.8 (includes the spin-up) |
| 45–49 (data to 48.39) | motor stopped | 25.1 (5–59) | +1 ×59, −1 ×26 | −1 ×78, −2 ×2, five spin-down values | +33 | — |

### The motor phase (20–36 s)

- **Rate:** 15,972 CC 6 messages in 16 s, 998.3/s; every whole second from 20 to 35 holds 998 or 999. Each CC 6
  is followed by one pitch bend, so the stream is about 2,000 messages/s, capped at about one pair per millisecond.
- **CC 6 advances 2 per message:** 15,679 of 15,972 deltas are +2 (127 are +1, 165 are +3, 1 is +4). The device
  sends at most about one message per millisecond and folds the ticks in between into it, so a decoder must accept
  multi-tick messages.
- **The timestamp advances about 2822 per message:** the eight most frequent deltas are 2819–2826 (9,665 of
  15,972), and the net over the phase is +45,159,496 for +31,984 ticks, **1411.9 per tick**.
- **Timer clock:** the net timer over the 16 s of host time is **2,822,469 per second**, 0.002 % from the
  2,822,400 Hz of the prior art. This number doesn't depend on the rpm or the ticks per revolution. At 3600
  ticks/rev and 33⅓ rpm the expected timer per tick is 2,822,400 · 60 / (3600 · 33⅓) = 1411.2; measured: 1411.9
  (+0.05 %). That is the ticks-per-revolution figure below restated (timer per second / ticks per second), not a
  second check of it.
- **Ticks per revolution:** 31,984 ticks in 16 s is 1999.0 ticks/s, so **3598.2 ticks/rev if the motor turned at
  exactly 33⅓** (−0.05 % from 3600). This can't separate "3600 ticks/rev and a motor 0.05 % slow" from
  "3598 ticks/rev and an exact motor": both fit, and so would the hypothesis's 3584 (28 × 128) with a motor 0.4 %
  fast. UNVERIFIED until a turn is counted mark to mark (M5).
- **Spin-up:** the first note 0 press is at 19.236 s. The 0.2 s windows after it give 500, 1000, 995 and 1000
  messages/s, and 1044, 3456, 3600 and 3609 ticks/rev at 33⅓, so the motor is at speed by about 19.6 s, roughly
  0.4 s after the press (`--phases 19.2-19.4,19.4-19.6,19.6-19.8,19.8-20`).

### By hand (2–8 s and 9–15 s)

- **CC 6 advances ±1 per message by hand:** +1 for 3,536 of 3,552 deltas forward (2–8 s), −1 for 3,610 of 3,647
  backward (9–15 s). Two-tick messages are rare (16 and 33).
- **CC 6 is signed, the timestamp is not:** going backwards the ticks fall (−3672) while the timer still rises
  (+15,241,219 unsigned), as a clock should. So direction comes from CC 6 alone.
- **The timestamp only covers 5.8 ms:** the 14-bit counter spans 16384 / 2,822,400 s = **5.805 ms**. The largest
  delta in the whole capture other than −1 and −2 is 16,304 (5.777 ms); every longer gap arrives as −1 (274 times)
  or −2 (7 times). Nothing suggests lost wraps: in 2–8 s the unsigned net timer is 14,829,937 = 5.254 s of the 5.349 s of
  data, plus 9 deltas at −1, each 5.8 ms or more; in 9–15 s it is 15,241,219 = 5.400 s plus 53 at −1. As signed
  deltas, gaps of 2.9–5.8 ms read negative (the 45–49 s values below), so a decoder must take them unsigned.

### CC 6 and pitch bend arrive as pairs

- The stream alternates strictly CC 6, pitch bend, CC 6, …: **29,323 pairs, every CC 6 is directly followed by
  its pitch bend** (the tool's "29323 followed directly by a pitch bend"). **29,248 of the 29,323 pairs fall in the same
  millisecond**; the other 75 straddle a millisecond boundary of the recording (1 ms apart).
- The initializer's preview (progress, 2026-10-19) gave "29,116 of 29,325 pairs" (method not recorded); the tool's
  count above is the cited one, and the capture holds no 29,325th CC 6 (29,323 CC 6 and 29,323 pitch bends).

### Note 0 on channel 1: a button, not a touch sensor

- The only other messages are two presses of note 0 on channel 1 (0-based channel 0), velocity 127, each with a note-off:
  **at 19.236 s for 95 ms and at 44.670 s for 110 ms**.
- The first comes just before the motor starts (at speed by ≈ 19.6 s), the second just before it spins down
  (985 messages/s at 44.6–44.8 s, 280/s at 44.8–45.0, 145/s at 45.0–45.2). So it is most likely the Play button,
  which starts and stops the platter (manual p.6). Which button it is: UNVERIFIED.
- **No touch message:** the 3 s hold (38–41 s) and the hand turns produced no note, CC or anything else besides
  CC 6 and pitch bend. Either the One has no platter touch sensor on MIDI, or it doesn't send it in this mode.
  UNVERIFIED; a touch must then be inferred from the speed (M4 state machine).

## The hold phase anomaly (38–41 s)

While Michael held the record still with the motor running, the One did not go quiet:

- **About 16 messages per second:** 50 CC 6 messages in 3 s, 16.7/s (16–18 per whole second).
- **CC 6 dithers ±1:** −1 ×24 and +1 ×26, net +2 over 3 s. The encoder is jittering by one tick around a
  standstill, most likely the platter (or record) moving minutely under the hand against the motor.
- **The timestamp changes by about −1 per message:** −1 ×49 and −2 ×1, a signed net of −51 over 3 s. It does not
  behave like a clock here at all.
- **When −1 appears:** over the whole capture, 274 pairs have a timestamp delta of exactly −1, and **every one
  of them came at least 5 ms (host time) after the previous pair**; none came sooner. The counter spans 5.805 ms.
  Host time is only a rough check, though: arrival jitters by several ms (1 ms resolution, plus USB and
  `arecordmidi` scheduling). Five real timestamps came after host gaps of 7 ms or more, for device intervals of
  4.28–5.65 ms (at 8.104, 14.543, 37.716, 44.885 and 44.899 s; at 37.716 s the host gap is 11 ms against 4.28 ms).
- **Hypothesis (UNVERIFIED): the counter saturates.** When more than 16,383 counts (5.8 ms) pass between ticks,
  the device sends the previous value − 1, i.e. the largest unsigned delta, rather than a wrapped value. So −1
  means "5.8 ms or more", not "an unknown number of wraps". The spin-down supports this: at 45.00–45.02 s the
  deltas grow −857, −701, −534, −358, −173 as signed, which is 15,527 to 16,211 unsigned (5.50–5.74 ms), and then
  stay at −1 (−2 seven times in the capture).

**What M5 must check about it:**

1. Whether the hold pattern (≈ 16/s, ±1 ticks, timestamp −1) repeats on both decks, at 33 and 45, with motor
   torque LOW and HIGH, and with a hand on the record versus on the platter edge (spec §6 step 4 holds the record).
2. Whether −1 (and −2) really mean "5.8 ms or more": in the full session captures, look for any −1 whose
   neighbours' device intervals put it under 5.8 ms, and for any unsigned delta between 16,304 and 16,382. Host
   gaps can't decide it (they jitter by several ms, above), so use slow, steady hand turns where the tick
   interval drifts slowly across 5.8 ms.
3. Whether the ±1 dither is real motion or encoder noise: hold the platter rigidly (motor off) and see whether
   CC 6 still moves.
4. Ticks per revolution: ten turns forward counted mark to mark (spec §6 step 3) to separate 3600 ticks/rev from
   a motor running 0.05 % slow (or 3584 from one running 0.4 % fast).
5. Which button note 0 ch 1 is (Play is the guess), and whether any touch message exists (spec §6 step 3: touch
   and release).

## What the M4 core must take from this

- CC 6 is a 7-bit running tick counter: unwrap it mod 128, take the signed delta, and accept up to ±4 (seen) per
  message. There are no sectors.
- The pitch bend is a 14-bit timestamp at ≈ 2,822,400 Hz: unwrap it as an **unsigned** delta mod 16384 (it never
  goes backwards), and treat −1 (16383 unsigned, and −2) as "5.8 ms or more": too slow to time (UNVERIFIED, above).
- Speed from the timestamp works only while ticks are under 5.8 ms apart. At one tick per message that is above
  1 / 5.805 ms = 172 ticks/s, **0.086 of 33⅓** (2000 ticks/s at 3600 ticks/rev); below that, time ticks with host arrival time.
  M4-02's MIN_TIMED_SPEED_RATIO 0.05 is under that limit and should be checked against it.
- Touch has to be inferred from speed; the hold phase gives the held-still signature.

## What the core sees

- **Command:** `tools/platter-run captures/2026-10-19-quick/platter.jsonl` runs the capture through the whole
  pure core in `mapping/rane-one-platter.js` with its defaults: decoder, speed estimator (1-Euro, D22) and state
  machine, with a heartbeat every 20 ms of `t_us`, as the plan's heartbeat rule says (M7 checks the glue's real timing). `expectedRatio` is 0 at the start and
  toggles 0 ↔ 1 at each note 0 ch 1 press, which assumes the button is Play (UNVERIFIED, D19).
  `tests/platter-run.test.mjs` checks M4-07's windows (3–7, 10–14, 21–36, 38.5–40.5, by 42.5 and after 46 s) on
  every update, samples and heartbeats alike, and that there are 0 glitches.
- **The two note-0 presses** are the lines marked `<== note 0 press` (19.236 s for 95 ms, 44.670 s for 110 ms).
  The markers are added here; the rest of the block is the tool's output as printed.
  Each one changes `expectedRatio` at the press. The state follows 406 ms later (spin-up done, T4) and 1 ms
  later (T8: the motor stops, so the spin-down runs under platter control).

```
captures/2026-10-19-quick/platter.jsonl: 58650 messages, 29323 samples, 31607 updates (heartbeat every 20 ms); expectedRatio: note 0 ch 1 presses toggle it 0 <-> 1 (assumed Play: UNVERIFIED)
  2.651 s  stopped        clock   ratio +0.000 (host)
  2.760 s  scratching     platter ratio +0.095 (timed)
  8.490 s  stopped        clock   ratio +0.000 (host)
  9.171 s  scratching     platter ratio -0.105 (timed)
 15.131 s  stopped        clock   ratio -0.007 (host)
 19.236 s  press note 0 ch 1 (95 ms)   <== note 0 press
 19.236 s  expectedRatio 1 (the press)
 19.642 s  motor_at_speed clock   ratio +1.002 (timed)
 37.654 s  scratching     platter ratio +0.843 (timed)
 37.791 s  held           platter ratio +0.007 (host)
 41.321 s  scratching     platter ratio +0.216 (timed)
 41.371 s  settling       platter ratio +0.995 (timed)
 42.004 s  motor_at_speed clock   ratio +1.005 (timed)
 44.670 s  press note 0 ch 1 (110 ms)   <== note 0 press
 44.670 s  expectedRatio 0 (the press)
 44.671 s  scratching     platter ratio +0.998 (timed)
 45.671 s  stopped        clock   ratio +0.007 (host)
control flips under 20 ms: 0
```

| What Michael did (s) | What the core says | Ratio on every update in the span (min to max) |
|---|---|---|
| hand forward, motor off (2–8) | `scratching` 2.760–8.490, `stopped` 8.490–9.171 at the turn | 3–7 s: +0.242 to +0.537 (3229 updates) |
| hand back, motor off (9–15) | `scratching` 9.171–15.131 | 10–14 s: −0.451 to −0.232 (2913 updates) |
| note 0 press (assumed Play), motor on, untouched (19.236–37.6) | `motor_at_speed` from 19.642 (T4) to 37.654, no control flip | 19.642–36 s: 0.9964 to 1.0040 (17,147 updates) |
| hand lands, record held (37.7–41.3) | `scratching` at 37.654 (T7), `held` from 37.791 (T10) | 38.5–40.5 s: −0.0116 to +0.0225 (133 updates) |
| release (≈ 41.3) | `scratching` 41.321 (T9), `settling` 41.371 (T11), `motor_at_speed` 42.004 (T13) | 42.004–44.67 s: 0.9972 to 1.0056 |
| note 0 press again, spin-down (44.670) | `scratching` 44.671 (T8), `stopped` from 45.671 (T12) | after 46 s: −0.0179 to +0.0054 (145 updates) |

- **Against the plan's expected timeline** (M4 plan, Real-capture check): every state is where the plan put it.
  `motor_at_speed` came at 19.642 s, not ≈ 19.75 s. `held` came at 37.791 s, ahead of the ≈ 37.9 s estimate.
  `stopped` came at 45.671 s, ahead of ≈ 45.9 s, so M4-07's "stopped after 46 s" holds with 0.33 s to spare.
  After 46 s the motor-off wander peaks at 0.0179, against a `STOPPED_RATIO` of 0.03.
- **The turn at 8.49–9.17 s** reads as `stopped`: the hand paused for longer than `STOP_MS` (250 ms) before it
  went back. With `expectedRatio` 0 the clock plays at 0 there, so it changes nothing audible.
- **No jump at any control change:** at all 8 control flips (2.760, 8.490, 9.171, 15.131, 37.654, 42.004, 44.671
  and 45.671 s), `position` moves by exactly that update's clock advance (takeover) or tick change (handback),
  0–2 ticks. The capture has no decoder-`untrusted` sample, so D24 never absorbs here.
- **Glitches (control flips lasting under 20 ms): 0.** The tool prints `control flips under 20 ms: 0`. The
  shortest span between two control flips is 681 ms (the clock span at the 8.49 s turn). The result doesn't
  depend on the tuning near the defaults: `TAKEOVER_MS` 0 or 5, `SETTLE_MS` 50 and `HANDBACK_TOL` 0.005 give the
  same 8 flips and 0 glitches. A `TAKEOVER_TOL` of 0.01 adds a `settling` → `scratching` → `settling` round at
  41.417–41.854 s (the release overshoot of +1 %), but it stays under platter control, so there are still 0
  glitches. So M5 has no glitch to revisit from this capture. It should re-run this on the full session captures,
  both decks, 45 rpm and torque LOW, where none of this is verified yet.
- **What this doesn't show:** `backspin` (T1–T3) and T5a/T6 never fire, because the capture has no backspin and
  no record held through Play. The state machine tests cover them on synthetic data only (`tests/platter-state.test.mjs`).
  Whether note 0 ch 1 is Play, and whether the spin-down should run under platter control (T8), are still
  UNVERIFIED (M5 check 5 above; M7 for T8).

## Output

Regenerated in M4-08: `analyze-platter` now counts −2 (16382 unsigned) as a marker like the core does (review #6),
so the phases with a −2 lose 16,382 timer counts each and gain a marker. Before, 38–41 s read "timer +16382".

```
captures/2026-10-19-quick/platter.jsonl: 58650 messages, 48.39 s
phase 2-8 s (data 2.651-8 s, 5.349 s): 3553 messages, 664.2/s (whole seconds 402-908)
  CC 6 delta (mod 128): +1 ×3536, +2 ×16
  timestamp delta (mod 16384): +3127 ×24, +2627 ×17, +3126 ×17, +3125 ×14, +3128 ×12, +3335 ×12, +3339 ×12, +3336 ×10, 2023 more values (3434 messages)
  net ticks +3568, timer +14829937 unsigned (4156.4 per tick, 2772469/s), 9 markers (-1/-2)
  ticks per revolution at 33.333 rpm: 1200.7
phase 9-15 s (6 s): 3647 messages, 607.8/s (whole seconds 217-762)
  CC 6 delta (mod 128): -2 ×33, -1 ×3610, +1 ×4
  timestamp delta (mod 16384): -1 ×53, +3722 ×16, +3622 ×15, +3728 ×15, +3729 ×13, +2738 ×10, +3723 ×10, +3762 ×10, 2047 more values (3505 messages)
  net ticks -3672, timer +15224837 unsigned (-4146.2 per tick, 2537473/s), 54 markers (-1/-2)
  ticks per revolution at 33.333 rpm: -1101.6
phase 20-36 s (16 s): 15972 messages, 998.3/s (whole seconds 998-999)
  CC 6 delta (mod 128): +1 ×127, +2 ×15679, +3 ×165, +4 ×1
  timestamp delta (mod 16384): +2822 ×1427, +2823 ×1425, +2824 ×1338, +2821 ×1292, +2820 ×1180, +2825 ×1145, +2819 ×931, +2826 ×927, 61 more values (6307 messages)
  net ticks +31984, timer +45159496 unsigned (1411.9 per tick, 2822469/s), 0 markers (-1/-2)
  ticks per revolution at 33.333 rpm: 3598.2
phase 38-41 s (3 s): 50 messages, 16.7/s (whole seconds 16-18)
  CC 6 delta (mod 128): -1 ×24, +1 ×26
  timestamp delta (mod 16384): -2 ×1, -1 ×49
  net ticks +2, timer 0 unsigned (0.0 per tick, 0/s), 50 markers (-1/-2)
  ticks per revolution at 33.333 rpm: 1.2
phase 41-44 s (3 s): 2677 messages, 892.3/s (whole seconds 680-999)
  CC 6 delta (mod 128): -1 ×1, +1 ×47, +2 ×2590, +3 ×39
  timestamp delta (mod 16384): +2821 ×164, +2822 ×161, +2820 ×156, +2823 ×149, +2824 ×149, +2819 ×140, +2818 ×126, +2825 ×125, 139 more values (1507 messages)
  net ticks +5343, timer +7591176 unsigned (1420.8 per tick, 2530392/s), 4 markers (-1/-2)
  ticks per revolution at 33.333 rpm: 3205.8
phase 45-49 s (data 45-48.39 s, 3.39 s): 85 messages, 25.1/s (whole seconds 5-59)
  CC 6 delta (mod 128): -1 ×26, +1 ×59
  timestamp delta (mod 16384): -857 ×1, -701 ×1, -534 ×1, -358 ×1, -173 ×1, -2 ×2, -1 ×78
  net ticks +33, timer +79297 unsigned (2402.9 per tick, 23391/s), 80 markers (-1/-2)
  ticks per revolution at 33.333 rpm: 17.5
29323 CC 6, 29323 followed directly by a pitch bend (29248 in the same millisecond); 29323 pitch bends
note 0 ch 1 at 19.236 s for 95 ms
note 0 ch 1 at 44.670 s for 110 ms
```
