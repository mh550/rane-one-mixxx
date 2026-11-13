```javascript
export function createDecoder(config) {
  const defaults = {
    ccStatus: 0xB0,
    cc: 0x06,
    pbStatus: 0xE0,
    PAIR_WINDOW_US: 2000,
    TIMER_GAP_MAX_US: 20000,
    WRAP_JUMP: 1.8
  };

  let cfg = defaults;
  try {
    if (
      config !== null &&
      typeof config === "object" &&
      !Array.isArray(config) &&
      (Object.getPrototypeOf(config) === Object.prototype ||
        Object.getPrototypeOf(config) === null)
    ) {
      const ccStatus = config.ccStatus;
      const cc = config.cc;
      const pbStatus = config.pbStatus;
      const pairWindow = config.PAIR_WINDOW_US;
      const timerGap = config.TIMER_GAP_MAX_US;
      const wrapJump = config.WRAP_JUMP;

      cfg = {
        ccStatus:
          Number.isInteger(ccStatus) && ccStatus >= 0x80 && ccStatus <= 0xFF
            ? ccStatus
            : defaults.ccStatus,
        cc:
          Number.isInteger(cc) && cc >= 0 && cc <= 127
            ? cc
            : defaults.cc,
        pbStatus:
          Number.isInteger(pbStatus) && pbStatus >= 0x80 && pbStatus <= 0xFF
            ? pbStatus
            : defaults.pbStatus,
        PAIR_WINDOW_US:
          typeof pairWindow === "number" &&
          Number.isFinite(pairWindow) &&
          pairWindow >= 0
            ? pairWindow
            : defaults.PAIR_WINDOW_US,
        TIMER_GAP_MAX_US:
          typeof timerGap === "number" &&
          Number.isFinite(timerGap) &&
          timerGap >= 0
            ? timerGap
            : defaults.TIMER_GAP_MAX_US,
        WRAP_JUMP:
          typeof wrapJump === "number" &&
          Number.isFinite(wrapJump) &&
          wrapJump > 0
            ? wrapJump
            : defaults.WRAP_JUMP
      };
    }
  } catch {
    cfg = defaults;
  }

  const MODULUS = 16384;
  const MARKER_START = 0x3F80;
  const HALF_WRAP_US = 8192 / 2.8224;

  const counters = {
    samples: 0,
    orphanPitchBends: 0,
    nullTimers: 0,
    markers: 0,
    timerErrors: 0,
    untrustedTimers: 0,
    malformed: 0,
    clockSteps: 0
  };

  let lastHostInput = null;
  let hostOffset = 0;

  let havePosition = false;
  let rawPosition = 0;
  let ticks = 0;
  let pendingCC = null;

  let haveTimer = false;
  let rawTimer = 0;
  let timer = 0;
  let lastPBTime = 0;
  let lastPBTicks = 0;
  let previousTimedRatio = null;

  let tainted = false;
  let taintedUntrusted = false;

  function finiteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function advanceClock(value) {
    if (lastHostInput === null) {
      lastHostInput = value;
      return value;
    }

    if (value < lastHostInput) {
      hostOffset += lastHostInput - value;
      counters.clockSteps++;
    }

    lastHostInput = value;
    return value + hostOffset;
  }

  function makeSample(ccData, sampleTimer, untrusted) {
    counters.samples++;
    if (sampleTimer === null) counters.nullTimers++;

    const result = {
      ticks: ccData.ticks,
      timer: sampleTimer,
      hostTimeUs: ccData.hostTimeUs
    };
    if (untrusted) result.untrusted = true;
    return result;
  }

  function updatePosition(value) {
    if (!havePosition) {
      havePosition = true;
      rawPosition = value;
      ticks = 0;
      return;
    }

    let delta = value - rawPosition;
    if (delta > 64) delta -= 128;
    else if (delta < -64) delta += 128;

    ticks += delta;
    rawPosition = value;
  }

  function updateTimer(value, hostTimeUs, paired) {
    let sampleUntrusted = false;

    if (!haveTimer) {
      haveTimer = true;
      rawTimer = value;
      lastPBTime = hostTimeUs;
      lastPBTicks = ticks;
      previousTimedRatio = null;
      if (paired) {
        tainted = false;
        taintedUntrusted = false;
      }
      return false;
    }

    const gap = hostTimeUs - lastPBTime;
    const tickDistance = Math.abs(ticks - lastPBTicks);
    const delta = (value - rawTimer + MODULUS) % MODULUS;

    let addition;
    let timed = false;
    let badForTaint = false;

    if (delta >= MARKER_START) {
      counters.markers++;
      addition = delta - MODULUS;
    } else if (gap > cfg.TIMER_GAP_MAX_US) {
      counters.untrustedTimers++;
      addition = -1;
      sampleUntrusted = true;
      badForTaint = true;
    } else if (delta === 0) {
      counters.timerErrors++;
      addition = -1;
      sampleUntrusted = true;
      badForTaint = true;
    } else if (paired && tainted) {
      addition = -1;
      sampleUntrusted = taintedUntrusted;
    } else {
      const ratio = tickDistance > 0 ? delta / tickDistance : null;
      const hiddenWrap =
        gap >= HALF_WRAP_US &&
        ratio !== null &&
        previousTimedRatio !== null &&
        previousTimedRatio / ratio >= cfg.WRAP_JUMP;

      if (hiddenWrap) {
        counters.untrustedTimers++;
        addition = -1;
        sampleUntrusted = true;
        badForTaint = true;
      } else {
        addition = delta;
        timed = true;
      }
    }

    timer += addition;

    if (timed && tickDistance > 0) {
      previousTimedRatio = delta / tickDistance;
    } else {
      previousTimedRatio = null;
    }

    rawTimer = value;
    lastPBTime = hostTimeUs;
    lastPBTicks = ticks;

    if (paired) {
      tainted = false;
      taintedUntrusted = false;
    } else if (!timed) {
      tainted = true;
      if (badForTaint) taintedUntrusted = true;
    }

    return sampleUntrusted;
  }

  function feed(status, d1, d2, hostTimeUs) {
    const validBytes =
      Number.isInteger(status) &&
      status >= 0 &&
      status <= 255 &&
      Number.isInteger(d1) &&
      d1 >= 0 &&
      d1 <= 127 &&
      Number.isInteger(d2) &&
      d2 >= 0 &&
      d2 <= 127;

    let kind = null;
    if (validBytes) {
      if (status === cfg.ccStatus) {
        if (d1 === cfg.cc) kind = "cc";
      } else if (status === cfg.pbStatus) {
        kind = "pb";
      }
    }

    if (!validBytes || kind === null || !finiteNumber(hostTimeUs)) {
      counters.malformed++;
      return null;
    }

    const time = advanceClock(hostTimeUs);

    if (kind === "cc") {
      updatePosition(d2);

      const released = pendingCC;
      pendingCC = { ticks, hostTimeUs: time };

      return released === null
        ? null
        : makeSample(released, null, false);
    }

    const paired =
      pendingCC !== null &&
      time - pendingCC.hostTimeUs <= cfg.PAIR_WINDOW_US;

    const untrusted = updateTimer(d1 + 128 * d2, time, paired);

    if (paired) {
      const ccData = pendingCC;
      pendingCC = null;
      return makeSample(ccData, timer, untrusted);
    }

    counters.orphanPitchBends++;

    if (pendingCC !== null) {
      const ccData = pendingCC;
      pendingCC = null;
      return makeSample(ccData, null, false);
    }

    return null;
  }

  function flush(hostTimeUs) {
    if (!finiteNumber(hostTimeUs)) {
      counters.malformed++;
      return null;
    }

    const time = advanceClock(hostTimeUs);
    if (
      pendingCC !== null &&
      time - pendingCC.hostTimeUs > cfg.PAIR_WINDOW_US
    ) {
      const ccData = pendingCC;
      pendingCC = null;
      return makeSample(ccData, null, false);
    }

    return null;
  }

  function pending() {
    return pendingCC !== null;
  }

  function now(hostTimeUs) {
    return finiteNumber(hostTimeUs) ? advanceClock(hostTimeUs) : null;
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
      clockSteps: counters.clockSteps
    };
  }

  return { feed, flush, pending, now, stats };
}
```

The platter uses channel-1 CC 6 (`B0 06 vv`) for a 7-bit position counter, wrapping modulo 128. Pitch bend `E0 ll hh` carries a 14-bit little-endian timestamp (`ll + 128*hh`) wrapping modulo 16384. Its clock is about 2.8224 counts/µs, so one cycle is about 5805 µs. Forward motion raises cumulative ticks.

Timestamp deltas `0x3F80`–`0x3FFF` are signed marker values −128 through −1 rather than elapsed time; the capture predominantly uses −1, with −2 where a marker was skipped. Zero is invalid rather than a full wrap.