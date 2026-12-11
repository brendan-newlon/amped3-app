// Where lines meet classes. Every line end sits at a "port" on one side of a class. Ports are
// handed out so that lines never pile onto each other:
//   - every line end gets a port of its own while its side has room; once a side is crowded, lines that
//     mean the same thing at the same end (all subclass arrowheads arriving at a class, all
//     relationship arrowheads, all relationship starts...) share one port, biggest family first;
//   - lines that mean different things never share a port, so a start never sits where an arrowhead
//     sits and a subclass head never sits on a relationship head;
//   - along a side the ports are ordered by where the other end of each line is, to keep crossings down;
//   - an end the person has locked keeps its side and spot wherever the classes move.
// Pure functions, no DOM.

const PORT_OUT = { n: { x: 0, y: -1 }, s: { x: 0, y: 1 }, e: { x: 1, y: 0 }, w: { x: -1, y: 0 } };
const PORT_MARGIN = 14; // keep ports off the rounded corners
const PORT_NUDGE = 16; // closest an automatic port may sit to a locked one
const PORT_SLOT = 24; // room one connection point needs along a side before the side counts as crowded

const portCenter = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

export const outward = (side) => PORT_OUT[side];

// The point `t` (0..1) of the way along a side, going left to right (top and bottom) or top to bottom.
export function sidePoint(r, side, t) {
  if (side === 'n') return { x: r.x + r.width * t, y: r.y };
  if (side === 's') return { x: r.x + r.width * t, y: r.y + r.height };
  if (side === 'w') return { x: r.x, y: r.y + r.height * t };
  return { x: r.x + r.width, y: r.y + r.height * t };
}

// Sides that face each other for a line between two classes.
export function facingSides(ra, rb) {
  const ca = portCenter(ra);
  const cb = portCenter(rb);
  const gapX = Math.max(rb.x - (ra.x + ra.width), ra.x - (rb.x + rb.width));
  const gapY = Math.max(rb.y - (ra.y + ra.height), ra.y - (rb.y + rb.height));
  if (gapX >= gapY) return cb.x >= ca.x ? ['e', 'w'] : ['w', 'e'];
  return cb.y >= ca.y ? ['s', 'n'] : ['n', 's'];
}

// edges: [{ key, kind: 'rel'|'sub', from, to, index, lockStart, lockEnd }] where from/to are class IRIs
// and a lock is { side, t }. rects: Map of class IRI -> { x, y, width, height }.
// Returns Map of key -> { start, end }, each { side, t, point, dir, shared, locked }.
export function allocatePorts(edges, rects) {
  const ends = [];
  for (const e of edges) {
    if (e.from === e.to) continue;
    const ra = rects.get(e.from);
    const rb = rects.get(e.to);
    if (!ra || !rb) continue;
    const [sa, sb] = facingSides(ra, rb);
    const make = (role, cls, lock, side, other) => {
      const useLock = lock && PORT_OUT[lock.side] && Number.isFinite(lock.t);
      const s = useLock ? lock.side : side;
      const oc = portCenter(other);
      return {
        e, role, cls, side: s, locked: !!useLock, t: useLock ? Math.min(1, Math.max(0, lock.t)) : 0.5,
        group: `${e.kind}|${role}|${e.index || 0}`, want: s === 'n' || s === 's' ? oc.x : oc.y,
      };
    };
    ends.push(make('start', e.from, e.lockStart, sa, rb), make('end', e.to, e.lockEnd, sb, ra));
  }

  const buckets = new Map();
  for (const x of ends) {
    const k = `${x.cls}|${x.side}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(x);
  }

  for (const list of buckets.values()) {
    const r = rects.get(list[0].cls);
    const side = list[0].side;
    const len = side === 'n' || side === 's' ? r.width : r.height;
    const lockedAt = list.filter((x) => x.locked).map((x) => x.t * len);
    const usable = Math.max(len - 2 * PORT_MARGIN, 1);
    // Every end gets a point of its own while the side has room. Only when the side is crowded do
    // lines that mean the same thing (all subclass heads, all relationship heads...) merge into one
    // point, the biggest such family first, until what is left fits.
    let units = list.filter((x) => !x.locked).map((x, i) => ({ members: [x], group: x.group, order: i }));
    const capacity = Math.max(1, Math.floor(usable / PORT_SLOT) - lockedAt.length);
    while (units.length > capacity) {
      const counts = new Map();
      for (const u of units) counts.set(u.group, (counts.get(u.group) || 0) + 1);
      let pick = null;
      for (const [g, n] of counts) if (n > 1 && (!pick || n > pick.n)) pick = { g, n };
      if (!pick) break;
      const merged = { members: [], group: pick.g, order: Infinity };
      units = units.filter((u) => {
        if (u.group !== pick.g) return true;
        merged.members.push(...u.members);
        merged.order = Math.min(merged.order, u.order);
        return false;
      });
      units.push(merged);
    }
    const ordered = units
      .map((u) => ({ members: u.members, order: u.order, want: u.members.reduce((s, m) => s + m.want, 0) / u.members.length }))
      .sort((a, b) => a.want - b.want || a.order - b.order);
    ordered.forEach((g, i) => {
      let pos = Math.min(len, PORT_MARGIN + ((i + 0.5) * usable) / ordered.length);
      if (ordered.length === 1 && !lockedAt.length) pos = len / 2;
      for (const at of lockedAt) {
        if (Math.abs(pos - at) < PORT_NUDGE) pos = at + (pos >= at && at + PORT_NUDGE <= len - PORT_MARGIN ? PORT_NUDGE : -PORT_NUDGE);
      }
      pos = Math.min(len - Math.min(PORT_MARGIN, len / 2), Math.max(Math.min(PORT_MARGIN, len / 2), pos));
      for (const m of g.members) { m.t = pos / len; m.shared = g.members.length > 1; }
    });
  }

  const out = new Map();
  for (const x of ends) {
    const r = rects.get(x.cls);
    const port = { side: x.side, t: x.t, point: sidePoint(r, x.side, x.t), dir: PORT_OUT[x.side], shared: !!x.shared, locked: x.locked };
    const entry = out.get(x.e.key) || {};
    entry[x.role] = port;
    out.set(x.e.key, entry);
  }
  return out;
}
