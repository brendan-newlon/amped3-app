// Model → TriG in SHACL style. Same graph layout as trig-generator.mjs (one named graph per
// domain, a default graph for unassigned items), but:
//   - every class is a node shape that is also a class (`a sh:NodeShape, rdfs:Class`);
//   - a property is no longer described by so:domainIncludes / so:rangeIncludes: each class
//     lists property shapes with `sh:property`, and each shape says `sh:path`, plus
//     `sh:datatype` (attributes) or `sh:class` (relationships), `sh:minCount 1` for required
//     attributes;
//   - the property itself is still declared (label, sub-property, dashed) so it exists even
//     when no class uses it yet.
// trig-parser.mjs reads this form back.

import { FIXED_PREFIXES, escapeLiteral, resourceBlock, byPrefix } from './trig-generator.mjs';
import { positionGraphText } from './position-graph.mjs';
import { iriList } from './model.mjs';
import { edgePairs } from './layout.mjs';

export const SHACL_NS = 'http://www.w3.org/ns/shacl#';

const localOf = (iri) => iri.slice(iri.indexOf(':') + 1);
const keyOf = (iri) => (iri.startsWith(':') ? iri.slice(1) : iri.replace(/^([^:]*):/, '$1_'));

function shapeIri(cls, propIri, suffix = '') {
  return `${cls.prefix}${localOf(cls.iri)}__${keyOf(propIri)}${suffix}`;
}

// Every property shape a class owns: [{ iri, clauses }]
function shapesForClass(model, cls) {
  const shapes = [];
  for (const p of model.datatypeProperties) {
    if (!iriList(p.domainIncludes).includes(cls.iri)) continue;
    const clauses = [`sh:path ${p.iri}`, `sh:name "${escapeLiteral(p.label)}"`];
    if (p.rangeIncludes) clauses.push(`sh:datatype ${p.rangeIncludes}`);
    if (p.required) clauses.push('sh:minCount 1');
    shapes.push({ iri: shapeIri(cls, p.iri), clauses });
  }
  for (const p of model.objectProperties) {
    const pairs = edgePairs(p).filter(([d]) => d === cls.iri);
    pairs.forEach(([, range]) => {
      const clauses = [`sh:path ${p.iri}`, `sh:name "${escapeLiteral(p.label)}"`];
      if (range) clauses.push(`sh:class ${range}`);
      clauses.push('sh:nodeKind sh:IRI');
      shapes.push({ iri: shapeIri(cls, p.iri, range ? `__to_${localOf(range)}` : ''), clauses });
    });
  }
  return shapes;
}

// Relationships with no start class can't hang off a node shape: keep their range in a
// standalone property shape so nothing is lost.
function standaloneShapes(model, prefix) {
  const out = [];
  for (const p of model.objectProperties.filter((x) => x.prefix === prefix)) {
    for (const [domain, range] of edgePairs(p)) {
      if (domain) continue;
      const clauses = [`sh:path ${p.iri}`, `sh:name "${escapeLiteral(p.label)}"`];
      if (range) clauses.push(`sh:class ${range}`);
      clauses.push('sh:nodeKind sh:IRI');
      out.push({ iri: `${prefix}${localOf(p.iri)}__unattached${range ? `__to_${localOf(range)}` : ''}`, clauses });
    }
  }
  return out;
}

function serializeShacl(model, classes, dtProps, objProps, prefix) {
  let out = '';
  const allShapes = [];
  for (const cls of classes) {
    const clauses = [`rdfs:label "${escapeLiteral(cls.label)}"`];
    const subClassOf = (cls.subClassOf || []).slice();
    if (cls.prefix !== ':' && !subClassOf.some((iri) => iri.startsWith(cls.prefix))) subClassOf.push(`${cls.prefix}Thing`);
    if (subClassOf.length) clauses.push(`rdfs:subClassOf ${subClassOf.join(', ')}`);
    if (cls.dashed) clauses.push('amped:is-dashed true');
    const shapes = shapesForClass(model, cls);
    if (shapes.length) clauses.push(`sh:property ${shapes.map((s) => s.iri).join(', ')}`);
    out += resourceBlock(cls.iri, 'sh:NodeShape, rdfs:Class', clauses);
    allShapes.push(...shapes);
  }
  for (const p of dtProps) {
    out += resourceBlock(p.iri, 'owl:DatatypeProperty', [`rdfs:label "${escapeLiteral(p.label)}"`]);
  }
  for (const p of objProps) {
    const clauses = [`rdfs:label "${escapeLiteral(p.label)}"`];
    if (p.subPropertyOf) clauses.push(`rdfs:subPropertyOf ${p.subPropertyOf}`);
    if (p.dashed) clauses.push('amped:is-dashed true');
    out += resourceBlock(p.iri, 'owl:ObjectProperty', clauses);
  }
  allShapes.push(...standaloneShapes(model, prefix));
  for (const s of allShapes) out += resourceBlock(s.iri, 'sh:PropertyShape', s.clauses);
  return out;
}

export function modelToShacl(model) {
  const realDomains = model.domains.filter((d) => d.namespace);
  const prefixLines = [...FIXED_PREFIXES, ['sh', SHACL_NS]].map(([p, ns]) => `@prefix ${p}: <${ns}> .`);
  for (const d of realDomains) prefixLines.push(`@prefix ${d.prefix} <${d.namespace}> .`);
  let out = `${prefixLines.join('\n')}\n\n`;

  const dc = byPrefix(model.classes, ':');
  const dd = byPrefix(model.datatypeProperties, ':');
  const dobj = byPrefix(model.objectProperties, ':');
  if (dc.length || dd.length || dobj.length) {
    out += '# Default graph\n{\n\n';
    out += serializeShacl(model, dc, dd, dobj, ':');
    out += '}\n\n';
  }

  for (const d of realDomains) {
    out += `# ${d.label}\n${d.prefix} {\n\n`;
    out += resourceBlock(d.prefix, 'owl:Ontology', [
      `vann:preferredNamespacePrefix "${d.prefix}"`,
      `rdfs:label "${escapeLiteral(d.label)}"`,
    ]);
    out += resourceBlock(`${d.prefix}Thing`, 'sh:NodeShape, rdfs:Class', [
      `rdfs:label "${escapeLiteral(d.label)} Thing"`,
      `rdfs:comment "Top level class for the ${escapeLiteral(d.label)} domain."`,
    ]);
    out += serializeShacl(
      model,
      byPrefix(model.classes, d.prefix),
      byPrefix(model.datatypeProperties, d.prefix),
      byPrefix(model.objectProperties, d.prefix),
      d.prefix,
    );
    out += '}\n\n';
  }
  out += positionGraphText(model);
  return `${out.trimEnd()}\n`;
}
