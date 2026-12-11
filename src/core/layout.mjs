// Diagram geometry that doesn't depend on the DOM: shared size constants, class heights,
// "which domain is this point in", and automatic placement for anything that has no stored
// position yet (new classes made from the Dictionary or loaded from RDF).
//
// All stored positions are ABSOLUTE page coordinates (draw.io stores children relative to
// their parent; the parser/generator convert at the file boundary).

import { iriList } from './model.mjs';

export const CLASS_W = 250;
export const HEADER_H = 32;
export const ROW_H = 28;
export const CLASS_GAP = 36;
export const DOMAIN_HEADER = 40;
export const DOMAIN_W = 330;
export const DOMAIN_PAD = 20;
export const MIN_CLASS_W = 150;
export const MIN_DOMAIN_W = 200;
export const MIN_DOMAIN_H = 100;

// (domain, range) pairs for an object property whose domain/range are comma-lists: lists of
// equal length pair up position by position, otherwise every domain links to every range.
// A property with a missing end yields a pair with a null on that side so it can still be
// drawn (as a loose, red line).
export function edgePairs(p) {
  const ds = iriList(p.domainIncludes);
  const rs = iriList(p.rangeIncludes);
  if (!ds.length && !rs.length) return [[null, null]];
  if (!ds.length) return rs.map((r) => [null, r]);
  if (!rs.length) return ds.map((d) => [d, null]);
  if (ds.length > 1 && ds.length === rs.length) return ds.map((d, i) => [d, rs[i]]);
  const out = [];
  for (const d of ds) for (const r of rs) out.push([d, r]);
  return out;
}

// Where the free end of a line that isn't attached to a class sits. A stored point wins;
// otherwise it hangs just off the class at its other end, or parks near the page corner.
export function looseEndPoint(model, p, end, index) {
  const stored = end === 'start' ? p.looseStart : p.looseEnd;
  if (stored) return stored;
  const otherIri = iriList(end === 'start' ? p.rangeIncludes : p.domainIncludes)[0];
  const other = otherIri && model.classes.find((c) => c.iri === otherIri);
  if (other && other.layout) {
    const r = classRect(model, other);
    const cy = r.y + r.height / 2 + ((index % 4) - 1.5) * 16;
    return end === 'end' ? { x: r.x + r.width + 90, y: cy } : { x: r.x - 90, y: cy };
  }
  const y = 30 + (index % 12) * 36;
  return end === 'start' ? { x: 30, y } : { x: 170, y };
}

export function attributesOf(model, classIri) {
  return model.datatypeProperties.filter((p) => iriList(p.domainIncludes).includes(classIri));
}

export function classHeight(model, cls) {
  return HEADER_H + Math.max(attributesOf(model, cls.iri).length, 1) * ROW_H;
}

export function classRect(model, cls) {
  const l = cls.layout || { x: 0, y: 0 };
  return { x: l.x, y: l.y, width: l.width || CLASS_W, height: classHeight(model, cls) };
}

export function domainRect(d) {
  const l = d.layout || { x: 0, y: 0, width: DOMAIN_W, height: 200 };
  return { x: l.x, y: l.y, width: l.width, height: l.height };
}

const contains = (r, x, y) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;

// Innermost domain whose box contains the point, ignoring `excludeId`.
export function domainAt(model, x, y, excludeId) {
  const skip = new Set(excludeId ? [excludeId] : []);
  let best = null;
  let bestArea = Infinity;
  for (const d of model.domains) {
    if (!d.layout || skip.has(d.id)) continue;
    const r = domainRect(d);
    if (!contains(r, x, y)) continue;
    const area = r.width * r.height;
    if (area < bestArea) { best = d; bestArea = area; }
  }
  return best;
}

// Give every domain and class that has no stored position one. Existing positions are never
// touched, so manual arrangement survives edits made in the Dictionary or the Ontology text.
export function autoLayout(model) {
  const domById = new Map(model.domains.map((d) => [d.id, d]));
  // Attribute counts, once: class height is asked for many times below.
  const rows = new Map();
  for (const p of model.datatypeProperties) for (const iri of iriList(p.domainIncludes)) rows.set(iri, (rows.get(iri) || 0) + 1);
  const heightOf = (c) => HEADER_H + Math.max(rows.get(c.iri) || 0, 1) * ROW_H;
  const placedTop = model.domains.filter((d) => d.layout);
  let nextX = placedTop.length ? Math.max(...placedTop.map((d) => d.layout.x + d.layout.width)) + 30 : 20;

  for (const d of model.domains.filter((x) => !x.layout)) {
    d.layout = { x: nextX, y: 20, width: DOMAIN_W, height: 160 };
    nextX += DOMAIN_W + 30;
  }

  const contentBottom = (domainId) => {
    const d = domById.get(domainId);
    let bottom = d.layout.y + DOMAIN_HEADER;
    for (const c of model.classes) {
      if (c.domainId === domainId && c.layout) bottom = Math.max(bottom, c.layout.y + heightOf(c));
    }
    return bottom;
  };

  // Classes inside a domain stack top to bottom; domains grow to hold them.
  for (const c of model.classes) {
    if (c.layout || !c.domainId || !domById.get(c.domainId)) continue;
    const d = domById.get(c.domainId);
    const occupied = contentBottom(d.id) > d.layout.y + DOMAIN_HEADER;
    const y = contentBottom(d.id) + (occupied ? CLASS_GAP : 10);
    c.layout = { x: d.layout.x + Math.max(DOMAIN_PAD, (d.layout.width - CLASS_W) / 2), y, width: CLASS_W };
    const need = y + heightOf(c) + DOMAIN_PAD - d.layout.y;
    if (need > d.layout.height) d.layout.height = need;
  }

  // Classes outside every domain sit in a row below everything else.
  const loose = model.classes.filter((c) => !c.layout);
  if (loose.length) {
    let bottom = 20;
    for (const d of model.domains) if (d.layout) bottom = Math.max(bottom, d.layout.y + d.layout.height);
    for (const c of model.classes) if (c.layout) bottom = Math.max(bottom, c.layout.y + heightOf(c));
    let x = 20;
    for (const c of loose) {
      c.layout = { x, y: bottom + CLASS_GAP, width: CLASS_W };
      x += CLASS_W + CLASS_GAP;
    }
  }
  return model;
}

// After the Model is replaced (Dictionary import, Ontology text applied), keep the drawing
// details of everything that still exists: positions, colors and line styles.
export function carryOverLayout(model, previous) {
  const oldDomains = new Map(previous.domains.map((d) => [d.prefix, d]));
  for (const d of model.domains) {
    const old = oldDomains.get(d.prefix);
    if (!old) continue;
    if (old.layout && !d.layout) d.layout = { ...old.layout };
    if (old.color) d.color = old.color;
  }
  const oldClasses = new Map(previous.classes.map((c) => [c.iri, c]));
  for (const c of model.classes) {
    const old = oldClasses.get(c.iri);
    if (!old) continue;
    if (old.layout && !c.layout) c.layout = { ...old.layout };
    if (old.color) c.color = old.color;
    if (old.subStyle) c.subStyle = { ...old.subStyle };
  }
  const oldProps = new Map(previous.objectProperties.map((p) => [p.iri, p]));
  for (const p of model.objectProperties) {
    const old = oldProps.get(p.iri);
    if (!old) continue;
    if (old.style) p.style = { ...old.style };
    if (old.looseStart) p.looseStart = { ...old.looseStart };
    if (old.looseEnd) p.looseEnd = { ...old.looseEnd };
  }
  // Class membership follows the old drawing when the domain still exists.
  const modelDomainByPrefix = new Map(model.domains.map((d) => [d.prefix, d]));
  for (const c of model.classes) {
    if (c.domainId && model.domains.some((d) => d.id === c.domainId)) continue;
    const d = modelDomainByPrefix.get(c.prefix);
    c.domainId = d ? d.id : null;
  }
  return model;
}
