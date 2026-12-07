# Rubik's Cube Solver — make.fun bounty

[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/2ez4riz/rubiks-solver-makefun/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/2ez4riz/rubiks-solver-makefun/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A zero-dependency two-phase (Kociemba) Rubik's Cube solver in TypeScript,
written from scratch for the make.fun bounty
"Build the best Rubik's Cube solver, 6 December 2026" ($150).

## Run

```sh
node main.ts
```

Environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `MAKEFUN_INPUT_DIR` | `/input` | Directory holding `<id>/cube.txt` per instance |
| `MAKEFUN_OUTPUT_DIR` | `/output` | Directory where `<id>/solution.txt` is written |
| `MAKEFUN_TIMING` | unset | Set to `1` to log per-cube timings to stderr (stdout stays clean) |

Requires Node 22+ (runs on plain `node main.ts` via type stripping; erasable
TypeScript only — no enums, no parameter properties, no namespaces).
No dependencies, no network access.

## Input / output format

- Input: `cube.txt` — a 54-letter facelet string in Kociemba order
  (faces U, R, F, D, L, B, row by row as seen from outside).
  Solved cube: `UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB`.
- Output: `solution.txt` — moves separated by spaces, plus a trailing newline,
  e.g. `U R2 F' D L B2`. Half-turn metric: `U`, `U2`, `U'` each count as one move.
  An already-solved cube yields an empty solution (just `'\n'`).

## Algorithm

The solver is Herbert Kociemba's two-phase algorithm, implemented from scratch
in TypeScript. Phase 1 drives the cube into the subgroup H (all corners and
edges correctly oriented, UD-slice edges in place) using IDA* over three
pruning tables (corner twist, edge flip, UD-slice) built once by BFS from the
solved state; phase 2 finishes the cube inside H with the 10 subgroup moves
(U, D, R2, L2, F2, B2 and their powers) using IDA* over corner/edge
permutation pruning tables. The search keeps the shortest solution found and
stops only when a fixed per-cube node budget is spent, so results are fully
deterministic — two runs write byte-identical outputs. The whole program
(table build + 10 cubes) is designed to finish well inside the 60-second
grading limit.

## Files

- `main.ts` — entrypoint (IO contract only)
- `cube.ts` — cubie model, facelet parsing, move names
- `tables.ts` — move tables + pruning tables (BFS, built once)
- `search.ts` — two-phase IDA* search
- `solve.ts` — `solveCube(facelets, nodeBudget)` facade
- `LICENSE`, `README.md`

`test/` holds the verification harness (practice set, determinism, random
scrambles, edge cases) and is not part of the submitted repo.
