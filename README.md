# rane-one-mixxx

A Mixxx controller mapping for the Rane One (MK1), including its motorized platters. Work in progress; nothing
here is ready for a gig yet.

- What and why: [`docs/spec.md`](docs/spec.md) · decisions: [`docs/decisions.md`](docs/decisions.md)
- Rules for agents (and humans): [`CLAUDE.md`](CLAUDE.md)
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
