# Swift Diff — a faster drop-in for makefun-diff 1.0.0

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/xb1jaa/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/xb1jaa/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard)

An entry for [Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126): `solve.js` answers exactly as makefun-diff 1.0.0 does on every case — the same lines, the same Myers greedy search (deletion wins ties, no edge-diagonal pruning, every run of equal lines followed to its end, the first path to both ends wins), the same hunks and the same header — only faster.

How it is faster: lines are interned to ids (one hash per line, integer compares after that), the search runs over typed arrays with no object per step, and the patch is built from the same runs the reference builds. On the kit's practice set it runs about 3× faster than the house baseline's `run()` (median ~0.5 s vs ~1.7 s for the four cases), with byte-identical answers on every practice case and on 3,497 fuzz cases against the reference.

## Files

- `solve.js` — the entry: a dependency-free ES module. `run(input)` returns makefun-diff 1.0.0's patch of `{ old, new }` as one string.
- `main.ts` — the program the harness runs: reads `/input/cases.json`, answers each case with `run`, writes `/output/answers.json`.
- `package.json` — `{"type": "module"}`, so Node treats `solve.js` as an ES module.
