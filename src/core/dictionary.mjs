// Model → the flat "data dictionary" table shown in the Dictionary tab and exported as CSV.
// Same columns and ordering as Amped 2's read_drawio() output: arranged by prefix, graph,
// type, label; one row per domain (owl:Ontology), class and property. Subdomains are purely
// organizational and get no row.

import { iriList } from './model.mjs';

export const DICTIONARY_COLUMNS = [
  'graph_iri', 'iri', 'prefix', 'type', 'label', 'subClassOf', 'subPropertyOf',
  'domainIncludes', 'rangeIncludes', 'datatype', 'required',
];

const flag = (v) => (v ? 'TRUE' : '');

export function modelToDictionary(model) {
  const rows = [];
  const namespaceOf = new Map(model.domains.map((d) => [d.prefix, d.namespace || '']));
  const row = (o) => {
    const r = {};
    for (const c of DICTIONARY_COLUMNS) r[c] = o[c] == null ? '' : String(o[c]);
    return r;
  };

  for (const d of model.domains) {
    if (!d.prefix) continue;
    rows.push(row({ graph_iri: d.namespace, iri: d.prefix, prefix: d.prefix, type: 'owl:Ontology', label: d.label }));
  }
  for (const c of model.classes) {
    rows.push(row({
      graph_iri: namespaceOf.get(c.prefix), iri: c.iri, prefix: c.prefix, type: 'owl:Class', label: c.label,
      subClassOf: (c.subClassOf || []).join(', '),
    }));
  }
  for (const p of model.datatypeProperties) {
    const range = p.rangeIncludes || '';
    rows.push(row({
      graph_iri: namespaceOf.get(p.prefix), iri: p.iri, prefix: p.prefix, type: 'owl:DatatypeProperty', label: p.label,
      domainIncludes: iriList(p.domainIncludes).join(', '),
      rangeIncludes: range, datatype: range.startsWith('xsd:') ? range.slice(4) : range,
      required: flag(p.required),
    }));
  }
  for (const p of model.objectProperties) {
    rows.push(row({
      graph_iri: namespaceOf.get(p.prefix), iri: p.iri, prefix: p.prefix, type: 'owl:ObjectProperty', label: p.label,
      subPropertyOf: p.subPropertyOf, domainIncludes: iriList(p.domainIncludes).join(', '),
      rangeIncludes: iriList(p.rangeIncludes).join(', '),
    }));
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return rows.sort((a, b) =>
    cmp(a.prefix, b.prefix) || cmp(a.graph_iri, b.graph_iri) || cmp(a.type, b.type) || cmp(a.label, b.label));
}

export function dictionaryToCsv(rows) {
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [DICTIONARY_COLUMNS.map(q).join(',')];
  for (const r of rows) lines.push(DICTIONARY_COLUMNS.map((c) => q(r[c])).join(','));
  return `${lines.join('\n')}\n`;
}
