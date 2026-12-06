// Cube model for the make.fun Rubik's Cube solver entry.
//
// Everything here is derived from 3D geometry: each facelet has a cubie
// position (x, y, z) and an outward normal; a face turn rotates one layer
// by a quarter turn about the face axis. Cubie permutations, orientation
// deltas and whole-cube rotations all follow from that one picture.
//
// Conventions (the competition's): the facelet string lists faces
// U, R, F, D, L, B, nine facelets each, row by row as the face is seen
// from outside (U up for the side faces, F at the bottom of U's picture
// and at the top of D's). Corners are numbered URF, UFL, ULB, UBR, DFR,
// DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
// A move number is face * 3 + power (power 0 = quarter turn clockwise as
// seen looking at the face, 1 = half, 2 = counter-clockwise quarter).

export const FACES = 'URFDLB';

// Outward normal of each face, in FACES order.
const NORMAL = [
  [0, 1, 0], // U
  [1, 0, 0], // R
  [0, 0, 1], // F
  [0, -1, 0], // D
  [-1, 0, 0], // L
  [0, 0, -1], // B
];

// (row, col) inside a face picture -> cubie coordinates. Row 0 is the top
// of the picture, col 0 the left, as the face is seen from outside.
function faceletPos(face, row, col) {
  switch (face) {
    case 0: return [col - 1, 1, row - 1]; // U: F side is the bottom row
    case 1: return [1, 1 - row, 1 - col]; // R: F side is the left column
    case 2: return [col - 1, 1 - row, 1]; // F
    case 3: return [col - 1, -1, 1 - row]; // D: F side is the top row
    case 4: return [-1, 1 - row, col - 1]; // L: B side is the left column
    default: return [1 - col, 1 - row, -1]; // B: R side is the left column
  }
}

// The 54 facelets: position + normal, indexed 9 * face + row * 3 + col.
const FACELETS = [];
for (let face = 0; face < 6; face++) {
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      FACELETS.push({ pos: faceletPos(face, row, col), normal: NORMAL[face], face });
    }
  }
}

const keyOf = (p, n) => p.join(',') + '|' + n.join(',');
const FACELET_INDEX = new Map(FACELETS.map((f, i) => [keyOf(f.pos, f.normal), i]));
const faceletAt = (pos, normal) => FACELET_INDEX.get(keyOf(pos, normal));

// Cubie home positions, in the numbering above.
const CORNER_POS = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
];
const EDGE_POS = [
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
  [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
  [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
];

// Sticker slots of a corner position: the U/D-facing slot first, then the
// two side slots in clockwise order seen from outside the corner (the
// order flips with the corner's handedness, x*y*z).
function cornerSlots([x, y, z]) {
  const ud = faceletAt([x, y, z], [0, y, 0]);
  const xs = faceletAt([x, y, z], [x, 0, 0]);
  const zs = faceletAt([x, y, z], [0, 0, z]);
  return x * y * z > 0 ? [ud, xs, zs] : [ud, zs, xs];
}

// Sticker slots of an edge position: for U/D edges the U/D-facing slot
// first; for slice edges the F/B-facing slot first.
function edgeSlots([x, y, z]) {
  if (y !== 0) {
    const side = x !== 0 ? faceletAt([x, y, z], [x, 0, 0]) : faceletAt([x, y, z], [0, 0, z]);
    return [faceletAt([x, y, z], [0, y, 0]), side];
  }
  return [faceletAt([x, y, z], [0, 0, z]), faceletAt([x, y, z], [x, 0, 0])];
}

const CORNER_SLOTS = CORNER_POS.map(cornerSlots);
const EDGE_SLOTS = EDGE_POS.map(edgeSlots);

// The colours of a cubie, in slot order at its home position.
function cornerColors([x, y, z]) {
  const ud = y > 0 ? 'U' : 'D';
  const xc = x > 0 ? 'R' : 'L';
  const zc = z > 0 ? 'F' : 'B';
  return x * y * z > 0 ? [ud, xc, zc] : [ud, zc, xc];
}
function edgeColors([x, y, z]) {
  if (y !== 0) return [y > 0 ? 'U' : 'D', x !== 0 ? (x > 0 ? 'R' : 'L') : (z > 0 ? 'F' : 'B')];
  return [z > 0 ? 'F' : 'B', x > 0 ? 'R' : 'L'];
}
const CORNER_COLORS = CORNER_POS.map(cornerColors);
const EDGE_COLORS = EDGE_POS.map(edgeColors);

// Quarter-turn layer rotations, clockwise seen from outside the face:
// a -90 degree rotation about the outward normal (right-hand rule).
const LAYER_ROT = [
  ([x, y, z]) => [-z, y, x], // U
  ([x, y, z]) => [x, z, -y], // R
  ([x, y, z]) => [y, -x, z], // F
  ([x, y, z]) => [z, y, -x], // D
  ([x, y, z]) => [x, -z, y], // L
  ([x, y, z]) => [-y, x, z], // B
];

// Facelet permutation of one quarter turn of `face`: sticker at facelet f
// moves to perm[f].
function quarterPerm(face) {
  const rot = LAYER_ROT[face];
  const n = NORMAL[face];
  const perm = new Array(54);
  for (let f = 0; f < 54; f++) {
    const { pos, normal } = FACELETS[f];
    const inLayer = pos[0] * n[0] + pos[1] * n[1] + pos[2] * n[2] === 1;
    perm[f] = inLayer ? faceletAt(rot(pos), rot(normal)) : f;
  }
  return perm;
}

// Cubie move {cp, co, ep, eo} read off a facelet permutation: in the
// solved cube, slot s of corner i holds sticker s of cubie i; wherever
// that sticker lands names the destination slot and the orientation delta.
function cubieMoveFromPerm(perm) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    for (let s = 0; s < 3; s++) {
      const dest = perm[CORNER_SLOTS[i][s]];
      for (let j = 0; j < 8; j++) {
        const ds = CORNER_SLOTS[j].indexOf(dest);
        if (ds >= 0) { cp[j] = i; co[j] = (ds - s + 3) % 3; }
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let s = 0; s < 2; s++) {
      const dest = perm[EDGE_SLOTS[i][s]];
      for (let j = 0; j < 12; j++) {
        const ds = EDGE_SLOTS[j].indexOf(dest);
        if (ds >= 0) { ep[j] = i; eo[j] = (ds - s + 2) % 2; }
      }
    }
  }
  return { cp, co, ep, eo };
}

export const SOLVED = Object.freeze({
  cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});

// Cube `a` after cubie move `m` (a fresh cube; inputs untouched).
export function applyCubieMove(a, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = m.cp[i]; cp[i] = a.cp[f]; co[i] = (a.co[f] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = m.ep[i]; ep[i] = a.ep[f]; eo[i] = (a.eo[f] + m.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves as cubie moves: quarter turns from geometry, half and
// counter-quarter turns by repetition.
export const MOVES = (() => {
  const out = [];
  for (let face = 0; face < 6; face++) {
    const q = cubieMoveFromPerm(quarterPerm(face));
    const h = applyCubieMove(q, q);
    const c = applyCubieMove(h, q);
    out.push(q, h, c);
  }
  return out;
})();

export function applyMoves(cube, moves) {
  let c = cube;
  for (const m of moves) c = applyCubieMove(c, MOVES[m]);
  return c;
}

export function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

export function inverseCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

// Inverse of a move sequence (reverse order, invert each move).
export function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    out.push(((m / 3) | 0) * 3 + (2 - (m % 3)));
  }
  return out;
}

export function toFacelets(c) {
  const out = new Array(54);
  for (let f = 0; f < 6; f++) out[9 * f + 4] = FACES[f];
  for (let i = 0; i < 8; i++) {
    const colors = CORNER_COLORS[c.cp[i]];
    for (let s = 0; s < 3; s++) out[CORNER_SLOTS[i][(s + c.co[i]) % 3]] = colors[s];
  }
  for (let i = 0; i < 12; i++) {
    const colors = EDGE_COLORS[c.ep[i]];
    for (let s = 0; s < 2; s++) out[EDGE_SLOTS[i][(s + c.eo[i]) % 2]] = colors[s];
  }
  return out.join('');
}

const sortedKey = (arr) => [...arr].sort().join('');
const CORNER_BY_COLORS = new Map(CORNER_COLORS.map((c, i) => [sortedKey(c), i]));
const EDGE_BY_COLORS = new Map(EDGE_COLORS.map((c, i) => [sortedKey(c), i]));

// The cube a facelet string names, or null when it names none.
export function parseFacelets(str) {
  if (typeof str !== 'string' || str.length !== 54) return null;
  for (let f = 0; f < 6; f++) if (str[9 * f + 4] !== FACES[f]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_SLOTS[i].map((f) => str[f]);
    const j = CORNER_BY_COLORS.get(sortedKey(cols));
    if (j === undefined || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = cols.indexOf(CORNER_COLORS[j][0]);
  }
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_SLOTS[i].map((f) => str[f]);
    const j = EDGE_BY_COLORS.get(sortedKey(cols));
    if (j === undefined || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = cols[0] === EDGE_COLORS[j][0] ? 0 : 1;
  }
  const cube = { cp, co, ep, eo };
  return toFacelets(cube) === str ? cube : null;
}

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export const movesToString = (moves) => moves.map(moveName).join(' ');

// Whole-cube rotations as signed-permutation maps on (x, y, z). A rotated
// view of a cube: rotate every sticker, then rename colours so the
// centres are standard again. A solution of the rotated cube maps back
// move by move: face g (normal n) becomes the face whose normal the
// rotation sends to n.
export const ROTATIONS = [
  (x, y, z) => [x, y, z], // identity
  (x, y, z) => [x, -z, y], // quarter turn about the R-L axis
  (x, y, z) => [y, -x, z], // quarter turn about the F-B axis
  (x, y, z) => [y, z, x], // third turn about the (1,1,1) diagonal
];

export function rotateCube(cube, rot) {
  const s = toFacelets(cube);
  const out = new Array(54);
  for (let f = 0; f < 54; f++) {
    const { pos, normal } = FACELETS[f];
    out[faceletAt(rot(...pos), rot(...normal))] = s[f];
  }
  // Rename colours: the colour now at face F's centre becomes F.
  const rename = {};
  for (let f = 0; f < 6; f++) rename[out[9 * f + 4]] = FACES[f];
  return parseFacelets(out.map((ch) => rename[ch]).join(''));
}

// The face in the original frame that a rotated-frame face turn acts on.
export function mapFaceBack(face, rot) {
  const n = NORMAL[face];
  for (let g = 0; g < 6; g++) {
    const m = rot(...NORMAL[g]);
    if (m[0] === n[0] && m[1] === n[1] && m[2] === n[2]) return g;
  }
  throw new Error('rotation does not map faces to faces');
}

export function mapMovesBack(moves, rot) {
  return moves.map((m) => mapFaceBack((m / 3) | 0, rot) * 3 + (m % 3));
}

// ---------- UD-axis symmetries and conjugation ----------
//
// The 16 symmetries that keep the U/D axis (y -> +-y, (x,z) dihedral).
// They normalize the phase-1 subgroup G1, so conjugation by any of
// them preserves phase-1 distance. Conjugation is computed at the
// sticker-permutation level (works for reflections too, unlike
// rotateCube/parseFacelets, which assume proper rotations): a state
// is a sticker permutation pi (home facelet -> current facelet), a
// symmetry is a facelet permutation Pg, and the conjugated state is
// Pg^-1 . pi . Pg. Coordinates are read back from the resulting
// colour arrangement by slot logic (no validity round-trip, which
// reflections would fail).

const XZ_MAPS = [
  (x, z) => [x, z],
  (x, z) => [-z, x],
  (x, z) => [-x, -z],
  (x, z) => [z, -x],
  (x, z) => [-x, z],
  (x, z) => [x, -z],
  (x, z) => [z, x],
  (x, z) => [-z, -x],
];

export const UD_SYMMETRIES = (() => {
  const out = [];
  for (const sy of [1, -1]) {
    for (const xz of XZ_MAPS) {
      out.push((x, y, z) => { const [a, b] = xz(x, z); return [a, sy * y, b]; });
    }
  }
  return out;
})();

function faceletPermOf(g) {
  const perm = new Array(54);
  for (let f = 0; f < 54; f++) {
    const { pos, normal } = FACELETS[f];
    perm[f] = faceletAt(g(...pos), g(...normal));
  }
  return perm;
}

// Geometric position permutation for edges under symmetry g:
// perm[i] = index of the edge position that position i maps to.
export function edgePositionPerm(g) {
  const perm = new Array(12);
  for (let i = 0; i < 12; i++) {
    const c = g(...EDGE_POS[i]);
    perm[i] = EDGE_POS.findIndex((p) => p[0] === c[0] && p[1] === c[1] && p[2] === c[2]);
  }
  return perm;
}

// True when g maps the F/B axis to the R/L axis (slice-edge primary
// stickers change slot under conjugation).
export function symMapsZtoX(g) {
  return g(0, 0, 1)[0] !== 0;
}

// Corner position permutation + slot-swap flags under symmetry g:
// perm[i] = geometric image of corner position i; swap[i] = true when
// conjugation exchanges slots 1 and 2 at position i (orientation
// negation). Derived from the facelet permutation.
export function cornerSymInfo(g) {
  const Pg = faceletPermOf(g);
  const perm = new Array(8);
  const swap = new Array(8);
  for (let i = 0; i < 8; i++) {
    const c = g(...CORNER_POS[i]);
    perm[i] = CORNER_POS.findIndex((p) => p[0] === c[0] && p[1] === c[1] && p[2] === c[2]);
    const img = Pg[CORNER_SLOTS[i][1]];
    swap[i] = CORNER_SLOTS[perm[i]].indexOf(img) === 2;
  }
  return { perm, swap };
}
