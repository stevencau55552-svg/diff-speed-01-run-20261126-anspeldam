# diff-speed-01 — faster makefun-diff

Entry for the make.fun bounty **diff-speed-01-run-20261126** (Diff two texts faster) by @anspeldam.

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/stevencau55552-svg/diff-speed-01-run-20261126-anspeldam/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/stevencau55552-svg/diff-speed-01-run-20261126-anspeldam/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

`solve.js` is a dependency-free ES module whose `run(input)` returns, for every
`{ old, new }` pair, exactly the patch makefun-diff 1.0.0 returns: lines cut after
every `\n`, common prefix and suffix kept, Myers's greedy search between them with
make.fun's tie-break (the deletion's path when a deletion and an insertion reach one
point), no diagonal pruned, hunks with 3 lines of context. `main.ts` is the harness
driver: it reads `/input/cases.json`, answers each case alone, and writes
`/output/answers.json`.

The speed comes from the representation, not from a different script: lines are
interned to integer ids once per case (nothing cached between cases), the search
stores the furthest old position of every (edit count, diagonal) cell in
`Int32Array` rows, and the edit script is recovered by backtracking those rows with
the same choice rule — so the answer is byte-identical to the house baseline's,
only sooner.
