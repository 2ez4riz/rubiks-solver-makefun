// Move tables + pruning tables for the two-phase solver.
//
// All tables are built once at startup from the cubie model (cube.ts), in typed
// arrays, deterministically (no clock, no randomness). Move tables are built by
// applying each move to a representative cube of each coordinate value; pruning
// tables are filled by breadth-first search from the solved state.
//
// Coordinates:
//   Phase 1: twist = corner orientation, 3^7 = 2187 (co[7] is implied);
//            flip  = edge orientation, 2^11 = 2048 (eo[11] is implied);
//            slice = which 4 of the 12 edge slots hold the UD-slice edges
//                    (FR,FL,BL,BR), C(12,4) = 495; index 0 = solved arrangement.
//   Phase 2 (subgroup H, moves U,D,R2,L2,F2,B2): corner permutation 8! = 40320,
//            UD-edge permutation 8! = 40320, middle-edge permutation 4! = 24.
//
// Pruning tables (each entry = minimum moves to solve that coordinate pair):
//   sliceFlip  495 x 2048, sliceTwist 495 x 2187, twistFlip 2187 x 2048
//   p2cp       40320 x 24 (corner perm x middle-edge perm, H moves)
//   p2ep       40320 x 24 (UD-edge perm x middle-edge perm, H moves)

import { BASIC_CO, BASIC_EO, Cube } from './cube.ts';

export const N_TWIST = 2187;
export const N_FLIP = 2048;
export const N_SLICE = 495;
export const N_CP = 40320;
export const N_EP = 40320;
export const N_MEP = 24;

/** The 10 moves of subgroup H: U U2 U' D D2 D' R2 L2 F2 B2. */
export const H_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------------------------------------------------------------------------
// Small combinatorics helpers
// ---------------------------------------------------------------------------

const C: number[][] = [];
for (let n = 0; n <= 12; n++) {
  C.push(new Array(13).fill(0));
  C[n][0] = 1;
  for (let k = 1; k <= n; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
}
function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  return C[n][k];
}

/** Factorial number system: rank of permutation p (array of 0..n-1). */
export function rankPerm(p: number[]): number {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx = idx * (n - i) + smaller;
  }
  return idx;
}

/** Inverse of rankPerm: write the permutation of 0..n-1 with the given rank into out. */
export function unrankPerm(index: number, n: number, out: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  let rest = index;
  for (let i = 0; i < n; i++) {
    const f = factorial(n - 1 - i);
    const q = (rest / f) | 0;
    out[i] = avail[q];
    avail.splice(q, 1);
    rest -= q * f;
  }
}

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function factorial(n: number): number {
  return FACT[n];
}

// ---------------------------------------------------------------------------
// Coordinate extraction (index of a cubie state) and representative cubes
// ---------------------------------------------------------------------------

/** Corner orientation index: sum co[i]*3^i for i=0..6 (co[7] implied). */
export function twistIndex(co: number[]): number {
  let idx = 0;
  for (let i = 6; i >= 0; i--) idx = idx * 3 + co[i];
  return idx;
}

/** Edge orientation index: sum eo[i]*2^i for i=0..10 (eo[11] implied). */
export function flipIndex(eo: number[]): number {
  let idx = 0;
  for (let i = 10; i >= 0; i--) idx = idx * 2 + eo[i];
  return idx;
}

/**
 * UD-slice index: combinadic rank of the 4 slots holding slice edges (ep >= 8),
 * flipped so that the solved arrangement (slots 8,9,10,11) is index 0.
 */
export function sliceIndex(ep: number[]): number {
  const pos: number[] = [];
  for (let slot = 0; slot < 12; slot++) if (ep[slot] >= 8) pos.push(slot);
  const rank =
    binom(pos[3], 4) + binom(pos[2], 3) + binom(pos[1], 2) + binom(pos[0], 1);
  return (N_SLICE - 1) - rank;
}

/** Corner permutation index (Lehmer code over cp[0..7]). */
export function cornerPermIndex(cp: number[]): number {
  return rankPerm(cp);
}

/** UD-edge permutation index (Lehmer code over ep[0..7]). */
export function udEdgePermIndex(ep: number[]): number {
  return rankPerm(ep.slice(0, 8));
}

/** Middle-edge permutation index (Lehmer code over ep[8..11], values shifted by -8). */
export function middleEdgePermIndex(ep: number[]): number {
  return rankPerm([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);
}

/** Representative cube with the given twist index (everything else solved). */
function twistRep(t: number): Cube {
  const c = new Cube();
  let rest = t;
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    c.co[i] = rest % 3;
    sum += c.co[i];
    rest = (rest / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}

/** Representative cube with the given flip index (everything else solved). */
function flipRep(fl: number): Cube {
  const c = new Cube();
  let rest = fl;
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    c.eo[i] = rest % 2;
    sum += c.eo[i];
    rest = (rest / 2) | 0;
  }
  c.eo[11] = sum % 2; // total flips must be even
  return c;
}

/** Representative cube with the given slice index (everything else solved). */
function sliceRep(s: number): Cube {
  const c = new Cube();
  const rank = (N_SLICE - 1) - s;
  // Unrank the combination: largest p3 with C(p3,4) <= rank, then p2, p1, p0.
  const pos = [0, 0, 0, 0];
  let rest = rank;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (binom(p + 1, k + 1) <= rest) p++;
    pos[k] = p;
    rest -= binom(p, k + 1);
  }
  // Place slice edges FR,FL,BL,BR (8..11) into the chosen slots, ascending.
  const others = [0, 1, 2, 3, 4, 5, 6, 7];
  let oi = 0;
  for (let slot = 0; slot < 12; slot++) {
    if (pos.includes(slot)) {
      c.ep[slot] = 8 + pos.indexOf(slot);
    } else {
      c.ep[slot] = others[oi++];
    }
  }
  return c;
}

/** Representative cube with the given corner permutation (everything else solved). */
function cornerPermRep(p: number): Cube {
  const c = new Cube();
  unrankPerm(p, 8, c.cp);
  return c;
}

/** Representative cube with the given UD-edge permutation (everything else solved). */
function udEdgePermRep(p: number): Cube {
  const c = new Cube();
  unrankPerm(p, 8, c.ep);
  return c;
}

/** Representative cube with the given middle-edge permutation (else solved). */
function middleEdgePermRep(p: number): Cube {
  const c = new Cube();
  const perm = [0, 0, 0, 0];
  unrankPerm(p, 4, perm);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + perm[i];
  return c;
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

export interface Tables {
  twistMove: Uint16Array; // [2187][18]
  flipMove: Uint16Array; // [2048][18]
  sliceMove: Uint16Array; // [495][18]
  sliceFlip: Int8Array; // [495][2048]
  sliceTwist: Int8Array; // [495][2187]
  twistFlip: Int8Array; // [2187][2048]
  cpMove2: Uint16Array; // [40320][10] H moves
  epMove2: Uint16Array; // [40320][10] H moves
  mepMove2: Uint8Array; // [24][10] H moves
  p2cp: Int8Array; // [40320][24]
  p2ep: Int8Array; // [40320][24]
}

function buildMoveTables18(
  size: number,
  rep: (i: number) => Cube,
  read: (c: Cube) => number,
): Uint16Array {
  const table = new Uint16Array(size * 18);
  for (let i = 0; i < size; i++) {
    const base = rep(i);
    for (let m = 0; m < 18; m++) {
      const c = base.clone();
      c.applyMove(m);
      table[i * 18 + m] = read(c);
    }
  }
  return table;
}

function buildMoveTablesH(
  size: number,
  rep: (i: number) => Cube,
  read: (c: Cube) => number,
  bytes: 1 | 2,
): Uint16Array | Uint8Array {
  const table = bytes === 2 ? new Uint16Array(size * 10) : new Uint8Array(size * 10);
  for (let i = 0; i < size; i++) {
    const base = rep(i);
    for (let h = 0; h < 10; h++) {
      const c = base.clone();
      c.applyMove(H_MOVES[h]);
      table[i * 10 + h] = read(c);
    }
  }
  return table;
}

/**
 * Breadth-first search over a pair of coordinates. moveA/moveB are the move
 * tables of the two coordinates (rows of nMoves each). Returns a table of
 * minimum depths from the solved pair (0,0); -1 would mean unreachable
 * (does not happen for these coordinate pairs).
 */
function bfsPair(
  sizeA: number,
  sizeB: number,
  moveA: Uint16Array | Uint8Array,
  moveB: Uint16Array | Uint8Array,
  nMoves: number,
): Int8Array {
  const total = sizeA * sizeB;
  const table = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  table[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / sizeB) | 0;
    const b = s - a * sizeB;
    const d = table[s] + 1;
    const rowA = a * nMoves;
    const rowB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[rowA + m] * sizeB + moveB[rowB + m];
      if (table[ns] === -1) {
        table[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return table;
}

export function buildTables(): Tables {
  const twistMove = buildMoveTables18(N_TWIST, twistRep, (c) => twistIndex(c.co));
  const flipMove = buildMoveTables18(N_FLIP, flipRep, (c) => flipIndex(c.eo));
  const sliceMove = buildMoveTables18(N_SLICE, sliceRep, (c) => sliceIndex(c.ep));
  const cpMove2 = buildMoveTablesH(N_CP, cornerPermRep, (c) => cornerPermIndex(c.cp), 2) as Uint16Array;
  const epMove2 = buildMoveTablesH(N_EP, udEdgePermRep, (c) => udEdgePermIndex(c.ep), 2) as Uint16Array;
  const mepMove2 = buildMoveTablesH(N_MEP, middleEdgePermRep, (c) => middleEdgePermIndex(c.ep), 1) as Uint8Array;

  const sliceFlip = bfsPair(N_SLICE, N_FLIP, sliceMove, flipMove, 18);
  const sliceTwist = bfsPair(N_SLICE, N_TWIST, sliceMove, twistMove, 18);
  const twistFlip = bfsPair(N_TWIST, N_FLIP, twistMove, flipMove, 18);
  const p2cp = bfsPair(N_CP, N_MEP, cpMove2, mepMove2, 10);
  const p2ep = bfsPair(N_EP, N_MEP, epMove2, mepMove2, 10);

  return {
    twistMove, flipMove, sliceMove,
    sliceFlip, sliceTwist, twistFlip,
    cpMove2, epMove2, mepMove2,
    p2cp, p2ep,
  };
}

// Cached singleton: tables are built once per process.
let cached: Tables | null = null;
export function getTables(): Tables {
  if (cached === null) cached = buildTables();
  return cached;
}

// Re-exported so search.ts does not need cube.ts internals for orientation math.
export { BASIC_CO, BASIC_EO };
