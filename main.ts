// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// A two-phase solver written from scratch in this session. Phase 1 drives a
// scrambled cube into the subgroup where all corners and edges are oriented
// and the middle-slice edges sit in the middle slice; phase 2 finishes the
// cube with quarter turns of U/D and half turns of R/L/F/B. Both phases are
// depth-first IDA* searches guided by pruning tables built at startup by
// breadth-first search, so the program is deterministic: the search is
// bounded by node counts, never by the wall clock.
//
// Usage: node main.ts reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR)
// and writes /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR).
// Node 22, no dependencies, no network, no clock reads.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model: cubie permutation + orientation.
//
// Faces in order U, R, F, D, L, B. A move is face * 3 + power (0 = clockwise
// quarter turn, 1 = half turn, 2 = counter-clockwise quarter turn). The six
// face turns below are the subject's move definitions: for each, cp/ep give
// the source cubie that moves into each position, co/eo the orientation
// delta added at each position. Corners URF, UFL, ULB, UBR, DFR, DLF, DBL,
// DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const FACES = 'URFDLB';
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const MOVE_NAME = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// Phase 2 moves: quarter turns of U and D, half turns of R, L, F, B.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
// Opposite face pairs (U,D), (R,L), (F,B) commute; canonical order keeps
// the lower face index first, which never loses a solution.
const OPP = [3, 4, 5, 0, 1, 2];

// Per-move permutation tables (all 18 moves), composed from BASIC.
const cpPerm = new Uint8Array(18 * 8);
const coDelta = new Uint8Array(18 * 8);
const epPerm = new Uint8Array(18 * 12);
const eoDelta = new Uint8Array(18 * 12);
for (let m = 0; m < 18; m++) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  // Start from identity, apply the face turn `times` times.
  const cp = [0, 1, 2, 3, 4, 5, 6, 7];
  const co = [0, 0, 0, 0, 0, 0, 0, 0];
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < times; k++) {
    const b = BASIC[face];
    const cp2 = new Array(8);
    const co2 = new Array(8);
    const ep2 = new Array(12);
    const eo2 = new Array(12);
    for (let i = 0; i < 8; i++) { cp2[i] = cp[b.cp[i]]; co2[i] = (co[b.cp[i]] + b.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { ep2[i] = ep[b.ep[i]]; eo2[i] = (eo[b.ep[i]] + b.eo[i]) % 2; }
    for (let i = 0; i < 8; i++) { cp[i] = cp2[i]; co[i] = co2[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = ep2[i]; eo[i] = eo2[i]; }
  }
  for (let i = 0; i < 8; i++) { cpPerm[m * 8 + i] = cp[i]; coDelta[m * 8 + i] = co[i]; }
  for (let i = 0; i < 12; i++) { epPerm[m * 12 + i] = ep[i]; eoDelta[m * 12 + i] = eo[i]; }
}

// Apply move m to a cubie (plain arrays, in place).
function applyMove(cp, co, ep, eo, m) {
  const cp2 = new Array(8);
  const co2 = new Array(8);
  const ep2 = new Array(12);
  const eo2 = new Array(12);
  const o = m * 8;
  const p = m * 12;
  for (let i = 0; i < 8; i++) { cp2[i] = cp[cpPerm[o + i]]; co2[i] = (co[cpPerm[o + i]] + coDelta[o + i]) % 3; }
  for (let i = 0; i < 12; i++) { ep2[i] = ep[epPerm[p + i]]; eo2[i] = (eo[epPerm[p + i]] + eoDelta[p + i]) % 2; }
  for (let i = 0; i < 8; i++) { cp[i] = cp2[i]; co[i] = co2[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = ep2[i]; eo[i] = eo2[i]; }
}

// ---------------------------------------------------------------------------
// Facelet string <-> cubie. Kociemba order: faces U, R, F, D, L, B, nine
// facelets each, row by row as seen from outside.
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  if (s[4] !== 'U' || s[13] !== 'R' || s[22] !== 'F' || s[31] !== 'D' || s[40] !== 'L' || s[49] !== 'B') return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][ori]];
    const b = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === c);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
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
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function toFacelets(cp, co, ep, eo) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + co[i]) % 3]] = CORNER_COLOR[cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + eo[i]) % 2]] = EDGE_COLOR[ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates. Twist (3^7), flip (2^11), slice (C(12,4)): phase 1. Corner
// permutation (8!), edge permutation of the 8 U/D edges (8!) and slice edge
// permutation (4!): phase 2. Zero always means solved for that coordinate.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(5).fill(0));
  for (let k = 0; k <= 4; k++) {
    if (k === 0) CNK[n][k] = 1;
    else if (n < k) CNK[n][k] = 0;
    else if (k === 1) CNK[n][k] = n;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function twistOf(co) {
  return co[0] * 729 + co[1] * 243 + co[2] * 81 + co[3] * 27 + co[4] * 9 + co[5] * 3 + co[6];
}
function coFromTwist(t) {
  const co = new Array(8).fill(0);
  let x = t;
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function eoFromFlip(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f & 1; sum += eo[i]; f >>= 1; }
  // A real cube has even edge-orientation sum, so eo[11] is forced by the
  // parity of the other eleven; leaving it 0 would make the representative
  // cubie invalid and corrupt the flip move table.
  eo[11] = sum % 2;
  return eo;
}
// Slice coordinate: which 4 of the 12 edge positions hold the slice edges
// (FR, FL, BL, BR, pieces 8..11). Ranked so 0 means positions 8,9,10,11.
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return 494 - (CNK[p[0]][1] + CNK[p[1]][2] + CNK[p[2]][3] + CNK[p[3]][4]);
}
function epFromSlice(s) {
  let t = 494 - s;
  let p3 = 11;
  while (CNK[p3][4] > t) p3--;
  t -= CNK[p3][4];
  let p2 = p3 - 1;
  while (CNK[p2][3] > t) p2--;
  t -= CNK[p2][3];
  let p1 = p2 - 1;
  while (CNK[p1][2] > t) p1--;
  t -= CNK[p1][2];
  const p0 = t;
  const ep = new Array(12);
  const pos = [p0, p1, p2, p3];
  let u = 0;
  let sl = 8;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) ep[i] = sl++;
    else ep[i] = u++;
  }
  return ep;
}
// Lehmer code of a permutation (length n, values 0..n-1).
function permOf(a, n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function permFrom(r, n) {
  const a = new Array(n);
  const rest = [];
  for (let i = 0; i < n; i++) rest.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (r / f) | 0;
    r -= q * f;
    a[i] = rest.splice(q, 1)[0];
  }
  return a;
}

// ---------------------------------------------------------------------------
// Move tables, built once from representative cubies.
const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
const cornerMove10 = new Uint16Array(40320 * 10);
const edgeMove10 = new Uint16Array(40320 * 10);
const slicePermMove10 = new Uint8Array(24 * 10);

function buildMoveTables() {
  const idCp = [0, 1, 2, 3, 4, 5, 6, 7];
  const idEp = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const zCo = [0, 0, 0, 0, 0, 0, 0, 0];
  const zEo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let t = 0; t < 2187; t++) {
    const co = coFromTwist(t);
    for (let m = 0; m < 18; m++) {
      const cp = idCp.slice();
      const co2 = co.slice();
      const ep = idEp.slice();
      const eo = zEo.slice();
      applyMove(cp, co2, ep, eo, m);
      twistMove[t * 18 + m] = twistOf(co2);
    }
  }
  for (let f = 0; f < 2048; f++) {
    const eo = eoFromFlip(f);
    for (let m = 0; m < 18; m++) {
      const cp = idCp.slice();
      const co = zCo.slice();
      const ep = idEp.slice();
      const eo2 = eo.slice();
      applyMove(cp, co, ep, eo2, m);
      flipMove[f * 18 + m] = flipOf(eo2);
    }
  }
  for (let s = 0; s < 495; s++) {
    const ep = epFromSlice(s);
    for (let m = 0; m < 18; m++) {
      const cp = idCp.slice();
      const co = zCo.slice();
      const ep2 = ep.slice();
      const eo = zEo.slice();
      applyMove(cp, co, ep2, eo, m);
      sliceMove[s * 18 + m] = sliceOf(ep2);
    }
  }
  for (let c = 0; c < 40320; c++) {
    const cp = permFrom(c, 8);
    for (let pi = 0; pi < 10; pi++) {
      const m = P2[pi];
      const cp2 = cp.slice();
      const co = zCo.slice();
      const ep = idEp.slice();
      const eo = zEo.slice();
      applyMove(cp2, co, ep, eo, m);
      cornerMove10[c * 10 + pi] = permOf(cp2, 8);
    }
  }
  for (let e = 0; e < 40320; e++) {
    const e8 = permFrom(e, 8);
    for (let pi = 0; pi < 10; pi++) {
      const m = P2[pi];
      const ep = e8.concat([8, 9, 10, 11]);
      const cp = idCp.slice();
      const co = zCo.slice();
      const eo = zEo.slice();
      applyMove(cp, co, ep, eo, m);
      edgeMove10[e * 10 + pi] = permOf(ep.slice(0, 8), 8);
    }
  }
  for (let sp = 0; sp < 24; sp++) {
    const s4 = permFrom(sp, 4).map((v) => v + 8);
    for (let pi = 0; pi < 10; pi++) {
      const m = P2[pi];
      const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(s4);
      const cp = idCp.slice();
      const co = zCo.slice();
      const eo = zEo.slice();
      applyMove(cp, co, ep, eo, m);
      slicePermMove10[sp * 10 + pi] = permOf(ep.slice(8).map((v) => v - 8), 4);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables by breadth-first search. Each entry is the exact distance
// of that coordinate pair from solved, or -1 when unreachable (never happens
// for the pairs used here).
function bfsPrune(size, moves, next) {
  const table = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  table[0] = 0;
  let head = 0;
  let tail = 1;
  queue[0] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = table[s];
    for (let i = 0; i < moves.length; i++) {
      const ns = next(s, moves[i]);
      if (table[ns] < 0) {
        table[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return table;
}

let tfPrune;
let stPrune;
let sfPrune;
let csPrune;
let esPrune;
function buildPruneTables() {
  tfPrune = bfsPrune(2187 * 2048, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], (s, m) => {
    const t = (s / 2048) | 0;
    const f = s % 2048;
    return twistMove[t * 18 + m] * 2048 + flipMove[f * 18 + m];
  });
  stPrune = bfsPrune(495 * 2187, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], (s, m) => {
    const sl = (s / 2187) | 0;
    const t = s % 2187;
    return sliceMove[sl * 18 + m] * 2187 + twistMove[t * 18 + m];
  });
  sfPrune = bfsPrune(495 * 2048, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], (s, m) => {
    const sl = (s / 2048) | 0;
    const f = s % 2048;
    return sliceMove[sl * 18 + m] * 2048 + flipMove[f * 18 + m];
  });
  csPrune = bfsPrune(40320 * 24, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], (s, pi) => {
    const c = (s / 24) | 0;
    const sp = s % 24;
    return cornerMove10[c * 10 + pi] * 24 + slicePermMove10[sp * 10 + pi];
  });
  esPrune = bfsPrune(40320 * 24, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], (s, pi) => {
    const e = (s / 24) | 0;
    const sp = s % 24;
    return edgeMove10[e * 10 + pi] * 24 + slicePermMove10[sp * 10 + pi];
  });
}

// ---------------------------------------------------------------------------
// Search. Node budgets (never the clock) keep runs deterministic: two runs
// over the same set explore the same nodes and write the same bytes.
//
// Phase 1 DFS keeps the cubie permutation arrays cpCur/epCur alongside the
// twist/flip/slice coordinates; orientation lives only in the coordinates.
// Phase 2 DFS works on the three phase-2 coordinates through move tables.
const BUDGET = Symbol('budget');
let nodes = 0;
let nodeLimit = 0;
let path = [];
// Phase-1 working state: corner/edge permutation arrays, mutated in place.
const cpCur = new Array(8);
const epCur = new Array(12);
const cpTmp = new Array(8);
const epTmp = new Array(12);

function applyPermOnly(m) {
  const o = m * 8;
  const p = m * 12;
  for (let i = 0; i < 8; i++) cpTmp[i] = cpCur[cpPerm[o + i]];
  for (let i = 0; i < 12; i++) epTmp[i] = epCur[epPerm[p + i]];
  for (let i = 0; i < 8; i++) cpCur[i] = cpTmp[i];
  for (let i = 0; i < 12; i++) epCur[i] = epTmp[i];
}
function unapplyPermOnly(m) {
  // Inverse of move m: same face, power 2 - power (a quarter turn inverts
  // to a counter turn, a half turn to itself, a counter turn to a quarter).
  const inv = ((m / 3) | 0) * 3 + (2 - (m % 3));
  applyPermOnly(inv);
}

// Scratch space for best-first move ordering, one row per search depth.
// Phase 1 and phase 2 keep separate rows: phase 2 runs while phase 1 is
// suspended inside a leaf call, so sharing rows would clobber the parent.
const candH1 = [];
const candM1 = [];
const candH2 = [];
const candM2 = [];
for (let d = 0; d <= 24; d++) { candH1.push(new Int8Array(18)); candM1.push(new Int8Array(18)); }
for (let d = 0; d <= 24; d++) { candH2.push(new Int8Array(10)); candM2.push(new Int8Array(10)); }

function orderMoves(ch, cm, n) {
  // Insertion sort of the candidate rows by (heuristic, move index): the
  // most promising move first, ties broken by move index for determinism.
  for (let i = 1; i < n; i++) {
    const hm = ch[i];
    const mm = cm[i];
    let j = i - 1;
    while (j >= 0 && (ch[j] > hm || (ch[j] === hm && cm[j] > mm))) { ch[j + 1] = ch[j]; cm[j + 1] = cm[j]; j--; }
    ch[j + 1] = hm;
    cm[j + 1] = mm;
  }
}

function dfs2(depth, d2, cp, ep, sp, prevFace) {
  nodes++;
  if (nodes > nodeLimit) throw BUDGET;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === d2) return false;
  const h = csPrune[cp * 24 + sp] > esPrune[ep * 24 + sp] ? csPrune[cp * 24 + sp] : esPrune[ep * 24 + sp];
  if (depth + h > d2) return false;
  const ch = candH2[depth];
  const cm = candM2[depth];
  let n = 0;
  for (let pi = 0; pi < 10; pi++) {
    const m = P2[pi];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && OPP[f] === prevFace && prevFace > f) continue;
    const ncp = cornerMove10[cp * 10 + pi];
    const nep = edgeMove10[ep * 10 + pi];
    const nsp = slicePermMove10[sp * 10 + pi];
    const hh = csPrune[ncp * 24 + nsp] > esPrune[nep * 24 + nsp] ? csPrune[ncp * 24 + nsp] : esPrune[nep * 24 + nsp];
    if (depth + 1 + hh > d2) continue;
    ch[n] = hh;
    cm[n] = pi;
    n++;
  }
  orderMoves(ch, cm, n);
  for (let i = 0; i < n; i++) {
    const pi = cm[i];
    const m = P2[pi];
    const f = (m / 3) | 0;
    path.push(m);
    if (dfs2(depth + 1, d2, cornerMove10[cp * 10 + pi], edgeMove10[ep * 10 + pi], slicePermMove10[sp * 10 + pi], f)) return true;
    path.pop();
  }
  return false;
}

function dfs1(depth, d1, d2, twist, flip, slice, prevFace) {
  nodes++;
  if (nodes > nodeLimit) throw BUDGET;
  if (depth === d1) {
    if (twist === 0 && flip === 0 && slice === 0) {
      const cp = permOf(cpCur, 8);
      const ep = permOf(epCur, 8);
      const sp = permOf(epCur.slice(8).map((v) => v - 8), 4);
      return dfs2(0, d2, cp, ep, sp, -1);
    }
    return false;
  }
  const h1 = tfPrune[twist * 2048 + flip];
  const h2 = stPrune[slice * 2187 + twist];
  const h3 = sfPrune[slice * 2048 + flip];
  const hmax = h1 > h2 ? (h1 > h3 ? h1 : h3) : (h2 > h3 ? h2 : h3);
  if (depth + hmax > d1) return false;
  const ch = candH1[depth];
  const cm = candM1[depth];
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && OPP[f] === prevFace && prevFace > f) continue;
    const ntw = twistMove[twist * 18 + m];
    const nfl = flipMove[flip * 18 + m];
    const nsl = sliceMove[slice * 18 + m];
    const hh1 = tfPrune[ntw * 2048 + nfl];
    const hh2 = stPrune[nsl * 2187 + ntw];
    const hh3 = sfPrune[nsl * 2048 + nfl];
    const hh = hh1 > hh2 ? (hh1 > hh3 ? hh1 : hh3) : (hh2 > hh3 ? hh2 : hh3);
    if (depth + 1 + hh > d1) continue;
    ch[n] = hh;
    cm[n] = m;
    n++;
  }
  orderMoves(ch, cm, n);
  for (let i = 0; i < n; i++) {
    const m = cm[i];
    const f = (m / 3) | 0;
    const ntw = twistMove[twist * 18 + m];
    const nfl = flipMove[flip * 18 + m];
    const nsl = sliceMove[slice * 18 + m];
    applyPermOnly(m);
    path.push(m);
    if (dfs1(depth + 1, d1, d2, ntw, nfl, nsl, f)) return true;
    path.pop();
    unapplyPermOnly(m);
  }
  return false;
}

// Find a solution of length at most maxLen, or null when the node budget
// runs out first. The phase-1 depth d1 runs from low to high; the phase-2
// depth is whatever maxLen leaves.
function solveCube(cube, maxLen, budget) {
  const twist = twistOf(cube.co);
  const flip = flipOf(cube.eo);
  const slice = sliceOf(cube.ep);
  if (twist === 0 && flip === 0 && slice === 0 && permOf(cube.cp, 8) === 0 && permOf(cube.ep, 8) === 0 && permOf(cube.ep.slice(8).map((v) => v - 8), 4) === 0) return [];
  for (let i = 0; i < 8; i++) cpCur[i] = cube.cp[i];
  for (let i = 0; i < 12; i++) epCur[i] = cube.ep[i];
  nodes = 0;
  nodeLimit = budget;
  path = [];
  try {
    for (let d1 = Math.max(0, maxLen - 18); d1 <= Math.min(12, maxLen); d1++) {
      if (dfs1(0, d1, maxLen - d1, twist, flip, slice, -1)) return path.slice();
      // Restart the working arrays: a failed attempt leaves them restored
      // by the undo steps, but re-seed defensively.
      for (let i = 0; i < 8; i++) cpCur[i] = cube.cp[i];
      for (let i = 0; i < 12; i++) epCur[i] = cube.ep[i];
      path = [];
    }
  } catch (e) {
    if (e !== BUDGET) throw e;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Budgets, in nodes. First a solution of at most 22 moves, then attempts to
// shorten it one move at a time. A cube that misses its first budget is
// retried once with a larger one, so every cube is answered. Improvement
// draws on one shared pool across the set, so a hard final set cannot spend
// the whole wall on shortening: first solutions are never gated by the pool.
const FIRST_BUDGET = 4000000;
const IMPROVE_BUDGET = 4000000;
const RETRY_BUDGET = 8000000;
const IMPROVE_POOL = 20000000;
const MAX_IMPROVE_ROUNDS = 6;
let improveNodesUsed = 0;

const DEBUG = process.env.RUBIK_DEBUG === '1';
function solveOne(cube) {
  let best = solveCube(cube, 22, FIRST_BUDGET);
  if (best === null) {
    best = solveCube(cube, 22, RETRY_BUDGET);
  }
  if (best === null) return null;
  let rounds = 0;
  while (best.length > 14 && rounds < MAX_IMPROVE_ROUNDS) {
    const remaining = IMPROVE_POOL - improveNodesUsed;
    if (remaining <= 0) break;
    const shorter = solveCube(cube, best.length - 1, Math.min(IMPROVE_BUDGET, remaining));
    improveNodesUsed += nodes;
    if (shorter === null) break;
    best = shorter;
    rounds++;
  }
  if (DEBUG) console.error(`solved len=${best.length} nodes=${nodes}`);
  return best;
}

// ---------------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruneTables();
for (const id of readdirSync(I).sort()) {
  let moves = null;
  try {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) moves = solveOne(cube);
  } catch {
    moves = null;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(MOVE_NAME).join(' ') + '\n');
}
