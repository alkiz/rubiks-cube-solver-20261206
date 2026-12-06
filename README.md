# Rubik's Cube Solver — 6 December 2026

[![make.fun competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![entry rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/alkiz/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A two-phase Kociemba solver for the [make.fun Rubik's Cube Solver bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) ($150, 50 places). One program, `main.ts`, answers all 10 scrambled cubes of a set in a single run.

## How it works

- **Phase 1** drives a scrambled cube into the two-phase subgroup (all corners and edges oriented, middle-slice edges in the middle slice) with an IDA* search over the twist (3^7), flip (2^11) and slice (C(12,4)) coordinates.
- **Phase 2** finishes the cube with quarter turns of U/D and half turns of R/L/F/B, searching the corner permutation (8!), U/D edge permutation (8!) and slice edge permutation (4!) coordinates.
- Both phases use pruning tables built at startup by breadth-first search (twist+flip, slice+twist, slice+flip, corner+slice, edge+slice), best-first move ordering, and a canonical order for commuting opposite-face moves.
- After a first solution of at most 22 moves, the solver keeps searching for shorter solutions one move at a time, within fixed node budgets.
- The search is bounded by **node counts, never by the wall clock**, so two runs over the same set write byte-identical outputs.

## Practice set results

| Instance | Par | Solution | Points |
|----------|-----|----------|--------|
| i001 | 16 | 20 moves | 712 |
| i002 | 14 | 20 moves | 592 |
| i003 | 15 | 20 moves | 650 |
| i004 | 14 | 21 moves | 555.556 |
| i005 | 16 | 19 moves | 767.313 |
| i006 | 14 | 20 moves | 592 |
| i007 | 16 | 21 moves | 664.399 |
| i008 | 15 | 18 moves | 755.556 |
| i009 | 15 | 19 moves | 698.615 |
| i010 | 15 | 20 moves | 650 |

**Practice score: 663,744 / 1,000,000** (house baseline two-phase 1.0.0: 585,405), all 10 instances answered, deterministic across runs, ~11 s of the 60 s wall budget.

## Running it

Node 22, no dependencies, no network:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), one space-separated move string per cube in the half-turn metric.

## License

MIT — see [LICENSE](LICENSE).
