# Decisions

Newest last. `*default*` = taken as the simplest reversible default, waiting for Michael to confirm.

- **D1 *default* · Playback model: hybrid.** Mixxx's clock plays the track while the platter is within tolerance
  of the expected speed; the platter takes over through absolute position on deviation (hand, nudge, backspin,
  stop) and hands back when it settles. Why: clean pitch when nobody touches the platter (encoder jitter and
  Mixxx's 5 ms MIDI polling would otherwise be audible), while scratching stays drift-free. The alternative,
  "the platter is the record" (Numark V7 style), is more vinyl-authentic but showed audible wobble in the Rane
  Twelve tests. (2026-10-19)
- **D2 · Target Mixxx 2.5.6 (Flatpak)**, Michael's gig install, written to upstream conventions so it can be
  PR'd to `mixxxdj/mixxx` later. (2026-10-19)
- **D3 · Separate Mixxx dev profile** at `~/.var/app/org.mixxx.Mixxx/dev-profile/` via `--settings-path`. The
  real profile (`.mixxx/`) holds the gig library and is never touched. (2026-10-19)
- **D4 · No outbound MIDI to the Rane One in v1**, and anything outbound only through `tools/midi-send` with
  `~/.rane-armed` present. Whether the host can command the motor at all is unknown (the manual suggests the One
  runs its motor itself: Play starts/stops the platter, Stop Time knob, rear torque switch). (2026-10-19)
- **D5 · Node 24, zero npm dependencies** for tools and tests; Mixxx-side JS is plain script for QJSEngine with a
  pure platter core shared with Node tests. (2026-10-19)
- **D6 · Captures are the ground truth.** Every MIDI fact cites a file in `captures/`; anything else is
  `UNVERIFIED`. The MK2 djay map is a hint only (Michael's unit is an MK1). (2026-10-19)
- **D7 · Unattended audio goes to a PipeWire null sink**, never to the Rane One or speakers, and the system
  default sink is never changed. (2026-10-19)
- **D8 · `rea` and Serato reverse engineering are a later phase**, starting with a USB capture of Serato driving
  the One on Michael's Windows laptop; decompiling Serato only as a last resort, and only protocol facts (never
  code) go into this repo. (2026-10-19)
- **D9 *default* · Dev-loop safety: null sink, routing, instance tracking, night-time port.** Mixxx's audio goes
  to a PipeWire null sink named `mixxx-dev` (48 kHz, 2 ch, `pactl load-module module-null-sink`), created and
  removed by `tools/null-sink`, which unloads only the module id it loaded and never changes the default sink.
  `tools/null-sink down` refuses while a stream is on the sink (PipeWire would move it to the default sink, the
  Rane One). Routing: `flatpak run --env=PULSE_SINK=mixxx-dev` (PortAudio ALSA `pulse` device, in a
  `soundconfig.xml` the launcher rewrites before every start), the stream named `mixxx-dev` via
  `PULSE_PROP_OVERRIDE`, checked after every launch with `pactl list sink-inputs`; on a mismatch the launcher
  stops its Mixxx at once. A dev Mixxx is tracked by
  the Flatpak instance id that `flatpak run --instance-id-fd` writes to `dev-profile/mixxx-dev.instance`, and
  stopped with `flatpak kill <that id>`, never `flatpak kill org.mixxx.Mixxx` (this is how "stop it by its pid"
  is met: the id maps to the wrapper pid in `flatpak ps`). The launch adds
  `--log-flush-level debug` to the CLAUDE.md command, because the stop is a hard kill (Mixxx 2.5 has no
  SIGTERM handler) and the log must not lose its tail. At night the dev profile binds the mapping only to
  `Midi Through Port-0`; the real Rane ONE port stays unbound until Michael says otherwise, and the mapping
  has no `<output>` and no `midi.send*`. Why: the system default sink is the Rane One, so unrouted audio would
  play from the controller; an id from `--instance-id-fd` cannot be confused with a Mixxx Michael started.
  Plan: `docs/plans/2026-10-19-M1-dev-loop.md`. (2026-10-19)
- **D10 *default* · The dev launcher's "Mixxx started" check reads the version from Mixxx's stdout, not
  `mixxx.log`.** Mixxx 2.5.6 logs its version only through `qDebug()` in the default category
  (`src/util/versionstore.cpp`, `logBuildDetails`). Under `--controller-debug`, which the CLAUDE.md launch
  command requires, `controllerDebugCategoryFilter` (`src/util/logging.cpp`) turns Debug off for every category
  except `controller.*` and `js`, so no version line ever reaches `mixxx.log`. Seen live 2026-10-19 (M1-04): two
  launches, one with `--log-level debug` added, and both logs held only Info and Warning lines. `tools/mixxx-dev
  start` therefore treats Mixxx as started when two things hold: a new `mixxx.log` (new inode, non-empty), and the
  exact line `Configuration file is at the current version "<flatpak info version>"` on this launch's stdout
  (`dev-profile/mixxx-dev.stdout`, truncated at every launch). `src/preferences/upgrade.cpp` prints that line
  with the running binary's `VersionStore::version()` once `mixxx.cfg`'s `Version` matches it, which the seed
  makes sure of. That line never reaches `mixxx.log` either: the `CoreServices` constructor runs
  `initializeSettings()` (the upgrade) before `initializeLogging()` (re-checked on the `2.5.6` tag, M1-04 retry). Why: it is the only place the running version shows, without dropping `--controller-debug`.
  The same session also found that a new PipeWire stream briefly reports `Sink: 4294967295` (not linked yet).
  The routing check counts such a stream as neither routed nor misrouted. (2026-10-19)
