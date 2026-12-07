// Entrypoint — kontrak IO saja (bentuk yang sama seperti starter/main.ts kit).
//   node main.ts
//   MAKEFUN_INPUT_DIR  (default '/input')  — tiap <id>/cube.txt (string facelet 54 huruf)
//   MAKEFUN_OUTPUT_DIR (default '/output') — tiap <id>/solution.txt (gerakan dipisah spasi + '\n')
// Tabel diinisialisasi SEKALI sebelum loop. Tanpa dependensi, tanpa network.
// TypeScript erasable-only (jalan dengan `node main.ts` di Node 22+).
// Timing per kubus ditulis ke stderr HANYA bila MAKEFUN_TIMING=1 (stdout tetap bersih,
// file output tidak terpengaruh — determinisme tidak berubah).
// Satu kubus yang gagal (facelet invalid / tak-tercapai / 'no solution found')
// TIDAK PERNAH menggagalkan run: kubus itu mendapat solution.txt KOSONG,
// error dilog ke stderr, run lanjut ke kubus berikutnya.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveName } from './cube.ts';
import { solveCube } from './solve.ts';
import { getTables } from './tables.ts';

/**
 * Node budget per kubus — satu-satunya aturan berhenti pencarian.
 * Tuned value (diukur di practice set): 1.000.000 node/kubus dengan
 * maxPhase1Depth=13 memberi rata-rata 19,6 gerakan (skor ~672k) dalam
 * ~24 detik total (build tabel ~5 dtk + 10 kubus ~19 dtk) di VM ini.
 * Budget lebih besar (2 jt) hanya menambah ~+11k skor tapi total ~45 dtk,
 * terlalu dekat ke batas 60 dtk grading.
 */
const NODE_BUDGET = 1_000_000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const TIMING = process.env.MAKEFUN_TIMING === '1';

const t0 = Date.now();
getTables();
if (TIMING) console.error(`tables ${Date.now() - t0} ms`);

for (const ent of readdirSync(I, { withFileTypes: true }).sort((a, b) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
)) {
  if (!ent.isDirectory()) continue; // lewati entri non-direktori (mis. file lepas)
  const id = ent.name;
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const s0 = Date.now();
    const moves = solveCube(facelets, NODE_BUDGET);
    if (TIMING) console.error(`${id} ${moves.length} moves ${Date.now() - s0} ms`);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  } catch (err) {
    // Satu kubus gagal: tulis solution.txt KOSONG, log, lanjut ke kubus berikut.
    console.error(`${id} ERROR: ${err instanceof Error ? err.message : String(err)}`);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), '');
  }
}
