// Model → TriG. Matches Amped 2's data_dictionary_to_trig() shape (fixed prefixes, one
// @prefix per domain, named-graph-per-domain, implicit per-domain `Thing` top class, the
// `amped:` annotation vocabulary) — see docs/AMPED2-REFERENCE.md's "Generation" section.
//
// Named graphs are written as `prefix: { ... }`, exactly like Amped 2 (no GRAPH keyword).
// trig-parser.mjs accepts both forms; sparql-generator.mjs adds the GRAPH keyword that
// `INSERT DATA` needs.

import { positionGraphText } from './position-graph.mjs';

export const FIXED_PREFIXES = [
  ['', 'urn:default:'],
  ['rdf', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'],
  ['rdfs', 'http://www.w3.org/2000/01/rdf-schema#'],
  ['owl', 'http://www.w3.org/2002/07/owl#'],
  ['xsd', 'http://www.w3.org/2001/XMLSchema#'],
  ['so', 'https://schema.org/'],
  ['vann', 'http://purl.org/vocab/vann/'],
  ['amped', 'urn:amped:'],
];

export function escapeLiteral(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function resourceBlock(iri, type, clauses) {
  const lines = [`  ${iri} a ${type} ;`];
  clauses.forEach((c, i) => {
    lines.push(`    ${c} ${i === clauses.length - 1 ? '.' : ';'}`);
  });
  return `${lines.join('\n')}\n\n`;
}

function classResource(cls) {
  const clauses = [`rdfs:label "${escapeLiteral(cls.label)}"`];
  let subClassOf = cls.subClassOf && cls.subClassOf.length ? cls.subClassOf.slice() : [];
  // A class with no parent inside its own domain implicitly subclasses that domain's Thing
  // (a parent in another domain doesn't count) — except in the default graph, which has no
  // Thing resource. See AMPED2-REFERENCE.md.
  if (cls.prefix !== ':' && !subClassOf.some((iri) => iri.startsWith(cls.prefix))) {
    subClassOf.push(`${cls.prefix}Thing`);
  }
  if (subClassOf.length) clauses.push(`rdfs:subClassOf ${subClassOf.join(', ')}`);
  if (cls.dashed) clauses.push('amped:is-dashed true');
  return resourceBlock(cls.iri, 'owl:Class', clauses);
}

function datatypePropertyResource(p) {
  const clauses = [`rdfs:label "${escapeLiteral(p.label)}"`];
  if (p.domainIncludes) clauses.push(`so:domainIncludes ${p.domainIncludes}`);
  if (p.rangeIncludes) clauses.push(`so:rangeIncludes ${p.rangeIncludes}`);
  if (p.required) clauses.push('amped:is-required true');
  return resourceBlock(p.iri, 'owl:DatatypeProperty', clauses);
}

function objectPropertyResource(p) {
  const clauses = [`rdfs:label "${escapeLiteral(p.label)}"`];
  if (p.subPropertyOf) clauses.push(`rdfs:subPropertyOf ${p.subPropertyOf}`);
  if (p.domainIncludes) clauses.push(`so:domainIncludes ${p.domainIncludes}`);
  if (p.rangeIncludes) clauses.push(`so:rangeIncludes ${p.rangeIncludes}`);
  if (p.dashed) clauses.push('amped:is-dashed true');
  return resourceBlock(p.iri, 'owl:ObjectProperty', clauses);
}

function serializeResources(classes, dtProps, objProps) {
  let out = '';
  for (const c of classes) out += classResource(c);
  for (const p of dtProps) out += datatypePropertyResource(p);
  for (const p of objProps) out += objectPropertyResource(p);
  return out;
}

export const byPrefix = (list, prefix) => list.filter((x) => x.prefix === prefix);

export function modelToTrig(model) {
  const realDomains = model.domains.filter((d) => d.namespace);

  const prefixLines = FIXED_PREFIXES.map(([p, ns]) => `@prefix ${p}: <${ns}> .`);
  for (const d of realDomains) prefixLines.push(`@prefix ${d.prefix} <${d.namespace}> .`);
  let out = `${prefixLines.join('\n')}\n\n`;

  const defaultClasses = byPrefix(model.classes, ':');
  const defaultDt = byPrefix(model.datatypeProperties, ':');
  const defaultObj = byPrefix(model.objectProperties, ':');
  if (defaultClasses.length || defaultDt.length || defaultObj.length) {
    out += '# Default graph\n{\n\n';
    out += serializeResources(defaultClasses, defaultDt, defaultObj);
    out += '}\n\n';
  }

  for (const d of realDomains) {
    out += `# ${d.label}\n${d.prefix} {\n\n`;
    out += resourceBlock(d.prefix, 'owl:Ontology', [
      `vann:preferredNamespacePrefix "${d.prefix}"`,
      `rdfs:label "${escapeLiteral(d.label)}"`,
    ]);
    out += resourceBlock(`${d.prefix}Thing`, 'owl:Class', [
      `rdfs:label "${escapeLiteral(d.label)} Thing"`,
      `rdfs:comment "Top level class for the ${escapeLiteral(d.label)} domain."`,
    ]);
    out += serializeResources(
      byPrefix(model.classes, d.prefix),
      byPrefix(model.datatypeProperties, d.prefix),
      byPrefix(model.objectProperties, d.prefix),
    );
    out += '}\n\n';
  }

  out += positionGraphText(model);
  return `${out.trimEnd()}\n`;
}
