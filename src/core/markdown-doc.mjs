// Model → a readable Markdown data dictionary: one section per domain, a table per class with its
// attributes, then the relationships. For wikis, READMEs and review documents.

import { attributesOf, edgePairs } from './layout.mjs';

const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const local = (iri) => iri.slice(iri.indexOf(':') + 1);

export function modelToMarkdown(model, title = 'Data dictionary') {
  const out = [`# ${title}`, ''];
  const labelOf = (iri) => (model.classes.find((c) => c.iri === iri) || { label: local(iri) }).label;
  const groups = [
    ...model.domains.map((d) => ({ heading: d.label, ns: d.namespace, classes: model.classes.filter((c) => c.prefix === d.prefix) })),
  ];
  const loose = model.classes.filter((c) => !c.domainId && !model.domains.some((d) => d.prefix === c.prefix));
  if (loose.length) groups.push({ heading: 'Not in a domain', ns: '', classes: loose });
  for (const g of groups) {
    if (!g.classes.length) continue;
    out.push(`## ${g.heading}`, '');
    if (g.ns) out.push(`Namespace: \`${g.ns}\``, '');
    for (const c of g.classes) {
      out.push(`### ${c.label}`, '', `IRI: \`${c.iri}\``);
      const parents = (c.subClassOf || []).map(labelOf);
      if (parents.length) out.push('', `Subclass of: ${parents.join(', ')}`);
      if (c.comment) out.push('', c.comment);
      const attrs = attributesOf(model, c.iri);
      if (attrs.length) {
        out.push('', '| Attribute | Type | Required |', '|---|---|---|');
        for (const p of attrs) out.push(`| ${cell(p.label)} | ${cell((p.rangeIncludes || '').replace(/^xsd:/, ''))} | ${p.required ? 'yes' : ''} |`);
      }
      out.push('');
    }
  }
  const rels = [];
  for (const p of model.objectProperties) for (const [d, r] of edgePairs(p)) if (d && r) rels.push(`| ${cell(labelOf(d))} | ${cell(p.label)} | ${cell(labelOf(r))} |`);
  if (rels.length) out.push('## Relationships', '', '| From | Relationship | To |', '|---|---|---|', ...rels, '');
  return `${out.join('\n')}`;
}
