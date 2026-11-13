I'll analyze the capture using read-only tools. Let me sample different sections and check what other messages appear.Let me look at the end of the capture, the note on/off messages, and other CC numbers.Interesting - the end shows PB decrementing by exactly 1 per message during tiny CC wiggles. Let me examine more sections to understand the PB encoding.The PB deltas are smooth while host times are ms-quantised — the device timestamps tick events with its own clock. Let me look at transition zones: before the end section, around the note on/off events, and the motor-run section.Now let me sample more sections to find the steady motor run, backward motion, and any gaps.The motor run shows steady ~2821 counts/ms with CC stepping +2/ms. Let me examine more sections: the second note-on area, and a few spots in between to find dropouts or backward turns.Key discovery: during the touch/yank at t≈44684-44713, counts-per-tick stays ~1414 even with +3 tick jumps. Let me spot-check more regions to map the whole capture structure and find anomalies.Let me find where the hold section before the first touch begins (transition into markers), and check the area before t=16472.The hold sections confirm markers. Now let me map the middle of the capture (lines 400–14400) to find backward motion, dropouts, or other anomalies.Let me check for backward motion sections and any other anomalies in the middle regions.The model is now clear. Let me verify message totals and confirm all CCs are number 6 on channel 1.Analysis complete. The capture decodes cleanly with a consistent model. Here is the module:

```javascript
// Platter decoder for one deck of a motorised DJ controller.
//
// Message model inferred from capture.jsonl:
//   CC 0xB0 #6 (ch 1): platter position, 7-bit counter in d2, wraps mod 128.
//                      Increasing = forward (127 -> 0), decreasing = backward.
//   PB 0xE0   (ch 1): device clock, 14-bit value d1 + 128*d2, wraps mod 16384.
//                      Free-running up-counter, ~2.82 counts/us (~2820 counts/ms,
//                      measured in the steady motor run), so one full 16384-count
//                      range takes ~5.81 ms of host time.
//   Special delta 16383 (raw value steps down by exactly 1): device marker for
//                      "period since last report exceeded one full counter range,
//                      no valid timing". Seen in every hold/stopped stretch. It
//                      means one whole range elapsed, so it adds 16384.
//   Note on/off (0x90/0x80 note 0): platter touch; not this deck's CC/PB.

const CC_WRAP = 128;       // 7-bit position counter
const TIMER_WRAP = 16384;  // 14-bit device clock

const DEFAULTS = {
  ccStatus: 0xB0,
  cc: 6,
  pbStatus: 0xE0,
  PAIR_WINDOW_US: 2000,
  TIMER_GAP_MAX_US: 20000,
  WRAP_JUMP: 1.8,
  // Constants inferred from the capture (may be overridden via config):
  TIMER_RANGE_US: 5810,  // host time for the device clock to run through its whole 16384 range
  MARKER_DELTA: 16383,   // the reserved "no valid timing" delta (value decrements by 1)
  MARKER_ADD: 16384,     // what a marker means: one whole range of the device clock
};

function readConfig(config) {
  const d = {
    ccStatus: DEFAULTS.ccStatus, cc: DEFAULTS.cc, pbStatus: DEFAULTS.pbStatus,
    PAIR_WINDOW_US: DEFAULTS.PAIR_WINDOW_US, TIMER_GAP_MAX_US: DEFAULTS.TIMER_GAP_MAX_US,
    WRAP_JUMP: DEFAULTS.WRAP_JUMP, TIMER_RANGE_US: DEFAULTS.TIMER_RANGE_US,
    MARKER_DELTA: DEFAULTS.MARKER_DELTA, MARKER_ADD: DEFAULTS.MARKER_ADD,
  };
  try {
    if (config === null || config === undefined || typeof config !== 'object' || Array.isArray(config)) {
      return d;
    }
    const raw = {};
    for (const k in d) raw[k] = config[k]; // a throwing getter means every default
    const out = {};
    for (const k in d) out[k] = d[k];
    const intIn = (x, lo, hi) => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
    const finGE = (x, lo) => typeof x === 'number' && Number.isFinite(x) && x >= lo;
    const finGT = (x, lo) => typeof x === 'number' && Number.isFinite(x) && x > lo;
    if (intIn(raw.ccStatus, 0x80, 0xFF)) out.ccStatus = raw.ccStatus;
    if (intIn(raw.cc, 0, 127)) out.cc = raw.cc;
    if (intIn(raw.pbStatus, 0x80, 0xFF)) out.pbStatus = raw.pbStatus;
    if (finGE(raw.PAIR_WINDOW_US, 0)) out.PAIR_WINDOW_US = raw.PAIR_WINDOW_US;
    if (finGE(raw.TIMER_GAP_MAX_US, 0)) out.TIMER_GAP_MAX_US = raw.TIMER_GAP_MAX_US;
    if (finGT(raw.WRAP_JUMP, 0)) out.WRAP_JUMP = raw.WRAP_JUMP;
    if (finGT(raw.TIMER_RANGE_US, 0)) out.TIMER_RANGE_US = raw.TIMER_RANGE_US;
    if (intIn(raw.MARKER_DELTA, 1, TIMER_WRAP - 1)) out.MARKER_DELTA = raw.MARKER_DELTA;
    if (intIn(raw.MARKER_ADD, 0, 9007199254740991)) out.MARKER_ADD = raw.MARKER_ADD;
    return out;
  } catch (e) {
    return d;
  }
}

export function createDecoder(config) {
  const cfg = readConfig(config);
  const halfRangeUs = cfg.TIMER_RANGE_US / 2;

  // Host clock (wall clock that may step backwards).
  let clockOffset = 0;
  let lastRaw = null;

  // Platter position.
  let ticks = 0;
  let haveCC = false;
  let prevCCValue = 0;
  let pendingCC = null; // { ticks, time } while a CC is held

  // Device clock.
  let timer = 0;
  let havePB = false;
  let prevPBValue = 0;
  let prevPBTime = 0;
  let ticksAtPrevPB = 0;
  let prevTimed = false;
  let prevTicksMoved = 0;
  let prevCountsPerTick = 0;

  // Taint from dropped pitch bends with untimed deltas.
  let tainted = false;
  let taintBad = false; // at least one tainting drop was untrusted or an unwrap error

  const st = {
    samples: 0, orphanPitchBends: 0, nullTimers: 0, markers: 0,
    timerErrors: 0, untrustedTimers: 0, malformed: 0, clockSteps: 0,
  };

  const isInt = (x) => typeof x === 'number' && Number.isInteger(x);
  const isFin = (x) => typeof x === 'number' && Number.isFinite(x);

  function stepClock(t) {
    if (lastRaw !== null && t < lastRaw) {
      clockOffset += lastRaw - t;
      st.clockSteps += 1;
    }
    lastRaw = t;
    return t + clockOffset;
  }

  function releasePendingNull() {
    const s = { ticks: pendingCC.ticks, timer: null, hostTimeUs: pendingCC.time };
    pendingCC = null;
    st.samples += 1;
    st.nullTimers += 1;
    return s;
  }

  function feedCC(value, time) {
    if (!haveCC) {
      haveCC = true;
      ticks = 0;
    } else {
      let d = (value - prevCCValue) & (CC_WRAP - 1);
      if (d > CC_WRAP / 2) d -= CC_WRAP; // signed unwrap; forward is up
      ticks += d;
    }
    prevCCValue = value;
    const out = pendingCC !== null ? releasePendingNull() : null;
    pendingCC = { ticks: ticks, time: time };
    return out;
  }

  function feedPB(value, time) {
    let kind = 'timed';
    let delta = 0;
    let ticksMoved = 0;
    let untrusted = false;
    const paired = pendingCC !== null && (time - pendingCC.time) <= cfg.PAIR_WINDOW_US;

    if (!havePB) {
      kind = 'first'; // reference pitch bend: no delta, timer reads 0
    } else {
      delta = (value - prevPBValue) & (TIMER_WRAP - 1);
      const gap = time - prevPBTime;
      ticksMoved = Math.abs(ticks - ticksAtPrevPB);
      if (delta === cfg.MARKER_DELTA) {
        kind = 'marker'; // device marker, whatever the host gap
        st.markers += 1;
        timer += cfg.MARKER_ADD;
      } else if (gap > cfg.TIMER_GAP_MAX_US) {
        kind = 'untrusted'; // trust gap
        st.untrustedTimers += 1;
        timer -= 1;
        untrusted = true;
      } else if (delta === 0) {
        kind = 'error'; // unwrap error
        st.timerErrors += 1;
        timer -= 1;
        untrusted = true;
      } else if (paired && tainted) {
        kind = 'taint';
        timer -= 1;
        untrusted = taintBad;
      } else if (
        ticksMoved >= 1 && prevTimed && prevTicksMoved >= 1 &&
        gap >= halfRangeUs &&
        (delta / ticksMoved) * cfg.WRAP_JUMP <= prevCountsPerTick
      ) {
        kind = 'untrusted'; // hidden wrap
        st.untrustedTimers += 1;
        timer -= 1;
        untrusted = true;
      } else {
        timer += delta; // timed delta
      }
    }

    if (paired) {
      tainted = false;
      taintBad = false;
    } else if (kind === 'marker') {
      tainted = true;
    } else if (kind === 'untrusted' || kind === 'error') {
      tainted = true;
      taintBad = true;
    }

    // Every pitch bend becomes the reference for the next delta.
    prevTimed = kind === 'timed';
    prevTicksMoved = ticksMoved;
    prevCountsPerTick = ticksMoved > 0 ? delta / ticksMoved : 0;
    prevPBValue = value;
    prevPBTime = time;
    ticksAtPrevPB = ticks;
    havePB = true;

    if (pendingCC === null) {
      st.orphanPitchBends += 1;
      return null;
    }
    if ((time - pendingCC.time) <= cfg.PAIR_WINDOW_US) {
      const s = { ticks: pendingCC.ticks, timer: timer, hostTimeUs: pendingCC.time };
      if (untrusted) s.untrusted = true;
      pendingCC = null;
      st.samples += 1;
      return s;
    }
    st.orphanPitchBends += 1; // too late to pair: dropped, pending CC released bare
    return releasePendingNull();
  }

  return {
    feed(status, d1, d2, hostTimeUs) {
      if (!isInt(status) || status < 0 || status > 255) { st.malformed += 1; return null; }
      if (!isInt(d1) || d1 < 0 || d1 > 127) { st.malformed += 1; return null; }
      if (!isInt(d2) || d2 < 0 || d2 > 127) { st.malformed += 1; return null; }
      if (!isFin(hostTimeUs)) { st.malformed += 1; return null; }
      if (status !== cfg.ccStatus && status !== cfg.pbStatus) { st.malformed += 1; return null; }
      if (status === cfg.ccStatus && d1 !== cfg.cc) { st.malformed += 1; return null; }
      const time = stepClock(hostTimeUs);
      if (status === cfg.ccStatus) return feedCC(d2, time);
      return feedPB(d1 + 128 * d2, time);
    },
    flush(hostTimeUs) {
      if (!isFin(hostTimeUs)) { st.malformed += 1; return null; }
      const time = stepClock(hostTimeUs);
      if (pendingCC !== null && (time - pendingCC.time) > cfg.PAIR_WINDOW_US) {
        return releasePendingNull();
      }
      return null;
    },
    pending() {
      return pendingCC !== null;
    },
    now(hostTimeUs) {
      if (!isFin(hostTimeUs)) return null;
      return stepClock(hostTimeUs);
    },
    stats() {
      return {
        samples: st.samples,
        orphanPitchBends: st.orphanPitchBends,
        nullTimers: st.nullTimers,
        markers: st.markers,
        timerErrors: st.timerErrors,
        untrustedTimers: st.untrustedTimers,
        malformed: st.malformed,
        clockSteps: st.clockSteps,
      };
    },
  };
}
```

## Message layout inferred from the capture

**Deck traffic (all channel 1):** the capture holds only three message shapes: `B0 06 vv` (29323×), `E0 ll mm` (29323×), and four touch events `90 00 7F` / `80 00 00`. Reports always come as a CC immediately followed by a pitch bend at the same host instant (host times are ms-quantised).

- **Position — CC `0xB0`, controller 6:** the platter's tick counter, **7 bits** wide, carried in `d2` (`d1` is the constant 6). It **wraps mod 128**: forward motion increments (…, 126, 127, 0, 1, …), backward decrements (…, 0, 127, 126, …). Both single steps and multi-tick jumps occur (e.g. +2 per report in the motor run, +3 during the fast yank at t≈44.68s, −1/−2 in holds), so decoding is a signed unwrap (jump > 64 counts as backward). Forward = increasing.

- **Time — pitch bend `0xE0`:** the device's clock, **14 bits** wide, assembled as `d1 + 128·d2` (standard pitch-bend packing, confirmed by `FORMAT.md`). It is a free-running **up-counter that wraps mod 16384** (…16265 → 79…), counting **≈ 2.82 counts/µs** — the steady motor run advances ≈ 2820 counts per 1 ms report (deltas 2817–2834; hand braking shows counts/tick rising smoothly with the tick period, proving it measures time, not angle). One full range therefore takes ≈ **5.81 ms** of host time (half ≈ 2.905 ms, used for the wrap check; exposed as `TIMER_RANGE_US`).

- **Marker (special value):** a delta of **16383** — the raw value stepping *down* by exactly one — is not a time. It appears in every slow/stopped stretch (capture start 7829→7820, the long hold 11221→…→11132, the ending hold 6019→5968) precisely when the period since the previous report exceeded one full counter range (≥ ~5.8 ms), with host gaps from 6 ms to ~0.5 s all producing the identical −1 step. It means "the clock ran through a whole range with no usable measurement", so it adds **one full range, 16384** (`MARKER_ADD`), never −1, and is never untrusted.

- **Near-marker deltas:** twice a delta of 16382 (−2) appears (t≈14.671 s, t≈45.789 s) — a marker report lost in transit. It is *not* the reserved value, so it goes through the normal rules (the 6 ms-gap one is a genuine huge timed delta; the 189 ms-gap one hits the trust-gap rule and is untrusted).

- **Touch:** note on/off `0x90/0x80` note 0 marks platter touches; it is neither `ccStatus` nor `pbStatus`, so feeding it counts as `malformed` (the capture's 4 note messages → `malformed: 4`, no other state change).

- No zero deltas (unwrap errors) and no backwards host-time steps occur in this capture; every CC pairs with its following pitch bend (gap 0–1000 µs ≤ 2000 µs), so a full decode yields `samples: 29323`, `nullTimers: 0`, `orphanPitchBends: 0`.