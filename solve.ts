// Entry point for the solver: validate a facelet string, run the two-phase
// IDA* search with a fixed node budget, return the move numbers.
//
// solveCube(facelets, nodeBudget): number[] — [] only if the input is solved.
// Throws on an invalid facelet string.

import { Cube } from './cube.ts';
import { Solver } from './search.ts';
import type { SolveStats } from './search.ts';
import { getTables } from './tables.ts';

// One solver (and one table set) per process; solve() resets per-cube state.
let solver: Solver | null = null;

function getSolver(): Solver {
  if (solver === null) solver = new Solver(getTables());
  return solver;
}

export function solveCube(facelets: string, nodeBudget: number): number[] {
  return solveCubeStats(facelets, nodeBudget).moves;
}

export function solveCubeStats(facelets: string, nodeBudget: number): SolveStats {
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) throw new Error('invalid cube facelets: ' + facelets);
  const stats = getSolver().solve(cube, nodeBudget);
  // Canonicalize the final move list: merge consecutive moves on the same
  // face (quarter turns mod 4: 0 = drop both, 1/2/3 = power 0/1/2). Phase 2
  // does not know phase 1's last move, so a solution can contain e.g.
  // "R R2" where "R'" is meant. This can only SHORTEN the solution, never
  // lengthen it. A single stack pass suffices: the invariant is that no two
  // adjacent entries share a face, so after popping a merged pair the new
  // neighbour always has a different face.
  stats.moves = canonicalizeMoves(stats.moves);
  return stats;
}

/** Merge consecutive same-face moves; see solveCubeStats. Exported for tests. */
export function canonicalizeMoves(moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const q = (m % 3) + 1; // quarter turns of this move
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === face) {
      const prev = out.pop() as number;
      const sum = (((prev % 3) + 1) + q) % 4;
      if (sum === 0) continue; // the two moves cancel out entirely
      out.push(face * 3 + (sum - 1));
    } else {
      out.push(m);
    }
  }
  return out;
}
