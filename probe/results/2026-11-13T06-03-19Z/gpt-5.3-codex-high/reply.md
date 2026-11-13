I’ll infer the platter protocol directly from `FORMAT.md` and `capture.jsonl`, then provide a single ES module implementing `createDecoder(config)` with all required pairing, timer, trust, wrap, and stats rules. I’m starting by reading the relevant local files now.Using `brainstorming` to structure the inference and implementation approach before drafting the module. I’m reading that skill now and will follow it while decoding the capture.I’ve confirmed the spec details; next I’m inspecting `capture.jsonl` itself to infer the actual platter CC/PB bytes, counter widths, wrap behavior, and marker deltas.I’m now checking the tail of the capture to confirm wrap direction and any recurring special timer deltas (markers) that appear near stops/holds.```javascript
export function createDecoder(config) {
  const defaults = {
    ccStatus: 0xb0,
    cc: 6,
    pbStatus: 0xe0,
    PAIR_WINDOW_US: 2000,
    TIMER_GAP_MAX_US: 20000,
    WRAP_JUMP: 1.8,
  };

  const cfg = readConfig(config, defaults);

  const PB_RANGE = 16384;
  const CC_RANGE = 128;
  const MARKER_DELTA = 16383; // inferred from capture
  const MARKER_ADD = 0; // inferred marker meaning: no elapsed timer counts

  const counters = {
    samples: 0,
    orphanPitchBends: 0,
    nullTimers: 0,
    markers: 0,
    timerErrors: 0,
    untrustedTimers: 0,
    malformed: 0,
    clockSteps: 0,
  };

  let lastRawHostTime = null;
  let hostOffset = 0;

  let haveCc = false;
  let lastCcValue = 0;
  let ticks = 0;
  let pendingCc = null; // { ticks, hostTimeUs }

  let havePb = false;
  let lastPbRaw = 0;
  let lastPbHostTime = 0;
  let lastPbTicks = 0;
  let timer = 0;

  // Immediate-previous PB metadata for wrap check.
  let prevPbTimed = false;
  let prevPbDelta = 0;
  let prevPbHostGap = 0;
  let prevPbTickMoveAbs = 0;

  // Taint state from dropped untimed PBs since last paired PB.
  let taintActive = false;
  let taintHasUntrustedOrError = false;

  function isFiniteNumber(v) {
    return typeof v === "number" && Number.isFinite(v);
  }

  function isIntInRange(v, min, max) {
    return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
  }

  function mapHostTime(hostTimeUs) {
    if (lastRawHostTime !== null && hostTimeUs < lastRawHostTime) {
      hostOffset += lastRawHostTime - hostTimeUs;
      counters.clockSteps += 1;
    }
    lastRawHostTime = hostTimeUs;
    return hostTimeUs + hostOffset;
  }

  function makeNullTimerSampleAndClearPending() {
    const p = pendingCc;
    pendingCc = null;
    counters.samples += 1;
    counters.nullTimers += 1;
    return { ticks: p.ticks, timer: null, hostTimeUs: p.hostTimeUs };
  }

  function unwrapCcDelta(prev, next) {
    let d = next - prev;
    if (d > CC_RANGE / 2) d -= CC_RANGE;
    else if (d < -CC_RANGE / 2) d += CC_RANGE;
    return d;
  }

  function processCc(d2, hostTimeUs) {
    if (!haveCc) {
      haveCc = true;
      lastCcValue = d2;
      ticks = 0;
    } else {
      ticks += unwrapCcDelta(lastCcValue, d2);
      lastCcValue = d2;
    }

    const newPending = { ticks, hostTimeUs };

    if (pendingCc !== null) {
      const out = makeNullTimerSampleAndClearPending();
      pendingCc = newPending;
      return out;
    }

    pendingCc = newPending;
    return null;
  }

  function processPb(d1, d2, hostTimeUs) {
    const raw = d1 + (d2 << 7);

    const hadPending = pendingCc !== null;
    let pendingTooOld = false;
    let willPair = false;

    if (hadPending) {
      const age = hostTimeUs - pendingCc.hostTimeUs;
      if (age <= cfg.PAIR_WINDOW_US) willPair = true;
      else pendingTooOld = true;
    }

    const pbTicks = hadPending ? pendingCc.ticks : ticks;

    let sampleUntrusted = false;

    if (!havePb) {
      havePb = true;
      lastPbRaw = raw;
      lastPbHostTime = hostTimeUs;
      lastPbTicks = pbTicks;
      prevPbTimed = false;
      prevPbDelta = 0;
      prevPbHostGap = 0;
      prevPbTickMoveAbs = 0;
    } else {
      let delta = raw - lastPbRaw;
      if (delta < 0) delta += PB_RANGE;

      const hostGap = hostTimeUs - lastPbHostTime;
      const tickMoveAbs = Math.abs(pbTicks - lastPbTicks);

      let timerAdd = delta;
      let isMarker = false;
      let isUntrusted = false;
      let isTimerError = false;
      let timedDelta = false;

      // Rule 1: device marker.
      if (delta === MARKER_DELTA) {
        isMarker = true;
        counters.markers += 1;
        timerAdd = MARKER_ADD;
      }
      // Rule 2: trust gap.
      else if (hostGap > cfg.TIMER_GAP_MAX_US) {
        isUntrusted = true;
        counters.untrustedTimers += 1;
        timerAdd = -1;
      }
      // Rule 3: unwrap error.
      else if (delta === 0) {
        isTimerError = true;
        counters.timerErrors += 1;
        timerAdd = -1;
      }
      // Rule 4: taint (paired PB only).
      else if (willPair && taintActive) {
        timerAdd = -1;
        if (taintHasUntrustedOrError) sampleUntrusted = true;
      }
      // Rule 5 + timed path.
      else {
        let wrapUntrusted = false;

        if (tickMoveAbs >= 1 && prevPbTimed && prevPbTickMoveAbs >= 1) {
          const currentCountsPerTick = delta / tickMoveAbs;
          const prevCountsPerTick = prevPbDelta / prevPbTickMoveAbs;
          const halfRunHost = (prevPbHostGap * PB_RANGE) / (2 * prevPbDelta);

          if (
            hostGap >= halfRunHost &&
            currentCountsPerTick * cfg.WRAP_JUMP <= prevCountsPerTick
          ) {
            wrapUntrusted = true;
          }
        }

        if (wrapUntrusted) {
          isUntrusted = true;
          counters.untrustedTimers += 1;
          timerAdd = -1;
        } else {
          timedDelta = true;
        }
      }

      timer += timerAdd;

      if (isUntrusted || isTimerError) {
        sampleUntrusted = true;
      }

      // Dropped untimed PB taints the next paired PB.
      if (!willPair && (isMarker || isUntrusted || isTimerError)) {
        taintActive = true;
        if (isUntrusted || isTimerError) {
          taintHasUntrustedOrError = true;
        }
      }

      // Update immediate-previous PB info for next wrap check.
      prevPbTimed = timedDelta;
      prevPbDelta = delta;
      prevPbHostGap = hostGap;
      prevPbTickMoveAbs = tickMoveAbs;

      // Every PB becomes new reference.
      lastPbRaw = raw;
      lastPbHostTime = hostTimeUs;
      lastPbTicks = pbTicks;
    }

    if (pendingTooOld) {
      counters.orphanPitchBends += 1;
      return makeNullTimerSampleAndClearPending();
    }

    if (!hadPending) {
      counters.orphanPitchBends += 1;
      return null;
    }

    const out = {
      ticks: pendingCc.ticks,
      timer,
      hostTimeUs: pendingCc.hostTimeUs,
    };
    if (sampleUntrusted) out.untrusted = true;

    pendingCc = null;
    counters.samples += 1;

    // Any paired PB clears taint.
    taintActive = false;
    taintHasUntrustedOrError = false;

    return out;
  }

  function feed(status, d1, d2, hostTimeUs) {
    // Full malformed gate: no other state changes, including host clock.
    if (
      !isIntInRange(status, 0, 255) ||
      !isIntInRange(d1, 0, 127) ||
      !isIntInRange(d2, 0, 127) ||
      !isFiniteNumber(hostTimeUs)
    ) {
      counters.malformed += 1;
      return null;
    }

    const statusIsCc = status === cfg.ccStatus;
    const statusIsPb = status === cfg.pbStatus;

    if (!statusIsCc && !statusIsPb) {
      counters.malformed += 1;
      return null;
    }

    let kind = null;
    if (statusIsCc && d1 === cfg.cc) kind = "cc";
    else if (statusIsPb) kind = "pb";
    else {
      counters.malformed += 1;
      return null;
    }

    const t = mapHostTime(hostTimeUs);

    if (kind === "cc") return processCc(d2, t);
    return processPb(d1, d2, t);
  }

  function flush(hostTimeUs) {
    if (!isFiniteNumber(hostTimeUs)) {
      counters.malformed += 1;
      return null;
    }

    const t = mapHostTime(hostTimeUs);

    if (pendingCc !== null && t - pendingCc.hostTimeUs > cfg.PAIR_WINDOW_US) {
      return makeNullTimerSampleAndClearPending();
    }

    return null;
  }

  function pending() {
    return pendingCc !== null;
  }

  function now(hostTimeUs) {
    if (!isFiniteNumber(hostTimeUs)) return null;
    return mapHostTime(hostTimeUs);
  }

  function stats() {
    return {
      samples: counters.samples,
      orphanPitchBends: counters.orphanPitchBends,
      nullTimers: counters.nullTimers,
      markers: counters.markers,
      timerErrors: counters.timerErrors,
      untrustedTimers: counters.untrustedTimers,
      malformed: counters.malformed,
      clockSteps: counters.clockSteps,
    };
  }

  return { feed, flush, pending, now, stats };
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function readConfig(config, defaults) {
  if (!isPlainObject(config)) return { ...defaults };

  try {
    const out = { ...defaults };

    const ccStatus = config.ccStatus;
    const cc = config.cc;
    const pbStatus = config.pbStatus;
    const pairWindow = config.PAIR_WINDOW_US;
    const timerGapMax = config.TIMER_GAP_MAX_US;
    const wrapJump = config.WRAP_JUMP;

    if (
      typeof ccStatus === "number" &&
      Number.isInteger(ccStatus) &&
      ccStatus >= 0x80 &&
      ccStatus <= 0xff
    ) {
      out.ccStatus = ccStatus;
    }

    if (
      typeof cc === "number" &&
      Number.isInteger(cc) &&
      cc >= 0 &&
      cc <= 127
    ) {
      out.cc = cc;
    }

    if (
      typeof pbStatus === "number" &&
      Number.isInteger(pbStatus) &&
      pbStatus >= 0x80 &&
      pbStatus <= 0xff
    ) {
      out.pbStatus = pbStatus;
    }

    if (typeof pairWindow === "number" && Number.isFinite(pairWindow) && pairWindow >= 0) {
      out.PAIR_WINDOW_US = pairWindow;
    }

    if (
      typeof timerGapMax === "number" &&
      Number.isFinite(timerGapMax) &&
      timerGapMax >= 0
    ) {
      out.TIMER_GAP_MAX_US = timerGapMax;
    }

    if (typeof wrapJump === "number" && Number.isFinite(wrapJump) && wrapJump > 0) {
      out.WRAP_JUMP = wrapJump;
    }

    return out;
  } catch (_err) {
    return { ...defaults };
  }
}
```

From the capture, the platter uses `CC B0 06 vv` for position and `PB E0 ll hh` for timing. The CC value is a 7-bit ring (`vv`), so ticks are decoded by signed unwrap over width 128 (wrap at `127 -> 0`, midpoint split at `±64`). The pitch-bend timing field is 14-bit `ll + (hh << 7)` with modulo-16384 wrap. Normal elapsed-device-count deltas are `(curr - prev) mod 16384`; the special marker is delta `16383` (raw value steps backward by 1), which is treated as a marker (counted in `markers`) and contributes `0` timer counts rather than elapsed time.