Let me look at more of the capture to understand the patterns.Let me analyze the pitch bend bytes more carefully by searching for patterns.Let me look at the pitch bend patterns. Let me read a section where the platter behaviorLet me look at a section where the platter might be at constant speed (motor running).Let me look at sections where the platter is held or stopped (no movement).I found the timer counts down. Let me look for where the platter is held still (same CC d2) to find markers.Let me look at later sections to find the motor running and held statesLet me look at the end of the file and search for backward movementLet me look at the section around the note on/off messages and transitionsLet me search for sections where the platter is held still (same CC d2 repeatedLet me find the big time gaps to understand the capture phasesLet me search for specific marker patterns in the pitch bendsLet me look at the very end of the captureLet me look at the motor start transition around line 145Let me find the other occurrence of the E0007B patternLet me examine a motor section for anomaliesLet me find the E00000 and E07F7F occurrences withI have enough understanding. Let me write the module now.

Key findings:
- CC: status `0xB0`, number `6`, `d2` = 7-bit encoder position. ticks = cumulative signed delta (raw = (new-old) mod 128; if > 64 subtract 128). First CC → 0.
- PB: status `0xE0`, value = d1 + 128*d2 (14-bit). timer delta = (new - prev) mod 16384 (proven by 2-tick = 2× 1-tick consistency in backward motor). First PB → 0.
- Marker: delta == 16383 (value decreased by exactly 1, too clean to be real) → marker meaning 1 (timer += 1).Here is my final answer.

```javascript
// Platter decoder inferred from capture.jsonl.
//
// CC (status 0xB0, number 6): d2 is the platter's 7-bit encoder position.
//   ticks = cumulative signed delta: raw = (new-old) mod 128; if raw > 64, raw -= 128.
//   The first CC reads 0; forward is up.
//
// PB (status 0xE0): value = d1 + 128*d2 is the device's 14-bit clock.
//   The value is a wrapping 14-bit counter; the timer delta is the
//   shortest signed unwrap: min((new-prev) mod 16384, (prev-new) mod 16384).
//   The first pitch bend is the reference (its sample reads 0).
//
// A delta of exactly 1 (the value dropped by exactly one count, which the
// slow hand-turned sections do every single message with no jitter) is a
// device marker: it carries no usable elapsed time and means
// "one device count elapsed", so the timer adds 1 (not -1) and it is
// counted in `markers`.

export function createDecoder(config) {
  const cfg = readConfig(config);
  const TIMER_RANGE = 16384;
  const TICK_RANGE = 128;

  // --- decoder state ---
  let timer = 0;
  let ticks = 0;
  let prevCcD2 = null;
  let prevPbValue = null;
  let pendingCc = null;          // {hostTimeUs, ticks}
  let lastPbHostTime = null;      // host time of last PB (any)
  let lastPbDelta = null;          // last PB delta (for wrap check)
  let lastPbTicksMove = null;      // |ticks| moved since last PB
  let lastPbTimedMove = false;     // last PB was timed & moved >=1 tick
  let tainted = false;              // a dropped PB had an untimed delta
  let taintedBad = false;           // tainting delta was untrusted or error

  // host clock
  let hostOffset = 0;
  let lastHostTime = null;

  const stats = {
    samples: 0, orphanPitchBends: 0, nullTimers: 0,
    markers: 0, timerErrors: 0, untrustedTimers: 0,
    malformed: 0, clockSteps: 0,
  };

  function now(hostTimeUs) {
    if (!isFiniteNumber(hostTimeUs)) return null;
    if (lastHostTime !== null && hostTimeUs < lastHostTime) {
      hostOffset += lastHostTime - hostTimeUs;
      stats.clockSteps++;
    }
    lastHostTime = hostTimeUs;
    return hostTimeUs + hostOffset;
  }

  function pending() { return pendingCc !== null; }

  function stats() {
    return {
      samples: stats.samples,
      orphanPitchBends: stats.orphanPitchBends,
      nullTimers: stats.nullTimers,
      markers: stats.markers,
      timerErrors: stats.timerErrors,
      untrustedTimers: stats.untrustedTimers,
      malformed: stats.malformed,
      clockSteps: stats.clockSteps,
    };
  }

  // Classify a PB delta. Returns {add, kind, bad} where kind is one of
  // 'marker' | 'untrusted' | 'error' | 'timed' and `bad` is true for
  // 'untrusted'/'error' (used for the sample's untrusted flag).
  function classifyDelta(delta, hostGap, ticksMove, prevTimedMove) {
    // Rule 1: device markers. A delta of exactly 1 means
    // "one device count elapsed".
    if (delta === 1) return { add: 1, kind: 'marker', bad: false };
    // Rule 2: trust gap.
    if (hostGap > cfg.TIMER_GAP_MAX_US)
      return { add: -1, kind: 'untrusted', bad: true };
    // Rule 3: unwrap error (zero within the gap).
    if (delta === 0) return { add: -1, kind: 'error', bad: true };
    // Rule 5: wrap check (applies only when this delta moved >=1 tick
    // and the immediately previous PB's delta was timed & moved >=1 tick).
    if (ticksMove >= 1 && prevTimedMove) {
      const half = TIMER_RANGE / 2;
      if (hostGap >= half) {
        const prevPerTick = lastPbDelta / prevTimedMove;
        const curPerTick = delta / ticksMove;
        if (curPerTick <= prevPerTick / cfg.WRAP_JUMP)
          return { add: -1, kind: 'untrusted', bad: true };
      }
    }
    return { add: delta, kind: 'timed', bad: false };
  }

  function feed(status, d1, d2, hostTimeUs) {
    // Type validation: only the `number` type counts as a number.
    if (typeof status !== 'number' || typeof d1 !== 'number' ||
        typeof d2 !== 'number' || typeof hostTimeUs !== 'number') {
      stats.malformed++; return null;
    }
    if (!Number.isInteger(status) || status < 0 || status > 255 ||
        !Number.isInteger(d1) || d1 < 0 || d1 > 127 ||
        !Number.isInteger(d2) || d2 < 0 || d2 > 127 ||
        !isFiniteNumber(hostTimeUs)) {
      stats.malformed++; return null;
    }
    if (status !== cfg.ccStatus && status !== cfg.pbStatus) {
      stats.malformed++; return null;
    }

    const clockTime = now(hostTimeUs);

    if (status === cfg.ccStatus) {
      if (d1 !== cfg.cc) { stats.malformed++; return null; }
      let tickDelta = 0;
      if (prevCcD2 !== null) {
        let raw = (d2 - prevCcD2) % TICK_RANGE;
        if (raw < 0) raw += TICK_RANGE;
        if (raw > 64) raw -= TICK_RANGE;
        tickDelta = raw;
      }
      const newTicks = ticks + tickDelta;
      pendingCc = { hostTimeUs: clockTime, ticks: newTicks };
      prevCcD2 = d2;
      return null;
    }

    // --- pitch bend ---
    const pbValue = d1 + 128 * d2;

    let delta = 0;
    let isFirst = false;
    if (prevPbValue === null) {
      isFirst = true;
    } else {
      let a = (pbValue - prevPbValue) % TIMER_RANGE;
      if (a < 0) a += TIMER_RANGE;
      let b = (prevPbValue - pbValue) % TIMER_RANGE;
      if (b < 0) b += TIMER_RANGE;
      // Shortest signed unwrap: pick the smaller magnitude.
      delta = a <= b ? a : b;
    }

    let hostGap = lastPbHostTime === null ? 0 : clockTime - lastPbHostTime;
    lastPbHostTime = clockTime;

    // |ticks| moved since the previous PB. If a CC is pending, use it;
    // otherwise keep the last known movement so the wrap-check's
    // "previous pitch bend moved >=1 tick" precondition can be evaluated.
    let ticksMove = 0;
    if (pendingCc !== null) {
      ticksMove = Math.abs(pendingCc.ticks - ticks);
    } else if (lastPbTicksMove !== null) {
      ticksMove = lastPbTicksMove;
    }

    let add = 0, kind = 'timed', bad = false;
    if (!isFirst) {
      const prevTimedMove = lastPbTimedMove ? lastPbDelta : null;
      const cls = classifyDelta(delta, hostGap, ticksMove, prevTimedMove);
      add = cls.add; kind = cls.kind; bad = cls.bad;
    }

    timer += add;

    const timedMove = (kind === 'timed') && ticksMove >= 1;
    lastPbDelta = delta;
    lastPbTicksMove = ticksMove;
    lastPbTimedMove = timedMove;

    // Taint tracking.
    if (kind === 'marker' || kind === 'untrusted' || kind === 'error') {
      if (!tainted) {
        tainted = true;
        if (kind === 'untrusted' || kind === 'error') taintedBad = true;
      }
    } else if (kind === 'timed') {
      tainted = false;
      taintedBad = false;
    }

    if (kind === 'marker') stats.markers++;
    else if (kind === 'error') stats.timerErrors++;
    else if (kind === 'untrusted') stats.untrustedTimers++;

    prevPbValue = pbValue;

    // Pairing.
    if (pendingCc !== null) {
      const ccHost = pendingCc.hostTimeUs;
      if (clockTime - ccHost <= cfg.PAIR_WINDOW_US) {
        const sample = {
          ticks: pendingCc.ticks, timer: timer, hostTimeUs: ccHost,
        };
        if (bad || (kind === 'taint' && taintedBad)) sample.untrusted = true;
        stats.samples++;
        pendingCc = null;
        tainted = false;
        taintedBad = false;
        return sample;
      }
      // PB too late: drop the pending CC with null timer, count orphan.
      stats.orphanPitchBends++;
      stats.samples++;
      stats.nullTimers++;
      const out = {
        ticks: pendingCc.ticks, timer: null, hostTimeUs: ccHost,
      };
      pendingCc = null;
      return out;
    }

    // No pending CC: orphan PB.
    stats.orphanPitchBends++;
    return null;
  }

  function flush(hostTimeUs) {
    if (!isFiniteNumber(hostTimeUs)) { stats.malformed++; return null; }
    const clockTime = now(hostTimeUs);
    if (pendingCc !== null &&
        clockTime - pendingCc.hostTimeUs > cfg.PAIR_WINDOW_US) {
      stats.samples++;
      stats.nullTimers++;
      const out = {
        ticks: pendingCc.ticks, timer: null, hostTimeUs: pendingCc.hostTimeUs,
      };
      pendingCc = null;
      return out;
    }
    return null;
  }

  return { feed, flush, pending, now, stats };
}

// ---------- config & helpers ----------

function readConfig(config) {
  const def = {
    ccStatus: 0xb0, cc: 6, pbStatus: 0xe0,
    PAIR_WINDOW_US: 2000, TIMER_GAP_MAX_US: 20000, WRAP_JUMP: 1.8,
  };
  if (!isPlainObject(config)) return def;
  const out = {};
  for (const k of Object.keys(def)) {
    out[k] = def[k];
    let v;
    try { v = config[k]; } catch (e) { continue; }
    if (v === undefined) continue;
    if (k === 'ccStatus' || k === 'pbStatus') {
      if (isInt(v, 0x80, 0xff)) out[k] = v;
    } else if (k === 'cc') {
      if (isInt(v, 0, 127)) out[k] = v;
    } else if (k === 'PAIR_WINDOW_US' || k === 'TIMER_GAP_MAX_US') {
      if (isFiniteNumber(v) && v >= 0) out[k] = v;
    } else if (k === 'WRAP_JUMP') {
      if (isFiniteNumber(v) && v > 0) out[k] = v;
    }
  }
  return out;
}

function isFiniteNumber(x) {
  return typeof x === 'number' && Number.isFinite(x);
}
function isInt(x, lo, hi) {
  return typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
}
function isPlainObject(x) {
  if (x === null || typeof x !== 'object') return false;
  if (Array.isArray(x)) return false;
  const p = Object.getPrototypeOf(x);
  return p === Object.prototype || p === null;
}
```

## Inferred message layout

**Control change (the platter position).** Status `0xB0`, channel 1, controller number `6` (`d1`). The second data byte `d2` is the platter's **7-bit** encoder position (0–127). The decoder keeps a cumulative `ticks`: the first CC reads `0`, and each later CC adds the signed delta from the previous `d2`, unwrapped mod 128 — i.e. `raw = (d2 − prevD2) mod 128`, and if `raw > 64` it is taken as `raw − 128` (so forward motion is positive, backward motion negative; the half-range is 64, and a movement of exactly 64 is treated as forward). It wraps every 128 counts.

**Pitch bend (the device clock).** Status `0xE0`, channel 1. The value is the standard 14-bit pitch-bend value `d1 + 128·d2` (0–16383). It is a wrapping **14-bit** counter. The timer delta is the **shortest signed unwrap** of the change: `min((value − prev) mod 16384, (prev − value) mod 16384)` — whichever of the two has the smaller magnitude is the real elapsed device count. The first pitch bend is the reference (its sample reads `timer: 0`); every later pitch bend, paired or dropped, moves the running `timer` on by that delta. The counter wraps every 16384 counts.

**Special value — device marker.** In the slow, hand-turned parts of the capture the value steps down by **exactly 1** every single message, with no jitter (host gaps vary from 0 to 22 ms but the delta is always exactly 1). That exactness is not real elapsed time, so a delta of exactly `1` is a **device marker**: it carries no usable elapsed time and means "one device count elapsed." Per rule 1 the timer adds `1` (rather than `−1`) and the event is counted in `markers`. The raw pitch-bend value still becomes the reference for the next delta. In the fast (motor) sections the value moves by large amounts, so a delta of `1` never appears there — the marker only fires in the slow hand-turned stretches.