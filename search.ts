// Two-phase (Kociemba) IDA* search, implemented from scratch.
//
// Phase 1: depth-first search over the 18 moves with pruning
//   h1 = max(sliceFlip, sliceTwist, twistFlip), iterative deepening to depth 12.
//   Whenever a node is in subgroup H (twist = flip = slice = 0), phase 2 runs.
// Phase 2: IDA* over the 10 H-moves with pruning
//   h2 = max(p2cp, p2ep), searching only for totals strictly shorter than the
//   best solution found so far.
// The search keeps going after the first solution until the per-cube NODE
// BUDGET is spent, keeping the shortest solution found.
//
// Determinism (hard rule): the search stops on NODE COUNT only. No clock, no
// randomness anywhere. Move order is fixed; children are tried in ascending
// pruning value (ties broken by move number). Two runs give identical output.
//
// Move restrictions (same rule the kit generator uses): never the same face
// twice in a row; opposite faces only in the order U-then-D, R-then-L, F-then-B
// (the two orders of a commuting pair name the same cube state, so one is cut).

import { Cube, MOVE_CP, MOVE_EP } from './cube.ts';
import {
  H_MOVES,
  cornerPermIndex,
  flipIndex,
  getTables,
  middleEdgePermIndex,
  sliceIndex,
  twistIndex,
  udEdgePermIndex,
} from './tables.ts';
import type { Tables } from './tables.ts';

const OPPOSITE_FACE = [3, 4, 5, 0, 1, 2]; // opposite face of face f (URFDLB order)
// Hard ceiling for the phase-1 depth (stacks are sized for this).
const MAX_PHASE1_DEPTH_CEIL = 24;
const MAX_PHASE2_DEPTH = 18;
// Initial cap on the total solution length. The first solution found is at most
// this long (22); afterwards the cap tightens to bestTotal - 1. A cap is needed
// because a phase-2 search with limit 18 at a bad H node burns millions of
// nodes in failed iterative-deepening rounds. 22 is safe: every cube has a
// solution of at most 20 moves (God's number, half-turn metric), so a solution
// within the cap always exists.
const INITIAL_BEST_TOTAL = 23;
// Extra nodes for the fallback re-run when no solution was found at all.
// 3M (was 20M): the fallback only fires when NO solution exists at all —
// never seen in 40+ cubes — and 20M could push the total past 60 s.
const FALLBACK_EXTRA_NODES = 3_000_000;
const HI_OF_MOVE = [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
for (let hi = 0; hi < 10; hi++) HI_OF_MOVE[H_MOVES[hi]] = hi;

export interface SolveStats {
  moves: number[];
  nodes: number;
  nodes1: number;
  nodes2: number;
  phase2Calls: number;
  phase2Skipped: number;
  phase2Capped: number;
  phase2Cached: number;
}

export class Solver {
  tables: Tables;
  /** Set true to log every improvement of the best solution to stderr. */
  debug: boolean = false;
  /**
   * Deepest phase-1 depth explored. 12 is the maximum distance any cube has
   * to subgroup H, so 12 already guarantees a solution; deeper values reach
   * H states that are farther away but may have a much shorter phase-2
   * completion, which is how totals below the depth-12 optimum are found.
   * Costs grow steeply with depth, so this is a tuning knob.
   * Tuned value: 13 (measured on the practice set: depth 13 beats depth 12
   * by ~0.5 moves on average at the same node budget; depth 14 was not
   * measurably better for the extra cost).
   */
  maxPhase1Depth: number = 13;
  /**
   * Last run's counters, also available when solve() throws (no solution).
   * Lets callers report how far the search got.
   */
  lastStats: SolveStats = {
    moves: [], nodes: 0, nodes1: 0, nodes2: 0,
    phase2Calls: 0, phase2Skipped: 0, phase2Capped: 0, phase2Cached: 0,
  };

  private syncStats(moves: number[]): void {
    this.lastStats = {
      moves,
      nodes: this.nodes,
      nodes1: this.nodes1,
      nodes2: this.nodes2,
      phase2Calls: this.phase2Calls,
      phase2Skipped: this.phase2Skipped,
      phase2Capped: this.phase2Capped,
      phase2Cached: this.phase2Cached,
    };
  }

  /**
   * Node cap for ONE phase-2 call (one H node). A phase-2 IDA* at a bad H
   * node — lower bound far below the true distance, limit large — burns
   * millions of nodes in failed iterative-deepening rounds and starves the
   * phase-1 search. Capping each call keeps the search exploring many H
   * nodes instead of drowning in one. Deterministic: it is a node count.
   * Good H nodes (short true phase-2 distance) are found far below the cap.
   */
  phase2NodeCap: number = 100_000;
  /**
   * When true, children are tried in ascending pruning value (ties by move
   * number). When false, children are tried in fixed move order. Sorting
   * dives greedily toward H, but the H states it reaches first can have
   * large phase-2 distances; fixed order explores H states more uniformly.
   */
  sortChildren: boolean = true;
  private budget: number = 0;
  private nodes: number = 0;
  private nodes1: number = 0;
  private nodes2: number = 0;
  private phase2Calls: number = 0;
  private phase2Skipped: number = 0;
  private phase2Capped: number = 0;
  private phase2Cached: number = 0;
  private p2Nodes: number = 0;
  private p2Exceeded: boolean = false;
  /**
   * H states already proven to have no phase-2 solution within a limit:
   * key (cornerPerm, udEdgePerm, middleEdgePerm) -> largest limit tried and
   * failed. A later visit with a limit no larger than the stored one cannot
   * succeed (limits only tighten as the best solution improves), so it is
   * skipped. Without this, iterative deepening re-runs the same failed
   * phase-2 search for every phase-1 path that reaches the same H state.
   */
  private failedH: Map<number, number> = new Map();
  private aborted: boolean = false;
  private best: number[] | null = null;
  private bestTotal: number = Infinity;
  private p1: number[] = new Array(MAX_PHASE1_DEPTH_CEIL + 1).fill(-1);
  private p2: number[] = new Array(19).fill(-1);
  private p2FoundLen: number = -1;
  // Per-depth corner/edge permutations along the current phase-1 path.
  // Level d holds the cubie permutation after the first d phase-1 moves, so an
  // H node at depth d can be handed to phase 2 without replaying the path.
  private cpStack: number[][] = [];
  private epStack: number[][] = [];
  // Scratch space for the child lists, ONE ARRAY PER DEPTH LEVEL, separate
  // for phase 1 and phase 2. A single shared array is WRONG here: a recursive
  // call overwrites the parent's child list while the parent is still
  // iterating over it (and phase 2, called from inside phase 1, would clobber
  // phase 1's list too), so the search would explore wrong moves and miss
  // paths. Per-level arrays keep every recursion level independent.
  private childKeys1: number[][] = [];
  private childKeys2: number[][] = [];

  constructor(tables: Tables) {
    this.tables = tables;
    for (let d = 0; d <= MAX_PHASE1_DEPTH_CEIL; d++) {
      this.cpStack.push(new Array(8).fill(0));
      this.epStack.push(new Array(12).fill(0));
      this.childKeys1.push(new Array(18).fill(0));
    }
    for (let d = 0; d <= MAX_PHASE2_DEPTH; d++) {
      this.childKeys2.push(new Array(18).fill(0));
    }
  }

  private h1(twist: number, flip: number, slice: number): number {
    const t = this.tables;
    const a = t.sliceFlip[slice * 2048 + flip];
    const b = t.sliceTwist[slice * 2187 + twist];
    const c = t.twistFlip[twist * 2048 + flip];
    let h = a;
    if (b > h) h = b;
    if (c > h) h = c;
    return h;
  }

  private h2(cp: number, ep: number, mep: number): number {
    const t = this.tables;
    const a = t.p2cp[cp * 24 + mep];
    const b = t.p2ep[ep * 24 + mep];
    return a > b ? a : b;
  }

  /** Copy the permutation at stack level `depth` through move m into level depth+1. */
  private descendPerms(depth: number, m: number): void {
    const srcCp = this.cpStack[depth];
    const dstCp = this.cpStack[depth + 1];
    const mc = MOVE_CP[m];
    for (let i = 0; i < 8; i++) dstCp[i] = srcCp[mc[i]];
    const srcEp = this.epStack[depth];
    const dstEp = this.epStack[depth + 1];
    const me = MOVE_EP[m];
    for (let i = 0; i < 12; i++) dstEp[i] = srcEp[me[i]];
  }

  /**
   * Phase 2 from an H node reached after `depth1` phase-1 moves. Searches only
   * for a phase-2 completion that beats the current best total. Updates best.
   */
  private tryPhase2(depth1: number): void {
    const cp = this.cpStack[depth1];
    const ep = this.epStack[depth1];
    const cpi = cornerPermIndex(cp);
    const epi = udEdgePermIndex(ep);
    const mepi = middleEdgePermIndex(ep);
    let limit = this.bestTotal - 1 - depth1;
    if (limit > MAX_PHASE2_DEPTH) limit = MAX_PHASE2_DEPTH;
    if (limit < 0) return;
    const h = this.h2(cpi, epi, mepi);
    if (h > limit) {
      this.phase2Skipped++;
      return;
    }
    // Skip H states already proven to have no phase-2 solution within a limit
    // at least as large as this one (see failedH).
    const hKey = (cpi * 40320 + epi) * 24 + mepi;
    const failedLimit = this.failedH.get(hKey);
    if (failedLimit !== undefined && failedLimit >= limit) {
      this.phase2Cached++;
      return;
    }
    this.phase2Calls++;
    this.p2Nodes = 0;
    this.p2Exceeded = false;
    for (let d2 = h; d2 <= limit; d2++) {
      this.p2FoundLen = -1;
      if (this.dfs2(cpi, epi, mepi, 0, d2, -1)) {
        const len2 = this.p2FoundLen;
        const total = depth1 + len2;
        if (this.debug) {
          console.error(`H d1=${depth1} h2=${h} limit=${limit} p2nodes=${this.p2Nodes} FOUND len2=${len2} total=${total}`);
        }
        if (total < this.bestTotal) {
          this.bestTotal = total;
          this.best = this.p1.slice(0, depth1).concat(this.p2.slice(0, len2));
          if (this.debug) {
            console.error(
              `best=${total} (d1=${depth1} d2=${len2}) nodes=${this.nodes} ` +
                `nodes1=${this.nodes1} nodes2=${this.nodes2} p2calls=${this.phase2Calls}`,
            );
          }
        }
        return; // iterative deepening: first hit is the shortest for this node
      }
      if (this.aborted) return;
      if (this.p2Exceeded) {
        // This H node is too expensive to finish; abandon it and let the
        // phase-1 search move on to other H nodes. Record it in failedH so
        // it is not burned again on a revisit or in the fallback re-run:
        // the phase-2 search is deterministic for (state, limit), so a
        // revisit with a limit no larger than this one would hit the same
        // cap and fail again; a revisit with a larger limit is NOT skipped
        // (the cache check requires failedLimit >= limit).
        const prev = this.failedH.get(hKey);
        if (prev === undefined || limit > prev) this.failedH.set(hKey, limit);
        this.phase2Capped++;
        if (this.debug) {
          console.error(`H d1=${depth1} h2=${h} limit=${limit} p2nodes=${this.p2Nodes} CAPPED`);
        }
        return;
      }
    }
    // All phase-2 depths failed: record this H state as proven to have no
    // solution within `limit`, so revisits with no larger limit are skipped.
    const prev = this.failedH.get(hKey);
    if (prev === undefined || limit > prev) this.failedH.set(hKey, limit);
    if (this.debug) {
      console.error(`H d1=${depth1} h2=${h} limit=${limit} p2nodes=${this.p2Nodes} no-solution`);
    }
  }

  /** Phase-2 IDA* DFS. Returns true when the solved state is reached. */
  private dfs2(cp: number, ep: number, mep: number, depth: number, limit: number, lastMove: number): boolean {
    if (this.aborted || this.p2Exceeded) return false;
    this.nodes++;
    this.nodes2++;
    if (this.nodes >= this.budget) {
      this.aborted = true;
      return false;
    }
    if (++this.p2Nodes >= this.phase2NodeCap) {
      this.p2Exceeded = true;
      return false;
    }
    const h = this.h2(cp, ep, mep);
    if (depth + h > limit) return false;
    if (h === 0) {
      this.p2FoundLen = depth;
      return true;
    }
    if (depth === limit) return false;
    const t = this.tables;
    const lastFace = lastMove < 0 ? -1 : (lastMove / 3) | 0;
    const keys = this.childKeys2[depth];
    let n = 0;
    for (let hi = 0; hi < 10; hi++) {
      const m = H_MOVES[hi];
      const f = (m / 3) | 0;
      if (f === lastFace) continue;
      if (lastFace >= 0 && OPPOSITE_FACE[f] === lastFace && f < lastFace) continue;
      const ncp = t.cpMove2[cp * 10 + hi];
      const nep = t.epMove2[ep * 10 + hi];
      const nmep = t.mepMove2[mep * 10 + hi];
      const ch = this.h2(ncp, nep, nmep);
      if (depth + 1 + ch > limit) continue;
      keys[n++] = ch * 18 + m;
    }
    // Insertion sort by (pruning value, move number): deterministic order.
    if (this.sortChildren) {
      for (let i = 1; i < n; i++) {
        const k = keys[i];
        let j = i - 1;
        while (j >= 0 && keys[j] > k) {
          keys[j + 1] = keys[j];
          j--;
        }
        keys[j + 1] = k;
      }
    }
    for (let i = 0; i < n; i++) {
      const m = keys[i] % 18;
      const hi = HI_OF_MOVE[m];
      const ncp = t.cpMove2[cp * 10 + hi];
      const nep = t.epMove2[ep * 10 + hi];
      const nmep = t.mepMove2[mep * 10 + hi];
      this.p2[depth] = m;
      if (this.dfs2(ncp, nep, nmep, depth + 1, limit, m)) return true;
      if (this.aborted || this.p2Exceeded) return false;
    }
    return false;
  }

  /** Phase-1 IDA* DFS to `limit`; calls tryPhase2 at every H node. */
  private dfs1(
    twist: number,
    flip: number,
    slice: number,
    depth: number,
    limit: number,
    lastMove: number,
  ): void {
    if (this.aborted) return;
    this.nodes++;
    this.nodes1++;
    if (this.nodes >= this.budget) {
      this.aborted = true;
      return;
    }
    const h = this.h1(twist, flip, slice);
    if (depth + h > limit) return;
    if (h === 0) {
      this.tryPhase2(depth);
      if (this.aborted) return;
    }
    if (depth === limit) return;
    const t = this.tables;
    const lastFace = lastMove < 0 ? -1 : (lastMove / 3) | 0;
    const keys = this.childKeys1[depth];
    let n = 0;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0;
      if (f === lastFace) continue;
      if (lastFace >= 0 && OPPOSITE_FACE[f] === lastFace && f < lastFace) continue;
      const nt = t.twistMove[twist * 18 + m];
      const nf = t.flipMove[flip * 18 + m];
      const ns = t.sliceMove[slice * 18 + m];
      const ch = this.h1(nt, nf, ns);
      if (depth + 1 + ch > limit) continue;
      keys[n++] = ch * 18 + m;
    }
    // Insertion sort by (pruning value, move number): deterministic order.
    if (this.sortChildren) {
      for (let i = 1; i < n; i++) {
        const k = keys[i];
        let j = i - 1;
        while (j >= 0 && keys[j] > k) {
          keys[j + 1] = keys[j];
          j--;
        }
        keys[j + 1] = k;
      }
    }
    for (let i = 0; i < n; i++) {
      const m = keys[i] % 18;
      const nt = t.twistMove[twist * 18 + m];
      const nf = t.flipMove[flip * 18 + m];
      const ns = t.sliceMove[slice * 18 + m];
      this.descendPerms(depth, m);
      this.p1[depth] = m;
      this.dfs1(nt, nf, ns, depth + 1, limit, m);
      if (this.aborted) return;
    }
  }

  /**
   * Solve the cube. Returns the shortest solution found within the node budget
   * (empty array when the input is already solved). If no solution was found
   * at all (should not happen: phase 1 to depth 12 + phase 2 always finds one
   * quickly), the search is re-run once with a much larger budget.
   */
  solve(cube: Cube, nodeBudget: number): SolveStats {
    // Guard against a non-numeric budget (e.g. NaN): the abort test
    // `nodes >= budget` is false for NaN, so the search would never stop.
    if (!(nodeBudget > 0)) throw new Error('nodeBudget must be a positive number');
    this.budget = nodeBudget;
    this.nodes = 0;
    this.nodes1 = 0;
    this.nodes2 = 0;
    this.phase2Calls = 0;
    this.phase2Skipped = 0;
    this.phase2Capped = 0;
    this.phase2Cached = 0;
    this.failedH.clear();
    this.aborted = false;
    this.best = null;
    this.bestTotal = INITIAL_BEST_TOTAL;
    if (cube.isSolved()) {
      return { moves: [], nodes: 0, nodes1: 0, nodes2: 0, phase2Calls: 0, phase2Skipped: 0, phase2Capped: 0, phase2Cached: 0 };
    }

    const twist0 = twistIndex(cube.co);
    const flip0 = flipIndex(cube.eo);
    const slice0 = sliceIndex(cube.ep);
    for (let i = 0; i < 8; i++) this.cpStack[0][i] = cube.cp[i];
    for (let i = 0; i < 12; i++) this.epStack[0][i] = cube.ep[i];
    const h0 = this.h1(twist0, flip0, slice0);

    for (let d1 = h0; d1 <= this.maxPhase1Depth; d1++) {
      this.dfs1(twist0, flip0, slice0, 0, d1, -1);
      if (this.aborted) break;
    }

    if (this.best === null) {
      // Fallback: keep searching with a bounded extra budget and the same
      // length cap (a solution within the cap always exists). Deterministic:
      // fixed extra budget.
      this.budget = nodeBudget + FALLBACK_EXTRA_NODES;
      this.bestTotal = INITIAL_BEST_TOTAL;
      this.aborted = false;
      for (let d1 = h0; d1 <= this.maxPhase1Depth; d1++) {
        this.dfs1(twist0, flip0, slice0, 0, d1, -1);
        if (this.aborted) break;
        if (this.best !== null) break;
      }
    }
    if (this.best === null) {
      this.syncStats([]);
      throw new Error('no solution found (this should not happen)');
    }
    this.syncStats(this.best);
    return this.lastStats;
  }
}

/** Convenience: solve a cube with a fresh table set (tables are cached). */
export function solveWithTables(cube: Cube, nodeBudget: number): SolveStats {
  return new Solver(getTables()).solve(cube, nodeBudget);
}
