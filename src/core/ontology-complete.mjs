// What to suggest while someone types in the ontology text. Pure: text, caret position and the
// Model in, a list out. The editor (ui/code-editor.mjs) shows the list and applies a choice.
//
// Suggestions come from three places, in this order of usefulness:
//   1. what is in the Model (its classes, attributes and relationships, with their prefixes),
//   2. common vocabulary terms (owl:, rdfs:, rdf:, xsd:, sh:, so:, ...) even when nothing in the
//      model uses them yet, so typing "owl:" always offers owl:Class and friends,
//   3. Turtle/TriG words (@prefix, a, true, ...).
// Which kind is offered depends on where in the statement the caret is (subject, predicate or
// object, and which predicate): after rdfs:subClassOf it offers classes, after so:rangeIncludes
// data types and classes, after sh:datatype data types, and so on.

import { VOCABULARIES, TURTLE_KEYWORDS, XSD_TYPES, rankMatches } from './vocab.mjs';
import { FIXED_PREFIXES } from './trig-generator.mjs';

const NAME_CHAR = /[A-Za-z0-9_\-.:@]/;

// Prefixes declared in the text: @prefix p: <ns> . / PREFIX p: <ns>
export function declaredPrefixes(text) {
  const map = new Map();
  const re = /(?:@prefix|PREFIX)\s+([^\s:]*):\s*<([^>]*)>/gi;
  let m;
  while ((m = re.exec(text))) map.set(`${m[1]}:`, m[2]);
  return map;
}

const COMMON_PREDICATES = [
  'a', 'rdfs:label', 'rdfs:comment', 'rdfs:subClassOf', 'rdfs:subPropertyOf', 'so:domainIncludes', 'so:rangeIncludes',
  'amped:is-required', 'owl:equivalentClass', 'owl:inverseOf',
  'sh:path', 'sh:datatype', 'sh:class', 'sh:minCount', 'sh:maxCount', 'sh:property', 'sh:targetClass', 'sh:name', 'sh:description',
];

const TYPE_VALUES = ['owl:Class', 'owl:DatatypeProperty', 'owl:ObjectProperty', 'owl:Ontology', 'owl:AnnotationProperty',
  'rdfs:Class', 'rdf:Property', 'sh:NodeShape', 'sh:PropertyShape'];

function termInfo(qualified) {
  const i = qualified.indexOf(':');
  const prefix = qualified.slice(0, i);
  const vocab = VOCABULARIES[prefix];
  const hit = vocab && vocab.terms.find(([n]) => n === qualified.slice(i + 1));
  return hit ? hit[1] : '';
}

function modelNames(model, kinds) {
  const out = [];
  if (kinds.includes('class')) for (const c of model.classes) out.push({ value: c.iri, hint: 'class', kind: 'model' });
  if (kinds.includes('datatype')) for (const p of model.datatypeProperties) out.push({ value: p.iri, hint: 'attribute', kind: 'model' });
  if (kinds.includes('object')) for (const p of model.objectProperties) out.push({ value: p.iri, hint: 'relationship', kind: 'model' });
  return out;
}

const vocabTerms = (prefixes) => prefixes.flatMap((p) => VOCABULARIES[p].terms.map(([n, d]) => ({ value: `${p}:${n}`, hint: d, kind: p })));
const xsdTerms = () => XSD_TYPES.map(([n, d]) => ({ value: `xsd:${n}`, hint: d, kind: 'xsd' }));

// Where is the caret in the statement? Returns { position, predicate }.
function statementContext(lineBefore, token) {
  const head = lineBefore.slice(0, lineBefore.length - token.length);
  const indented = /^\s/.test(lineBefore);
  const parts = head.trim() ? head.trim().split(/\s+/) : [];
  const last = parts[parts.length - 1] || '';
  if (indented) {
    if (!parts.length) return { position: 'predicate' };
    if (parts.length === 1 || last === ',' || last.endsWith(',')) return { position: 'object', predicate: parts[0] };
    return { position: 'object', predicate: parts[0] };
  }
  if (!parts.length) return { position: 'subject' };
  if (parts.length === 1) return { position: 'predicate' };
  return { position: 'object', predicate: parts[1] };
}

function objectCandidates(predicate, model) {
  const classes = modelNames(model, ['class']);
  switch (predicate) {
    case 'a': case 'rdf:type': return [...TYPE_VALUES.map((v) => ({ value: v, hint: termInfo(v), kind: v.split(':')[0] })), ...classes];
    case 'rdfs:subClassOf': return [...classes, ...vocabTerms(['owl']).filter((t) => t.value === 'owl:Thing')];
    case 'so:domainIncludes': case 'rdfs:domain': case 'sh:targetClass': case 'sh:class': case 'sh:node': return classes;
    case 'so:rangeIncludes': case 'rdfs:range': return [...xsdTerms(), ...classes];
    case 'sh:datatype': return xsdTerms();
    case 'sh:path': return modelNames(model, ['datatype', 'object']);
    case 'sh:nodeKind': return vocabTerms(['sh']).filter((t) => /:(IRI|Literal|BlankNode)$/.test(t.value));
    case 'rdfs:subPropertyOf': case 'owl:inverseOf': case 'owl:equivalentProperty': return modelNames(model, ['object', 'datatype']);
    case 'amped:is-required': case 'amped:is-dashed': return [{ value: 'true', kind: 'value' }, { value: 'false', kind: 'value' }];
    case 'sh:property': case 'owl:equivalentClass': return classes;
    default: return [];
  }
}

// text/caret: the editor's text and caret offset. model: the Model, for names.
// force: the user asked (Ctrl+Space), so offer something even for an empty word.
// Returns null (nothing to offer) or { from, to, items } where items replace text[from..to].
export function completionsAt(text, caret, model, { force = false } = {}) {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1;
  const lineBefore = text.slice(lineStart, caret);
  // Not inside a comment, a string or an <IRI>.
  const quotes = (lineBefore.match(/(?<!\\)"/g) || []).length;
  if (quotes % 2 === 1) return null;
  if (/#/.test(lineBefore.replace(/<[^>]*>/g, '').replace(/"(?:[^"\\]|\\.)*"/g, '""'))) return null;
  if (lineBefore.lastIndexOf('<') > lineBefore.lastIndexOf('>')) return null;

  let i = lineBefore.length;
  while (i > 0 && NAME_CHAR.test(lineBefore[i - 1])) i -= 1;
  const token = lineBefore.slice(i);
  if (!token && !force) return null;
  const from = lineStart + i;
  const declared = declaredPrefixes(text);
  const ctx = statementContext(lineBefore, token);

  // `@prefix` directives and the prefix declarations themselves.
  if (/^\s*(@prefix|PREFIX)\s+\S*$/i.test(lineBefore) && token.includes(':') === false) {
    const known = [...Object.entries(VOCABULARIES)].filter(([p]) => !declared.has(`${p}:`)).map(([p, v]) => ({ value: `${p}: <${v.namespace}> .`, label: `${p}:`, hint: v.namespace, kind: 'prefix' }));
    const ranked = rankMatches(known, token.replace(/^@/, ''), 12);
    return ranked.length ? { from, to: caret, items: ranked } : null;
  }
  if (token.startsWith('@')) {
    const items = rankMatches(TURTLE_KEYWORDS.filter(([k]) => k.startsWith('@')).map(([k, d]) => ({ value: k, hint: d, kind: 'keyword' })), token, 5);
    return items.length ? { from, to: caret, items } : null;
  }

  const colon = token.indexOf(':');
  let pool;
  if (colon >= 0) {
    const prefix = token.slice(0, colon + 1);
    const bare = prefix.slice(0, -1);
    const fromVocab = VOCABULARIES[bare] ? vocabTerms([bare]) : [];
    const fromModel = [...modelNames(model, ['class', 'datatype', 'object'])].filter((m) => m.value.startsWith(prefix));
    // For a position that expects something specific, put those first.
    const expected = ctx.position === 'object' ? objectCandidates(ctx.predicate, model).filter((c) => c.value.startsWith(prefix)) : [];
    pool = [...expected, ...fromModel, ...fromVocab];
  } else {
    const prefixes = new Set([...declared.keys()].filter((p) => p !== ':'));
    for (const [p] of FIXED_PREFIXES) if (p) prefixes.add(`${p}:`);
    for (const p of Object.keys(VOCABULARIES)) prefixes.add(`${p}:`);
    for (const m of [...model.classes, ...model.datatypeProperties, ...model.objectProperties]) if (m.prefix && m.prefix !== ':') prefixes.add(m.prefix);
    const prefixItems = [...prefixes].map((p) => ({ value: p, hint: declared.get(p) || (VOCABULARIES[p.slice(0, -1)] || {}).namespace || 'prefix', kind: 'prefix' }));
    if (ctx.position === 'object') pool = [...objectCandidates(ctx.predicate, model), ...prefixItems];
    else if (ctx.position === 'predicate') pool = [...COMMON_PREDICATES.map((v) => ({ value: v, hint: v === 'a' ? 'shorthand for rdf:type' : termInfo(v), kind: 'predicate' })), ...prefixItems];
    else pool = [...modelNames(model, ['class', 'datatype', 'object']), ...prefixItems];
    pool = [...pool, ...vocabTerms(['owl', 'rdfs', 'rdf', 'sh']), ...xsdTerms(), ...TURTLE_KEYWORDS.filter(([k]) => !k.startsWith('@')).map(([k, d]) => ({ value: k, hint: d, kind: 'keyword' }))];
  }

  // Drop duplicates, rank against the typed word, and don't offer exactly what is already typed.
  const seen = new Set();
  const unique = pool.filter((p) => (seen.has(p.value) ? false : seen.add(p.value)));
  const matches = token ? rankMatches(unique, token, 40).filter((p) => p.value !== token) : unique.slice(0, 40);
  const items = matches.slice(0, 14).map((it) => {
    const q = it.value.indexOf(':');
    const prefix = q > 0 ? it.value.slice(0, q + 1) : '';
    const needsDecl = prefix && !declared.has(prefix) && !(FIXED_PREFIXES.some(([p]) => `${p}:` === prefix) && prefix !== ':') && VOCABULARIES[prefix.slice(0, -1)];
    const ns = needsDecl ? VOCABULARIES[prefix.slice(0, -1)].namespace : null;
    return { ...it, addPrefix: needsDecl ? { prefix, namespace: ns } : undefined };
  });
  return items.length ? { from, to: caret, items } : null;
}

// Apply a chosen item to the text. Returns { text, caret }. A vocabulary term whose prefix isn't
// declared yet also gets its @prefix line, added after the last one.
export function applyCompletion(text, from, to, item) {
  let next = text.slice(0, from) + item.value + text.slice(to);
  let caret = from + item.value.length;
  if (item.addPrefix) {
    const line = `@prefix ${item.addPrefix.prefix} <${item.addPrefix.namespace}> .\n`;
    const re = /^@prefix\s.*$/gm;
    let last = null;
    let m;
    while ((m = re.exec(next))) last = m;
    const at = last ? last.index + last[0].length + 1 : 0;
    next = next.slice(0, at) + line + next.slice(at);
    if (at <= from) caret += line.length;
  }
  return { text: next, caret };
}
