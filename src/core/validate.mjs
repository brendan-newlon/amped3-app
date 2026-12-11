// Checks the Model for things a modeler would want to know about. Each problem names what
// it's about so the UI can jump to it. Nothing here blocks editing — problems are shown, not
// forbidden — except where an edit function itself refuses.

import { iriList } from './model.mjs';
import { edgePairs } from './layout.mjs';

const BUILTIN_RANGES = /^xsd:/;

export function validateModel(model) {
  const problems = [];
  const add = (severity, message, target) => problems.push({ severity, message, target });
  const classIris = new Set(model.classes.map((c) => c.iri));
  for (const d of model.domains) if (d.prefix) classIris.add(`${d.prefix}Thing`);
  const propIris = new Set([...model.datatypeProperties, ...model.objectProperties].map((p) => p.iri));

  const seen = new Map();
  for (const item of [...model.classes, ...model.datatypeProperties, ...model.objectProperties]) {
    if (seen.has(item.iri)) add('error', `"${item.label}" shares the name ${item.iri} with another item.`, { kind: 'item', iri: item.iri });
    seen.set(item.iri, true);
  }

  for (const d of model.domains) {
    if (!d.namespace) add('warning', `Domain "${d.label}" has no namespace, so it is left out of the ontology.`, { kind: 'domain', id: d.id });
  }

  for (const c of model.classes) {
    for (const parent of c.subClassOf || []) {
      if (!classIris.has(parent)) add('error', `"${c.label}" is a subclass of ${parent}, which isn't a class in this model.`, { kind: 'class', iri: c.iri, fields: ['subClassOf'] });
    }
  }

  for (const p of model.datatypeProperties) {
    const doms = iriList(p.domainIncludes);
    if (!doms.length) add('warning', `Attribute "${p.label}" isn't on any class.`, { kind: 'attribute', iri: p.iri, fields: ['domainIncludes'] });
    for (const d of doms) {
      if (!classIris.has(d)) add('error', `Attribute "${p.label}" is on ${d}, which isn't a class in this model.`, { kind: 'attribute', iri: p.iri, fields: ['domainIncludes'] });
    }
    if (!p.rangeIncludes) add('warning', `Attribute "${p.label}" has no data type.`, { kind: 'attribute', iri: p.iri, fields: ['rangeIncludes', 'datatype'] });
    else if (!BUILTIN_RANGES.test(p.rangeIncludes)) add('warning', `Attribute "${p.label}" has an unusual data type (${p.rangeIncludes}).`, { kind: 'attribute', iri: p.iri, fields: ['rangeIncludes', 'datatype'] });
  }

  for (const p of model.objectProperties) {
    for (const [d, r] of edgePairs(p)) {
      if (!d && !r) add('error', `Relationship "${p.label}" isn't connected to any class.`, { kind: 'relationship', iri: p.iri, fields: ['domainIncludes', 'rangeIncludes'] });
      else if (!d) add('error', `Relationship "${p.label}" doesn't start at a class.`, { kind: 'relationship', iri: p.iri, fields: ['domainIncludes'] });
      else if (!r) add('error', `Relationship "${p.label}" doesn't end at a class.`, { kind: 'relationship', iri: p.iri, fields: ['rangeIncludes'] });
      for (const end of [d, r]) {
        if (end && !classIris.has(end)) add('error', `Relationship "${p.label}" refers to ${end}, which isn't a class in this model.`, { kind: 'relationship', iri: p.iri, fields: ['domainIncludes', 'rangeIncludes'] });
      }
    }
    if (p.subPropertyOf && !propIris.has(p.subPropertyOf)) {
      add('warning', `Relationship "${p.label}" is a sub-property of ${p.subPropertyOf}, which isn't in this model.`, { kind: 'relationship', iri: p.iri, fields: ['subPropertyOf'] });
    }
  }
  return problems;
}
