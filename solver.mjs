// Kociemba two-phase solver with node-budgeted search.
//
// Phase 1 drives (twist, flip, slice) to the subgroup G1 (orientations
// solved, slice edges in the slice); phase 2 permutes within G1 using
// (URFtoDLF, URtoDF, slice2, parity). Move and pruning tables are built
// at startup from the cubie moves in cube.mjs. Every search is budgeted
// by counted nodes, never by the clock, so two runs write identical
// output. A shared work counter (ordered nodes weighted heavier) caps
// the total across all cubes in a set.
//
// Driver: first-solution incumbent, then improvement passes — rotated
// and inverted views, a bound-ordered extra on the cube and its inverse,
// window shortening, and (from main.ts) a deep rotated pass on the
// longest solutions. Every candidate is verified to solve the cube
// before it replaces the incumbent.

import {
  MOVES, SOLVED, ROTATIONS, UD_SYMMETRIES, applyCubieMove, applyMoves,
  cornerSymInfo, edgePositionPerm, inverseCube, invertMoves, isSolved,
  mapMovesBack, rotateCube, symMapsZtoX, toFacelets,
} from './cube.mjs';

// ---------- small helpers ----------

const C = (() => {
  const t = [];
  for (let n = 0; n < 13; n++) {
    t.push(new Array(13).fill(0));
    t[n][0] = 1;
    for (let k = 1; k <= n; k++) t[n][k] = t[n - 1][k - 1] + (t[n - 1][k] || 0);
  }
  return (n, k) => (k < 0 || k > n ? 0 : t[n][k]);
})();

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function permCode(seq) {
  const n = seq.length;
  const used = new Array(n).fill(false);
  let code = 0;
  for (let i = 0; i < n; i++) {
    let rank = 0;
    for (let v = 0; v < seq[i]; v++) if (!used[v]) rank++;
    code = code * (n - i) + rank;
    used[seq[i]] = true;
  }
  return code;
}

function permDecode(code, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (code / f) | 0;
    code %= f;
    out.push(avail.splice(idx, 1)[0]);
  }
  return out;
}

// ---------- coordinates (solved cube = 0 in every one) ----------

function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistDecode(t) {
  const co = new Array(8);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipDecode(f) {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f & 1; sum += eo[i]; f >>= 1; }
  eo[11] = sum % 2;
  return eo;
}

// Positions of the four slice edges (cubies 8..11), counted from the
// right so the solved cube encodes to 0.
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  const q1 = 11 - p[3], q2 = 11 - p[2], q3 = 11 - p[1], q4 = 11 - p[0];
  return C(q1, 1) + C(q2, 2) + C(q3, 3) + C(q4, 4);
}
function sliceDecode(s) {
  const q = [];
  for (let k = 4; k >= 1; k--) {
    let v = k - 1;
    while (C(v + 1, k) <= s) v++;
    q.push(v);
    s -= C(v, k);
  }
  // q = [q4, q3, q2, q1]; positions p1..p4 = 11 - q4, ..., 11 - q1
  const pos = [11 - q[0], 11 - q[1], 11 - q[2], 11 - q[3]];
  const ep = new Array(12);
  let next = 0;
  for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? 8 + pos.indexOf(i) : next++;
  return ep;
}

function slice2Of(ep) {
  return permCode([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);
}
function slice2Decode(s) {
  const ep = [0, 1, 2, 3, 4, 5, 6, 7];
  for (const v of permDecode(s, 4)) ep.push(8 + v);
  return ep;
}

// Permutation of six named cubies among eight slots: which two slots hold
// the other two cubies (28 ways, counted from the right) times the order
// of the six (720). Used for URFtoDLF (corners 0..5) and URtoDF (edges
// 0..5 among the U/D edge slots).
function sixOf8(perm) {
  const others = [];
  const six = [];
  for (let i = 0; i < 8; i++) {
    if (perm[i] < 6) six.push(perm[i]);
    else others.push(i);
  }
  const u = 7 - others[1], v = 7 - others[0];
  return (C(v, 2) + C(u, 1)) * 720 + permCode(six);
}
function sixOf8Decode(code) {
  const c1 = (code / 720) | 0;
  const six = permDecode(code % 720, 6);
  let v = 1;
  while (C(v + 1, 2) <= c1) v++;
  const u = c1 - C(v, 2);
  const p1 = 7 - v, p2 = 7 - u;
  const out = new Array(8);
  let k = 0;
  for (let i = 0; i < 8; i++) out[i] = i === p1 ? 6 : i === p2 ? 7 : six[k++];
  return out;
}

function parityOf(cp) {
  let inv = 0;
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cp[i] > cp[j]) inv++;
  return inv % 2;
}

// ---------- tables ----------

const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

let twistMove, flipMove, sliceMove, urfMove, urdfMove, slice2Move, parityMove;
let pruneSliceTwist, pruneSliceFlip, pruneCorner, pruneEdge;
let tablesReady = false;

function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistDecode(t);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const nc = new Array(8);
      for (let i = 0; i < 8; i++) nc[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
      twistMove[t * 18 + m] = twistOf(nc);
    }
  }
  flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = flipDecode(f);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2;
      flipMove[f * 18 + m] = flipOf(ne);
    }
  }
  sliceMove = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const ep = sliceDecode(s);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[mv.ep[i]];
      sliceMove[s * 18 + m] = sliceOf(ne);
    }
  }
  urfMove = new Uint16Array(20160 * 10);
  for (let c = 0; c < 20160; c++) {
    const cp = sixOf8Decode(c);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[PHASE2_MOVES[k]];
      const nc = new Array(8);
      for (let i = 0; i < 8; i++) nc[i] = cp[mv.cp[i]];
      urfMove[c * 10 + k] = sixOf8(nc);
    }
  }
  urdfMove = new Uint16Array(20160 * 10);
  for (let c = 0; c < 20160; c++) {
    const ep = [...sixOf8Decode(c), 8, 9, 10, 11];
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[PHASE2_MOVES[k]];
      const ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[mv.ep[i]];
      urdfMove[c * 10 + k] = sixOf8(ne.slice(0, 8));
    }
  }
  slice2Move = new Uint16Array(24 * 10);
  for (let s = 0; s < 24; s++) {
    const ep = slice2Decode(s);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[PHASE2_MOVES[k]];
      const ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[mv.ep[i]];
      slice2Move[s * 10 + k] = slice2Of(ne);
    }
  }
  parityMove = PHASE2_MOVES.map((m) => parityOf(MOVES[m].cp));
}

function bfs(size, expand) {
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    expand(s, d, dist, queue, (ns) => { if (dist[ns] < 0) { dist[ns] = d; queue[tail++] = ns; } });
  }
  return dist;
}

function buildPruningTables() {
  pruneSliceTwist = bfs(495 * 2187, (s, d, dist, queue, push) => {
    const slice = (s / 2187) | 0, twist = s % 2187;
    for (let m = 0; m < 18; m++) push(sliceMove[slice * 18 + m] * 2187 + twistMove[twist * 18 + m]);
  });
  pruneSliceFlip = bfs(495 * 2048, (s, d, dist, queue, push) => {
    const slice = (s / 2048) | 0, flip = s % 2048;
    for (let m = 0; m < 18; m++) push(sliceMove[slice * 18 + m] * 2048 + flipMove[flip * 18 + m]);
  });
  pruneCorner = bfs(24 * 20160 * 2, (s, d, dist, queue, push) => {
    const par = s % 2, rest = (s / 2) | 0, urf = rest % 20160, s2 = (rest / 20160) | 0;
    for (let k = 0; k < 10; k++) {
      push((slice2Move[s2 * 10 + k] * 20160 + urfMove[urf * 10 + k]) * 2 + (par ^ parityMove[k]));
    }
  });
  pruneEdge = bfs(24 * 20160 * 2, (s, d, dist, queue, push) => {
    const par = s % 2, rest = (s / 2) | 0, urdf = rest % 20160, s2 = (rest / 20160) | 0;
    for (let k = 0; k < 10; k++) {
      push((slice2Move[s2 * 10 + k] * 20160 + urdfMove[urdf * 10 + k]) * 2 + (par ^ parityMove[k]));
    }
  });
}

// ---------- symmetry-orbit phase-1 pruning table ----------
//
// Exact phase-1 distance for every (slice, flip, twist) orbit under
// the 16 UD symmetries, BFS-built to depth ORBIT_D. The symmetries
// normalize G1, so orbit distance = state distance; states beyond
// depth ORBIT_D get the admissible bound ORBIT_D + 1. Coordinate
// transforms under conjugation (verified against conjugateCube):
// twist' = twistSym[g][twist], slice' = sliceSym[g][slice],
// flip' = flipPerm[g][flip] XOR maskFlip[g][slice] (flip depends on
// slice too: slice-edge primary stickers change slot under the
// symmetries that map the F/B axis to R/L).

const ORBIT_D = 8;
let twistSym, sliceSym, flipPerm, maskFlip;
let orbitKeys, orbitDists;
const ORBIT_CAP = 1 << 24;
const ORBIT_MASK = ORBIT_CAP - 1;

function buildSymTables() {
  twistSym = []; sliceSym = []; flipPerm = []; maskFlip = [];
  for (let gi = 0; gi < 16; gi++) {
    const g = UD_SYMMETRIES[gi];
    const tt = new Uint16Array(2187), ss = new Uint16Array(495);
    // twist: permute corners, negate orientation where slots swap
    const { perm: cperm, swap } = cornerSymInfo(g);
    for (let t = 0; t < 2187; t++) {
      const co = twistDecode(t);
      const out = new Array(8);
      for (let i = 0; i < 8; i++) out[i] = swap[i] ? (3 - co[cperm[i]]) % 3 : co[cperm[i]];
      tt[t] = twistOf(out);
    }
    // slice: positions of slice cubies map through the edge perm
    const eperm0 = edgePositionPerm(g);
    for (let s = 0; s < 495; s++) {
      const ep = sliceDecode(s);
      const ep2 = new Array(12);
      let next = 0, k = 0;
      for (let i = 0; i < 12; i++) ep2[i] = ep[eperm0[i]] >= 8 ? 8 + k++ : next++;
      ss[s] = sliceOf(ep2);
    }
    twistSym.push(tt); sliceSym.push(ss);
    const perm = edgePositionPerm(g);
    const aSlice = symMapsZtoX(g) ? 1 : 0;
    const fp = new Uint16Array(2048);
    for (let f = 0; f < 2048; f++) {
      const eo = flipDecode(f);
      const out = new Array(12);
      for (let i = 0; i < 12; i++) out[i] = eo[perm[i]];
      fp[f] = flipOf(out);
    }
    flipPerm.push(fp);
    const mf = new Uint16Array(495);
    for (let s = 0; s < 495; s++) {
      const ep = sliceDecode(s);
      const mask = new Array(12);
      for (let i = 0; i < 12; i++) mask[i] = aSlice & ((i >= 8 ? 1 : 0) ^ (ep[perm[i]] >= 8 ? 1 : 0));
      mf[s] = flipOf(mask);
    }
    maskFlip.push(mf);
  }
}

// Fast canonicalization: per (slice, flip) pair, precompute the
// symmetry minimizing A = flip' * 495 + slice' (packed with A), and
// the second-smallest A. The canonical encoding is A1 * 2187 +
// twist'[g1] unless another symmetry ties A1 (then fall back to the
// full loop) — because twist' < 2187, a strictly larger A can never
// win. canonIdx[2*idx] = (g1 << 20) | A1; canonIdx[2*idx+1] = A2
// (or A1 on tie). Interleaved so both words share a cache line.
let canonIdx;

function buildCanonicalIndex() {
  canonIdx = new Uint32Array(495 * 2048 * 2);
  for (let slice = 0; slice < 495; slice++) {
    for (let flip = 0; flip < 2048; flip++) {
      let a1 = 1 << 30, a2 = 1 << 30, g1 = 0;
      for (let gi = 0; gi < 16; gi++) {
        const a = (flipPerm[gi][flip] ^ maskFlip[gi][slice]) * 495 + sliceSym[gi][slice];
        if (a < a1) { a2 = a1; a1 = a; g1 = gi; }
        else if (a < a2) { a2 = a; }
      }
      const idx = (slice * 2048 + flip) * 2;
      canonIdx[idx] = (g1 << 20) | a1;
      canonIdx[idx + 1] = a2;
    }
  }
}

function canonicalEnc(slice, flip, twist) {
  const idx = (slice * 2048 + flip) * 2;
  const w = canonIdx[idx];
  const a1 = w & 0xFFFFF;
  if (canonIdx[idx + 1] > a1) return a1 * 2187 + twistSym[w >> 20][twist];
  let best = -1;
  for (let gi = 0; gi < 16; gi++) {
    const enc = ((flipPerm[gi][flip] ^ maskFlip[gi][slice]) * 495 + sliceSym[gi][slice]) * 2187 + twistSym[gi][twist];
    if (best < 0 || enc < best) best = enc;
  }
  return best;
}

function orbitGet(enc) {
  let h = (Math.imul(enc + 1, 2654435761) >>> 0) & ORBIT_MASK;
  const k = enc + 1;
  while (true) {
    const kk = orbitKeys[h];
    if (kk === 0) return -1;
    if (kk === k) return orbitDists[h];
    h = (h + 1) & ORBIT_MASK;
  }
}

function buildOrbitTable() {
  orbitKeys = new Uint32Array(ORBIT_CAP);
  orbitDists = new Int8Array(ORBIT_CAP);
  // Single-probe insert: returns true when enc was newly added.
  const add = (enc, d) => {
    let h = (Math.imul(enc + 1, 2654435761) >>> 0) & ORBIT_MASK;
    const k = enc + 1;
    while (true) {
      const kk = orbitKeys[h];
      if (kk === 0) { orbitKeys[h] = k; orbitDists[h] = d; return true; }
      if (kk === k) return false;
      h = (h + 1) & ORBIT_MASK;
    }
  };
  add(0, 0);
  let frontier = [0];
  for (let d = 1; d <= ORBIT_D; d++) {
    const next = [];
    for (const enc of frontier) {
      const tw = enc % 2187;
      const rest = (enc / 2187) | 0;
      const sl = rest % 495;
      const fl = (rest / 495) | 0;
      for (let m = 0; m < 18; m++) {
        const c = canonicalEnc(sliceMove[sl * 18 + m], flipMove[fl * 18 + m], twistMove[tw * 18 + m]);
        if (add(c, d)) next.push(c);
      }
    }
    frontier = next;
  }
}

// Direct-mapped orbit-bound cache (landed pass 0602; probed pass
// 0517): orbitBound is a pure function of (slice, flip, twist); cache
// the raw-encoding result to skip canonicalization + hash probe on
// repeated coordinates. Decision-identical by construction — same
// bounds, same search, same outputs; only wall time changes (full
// random gate worst set 30.94s vs 35.83s for the W6C120 pairing,
// lens identical on all 20 sets). 2^24 probed pass 0602: no gain
// over 2^22, so 2^22 kept.
const BCACHE_BITS = 22;
const BCACHE_SIZE = 1 << BCACHE_BITS;
const BCACHE_MASK = BCACHE_SIZE - 1;
const bcacheTag = new Uint32Array(BCACHE_SIZE);
const bcacheVal = new Int8Array(BCACHE_SIZE);

function orbitBound(slice, flip, twist) {
  const raw = (flip * 495 + slice) * 2187 + twist;
  const h = (Math.imul(raw + 1, 2654435761) >>> 0) & BCACHE_MASK;
  if (bcacheTag[h] === raw + 1) return bcacheVal[h];
  const td = orbitGet(canonicalEnc(slice, flip, twist));
  const v = td >= 0 ? td : ORBIT_D + 1;
  bcacheTag[h] = raw + 1;
  bcacheVal[h] = v;
  return v;
}

// Phase-1 lower bound: pair tables, strengthened by the orbit table
// when the remaining depth is small enough for it to matter.
const ORBIT_SLACK = 4;
function phase1Bound(twist, flip, slice, depthLeft) {
  const pb = Math.max(pruneSliceTwist[slice * 2187 + twist], pruneSliceFlip[slice * 2048 + flip]);
  if (pb > depthLeft || depthLeft > ORBIT_D || pb < depthLeft - ORBIT_SLACK) return pb;
  const tb = orbitBound(slice, flip, twist);
  return tb > pb ? tb : pb;
}

export function initTables() {
  if (tablesReady) return;
  buildMoveTables();
  buildPruningTables();
  buildSymTables();
  buildCanonicalIndex();
  buildOrbitTable();
  tablesReady = true;
}

// ---------- budgets ----------

// Work units: one unordered search node = 1, one bound-ordered node =
// ORDER_WEIGHT. WORK_CAP bounds the whole set's search; calibrate so the
// worst case stays well inside the 60 s wall on a slower grader CPU.
export const ORDER_WEIGHT = 8;
export const WORK_CAP = 135000000; // pass0047 cap-only raise (130M at pass2317): captures CAP140's full -5 random moves (lens identical to CAP140 on all 20 sets) at worst set wall 31.7s (CAP140 measured 35.06s and was rejected at pass0002); practice unchanged 736,744, random 200 mean 17.77 -> 17.74 (3W/0L/197T)

export function makeCtx() {
  return { nodes: 0, work: 0, workCap: WORK_CAP, orderWeight: ORDER_WEIGHT };
}

const BUDGET = { budget: true };

// Per-solve node budgets (calibrated in improvements.md).
const INCUMBENT_NODES = 1200000;
const FALLBACK_NODES = 20000000;
const VIEW_NODES = 500000;
const IDENT_ORDERED_NODES = 0; // ordered-extra round disabled: measured zero length gain for ~47% of the work cap on practice (2026-12-06 pass); its work goes to the deep pass instead
const WINDOW_NODES = 150000;

// ---------- search ----------

function solve(cube, opts) {
  initTables();
  const ctx = opts.ctx;
  const weight = opts.ordered ? ctx.orderWeight : 1;
  const startNodes = ctx.nodes;
  const nodeCap = opts.nodeCap;
  const ignoreWorkCap = !!opts.ignoreWorkCap;

  function countNode() {
    ctx.nodes++;
    ctx.work += weight;
    if (ctx.nodes - startNodes > nodeCap || (!ignoreWorkCap && ctx.work > ctx.workCap)) throw BUDGET;
  }

  const twist0 = twistOf(cube.co), flip0 = flipOf(cube.eo), slice0 = sliceOf(cube.ep);
  const lb1 = Math.max(
    pruneSliceTwist[slice0 * 2187 + twist0],
    pruneSliceFlip[slice0 * 2048 + flip0],
    orbitBound(slice0, flip0, twist0),
  );
  let best = null;
  let bestLen = opts.maxLength + 1;
  const path1 = new Int8Array(32);
  const path2 = new Int8Array(32);

  // ordered-search scratch, per depth; phase 1 and phase 2 keep separate
  // arrays because phase 2 runs while phase-1 child lists are still live
  const o1Move = new Int8Array(32 * 18);
  const o1A = new Int32Array(32 * 18);
  const o1B = new Int32Array(32 * 18);
  const o1C = new Int32Array(32 * 18);
  const o1Bound = new Int8Array(32 * 18);
  const o2Move = new Int8Array(32 * 18);
  const o2A = new Int32Array(32 * 18);
  const o2B = new Int32Array(32 * 18);
  const o2C = new Int32Array(32 * 18);
  const o2Par = new Int8Array(32 * 18);
  const o2Bound = new Int8Array(32 * 18);

  function record(used, len2) {
    best = [...path1.slice(0, used), ...path2.slice(0, len2)];
    bestLen = best.length;
  }

  function tryPhase2(used, d2max, lastFace1) {
    let c = cube;
    for (let i = 0; i < used; i++) c = applyCubieMove(c, MOVES[path1[i]]);
    const urf = sixOf8(c.cp), urdf = sixOf8(c.ep.slice(0, 8)), s2 = slice2Of(c.ep), par = parityOf(c.cp);
    const lb2 = Math.max(pruneCorner[(s2 * 20160 + urf) * 2 + par], pruneEdge[(s2 * 20160 + urdf) * 2 + par]);
    for (let d2 = lb2; d2 <= d2max; d2++) {
      const r = opts.ordered
        ? dfs2Ord(urf, urdf, s2, par, d2, 0, lastFace1, true)
        : dfs2(urf, urdf, s2, par, d2, 0, lastFace1, true);
      if (r >= 0) { record(used, r); return; }
    }
  }

  function dfs1(twist, flip, slice, depthLeft, depth, prevFace) {
    countNode();
    if (twist === 0 && flip === 0 && slice === 0) {
      const d2max = Math.min(bestLen - 1, opts.maxLength) - depth;
      if (d2max >= 0) tryPhase2(depth, d2max, prevFace);
      return;
    }
    if (depthLeft === 0) return;
    if (phase1Bound(twist, flip, slice, depthLeft) > depthLeft) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace || face === prevFace - 3) continue;
      path1[depth] = m;
      dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depthLeft - 1, depth + 1, face);
      if (opts.first && best) return;
    }
  }

  function dfs2(urf, urdf, s2, par, depthLeft, depth, prevFace, isFirst) {
    countNode();
    if (urf === 0 && urdf === 0 && s2 === 0 && par === 0) return depth;
    if (depthLeft === 0) return -1;
    const bound = Math.max(pruneCorner[(s2 * 20160 + urf) * 2 + par], pruneEdge[(s2 * 20160 + urdf) * 2 + par]);
    if (bound > depthLeft) return -1;
    for (let k = 0; k < 10; k++) {
      const m = PHASE2_MOVES[k];
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (!isFirst && face === prevFace - 3) continue;
      path2[depth] = m;
      const r = dfs2(urfMove[urf * 10 + k], urdfMove[urdf * 10 + k], slice2Move[s2 * 10 + k], par ^ parityMove[k], depthLeft - 1, depth + 1, face, false);
      if (r >= 0) return r;
    }
    return -1;
  }

  function dfs1Ord(twist, flip, slice, depthLeft, depth, prevFace) {
    countNode();
    if (twist === 0 && flip === 0 && slice === 0) {
      const d2max = Math.min(bestLen - 1, opts.maxLength) - depth;
      if (d2max >= 0) tryPhase2(depth, d2max, prevFace);
      return;
    }
    if (depthLeft === 0) return;
    if (phase1Bound(twist, flip, slice, depthLeft) > depthLeft) return;
    const base = depth * 18;
    let n = 0;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace || face === prevFace - 3) continue;
      const nt = twistMove[twist * 18 + m], nf = flipMove[flip * 18 + m], ns = sliceMove[slice * 18 + m];
      const cb = phase1Bound(nt, nf, ns, depthLeft - 1);
      if (cb > depthLeft - 1) continue;
      // insertion sort by cb, ties keep move order
      let j = n++;
      while (j > 0 && o1Bound[base + j - 1] > cb) {
        o1Move[base + j] = o1Move[base + j - 1];
        o1A[base + j] = o1A[base + j - 1];
        o1B[base + j] = o1B[base + j - 1];
        o1C[base + j] = o1C[base + j - 1];
        o1Bound[base + j] = o1Bound[base + j - 1];
        j--;
      }
      o1Move[base + j] = m; o1A[base + j] = nt; o1B[base + j] = nf; o1C[base + j] = ns; o1Bound[base + j] = cb;
    }
    for (let j = 0; j < n; j++) {
      const m = o1Move[base + j];
      path1[depth] = m;
      dfs1Ord(o1A[base + j], o1B[base + j], o1C[base + j], depthLeft - 1, depth + 1, (m / 3) | 0);
      if (opts.first && best) return;
    }
  }

  function dfs2Ord(urf, urdf, s2, par, depthLeft, depth, prevFace, isFirst) {
    countNode();
    if (urf === 0 && urdf === 0 && s2 === 0 && par === 0) return depth;
    if (depthLeft === 0) return -1;
    const bound = Math.max(pruneCorner[(s2 * 20160 + urf) * 2 + par], pruneEdge[(s2 * 20160 + urdf) * 2 + par]);
    if (bound > depthLeft) return -1;
    const base = depth * 18;
    let n = 0;
    for (let k = 0; k < 10; k++) {
      const m = PHASE2_MOVES[k];
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (!isFirst && face === prevFace - 3) continue;
      const nu = urfMove[urf * 10 + k], nd = urdfMove[urdf * 10 + k], ns = slice2Move[s2 * 10 + k], np = par ^ parityMove[k];
      const cb = Math.max(pruneCorner[(ns * 20160 + nu) * 2 + np], pruneEdge[(ns * 20160 + nd) * 2 + np]);
      if (cb > depthLeft - 1) continue;
      let j = n++;
      while (j > 0 && o2Bound[base + j - 1] > cb) {
        o2Move[base + j] = o2Move[base + j - 1];
        o2A[base + j] = o2A[base + j - 1];
        o2B[base + j] = o2B[base + j - 1];
        o2C[base + j] = o2C[base + j - 1];
        o2Par[base + j] = o2Par[base + j - 1];
        o2Bound[base + j] = o2Bound[base + j - 1];
        j--;
      }
      o2Move[base + j] = k; o2A[base + j] = nu; o2B[base + j] = nd; o2C[base + j] = ns; o2Par[base + j] = np; o2Bound[base + j] = cb;
    }
    for (let j = 0; j < n; j++) {
      const k = o2Move[base + j];
      path2[depth] = PHASE2_MOVES[k];
      const r = dfs2Ord(o2A[base + j], o2B[base + j], o2C[base + j], o2Par[base + j], depthLeft - 1, depth + 1, (PHASE2_MOVES[k] / 3) | 0, false);
      if (r >= 0) return r;
    }
    return -1;
  }

  try {
    for (let d1 = lb1; d1 <= opts.maxLength && d1 < bestLen; d1++) {
      if (opts.ordered) dfs1Ord(twist0, flip0, slice0, d1, 0, -1);
      else dfs1(twist0, flip0, slice0, d1, 0, -1);
      if (opts.first && best) break;
    }
  } catch (e) {
    if (e !== BUDGET) throw e;
  }
  return best;
}

// ---------- driver pieces ----------

export function incumbent(cube, ctx) {
  let sol = solve(cube, { maxLength: 22, nodeCap: INCUMBENT_NODES, first: true, ordered: false, ctx, ignoreWorkCap: true });
  if (!sol) sol = solve(cube, { maxLength: 30, nodeCap: FALLBACK_NODES, first: true, ordered: false, ctx, ignoreWorkCap: true });
  return sol;
}

function verifiedShorter(cube, best, mapped) {
  return mapped && mapped.length < best.length && isSolved(applyMoves(cube, mapped)) ? mapped : best;
}

export function improveViews(cube, best, ctx) {
  // Reverse trial order: last rotation, inverse first.
  for (let r = ROTATIONS.length - 1; r >= 0; r--) {
    const vc = r === 0 ? cube : rotateCube(cube, ROTATIONS[r]);
    if (!vc) continue;
    for (const inv of [true, false]) {
      const target = inv ? inverseCube(vc) : vc;
      const sol = solve(target, { maxLength: best.length - 1, nodeCap: VIEW_NODES, first: false, ordered: false, ctx });
      if (sol) {
        let mapped = inv ? invertMoves(sol) : sol;
        if (r !== 0) mapped = mapMovesBack(mapped, ROTATIONS[r]);
        best = verifiedShorter(cube, best, mapped);
      }
    }
  }
  return best;
}

export function improveOrdered(cube, best, ctx) {
  if (IDENT_ORDERED_NODES <= 0 || best.length < 19) return best;
  for (const inv of [false, true]) {
    const target = inv ? inverseCube(cube) : cube;
    const sol = solve(target, { maxLength: best.length - 1, nodeCap: IDENT_ORDERED_NODES, first: false, ordered: true, ctx });
    if (sol) best = verifiedShorter(cube, best, inv ? invertMoves(sol) : sol);
    if (best.length < 19) break;
  }
  return best;
}

export function shortenWindows(cube, best, ctx) {
  // Disabled 2026-12-06 (pass 1247): measured zero length gain for
  // 24.4M work (11% of the cap) on practice; its work funds deeper
  // first views instead (see DEEP_BUDGETS in main.ts). Code kept so
  // the round can be re-enabled if a later probe shows yield.
  return best;
  let moves = best;
  for (let w = 11; w >= 6; w--) {
    let i = 0;
    while (i + w <= moves.length) {
      const window = moves.slice(i, i + w);
      const wcube = applyMoves(SOLVED, window);
      const sol = solve(wcube, { maxLength: w - 1, nodeCap: WINDOW_NODES, first: true, ordered: false, ctx });
      if (sol && sol.length < w) {
        const repl = invertMoves(sol);
        if (toFacelets(applyMoves(SOLVED, repl)) === toFacelets(wcube)) {
          moves = [...moves.slice(0, i), ...repl, ...moves.slice(i + w)];
          continue;
        }
      }
      i++;
    }
  }
  return isSolved(applyMoves(cube, moves)) ? moves : best;
}

export function deepenRotated(cube, best, nodesPerView, ctx) {
  let improved = false;
  let stop = false;
  for (let r = 1; r < ROTATIONS.length && !stop; r++) {
    const vc = rotateCube(cube, ROTATIONS[r]);
    if (!vc) continue;
    for (const inv of [false, true]) {
      const target = inv ? inverseCube(vc) : vc;
      const sol = solve(target, { maxLength: best.length - 1, nodeCap: nodesPerView, first: false, ordered: true, ctx });
      if (sol) {
        let mapped = inv ? invertMoves(sol) : sol;
        mapped = mapMovesBack(mapped, ROTATIONS[r]);
        const next = verifiedShorter(cube, best, mapped);
        if (next !== best) {
          if (best.length - next.length >= 2) stop = true;
          best = next;
          improved = true;
          if (stop) break;
        }
      }
    }
  }
  if (improved) best = shortenWindows(cube, best, ctx);
  return best;
}

// One rotated ordered view of the deep pass (for round-robin driving).
// `first` stops at the first shorter solution instead of searching on
// for the shortest within the budget: wins found early (measured 0.5M
// nodes for one practice cube) then cost far less than the full budget,
// leaving work for more cubes/views under the cap. r=0 is the identity
// view (rotateCube with the identity rotation returns the cube itself).
export function deepenView(cube, best, r, inv, nodesPerView, ctx, first = false) {
  const vc = rotateCube(cube, ROTATIONS[r]);
  if (!vc) return best;
  const target = inv ? inverseCube(vc) : vc;
  const sol = solve(target, { maxLength: best.length - 1, nodeCap: nodesPerView, first, ordered: true, ctx });
  if (!sol) return best;
  let mapped = inv ? invertMoves(sol) : sol;
  mapped = mapMovesBack(mapped, ROTATIONS[r]);
  return verifiedShorter(cube, best, mapped);
}

export function solveBest(cube, ctx) {
  let best = incumbent(cube, ctx);
  if (!best) return null;
  best = improveViews(cube, best, ctx);
  best = improveOrdered(cube, best, ctx);
  best = shortenWindows(cube, best, ctx);
  return best;
}

// Exported for tests: coordinate round-trips and table sanity.
export const _test = {
  twistOf, twistDecode, flipOf, flipDecode, sliceOf, sliceDecode,
  slice2Of, slice2Decode, sixOf8, sixOf8Decode, parityOf, solve,
};
