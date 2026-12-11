// The single normalized Model every view (Table/Diagram/TriG/Rules) projects from and
// edits back into. See docs/AMPED3-ARCHITECTURE.md's "Core principle" section for the
// schema shape and the sub-decisions (rename cascade, TriG-apply-on-blur, etc.) this
// module encodes.

export function createModel() {
  return {
    domains: [],
    classes: [],
    datatypeProperties: [],
    objectProperties: [],
    rules: [],
  };
}

export function findDomainByPrefix(model, prefix) {
  return model.domains.find((d) => d.prefix === prefix);
}

export function findClass(model, iri) {
  return model.classes.find((c) => c.iri === iri);
}

export function findProperty(model, iri) {
  return (
    model.datatypeProperties.find((p) => p.iri === iri) ||
    model.objectProperties.find((p) => p.iri === iri)
  );
}

export function addDomain(model, domain) {
  model.domains.push(domain);
  return domain;
}

export function addClass(model, cls) {
  model.classes.push(cls);
  return cls;
}

export function addDatatypeProperty(model, prop) {
  model.datatypeProperties.push(prop);
  return prop;
}

export function addObjectProperty(model, prop) {
  model.objectProperties.push(prop);
  return prop;
}

export function addRule(model, rule) {
  model.rules.push(rule);
  return rule;
}

export function iriFor(prefix, label) {
  return prefix + String(label).replace(/ /g, '_');
}

// domainIncludes/rangeIncludes hold one IRI, or several joined as "a, b" when the same
// property label is drawn on more than one class (Amped 2 merges those into one property).
export function iriList(value) {
  return value ? String(value).split(',').map((s) => s.trim()).filter(Boolean) : [];
}

export function appendIri(value, iri) {
  const list = iriList(value);
  if (iri && !list.includes(iri)) list.push(iri);
  return list.length ? list.join(', ') : undefined;
}

export function findItem(model, iri) {
  return (
    model.classes.find((c) => c.iri === iri) ||
    model.datatypeProperties.find((p) => p.iri === iri) ||
    model.objectProperties.find((p) => p.iri === iri)
  );
}

// Point every reference to oldIri (subClassOf, domainIncludes, rangeIncludes, subPropertyOf)
// at newIri. Does not touch the item that owns oldIri itself.
export function repointReferences(model, oldIri, newIri) {
  const repoint = (value) => {
    const list = iriList(value);
    if (!list.includes(oldIri)) return value;
    return list.map((iri) => (iri === oldIri ? newIri : iri)).join(', ');
  };
  for (const c of model.classes) {
    if (!c.subClassOf) continue;
    c.subClassOf = c.subClassOf.map((iri) => (iri === oldIri ? newIri : iri));
  }
  for (const p of model.datatypeProperties) {
    p.domainIncludes = repoint(p.domainIncludes);
  }
  for (const p of model.objectProperties) {
    p.domainIncludes = repoint(p.domainIncludes);
    p.rangeIncludes = repoint(p.rangeIncludes);
    if (p.subPropertyOf === oldIri) p.subPropertyOf = newIri;
  }
}

// Renaming a class/property label cascades: IRI = prefix + label, so every
// domainIncludes/rangeIncludes/subClassOf/subPropertyOf reference to the old IRI must be
// repointed to the new IRI rather than orphaned. See AMPED3-ARCHITECTURE.md's
// "Sub-decisions" list — this is a rename, not a delete+recreate.
export function renameLabel(model, oldIri, newLabel) {
  const item = findItem(model, oldIri);
  if (!item) throw new Error(`renameLabel: no item with iri ${oldIri}`);
  const newIri = iriFor(item.prefix, newLabel);
  item.label = newLabel;
  item.iri = newIri;
  if (newIri !== oldIri) repointReferences(model, oldIri, newIri);
  return newIri;
}

// Why a label can't be used as a name, or null when it's fine. Names become part of an IRI,
// so they stay to letters, digits, spaces, hyphens, underscores and dots.
export function labelProblem(label) {
  const text = String(label == null ? '' : label).trim();
  if (!text) return 'A name is required.';
  if (!/^[\p{L}\p{N} _.\-]+$/u.test(text)) {
    return 'Names can use letters, numbers, spaces, hyphens, underscores and dots.';
  }
  return null;
}

// Why renaming oldIri's item to newLabel isn't allowed (bad name, or the new IRI is taken).
export function renameProblem(model, oldIri, newLabel) {
  const bad = labelProblem(newLabel);
  if (bad) return bad;
  const item = findItem(model, oldIri);
  if (!item) return 'That item no longer exists.';
  const newIri = iriFor(item.prefix, String(newLabel).trim());
  if (newIri !== oldIri && findItem(model, newIri)) return `"${String(newLabel).trim()}" is already used in this domain.`;
  return null;
}

// A label for a new item that doesn't collide: base, "base 2", "base 3", ...
export function uniqueLabel(model, prefix, base, ignoreIri) {
  let n = 1;
  for (;;) {
    const label = n === 1 ? base : `${base} ${n}`;
    const iri = iriFor(prefix, label);
    if (iri === ignoreIri || !findItem(model, iri)) return label;
    n += 1;
  }
}

let uidCounter = 0;
export function uid(tag = 'n') {
  uidCounter += 1;
  return `${tag}${Date.now().toString(36)}${uidCounter}`;
}

export function cloneModel(model) {
  return JSON.parse(JSON.stringify(model));
}

// Sessions saved before domains stopped nesting may still hold sub-domains: fold each one into
// the domain that contained it (its classes move there) and drop the old fields.
export function dropSubdomains(model) {
  const byId = new Map(model.domains.map((d) => [d.id, d]));
  const owner = (d) => {
    let cur = d;
    for (let guard = 0; cur && (cur.parentId || cur.isSubdomain) && guard < 30; guard += 1) cur = byId.get(cur.parentId) || null;
    return cur;
  };
  const target = new Map();
  for (const d of model.domains) if (d.parentId || d.isSubdomain) target.set(d.id, owner(d));
  for (const c of model.classes) {
    if (target.has(c.domainId)) { const t = target.get(c.domainId); c.domainId = t ? t.id : null; }
  }
  model.domains = model.domains.filter((d) => !target.has(d.id));
  for (const d of model.domains) { delete d.parentId; delete d.isSubdomain; }
  return model;
}
