// Editing a Dictionary cell, decided in one place and testable without a browser.
//
// planCellEdit() looks at an edit before anything changes and says either
//   { ok: true, label, apply(model) }                       — it can be applied, or
//   { ok: false, problem, suggestions, actions }            — it can't, and here is how to fix it:
//     suggestions: [{ label, value }]   other values for the same cell that would work
//     actions:     [{ label, apply(model) }]   bigger fixes ("rename the class everywhere")
// A problem never changes the Model; the user picks a suggestion or action, or edits again.

import {
  iriList, iriFor, findItem, renameLabel, renameProblem, labelProblem, cloneModel,
} from './model.mjs';
import {
  setDomainInfo, setClassDomain, createClass, addSubclass, reprefixProperty,
} from './model-ops.mjs';
import { edgePairs } from './layout.mjs';
import { XSD_TYPES, AMPED_DATATYPES, closestMatches } from './vocab.mjs';

const cellList = (text) => String(text || '').split(',').map((s) => s.trim()).filter(Boolean);
const topDomainFor = (model, prefix) => model.domains.find((d) => d.prefix === prefix);
const splitIri = (iri) => { const i = String(iri).indexOf(':'); return i < 0 ? ['', String(iri)] : [iri.slice(0, i + 1), iri.slice(i + 1)]; };
const localToLabel = (local) => local.replace(/_/g, ' ');

export const DATATYPE_NAMES = [...new Set([...AMPED_DATATYPES, ...XSD_TYPES.map(([n]) => n)])];

// ---- operations that the dictionary needs and the diagram doesn't ------------------------

// Give a class a new full name such as "fac:Plant". A different prefix moves it into the domain
// that uses that prefix. Every reference everywhere follows. Returns { iri } or { problem }.
export function renameClassIri(model, oldIri, newIri) {
  const cls = model.classes.find((c) => c.iri === oldIri);
  if (!cls) return { problem: 'That class no longer exists.' };
  const [prefix, local] = splitIri(newIri.trim());
  if (!prefix || !local) return { problem: `A class name has a prefix and a name, like ${cls.prefix}${cls.label.replace(/ /g, '_')}.` };
  const label = localToLabel(local);
  const bad = labelProblem(label);
  if (bad) return { problem: bad };
  let domain = null;
  if (prefix !== cls.prefix) {
    domain = prefix === ':' ? { id: null } : topDomainFor(model, prefix);
    if (!domain) return { problem: `No domain uses the prefix "${prefix}". The prefixes in this model are ${model.domains.map((d) => d.prefix).join(', ') || '(none yet)'}.` };
  }
  let iri = oldIri;
  if (label !== cls.label) {
    const clash = renameProblem(model, oldIri, label);
    if (clash) return { problem: clash };
    iri = renameLabel(model, oldIri, label);
  }
  if (domain) {
    if (findItem(model, iriFor(prefix, label)) && iriFor(prefix, label) !== iri) return { problem: `"${label}" is already used in that domain.` };
    iri = setClassDomain(model, iri, domain.id);
  }
  return { iri };
}

// Turn an attribute into a relationship, or the other way round, keeping its name and the
// classes it is on. The side that has no meaning any more (the data type, or the target class)
// is left empty so the dictionary and the diagram flag it until it is filled in.
export function convertPropertyType(model, iri, to) {
  if (to === 'object') {
    const p = model.datatypeProperties.find((x) => x.iri === iri);
    if (!p) return null;
    model.datatypeProperties = model.datatypeProperties.filter((x) => x !== p);
    const rel = { iri: p.iri, prefix: p.prefix, label: p.label, domainIncludes: p.domainIncludes, rangeIncludes: undefined, subPropertyOf: null };
    model.objectProperties.push(rel);
    return rel;
  }
  const p = model.objectProperties.find((x) => x.iri === iri);
  if (!p) return null;
  model.objectProperties = model.objectProperties.filter((x) => x !== p);
  const classes = [...new Set(edgePairs(p).map(([d]) => d).filter(Boolean))];
  const attr = { iri: p.iri, prefix: p.prefix, label: p.label, domainIncludes: classes.join(', ') || undefined, rangeIncludes: undefined, required: false };
  model.datatypeProperties.push(attr);
  return attr;
}

// ---- suggestions ------------------------------------------------------------------------

export function cellOptions(model, row, col) {
  const classes = model.classes.map((c) => c.iri);
  if (col === 'domainIncludes' || (col === 'rangeIncludes' && row.type === 'owl:ObjectProperty') || col === 'subClassOf') return classes;
  if (col === 'subPropertyOf') return model.objectProperties.filter((p) => p.iri !== row.iri).map((p) => p.iri);
  if (col === 'datatype') return DATATYPE_NAMES;
  if (col === 'rangeIncludes') return DATATYPE_NAMES.map((n) => `xsd:${n}`);
  if (col === 'type') return ['owl:DatatypeProperty', 'owl:ObjectProperty'];
  if (col === 'graph_iri' && row.type !== 'owl:Ontology') return model.domains.filter((d) => d.namespace).map((d) => d.namespace);
  if (col === 'prefix' || (col === 'iri' && row.type === 'owl:Class')) return classes;
  return [];
}

const planChips = (options, typed, col) => closestMatches(options, typed).map((value) => ({ label: value, value, col }));

// ---- the planner ------------------------------------------------------------------------

const planOk = (label, apply) => ({ ok: true, label, apply });
const planNo = (problem, suggestions = [], actions = []) => ({ ok: false, problem, suggestions, actions });

// For a cell that lists classes (domain, range, parents). `oldTokens` is what was there.
function planClassList(model, row, col, value, onOk) {
  const tokens = cellList(value);
  const classes = new Set(model.classes.map((c) => c.iri));
  const unknown = tokens.filter((t) => !classes.has(t));
  if (!unknown.length) return onOk(tokens);
  const oldTokens = cellList(row[col]);
  const missing = unknown[0];
  const [prefix] = splitIri(missing);
  const domain = prefix === ':' ? { id: null } : topDomainFor(model, prefix);
  const actions = [];
  const removed = oldTokens.filter((t) => classes.has(t) && !tokens.includes(t));
  if (unknown.length === 1 && removed.length === 1 && domain) {
    actions.push({
      label: `Rename the class ${removed[0]} to ${missing}, everywhere it appears`,
      apply: (m) => { const r = renameClassIri(m, removed[0], missing); if (r.problem) throw new Error(r.problem); },
    });
  }
  if (unknown.length === 1 && domain && !labelProblem(localToLabel(splitIri(missing)[1]))) {
    actions.push({
      label: `Add a new class ${missing} and use it here`,
      apply: (m) => {
        const c = createClass(m, { label: localToLabel(splitIri(missing)[1]), domainId: domain.id });
        const fixed = tokens.map((t) => (t === missing ? c.iri : t));
        const result = onOk(fixed);
        if (result.ok) result.apply(m);
      },
    });
  }
  const where = domain ? '' : ` No domain uses the prefix "${prefix || '(none)'}".`;
  const all = model.classes.map((c) => c.iri);
  const near = planChips(all, missing, col);
  return planNo(`"${missing}" isn't a class in this model.${where}`, near.length ? near : all.slice(0, 5).map((value) => ({ label: value, value, col })), actions);
}

function planDomainRow(model, row, col, value) {
  const dom = model.domains.find((d) => d.prefix === row.iri);
  if (!dom) return planNo('That domain no longer exists.');
  const patch = col === 'label' ? { label: value } : col === 'graph_iri' ? { namespace: value } : { prefix: value };
  const probe = cloneModel(model);
  const bad = setDomainInfo(probe, dom.id, patch);
  if (bad) return planNo(bad, col === 'graph_iri' ? [{ label: `urn:${dom.label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}:`, value: `urn:${dom.label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}:`, col }] : []);
  return planOk('Edit domain', (m) => setDomainInfo(m, dom.id, patch));
}

function planDatatypeValue(model, row, col, value) {
  const bare = value.replace(/^xsd:/i, '');
  if (!bare) return planOk('Clear data type', (m) => { findItem(m, row.iri).rangeIncludes = undefined; });
  const match = DATATYPE_NAMES.find((n) => n.toLowerCase() === bare.toLowerCase());
  if (!match) {
    const near = closestMatches(DATATYPE_NAMES, bare);
    return planNo(`"${value}" isn't an XSD data type. A data type looks like xsd:string.`, (near.length ? near : AMPED_DATATYPES).map((n) => ({ label: `xsd:${n}`, value: `xsd:${n}`, col })));
  }
  // Amped's own list keeps its spelling (datetime); the standard names keep theirs (dateTime).
  const name = AMPED_DATATYPES.includes(bare) ? bare : match;
  return planOk('Edit data type', (m) => { findItem(m, row.iri).rangeIncludes = `xsd:${name}`; });
}

export function planCellEdit(model, row, col, value) {
  const text = String(value == null ? '' : value).trim();
  const iri = row.iri;

  if (row.type === 'owl:Ontology') return planDomainRow(model, row, col, text);

  if (col === 'label') {
    const bad = renameProblem(model, iri, text);
    return bad ? planNo(bad) : planOk('Rename', (m) => renameLabel(m, iri, text));
  }

  if (col === 'type') {
    const to = text === 'owl:ObjectProperty' ? 'object' : text === 'owl:DatatypeProperty' ? 'datatype' : null;
    if (!to) return planNo(`A ${row.type === 'owl:Class' ? 'class' : 'property'} type is owl:DatatypeProperty (holds a value) or owl:ObjectProperty (points at a class).`,
      cellOptions(model, row, 'type').map((v) => ({ label: v, value: v, col })));
    if (row.type === 'owl:Class') return planNo('A class stays a class. Only attributes and relationships can change type.');
    if ((to === 'object') === (row.type === 'owl:ObjectProperty')) return planOk('No change', () => {});
    return planOk(to === 'object' ? 'Make relationship' : 'Make attribute', (m) => convertPropertyType(m, iri, to));
  }

  if (row.type === 'owl:Class') {
    if (col === 'iri') {
      const probe = cloneModel(model);
      const r = renameClassIri(probe, iri, text);
      if (r.problem) return planNo(r.problem, model.domains.map((d) => ({ label: `${d.prefix}${splitIri(iri)[1]}`, value: `${d.prefix}${splitIri(iri)[1]}`, col })).slice(0, 5));
      return planOk('Rename', (m) => renameClassIri(m, iri, text));
    }
    if (col === 'graph_iri') {
      const dom = model.domains.find((d) => (d.namespace === text || d.prefix === text || d.label === text));
      if (!dom) return planNo(`"${text}" isn't a domain's namespace in this model.`, cellOptions(model, row, 'graph_iri').map((v) => ({ label: v, value: v, col })));
      return planOk('Move class', (m) => setClassDomain(m, iri, dom.id));
    }
    if (col === 'subClassOf') {
      return planClassList(model, row, col, text, (tokens) => {
        const probe = cloneModel(model);
        probe.classes.find((c) => c.iri === iri).subClassOf = [];
        for (const t of tokens) { const p = addSubclass(probe, iri, t); if (p) return planNo(p); }
        return planOk('Edit parents', (m) => { m.classes.find((c) => c.iri === iri).subClassOf = tokens; });
      });
    }
    return planNo('That cell can\'t be edited.');
  }

  if (col === 'domainIncludes' || (col === 'rangeIncludes' && row.type === 'owl:ObjectProperty')) {
    return planClassList(model, row, col, text, (tokens) => planOk('Edit classes', (m) => {
      const p = findItem(m, iri);
      p[col] = tokens.join(', ') || undefined;
      if (row.type === 'owl:ObjectProperty') {
        if (col === 'domainIncludes' && tokens.length) delete p.looseStart;
        if (col === 'rangeIncludes' && tokens.length) delete p.looseEnd;
        const source = m.classes.find((c) => c.iri === iriList(p.domainIncludes)[0]);
        if (source && source.prefix !== p.prefix) reprefixProperty(m, p, source.prefix);
      }
    }));
  }

  if (row.type === 'owl:DatatypeProperty') {
    if (col === 'datatype' || col === 'rangeIncludes') return planDatatypeValue(model, row, col, text);
    if (col === 'required') return planOk('Edit required', (m) => { findItem(m, iri).required = /^true$/i.test(text); });
  }

  if (row.type === 'owl:ObjectProperty' && col === 'subPropertyOf') {
    if (!text) return planOk('Edit sub-property', (m) => { findItem(m, iri).subPropertyOf = null; });
    const others = model.objectProperties.filter((p) => p.iri !== iri).map((p) => p.iri);
    if (text === iri) return planNo('A relationship can\'t be a sub-property of itself.');
    if (!others.includes(text)) {
      return planNo(`"${text}" isn't a relationship in this model.${others.length ? '' : ' Add the more general relationship first.'}`, planChips(others, text, col));
    }
    const chain = [];
    for (let cur = text; cur; cur = (model.objectProperties.find((p) => p.iri === cur) || {}).subPropertyOf) {
      if (cur === iri) return planNo(`That would make a loop: ${text} is already a sub-property of ${iri}.`);
      if (chain.includes(cur)) break;
      chain.push(cur);
    }
    return planOk('Edit sub-property', (m) => { findItem(m, iri).subPropertyOf = text; });
  }

  return planNo('That cell can\'t be edited.');
}

// Which cells of each row type can be edited.
export const EDITABLE_COLUMNS = {
  'owl:Ontology': ['label', 'graph_iri', 'prefix'],
  'owl:Class': ['iri', 'label', 'graph_iri', 'subClassOf'],
  'owl:DatatypeProperty': ['label', 'type', 'domainIncludes', 'rangeIncludes', 'datatype', 'required'],
  'owl:ObjectProperty': ['label', 'type', 'subPropertyOf', 'domainIncludes', 'rangeIncludes'],
};
