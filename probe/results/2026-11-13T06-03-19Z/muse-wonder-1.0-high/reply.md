Decoding your platter capture — inferring its message layout and timing rules to build the decoder.The CC looks like a wrapping 7-bit position and the pitch bend like a scrambled timer. I'll examine stopped, reversed, and other segments to separate the fields.Search patterns need fixing for the file's exact formatting. I'll survey all message types and control numbers present.Some pitch-bend values repeat at distant times. I'll check whether those repeats align with position, to test if the value is position-dependent.I'll search for the distinctive slow-stretch byte patterns to map where the −1 stepping occurs.```javascript
export function createDecoder(config) {
  const DEFAULTS = {
    ccStatus: 0xB0,
    cc: 6,
    pbStatus: 0xE0,
    PAIR_WINDOW_US: 2000,
    TIMER_GAP_MAX_US: 20000,
    WRAP_JUMP: 1.8
  };

  // Inferred from capture.jsonl: pitch bend is a 14-bit device timer.
  const TIMER_RANGE = 16384;
  const MARKER_DELTA = 16383; // raw delta -1 modulo 16384
  const MARKER_ADD = 16383;
  // About 2822 timer counts per 1000 us: one full 16384-count range
  // takes about 5806 us of host time.
  const TIMER_FULL_RANGE_HOST_US = 5806;

  function isPlainObject(v) {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
    let proto;
    try {
      proto = Object.getPrototypeOf(v);
    } catch {
      return false;
    }
    return proto === Object.prototype || proto === null;
  }

  function validStatus(v) {
    return typeof v === "number" && Number.isInteger(v) && v >= 0x80 && v <= 0xFF;
  }
  function validCc(v) {
    return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 127;
  }
  function validNonNegative(v) {
    return typeof v === "number" && Number.isFinite(v) && v >= 0;
  }
  function validPositive(v) {
    return typeof v === "number" && Number.isFinite(v) && v > 0;
  }

  function readConfig(cfg) {
    const out = { ...DEFAULTS };
    if (!isPlainObject(cfg)) return out;
    let raw;
    try {
      raw = {
        ccStatus: cfg.ccStatus,
        cc: cfg.cc,
        pbStatus: cfg.pbStatus,
        PAIR_WINDOW_US: cfg.PAIR_WINDOW_US,
        TIMER_GAP_MAX_US: cfg.TIMER_GAP_MAX_US,
        WRAP_JUMP: cfg.WRAP_JUMP
      };
    } catch {
      return { ...DEFAULTS };
    }
    if (validStatus(raw.ccStatus)) out.ccStatus = raw.ccStatus;
    if (validCc(raw.cc)) out.cc = raw.cc;
    if (validStatus(raw.pbStatus)) out.pbStatus = raw.pbStatus;
    if (validNonNegative(raw.PAIR_WINDOW_US)) out.PAIR_WINDOW_US = raw.PAIR_WINDOW_US;
    if (validNonNegative(raw.TIMER_GAP_MAX_US)) out.TIMER_GAP_MAX_US = raw.TIMER_GAP_MAX_US;
    if (validPositive(raw.WRAP_JUMP)) out.WRAP_JUMP = raw.WRAP_JUMP;
    return out;
  }

  const cfg = readConfig(config);

  const statsState = {
    samples: 0,
    orphanPitchBends: 0,
    nullTimers: 0,
    markers: 0,
    timerErrors: 0,
    untrustedTimers: 0,
    malformed: 0,
    clockSteps: 0
  };

  // Host clock correction.
  let clockOffset = 0;
  let lastClock = null;

  function advanceClock(t) {
    let corrected = t + clockOffset;
    if (lastClock === null) {
      lastClock = corrected;
      return corrected;
    }
    if (corrected < lastClock) {
      clockOffset += lastClock - corrected;
      statsState.clockSteps += 1;
      corrected = lastClock;
    }
    lastClock = corrected;
    return corrected;
  }

  function isFiniteNumber(v) {
    return typeof v === "number" && Number.isFinite(v);
  }
  function isByte(v) {
    return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 255;
  }
  function isDataByte(v) {
    return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 127;
  }

  // Position state.
  let hasPosition = false;
  let prevCcValue = 0;
  let cumulativeTicks = 0;

  // Pending CC sample: {ticks, hostTimeUs}.
  let pendingSample = null;

  // Timer / pitch-bend state.
  let hasPrevPitchBend = false;
  let prevPitchBendRaw = 0;
  let prevPitchBendHost = 0;
  let ticksAtPrevPitchBend = 0;
  let timerCount = 0;

  // Previous pitch-bend delta, for the wrap check.
  let prevDeltaTimed = false;
  let prevDeltaValue = 0;
  let prevDeltaTicksAbs = 0;

  // Taint from dropped untimed pitch bends.
  let tainted = false;
  let taintBad = false; // at least one tainting drop was untrusted / unwrap error

  function makeNullSample(sample) {
    statsState.samples += 1;
    statsState.nullTimers += 1;
    return { ticks: sample.ticks, timer: null, hostTimeUs: sample.hostTimeUs };
  }

  function handlePitchBend(rawValue, hostTimeUs, pairedSample) {
    const isPaired = pairedSample !== null;
    const currentTicks = cumulativeTicks;

    if (!hasPrevPitchBend) {
      hasPrevPitchBend = true;
      prevPitchBendRaw = rawValue;
      prevPitchBendHost = hostTimeUs;
      ticksAtPrevPitchBend = currentTicks;
      prevDeltaTimed = false;
      prevDeltaValue = 0;
      prevDeltaTicksAbs = 0;
      if (isPaired) {
        tainted = false;
        taintBad = false;
        statsState.samples += 1;
        return { ticks: pairedSample.ticks, timer: timerCount, hostTimeUs: pairedSample.hostTimeUs };
      }
      return null;
    }

    const delta = ((rawValue - prevPitchBendRaw) % TIMER_RANGE + TIMER_RANGE) % TIMER_RANGE;
    const hostGap = hostTimeUs - prevPitchBendHost;
    const ticksMoved = currentTicks - ticksAtPrevPitchBend;
    const ticksMovedAbs = Math.abs(ticksMoved);

    let kind;
    let add;

    if (delta === MARKER_DELTA) {
      kind = "marker";
      add = MARKER_ADD;
      statsState.markers += 1;
    } else if (hostGap > cfg.TIMER_GAP_MAX_US) {
      kind = "untrusted";
      add = -1;
      statsState.untrustedTimers += 1;
    } else if (delta === 0) {
      kind = "error";
      add = -1;
      statsState.timerErrors += 1;
    } else if (isPaired && tainted) {
      kind = "taint";
      add = -1;
    } else {
      kind = "timed";
      add = delta;

      if (
        ticksMovedAbs >= 1 &&
        prevDeltaTimed &&
        prevDeltaTicksAbs >= 1 &&
        hostGap * 2 >= TIMER_FULL_RANGE_HOST_US
      ) {
        const currentPerTick = delta / ticksMovedAbs;
        const prevPerTick = prevDeltaValue / prevDeltaTicksAbs;
        if (currentPerTick * cfg.WRAP_JUMP <= prevPerTick) {
          kind = "untrusted";
          add = -1;
          statsState.untrustedTimers += 1;
        }
      }
    }

    timerCount += add;

    const thisDeltaTimed = kind === "timed";
    const thisDeltaValue = delta;
    const thisDeltaTicksAbs = ticksMovedAbs;

    // This pitch bend becomes the reference for the next delta.
    prevPitchBendRaw = rawValue;
    prevPitchBendHost = hostTimeUs;
    ticksAtPrevPitchBend = currentTicks;
    prevDeltaTimed = thisDeltaTimed;
    prevDeltaValue = thisDeltaValue;
    prevDeltaTicksAbs = thisDeltaTicksAbs;

    if (isPaired) {
      const untrusted =
        kind === "untrusted" ||
        kind === "error" ||
        (kind === "taint" && taintBad);
      tainted = false;
      taintBad = false;
      statsState.samples += 1;
      const sample = {
        ticks: pairedSample.ticks,
        timer: timerCount,
        hostTimeUs: pairedSample.hostTimeUs
      };
      if (untrusted) sample.untrusted = true;
      return sample;
    }

    // Dropped pitch bend: untimed kinds taint the next paired pitch bend.
    if (kind === "marker" || kind === "untrusted" || kind === "error") {
      tainted = true;
      if (kind === "untrusted" || kind === "error") taintBad = true;
    }
    return null;
  }

  function feed(status, d1, d2, hostTimeUs) {
    try {
      if (
        !isByte(status) ||
        !isDataByte(d1) ||
        !isDataByte(d2) ||
        !isFiniteNumber(hostTimeUs)
      ) {
        statsState.malformed += 1;
        return null;
      }

      const isCcStatus = status === cfg.ccStatus;
      const isPbStatus = status === cfg.pbStatus;

      if (!isCcStatus && !isPbStatus) {
        statsState.malformed += 1;
        return null;
      }
      if (isCcStatus && d1 !== cfg.cc) {
        statsState.malformed += 1;
        return null;
      }

      const correctedHost = advanceClock(hostTimeUs);

      if (isCcStatus) {
        // Control change: d2 is the low 7 bits of absolute platter position.
        if (!hasPosition) {
          hasPosition = true;
          cumulativeTicks = 0;
        } else {
          const wrapped = ((d2 - prevCcValue) % 128 + 128) % 128;
          const step = wrapped >= 64 ? wrapped - 128 : wrapped;
          cumulativeTicks += step;
        }
        prevCcValue = d2;

        const released = pendingSample;
        pendingSample = { ticks: cumulativeTicks, hostTimeUs: correctedHost };
        if (released !== null) return makeNullSample(released);
        return null;
      }

      // Pitch bend: standard 14-bit assembly is the device timestamp.
      const rawValue = d1 + 128 * d2;

      if (pendingSample !== null) {
        const pending = pendingSample;
        if (correctedHost - pending.hostTimeUs <= cfg.PAIR_WINDOW_US) {
          pendingSample = null;
          return handlePitchBend(rawValue, correctedHost, pending);
        }
        // Late pitch bend: release the pending CC without a timer,
        // and drop this pitch bend as an orphan.
        pendingSample = null;
        statsState.orphanPitchBends += 1;
        handlePitchBend(rawValue, correctedHost, null);
        return makeNullSample(pending);
      }

      statsState.orphanPitchBends += 1;
      handlePitchBend(rawValue, correctedHost, null);
      return null;
    } catch {
      // Methods must never throw; unexpected internal failures are
      // treated as malformed input with no other visible effect.
      try { statsState.malformed += 1; } catch { /* ignore */ }
      return null;
    }
  }

  function flush(hostTimeUs) {
    try {
      if (!isFiniteNumber(hostTimeUs)) {
        statsState.malformed += 1;
        return null;
      }
      const correctedHost = advanceClock(hostTimeUs);
      if (
        pendingSample !== null &&
        correctedHost - pendingSample.hostTimeUs > cfg.PAIR_WINDOW_US
      ) {
        const released = pendingSample;
        pendingSample = null;
        return makeNullSample(released);
      }
      return null;
    } catch {
      try { statsState.malformed += 1; } catch { /* ignore */ }
      return null;
    }
  }

  function pending() {
    try {
      return pendingSample !== null;
    } catch {
      return false;
    }
  }

  function now(hostTimeUs) {
    try {
      if (!isFiniteNumber(hostTimeUs)) return null;
      return advanceClock(hostTimeUs);
    } catch {
      return null;
    }
  }

  function stats() {
    return {
      samples: statsState.samples,
      orphanPitchBends: statsState.orphanPitchBends,
      nullTimers: statsState.nullTimers,
      markers: statsState.markers,
      timerErrors: statsState.timerErrors,
      untrustedTimers: statsState.untrustedTimers,
      malformed: statsState.malformed,
      clockSteps: statsState.clockSteps
    };
  }

  return { feed, flush, pending, now, stats };
}
```

**Inferred layout**

- **Position:** status `0xB0` (CC, channel 1), CC number `6`. Its second data byte is the low 7 bits of the platter's absolute encoder position, wrapping every 128 ticks. It is unwrapped as a signed step in `[-64, 63]`; the first CC is position 0 and forward motion increases `ticks`.
- **Timer:** status `0xE0` (pitch bend, channel 1). The standard assembly `d1 + 128*d2` is a 14-bit device timestamp, wrapping through 16384 counts. Successive timestamps are differenced modulo 16384. In the steady motor sections this advances about 2822 counts per 1000 µs, so one whole range takes about 5806 µs of host time; half of that is used for the wrap check.
- **Marker:** a modulo delta of exactly `16383` — the raw timestamp stepping back by 1 — occurs repeatedly when ticks are slower than roughly one full timestamp range, including held/slow and long-gap motion. It is treated as a device marker rather than an ordinary untimed delta: it counts in `markers`, adds `16383`, and is not by itself `untrusted`.
- **Other messages:** the only other controls in the capture are note on/off `0x90`/`0x80` for note 0 (platter touch), which are not this deck's CC/pitch-bend messages and therefore fall under the specified malformed-input handling.