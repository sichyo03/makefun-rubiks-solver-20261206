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

// Deep pass: longest solutions first (id ascending on a tie), budgets
// per view handed out in ranked order to solutions still at 18+. Views
// are interleaved across cubes (round-robin) so every long cube gets a
// first view before any cube gets a second — under a tight work cap the
// sequential order spent the whole deep budget on the first cube.
const DEEP_BUDGETS = [3000000, 2000000, 1600000, 1600000, 1600000, 1600000, 1600000];
const ranked = entries
  .filter((e) => e.cube && e.best && e.best.length >= 18)
  .sort((a, b) => b.best.length - a.best.length || (a.id < b.id ? -1 : 1))
  .slice(0, DEEP_BUDGETS.length);
const budgetOf = new Map(ranked.map((e, i) => [e.id, DEEP_BUDGETS[i]]));
const stopped = new Set();
const DEEP_VIEWS = [[1, false], [1, true], [2, false], [2, true], [3, false], [3, true]];
for (const [r, inv] of DEEP_VIEWS) {
  for (const e of ranked) {
    if (stopped.has(e.id) || e.best.length < 18) continue;
    const before = e.best.length;
    e.best = deepenView(e.cube, e.best, r, inv, budgetOf.get(e.id), ctx);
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
