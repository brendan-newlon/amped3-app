// TriG → Model. New in Amped 3 (Amped 2 never parsed TriG back in — see
// docs/AMPED3-ARCHITECTURE.md's "Core principle" table). Scoped to round-trip what
// trig-generator.mjs / shacl-generator.mjs produce, plus reasonable hand edits (add/remove a
// triple, change a literal, add a new resource following the existing pattern) — not a
// general Turtle parser. Both the OWL style (so:domainIncludes / so:rangeIncludes) and the
// SHACL style (sh:NodeShape + sh:property / sh:path) are understood; the style is detected
// from the text.
// A synthesized `prefix:Thing` class (recognizable by its subject name and the fact that it's
// the sole rdfs:subClassOf target) is treated as generator-owned and not re-added to the
// Model; the generators regenerate it from an empty subClassOf list on every render.

import { createModel } from './model.mjs';
import { setPairs } from './model-ops.mjs';
import { extractPositions, applyPositions } from './position-graph.mjs';

const FIXED_PREFIX_SET = new Set([':', 'rdf:', 'rdfs:', 'owl:', 'xsd:', 'so:', 'vann:', 'amped:', 'sh:']);

function unescapeLiteral(s) {
  return s.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

function parseLiteral(objText) {
  const m = objText.match(/^"([\s\S]*)"$/);
  return m ? unescapeLiteral(m[1]) : objText.trim();
}

// Split on a separator character that is not inside a "quoted literal".
function splitOutsideQuotes(text, sep) {
  const parts = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuote && ch === '\\') { cur += ch + (text[i + 1] || ''); i += 1; continue; }
    if (ch === '"') inQuote = !inQuote;
    if (ch === sep && !inQuote) { parts.push(cur); cur = ''; } else cur += ch;
  }
  parts.push(cur);
  return parts;
}

const listOf = (raw) => (raw ? splitOutsideQuotes(raw, ',').map((s) => s.trim()).filter(Boolean) : []);

function parseStanza(stanza) {
  let s = stanza.trim();
  if (!s) return null;
  if (s.endsWith('.')) s = s.slice(0, -1).trim();
  const parts = splitOutsideQuotes(s, ';').map((p) => p.trim()).filter(Boolean);
  const head = parts.shift();
  if (!head) return null;
  const headMatch = head.match(/^(\S+)\s+a\s+(.+)$/);
  if (!headMatch) throw new Error(`trig-parser: couldn't parse resource header: "${head}"`);
  const [, subject, typeText] = headMatch;
  const clauses = {};
  for (const part of parts) {
    const m = part.match(/^(\S+)\s+([\s\S]+)$/);
    if (!m) throw new Error(`trig-parser: couldn't parse clause: "${part}"`);
    const [, pred, objRaw] = m;
    (clauses[pred] = clauses[pred] || []).push(objRaw.trim());
  }
  return { subject, types: listOf(typeText), clauses };
}

export function isShaclTrig(text) {
  return /\bsh:NodeShape\b/.test(text);
}

const prefixOfIri = (iri) => iri.slice(0, iri.indexOf(':') + 1);
const localOfIri = (iri) => iri.slice(iri.indexOf(':') + 1);

export function parseTrig(rawText) {
  const model = createModel();
  const { text, positions } = extractPositions(String(rawText).replace(/\r\n?/g, '\n'));

  const prefixMap = {};
  const prefixRe = /^@prefix\s+(\S+)\s+<([^>]*)>\s*\.\s*$/gm;
  let pm;
  while ((pm = prefixRe.exec(text))) prefixMap[pm[1]] = pm[2];
  // Comment lines (`# Domain Label` above a GRAPH/default block, per trig-generator.mjs) are
  // decorative — strip them before block-matching so they don't count as unparseable leftover.
  const withoutPrefixes = text.replace(prefixRe, '').replace(/^#.*$/gm, '');

  const domainsByPrefix = new Map();
  for (const [p, ns] of Object.entries(prefixMap)) {
    if (FIXED_PREFIX_SET.has(p)) continue;
    domainsByPrefix.set(p, {
      id: p, prefix: p, namespace: ns, label: p, layout: null,
    });
  }

  // A named graph is `prefix: { ... }`; the longer `GRAPH prefix: { ... }` is accepted too.
  const graphRe = /^(?:GRAPH\s+)?([^\s{}#@][^\s{}]*:)\s*\{\n([\s\S]*?)\n\}\s*$/gm;
  const domainBlocks = [];
  let gm;
  while ((gm = graphRe.exec(withoutPrefixes))) domainBlocks.push({ prefix: gm[1], body: gm[2] });
  const withoutGraphs = withoutPrefixes.replace(graphRe, '');
  const defaultMatch = withoutGraphs.match(/^\{\n([\s\S]*?)\n\}\s*$/m);

  // Anything left over once prefixes, GRAPH blocks and the default block are accounted for is
  // unparseable — fail loudly rather than silently returning a near-empty Model. Per
  // AMPED3-ARCHITECTURE.md's sub-decision: "fail with a clear line-numbered error rather than
  // silently mis-parsing."
  const leftover = withoutGraphs.replace(defaultMatch ? defaultMatch[0] : '', '').trim();
  if (leftover) {
    const firstLine = leftover.split('\n')[0];
    const lineNumber = text.slice(0, text.indexOf(firstLine)).split('\n').length;
    throw new Error(`trig-parser: couldn't parse content starting near line ${lineNumber}: "${firstLine.slice(0, 80)}"`);
  }

  const entries = [];
  function collect(body, prefix, isDefault) {
    for (const stanza of body.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean)) {
      let parsed;
      try {
        parsed = parseStanza(stanza);
      } catch (e) {
        const first = stanza.split('\n')[0];
        const at = text.indexOf(first);
        const line = at >= 0 ? ` (line ${text.slice(0, at).split('\n').length})` : '';
        throw new Error(`${e.message}${line}`);
      }
      if (parsed) entries.push({ ...parsed, prefix, isDefault });
    }
  }
  if (defaultMatch) collect(defaultMatch[1], ':', true);
  for (const { prefix, body } of domainBlocks) collect(body, prefix, false);

  const val = (e, pred) => (e.clauses[pred] ? e.clauses[pred][0] : undefined);
  const label = (e, fallback) => (val(e, 'rdfs:label') ? parseLiteral(val(e, 'rdfs:label')) : fallback);

  for (const e of entries) {
    if (e.types.includes('owl:Ontology')) {
      const domain = domainsByPrefix.get(e.prefix);
      if (domain && val(e, 'rdfs:label')) domain.label = parseLiteral(val(e, 'rdfs:label'));
    }
  }

  const classFrom = (e) => {
    // The implicit domain-Thing parent is regenerated on output, never stored.
    let subClassOf = listOf(val(e, 'rdfs:subClassOf'));
    if (!e.isDefault) subClassOf = subClassOf.filter((iri) => iri !== `${e.prefix}Thing`);
    return {
      iri: e.subject,
      prefix: e.prefix,
      label: label(e, e.subject),
      domainId: e.isDefault ? null : e.prefix,
      subClassOf,
      dashed: val(e, 'amped:is-dashed') === 'true' || undefined,
      layout: null,
    };
  };
  const isThing = (e) => !e.isDefault && e.subject === `${e.prefix}Thing`;

  if (isShaclTrig(text)) {
    buildShacl(model, entries, { classFrom, isThing, val, label });
  } else {
    for (const e of entries) {
      if (e.types.includes('owl:Class') && !isThing(e)) model.classes.push(classFrom(e));
      else if (e.types.includes('owl:DatatypeProperty')) {
        model.datatypeProperties.push({
          iri: e.subject,
          prefix: e.prefix,
          label: label(e, e.subject),
          domainIncludes: val(e, 'so:domainIncludes'),
          rangeIncludes: val(e, 'so:rangeIncludes'),
          required: val(e, 'amped:is-required') === 'true',
        });
      } else if (e.types.includes('owl:ObjectProperty')) {
        model.objectProperties.push({
          iri: e.subject,
          prefix: e.prefix,
          label: label(e, e.subject),
          domainIncludes: val(e, 'so:domainIncludes'),
          rangeIncludes: val(e, 'so:rangeIncludes'),
          subPropertyOf: val(e, 'rdfs:subPropertyOf') || null,
          dashed: val(e, 'amped:is-dashed') === 'true' || undefined,
        });
      }
    }
  }

  model.domains = Array.from(domainsByPrefix.values());
  applyPositions(model, positions);
  return model;
}

function buildShacl(model, entries, { classFrom, isThing, val, label }) {
  const classEntries = entries.filter((e) => e.types.includes('sh:NodeShape') && !e.types.includes('sh:PropertyShape') && !isThing(e));
  const shapeBySubject = new Map(entries.filter((e) => e.types.includes('sh:PropertyShape')).map((e) => [e.subject, e]));
  const declared = new Map();
  for (const e of entries) {
    if (e.types.includes('owl:DatatypeProperty')) declared.set(e.subject, { e, kind: 'datatype' });
    else if (e.types.includes('owl:ObjectProperty')) declared.set(e.subject, { e, kind: 'object' });
  }

  const ownersOf = new Map(); // shape iri -> [class iri]
  for (const e of classEntries) {
    model.classes.push(classFrom(e));
    for (const ref of listOf(val(e, 'sh:property'))) {
      if (!ownersOf.has(ref)) ownersOf.set(ref, []);
      ownersOf.get(ref).push(e.subject);
    }
  }

  const byPath = new Map(); // property iri -> [{ owner, shape }]
  for (const [subject, shape] of shapeBySubject) {
    const path = val(shape, 'sh:path');
    if (!path) continue;
    if (!byPath.has(path)) byPath.set(path, []);
    const owners = ownersOf.get(subject) || [null];
    for (const owner of owners) byPath.get(path).push({ owner, shape });
  }

  const paths = new Set([...byPath.keys(), ...declared.keys()]);
  for (const iri of paths) {
    const uses = byPath.get(iri) || [];
    const decl = declared.get(iri);
    const isObject = uses.some(({ shape }) => val(shape, 'sh:class') || val(shape, 'sh:node'))
      ? !uses.some(({ shape }) => val(shape, 'sh:datatype'))
      : (decl ? decl.kind === 'object' : false);
    const name = decl ? label(decl.e, null) : null;
    const firstShape = uses.length ? uses[0].shape : null;
    const propLabel = name || (firstShape && val(firstShape, 'sh:name') ? parseLiteral(val(firstShape, 'sh:name')) : localOfIri(iri).replace(/_/g, ' '));
    const prefix = decl ? decl.e.prefix : prefixOfIri(iri);

    if (isObject) {
      const prop = {
        iri,
        prefix,
        label: propLabel,
        domainIncludes: undefined,
        rangeIncludes: undefined,
        subPropertyOf: decl ? (val(decl.e, 'rdfs:subPropertyOf') || null) : null,
        dashed: decl && val(decl.e, 'amped:is-dashed') === 'true' ? true : undefined,
      };
      const pairs = uses.map(({ owner, shape }) => [owner, val(shape, 'sh:class') || val(shape, 'sh:node') || null]);
      if (pairs.length) setPairs(prop, pairs);
      model.objectProperties.push(prop);
    } else {
      const owners = [...new Set(uses.map((u) => u.owner).filter(Boolean))];
      const datatype = uses.map(({ shape }) => val(shape, 'sh:datatype')).find(Boolean);
      model.datatypeProperties.push({
        iri,
        prefix,
        label: propLabel,
        domainIncludes: owners.length ? owners.join(', ') : undefined,
        rangeIncludes: datatype,
        required: uses.some(({ shape }) => Number(val(shape, 'sh:minCount')) >= 1),
      });
    }
  }
}

