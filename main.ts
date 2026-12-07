// Entry driver: solve every cube of the set in one run.
//
// Rounds, so no cube starves: first-solution incumbents for all cubes,
// then view improvements for all, then the ordered extra and window
// shortening for all, then a deep rotated pass on the longest solutions
// (budgets handed out in ranked order). All budgets are node counts
// under one shared work cap — no clock reads — so the run is
// deterministic and bounded well inside the 60 s wall.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { movesToString, parseFacelets } from './cube.mjs';
import {
  deepenView, improveOrdered, improveViews, incumbent, initTables,
  makeCtx, shortenWindows,
} from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
const ctx = makeCtx();

const entries = readdirSync(I).sort().map((id) => {
  let cube = null;
  try {
    cube = parseFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  } catch {
    cube = null;
  }
  return { id, cube, best: null };
});

for (const e of entries) {
  if (e.cube) e.best = incumbent(e.cube, ctx);
}
for (const e of entries) {
  if (e.cube && e.best) e.best = improveViews(e.cube, e.best, ctx);
}
for (const e of entries) {
  if (e.cube && e.best) {
    e.best = improveOrdered(e.cube, e.best, ctx);
    e.best = shortenWindows(e.cube, e.best, ctx);
  }
}

// Deep pass: longest solutions first (id ascending on a tie), views
// interleaved across cubes (round-robin) so every long cube gets a
// first view before any cube gets a second — under a tight work cap the
// sequential order spent the whole deep budget on the first cube.
// Tiered since 2026-12-06 pass 1417: the two measured winning views
// (r=1 and the identity r=0, which the old pass never tried) get full
// 2.8M ordered budgets on 20+ solutions first, then a 1.4M sweep over
// all eight views for 18+. All deep solves stop at the first shorter
// solution (first=true) so early wins cost less than the full budget.
// Funded by WORK_CAP 220M -> 260M (solver.mjs); view budgets unchanged
// (trimming them to 1.5M lost a practice move in the same probe).
const DEEP_STEPS = [
  { r: 1, inv: false, nodes: 1200000, minLen: 20 },
  { r: 0, inv: false, nodes: 1200000, minLen: 20 },
  { r: 0, inv: false, nodes: 600000, minLen: 18 },
  { r: 1, inv: false, nodes: 600000, minLen: 18 },
  { r: 0, inv: true, nodes: 600000, minLen: 18 },
  { r: 1, inv: true, nodes: 600000, minLen: 18 },
  { r: 2, inv: false, nodes: 600000, minLen: 18 },
  { r: 2, inv: true, nodes: 600000, minLen: 18 },
  { r: 3, inv: false, nodes: 600000, minLen: 18 },
  { r: 3, inv: true, nodes: 600000, minLen: 18 },
];
const ranked = entries
  .filter((e) => e.cube && e.best && e.best.length >= 18)
  .sort((a, b) => b.best.length - a.best.length || (a.id < b.id ? -1 : 1))
  .slice(0, 7);
const stopped = new Set();
for (const step of DEEP_STEPS) {
  for (const e of ranked) {
    if (stopped.has(e.id) || e.best.length < step.minLen) continue;
    const before = e.best.length;
    e.best = deepenView(e.cube, e.best, step.r, step.inv, step.nodes, ctx, true);
    if (e.best.length < before) {
      e.best = shortenWindows(e.cube, e.best, ctx);
      if (before - e.best.length >= 2) stopped.add(e.id);
    }
  }
}

for (const e of entries) {
  mkdirSync(join(O, e.id), { recursive: true });
  writeFileSync(join(O, e.id, 'solution.txt'), e.best ? movesToString(e.best) + '\n' : '\n');
}
