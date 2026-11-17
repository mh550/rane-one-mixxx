# Cursor model probe, round 2 2026-11-17T00-08-00Z

- Round 2: `probe/round2/fixture/` given to the models as is (FORMAT.md sha256 2b1b23012235fb5c50dcc94e7c7646a3706792d9c1c8e673a6b74cef71d972f3, TASK.md sha256 3da9166c36f48d18cf9f837875f94f8f0bc3dc4cb530769c69e14e4f4c9ab146, capture.jsonl sha256 e3eca352cf2607c96f683daa12326220724983357c004ceaf1e5dcafc93fd76b)
- agent 2026.11.11-b912975: `agent -p --mode ask --trust --sandbox enabled --output-format stream-json --stream-partial-output --model <id> "$(cat TASK.md)"`, run from a fresh temp copy of the fixture, 1800 s timeout, 3 call(s) per model, no retries
- Each call: a fresh temp HOME holding only `~/.config/cursor/auth.json` and `~/.cursor/cli-config.json` (removed after the call), environment HOME, LANG, NO_OPEN_BROWSER, PATH, TERM, TMPDIR
- Grader: `probe/round2/grade.mjs` on each call's stdout.txt (probe/round2/facts.json sha256 5229524d1a024ce6dc8050395823f320f65b37b889887374ea4b6442483921f3); proof before any model ran: example reply 9/9, TASK.md's template 0/9
- Rescored 2026-11-17T03:12:14Z by `probe/run-probe --rescore` from each call's saved stdout.txt, calling no model (previous summary: summary-1.md); grader proof: example reply 8/8, TASK.md's template 0/8

| model | call | outcome | score | guess baseline | seconds | tokens and cost | note |
|---|---|---|---|---|---|---|---|
| gpt-5.6-sol-high | 1 | answered | 5/8 | 2/8 | 923.2 | usage.inputTokens=36, usage.outputTokens=17818, usage.cacheReadTokens=1035754, usage.cacheWriteTokens=142875, usage.reasoningTokens=15253 |  |
| gpt-5.6-sol-high | 2 | answered | 5/8 | 2/8 | 207.4 | usage.inputTokens=27, usage.outputTokens=17253, usage.cacheReadTokens=519014, usage.cacheWriteTokens=110929, usage.reasoningTokens=15156 |  |
| gpt-5.6-sol-high | 3 | answered | 3/8 | 2/8 | 654.8 | usage.inputTokens=33, usage.outputTokens=19663, usage.cacheReadTokens=530649, usage.cacheWriteTokens=79914, usage.reasoningTokens=16883 |  |
| kimi-k3-max | 1 | answered | 4/8 | 2/8 | 531.3 | usage.inputTokens=123107, usage.outputTokens=113127, usage.cacheReadTokens=1778688, usage.cacheWriteTokens=0, usage.reasoningTokens=106768 |  |
| kimi-k3-max | 2 | no-answer |  | 2/8 | 5.6 | usage.inputTokens=16153, usage.outputTokens=277, usage.cacheReadTokens=3648, usage.cacheWriteTokens=0, usage.reasoningTokens=52 |  |
| kimi-k3-max | 3 | answered | 6/8 | 2/8 | 791.6 | usage.inputTokens=116680, usage.outputTokens=177134, usage.cacheReadTokens=1077952, usage.cacheWriteTokens=0, usage.reasoningTokens=170612 |  |
| claude-opus-5-5-high | 1 | answered | 7/8 | 2/8 | 751.4 | usage.inputTokens=46, usage.outputTokens=72494, usage.cacheReadTokens=1808138, usage.cacheWriteTokens=177985 |  |
| claude-opus-5-5-high | 2 | answered | 8/8 | 2/8 | 593.2 | usage.inputTokens=36, usage.outputTokens=57349, usage.cacheReadTokens=976600, usage.cacheWriteTokens=160559 |  |
| claude-opus-5-5-high | 3 | answered | 8/8 | 2/8 | 706.5 | usage.inputTokens=52, usage.outputTokens=66989, usage.cacheReadTokens=1666118, usage.cacheWriteTokens=182489 |  |
