# rane-one-mixxx

A Mixxx controller mapping for the Rane One (MK1), including its motorized platters. Work in progress; nothing
here is ready for a gig yet.

- What and why: [`docs/spec.md`](docs/spec.md) · decisions: [`docs/decisions.md`](docs/decisions.md)
- Rules for agents (and humans): [`CLAUDE.md`](CLAUDE.md)
- Status (M6): every non-platter control of the MK1 is mapped, and nothing is sent to the controller; the platters only
  count messages until M7. What each control does: [`docs/mapping-reference.md`](docs/mapping-reference.md)
- Tests: `npm test`
- Sending MIDI to the controller: only through `tools/midi-send`, which refuses the Rane One unless
  `~/.rane-armed` exists.

## Dev loop (M1)

Mixxx runs from a separate dev profile (`~/.var/app/org.mixxx.Mixxx/dev-profile`, override with
`MIXXX_DEV_PROFILE`); the tools refuse (exit 3) Michael's real `.mixxx` profile. Every tool exits 2 with usage
on bad arguments.

- `tools/null-sink up|down|status`: the `mixxx-dev` PipeWire null sink (48 kHz) that dev audio goes to. It never
  changes the default sink, and `down` refuses while the dev Mixxx may still run.
- `tools/install-mapping`: copies `mapping/` into the dev profile's `controllers/` (copies, never symlinks).
- `tools/mixxx-dev start|stop|status|log [n]`: seeds the dev profile (mapping bound to `Midi Through Port-0`),
  starts Flatpak Mixxx with `--controller-debug --controller-abort-on-warning --developer` routed to the null
  sink, and stops only the instance it started.
- The loop: `tools/null-sink up && tools/install-mapping && tools/mixxx-dev start`, then
  `tools/midi-send play 14:0 <file.mid>` and `tools/mixxx-dev log`; finish with `tools/mixxx-dev stop &&
  tools/null-sink down`. Re-running `tools/install-mapping` while Mixxx runs hot-reloads the scripts.

## Capture and replay (M2)

Recording the One is read-only; Michael's morning session is in [`HARDWARE-TESTS.md`](HARDWARE-TESTS.md).

- `tools/capture --port 'Rane ONE MIDI 1' --out x.jsonl`: one MIDI input → M2 JSONL (host µs, raw bytes, parsed form).
- `tools/capture-session`: the guided spec §6 session, one take per step into `captures/<date>-<label>/`.
- `tools/capture-convert <file.mid>`: an `arecordmidi` SMF (the fallback) → M2 JSONL.
- `tools/replay --to-port 'Midi Through' <file.jsonl>`: plays a capture through `tools/midi-send`, original timing.
- `tools/census <file.jsonl>… [--diff <mk2.csv>]`: one CSV row per control, and a diff against the MK2 djay map.

## Measurement (M3)

- `tools/make-test-audio tone|clicks --out x.wav`: 48 kHz test signals (1 kHz tone, `--fm-depth`/`--fm-rate` wow).
- `tools/wow-flutter <file.wav>`: mean Hz, peak and RMS deviation %, the worst 1 s window and dropouts (need 0).
- `tools/drift telemetry.jsonl --track-seconds <n>`: platter versus playposition drift (max, final, slope, jumps).
- `tools/record-output [--seconds 10] <out.wav>`: records a null sink's monitor (default `mixxx-dev.monitor`); refuses real devices.

## Platter core (M4)

- `tools/analyze-platter <file.jsonl> --phases 20-36,…`: per-phase CC 6 rate, tick and timestamp delta histograms,
  net ticks and ticks/rev ([analysis of the quick capture](docs/research/2026-10-19-quick-capture-analysis.md)).
- `tools/synth-platter --script tests/fixtures/motion/<name>.json --out x.jsonl [--seed N]`: the messages a motion
  script (constant, scratch, backspin, slow, drop, stall-burst segments) would make the One send, as M2 JSONL.
  Tests generate the fixtures with `tests/helpers/synth.mjs`; `tools/lib/synth-platter.mjs` also gives the true
  ratio at any time (`createMotion`).
- `tools/platter-run <file.jsonl> [--expected <s>:<ratio>,…] [--json]`: runs a capture through the whole core
  (decoder → estimator → state machine, a heartbeat every 20 ms) and prints the state changes with time and ratio,
  the note 0 ch 1 presses, and every control flip under 20 ms. `expectedRatio` toggles with each press (assumed
  Play) unless `--expected` sets it. The loop is `tools/lib/platter-run.mjs`.
- `mapping/rane-one-platter.js` (pure, global `RaneOnePlatter`): `createDecoder()` turns CC 6 + pitch-bend pairs
  into `{ticks, timer, hostTimeUs}` samples (unwraps mod 128 and mod 16384, 16382/16383 as markers), and
  `createSpeedEstimator()` turns samples and heartbeats into `{ratio, timed}` (1-Euro filter on the device
  timestamps, D22; host time only for samples without device time, D23), and `createStateMachine()` turns
  ratios into `{state, control, position}` (six states, clock or platter control with ±3 %/±1 % hysteresis, and a
  track position that never jumps when control changes; D24 for host stalls). Tests load it with
  `tests/helpers/load-platter.mjs` (the loader is `tools/lib/load-platter.mjs`) and run it over JSONL with
  `tests/helpers/run-core.mjs`;
  `node tests/helpers/filter-bench.mjs` re-measures the filter choice. The
  [M4 plan](docs/plans/2026-10-19-M4-platter-core.md) has the rules.
