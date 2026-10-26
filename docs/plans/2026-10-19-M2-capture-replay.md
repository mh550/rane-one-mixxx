# M2 plan · Capture and replay (2026-10-19)

Goal (spec §5 M2): recording the controller is cheap, labelled and repeatable, and a recording can be played back
into Mixxx with its timing. This plan settles what M2-02..M2-08 build: the capture file format, the SMF library,
how `tools/capture` reads the One (D14), replay through the `tools/midi-send` gate, the census CSV, the guided
session Michael runs, and the outline of `HARDWARE-TESTS.md`. Build-only policy: every M2 test runs on fixtures,
FIFOs and stubs. The live steps (the M2-04 Mixxx replay, Michael's session) are written out under Replay and
Capture session.

Machine facts were read on Michael's desktop on 2026-10-20 08:23–08:31 with read-only commands (Evidence below).
Nothing was sent to any MIDI port. MIDI facts cite `captures/2026-10-19-quick/`. Everything else about the
protocol stays UNVERIFIED until the session's captures exist.

Conventions, as in M1 and M3: tools are executables in `tools/`. The new ones are Node 24 ES modules without an
extension (`#!/usr/bin/env node`). `package.json` has `"type": "module"`, and Node 24.21 runs an extensionless
file as ESM (checked, Evidence). Each tool prints `usage: tools/<name> …` and exits 2 on bad arguments, with
cases added to `tests/tools-usage.test.mjs`. Exit 1 means bad input or I/O failure. Zero dependencies. Tests write
only under a temp dir. Shared code lives in `tools/lib/`: `midi-parse.mjs` (M1), `jsonl.mjs` and `smf.mjs` (new).
M2-08 checks that no tool keeps a private copy.

## JSONL format

Every capture is a `.jsonl` file: UTF-8, one JSON object per line, each line ending in `\n`, with no header line
and no blank lines. Each object has **exactly these seven keys, in this order**:

| Key | Type | Meaning |
|---|---|---|
| `t_us` | integer ≥ 0 | Host microseconds since capture start. For `tools/capture`, the start is the moment the device open returned. For `tools/capture-convert`, it is SMF tick 0. Non-decreasing through the file. Messages that arrived in one `read()` share a value. |
| `bytes` | string | The message's raw bytes as uppercase hex, no spaces, status byte included (running status resolved), e.g. `B0065C`. SysEx carries `F0 … F7`. A truncated SysEx has no `F7`. **This is the ground truth.** The other keys are derived from it. |
| `type` | string | `on` `off` `pat` `cc` `pc` `cp` `pb` (channel messages, the same words as `describe()` in `midi-parse.mjs`), `sysex`, `mtc` `spp` `song` `tune` (system common), `clock` `start` `continue` `stop` `sense` `reset` (real-time). |
| `ch` | 1..16 or `null` | Channel, 1-based (status low nibble + 1). `null` for system messages. |
| `d1` | 0..127 or `null` | First data byte (note, CC number, program, pressure, LSB). `null` when the message has none. |
| `d2` | 0..127 or `null` | Second data byte (velocity, CC value, MSB). `null` when the message has none. |
| `value` | integer or `null` | The message's value: `d2` for `on` `off` `pat` `cc`; `d1` for `pc` `cp` `mtc` `song`; **14-bit `d1 \| d2 << 7` (0..16383, centre 8192) for `pb`** and `spp`; `null` otherwise. |

A note-on with velocity 0 stays `type: "on"`, `value: 0`. Captures show what the device sent. Readers that want
"release" treat `off` and `on` with value 0 alike. Three lines as `tools/capture-convert` will write them from
`captures/2026-10-19-quick/platter.mid`. They are the file's first three channel events, at ticks 2651, 2651 and
2673 of a 1 ms tick (decoded by hand from the hex dump in Evidence):

```jsonl
{"t_us":2651000,"bytes":"B0065C","type":"cc","ch":1,"d1":6,"d2":92,"value":92}
{"t_us":2651000,"bytes":"E0153D","type":"pb","ch":1,"d1":21,"d2":61,"value":7829}
{"t_us":2673000,"bytes":"B0065D","type":"cc","ch":1,"d1":6,"d2":93,"value":93}
```

(Pitch bend 7829 = 8192 − 363, the `-363` that aseqdump printed in `platter.txt`.) A SysEx line looks like
`{"t_us":10,"bytes":"F07E7F0601F7","type":"sysex","ch":null,"d1":null,"d2":null,"value":null}`. That one is
synthetic: no SysEx from the One has been seen.

`tools/lib/jsonl.mjs` holds the only implementation of this format:

```js
export function toRecord(msg, t_us)        // parser message {status, data, truncated?} → record (the 7 keys)
export function formatLine(rec)            // record → line, keys in table order, ends in "\n"
export function parseLine(line, where)     // line → record; throws Error("<where>: …") on any violation
export function readJsonl(path)            // → records; errors name "path:line"
export function createJsonlWriter(path, { force } = {}) // opens path ("wx", or "w" with force) → { write(msgs, t_us), close(), count }; writeSync per call
```

`parseLine` is strict. It rejects a missing key, an extra key, a non-integer or negative `t_us`, lowercase or
odd-length hex, and any derived key that disagrees with re-deriving it from `bytes` through `midi-parse.mjs`.
`readJsonl` also rejects a `t_us` that goes backwards. Keys are strict, so fixtures document themselves in a
sibling `README.md`, never in an extra key. That settles M2-05 step 1: `tests/fixtures/README.md` says which
`.jsonl` files are synthetic.

Size: the quick capture's 58,650 messages make 4.8 MB of JSONL (≈ 82 bytes per line), and gzip takes that to
0.6 MB (measured with a scratch conversion, Evidence). Motor-on, the One sent ≈ 2000 messages/s (below). So a
60 s motor-on step is ≈ 9–10 MB, and a whole session ≈ 100 MB in the working tree and ≈ 12 MB packed. Files are
committed as plain `.jsonl`: each stays far under GitHub's 50 MB warning, and git compresses them.

## SMF library

`tools/lib/smf.mjs`, a pure ES module (the two file wrappers are its only I/O). It is used by
`tools/capture-convert` (arecordmidi's files in) and `tools/replay` (files for aplaymidi out).

```js
export function readSmf(buffer)            // → { format, division, tracks: [[event]], events: [event] }
export function writeSmf({ division, tempo, events }) // format 0, one track → Buffer
export function ticksToMicros(smf)         // → function(tick) → µs, from division and the tempo map
export function readSmfFile(path); export function writeSmfFile(path, opts) // tmp + rename
// event: { tick, kind: "midi"|"sysex"|"meta", bytes: Uint8Array, meta?: { type, data }, escape?: true }
```

- **Read:** `MThd` with length ≥ 6 (extra header bytes skipped), formats 0 and 1, then each `MTrk`. Unknown chunk
  types are skipped. Format 2 and SMPTE division (high bit set) are rejected with an error naming the offset;
  arecordmidi writes neither unless given `-f`. Delta times are variable-length quantities of up to 4 bytes (more
  is an error). Running status is resolved inside the track. Meta (`FF type len data`) and SysEx (`F0 len data`,
  `F7 len data` escapes) cancel running status, as the SMF 1.0 spec says. A SysEx event's `bytes` is `F0` plus
  its data, so the `F7` is included when the file has one. `events` is all tracks merged by tick, stable within
  a tick (track order, then file order). End of track ends the track. A track that ends without it and runs out
  of bytes is an error.
- **Tempo:** `FF 51 03 tt tt tt` sets µs per quarter note from its tick on (default 500000 before the first
  tempo event). `ticksToMicros` integrates the tempo map, so µs(tick) = Σ over segments of Δticks × tempo /
  division, in exact integer arithmetic (BigInt) and rounded to the nearest µs at the end. With division 1000 and
  tempo 1000000, one tick is 1000 µs.
- **Write:** always format 0, one track. Tick 0 holds `FF 51 03` with the given tempo. Then come the events and
  `FF 2F 00`. A channel message (status 0x80–0xEF) is written with its status byte every time (no running status).
  A complete SysEx (`F0 … F7`) is written as `F0 <VLQ len> <data…F7>`. Anything else is an error, naming the
  event: system common, real-time and a truncated SysEx. In an SMF, `FF` is a meta event, and F1–FE would need
  `F7` escapes that aplaymidi may not honour. Events must be in non-decreasing tick order (an error otherwise).
  Default `division` 1000 and `tempo` 1000000.
- Tests (`tests/smf.test.mjs`, M2-02 step 1) cover: a hand-made format-0 file (header, tempo, time signature, CC,
  pitch bend, a note pair with running status, a SysEx, end of track) that round-trips with identical events and
  ticks; VLQs of exactly 1, 2 and 3 bytes (0x7F, 0x80/0x3FFF, 0x4000/0x1FFFFF), both read and written; division
  1000 + tempo 1000000 → 1000 µs per tick, plus a mid-file tempo change; and errors for a truncated track and for
  SMPTE division.
- `tools/capture-convert <file.mid> [--out file.jsonl] [--force] [--allow-dropped]` (M2-02): `readSmf`, then for
  each `midi` or `sysex` event (meta skipped), one per-file `createParser().feed(bytes)`. A `midi` event or a
  complete `F0 … F7` must end in its own message (only a SysEx left open before it, now truncated, may precede
  it). An F0 packet without F7 and an F7 event (`escape: true`) carry raw bytes and may yield any number of
  messages (D16: SysEx divided across events, SMF 1.0). At the end, `flush()` writes a still-open SysEx truncated.
  Each message becomes `toRecord(msg, µs(tick))`, written next to the input with `.mid`/`.midi` replaced by
  `.jsonl`. Dropped bytes fail the conversion unless `--allow-dropped`. It refuses to overwrite unless `--force`,
  and it writes through a temp file, so a failure keeps the old output. For `platter.mid` this gives 58,650 lines,
  29,323 of them `cc` with `d1` 6, and the last `t_us` 48,390,000 (last tick 48,390, Evidence). Every message
  matches aseqdump's `platter.txt` in order (M2-02, 2026-10-20).

## Capture backend

**D14 *default*** (`docs/decisions.md`; feature M2-01 step 3 calls it D10, but D10 already holds the launcher's
start check, so this decision is D14). `tools/capture` reads the rawmidi device read-only and stamps each read
with `process.hrtime`. arecordmidi plus `tools/capture-convert` is the manual fallback.

```
tools/capture (--port <name> | --device <path>) --out <file.jsonl> [--seconds <n>] [--wait <s>] [--force]
```

- **By name:** `--port 'Rane ONE MIDI 1'` runs `amidi -l` and takes the row whose name column (everything after
  `Dir Device`) equals the argument exactly. Its `hw:C,D,S` becomes `/dev/snd/midiC<C>D<D>`. Card numbers change
  on replug (CLAUDE.md), so the tool resolves the name every time and never stores a number. An absent name, or one
  listed only as an output, exits **4** with `capture: no MIDI input port named '<name>' (amidi -l lists: …)`
  (built: the row's `Dir` must contain `I`; two input rows with the name exit 1, "use --device"; a row on a
  subdevice other than 0 exits 1, because `/dev/snd/midiC<C>D<D>` opens the first free subdevice and can't choose).
  `CAPTURE_SND_DIR` replaces `/dev/snd` for the tests, which point it at a temp dir holding a FIFO. With `--wait <s>`, `amidi -l` is polled
  every 100 ms for up to `s` seconds before giving up. The power-on step needs this, because the One's port
  doesn't exist while it is off. Once the name appears, the open is retried for up to 2 s on `ENOENT`/`EACCES`,
  since udev may not have set the node's ACL yet.
- **`--device <path>`** skips the lookup. It is for tests (a FIFO) and the fallback of last resort.
- **Read-only, and why the read runs in a child process.** Opening the device and reading it happen in a child
  that is the same file run as `tools/capture --reader <path>`. That child is the only code that opens the device,
  and it does so exactly as `fs.openSync(path, "r")`: `O_RDONLY`, so the kernel can't take a write through this
  fd. It loops on `fs.readSync(fd, buf)` (blocking). Right after each read returns it takes
  `process.hrtime.bigint()` and writes a frame to fd 1 with `fs.writeSync(1, frame)`. `process.stdout.write`
  must not be used: the child's event loop never runs, so it would never flush. A frame is 1 byte of kind,
  8 bytes of ns, 4 bytes of length, then the payload. Built with four kinds: `0` attempt (sent before each open
  try, so the parent's busy timer runs from the latest try, not across the ENOENT retries), `1` opened (length 0,
  right after the open returns; its stamp is `t_us` 0), `2` data (the bytes of one read) and `3` error (JSON
  `{phase, code, message}`, then the child exits 1). A `readSync` that returns 0 bytes is EOF: a FIFO
  whose writer closed, never a live rawmidi device. The child then exits 0, and the parent finishes as if it had
  been stopped (exit 0). The parent runs the
  event loop: it parses frames, feeds `midi-parse.mjs`, and `writeSync`s one JSONL line per message, so a kill
  loses nothing already read. The output is opened only by `createJsonlWriter` in `tools/lib/jsonl.mjs`, so
  `tools/capture`'s only `openSync` is the device's `"r"`. It also handles Ctrl-C, `--seconds` and the open
  timeout. To stop, it sends the
  child SIGTERM, drains the pipe to EOF, prints a summary to stderr (messages per type, `dropped`, duration) and
  exits 0.
  Why a child: a worker thread blocked in `readSync` on the rawmidi device made `process.exit()` hang (2 min 25 s,
  until SIGTERM). A SIGTERM to a separate process ends both a blocked `read()` and a blocked `open()` (checked on
  a FIFO, Evidence). Both processes use the monotonic clock, so stamps agree. hrtime is CLOCK_MONOTONIC, and NTP
  steps don't move it.
- **Busy device.** A rawmidi input substream on the One can't be opened twice. A blocking open **waits
  indefinitely** while another program holds it (seen while `aseqdump -p 'Rane ONE'` was subscribed). The other
  way round, aseqdump got `Cannot connect from port 24:0 - Resource temporarily unavailable` while our open held
  it (Evidence). So when the device is a character device and the child has not reported "opened" within 2 s,
  the parent kills it and exits **5**: `capture: <port> is busy: another program has it open (Mixxx, aseqdump,
  arecordmidi, Serato's bridge?); close it and retry`. A FIFO has no timeout, because its open waits for the
  writer by design. Close Mixxx before a capture session. If Mixxx is bound to the One, it holds the port, and a
  running capture stops Mixxx from binding it too.
- **Ends:** SIGINT (Ctrl-C; in a terminal the child gets it too, which is expected) or SIGTERM to the parent,
  both a clean stop with exit 0; `--seconds n` after the open; or the device going away (`ENODEV`/`EIO`: lines
  written so far are kept, `capture: device gone after <t> s`, exit 1). A partial message at the end counts in `dropped`. `--out` must not exist unless
  `--force`. The file is created (through `createJsonlWriter`) before the device is opened, so a bad path fails
  first. If the device never opens (busy, open error, a stop first), the still-empty file is removed again, so a
  redo needs no `--force`; a file that existed before (`--force`) is left in place, emptied, never deleted. A stop
  before the open exits 1 (`stopped before the device opened`), not 0: no capture exists. A failing output write
  (ENOSPC) stops the reader and exits 1 naming the lines written; the writer cuts a write that failed part way back
  to its last whole line, so the file stays valid JSONL (M2-08 review #1). SIGHUP is a stop like SIGTERM, and an `exit`
  handler kills the reader on any other parent exit, so it never stays behind holding the device; only a SIGKILL
  of the parent can orphan it (it then dies on its next read, EPIPE). Known limit: a stop signal landing in the
  microseconds between the reader's `readSync` returning and its frame write loses that one read; a frame cut
  short is reported (`lost a partial frame`). The busy exit (5) can't be reached with a FIFO, so it is not in the
  suite; it was checked live (Evidence, M2-03).
- **Timestamps:** one stamp per `read()`. snd-usb-audio delivers what arrived in each USB transfer, so the
  messages of one transfer share a `t_us`. A message split across two reads takes the stamp of the read that
  completes it. The platter's own timing is expected to come from the controller's
  counter (spec §2, UNVERIFIED), so host µs order the messages and measure gaps. They do not time the platter.
- Tests (`tests/capture.test.mjs`, M2-03) use `--device <fifo>`: three chunks, one of which splits a CC and one
  holds a SysEx, give one line per message with `t_us` non-decreasing and `bytes`/`type`/`value` per the table.
  `--seconds 1` ends by itself in under 3 s. A stubbed `amidi -l` (with the real 2026-10-20 listing `IO  hw:2,0,0
  Rane ONE MIDI 1`) resolves to `/dev/snd/midiC2D0`. An absent name exits 4. The source check (M2-03 step 3) is
  `grep -nE "openSync|createWriteStream|open\\(" tools/capture`. It must show exactly one line, the device's
  `fs.openSync(path, "r")`. `grep -nE "aplaymidi|amidi -[^l]|amidi\"" tools/capture` must show nothing.
- **Fallback (manual, when `tools/capture` misbehaves):**
  `arecordmidi -p 'Rane ONE' -b 60 -t 1000 <step>.mid`, Ctrl-C to stop, then `tools/capture-convert <step>.mid`.
  `-b 60 -t 1000` gives division 1000 and tempo 1000000, which is the header of `captures/2026-10-19-quick/
  platter.mid` (`MThd … 0000 0001 03e8`, `FF 51 03 0F 42 40`). One tick is 1 ms, so this path's `t_us` is coarse
  to 1 ms. aseqdump accepted the client name `Rane ONE`, and arecordmidi uses the same ALSA address parser.
  The fallback reads through the sequencer and never writes either.

## Replay

```
tools/replay (--to-port <name> | --dry-run [--out <file.mid> [--force]] [--to-port <name>]) [--from <s>] [--to <s>] [--speed <k>] <file.jsonl>
```

JSONL → SMF (format 0, division 1000, tempo 1000000 µs, so 1 tick = 1 ms, the same as arecordmidi's files above) →
`tools/midi-send play <client>:<port> <file.mid>`. `tools/replay` **never calls aplaymidi itself**. The gate stays
the only sender (CLAUDE.md), so its refusal rules apply to replays too. `tools/midi-send` keeps no log, so
replay prints the exact `tools/midi-send play …` line it runs to stderr. A session that replays copies that line
into its progress entry (CLAUDE.md: log what you sent).

- **Selection and timing:** keep records with `from·10⁶ ≤ t_us < to·10⁶` (defaults 0 and ∞). The event time is
  `(t_us − from·10⁶) / speed`, and the tick is `round(time / 1000)`. Ticks are rounded from absolute times, never
  summed from rounded deltas, so error never builds up: every event is within 0.5 ms of its scaled `t_us`.
  `--speed 2` halves every gap. Order within a tick is kept. Events are taken from `bytes` (via `midi-parse.mjs`,
  so a hand-edited file can't smuggle in a non-message), never rebuilt from the derived keys. **Only channel
  messages are replayed.** SysEx, system common and real-time records are dropped and counted on stderr
  (`replay: dropped 3 sysex, 0 system, 12 real-time`). The SMF writer can't carry most of them, and CLAUDE.md
  never sends SysEx. With no `--from`,
  leading silence is kept, so the replay starts exactly as the capture did.
- **Port by name:** `--to-port 'Midi Through'` reads `aconnect -o` and takes the client whose quoted name equals
  the argument exactly (`client 14: 'Midi Through' [type=kernel]` → `14:0`). An absent name exits 4.
- **Never to the One:** a name matching `/rane/i` exits 3 (`replay: refusing to replay into the Rane One`), and so
  does a destination from which a Rane client is reachable. That uses **the gate's own transitive walk**:
  `Connecting To` subscriptions, plus every port of a user client it reaches. Replay runs it **whatever the arm
  state**, because midi-send runs it only when disarmed. The awk walk moves out of `tools/midi-send` into
  `tools/lib/rane-route.awk`, used by both, with no change in behaviour (midi-send's safety tests must stay green,
  and a replay test adds a Midi Through → user client → Rane route). Why: D13 allows sends to the One, and
  the dev profile may bind Mixxx to both ports. A capture replayed through Mixxx to the One would be outbound bytes
  no one has traced (D13: replays go through Midi Through). If Mixxx is bound to the One as well, replay is
  refused until that binding is removed.
- **The SMF** goes to a `mkdtemp` directory and is deleted after `midi-send` returns. `--dry-run --out` writes it
  and sends nothing. `--dry-run` prints the event count, duration and the `midi-send` command it would run.
  `--from`/`--to` that keep nothing exit 1. Exit codes from `midi-send` (3, 4) pass through.
- **As built (M2-04):** `--dry-run --to-port` runs the name lookup and route walk and sends nothing. Two clients
  with the same name exit 4 (no guessing). `--out` is refused if it exists, unless `--force`, so a slip can't
  overwrite the capture. The route is checked once, before sending, as in midi-send. A stop (SIGINT/SIGTERM/SIGHUP)
  before midi-send runs removes the temp directory; during the replay it is passed to midi-send's player. Either
  way replay exits 128+n. midi-send's failures other than 3 and 4 become 1, so exit 2 always means replay's own
  usage. The walk is `tools/lib/rane-route.awk` (byte-identical to the old inline program), found through
  `readlink -f` with `CDPATH` cleared.
- **Precision:** aplaymidi schedules on the ALSA sequencer queue with 1 ms ticks here, and Mixxx polls MIDI every
  5 ms on Linux (spec §2). Replay timing is therefore good to ~1 ms. It is fit for driving the mapping, not for
  re-measuring the host timing of the original capture.
- Tests (`tests/replay.test.mjs`, M2-04): `--dry-run --out` on a fixture, read back with `readSmf`, gives the same
  bytes, and every tick·1000 is within 1000 µs of the scaled `t_us`. `--speed 2`, and `--from 20 --to 37` on a
  fixture that spans 0–60 s. Stubbed `aconnect`/`amidi`/`aplaymidi` on PATH (as in `tests/midi-send.test.mjs`)
  check that `--to-port 'Midi Through'` calls `tools/midi-send play 14:0 <tmp>.mid`, and the stubs' call log plus
  a source grep show no `aplaymidi` in `tools/replay`. A Rane name exits 3 with no call.
- **Live step (M2-04 step 3, dev Mixxx only, `WAYLAND_DISPLAY` set; otherwise skipped with a note):**
  1. `tools/null-sink up && tools/install-mapping && tools/mixxx-dev start` (Mixxx on Midi Through only).
  2. Dry run: `tools/replay --dry-run --out /tmp/harness/…/r.mid --from 19 --to 21
     captures/2026-10-19-quick/platter.jsonl`. Expect **3396 events, 1697 of them CC 6**. The motor starts at
     tick 19,236 (the note-on), so second 19 holds only 1400 events and second 20 holds 1996 (scratch walk and
     reviewer recount, Evidence). `--from 20 --to 22` would give 3992 events and 1996 CC 6.
  3. `tools/replay --to-port 'Midi Through' --from 19 --to 21 captures/2026-10-19-quick/platter.jsonl`, then
     `grep -c` the CC 6 input lines in `dev-profile/mixxx.log`. Expect 1697, which is "about 2000" in M2-04
     step 3's words, and no `Warning`/`Critical` on the `[Controller]` thread.
  4. `tools/mixxx-dev stop && tools/null-sink down`. `pactl info` must show the default sink unchanged.
  Undo: nothing persists except `mixxx.log` lines. The replay sends only to Midi Through (14:0), so it reaches only
  Mixxx (128:1 in M1-05's run). Log the send in progress.

## Census

```
tools/census <file.jsonl>… [--out reference/rane-one-mk1-midi-map.csv] [--shift <ch>:<note>] [--comment <text>]
tools/census --diff reference/rane-one-mk2-djay-midi-map.csv [<file.jsonl>…]
```

One row per control-shaped message group. The CSV header row is exactly

```
control,status,channel,number,min,max,sends_on_release,pair_14bit_msb,pair_14bit_lsb,shift,source_file
```

and the columns mean:

| Column | Meaning |
|---|---|
| `control` | Label. Auto-made as `<kind> ch<ch> <number>` (`cc ch1 6`, `note ch1 0`, `pb ch1`) until M6 names controls. |
| `status` | The kind's status nibble in hex without a channel: `90` note (on and off both land here), `A0` poly pressure, `B0` CC, `C0` program, `D0` channel pressure, `E0` pitch bend. |
| `channel` | 1..16. |
| `number` | Note or CC number (the MSB number for a 14-bit pair). Empty for `C0`, `D0`, `E0`. |
| `min`, `max` | Over `value`. For notes, only note-ons with velocity > 0 count. For a 14-bit pair it is the combined `msb << 7 \| lsb`. For pitch bend, 0..16383. |
| `sends_on_release` | `true`/`false`. For a note: a release (`off`, or `on` with value 0) was seen for it. For a CC: its values take exactly two settings, 0 and one other, and they alternate (a CC-style button). Otherwise `false`. |
| `pair_14bit_msb`, `pair_14bit_lsb` | The two CC numbers (e.g. `9` and `41`). Filled when CC n (0–31) and CC n+32 on the same channel come as adjacent pairs (≥ 90 % of the rarer one's messages sit directly next to one of the other on that channel). The pair is then one row, and neither CC gets a row of its own. |
| `shift` | With `--shift <ch>:<note>`: `true` if every message of the row came while that note was held, `false` if none did, `both` otherwise. Empty without `--shift`. The MK2 map has Shift on channel 15 (0-based), note 50, i.e. `--shift 16:50`. That is UNVERIFIED for the MK1 until the census shows it. |
| `source_file` | Repo-relative capture file(s) the row's messages came from, `;`-joined and sorted. |

- Rows are sorted by `channel`, then `number` (empty first), then `status`. SysEx and system messages get no row.
  They are counted on stderr (SysEx with its distinct first 4 payload bytes), so a power-on dump in SysEx form is
  not lost silently.
- The output starts with `#` comment lines (`# rane-one-mk1-midi-map · tools/census <args> · <date>`, then
  `--comment` text), then the header row. Readers of this CSV skip leading `#` lines.
- On `captures/2026-10-19-quick/platter.jsonl` (M2-05 step 4) the census gives exactly three rows: `cc ch1 6`,
  `pb ch1`, `note ch1 0` (aseqdump shows note 0 ch 0 on/off pairs at lines 14593/14660 and 58117/58336 of
  `platter.txt`). It is saved with `--comment "partial: one quick platter capture; the full census comes from the
  capture session"`.
- **`--diff`** reads the MK2 CSV (`section,djay_keyPath,channel,data,msgType,extra`). Its `channel` is 0-based:
  the values run 0..15 (counted 2026-10-20). `msgType` 1 is a note (Shift; `turntable1.pitchBendPlus` ch 0 data
  11) and 3 is a CC (`mixer.crossfade` ch 15 data 8). The 6 rows of type 0 (ch 14, data 0–5, djay's "Unknowns")
  have an unknown kind. MK2 rows with the same channel/data/msgType collapse to one, with keypaths `|`-joined.
  A row matches when channel (MK2 + 1) and number agree. The output is CSV on stdout:
  `diff,status,channel,number,mk1_control,mk2_section,mk2_keypaths,same_kind`, where `diff` is `only-mk1`,
  `only-mk2` or `both` and `same_kind` is `true`/`false`/`unknown`, sorted like the census. The MK2 map is a hint
  (D6). The diff shows where to look, and it never moves an MK2 fact into the MK1 file.
- Tests (`tests/census.test.mjs`, M2-05) use the synthetic `tests/fixtures/census-small.jsonl`, documented in
  `tests/fixtures/README.md`. It holds a note on/off pair, a note with no release, a CC swept 0..127, a 14-bit pair
  CC 9/41 and a pitch bend, on two channels. Only the pair is `sends_on_release` `true`. CC 9/41 is one row. The
  sweep is 0/127. The order is checked. Then a `--diff` run against a 3-row MK2 extract checks one row of each
  `diff` kind.

**As built (M2-05, 2026-10-21).** The rules live in `tools/lib/census.mjs` (pure); `tools/census` does the files.
Refinements of the rules above:
- 14-bit pair: "next to" means the neighbouring message on that channel (a note in between breaks it). When both
  CCs have the same count, *each* must meet the 90 % share. Each accepted pair is reported on stderr with its
  counts and share, so a false pair (say, a button on CC n+32 pressed during a CC n sweep) can be seen. Values
  follow the stream's order: MSB first unless LSB→MSB neighbours outnumber MSB→LSB ones (on a tie, from a capture
  stopped mid-pair, unless they are closer in time; M2-08 review #4). Then each LSB completes a
  value with the last MSB (LSB-only updates count), and a half that comes before any of the other completes nothing
  (a capture that opens mid-pair). A CC that is a pair in one file and plain in another gives two rows (7-bit and
  14-bit values are never mixed).
- A note seen only as releases has an empty `min`/`max`. `sends_on_release` is always `false` for a pair, `A0`,
  `C0`, `D0` and `E0`.
- A CC button's alternation is judged within each file (a file may start on either setting).
- `--shift` judges each message by the Shift state before it (so the Shift note's own row is `both`). Shift counts
  as up at the start of each file.
- `source_file` is repo-relative; a file outside the repo keeps its absolute path.
- `--out` refuses an existing file unless `--force`. `--diff` prints to stdout with no comment line, or (M5-03)
  writes `--out` with a first comment line `# rane-one-mk1-vs-mk2 · tools/census <args> · <date>` and `--comment`'s
  line after it; it takes no `--shift`, and `--comment` only with `--out`. A `--comment` with a line break, and the
  same capture given twice, are usage errors.
- `--diff` with no capture file takes the MK1 side from `reference/rane-one-mk1-midi-map.csv` (M2-05 step 3 runs it
  that way); it gives the same output as diffing the capture the file came from.
- `--diff`: a pair row also matches an MK2 row at its LSB number. Each (MK1 row, MK2 group) match is one `both`
  line, so a row can appear twice. `status` is the MK1 kind for `both` and `only-mk1`, the MK2 kind for `only-mk2`
  (empty for type 0). Against the real map (595 rows, 195 groups) the quick capture gives `both` 2, `only-mk1` 1
  (`pb ch1`), `only-mk2` 193. The 2 `both` lines have `same_kind` `false`: MK2 channel 0 data 0 is a CC
  (`libraryRotary`) and data 6 a note (`loadTrack`), while the One MK1 sent note 0 and CC 6 there.

## Capture session

`tools/capture-session [--label <label>] [--resume] [--list] [--port <name> | --device <path> | --capture-cmd
<cmd>]` walks Michael through spec §6 one recording at a time. It creates `captures/<YYYY-MM-DD>-<label>/`
(default label `census`, local date). It refuses an existing directory unless `--resume`, which continues at the
first step that has no README line. Each step records through `tools/capture` (or `--capture-cmd`, a test stub
taking the same arguments) into `<nn>-<step>.jsonl`. `nn` runs 01..32 in the order performed, so `ls` lists the
files in session order, and the §6 group number appears in `--list` and in README.md.

`tools/capture` runs as a child with stdin `'ignore'`, so the session owns the keyboard. Enter stops a recording
by sending the child SIGINT, which is capture's clean stop. A Ctrl-C at the session's own terminal also reaches
the child (same process group). The session catches it, lets the current capture finish cleanly, keeps that file
as an unreviewed take, writes the README and exits 130. `--resume` then offers that step again.

Per step: print the group, the §6 text and the prompt. `Enter` starts the recording, `s` skips it. While it
records, the tool shows the elapsed time, with a bell (`\a`) and `time's up` at the expected length on timed
steps, and `Enter` stops (timed steps also stop by themselves). Then `Enter` keeps the take, `r` re-records it
(the file is overwritten), and a one-line note prompt follows. README.md gets one line per step, written when
it is kept or skipped (a redo replaces the line, never adds one):

```
- `07-hand-d1-slow.jsonl` · §6.3 Platter by hand, deck 1 · 1532 messages, 31.2 s · note: <Michael's note>
- `29-strip-d1.jsonl` · §6.7 Strip search · skipped · note: no strip on the MK1?
```

The README starts with the date, the tool's `git rev-parse --short HEAD`, the port as resolved
(`Rane ONE MIDI 1 = hw:2,0,0`) and a setup note typed at the start (Stop Time and torque switch positions). A
capture that fails with exit 4 or 5 prints what to fix (power, a USB cable, close Mixxx) and offers the step again.
Nothing is ever sent: the session only runs `tools/capture`, and `~/.rane-armed` is not read.

**Before starting** (spec §6, verbatim): "tape a mark on each platter's edge and one on the chassis next to it;
motor off; all faders and knobs at a known position (write it down in the prompt)." The opening prompt writes that
known position down: channel faders and crossfader down/centre, EQ, gain and filter knobs at 12 o'clock, pitch
faders at centre (the centre detent), 33 selected, Stop Time and torque as Michael normally keeps them (he types
them into the setup note), both platters still, source selectors on USB.

The §6 steps, with each recording's prompt, file and expected duration. Durations include reading the prompt.
Timed steps stop by themselves. **As built (M2-06, D17):** the numbers and the 28.15 min total below are the plan's.
The tool numbers the recordings 01–34, with 8 of them as optional extras at the end. See "As built" after the
totals; `tools/capture-session --list` is the source of truth.

**§6.1 Power-on dump:** "power the One off, start recording, power it on, wait 10 s."

| nn · file | Prompt | Expected |
|---|---|---|
| `01-power-on` | Power the One OFF now (rear power switch). When it is off, press Enter, then power it ON as soon as the screen says `RECORDING: power on now`. Recording stops by itself 10 s after its MIDI port appears. | 1.0 min |

How it runs: after Enter, if `Rane ONE MIDI 1` is absent from `amidi -l`, the tool starts `tools/capture --wait
60 --seconds 10` at once and prints `RECORDING: power on now`. `--seconds` counts from the open, so the
recording runs 10 s after the port appears. If the port is still present, it prints `still there: is it off? Wait
for RECORDING before powering on`, polls up to 30 s for it to vanish, and then does the same. If it never
vanishes, the One is in a standby that keeps USB alive. The tool records 10 s from then, writes that into the
README line, and asks for a power cycle while recording (a re-enumeration ends that capture with exit 1, which
the step reports and offers to redo). The burst on first open (CLAUDE.md) is most likely buffered until the host
polls the device, so opening a moment after enumeration should still catch it (UNVERIFIED; this step checks it).

**§6.2 Census:** "every button (press, hold 1 s, release), with and without Shift; every fader and knob end-to-end
slowly; every pad in every pad mode; both decks (deck switch / layer buttons too)."

| nn · file | Prompt | Expected |
|---|---|---|
| `02-census-mixer` | Mixer and FX (centre): every button: press, hold 1 s, release; then each again while holding Shift. Every fader and knob slowly from one end to the other and back: crossfader, channel faders, EQs, filters, gains, FX knobs, cue/headphone and master knobs. Press Enter when done. | 2.5 min |
| `03-census-d1-controls` | Deck 1 (left): every button: press, hold 1 s, release, then again with Shift held, including the deck switch / layer buttons. Pitch fader and every deck knob end to end slowly. Don't touch the platter. Enter when done. | 2.5 min |
| `04-census-d1-pads` | Deck 1 pads: for each pad-mode button in turn, press it, then press and release each pad once; then the same with Shift held. Enter when done. | 2.0 min |
| `05-census-d2-controls` | Deck 2 (right): same as deck 1: every button with and without Shift, deck switch / layer buttons, pitch fader and knobs end to end. Enter when done. | 2.5 min |
| `06-census-d2-pads` | Deck 2 pads: each pad mode, each pad once, then with Shift. Enter when done. | 2.0 min |

**§6.3 Platter, motor off, by hand** (each deck): "one slow full turn forward, mark to mark, then backward; one
fast turn each way; ten turns forward counted mark to mark (resolution check: 3600 ticks/rev?); touch and release
the platter top without turning it; the jog in any shifted or alternate mode." The same five recordings for deck 1
(`07`–`11`) and then deck 2 (`12`–`16`, `-d2`):

| nn · file | Prompt | Expected |
|---|---|---|
| `07-hand-d1-slow` | Deck 1, motor off. Align the platter's tape mark with the chassis mark. Turn the platter slowly one full turn forward, mark to mark (about 5 s), pause, then one full turn backward to the mark. Enter when done. | 0.5 min |
| `08-hand-d1-fast` | One fast full turn forward, then one fast full turn backward. Enter when done. | 0.25 min |
| `09-hand-d1-ten` | Align the marks. Turn forward ten full turns, counting each time the marks line up, and stop exactly on the mark after the tenth. Enter when done. | 0.75 min |
| `10-hand-d1-touch` | Touch the platter top and lift your hand five times, without turning it. Enter when done. | 0.25 min |
| `11-hand-d1-alt` | Jog in the other modes: hold Shift and turn the platter a little each way; then any jog-mode button the deck has, turn a little each way, and set it back. Enter when done. | 0.5 min |

**§6.4 Platter, motor on** (each deck): "start the motor with Play; 60 s untouched at 33; switch to 45, 60 s; hold
the record still for 5 s while the platter spins underneath, release; a backspin; stop the motor (with the Stop
Time knob at minimum, then at maximum)." Deck 1 is `17`–`22` and deck 2 is `23`–`28` (`-d2`):

| nn · file | Prompt | Expected |
|---|---|---|
| `17-motor-d1-33` | Deck 1 at 33. Press Enter to start recording, then press Play to start the motor, then hands off. Stops by itself after 65 s. | 1.25 min |
| `18-motor-d1-45` | Motor running at 33. Press Enter; when the timer shows 5 s, switch to 45 and keep hands off; when it shows 65 s (bell), switch back to 33. Stops by itself at 75 s, so both switches are in this file. | 1.4 min |
| `19-motor-d1-hold` | Motor running at 33: hold the record still for 5 s while the platter spins underneath, then release and wait 5 s. Enter when done. | 0.3 min |
| `20-motor-d1-backspin` | One backspin; let the record run back up to speed and wait 5 s. Enter when done. | 0.3 min |
| `21-motor-d1-stop-min` | Motor running. Press Enter, then turn the Stop Time knob to minimum, wait 2 s, press Play to stop the motor and wait until the platter stands still. Enter when done. | 0.35 min |
| `22-motor-d1-stop-max` | Motor stopped. Press Enter, then press Play to start the motor, turn Stop Time to maximum, wait 5 s, press Play to stop it and wait until it stands still. Then set Stop Time back to where it was. Enter when done. | 0.5 min |

**§6.5 Pitch fader with the motor on:** "full sweep slowly. Does the platter speed change, and does MIDI say so?"

| nn · file | Prompt | Expected |
|---|---|---|
| `29-pitch-d1` | Deck 1: press Play to start the motor at 33, wait 5 s, move the pitch fader slowly to one end, then to the other end, then back to centre (about 20 s in all), wait 5 s, press Play to stop. Note in the README whether you saw the platter speed change. Enter when done. | 0.6 min |
| `30-pitch-d2` | Deck 2: the same. | 0.6 min |

**§6.6:** "**Shift+Slip** (motor toggle) and anything else in the manual that touches the motor."

| nn · file | Prompt | Expected |
|---|---|---|
| `31-motor-toggle` | Deck 1: press Shift+Slip, wait 5 s, Shift+Slip again, wait 5 s. Deck 2: the same. Then, with a motor running, flip the rear torque switch to the other position and back. Note anything the platter did. Enter when done. | 1.0 min |

**§6.7:** "**Strip search / needle-drop** if present: touch at several positions, release."

| nn · file | Prompt | Expected |
|---|---|---|
| `32-strip` | If the One has a strip search / needle drop (press s to skip if not): on each deck touch it at the left end, the middle and the right end, 1 s each, then slide along it once. Enter when done. | 0.75 min |

Deck 2's recordings use deck 1's prompt with "Deck 2" in place of "Deck 1" and the same expected time:
`12-hand-d2-slow` 0.5 · `13-hand-d2-fast` 0.25 · `14-hand-d2-ten` 0.75 · `15-hand-d2-touch` 0.25 ·
`16-hand-d2-alt` 0.5 (2.25 min), and `23-motor-d2-33` 1.25 · `24-motor-d2-45` 1.4 · `25-motor-d2-hold` 0.3 ·
`26-motor-d2-backspin` 0.3 · `27-motor-d2-stop-min` 0.35 · `28-motor-d2-stop-max` 0.5 (4.1 min).

**Totals:** §6.1 1.0 · §6.2 11.5 · §6.3 4.5 · §6.4 8.2 · §6.5 1.2 · §6.6 1.0 · §6.7 0.75 = **28.15 min** of
steps, plus about 5 min of setup that is not a step. That is **over** the 25 min of M2-06 step 2 and M2-07 step 1.
The census times are honest estimates: pads ≈ 8 modes × 8 pads, with and without Shift, at ≈ 1 s a press; each
deck's ≈ 20 buttons × 2 at ≈ 1.7 s for press, hold 1 s and release, plus knob sweeps. Squeezing them to fit would
mislead Michael at the controller. **D15 *default*:** keep §6 whole, time it at ≈ 28 min, and let `--list` print
the honest total. The question to Michael is whether to raise the cap to 30 min or cut something (proposed cut if
he wants 25: pads with Shift in one mode only, −2 min; the 45 step to 30 s, −1 min). `--list` prints the 7 groups
with these per-group times and the total, then the 32 files.

Tests (`tests/capture-session.test.mjs`, M2-06) run with scripted stdin and `--capture-cmd <stub>`, where the stub
writes one fixed JSONL line and records its arguments, or with `--device <fifo>`. They check one file per step,
that `r` overwrites, that `s` writes `skipped`, the README lines, that an existing directory is refused without
`--resume`, the `--list` total, and the power-off/Enter/power-on wording and the align/ten-turns wording.

**As built (M2-06):**
- **Numbering and extras (D17 *default*):** the main session is `01-power-on` … `26-strip`, 24.75 min in the 7
  groups. The order is §6.1 `01`, §6.2 `02`–`06`, §6.3 deck 1 `07`–`11` (slow, fast, ten, touch, alt) and deck 2
  `12`–`14` (slow, ten, touch), §6.4 deck 1 `15`–`20` and deck 2 `21`–`22` (33, 45), §6.5 `23`–`24`, §6.6 `25` and
  §6.7 `26`. Optional extras come after it, each skippable with `s`, 4.40 min in all: `27`/`28-census-d<n>-pads-shift`
  (Shift pads in every mode but the first), `29-hand-d2-fast`, `30-hand-d2-alt`, `31-motor-d2-hold`,
  `32-motor-d2-backspin`, `33-motor-d2-stop-min` and `34-motor-d2-stop-max`. The main pad steps keep each mode
  unshifted plus Shift in the first mode (1.4 min each). The 45 step rings its bell at 5 s and 65 s. The hold step
  starts the motor itself if it isn't running. `23-pitch-d1` says to stop deck 2's motor first.
- **Input:** each answer is a line (Enter, `s`, `r` or `k`). A line typed while a recording runs stops it, timed
  steps included. At a terminal, keys pressed before a question is shown are dropped, so an extra Enter can't
  answer "keep" unseen. Piped input is a script, so the tests' lines all count. A take with 0 messages needs `k`
  to be kept. A stop waits until the capture has created its output file (or 2 s have passed). tools/capture
  installs its SIGINT handler before it creates the file, so an early stop can't kill it before the take exists.
  End of input exits 1, telling you to resume with `--resume`.
- **Takes:** each attempt records to `<nn>-<step>.jsonl.part`, which `*.jsonl` globs (census) don't pick up. It is
  renamed to `.jsonl` only when kept, and tools/capture is never given `--force`. A take interrupted by Ctrl-C
  stays as `.part`; `--resume` shows its message count and offers it for review (Enter keeps it, `r`
  re-records). SIGTERM and SIGHUP stop the session's capture the same way (exit 143/129). Takes are read with
  `readJsonl`; one that isn't valid M2 JSONL is renamed to `.jsonl.part.damaged` and the step starts over
  (M2-08 review #2, #3). A capture that fails after recording something (exit 1, "device gone") offers `k` to keep the
  partial take, marked `partial: capture exit 1` in README.
- **Power-on:** the port must leave `amidi -l` within 30 s of Enter. If it doesn't (a standby that keeps USB
  alive), the tool asks Michael to leave the One off and unplug its USB cable, then waits 30 s more. Only once
  the port is gone does it record with `--wait 60 --seconds 10`, saying "don't press Enter: it cancels". If the
  port never goes away, the attempt fails and is offered again; it is never recorded with the port still there.
- **Resume after midnight:** with `--resume` and no session for today, the newest `<date>-<label>` is resumed.
- **README:** the header holds the date, `git rev-parse --short HEAD`, `Port: <name> = hw:…` (or "not listed by
  amidi -l at the start", or `Device: <path>`) and the setup note. After it comes `## Steps`, with lines in session
  order (lines for files not in the step list, from an older numbering, are kept after them). The message count
  comes from the take's file. The seconds come from capture's summary line (wall time if
  there is none), plus `dropped <n>` when the parser dropped bytes. On `--resume` the header is kept as it is.
- **Options for tests:** `--capture-cmd <cmd>` (a stub given capture's arguments) and `--captures-dir <dir>`.
  `--device <path>` skips the power-on port watch: there is no name to watch.
- `amidi -l` parsing moved to `tools/lib/amidi.mjs`, which tools/capture now uses too.

**Live use is Michael's, staged** (so `HARDWARE-TESTS.md` copies it):
1. Dry run with no hardware involved: `tools/capture-session --list` shows the 7 groups, 24.75 min, and the
   extras, 4.40 min (D17).
2. A 5 s check with the One on and Mixxx closed: `tools/capture --port 'Rane ONE MIDI 1' --seconds 5 --out
   /tmp/check.jsonl`, wiggling one knob. The file should have `cc` lines. Exit 5 means another program holds the
   port: close it.
3. The full session: `tools/capture-session --label census`. If a step goes wrong, press `r`. If the tool breaks
   mid-session, `tools/capture-session --label census --resume` continues where it stopped.
Undo: delete `captures/<date>-census/` before committing. Nothing else changes.

## HARDWARE-TESTS outline

M2-07 writes `HARDWARE-TESTS.md` at the repo root. Its sections and what each holds:

- **Before you start:** a tape mark on each platter edge and one on the chassis next to it. The known positions
  from the session's opening prompt (faders, knobs, pitch centre, 33). Motor off, both platters still. Source
  selectors on USB. Mixxx, Serato and anything else using the One closed. The checkout on the branch to commit to.
  About 5 minutes.
- **Run:** the staged commands above: `--list`, the 5 s `tools/capture` check, then `tools/capture-session --label
  census`, with what `r`, `s` and Enter do. The fallback for when `tools/capture` itself fails: `arecordmidi -p
  'Rane ONE' -b 60 -t 1000 captures/<session>/<nn>-<step>.mid`, Ctrl-C, then `tools/capture-convert` on the file.
- **Time needed:** per group as `--list` prints it: 24.75 min of steps in the 7 groups, then 4.40 min of
  optional extras (D17 *default*), plus about 5 min of setup that is not a step.
- **Commit:** `git add captures/<date>-census && git commit -m "captures: <date>-census (capture session, <n>
  steps, <skipped> skipped)"`, then push. About 100 MB of JSONL, ≈ 12 MB once git packs it. Every file stays far
  under GitHub's limits.
- **Report back:** in `.harness/runs/rane-one-mixxx-2026-10-19/INBOX.md` (on the run branch) under `## Answers`, the session directory, which steps were redone or skipped
  and why, and the answers only eyes can give: did the platter speed follow the pitch fader (§6.5), what did
  Shift+Slip and the torque switch do (§6.6), is there a strip search (§6.7), and did ten turns end on the mark
  (§6.3).
- Every command in the file is run with `--help` or `--list` when it is written (M2-07 step 2). The file says
  nothing is sent to the controller during the session and that `~/.rane-armed` is not needed (step 3).

## Evidence

Read-only, 2026-10-20, Michael's desktop. Nothing was sent to any MIDI port.

- `amidi -l` → `IO  hw:2,0,0  Rane ONE MIDI 1`. `aconnect -l` → `client 24: 'Rane ONE' [type=kernel,card=2]`
  with no subscribers, plus `14: 'Midi Through'`, `144: 'PipeWire-System'` and `145: 'PipeWire-RT-Event'`
  (PipeWire is not subscribed to the One). `/dev/snd/midiC2D0` is `crw-rw----+ root audio`.
  `/proc/asound/card2/midi0` shows Input 0 `Rx bytes: 177279`. No Mixxx was running.
- **Rawmidi open** (scratch `probe.mjs`: `fs.openSync('/dev/snd/midiC2D0', 'r')`, then a worker in `readSync`):
  1. With the port free, the open returned in 42.6 µs (36.1 µs on the third run). No bytes came in 1.5 s
     (no dump on this open; the One had been on since 2026-10-19). `process.exit(0)` then **hung** with the worker
     blocked in `read()` until my `kill` (SIGTERM), `real 2m25s`, rc 143.
  2. With `aseqdump -p 'Rane ONE'` subscribed first, the open **blocked** (no "open ok" in > 5 s) until killed.
  3. With the probe holding the device first, `aseqdump -p 'Rane ONE'` → `Cannot connect from port 24:0 - Resource
     temporarily unavailable`, rc 1.
  All probe processes were mine and were stopped. `ps` showed none left.
- **Child-reader prototype** (scratch `esm/cap`, extensionless, `package.json` `"type": "module"`, Node v24.21.0)
  on a FIFO: the child opened with `fs.openSync(f, 'r')` and wrote framed chunks `b006`, `5cf07e`, `01f7` at
  +259.1, +363.2 and +467.5 ms (the writer's 100 ms gaps). The parent's SIGTERM at 1 s ended the child (`child
  exit null SIGTERM`). With no writer, the child blocked in `open()`, and the same SIGTERM ended it (`real 1.10
  s`).
- **`platter.mid` header:** `4d54 6864 0000 0006 0000 0001 03e8` (format 0, 1 track, division 1000), then `00 ff 51
  03 0f42 40` (tempo 1000000), `00 ff 58 04 04 02 18 08`, then `94 5b b0 06 5c 00 e0 15 3d 16 b0 06 5d` (delta 2651:
  CC 6 = 92; delta 0: pitch bend 15 3d; delta 22: CC 6 = 93), which is where the example lines come from.
- **Message rate** (scratch walk of `platter.mid`): 58,650 channel events, first at tick 2651, last at tick 48,390,
  peak 1998 per second. Seconds 20–36 hold 1996–1998 each: CC 6 and pitch bend alternate at ≈ 1 kHz while the motor
  runs. A scratch JSONL of the file came to 4,797,836 bytes, and gzip took it to 603,876. The window 19 000 ≤ tick < 21 000
  holds 3396 events, 1697 of them CC 6, and the first note-on is at tick 19,236 (scratch `rate2.mjs`; the Opus
  reviewer's own walk gave the same numbers).
- Review: an Opus subagent reviewed the plan diff and returned 15 findings (8 Important, 7 Minor). All were applied:
  replay window counts, both 33/45 switches and the Stop Time turns inside a recording, honest census times (D15),
  the output open moved into `jsonl.mjs`, EOF and fd-1 writes in the child, channel-only replay, the transitive
  route check, SIGTERM/SIGINT stops, the split-message stamp, the capture-convert parser call, the pair columns,
  the power-on flow and the INBOX path.
- MK2 CSV: `channel` values 0..15, `msgType` 1 (525 rows), 3 (64) and 0 (6). `Shift,,15,50,1`;
  `Mixer,mixer.crossfade,15,8,3`.
- **M2-03 live check** (2026-10-20, read-only, nothing sent): with no Mixxx and no subscriber, `tools/capture
  --port 'Rane ONE MIDI 1' --out <scratch> --seconds 2` printed `'Rane ONE MIDI 1' is hw:2,0,0, /dev/snd/midiC2D0`,
  then `stopped: 0 messages (none), dropped 0, 2.0 s`, exit 0, in 2.09 s (nobody touched the One). With my own
  `aseqdump -p 'Rane ONE'` subscribed, the same command printed the busy message and exited 5 in 2.14 s, leaving
  no output file. aseqdump was killed by its pid; `ps` showed no reader or aseqdump left.
- **M2-04 live step** (2026-10-20 09:13, dev Mixxx only, `WAYLAND_DISPLAY=wayland-1`): `tools/null-sink up`
  (module 536870916, default sink still the Rane ONE), `tools/install-mapping`, `tools/mixxx-dev start` →
  `running: 2070766842`. `aconnect -l`: Midi Through 14:0 `Connecting To: 128:1`, `Connected From: 128:0`
  (Mixxx's `Client-128`); nothing connected to the Rane ONE (24). Dry run: `3396 events, 1.999 s`, and with
  `--to-port` the walk passed (`would run: tools/midi-send play 14:0`). Sent: `tools/replay --to-port 'Midi Through'
  --from 19 --to 21 captures/2026-10-19-quick/platter.jsonl` → `running tools/midi-send play 14:0
  /tmp/replay-tka3Fk/replay.mid`, exit 0, 4.4 s wall. The new `mixxx.log` lines: 3396, all `incoming` from
  `Midi Through Port-0`. Of these, **1697** were `status 0xB0 (ch 1, opcode 0xB), ctrl 0x06`, 1697 were pitch bend,
  and the note-on/off pair at t:14143/14238 ms. 0 `Warning`/`Critical`/`Fatal` on `[Controller]`, 0 "Mapping
  Error". The incoming lines span 09:13:36.793 to 09:13:38.553 (1.76 s, where the SMF has 1.763 s from the first event
  to the last). Then `tools/mixxx-dev stop` → `stopped 2070766842` and `tools/null-sink down`. `flatpak ps`
  showed no Mixxx, the default sink was unchanged, and `/tmp/replay-tka3Fk` was gone.
- **M2-04 review:** an Opus reviewer found 0 Critical, 1 Important and 7 Minor issues. The Important one was
  `--dry-run --out` overwriting any file, the input capture included; it was fixed test-first (refused unless
  `--force`). Also fixed: signal handlers before any work, exit 128+n, midi-send's non-refusal codes mapped to 1,
  and `readlink -f`/`CDPATH` in midi-send's `here`. New tests cover awk failing, a two-hop kernel route, SIGTERM
  during and before play, a gate copy without its awk (exit 3) and a symlinked gate. Not changed: port 0 only
  (documented in `--help`), and the one-time route check (documented, as in midi-send).
- **M2-04 live re-run after the review fixes** (Mixxx 1362686723): the same replay (`/tmp/replay-h1YK8v/replay.mid`)
  → exit 0. The log gained 3396 lines, **1697 CC 6**, 0 `[Controller]` warnings and 0 "Mapping Error". Then stop and
  `null-sink down`; the default sink was unchanged and the temp directory was gone.
