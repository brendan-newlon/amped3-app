// Geometry for drawing a relationship / subclass line between two classes (or between a
// class and a free point, for a line that isn't attached yet). Pure functions, no DOM.
//
// A line end is either { rect: {x,y,width,height} } or { point: {x,y} }. routing is
// 'orthogonal' (right-angle elbows), 'curved' or 'straight'. When several lines join the same
// pair, `index`/`count` fan them apart.

const SPREAD = 18;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rectOf = (end) => end.rect || { x: end.point.x, y: end.point.y, width: 0, height: 0 };
const center = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

// Where the line from the rect's center toward `target` leaves the rect's border.
function clipToRect(r, target) {
  const c = center(r);
  const dx = target.x - c.x;
  const dy = target.y - c.y;
  if (!dx && !dy) return c;
  const sx = dx ? (r.width / 2) / Math.abs(dx) : Infinity;
  const sy = dy ? (r.height / 2) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

function roundedPath(points, radius) {
  if (points.length < 3) return `M ${points[0].x} ${points[0].y} L ${points[points.length - 1].x} ${points[points.length - 1].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const c = points[i + 1];
    const r = Math.min(radius, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    const ux = Math.sign(b.x - a.x);
    const uy = Math.sign(b.y - a.y);
    const vx = Math.sign(c.x - b.x);
    const vy = Math.sign(c.y - b.y);
    d += ` L ${b.x - ux * r} ${b.y - uy * r} Q ${b.x} ${b.y} ${b.x + vx * r} ${b.y + vy * r}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

const unit = (dx, dy) => {
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
};

export function routeLine({ from, to, routing = 'orthogonal', index = 0, count = 1, ports = null }) {
  if (ports && ports.start && ports.end && from.rect && to.rect && from.rect !== to.rect) return routePorts(ports.start, ports.end, routing);
  const a = rectOf(from);
  const b = rectOf(to);
  const spread = (index - (count - 1) / 2) * SPREAD;

  // A line from a class back to itself loops out of its right side.
  if (from.rect && to.rect && from.rect === to.rect) {
    const x = a.x + a.width;
    const y1 = a.y + Math.min(20, a.height / 3) + spread;
    const y2 = a.y + Math.min(52, (a.height * 2) / 3) + spread;
    const pts = [{ x, y: y1 }, { x: x + 44, y: y1 }, { x: x + 44, y: y2 }, { x, y: y2 }];
    return {
      points: pts, d: roundedPath(pts, 10), start: pts[0], end: pts[3], mid: { x: x + 44, y: (y1 + y2) / 2 },
      endDir: { x: -1, y: 0 },
    };
  }

  const ca = center(a);
  const cb = center(b);

  if (routing === 'straight') {
    const nx = cb.y - ca.y;
    const ny = ca.x - cb.x;
    const n = unit(nx, ny);
    const sa = { x: ca.x + n.x * spread, y: ca.y + n.y * spread };
    const sb = { x: cb.x + n.x * spread, y: cb.y + n.y * spread };
    const start = from.rect ? clipToRect(a, sb) : from.point;
    const end = to.rect ? clipToRect(b, sa) : to.point;
    return {
      points: [start, end], d: `M ${start.x} ${start.y} L ${end.x} ${end.y}`, start, end,
      mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, endDir: unit(end.x - start.x, end.y - start.y),
    };
  }

  const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
  const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  const horizontal = gapX >= gapY;

  let start;
  let end;
  let pts;
  let endDir;
  let startDir;
  if (horizontal) {
    const dir = cb.x >= ca.x ? 1 : -1;
    start = { x: dir > 0 ? a.x + a.width : a.x, y: from.rect ? clamp(ca.y + spread, a.y + 8, a.y + a.height - 8) : a.y };
    end = { x: dir > 0 ? b.x : b.x + b.width, y: to.rect ? clamp(cb.y + spread, b.y + 8, b.y + b.height - 8) : b.y };
    const mx = (start.x + end.x) / 2 + (Math.abs(end.x - start.x) > 40 ? spread : 0);
    pts = start.y === end.y ? [start, end] : [start, { x: mx, y: start.y }, { x: mx, y: end.y }, end];
    startDir = { x: dir, y: 0 };
    endDir = { x: dir, y: 0 };
  } else {
    const dir = cb.y >= ca.y ? 1 : -1;
    start = { x: from.rect ? clamp(ca.x + spread, a.x + 8, a.x + a.width - 8) : a.x, y: dir > 0 ? a.y + a.height : a.y };
    end = { x: to.rect ? clamp(cb.x + spread, b.x + 8, b.x + b.width - 8) : b.x, y: dir > 0 ? b.y : b.y + b.height };
    const my = (start.y + end.y) / 2 + (Math.abs(end.y - start.y) > 40 ? spread : 0);
    pts = start.x === end.x ? [start, end] : [start, { x: start.x, y: my }, { x: end.x, y: my }, end];
    startDir = { x: 0, y: dir };
    endDir = { x: 0, y: dir };
  }

  if (routing === 'curved') {
    const k = Math.max(40, (horizontal ? Math.abs(end.x - start.x) : Math.abs(end.y - start.y)) / 2);
    const c1 = { x: start.x + startDir.x * k, y: start.y + startDir.y * k };
    const c2 = { x: end.x - endDir.x * k, y: end.y - endDir.y * k };
    const t = 0.5;
    const mt = 1 - t;
    const mid = {
      x: mt ** 3 * start.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t ** 3 * end.x,
      y: mt ** 3 * start.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t ** 3 * end.y,
    };
    return {
      points: [start, c1, c2, end], d: `M ${start.x} ${start.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`,
      start, end, mid, endDir: unit(end.x - c2.x, end.y - c2.y),
    };
  }

  const mid = pts.length === 4
    ? { x: (pts[1].x + pts[2].x) / 2, y: (pts[1].y + pts[2].y) / 2 }
    : { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  return { points: pts, d: roundedPath(pts, 10), start, end, mid, endDir: unit(last.x - prev.x, last.y - prev.y) };
}

// Distance from a point to a rectangle (0 when inside).
export function distanceToRect(p, r) {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height));
  return Math.hypot(dx, dy);
}

// Three points of an arrowhead whose tip is at `tip`, pointing along unit vector `dir`.
export function arrowHead(tip, dir, size = 11, spread = 5.5) {
  const bx = tip.x - dir.x * size;
  const by = tip.y - dir.y * size;
  return [tip, { x: bx - dir.y * spread, y: by + dir.x * spread }, { x: bx + dir.y * spread, y: by - dir.x * spread }];
}

// ---- routing between two ports ------------------------------------------------------------
// A port is { point, dir, shared }: dir points out of the class. The line leaves the first one
// along its dir and arrives at the second travelling against its dir.

const STUB = 24;

function tidyPath(pts) {
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i > 0; i -= 1) {
    const a = out[i - 1];
    const b = out[i];
    const c = out[i + 1];
    if ((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)) out.splice(i, 1);
  }
  return out;
}

function backtracks(pts) {
  let n = 0;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const ux = pts[i].x - pts[i - 1].x;
    const uy = pts[i].y - pts[i - 1].y;
    const vx = pts[i + 1].x - pts[i].x;
    const vy = pts[i + 1].y - pts[i].y;
    if (ux * vx + uy * vy < 0) n += 1;
  }
  return n;
}

const pathLength = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.abs(p.x - pts[i].x) + Math.abs(p.y - pts[i].y), 0);

function pointAlong(pts) {
  const half = pathLength(pts) / 2;
  let run = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const seg = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
    if (run + seg >= half) {
      const f = seg ? (half - run) / seg : 0;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f };
    }
    run += seg;
  }
  return pts[0];
}

function orthoPath(a, d1, b, d2, hint) {
  const facing = d1.x === -d2.x && d1.y === -d2.y;
  const ax = d1.x ? 'x' : 'y';
  if (facing && (b[ax] - a[ax]) * d1[ax] > 0) {
    const other = ax === 'x' ? 'y' : 'x';
    if (a[other] === b[other]) return [a, b];
    let e = (a[ax] + b[ax]) / 2;
    if (Math.abs(b[ax] - a[ax]) > 2 * STUB + 8) {
      if (hint === 'end') e = b[ax] - d1[ax] * STUB;
      else if (hint === 'start') e = a[ax] + d1[ax] * STUB;
    }
    return ax === 'x' ? [a, { x: e, y: a.y }, { x: e, y: b.y }, b] : [a, { x: a.x, y: e }, { x: b.x, y: e }, b];
  }
  const s1 = { x: a.x + d1.x * STUB, y: a.y + d1.y * STUB };
  const s2 = { x: b.x + d2.x * STUB, y: b.y + d2.y * STUB };
  const mx = (s1.x + s2.x) / 2;
  const my = (s1.y + s2.y) / 2;
  const candidates = [
    [a, s1, { x: s2.x, y: s1.y }, s2, b],
    [a, s1, { x: s1.x, y: s2.y }, s2, b],
    [a, s1, { x: mx, y: s1.y }, { x: mx, y: s2.y }, s2, b],
    [a, s1, { x: s1.x, y: my }, { x: s2.x, y: my }, s2, b],
  ].map(tidyPath);
  let best = candidates[0];
  let bestScore = Infinity;
  for (const c of candidates) {
    const score = pathLength(c) + backtracks(c) * 10000;
    if (score < bestScore) { best = c; bestScore = score; }
  }
  return best;
}

export function routePorts(start, end, routing) {
  const d1 = start.dir;
  const d2 = end.dir;
  const a = start.point;
  const b = end.point;
  if (routing === 'straight') {
    return { points: [a, b], d: `M ${a.x} ${a.y} L ${b.x} ${b.y}`, start: a, end: b, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, endDir: unit(b.x - a.x, b.y - a.y) };
  }
  if (routing === 'curved') {
    const k = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) / 2.5);
    const c1 = { x: a.x + d1.x * k, y: a.y + d1.y * k };
    const c2 = { x: b.x + d2.x * k, y: b.y + d2.y * k };
    const mid = {
      x: 0.125 * a.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * b.x,
      y: 0.125 * a.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * b.y,
    };
    return { points: [a, c1, c2, b], d: `M ${a.x} ${a.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}`, start: a, end: b, mid, endDir: unit(b.x - c2.x, b.y - c2.y) };
  }
  const hint = end.shared ? 'end' : start.shared ? 'start' : null;
  const pts = orthoPath(a, d1, b, d2, hint);
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  return { points: pts, d: roundedPath(pts, 10), start: a, end: b, mid: pointAlong(pts), endDir: unit(last.x - prev.x, last.y - prev.y) };
}
