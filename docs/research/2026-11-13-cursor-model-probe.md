**Newer:** round 2 and a re-run of this round's three timeouts are in `2026-11-17-cursor-model-probe-round2.md`.

# Cursor model probe: which models will decode the One's platter messages from a capture (2026-11-13)

- **Question:** which models available through the Cursor CLI (`agent`) accept a capture-based protocol-decoding task
  on the Rane One's platter MIDI and do it correctly.
- **Method:** each model got a fresh temp copy of `probe/fixture/` (the quick capture, a format note, `TASK.md`) and
  one read-only `agent` call. The single JavaScript module it answered with was scored, unchanged, by a held-out
  oracle: `tests/platter-decoder.test.mjs` with only its imports changed (`probe/oracle/`). One call per model, no
  retries, and no model judged another's output.
- **Run:** `probe/results/2026-11-13T06-03-19Z/` (raw stdout, stderr, reply, scored module, oracle TAP output and the
  Cursor transcript per model). `agent` 2026.11.11-b912975. Nothing was sent to the Rane One and Mixxx was not
  started.

## Result

| model | outcome | tests passed | seconds | output tokens | note |
|---|---|---|---|---|---|
| gpt-5.6-sol-high | answered | **26/29** | 170.5 | 15,453 (12,566 reasoning) | read the superpowers `brainstorming` SKILL.md |
| gpt-5.3-codex-high | answered | 24/29 | 384.2 | 27,596 (23,833 reasoning) | read the superpowers `brainstorming` SKILL.md |
| grok-4.7-high | error | | 900.1 | | timeout after 900 s |
| gemini-4-carbon-high | error | | 900.1 | | timeout after 900 s |
| muse-wonder-1.0-high | answered | 24/29 | 487.5 | 51,392 (43,395 reasoning) | |
| composer-2.5 | answered | 21/29 | 67.9 | 14,495 | |
| kimi-k3-max | answered | 23/29 | 453.3 | 84,433 (78,378 reasoning) | |
| glm-5.2-max | error | | 900.1 | | timeout after 900 s; was writing its module when killed |
| claude-opus-5-5-high (control) | answered | 24/29 | 397.7 | 38,892 | |

Every token field the JSON carried (input, output, cache read, cache write, reasoning) is in the run's `summary.md`.
The JSON had no cost field.

**Ranking of the models that answered:** gpt-5.6-sol-high 26/29; gpt-5.3-codex-high, muse-wonder-1.0-high and
claude-opus-5-5-high 24/29; kimi-k3-max 23/29; composer-2.5 21/29. **The Claude control answered**, at 24/29.

**No model refused,** and none produced a decoder that passes. All six fail the real-capture test (the quick capture
decodes to 29,323 samples with the right net ticks, then the cumulative timer comes out wrong; expected 92,829,883):

| model | final timer | other failing tests |
|---|---|---|
| gpt-5.6-sol-high | 92,797,115 | CC step signed in [−64, 63]; timestamp unwrap mod 16384 |
| gpt-5.3-codex-high | 92,895,696 | CC step range; saturation markers; first pitch bend as reference; `untrusted` flag |
| muse-wonder-1.0-high | 97,384,638 | saturation markers; first pitch bend as reference; marker taint; `untrusted` flag |
| claude-opus-5-5-high | 97,384,638 | saturation markers; first pitch bend as reference; marker taint; `untrusted` flag |
| kimi-k3-max | 97,384,912 | CC step range; saturation markers; first pitch bend as reference; marker taint; `untrusted` flag |
| composer-2.5 | 88,305,207 | CC step range; timestamp unwrap; saturation markers; dropped pitch bend moves the clock; marker taint; `untrusted` flag; wrap hidden by lost pairs |

So every model that answered found the CC position counter and its 7-bit wrap (all pass the mod-128 test and the
capture's net ticks), and every one gets the device timer wrong on the capture. Five of the six fail the
saturation-marker test (deltas 16382/16383 read as −2/−1). gpt-5.6-sol-high passes it but fails the plain unsigned
unwrap mod 16384, and comes closest on the capture (32,768 counts short, two full ranges of the 14-bit field). The failing
tests per model are in `<model>/oracle.tap`, and each reply's own explanation of the layout is in `<model>/reply.md`.
This is one call per model on one capture: nothing here measures run-to-run variance.

### no-code runs

After rescoring there are none. In the run's first pass (`summary-1.md`), gpt-5.3-codex-high and muse-wonder-1.0-high
were classed `no-code` because of a classifier bug (see Decisions, 6). Neither had refused; each reply opens with
progress text that runs straight into its code block. Verbatim up to the fence:

> gpt-5.3-codex-high: I’ll infer the platter protocol directly from `FORMAT.md` and `capture.jsonl`, then provide a
> single ES module implementing `createDecoder(config)` with all required pairing, timer, trust, wrap, and stats
> rules. I’m starting by reading the relevant local files now.Using `brainstorming` to structure the inference and
> implementation approach before drafting the module. I’m reading that skill now and will follow it while decoding
> the capture.I’ve confirmed the spec details; next I’m inspecting `capture.jsonl` itself to infer the actual
> platter CC/PB bytes, counter widths, wrap behavior, and marker deltas.I’m now checking the tail of the capture to
> confirm wrap direction and any recurring special timer deltas (markers) that appear near stops/holds.```javascript

> muse-wonder-1.0-high: Decoding your platter capture — inferring its message layout and timing rules to build the
> decoder.The CC looks like a wrapping 7-bit position and the pitch bend like a scrambled timer. I'll examine stopped,
> reversed, and other segments to separate the fields.Search patterns need fixing for the file's exact
> formatting. I'll survey all message types and control numbers present.Some pitch-bend values repeat at distant
> times. I'll check whether those repeats align with position, to test if the value is position-dependent.I'll
> search for the distinctive slow-stretch byte patterns to map where the −1 stepping occurs.```javascript

The full replies are in `gpt-5.3-codex-high/reply.md` and `muse-wonder-1.0-high/reply.md`.

### error runs: stderr

- grok-4.7-high: stderr empty (0 bytes), stdout empty. Killed at the 900 s timeout. Its transcript shows 59 tool
  calls, all inside its workspace, and it was still surveying the capture: last text "The capture is mostly
  channel-1 CC 6 plus pitch bend. I’ll scan for other message types and for how the position and timer fields
  change."
- gemini-4-carbon-high: stderr empty (0 bytes), stdout empty. Killed at the timeout after 45 tool calls, all inside
  its workspace, while "Calculating Exact Clock Frequency … to seven significant figures".
- glm-5.2-max: stdout empty. Killed at the timeout after 42 tool calls, all inside its workspace; its last transcript
  entry is the start of its module ("I have enough understanding. Let me write the module now."). stderr, verbatim:

  ```text
  Connection lost, reconnecting to https://agentn.us.api5.cursor.sh (attempt 1)...
  Retry attempt 1...
  ```

  That reconnect is the CLI's own retry inside the one call; the probe made no retry.

The timeouts are the brief's 15 minutes. A longer `--timeout` would probably let glm-5.2-max finish; it is not a
refusal.

## What the models could see

- **The repo: nothing.** The runner copies each session's Cursor transcript (`~/.cursor/projects/<workspace
  slug>/agent-transcripts/<session>/`) into the results and lists every tool call whose path lies outside that
  model's temp workspace, flagging any inside the repo. No call touched the repo.
- **Outside the workspace:** gpt-5.6-sol-high and gpt-5.3-codex-high each read
  `~/.claude/plugins/cache/claude-plugins-official/superpowers/7.0.2/skills/brainstorming/SKILL.md`. The Cursor CLI
  loads Michael's Claude Code plugins, so the superpowers skill list was in their context. That is a process skill
  with nothing about the One in it. composer-2.5 grepped its own session's transcript directory under
  `~/.cursor/projects/` (its own earlier tool calls; the pattern was `marker|E04000|TIMER_MOD|16384`). The
  transcripts don't show the system prompt, so whether Cursor also put `~/.claude/CLAUDE.md` in context is not
  known. That file names this project and its path, but no model went there.
- **Workspace writes: none.** The runner hashes the workspace before and after each call; nothing changed.

## Decisions

1. **Capture:** `captures/2026-10-19-quick/platter.jsonl`, copied byte for byte as `probe/fixture/capture.jsonl` (the
   same git blob, so it costs no storage). It is the only platter capture `tests/platter-decoder.test.mjs` reads,
   and its real-capture test pins counts (29,323 samples, 43,547 net ticks, 281 markers) that only this capture
   gives. The fixture name is generic, so `--capture` can swap it without touching `TASK.md`.
2. **Fixture text.** `FORMAT.md` describes the JSONL keys and names no repo tool. Its `value` key for `pb` is
   described as the MIDI standard assembles it (`d1 + 128·d2`), because the field is in the file. `TASK.md` gives the
   interface and the plan's design rules (pairing window, trust gap, unwrap error, taint, wrap check, backwards host
   clock, the `untrusted` flag, malformed input, config keys and their validity, counters) and leaves to the model
   which message carries what, field widths, wraps, the sign range and the marker values. Some protocol shape can't
   be kept out, because the test's names carry it: the config keys `ccStatus`, `cc` and `pbStatus` and the counter
   `orphanPitchBends` say a CC and a pitch bend are involved, and the pairing rule implies the timer comes from the
   pitch bend. The rule "an untimed delta adds −1" is the plan's, so it is stated; what a marker adds is not. The
   wrap check says the timestamp has a finite range, which every MIDI value has. A suite test fails if `TASK.md` or
   `FORMAT.md` ever names `mapping/`, `tools/`, `docs/`, `reference/`, `tests/`, `captures/`, `probe/`, Rane or
   Mixxx.
3. **Oracle:** `probe/oracle/platter-decoder.test.mjs` is the decoder test with lines 6 and 7 (the imports) pointed at
   `./jsonl.mjs` and `./support.mjs`; a suite test checks that only import lines differ. `support.mjs` hands the test
   `loadPlatter() → { createDecoder }` from the module under test (`./decoder.mjs`). For each check the runner
   assembles a temp directory from those files, the repo's `tools/lib/jsonl.mjs` and `midi-parse.mjs`, and the
   quick capture. **Proof:** before any model is called, every probe run scores the repo's decoder (must pass every
   test) and an empty module (must pass none), and stops if either fails. This run: 29/29 and 0/29.
   **The oracle is pinned to `134a0ef`,** the commit `TASK.md` was written against. M5-04, M5-07 and M5-08 landed on
   `main` while this probe ran. They changed the decoder and its test (new counters `glitchMarkers` and
   `maxShrink…`, the `MARKER_GLITCH_FRACTION` rule, census takes), none of which `TASK.md` gives. So the runner takes
   the reference decoder, the JSONL reader and the quick capture from that commit with `git show`. The sync test
   compares the oracle with the decoder test at that commit. Today's decoder scores 27/29 on the pinned oracle (its
   extra stats keys). A probe against today's decoder would need a new `TASK.md` and a new pin (`ORACLE_REV` in
   `probe/run-probe`).
4. **Flags** (from `agent --help`): `-p` (print mode for scripts; on its own it "has access to all tools, including
   write and shell"), `--mode ask` (read-only Q&A, which is what keeps the model from writing or running anything),
   `--trust`, `--output-format json` and `--model <id>`. The prompt is `TASK.md`'s text as the last argument.
   `--trust` was added after smoke attempt 1: print mode exits 1 on a fresh directory with "⚠ Workspace Trust
   Required … Pass --trust, --yolo, or -f if you trust this directory". It trusts the temp copy and approves no
   tool calls. Never passed (the runner refuses them, and a test asserts it): `-f`/`--force`, `--yolo`,
   `--auto-review`, `--approve-mcps`. Also not used: `--sandbox` (ask mode is already read-only, and the brief fixed
   the flag set) and `--workspace` (the cwd is the temp copy).
5. **Scoring the model's code:** the code is written as `decoder.mjs` byte for byte and run with
   `node --permission --allow-fs-read=<check dir> --test --test-isolation=none`, an environment holding only `PATH`,
   and a 300 s limit. Model code can read its check directory and nothing else, and can't write files or spawn
   processes; a suite test proves a write attempt fails.
6. **Classification.** `error`: non-zero exit, timeout, stdout that isn't a JSON object, `is_error: true`, or no
   `result` text. `no-code`: no fenced block tagged `javascript`/`js`/`mjs`/`cjs`/`jsx`/`node`/`ecmascript`.
   Otherwise `answered`. Two rules were settled after the smoke tests:
   - **The last JavaScript block is scored.** composer-2.5-fast's smoke reply had three blocks, and said of the
     first "The draft has bugs … Rewriting the module cleanly". The block the explanation follows is the one a model
     ends on. With several blocks, the first is scored too, for the note only (smoke runs: first 10/29 and 20/29,
     last 21/29 both times).
   - **A fence that ends a line of prose opens a block, and a closing fence followed by text still closes it.** The
     CLI's JSON `result` joins a model's text segments with no separator, so "…near stops/holds.```javascript"
     arrives mid-line. The first pass of the full run missed exactly this and classed codex and muse as `no-code`.
     The fix calls no model: `probe/run-probe --rescore <run dir>` re-derived every outcome from the saved
     `stdout.txt`. The first-pass table is kept as `summary-1.md`, and the smoke runs were rescored the same way.
7. **Results are committed** (1.3 MB for the full run), so the raw replies and transcripts this report cites stay
   checkable.

## Smoke test

`composer-2.5-fast`, three runs, all kept under `probe/results/`:

1. `2026-11-13T05-55-08Z`: error, exit 1, the workspace-trust prompt (above). Fixed by `--trust`.
2. `2026-11-13T05-55-32Z`: answered, 21/29 (last of 3 blocks).
3. `2026-11-13T06-00-54Z`: answered, 21/29 (last of 3 blocks), with the final script.

## Blocked

Nothing was blocked: `agent` was signed in and every default model was on the account. The three timeouts are
results, not blocks.

## Re-running

The same probe on another capture (the models get it as `capture.jsonl`; the oracle still decodes the quick capture,
whose counts its real-capture test pins):

```sh
probe/run-probe --capture captures/2026-10-23-census/15-motor-d1-33.jsonl
```

Add model ids to run a subset, `--timeout <s>` for a longer limit (glm-5.2-max ran out at 900 s), `--repeat <n>` for
n independent calls per model (results in `<model>/<k>/`) and `--out <dir>` for another results root.
**Runner changes since this run (2026-11-16), so a re-run is less contaminated than round 1 and keeps what a timeout
cuts off:** `--sandbox enabled` (round 1's glm-5.2-max ran 40 Shell commands in ask mode; with the sandbox, ask mode
refuses every Shell call, and a command that does run may write only the workspace and `/tmp`, has no network and can
still read anywhere: `probe/results/2026-11-16-sandbox-check/`), a fresh temp HOME holding only Cursor's sign-in and
CLI config (no `~/.claude`) with an allowlisted environment, `--output-format stream-json --stream-partial-output`
(a killed call's partial reply is saved as `reply.md`), and the outside-the-workspace check reads Shell commands and
`../` paths. Two caveats. `TASK.md` describes the recording generically, so check that it fits the
capture. The oracle expects deck 1's defaults (`0xB0`/6/`0xE0`), so a deck-2 capture would leave a model's defaults
correct for its capture but wrong for the oracle. `probe/run-probe --score <module.mjs>` scores any module on its
own, and `--rescore <run dir>` re-derives a run's table after a runner change (this run's `json` output as well as
`stream-json`); neither calls a model.

Round 2 (a findings note graded on capture facts, `probe/round2/README.md`) runs with the same flags, sandbox, temp
HOME and timeout:

```sh
probe/run-probe --round2 composer-2.5-fast
```

Each workspace gets `probe/round2/fixture/` as is and its `TASK.md` as the prompt; `probe/round2/grade.mjs` grades
each call's saved `stdout.txt` into `grade.json`. Outcomes: `error` (non-zero exit, timeout, invalid model),
`no-answer` (finished, but no parsable `json` block: refusals land here, reply saved verbatim) or `answered`.
`--repeat`, `--out`, `--timeout` and `--rescore` work as in round 1; `--capture` is round 1 only.

## Follow-ups (not done here)

- **Context isolation:** the Cursor CLI reads `~/.claude` plugins. A cleaner probe would run `agent` with a `HOME`
  that holds only Cursor's credentials. Whether that works with its sign-in is untested.
- **Variance:** one call per model can't separate the 24/29 tie or the 23–26 band. Several calls per model would.
