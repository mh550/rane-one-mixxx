# rane-one-mixxx

A Mixxx controller mapping for the Rane One (MK1), including its motorized platters. Work in progress; nothing
here is ready for a gig yet.

- What and why: [`docs/spec.md`](docs/spec.md) · decisions: [`docs/decisions.md`](docs/decisions.md)
- Rules for agents (and humans): [`CLAUDE.md`](CLAUDE.md)
- Tests: `npm test`
- Sending MIDI to the controller: only through `tools/midi-send`, which refuses the Rane One unless
  `~/.rane-armed` exists.
