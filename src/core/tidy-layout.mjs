// "Clean up" for the diagram: lays every domain out as a tidy block of rows (parents above their
// subclasses, a line's start above its end), then packs the blocks into a roughly screen-shaped
// grid with the most connected domains next to each other. Classes outside every domain form a
// block of their own. Pure function of the Model; positions are written to `layout`.

import {
  CLASS_W, DOMAIN_HEADER, classHeight, edgePairs,
} from './layout.mjs';

const TIDY_PAD = 30;
const TIDY_GAP_X = 70;
const TIDY_GAP_Y = 80;
const TIDY_BLOCK_GAP = 90;
const TIDY_ROW_LIMIT = 1700;
const snap10 = (v) => Math.round(v / 10) * 10;

// Rows for one group of classes: a class goes below everything that points at it.
function layerClasses(members, links) {
  const index = new Map(members.map((c, i) => [c.iri, i]));
  const out = members.map(() => []);
  for (const [u, v] of links) {
    if (!index.has(u) || !index.has(v) || u === v) continue;
    out[index.get(u)].push(index.get(v));
  }
  // Drop the edges that close a cycle so every class has a well-defined row.
  const state = new Array(members.length).fill(0);
  const dag = members.map(() => []);
  const visit = (u) => {
    state[u] = 1;
    for (const v of out[u]) {
      if (state[v] === 1) continue;
      dag[u].push(v);
      if (state[v] === 0) visit(v);
    }
    state[u] = 2;
  };
  for (let i = 0; i < members.length; i += 1) if (state[i] === 0) visit(i);
  const layer = new Array(members.length).fill(0);
  const indeg = new Array(members.length).fill(0);
  dag.forEach((vs) => vs.forEach((v) => { indeg[v] += 1; }));
  const queue = [];
  indeg.forEach((n, i) => { if (!n) queue.push(i); });
  while (queue.length) {
    const u = queue.shift();
    for (const v of dag[u]) {
      layer[v] = Math.max(layer[v], layer[u] + 1);
      indeg[v] -= 1;
      if (!indeg[v]) queue.push(v);
    }
  }
  const rows = [];
  members.forEach((c, i) => { (rows[layer[i]] = rows[layer[i]] || []).push(i); });
  const neighbours = members.map(() => []);
  for (const [u, vs] of dag.entries()) for (const v of vs) { neighbours[u].push(v); neighbours[v].push(u); }
  // A few sweeps ordering each row by where its neighbours sit, to untangle crossings.
  const pos = new Array(members.length).fill(0);
  rows.forEach((row) => row.forEach((i, k) => { pos[i] = k; }));
  for (let pass = 0; pass < 4; pass += 1) {
    for (const row of pass % 2 ? [...rows].reverse() : rows) {
      const key = (i) => {
        const ns = neighbours[i];
        return ns.length ? ns.reduce((s, n) => s + pos[n], 0) / ns.length : pos[i];
      };
      row.sort((a, b) => key(a) - key(b) || a - b);
      row.forEach((i, k) => { pos[i] = k; });
    }
  }
  return rows.filter(Boolean).map((row) => row.map((i) => members[i]));
}

export function tidyLayout(model) {
  const links = [];
  for (const c of model.classes) for (const parent of c.subClassOf || []) links.push([parent, c.iri]);
  for (const p of model.objectProperties) for (const [d, r] of edgePairs(p)) if (d && r) links.push([d, r]);

  const groups = model.domains.map((d) => ({ domain: d, members: model.classes.filter((c) => c.domainId === d.id) }));
  const strays = model.classes.filter((c) => !model.domains.some((d) => d.id === c.domainId));
  if (strays.length) groups.push({ domain: null, members: strays });

  // Lay out inside each block, with its top left at (0, 0).
  const blocks = groups.map((g) => {
    const rows = layerClasses(g.members, links);
    const rowW = rows.map((row) => row.reduce((s, c) => s + ((c.layout && c.layout.width) || CLASS_W), 0) + (row.length - 1) * TIDY_GAP_X);
    const rowH = rows.map((row) => Math.max(...row.map((c) => classHeight(model, c))));
    const inner = Math.max(CLASS_W, ...rowW, 0);
    const width = Math.max(g.domain ? 330 : 0, inner + 2 * TIDY_PAD);
    const top = g.domain ? DOMAIN_HEADER + TIDY_PAD / 2 : 0;
    let y = top;
    const placed = [];
    rows.forEach((row, ri) => {
      let x = (width - rowW[ri]) / 2;
      for (const c of row) {
        placed.push({ c, x, y });
        x += ((c.layout && c.layout.width) || CLASS_W) + TIDY_GAP_X;
      }
      y += rowH[ri] + TIDY_GAP_Y;
    });
    const height = rows.length ? y - TIDY_GAP_Y + (g.domain ? TIDY_PAD : 0) : (g.domain ? 160 : 0);
    return { ...g, placed, width, height: Math.max(height, g.domain ? 120 : 0) };
  }).filter((b) => b.placed.length || b.domain);

  // Which blocks talk to each other most: those go side by side.
  const ownerOf = new Map();
  blocks.forEach((b, i) => b.members.forEach((c) => ownerOf.set(c.iri, i)));
  const weight = blocks.map(() => blocks.map(() => 0));
  for (const [u, v] of links) {
    const a = ownerOf.get(u);
    const b = ownerOf.get(v);
    if (a !== undefined && b !== undefined && a !== b) { weight[a][b] += 1; weight[b][a] += 1; }
  }
  // The most connected block goes in the middle; each next one joins whichever end of the row it
  // talks to more, so blocks that are linked end up side by side.
  const degree = (i) => weight[i].reduce((n, w) => n + w, 0);
  const order = [];
  const left = new Set(blocks.keys());
  const first = [...left].sort((p, q) => degree(q) - degree(p) || p - q)[0];
  if (first !== undefined) { order.push(first); left.delete(first); }
  while (left.size) {
    let best = null;
    let bestScore = -1;
    for (const i of left) {
      const score = order.reduce((n, j) => n + weight[i][j], 0);
      if (score > bestScore) { best = i; bestScore = score; }
    }
    const toLeft = weight[best][order[0]] > weight[best][order[order.length - 1]];
    if (toLeft) order.unshift(best); else order.push(best);
    left.delete(best);
  }

  // Shelf packing, left to right and wrapping at a screen-like width.
  let x = 20;
  let y = 20;
  let shelfH = 0;
  for (const i of order) {
    const b = blocks[i];
    if (x > 20 && x + b.width > TIDY_ROW_LIMIT) { x = 20; y += shelfH + TIDY_BLOCK_GAP; shelfH = 0; }
    const ox = snap10(x);
    const oy = snap10(y);
    if (b.domain) b.domain.layout = { x: ox, y: oy, width: snap10(b.width), height: snap10(b.height) };
    for (const p of b.placed) {
      const width = (p.c.layout && p.c.layout.width) || CLASS_W;
      p.c.layout = { x: snap10(ox + p.x), y: snap10(oy + p.y), width };
    }
    x += b.width + TIDY_BLOCK_GAP;
    shelfH = Math.max(shelfH, b.height);
  }
  return model;
}
