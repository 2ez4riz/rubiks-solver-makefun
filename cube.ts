// Cubie model for the 3x3 cube.
//
// Ground truth reused from the kit (the problem's own definition, shared by the
// kit's generator and checker, program/generator/subject/cube.mjs):
//   - face order URFDLB, corner/edge numbering
//   - the six BASIC quarter-turn permutations + orientation deltas
//   - the Kociemba facelet layout (54 letters, faces U,R,F,D,L,B)
//   - move numbering: move m -> face = floor(m/3) in 'URFDLB', power = m%3
//     (0 = quarter turn clockwise, 1 = half turn, 2 = quarter turn ccw)
// Everything else in this file (the class, parsing, move composition) is our own code.

export const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7).
// Edges   UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR (0..11).
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six BASIC face turns (quarter turn clockwise, seen looking at the face).
// cp/co: corner permutation / orientation delta; ep/eo: edge permutation / flip delta.
// Meaning: after the turn, the cubie now at position `to` came from position cp[to]
// and its orientation changed by co[to] (corners, mod 3) / eo[to] (edges, mod 2).
export const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
export const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
export const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
export const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

// The 18 moves as plain permutations: MOVE_CP[m][to] / MOVE_EP[m][to] = position the
// cubie now at `to` came from, after applying move m (face*3+power, power+1 quarter
// turns of the face). Built by composing the BASIC turns.
function composePerm(base: number[], step: number[]): number[] {
  const out = new Array(base.length);
  for (let i = 0; i < base.length; i++) out[i] = base[step[i]];
  return out;
}
export const MOVE_CP: number[][] = [];
export const MOVE_EP: number[][] = [];
for (let face = 0; face < 6; face++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let power = 0; power < 3; power++) {
    cp = composePerm(cp, BASIC_CP[face]);
    ep = composePerm(ep, BASIC_EP[face]);
    MOVE_CP.push(cp.slice());
    MOVE_EP.push(ep.slice());
  }
}

/** The name of move number m: U, U2, U', R, ... */
export function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

/** The inverse of move m (same face, complementary power). */
export function inverseMove(m: number): number {
  return ((m / 3) | 0) * 3 + [2, 1, 0][m % 3];
}

/** A move string (moves separated by white space) as move numbers, or null. */
export function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

/** A cube in cubie form: cp/co (8 corners), ep/eo (12 edges). */
export class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  private tcp: number[];
  private tco: number[];
  private tep: number[];
  private teo: number[];

  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    this.tcp = [0, 0, 0, 0, 0, 0, 0, 0];
    this.tco = [0, 0, 0, 0, 0, 0, 0, 0];
    this.tep = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    this.teo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  clone(): Cube {
    const c = new Cube();
    c.cp = this.cp.slice();
    c.co = this.co.slice();
    c.ep = this.ep.slice();
    c.eo = this.eo.slice();
    return c;
  }

  /** Apply one BASIC quarter turn of `face` (in place). */
  applyBasic(face: number): void {
    const bcp = BASIC_CP[face];
    const bco = BASIC_CO[face];
    const bep = BASIC_EP[face];
    const beo = BASIC_EO[face];
    for (let to = 0; to < 8; to++) {
      this.tcp[to] = this.cp[bcp[to]];
      this.tco[to] = (this.co[bcp[to]] + bco[to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      this.tep[to] = this.ep[bep[to]];
      this.teo[to] = (this.eo[bep[to]] + beo[to]) % 2;
    }
    for (let i = 0; i < 8; i++) { this.cp[i] = this.tcp[i]; this.co[i] = this.tco[i]; }
    for (let i = 0; i < 12; i++) { this.ep[i] = this.tep[i]; this.eo[i] = this.teo[i]; }
  }

  /** Apply move number m (face x 3 + power: power+1 quarter turns). */
  applyMove(m: number): void {
    const face = (m / 3) | 0;
    const turns = (m % 3) + 1;
    for (let k = 0; k < turns; k++) this.applyBasic(face);
  }

  /** Apply a list of move numbers. */
  apply(moves: number[]): void {
    for (const m of moves) this.applyMove(m);
  }

  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  /** The 54-letter facelet string. */
  toFacelets(): string {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) {
        out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
      }
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) {
        out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
      }
    }
    return out.join('');
  }

  /** The cube a facelet string names, or null when it names no reachable cube. */
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex(
        (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
      );
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    // Invarian ketercapaian kubus 3x3 (tanpa ini, kubus tak-tercapai — mis.
    // satu corner terpuntir — lolos parse dan bisa menghasilkan solusi
    // kosong/salah diam-diam):
    //   (a) jumlah orientasi corner kelipatan 3,
    //   (b) jumlah orientasi edge genap,
    //   (c) paritas permutasi corner == paritas permutasi edge.
    let coSum = 0;
    for (let i = 0; i < 8; i++) coSum += c.co[i];
    if (coSum % 3 !== 0) return null;
    let eoSum = 0;
    for (let i = 0; i < 12; i++) eoSum += c.eo[i];
    if (eoSum % 2 !== 0) return null;
    const parity = (p: number[]): number => {
      let inv = 0;
      for (let i = 0; i < p.length; i++) {
        for (let j = i + 1; j < p.length; j++) {
          if (p[i] > p[j]) inv++;
        }
      }
      return inv % 2;
    };
    if (parity(c.cp) !== parity(c.ep)) return null;
    if (c.toFacelets() !== s) return null;
    return c;
  }
}
