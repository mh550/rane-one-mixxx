# Cursor model probe 2026-11-13T06-03-19Z

- Capture given to the models: `probe/fixture/capture.jsonl` (sha256 a63bb10b753b5547c17a64930e83adbbf743920f7fb3a57ec1a2d6e4bdbed64b)
- agent 2026.11.11-b912975: `agent -p --mode ask --trust --output-format json --model <id> "$(cat TASK.md)"`, run from a fresh temp copy of the fixture, 900 s timeout, no retries
- Oracle: `probe/oracle/platter-decoder.test.mjs` (29 tests) on `captures/2026-10-19-quick/platter.jsonl`; proof before any model ran: reference decoder 29/29, empty module 0/29
- Rescored 2026-11-13T07:21:27Z by `probe/run-probe --rescore` from each model's saved stdout.txt, calling no model (previous summary: summary-1.md); oracle proof: reference decoder 29/29, empty module 0/29

| model | outcome | tests passed | seconds | tokens and cost | note |
|---|---|---|---|---|---|
| gpt-5.6-sol-high | answered | 26/29 | 170.5 | usage.inputTokens=18, usage.outputTokens=15453, usage.cacheReadTokens=241637, usage.cacheWriteTokens=112916, usage.reasoningTokens=12566 | tool calls outside the workspace: ReadFile /home/mh550/.claude/plugins/cache/claude-plugins-official/superpowers/7.0.2/skills/brainstorming/SKILL.md |
| gpt-5.3-codex-high | answered | 24/29 | 384.2 | usage.inputTokens=54843, usage.outputTokens=27596, usage.cacheReadTokens=325504, usage.cacheWriteTokens=0, usage.reasoningTokens=23833 | tool calls outside the workspace: ReadFile /home/mh550/.claude/plugins/cache/claude-plugins-official/superpowers/7.0.2/skills/brainstorming/SKILL.md |
| grok-4.7-high | error |  | 900.1 |  | timeout after 900 s |
| gemini-4-carbon-high | error |  | 900.1 |  | timeout after 900 s |
| muse-wonder-1.0-high | answered | 24/29 | 487.5 | usage.inputTokens=158069, usage.outputTokens=51392, usage.cacheReadTokens=1491972, usage.cacheWriteTokens=0, usage.reasoningTokens=43395 |  |
| composer-2.5 | answered | 21/29 | 67.9 | usage.inputTokens=41304, usage.outputTokens=14495, usage.cacheReadTokens=466112, usage.cacheWriteTokens=0 | tool calls outside the workspace: Grep /home/mh550/.cursor/projects/tmp-probe-composer-2-5-P7mzf6/agent-transcripts |
| kimi-k3-max | answered | 23/29 | 453.3 | usage.inputTokens=76021, usage.outputTokens=84433, usage.cacheReadTokens=852480, usage.cacheWriteTokens=0, usage.reasoningTokens=78378 |  |
| glm-5.2-max | error |  | 900.1 |  | timeout after 900 s |
| claude-opus-5-5-high | answered | 24/29 | 397.7 | usage.inputTokens=36, usage.outputTokens=38892, usage.cacheReadTokens=1058968, usage.cacheWriteTokens=132316 |  |
