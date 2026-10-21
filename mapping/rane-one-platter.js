// Rane One (MK1) platter core (docs/spec.md §4, docs/plans/2026-10-19-M4-platter-core.md): decoding and wrap
// handling now (M4-03); the speed estimator, the platter state machine and the hybrid switch-over decision follow
// in M4-05/M4-06. Pure: it uses no Mixxx global and no loader syntax, so Node tests load this file as is
// (tests/helpers/load-platter.mjs) and tests/platter-pure.test.mjs keeps it that way.
//
// "Capture" below is captures/2026-10-19-quick/platter.jsonl (one deck, analysed in
// docs/research/2026-10-19-quick-capture-analysis.md, decision D19). Constants in RaneOnePlatter.DEFAULTS:
//   TICKS_PER_REV 3600          capture 20-36 s: 3598.2 ticks/rev if the motor ran at exactly 33 1/3. UNVERIFIED
//                               against 3584 until a mark-to-mark count (M5).
//   TIMER_HZ 2822400            capture 20-36 s: 2,822,469 timer counts per host second.
//   TICK_MOD 128                capture: CC 6 is a 7-bit running tick counter wrapping 127 -> 0 (D19).
//   TIMER_MOD 16384             capture: the pitch bend is a 14-bit timestamp, rising even when ticks fall (9-15 s).
//   RPM_33 100/3                capture 20-36 s fits 33 1/3 at 3600 ticks/rev; exactly 100/3 is UNVERIFIED.
//   RPM_45 45                   UNVERIFIED: no 45 rpm capture yet.
//   MIN_TIMED_SPEED_RATIO 0.1   capture: the timer times nothing slower than 0.086 of 33 1/3 (D20); the 16 %
//                               margin is UNVERIFIED.
//   TIMER_MARKER_MIN 16382      capture: unsigned deltas 16383 (274x) and 16382 (7x) read as "5.8 ms or more", a
//                               saturating counter. UNVERIFIED (M5 check 2).
//   PAIR_WINDOW_US 2000         capture: every CC 6 is followed by its pitch bend within 1 ms (29,248 of 29,323 in
//                               the same host millisecond).
//   TIMER_GAP_MAX_US 20000      plan choice, UNVERIFIED: the capture's largest host gap before a real delta is 11 ms.
// The state-machine and estimator constants below are the plan's (M4-05/M4-06 use them); each is a plan choice or
// a plan one-liner over the capture, and all of them are UNVERIFIED tuning until M4-07 and M5.

var RaneOnePlatter = (function() {
    "use strict";

    const DEFAULTS = Object.freeze({
        TICKS_PER_REV: 3600,
        TIMER_HZ: 2822400,
        TICK_MOD: 128,
        TIMER_MOD: 16384,
        RPM_33: 100 / 3,
        RPM_45: 45,
        MIN_TIMED_SPEED_RATIO: 0.1,
        TIMER_MARKER_MIN: 16382,
        PAIR_WINDOW_US: 2000,
        TIMER_GAP_MAX_US: 20000,
        HOST_WINDOW_MS: 200,
        TAKEOVER_TOL: 0.03,
        HANDBACK_TOL: 0.01,
        TAKEOVER_MS: 10,
        SETTLE_MS: 150,
        SPINUP_MS: 1000,
        HELD_RATIO: 0.1,
        HELD_EXIT_RATIO: 0.2,
        BACKSPIN_RATIO: -0.5,
        BACKSPIN_EXIT_RATIO: -0.4,
        STALL_MS: 50,
        HELD_START_MS: 150,
        STOPPED_RATIO: 0.03,
        STOP_MS: 250,
        MOVE_RATIO: 0.05,
        RETARGET_MS: 0,
    });

    const isInt = function(x, min, max) {
        return typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;
    };
    const isPositiveInt = function(x) {
        return isInt(x, 1, Number.MAX_SAFE_INTEGER);
    };
    const isNonNegative = function(x) {
        return typeof x === "number" && Number.isFinite(x) && x >= 0;
    };

    // config[key] if it passes `valid`, otherwise the fallback. A bad or missing config means all defaults.
    const option = function(config, key, valid, fallback) {
        try {
            if (config === null || typeof config !== "object" || Array.isArray(config)) {
                return fallback;
            }
            const value = config[key];
            return valid(value) ? value : fallback;
        } catch (ignored) {
            return fallback;
        }
    };

    // Decoder (plan: Decoder). feed() takes one message's bytes and the host time in µs and returns null or one
    // sample {ticks, timer, hostTimeUs}: ticks unwrapped from CC 6, timer the device clock unwrapped from the
    // pitch bend (null when the CC had none), hostTimeUs the CC's host time. A CC is held until its pitch bend
    // arrives within PAIR_WINDOW_US; the next CC, a late pitch bend or flush() releases it with timer null.
    const createDecoder = function(config) {
        const ccStatus = option(config, "ccStatus", function(x) { return isInt(x, 0x80, 0xff); }, 0xb0);
        const ccNumber = option(config, "cc", function(x) { return isInt(x, 0, 127); }, 6);
        const pbStatus = option(config, "pbStatus", function(x) { return isInt(x, 0x80, 0xff); }, 0xe0);
        const tickMod = option(config, "TICK_MOD", isPositiveInt, DEFAULTS.TICK_MOD);
        const timerMod = option(config, "TIMER_MOD", isPositiveInt, DEFAULTS.TIMER_MOD);
        const markerMin = option(config, "TIMER_MARKER_MIN", isPositiveInt, DEFAULTS.TIMER_MARKER_MIN);
        const pairWindowUs = option(config, "PAIR_WINDOW_US", isNonNegative, DEFAULTS.PAIR_WINDOW_US);
        const gapMaxUs = option(config, "TIMER_GAP_MAX_US", isNonNegative, DEFAULTS.TIMER_GAP_MAX_US);

        const stats = {
            samples: 0,
            orphanPitchBends: 0,
            nullTimers: 0,
            markers: 0,
            timerErrors: 0,
            untrustedTimers: 0,
            malformed: 0,
            clockSteps: 0,
        };
        let lastHostUs = -Infinity;
        let hostOffsetUs = 0; // absorbs host clocks stepping backwards (D21)
        let lastCc = null;
        let ticks = 0;
        let lastPb = null;
        let lastPbHostUs = 0;
        let timer = 0;
        let tainted = false; // a dropped pitch bend's delta was untimed, so the next sample must be too
        let pendingCc = null; // {ticks, hostTimeUs} of a CC waiting for its pitch bend

        const malformed = function() {
            stats.malformed++;
            return null;
        };

        const emit = function(cc, sampleTimer) {
            pendingCc = null;
            stats.samples++;
            if (sampleTimer === null) {
                stats.nullTimers++;
            }
            return {ticks: cc.ticks, timer: sampleTimer, hostTimeUs: cc.hostTimeUs};
        };

        // Every pitch bend, paired or not, moves the device clock on, so the cumulative timer is never re-based
        // and the next delta is always taken from the last pitch bend seen. A delta that can't be trusted for
        // timing adds -1, the same as a saturation marker. When that happens on a dropped pitch bend, the next
        // paired one adds -1 too: otherwise the sample after it would look cleanly timed over an untimed span.
        const advanceTimer = function(value, hostTimeUs, paired) {
            let timed = false;
            if (lastPb !== null) {
                const u = ((value - lastPb) % timerMod + timerMod) % timerMod;
                if (u >= markerMin) {
                    stats.markers++;
                    timer += u - timerMod;
                } else if (hostTimeUs - lastPbHostUs > gapMaxUs) {
                    stats.untrustedTimers++;
                    timer -= 1;
                } else if (u === 0) {
                    stats.timerErrors++;
                    timer -= 1;
                } else if (paired && tainted) {
                    timer -= 1;
                } else {
                    timer += u;
                    timed = true;
                }
            }
            tainted = paired ? false : tainted || (lastPb !== null && !timed);
            lastPb = value;
            lastPbHostUs = hostTimeUs;
        };

        // The host time in µs on a clock that never runs backwards, or null if it isn't a finite number. A
        // backward step (Date.now() is a wall clock) is absorbed into an offset, so time carries on from the
        // last value instead of every later message being rejected (D21).
        const hostTime = function(hostTimeUs) {
            if (typeof hostTimeUs !== "number" || !Number.isFinite(hostTimeUs)) {
                return null;
            }
            let t = hostTimeUs + hostOffsetUs;
            if (t < lastHostUs) {
                stats.clockSteps++;
                hostOffsetUs += lastHostUs - t;
                t = lastHostUs;
            }
            lastHostUs = t;
            return t;
        };

        const feedUnguarded = function(status, d1, d2, rawHostTimeUs) {
            if (!isInt(status, 0, 0xff) || !isInt(d1, 0, 127) || !isInt(d2, 0, 127)) {
                return malformed();
            }
            const isCc = status === ccStatus && d1 === ccNumber;
            if (!isCc && status !== pbStatus) {
                return malformed();
            }
            const hostTimeUs = hostTime(rawHostTimeUs);
            if (hostTimeUs === null) {
                return malformed();
            }
            if (isCc) {
                const released = pendingCc === null ? null : emit(pendingCc, null);
                if (lastCc !== null) {
                    let delta = ((d2 - lastCc) % tickMod + tickMod) % tickMod;
                    if (delta >= tickMod / 2) {
                        delta -= tickMod;
                    }
                    ticks += delta;
                }
                lastCc = d2;
                pendingCc = {ticks: ticks, hostTimeUs: hostTimeUs};
                return released;
            }
            const paired = pendingCc !== null && hostTimeUs - pendingCc.hostTimeUs <= pairWindowUs;
            advanceTimer(d1 | (d2 << 7), hostTimeUs, paired);
            if (paired) {
                return emit(pendingCc, timer);
            }
            stats.orphanPitchBends++;
            return pendingCc === null ? null : emit(pendingCc, null);
        };

        const flushUnguarded = function(rawHostTimeUs) {
            const hostTimeUs = hostTime(rawHostTimeUs);
            if (hostTimeUs === null) {
                return malformed();
            }
            if (pendingCc !== null && hostTimeUs - pendingCc.hostTimeUs > pairWindowUs) {
                return emit(pendingCc, null);
            }
            return null;
        };

        return {
            feed: function(status, d1, d2, hostTimeUs) {
                try {
                    return feedUnguarded(status, d1, d2, hostTimeUs);
                } catch (ignored) {
                    return malformed();
                }
            },
            // Releases a CC held longer than PAIR_WINDOW_US (timer null); otherwise null.
            flush: function(hostTimeUs) {
                try {
                    return flushUnguarded(hostTimeUs);
                } catch (ignored) {
                    return malformed();
                }
            },
            // True while a CC waits for its pitch bend; callers skip a heartbeat then (plan: Decoder, Pairing).
            pending: function() {
                return pendingCc !== null;
            },
            stats: function() {
                return Object.assign({}, stats);
            },
        };
    };

    return Object.freeze({
        DEFAULTS: DEFAULTS,
        createDecoder: createDecoder,
    });
})();
