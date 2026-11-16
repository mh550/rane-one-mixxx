# capture.jsonl

A recording of every MIDI message a USB controller sent to the host, one message per line. Lines are numbered from
1. Each line is one JSON object, ending in a newline, with exactly these keys in this order:

- `t_us`: when the host received the message, in microseconds since the recording started. An integer that never
  goes down; several messages can share a time.
- `bytes`: the raw MIDI message as uppercase hex, status byte first. `"9A3C40"` is the three bytes `0x9A 0x3C 0x40`.
  This is the message itself; every key after it is derived from it.
- `type`: from the status byte's high nibble: `off` (0x8n), `on` (0x9n), `pat` (0xAn, polyphonic aftertouch), `cc`
  (0xBn, control change), `pc` (0xCn), `cp` (0xDn, channel pressure), `pb` (0xEn, pitch bend), or a system type
  (`sysex`, `clock`, …) for 0xF0 to 0xFF.
- `ch`: the MIDI channel, 1 to 16 (the status byte's low nibble plus 1); `null` for system messages.
- `d1`, `d2`: the first and second data bytes, 0 to 127; `null` when the message has none.
- `value`: for `pb`, `d1 + 128 * d2` (the way the MIDI standard assembles a pitch-bend value); for other types `d2`,
  or `d1` when the message has only one data byte; `null` when it has none. It is a convenience: nothing says the
  controller means its bytes the way the MIDI standard does.
