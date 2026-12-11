// Diagram file → Model. Ports Amped 2's read_drawio() diagram convention (see
// docs/AMPED2-REFERENCE.md's "diagram convention" table) but resolves things with direct
// tree walks instead of R's iterative self-join loops — same result, much simpler.
//
// Differences from Amped 2, all deliberate:
//  - positions are converted to absolute page coordinates (draw.io stores children relative
//    to their container);
//  - fill/line colors and line shape (rectangular / curved / straight) are read so a drawing
//    keeps its look;
//  - a LABELED line with an end that isn't attached to a class is kept as a relationship with
//    a missing end (the diagram shows it in red) instead of being silently dropped;
//  - an edge's label may sit on the edge itself or in a child label cell (draw.io writes both);
//  - every unlabeled solid-arrowhead line adds a parent class (Amped 2 kept only the last).

import { extractDiagramPage, extractMxCells, listPageNames } from './drawio-xml.mjs';
import { iriFor, appendIri } from './model.mjs';

const DATATYPES = [
  'string', 'boolean', 'integer', 'double', 'date', 'datetime', 'day', 'month', 'year',
];

function classifyType(style, isEdge) {
  if (/^swimlane/.test(style)) return 'swimlane';
  if (/^edgeLabel/.test(style)) return 'edgeLabel';
  if (/shape=table/.test(style)) return 'class';
  if (/endArrow=block/.test(style) && (isEdge || /edgeStyle=orthogonalEdgeStyle/.test(style))) return 'open_arrow';
  if (/^shape=partialRectangle/.test(style)) return 'field';
  if (isEdge || /^edgeStyle=orthogonalEdgeStyle/.test(style)) return 'arrow';
  return undefined;
}

const styleColor = (style, key) => {
  const m = style.match(new RegExp(`(?:^|;)${key}=(#[0-9a-fA-F]{6})(?:;|$)`));
  return m ? m[1].toLowerCase() : undefined;
};

function lineRouting(style) {
  const m = style.match(/(?:^|;)amped_routing=(\w+)/);
  if (m) return m[1];
  return /(?:^|;)curved=1/.test(style) ? 'curved' : 'orthogonal';
}

function parseSwimlaneValue(value) {
  const nl = value.indexOf('\n');
  if (nl < 0) return { label: value, ownPrefix: undefined, namespace: undefined };
  const label = value.slice(0, nl);
  const secondLine = value.slice(nl + 1);
  const sp = secondLine.indexOf(' ');
  const ownPrefix = sp >= 0 ? secondLine.slice(0, sp) : secondLine;
  const lastColonSpace = secondLine.lastIndexOf(': ');
  const namespace = lastColonSpace >= 0 ? secondLine.slice(lastColonSpace + 2).trim() : undefined;
  return { label, ownPrefix, namespace };
}

// "label (modifier, modifier, ...)" — see AMPED2-REFERENCE.md's "Field row value syntax".
function parseFieldValue(text) {
  const m = text.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (!m) return { label: text.trim(), required: false, datatype: null };
  const label = m[1].trim();
  const mods = m[2].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  let required = false;
  let datatype = null;
  for (const mod of mods) {
    // pk / fk markers from older drawings are read past: keys are not part of the model.
    if (mod === 'required') required = true;
    else if (DATATYPES.includes(mod)) datatype = `xsd:${mod}`;
  }
  return { label, required, datatype };
}

// edgeLabel text is "propertyLabel<br>subPropertyOf someIri" (or "rdfs:subPropertyOf").
function parseEdgeLabel(text) {
  const m = text.match(/^(.*?)<br>\s*(?:rdfs:)?subPropertyOf\s+(.+)$/i);
  if (m) return { label: m[1].trim(), subPropertyOf: m[2].trim() };
  return { label: text.trim(), subPropertyOf: null };
}

function nearestClass(byId, id) {
  let cur = byId.get(id);
  while (cur && cur.type !== 'class') {
    if (!cur.parent) return null;
    cur = byId.get(cur.parent);
  }
  return cur || null;
}

function resolvePrefix(byId, cache, id) {
  if (cache.has(id)) return cache.get(id);
  const cell = byId.get(id);
  if (!cell) return undefined;
  if (cell.ownPrefix) {
    cache.set(id, cell.ownPrefix);
    return cell.ownPrefix;
  }
  cache.set(id, undefined); // guard against pathological cycles
  const inherited = cell.parent ? resolvePrefix(byId, cache, cell.parent) : undefined;
  cache.set(id, inherited);
  return inherited;
}

// Absolute page position of a cell: its own geometry plus every container above it.
function absoluteOrigin(byId, cell, depth = 0) {
  const parent = cell.parent && cell.parent !== '1' ? byId.get(cell.parent) : null;
  if (!parent || !parent.geometry || depth > 20) return { x: 0, y: 0 };
  const o = absoluteOrigin(byId, parent, depth + 1);
  return { x: o.x + parent.geometry.x, y: o.y + parent.geometry.y };
}

export function parseDrawio(xmlText, pageName) {
  const pageXml = extractDiagramPage(xmlText, pageName);
  if (pageXml === null) {
    throw new Error(`parseDrawio: no page named "${pageName}" found`);
  }
  const cells = extractMxCells(pageXml).filter((c) => c.id !== '0');
  const byId = new Map(cells.map((c) => [c.id, c]));

  for (const c of cells) {
    c.type = classifyType(c.style, c.edge);
    c.dashed = /dashed=1/.test(c.style);
    if (c.type === 'swimlane') {
      const { label, ownPrefix, namespace } = parseSwimlaneValue(c.value);
      c.label = label;
      c.ownPrefix = ownPrefix;
      c.namespace = namespace;
      c.isSubdomain = ownPrefix === undefined;
    } else if (c.id === '1') {
      c.label = 'Default Graph';
      c.ownPrefix = ':';
    } else if (c.type === 'class') {
      c.label = c.value;
    }
  }

  const prefixCache = new Map();
  for (const c of cells) c.prefix = resolvePrefix(byId, prefixCache, c.id);

  const absGeometry = (c) => {
    if (!c.geometry) return null;
    const o = absoluteOrigin(byId, c);
    return { x: o.x + c.geometry.x, y: o.y + c.geometry.y, width: c.geometry.width, height: c.geometry.height };
  };

  // A swimlane that declares its own prefix is a domain. A swimlane without one (an Amped 2
  // "subdomain" grouping) is not kept: what it holds belongs to the domain around it, and
  // the hierarchy among those classes is expressed with subClassOf instead.
  const isDomainCell = (c) => c.type === 'swimlane' && !c.isSubdomain;
  const domains = cells
    .filter(isDomainCell)
    .map((c) => ({
      id: c.id,
      prefix: c.prefix,
      namespace: c.namespace,
      label: c.label,
      layout: absGeometry(c),
      color: styleColor(c.style, 'fillColor'),
    }));
  const owningDomainId = (c) => {
    let cur = c.parent && c.parent !== '1' ? byId.get(c.parent) : null;
    for (let guard = 0; cur && guard < 30; guard += 1) {
      if (isDomainCell(cur)) return cur.id;
      cur = cur.parent && cur.parent !== '1' ? byId.get(cur.parent) : null;
    }
    return null;
  };

  const classes = cells
    .filter((c) => c.type === 'class')
    .map((c) => {
      const g = absGeometry(c);
      return {
        iri: iriFor(c.prefix, c.label),
        prefix: c.prefix,
        label: c.label,
        domainId: owningDomainId(c),
        subClassOf: [],
        dashed: c.dashed || undefined,
        layout: g ? { x: g.x, y: g.y, width: g.width } : null,
        color: styleColor(c.style, 'fillColor'),
      };
    });
  const classByCellId = new Map(cells.filter((c) => c.type === 'class').map((c, i) => [c.id, classes[i]]));

  // Same-IRI properties merge into one (Amped 2 behaviour): domainIncludes becomes a
  // comma-joined list, the first non-null range/key wins, required is OR-ed.
  const datatypeProperties = [];
  const dtByIri = new Map();
  for (const row of cells) {
    if (row.type !== 'field') continue;
    const parentCell = byId.get(row.parent);
    if (!parentCell || parentCell.type !== 'class') continue; // this is the wrapper row
    const textCell = cells.find((c) => c.parent === row.id && c.type === 'field');
    if (!textCell || !textCell.value) continue; // empty row, nothing drawn yet
    const { label, key, required, datatype } = parseFieldValue(textCell.value);
    if (!label) continue;
    const domainClass = classByCellId.get(parentCell.id);
    const iri = iriFor(row.prefix, label);
    const existing = dtByIri.get(iri);
    if (existing) {
      existing.domainIncludes = appendIri(existing.domainIncludes, domainClass && domainClass.iri);
      existing.rangeIncludes = existing.rangeIncludes || datatype;
      existing.required = existing.required || required;
      continue;
    }
    const prop = {
      iri,
      prefix: row.prefix,
      label,
      domainIncludes: domainClass ? domainClass.iri : undefined,
      rangeIncludes: datatype,
      key,
      required,
    };
    dtByIri.set(iri, prop);
    datatypeProperties.push(prop);
  }

  const objectProperties = [];
  const opByIri = new Map();
  for (const arrow of cells) {
    // Both edge styles carry object properties when labeled; only an unlabeled open_arrow
    // means subClassOf. An unlabeled plain arrow is ignored.
    if (arrow.type !== 'open_arrow' && arrow.type !== 'arrow') continue;
    const sourceClass = nearestClass(byId, arrow.source);
    const targetClass = nearestClass(byId, arrow.target);
    const sourceModel = sourceClass ? classByCellId.get(sourceClass.id) : null;
    const targetModel = targetClass ? classByCellId.get(targetClass.id) : null;
    const labelCell = cells.find((c) => c.parent === arrow.id && c.type === 'edgeLabel');
    let labelText = (labelCell && labelCell.value) || arrow.value;
    // A line carrying the word "subClassOf" is the subclass link, same as an unlabeled one.
    if (arrow.type === 'open_arrow' && labelText && /^\s*subClassOf\s*$/i.test(labelText.replace(/<[^>]*>/g, ''))) labelText = '';

    if (!labelText) {
      if (arrow.type === 'open_arrow' && sourceModel && targetModel) {
        if (!sourceModel.subClassOf.includes(targetModel.iri)) sourceModel.subClassOf.push(targetModel.iri);
        sourceModel.subStyle = { routing: lineRouting(arrow.style), color: styleColor(arrow.style, 'strokeColor') };
      }
      continue;
    }
    const { label, subPropertyOf } = parseEdgeLabel(labelText);
    if (!label) continue;
    // The object property's own prefix follows its SOURCE class's domain, not the arrow
    // cell's own diagram-container parent (edges are often drawn floating at the page root
    // even when connecting two same-domain classes) — matches Amped 2's read_drawio().
    const prefix = sourceModel ? sourceModel.prefix : targetModel ? targetModel.prefix : ':';
    const iri = iriFor(prefix, label);
    const dashed = arrow.dashed || undefined;
    const existing = opByIri.get(iri);
    if (existing) {
      existing.domainIncludes = appendIri(existing.domainIncludes, sourceModel && sourceModel.iri);
      existing.rangeIncludes = appendIri(existing.rangeIncludes, targetModel && targetModel.iri);
      existing.subPropertyOf = existing.subPropertyOf || subPropertyOf || null;
      existing.dashed = existing.dashed || dashed;
      continue;
    }
    const origin = absoluteOrigin(byId, arrow);
    const point = (p) => (p ? { x: p.x + origin.x, y: p.y + origin.y } : undefined);
    const prop = {
      iri,
      prefix,
      label,
      domainIncludes: sourceModel ? sourceModel.iri : undefined,
      rangeIncludes: targetModel ? targetModel.iri : undefined,
      subPropertyOf: subPropertyOf || null,
      dashed,
      style: { routing: lineRouting(arrow.style), color: styleColor(arrow.style, 'strokeColor') },
    };
    if (!sourceModel && arrow.sourcePoint) prop.looseStart = point(arrow.sourcePoint);
    if (!targetModel && arrow.targetPoint) prop.looseEnd = point(arrow.targetPoint);
    opByIri.set(iri, prop);
    objectProperties.push(prop);
  }

  return { domains, classes, datatypeProperties, objectProperties, rules: [] };
}

// Every page of a diagram file, in file order: [{ name, model }].
export function parseDrawioPages(xmlText) {
  return listPageNames(xmlText).map((name) => ({ name, model: parseDrawio(xmlText, name) }));
}
