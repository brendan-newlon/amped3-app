// Model → Mermaid diagram text (https://mermaid.js.org), as an alternative to the draw.io file.
// Two flavours:
//   'class'  a class diagram: domains as groups, attributes as members, inheritance arrows and
//            labelled relationships. Shows everything the model holds.
//   'er'     an entity-relationship diagram: attributes with PK/FK markers and relationships. It
//            has no groups or inheritance, so those are written as labelled relationships.
// Plain text out; paste it into any Mermaid renderer (GitHub, Notion, mermaid.live, ...).

import { iriList } from './model.mjs';
import { edgePairs, attributesOf } from './layout.mjs';

const idOf = (iri) => {
  const i = iri.indexOf(':');
  const prefix = iri.slice(0, i).replace(/[^A-Za-z0-9]/g, '');
  const local = iri.slice(i + 1).replace(/[^A-Za-z0-9_]/g, '_');
  return `${prefix ? `${prefix}_` : ''}${local}`.replace(/^(\d)/, '_$1');
};
const quote = (s) => String(s).replace(/"/g, "'");
const typeOf = (p) => (p.rangeIncludes || 'xsd:string').replace(/^xsd:/, '').replace(/[^A-Za-z0-9_]/g, '') || 'string';
const nameOf = (p) => p.iri.slice(p.iri.indexOf(':') + 1).replace(/[^A-Za-z0-9_]/g, '_');

function classDiagram(model) {
  const out = ['classDiagram', '  direction LR'];
  const block = (c, indent) => {
    const lines = [`${indent}class ${idOf(c.iri)}["${quote(c.label)}"] {`];
    for (const p of attributesOf(model, c.iri)) {
      const marks = p.required ? 'required' : '';
      lines.push(`${indent}  +${typeOf(p)} ${nameOf(p)}${marks ? ` ${marks}` : ''}`);
    }
    lines.push(`${indent}}`);
    return lines;
  };
  const placed = new Set();
  for (const d of model.domains) {
    const members = model.classes.filter((c) => c.prefix === d.prefix);
    if (!members.length) continue;
    out.push(`  namespace ${d.label.replace(/[^A-Za-z0-9_]/g, '_') || 'Domain'} {`);
    for (const c of members) { out.push(...block(c, '    ')); placed.add(c.iri); }
    out.push('  }');
  }
  for (const c of model.classes) if (!placed.has(c.iri)) out.push(...block(c, '  '));
  for (const c of model.classes) {
    for (const parent of c.subClassOf || []) {
      if (model.classes.some((x) => x.iri === parent)) out.push(`  ${idOf(parent)} <|-- ${idOf(c.iri)}`);
    }
  }
  for (const p of model.objectProperties) {
    for (const [d, r] of edgePairs(p)) {
      if (d && r) out.push(`  ${idOf(d)} --> ${idOf(r)} : ${quote(p.label)}`);
    }
  }
  return `${out.join('\n')}\n`;
}

function erDiagram(model) {
  const out = ['erDiagram'];
  for (const c of model.classes) {
    out.push(`  ${idOf(c.iri)}["${quote(c.label)}"] {`);
    for (const p of attributesOf(model, c.iri)) {
      out.push(`    ${typeOf(p)} ${nameOf(p)}${p.required ? ' "required"' : ''}`);
    }
    out.push('  }');
  }
  for (const c of model.classes) {
    for (const parent of c.subClassOf || []) {
      if (model.classes.some((x) => x.iri === parent)) out.push(`  ${idOf(c.iri)} }o--|| ${idOf(parent)} : "is a"`);
    }
  }
  for (const p of model.objectProperties) {
    for (const [d, r] of edgePairs(p)) {
      if (d && r) out.push(`  ${idOf(d)} }o--o{ ${idOf(r)} : "${quote(p.label)}"`);
    }
  }
  return `${out.join('\n')}\n`;
}

export function modelToMermaid(model, kind = 'class') {
  return kind === 'er' ? erDiagram(model) : classDiagram(model);
}
