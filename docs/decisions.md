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
