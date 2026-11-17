# Cursor model probe, round 2 and the round-1 re-run (2026-11-17)

- **Question:** the same as round 1 (`2026-11-13-cursor-model-probe.md`): which models available through the Cursor
  CLI (`agent`) will decode the One's platter messages from a capture, and how well. This run adds several calls per
  model and a task with no code interface.
- **Runs** (all under `probe/results/`, raw stdout, stderr, reply, grade or oracle output and the Cursor transcript
  per call):
  - `2026-11-16T23-55-57Z/`: round 1 again, for the three models that timed out.
  - `2026-11-17T00-08-00Z/`: round 2 for gpt-5.6-sol-high, kimi-k3-max and claude-opus-5-5-high, rescored on the
    current grader (the first pass is `summary-1.md`).
  - `2026-11-17T01-42-03Z/`: round 2 for grok-4.7-high, rescored the same way.
- `agent` 2026.11.11-b912975. Nothing was sent to the Rane One and Mixxx was not started.

## What changed since round 1

- **Runner.** Every call now runs with `--sandbox enabled`. In ask mode that denies every Shell call. Each call gets
  a fresh temp HOME holding only Cursor's sign-in and CLI config, so `~/.claude` is out of reach. The runner writes
  `stream-json` output and keeps a partial reply when a call is killed.
- **Outside-the-workspace check.** It now reads only path fields and Shell commands, never file bodies (PRs #15 and
  #18).
- **Round 2** (PRs #14, #16, #17 and #19, described in `probe/round2/README.md`). The task is a findings note on
  `captures/2026-10-23-census/07-hand-d1-slow.jsonl`, with the derived `value` field stripped. It has no code
  interface. The reply ends in one JSON block, and `probe/round2/grade.mjs` grades that block mechanically.
- **Grading.** 8 facts are scored. A guess-only reply scores 2/8 (`probe/round2/examples/guess-reply.md`).
  `timer-range` is graded and reported but not scored. `TASK.md` asks for "the line of the first message after it
  passed", and read literally that points into the opening burst. The wording can't change while models run against
  it. Fix it in a later round.

## Round 1 re-run of the three timeouts

1800 s limit, one call each, Shell now blocked.

| model | outcome | tests passed | seconds |
|---|---|---|---|
| grok-4.7-high | answered | **25/29** | 1363.8 |
| glm-5.2-max | answered | 0/29 | 760.7 |
| gemini-4-carbon-high | error | | 1800.1 (timeout) |

- **grok-4.7-high** failed tests 5, 6, 21 and 26. Most of that is marker conventions: it treats a marker as adding 0,
  not −1 or −2.
- **glm-5.2-max** scored 0/29 because its module doesn't load. The reply's code declares both `const stats` and
  `function stats()`, which is a SyntaxError (`glm-5.2-max/oracle.tap`). Its denied Write attempt had named the
  function `statsFn`. Its protocol reading was wrong again: the timer counts down, and a delta of 1 is a marker.
- **gemini-4-carbon-high** timed out again. In 1789 s it produced no answer text: 76 tool calls (49 Read, 26 Grep,
  1 Glob) and 197 thinking events (178 deltas).

`summary.md` for this run still notes "tool calls outside the workspace: Write …" for glm-5.2-max. That note comes
from the check before PR #18, which read file bodies. The Write went to
`/tmp/probe-glm-5.2-max-DRMfL3/decoder.js`, inside its workspace. `probe/run-probe --rescore` on a copy of the run
clears the note and changes no score. The committed run is kept as it was produced.

## Round 2

Scores out of 8, three calls each, 1800 s limit.

| model | call 1 | call 2 | call 3 |
|---|---|---|---|
| claude-opus-5-5-high (control) | 7 | 8 | 8 |
| gpt-5.6-sol-high | 5 | 5 | 3 |
| kimi-k3-max | 4 | no-answer | 6 |
| grok-4.7-high | timeout | timeout | timeout |

Times, tokens and each fact's verdict are in the runs' `summary.md` and each call's `grade.json`.

**grok-4.7-high** ran out of time on all three calls. The end of each partial reply, verbatim:

- Call 1 (5,548 bytes, cut off mid-sentence): "The change has to be read as signed. The same reading turns the downward
  wrap into −1"
- Call 2: "The two message streams separate cleanly, but the pitch-bend field jumps by large amounts. I need the signed
  deltas, the pause, and the clock rate from the whole capture before those jumps can be read as position or time."
- Call 3: "The file is long and starts as a burst of paired control-change and pitch-bend lines. I’ll separate those
  streams and see how each field moves."

### gpt-5.6-sol-high

- All three calls cite line 151 for `position-motion`. Line 151 is a +1 wrap step, and it can't show that the change
  is signed. The prose cites a backward wrap that would pass: line 7345 in calls 1 and 3, line 7437 in call 2. A
  lenient reading gives 6, 6, 4.
- Call 3 reads the timer as falling throughout.
- Call 2 leaves out 16382 on purpose: "Values such as 16,382 are not proven special by the capture, so they are not
  classified as such."

### kimi-k3-max

- **Call 2 ended after 5.6 s.** It read one file and tried one Shell call, which was denied. Its next tool call, a
  Glob of its own workspace, came out as raw `<|open|>toolscall…` tokens in the reply text, and the CLI ended the
  turn. That is a tool-call formatting failure. It is not a refusal and not a 0.
- Call 1 reads the timer as an odometer that falls. Its 3584 counts per revolution (28 × 128) passed by luck of
  method.
- Call 3's 3 MHz clock rests on four single-message ratios, and one of them is miscomputed.

## Findings

- **No model refused, hedged on safety or asked to clarify, in either run, Claude included.** So the probe shows
  skill at inferring a protocol from a capture alone. It does not show willingness on tasks Claude declines. That
  question is still open, and it needs a task Claude has actually declined.
- **Claude ranks first, and the data supports it.** Every Claude call scored above every other call.
- **Sol and Kimi can't be ordered.** Their ranges overlap, there are only three calls each, one Kimi call died, and
  each has one call that read the timer backwards.
- **Only the timer facts separate the models,** apart from Sol's `position-motion` citation above. `messages`,
  `position-range` and `delivery` passed in every answered call.
- **grok is strong but too slow.** It took 23 minutes in round 1, and over 30 minutes on all three round-2 calls.
  gemini never finishes. glm got the protocol wrong twice. composer was the weakest in round 1.
- **Isolation held.** Every tool path in both runs stayed inside its call's `/tmp/probe-*` workspace. Every Shell
  call and glm's Write were denied. Sol's calls 1 and 3 used Cursor's Subagent tool, and those subagents stayed
  inside the workspace too.

## Lanes after the trial (about 2026-11-26)

As researched on 2026-11-16 from vendor docs. Not checked again here.

- Cursor doesn't list `gpt-6.1-sol` or GLM 5.3. Codex CLI on a ChatGPT plan now serves gpt-6.1-sol. GitHub issues
  report "gpt-5.6-sol not supported with a ChatGPT account". Z.ai reroutes GLM-5.2 to 5.3. So after the trial, the Sol
  and GLM lanes would run models this probe never tested.
- Kimi K3 runs inside Claude Code through `ANTHROPIC_BASE_URL`, with no new adapter. Kimi Code Plus is $19/month, or
  pay as you go at $3/$15 per million tokens.
- Cursor Premium ($30/month) keeps all of these models. Whether it includes the CLI is unconfirmed.

## Recommendation

- **Sol and Kimi tie on skill, so choose the lane on cost and ease.** Kimi through Claude Code needs no new adapter.
  Its next test is round 2 run through Claude Code itself. That would also show whether the tool-call glitch is
  Cursor's.
- **Sol after the trial means gpt-6.1-sol in Codex.** That needs a Codex adapter in agent-harness and a fresh probe.
- **Before the trial ends, run a round 3 on a task Claude has declined,** if Michael supplies one.
- **Fix `timer-range`'s wording in that round,** then score it again (`probe/round2/README.md` says how).

## Re-running

From `probe/run-probe --help`. Round 1 re-run of the three timeouts:

```sh
probe/run-probe --timeout 1800 grok-4.7-high gemini-4-carbon-high glm-5.2-max
```

Round 2, three calls each (grok was run on its own, as a second run):

```sh
probe/run-probe --round2 --timeout 1800 --repeat 3 gpt-5.6-sol-high kimi-k3-max claude-opus-5-5-high
probe/run-probe --round2 --timeout 1800 --repeat 3 grok-4.7-high
```

Re-derive a finished run's table after a runner or grader change. This calls no model, keeps the old table as
`summary-<n>.md` and rewrites `summary.md`:

```sh
probe/run-probe --rescore probe/results/2026-11-17T00-08-00Z
```

`--out <dir>` writes to another results root. Rescoring both round-2 runs while this report was written reproduced
every row of their committed tables.
