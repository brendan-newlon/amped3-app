// Edits to the Model, one function per thing a user can do in any view (diagram, dictionary,
// ontology text). Every function keeps the whole Model consistent: renames and moves repoint
// every reference, and deleting something never leaves a reference to a class that is gone
// (a relationship that loses an end becomes a "loose" line, which the diagram flags in red).
//
// Functions mutate the Model they're given and return either nothing, the created item, or a
// problem string — never throw for a user mistake.

import {
  iriFor, iriList, appendIri, findItem, repointReferences, uniqueLabel, uid, labelProblem,
} from './model.mjs';
import {
  CLASS_W, DOMAIN_W, domainAt, edgePairs,
} from './layout.mjs';

const FIXED_PREFIX_NAMES = new Set(['', 'rdf', 'rdfs', 'owl', 'xsd', 'so', 'vann', 'amped', 'sh']);

const classByIri = (model, iri) => model.classes.find((c) => c.iri === iri);
const domainById = (model, id) => model.domains.find((d) => d.id === id);
export const prefixForDomain = (model, domainId) => {
  const d = domainId ? domainById(model, domainId) : null;
  return d && d.prefix ? d.prefix : ':';
};

// ---- domains --------------------------------------------------------------------------

function suggestPrefix(model, label) {
  const letters = label.toLowerCase().replace(/[^a-z]/g, '').slice(0, 3) || 'dom';
  const taken = new Set(model.domains.map((d) => d.prefix));
  let p = `${letters}:`;
  for (let n = 2; taken.has(p) || FIXED_PREFIX_NAMES.has(p.slice(0, -1)); n += 1) p = `${letters}${n}:`;
  return p;
}

const defaultNamespace = (name) => `urn:${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}:`;

export function createDomain(model, { label, x, y }) {
  const names = new Set(model.domains.map((d) => d.label));
  let name = label || 'New domain';
  for (let n = 2; names.has(name); n += 1) name = `${label || 'New domain'} ${n}`;
  const domain = {
    id: uid('d'), label: name,
    prefix: suggestPrefix(model, name),
    namespace: defaultNamespace(name),
    layout: x === undefined ? null : { x, y, width: DOMAIN_W, height: 220 },
  };
  model.domains.push(domain);
  return domain;
}

export function translateDomain(model, id, dx, dy) {
  const d = domainById(model, id);
  if (d && d.layout) { d.layout.x += dx; d.layout.y += dy; }
  for (const c of model.classes) {
    if (c.domainId === id && c.layout) { c.layout.x += dx; c.layout.y += dy; }
  }
}

// Returns a problem string, or null when applied.
export function setDomainInfo(model, id, { label, prefix, namespace }) {
  const d = domainById(model, id);
  if (!d) return 'That domain no longer exists.';
  if (label !== undefined) {
    const bad = labelProblem(label);
    if (bad) return bad;
    if (model.domains.some((o) => o.id !== id && o.label === label.trim())) return `A domain named "${label.trim()}" already exists.`;
  }
  let nextPrefix = d.prefix;
  if (prefix !== undefined) {
    const bare = String(prefix).trim().replace(/:$/, '');
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(bare)) return 'A prefix starts with a letter and uses letters, numbers, hyphens or underscores.';
    if (FIXED_PREFIX_NAMES.has(bare)) return `"${bare}" is reserved.`;
    nextPrefix = `${bare}:`;
    if (model.domains.some((o) => o.id !== id && o.prefix === nextPrefix)) return `The prefix "${bare}" is already used by another domain.`;
  }
  if (namespace !== undefined) {
    const ns = String(namespace).trim();
    if (!/^[A-Za-z][A-Za-z0-9+.-]*:\S+$/.test(ns)) return 'The namespace must be a full address such as urn:facility:';
    d.namespace = ns;
  }
  if (label !== undefined) {
    const newLabel = label.trim();
    // A domain still carrying the prefix and namespace made up when it was created follows its
    // new name; one the user has customised keeps what they chose.
    if (prefix === undefined && namespace === undefined && newLabel !== d.label
      && d.namespace === defaultNamespace(d.label)) {
      const others = { domains: model.domains.filter((o) => o.id !== id) };
      const madeUp = d.prefix === suggestPrefix(others, d.label) || /^(new|dom)\d*:$/.test(d.prefix);
      if (madeUp) nextPrefix = suggestPrefix(others, newLabel);
      d.namespace = defaultNamespace(newLabel);
    }
    d.label = newLabel;
  }
  if (nextPrefix !== d.prefix) changeDomainPrefix(model, d, nextPrefix);
  return null;
}

function changeDomainPrefix(model, domain, nextPrefix) {
  const old = domain.prefix;
  const moves = [];
  for (const list of [model.classes, model.datatypeProperties, model.objectProperties]) {
    for (const item of list) {
      if (item.prefix !== old) continue;
      const oldIri = item.iri;
      item.prefix = nextPrefix;
      item.iri = nextPrefix + oldIri.slice(old.length);
      moves.push([oldIri, item.iri]);
    }
  }
  for (const [from, to] of moves) repointReferences(model, from, to);
  for (const s of model.domains) if (s.prefix === old) s.prefix = nextPrefix;
}

export function deleteDomain(model, id) {
  for (const c of model.classes.filter((x) => x.domainId === id)) deleteClass(model, c.iri);
  model.domains = model.domains.filter((d) => d.id !== id);
}

// ---- classes --------------------------------------------------------------------------

export function createClass(model, { label, x, y, domainId }) {
  const dId = domainId !== undefined ? domainId : (x === undefined ? null : (domainAt(model, x, y) || {}).id || null);
  const prefix = prefixForDomain(model, dId);
  const name = uniqueLabel(model, prefix, label || 'New class');
  const cls = {
    iri: iriFor(prefix, name), prefix, label: name, domainId: dId, subClassOf: [],
    layout: { x, y, width: CLASS_W },
  };
  model.classes.push(cls);
  return cls;
}

// A property keeps its identity when its prefix changes: same label (made unique if needed),
// new prefix, and everything that pointed at the old IRI is repointed.
export function reprefixProperty(model, p, nextPrefix) {
  const oldIri = p.iri;
  const label = uniqueLabel(model, nextPrefix, p.label, null);
  p.prefix = nextPrefix;
  p.label = label;
  p.iri = iriFor(nextPrefix, label);
  repointReferences(model, oldIri, p.iri);
}

// Put a class in a domain (or in none). Its IRI, its attributes' IRIs and the IRIs of
// relationships that start at it all follow the new domain's prefix.
export function setClassDomain(model, classIri, domainId) {
  const cls = classByIri(model, classIri);
  if (!cls) return classIri;
  const nextPrefix = prefixForDomain(model, domainId);
  cls.domainId = domainId || null;
  if (cls.prefix === nextPrefix) return classIri;

  const oldIri = cls.iri;
  cls.prefix = nextPrefix;
  cls.label = uniqueLabel(model, nextPrefix, cls.label, null);
  cls.iri = iriFor(nextPrefix, cls.label);
  repointReferences(model, oldIri, cls.iri);

  for (const p of model.datatypeProperties.filter((x) => iriList(x.domainIncludes).includes(cls.iri) && x.prefix !== nextPrefix)) {
    const list = iriList(p.domainIncludes);
    const sameLabel = model.datatypeProperties.find((o) => o.iri === iriFor(nextPrefix, p.label));
    if (sameLabel) { // the property already exists in the new domain: join it
      sameLabel.domainIncludes = appendIri(sameLabel.domainIncludes, cls.iri);
      if (list.length === 1) model.datatypeProperties = model.datatypeProperties.filter((x) => x !== p);
      else p.domainIncludes = list.filter((i) => i !== cls.iri).join(', ');
    } else if (list.length === 1) {
      reprefixProperty(model, p, nextPrefix);
    } else {
      p.domainIncludes = list.filter((i) => i !== cls.iri).join(', ');
      const label = uniqueLabel(model, nextPrefix, p.label, null);
      model.datatypeProperties.push({ ...p, prefix: nextPrefix, label, iri: iriFor(nextPrefix, label), domainIncludes: cls.iri });
    }
  }

  for (const p of model.objectProperties.filter((x) => iriList(x.domainIncludes).includes(cls.iri) && x.prefix !== nextPrefix)) {
    const pairs = edgePairs(p);
    const mine = pairs.filter(([d]) => d === cls.iri);
    if (mine.length === pairs.length) { reprefixProperty(model, p, nextPrefix); continue; }
    setPairs(p, pairs.filter(([d]) => d !== cls.iri));
    const label = uniqueLabel(model, nextPrefix, p.label, null);
    const moved = { ...p, prefix: nextPrefix, label, iri: iriFor(nextPrefix, label) };
    setPairs(moved, mine);
    model.objectProperties.push(moved);
  }
  return cls.iri;
}

export function deleteClass(model, iri) {
  const cls = classByIri(model, iri);
  if (!cls) return;
  const center = cls.layout ? { x: cls.layout.x + (cls.layout.width || CLASS_W) / 2, y: cls.layout.y + 40 } : { x: 0, y: 0 };
  model.classes = model.classes.filter((c) => c !== cls);
  for (const c of model.classes) c.subClassOf = (c.subClassOf || []).filter((i) => i !== iri);

  model.datatypeProperties = model.datatypeProperties.filter((p) => {
    const rest = iriList(p.domainIncludes).filter((i) => i !== iri);
    if (!rest.length && iriList(p.domainIncludes).length) return false; // attribute only this class had
    p.domainIncludes = rest.length ? rest.join(', ') : undefined;
    return true;
  });

  for (const p of model.objectProperties) {
    const pairs = edgePairs(p);
    if (!pairs.some(([d, r]) => d === iri || r === iri)) continue;
    if (pairs.length === 1) { // its only line loses an end: keep the property, as a loose line
      const [d, r] = pairs[0];
      if (d === iri) { p.domainIncludes = undefined; p.looseStart = { ...center }; }
      if (r === iri) { p.rangeIncludes = undefined; p.looseEnd = { ...center }; }
    } else {
      setPairs(p, pairs.filter(([d, r]) => d !== iri && r !== iri));
    }
  }
}

export function addSubclass(model, childIri, parentIri) {
  const child = classByIri(model, childIri);
  const parent = classByIri(model, parentIri);
  if (!child || !parent) return 'A subclass line has to join two classes.';
  if (child === parent) return 'A class cannot be its own subclass.';
  if (isAncestor(model, childIri, parentIri)) return `"${parent.label}" is already below "${child.label}", so that would make a loop.`;
  if (!(child.subClassOf || []).includes(parentIri)) child.subClassOf = [...(child.subClassOf || []), parentIri];
  return null;
}

function isAncestor(model, ancestorIri, iri, seen = new Set()) {
  if (seen.has(iri)) return false;
  seen.add(iri);
  const c = classByIri(model, iri);
  return !!c && (c.subClassOf || []).some((p) => p === ancestorIri || isAncestor(model, ancestorIri, p, seen));
}

export function removeSubclass(model, childIri, parentIri) {
  const child = classByIri(model, childIri);
  if (child) child.subClassOf = (child.subClassOf || []).filter((i) => i !== parentIri);
}

export function reverseSubclass(model, childIri, parentIri) {
  const child = classByIri(model, childIri);
  const parent = classByIri(model, parentIri);
  const style = child && child.subStyle && child.subClassOf.length === 1 ? child.subStyle : null;
  removeSubclass(model, childIri, parentIri);
  const problem = addSubclass(model, parentIri, childIri);
  // The line keeps its look (curved, colour) when its direction flips.
  if (!problem && style && parent) { parent.subStyle = style; delete child.subStyle; }
  return problem;
}

// ---- attributes (the rows of a class) ----------------------------------------------------

export function addAttribute(model, classIri, label) {
  const cls = classByIri(model, classIri);
  if (!cls) return null;
  const name = uniqueLabel(model, cls.prefix, label || 'new attribute');
  const prop = {
    iri: iriFor(cls.prefix, name), prefix: cls.prefix, label: name, domainIncludes: classIri,
    rangeIncludes: 'xsd:string', required: false,
  };
  model.datatypeProperties.push(prop);
  return prop;
}

// Remove an attribute from one class. If other classes share it, they keep it.
export function removeAttribute(model, classIri, propIri) {
  const p = model.datatypeProperties.find((x) => x.iri === propIri);
  if (!p) return;
  const rest = iriList(p.domainIncludes).filter((i) => i !== classIri);
  if (rest.length) p.domainIncludes = rest.join(', ');
  else model.datatypeProperties = model.datatypeProperties.filter((x) => x !== p);
}

// Swap an attribute with its neighbour in the class (dir -1 = up, +1 = down).
export function moveAttribute(model, classIri, propIri, dir) {
  const mine = model.datatypeProperties.filter((p) => iriList(p.domainIncludes).includes(classIri));
  const at = mine.findIndex((p) => p.iri === propIri);
  const other = mine[at + dir];
  if (at < 0 || !other) return;
  const list = model.datatypeProperties;
  const a = list.indexOf(mine[at]);
  const b = list.indexOf(other);
  [list[a], list[b]] = [list[b], list[a]];
}

// ---- relationships (object properties) --------------------------------------------------

// Rebuild domainIncludes/rangeIncludes from a list of [domain, range] pairs.
export function setPairs(p, pairs) {
  const ds = pairs.map(([d]) => d).filter(Boolean);
  const rs = pairs.map(([, r]) => r).filter(Boolean);
  const uniq = (a) => [...new Set(a)];
  const cross = uniq(ds).length * uniq(rs).length === pairs.length
    && pairs.every(([d, r]) => d && r);
  if (pairs.length > 1 && !cross && ds.length === pairs.length && rs.length === pairs.length) {
    p.domainIncludes = ds.join(', ');
    p.rangeIncludes = rs.join(', ');
  } else {
    p.domainIncludes = uniq(ds).join(', ') || undefined;
    p.rangeIncludes = uniq(rs).join(', ') || undefined;
  }
}

export function createRelationship(model, { from = null, to = null, label, looseStart, looseEnd }) {
  const source = from && classByIri(model, from);
  const target = to && classByIri(model, to);
  const prefix = source ? source.prefix : target ? target.prefix : ':';
  const name = uniqueLabel(model, prefix, label || 'related to');
  const p = {
    iri: iriFor(prefix, name), prefix, label: name,
    domainIncludes: source ? source.iri : undefined,
    rangeIncludes: target ? target.iri : undefined,
    subPropertyOf: null,
  };
  if (!source && looseStart) p.looseStart = { ...looseStart };
  if (!target && looseEnd) p.looseEnd = { ...looseEnd };
  model.objectProperties.push(p);
  return p;
}

// The edit functions below work on one drawn line, identified by property IRI plus the index
// of its [domain, range] pair. When a property draws several lines, the line being edited is
// first split off into a property of its own.
function lineProperty(model, iri, index) {
  const p = model.objectProperties.find((x) => x.iri === iri);
  if (!p) return null;
  const pairs = edgePairs(p);
  if (pairs.length <= 1) return p;
  const mine = pairs[index];
  setPairs(p, pairs.filter((_, i) => i !== index));
  const label = uniqueLabel(model, p.prefix, p.label, null);
  const split = { ...p, label, iri: iriFor(p.prefix, label) };
  setPairs(split, [mine]);
  model.objectProperties.push(split);
  return split;
}

export function attachLineEnd(model, iri, index, end, classIri) {
  const p = lineProperty(model, iri, index);
  const cls = classByIri(model, classIri);
  if (!p || !cls) return null;
  if (end === 'start') {
    p.domainIncludes = classIri;
    delete p.looseStart;
    if (p.prefix !== cls.prefix) reprefixProperty(model, p, cls.prefix);
  } else {
    p.rangeIncludes = classIri;
    delete p.looseEnd;
  }
  return p;
}

export function detachLineEnd(model, iri, index, end, point) {
  const p = lineProperty(model, iri, index);
  if (!p) return null;
  if (end === 'start') { p.domainIncludes = undefined; p.looseStart = { ...point }; }
  else { p.rangeIncludes = undefined; p.looseEnd = { ...point }; }
  return p;
}

export function moveLooseEnd(model, iri, end, point) {
  const p = model.objectProperties.find((x) => x.iri === iri);
  if (!p) return;
  if (end === 'start') p.looseStart = { ...point };
  else p.looseEnd = { ...point };
}

export function reverseLine(model, iri, index) {
  const p = lineProperty(model, iri, index);
  if (!p) return null;
  [p.domainIncludes, p.rangeIncludes] = [p.rangeIncludes, p.domainIncludes];
  [p.looseStart, p.looseEnd] = [p.looseEnd, p.looseStart];
  if (!p.looseStart) delete p.looseStart;
  if (!p.looseEnd) delete p.looseEnd;
  const source = classByIri(model, iriList(p.domainIncludes)[0]);
  if (source && source.prefix !== p.prefix) reprefixProperty(model, p, source.prefix);
  return p;
}

export function deleteLine(model, iri, index) {
  const p = model.objectProperties.find((x) => x.iri === iri);
  if (!p) return;
  const pairs = edgePairs(p);
  if (pairs.length <= 1) { model.objectProperties = model.objectProperties.filter((x) => x !== p); return; }
  setPairs(p, pairs.filter((_, i) => i !== index));
}

// ---- generic item fields -----------------------------------------------------------------

export function setItemStyle(model, iri, patch) {
  const item = findItem(model, iri);
  if (!item) return;
  item.style = { ...(item.style || {}), ...patch };
}

export function setDomainsOf(model, iri, classIris) {
  const p = findItem(model, iri);
  if (p) p.domainIncludes = classIris.length ? classIris.join(', ') : undefined;
}

// ---- who references what, for deletes with a warning -------------------------------------

export function countDependents(model, classIri) {
  return {
    attributes: attributesCount(model, classIri),
    lines: model.objectProperties.filter((p) => edgePairs(p).some(([d, r]) => d === classIri || r === classIri)).length,
    subclasses: model.classes.filter((c) => (c.subClassOf || []).includes(classIri)).length,
  };
}

function attributesCount(model, classIri) {
  return model.datatypeProperties.filter((p) => iriList(p.domainIncludes).includes(classIri)).length;
}


// After a class has been dropped, or a domain resized or created: put each listed class in the
// innermost domain whose box contains the class's center. Returns [{ from, to, domain }] for the
// classes whose name changed, so the UI can say so.
export function syncMembership(model, classIris) {
  const changes = [];
  for (const iri of classIris) {
    const cls = classByIri(model, iri);
    if (!cls || !cls.layout) continue;
    const cx = cls.layout.x + (cls.layout.width || CLASS_W) / 2;
    const cy = cls.layout.y + 20;
    const target = domainAt(model, cx, cy);
    const targetId = target ? target.id : null;
    if ((cls.domainId || null) === targetId) continue;
    const before = cls.iri;
    const after = setClassDomain(model, before, targetId);
    changes.push({ from: before, to: after, domain: target ? target.label : null });
  }
  return changes;
}
