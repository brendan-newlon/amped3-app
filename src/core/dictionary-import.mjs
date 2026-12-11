// Dictionary CSV → Model. The inverse of dictionary.mjs: lets a dictionary downloaded from
// Amped (or edited in a spreadsheet) be opened again. A dictionary carries no drawing, so the
// result has no positions; autoLayout() places everything.

import { createModel } from './model.mjs';
import { DICTIONARY_COLUMNS } from './dictionary.mjs';

// RFC 4180-style CSV: quoted cells, "" for a quote, commas and newlines inside quotes.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuote = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuote) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') inQuote = false;
      else cell += ch;
    } else if (ch === '"') inQuote = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}

export function isDictionaryCsv(text) {
  const first = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0];
  return /"?graph_iri"?\s*,\s*"?iri"?/.test(first);
}

const list = (s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

export function dictionaryCsvToModel(text) {
  const [header, ...body] = parseCsv(text);
  if (!header) throw new Error('That dictionary file is empty.');
  const col = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  for (const needed of ['iri', 'type', 'label']) {
    if (!(needed in col)) throw new Error(`That dictionary file has no "${needed}" column. Expected columns: ${DICTIONARY_COLUMNS.join(', ')}.`);
  }
  const model = createModel();
  const rows = body.map((r) => Object.fromEntries(Object.keys(col).map((k) => [k, (r[col[k]] || '').trim()])));

  for (const r of rows.filter((x) => x.type === 'owl:Ontology')) {
    model.domains.push({
      id: r.iri, prefix: r.iri, namespace: r.graph_iri || undefined, label: r.label || r.iri,
      layout: null,
    });
  }
  const prefixOf = (r) => r.prefix || r.iri.slice(0, r.iri.indexOf(':') + 1) || ':';
  const domainFor = (prefix) => (model.domains.some((d) => d.id === prefix) ? prefix : null);

  for (const r of rows) {
    const prefix = prefixOf(r);
    if (r.type === 'owl:Class') {
      model.classes.push({
        iri: r.iri, prefix, label: r.label, domainId: domainFor(prefix),
        subClassOf: list(r.subClassOf).filter((i) => i !== `${prefix}Thing`), layout: null,
      });
    } else if (r.type === 'owl:DatatypeProperty') {
      model.datatypeProperties.push({
        iri: r.iri, prefix, label: r.label,
        domainIncludes: list(r.domainIncludes).join(', ') || undefined,
        rangeIncludes: (r.datatype || r.rangeIncludes) ? ((r.datatype || r.rangeIncludes).includes(':') ? (r.datatype || r.rangeIncludes) : `xsd:${r.datatype || r.rangeIncludes}`) : undefined,
        required: /^true$/i.test(r.required),
      });
    } else if (r.type === 'owl:ObjectProperty') {
      model.objectProperties.push({
        iri: r.iri, prefix, label: r.label,
        domainIncludes: list(r.domainIncludes).join(', ') || undefined,
        rangeIncludes: list(r.rangeIncludes).join(', ') || undefined,
        subPropertyOf: r.subPropertyOf || null,
      });
    }
  }
  return model;
}
