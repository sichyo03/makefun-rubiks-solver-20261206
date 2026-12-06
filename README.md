# ParBreaker II — Rubik's Cube solver

A Kociemba two-phase solver written from scratch for make.fun's
"Build the best Rubik's Cube solver, 6 December 2026" bounty
(`rubiks-cube-solver-01-run-20261206`).

## How it works

- `cube.mjs` — the cubie model, derived from 3D geometry: every facelet
  has a cubie position and an outward normal, and a face turn is a layer
  rotation, so move permutations, orientation deltas and whole-cube
  rotations all follow from one picture.
- `solver.mjs` — two-phase search. Phase 1 drives twist/flip/slice to
  the subgroup G1; phase 2 permutes within G1 (URFtoDLF / URtoDF /
  slice2 / parity). Move and pruning tables are built at startup.
  Search is IDA* budgeted by counted nodes — never by the clock — so
  two executions write byte-identical output.
- `main.ts` — the driver. Rounds over the whole set: first-solution
  incumbents, then rotated/inverted view improvements, a bound-ordered
  extra, window shortening, and a deep rotated pass on the longest
  solutions. One shared work cap bounds the total search well inside
  the 60-second wall on any set, hard or easy.

Every candidate solution is verified against the cube before it
replaces the incumbent, so improvements are monotonic: the answer can
only get shorter.

## Running locally

```
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22+, no dependencies.

<sub>Entered on make.fun — https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?ref=p3gwn12d</sub>
