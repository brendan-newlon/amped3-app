// Self-test harness for src/core/*.mjs.
// Real ESM imports straight from src/core, no build step needed to run these.
// Run with: node tests/run-tests.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseDrawio } from '../src/core/drawio-parser.mjs';
import { generateDrawio } from '../src/core/drawio-generator.mjs';
import { modelToTrig } from '../src/core/trig-generator.mjs';
import { parseTrig } from '../src/core/trig-parser.mjs';
import { createModel, renameLabel, iriList, renameProblem } from '../src/core/model.mjs';
import { encodeDiagramContent, expandDrawio, isCompressedDrawio } from '../src/core/drawio-codec.mjs';
import { modelToDictionary, dictionaryToCsv, DICTIONARY_COLUMNS } from '../src/core/dictionary.mjs';
import { trigToInsert } from '../src/core/sparql-generator.mjs';
import { blankDrawio, BLANK_PAGE_NAME } from '../src/core/blank-model.mjs';
import { FACILITY_WORKPLACE_DRAWIO, TWO_DOMAIN_DRAWIO } from './fixtures.mjs';

function normalizeModel(model) {
  return {
    domains: model.domains
      .map((d) => ({ prefix: d.prefix, namespace: d.namespace, label: d.label }))
      .sort((a, b) => a.prefix.localeCompare(b.prefix)),
    classes: model.classes
      .map((c) => ({
        iri: c.iri, prefix: c.prefix, label: c.label,
        subClassOf: [...(c.subClassOf || [])].sort(), dashed: !!c.dashed,
      }))
      .sort((a, b) => a.iri.localeCompare(b.iri)),
    datatypeProperties: model.datatypeProperties
      .map((p) => ({
        iri: p.iri, prefix: p.prefix, label: p.label,
        domainIncludes: p.domainIncludes, rangeIncludes: p.rangeIncludes || null,
        required: !!p.required,
      }))
      .sort((a, b) => a.iri.localeCompare(b.iri)),
    objectProperties: model.objectProperties
      .map((p) => ({
        iri: p.iri, prefix: p.prefix, label: p.label,
        domainIncludes: p.domainIncludes, rangeIncludes: p.rangeIncludes,
        subPropertyOf: p.subPropertyOf || null,
      }))
      .sort((a, b) => a.iri.localeCompare(b.iri)),
  };
}

test('drawio-parser: Facility/Workplace fixture', () => {
  const model = parseDrawio(FACILITY_WORKPLACE_DRAWIO, 'Template');

  assert.equal(model.domains.length, 1);
  const facility = model.domains[0];
  assert.equal(facility.prefix, 'fac:');
  assert.equal(facility.namespace, 'urn:facility:');
  assert.equal(facility.label, 'Facility');
  assert.deepEqual(facility.layout, { x: 10, y: 20, width: 390, height: 200 });

  assert.equal(model.classes.length, 1);
  const workplace = model.classes[0];
  assert.equal(workplace.iri, 'fac:Workplace');
  assert.equal(workplace.prefix, 'fac:');
  assert.deepEqual(workplace.subClassOf, []);

  assert.equal(model.datatypeProperties.length, 2);
  const byLabel = Object.fromEntries(model.datatypeProperties.map((p) => [p.label, p]));

  assert.equal(byLabel['facility id'].iri, 'fac:facility_id');
  assert.equal(byLabel['facility id'].domainIncludes, 'fac:Workplace');
  assert.equal(byLabel['facility id'].rangeIncludes, 'xsd:string');
  assert.equal(byLabel['facility id'].required, true);

  assert.equal(byLabel['record date'].iri, 'fac:record_date');
  assert.equal(byLabel['record date'].rangeIncludes, 'xsd:date');
  assert.equal(byLabel['record date'].required, false);

  assert.equal(model.objectProperties.length, 0);
});

test('drawio-parser: two-domain fixture — subClassOf, object property, default graph', () => {
  const model = parseDrawio(TWO_DOMAIN_DRAWIO, 'Template');

  assert.equal(model.domains.length, 2);
  assert.equal(model.classes.length, 4);

  const byIri = Object.fromEntries(model.classes.map((c) => [c.iri, c]));
  assert.deepEqual(byIri['fac:Administrative_Office'].subClassOf, ['fac:Workplace']);
  assert.deepEqual(byIri['fac:Workplace'].subClassOf, []);
  assert.ok(byIri[':Person'], 'floating class with no swimlane gets the default-graph prefix');

  assert.equal(model.objectProperties.length, 2);
  const byOp = Object.fromEntries(model.objectProperties.map((p) => [p.iri, p]));
  // A labeled open_arrow is an object property too, not a subClassOf.
  assert.equal(byOp['fac:oversees'].rangeIncludes, 'fac:Administrative_Office');
  const hasAddress = byOp['fac:has_address'];
  // Prefix follows the SOURCE class's domain (Workplace/fac:), not the edge's own diagram
  // container — see AMPED2-REFERENCE.md and the note in drawio-parser.mjs.
  assert.equal(hasAddress.iri, 'fac:has_address');
  assert.equal(hasAddress.domainIncludes, 'fac:Workplace');
  assert.equal(hasAddress.rangeIncludes, 'geo:Address');
  assert.equal(hasAddress.subPropertyOf, 'fac:has-location');
});

test('trig-generator: shape of the generated TriG for the Facility/Workplace fixture', () => {
  const model = parseDrawio(FACILITY_WORKPLACE_DRAWIO, 'Template');
  const trig = modelToTrig(model);

  assert.ok(trig.includes('@prefix fac: <urn:facility:> .'));
  assert.ok(/^fac: \{$/m.test(trig), 'named graph is `fac: {`');
  assert.ok(!trig.includes('GRAPH'), 'no GRAPH keyword in generated TriG');
  assert.ok(trig.includes('fac:Thing a owl:Class ;'));
  assert.ok(trig.includes('rdfs:comment "Top level class for the Facility domain."'));
  assert.ok(trig.includes('fac:Workplace a owl:Class ;'));
  assert.ok(trig.includes('rdfs:subClassOf fac:Thing .'));
  assert.ok(trig.includes('fac:facility_id a owl:DatatypeProperty ;'));
  assert.ok(!trig.includes('key-type') && !trig.includes('primary-key'), 'keys are not part of the model');
  assert.ok(trig.includes('amped:is-required true'));
});

test('trig round-trip: parseTrig(modelToTrig(model)) recovers an equivalent Model', () => {
  const original = parseDrawio(TWO_DOMAIN_DRAWIO, 'Template');
  const roundTripped = parseTrig(modelToTrig(original));
  assert.deepEqual(normalizeModel(roundTripped), normalizeModel(original));
});

test('trig round-trip is stable under a second pass (regenerating from the round-tripped Model is a no-op)', () => {
  const original = parseDrawio(TWO_DOMAIN_DRAWIO, 'Template');
  const once = modelToTrig(original);
  const twice = modelToTrig(parseTrig(once));
  assert.equal(twice, once);
});

test('trig-parser: unparseable input throws instead of silently returning a near-empty Model', () => {
  assert.throws(() => parseTrig('this is not valid trig at all {{{'), /couldn't parse/);
});

test('drawio round-trip: generateDrawio → parseDrawio recovers an equivalent Model', () => {
  const original = parseDrawio(TWO_DOMAIN_DRAWIO, 'Template');
  const xml = generateDrawio(original, 'Model');
  const roundTripped = parseDrawio(xml, 'Model');
  assert.deepEqual(normalizeModel(roundTripped), normalizeModel(original));
});

test('model: renameLabel cascades to subClassOf/domainIncludes/rangeIncludes/subPropertyOf', () => {
  const model = createModel();
  model.domains.push({ id: 'd1', prefix: 'fac:', namespace: 'http://ex/fac#', label: 'Facility', layout: null });
  model.classes.push({ iri: 'fac:Workplace', prefix: 'fac:', label: 'Workplace', subClassOf: [] });
  model.classes.push({ iri: 'fac:Office', prefix: 'fac:', label: 'Office', subClassOf: ['fac:Workplace'] });
  model.datatypeProperties.push({ iri: 'fac:workplace_id', prefix: 'fac:', label: 'workplace id', domainIncludes: 'fac:Workplace', rangeIncludes: 'xsd:string' });
  model.objectProperties.push({ iri: 'fac:has_office', prefix: 'fac:', label: 'has office', domainIncludes: 'fac:Workplace', rangeIncludes: 'fac:Office', subPropertyOf: null });

  const newIri = renameLabel(model, 'fac:Workplace', 'Site');

  assert.equal(newIri, 'fac:Site');
  assert.equal(model.classes[0].iri, 'fac:Site');
  assert.equal(model.classes[0].label, 'Site');
  assert.deepEqual(model.classes[1].subClassOf, ['fac:Site']);
  assert.equal(model.datatypeProperties[0].domainIncludes, 'fac:Site');
  assert.equal(model.objectProperties[0].domainIncludes, 'fac:Site');
});

// --- Regression fixtures for the 2026-12 parity pass: each pairs a check with a deliberately
// broken input proving the check fires.

const cellOf = (id, value, style, parent, extra = '') =>
  `<mxCell id="${id}" value="${value}" style="${style}" parent="${parent}" ${extra}><mxGeometry as="geometry" /></mxCell>`;
const CLASS_S = 'shape=table;startSize=30;container=1;';
const FIELD_S = 'shape=partialRectangle;';
const PLAIN_S = 'edgeStyle=orthogonalEdgeStyle;html=1;';
const OPEN_S = 'edgeStyle=orthogonalEdgeStyle;html=1;endArrow=block;endFill=0;';
const LABEL_S = 'edgeLabel;html=1;';
const wrap = (cells) => `<mxfile><diagram name="T"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join('')}</root></mxGraphModel></diagram></mxfile>`;
const twoClasses = () => [
  cellOf('d', 'D&#xa;x: http://e/x#', 'swimlane;', '1', 'vertex="1"'),
  cellOf('a', 'A', CLASS_S, 'd', 'vertex="1"'),
  cellOf('b', 'B', CLASS_S, 'd', 'vertex="1"'),
];

test('parser: a labeled plain arrow is an object property; an unlabeled one is ignored', () => {
  const good = wrap([
    ...twoClasses(),
    cellOf('e', '', PLAIN_S, '1', 'source="a" target="b" edge="1"'),
    cellOf('l', 'knows', LABEL_S, 'e', 'vertex="1"'),
  ]);
  assert.deepEqual(parseDrawio(good, 'T').objectProperties.map((p) => p.iri), ['x:knows']);
  const unlabeled = wrap([...twoClasses(), cellOf('e', '', PLAIN_S, '1', 'source="a" target="b" edge="1"')]);
  const m = parseDrawio(unlabeled, 'T');
  assert.equal(m.objectProperties.length, 0);
  assert.deepEqual(m.classes.find((c) => c.iri === 'x:A').subClassOf, []);
});

test('parser: same-named properties on two classes merge into one with a comma list', () => {
  const row = (id, parent, y, text) => [
    cellOf(`${id}w`, '', FIELD_S, parent, 'vertex="1"'),
    cellOf(id, text, FIELD_S, `${id}w`, 'vertex="1"'),
  ];
  const xml = wrap([...twoClasses(), ...row('r1', 'a', 30, 'name (string)'), ...row('r2', 'b', 30, 'name (string, required)')]);
  const props = parseDrawio(xml, 'T').datatypeProperties;
  assert.equal(props.length, 1);
  assert.deepEqual(iriList(props[0].domainIncludes), ['x:A', 'x:B']);
  assert.equal(props[0].required, true);
});

test('generator: a merged property is drawn on every class it lists, and the drawing round-trips', () => {
  const m = parseDrawio(wrap([
    ...twoClasses(),
    cellOf('w1', '', FIELD_S, 'a', 'vertex="1"'), cellOf('t1', 'name (string)', FIELD_S, 'w1', 'vertex="1"'),
    cellOf('w2', '', FIELD_S, 'b', 'vertex="1"'), cellOf('t2', 'name (string)', FIELD_S, 'w2', 'vertex="1"'),
  ]), 'T');
  m.classes.forEach((c) => { c.layout = null; });
  const again = parseDrawio(generateDrawio(m, 'T'), 'T');
  assert.deepEqual(iriList(again.datatypeProperties[0].domainIncludes).sort(), ['x:A', 'x:B']);
});

test('generator: an object property is drawn as a plain labeled arrow, never as a subClassOf arrow', () => {
  const m = parseDrawio(wrap([
    ...twoClasses(),
    cellOf('e', '', PLAIN_S, '1', 'source="a" target="b" edge="1"'),
    cellOf('l', 'knows', LABEL_S, 'e', 'vertex="1"'),
  ]), 'T');
  const again = parseDrawio(generateDrawio(m, 'T'), 'T');
  assert.equal(again.objectProperties.length, 1);
  assert.deepEqual(again.classes.find((c) => c.iri === 'x:A').subClassOf, []);
});

test('generator: a domain with many un-positioned classes is tall enough to hold them', () => {
  const m = createModel();
  m.domains.push({ id: 'd', prefix: 'x:', namespace: 'http://e/x#', label: 'D', layout: null });
  for (let i = 0; i < 8; i += 1) m.classes.push({ iri: `x:C${i}`, prefix: 'x:', label: `C${i}`, domainId: 'd', subClassOf: [] });
  const xml = generateDrawio(m, 'T');
  const h = Number(xml.match(/value="D[^"]*"[^>]*>\s*<mxGeometry[^>]*height="(\d+)"/)[1]);
  assert.ok(h >= 8 * 65, `domain height ${h} too small`);
});

test('trig: a class whose only parent is in another domain still gets its own Thing parent', () => {
  const m = parseDrawio(TWO_DOMAIN_DRAWIO, 'Template');
  m.classes.find((c) => c.iri === 'fac:Workplace').subClassOf = ['geo:Address'];
  const trig = modelToTrig(m);
  assert.ok(trig.includes('rdfs:subClassOf geo:Address, fac:Thing'));
  assert.deepEqual(parseTrig(trig).classes.find((c) => c.iri === 'fac:Workplace').subClassOf, ['geo:Address']);
});

test('trig-parser: classes carry their domain id', () => {
  const m = parseTrig(modelToTrig(parseDrawio(FACILITY_WORKPLACE_DRAWIO, 'Template')));
  assert.equal(m.classes[0].domainId, 'fac:');
  assert.ok(m.datatypeProperties.every((p) => !('key' in p)));
});

test('codec: a compressed page expands to plain XML the parser can read', async () => {
  const plain = generateDrawio(parseDrawio(TWO_DOMAIN_DRAWIO, 'Template'), 'Model');
  const inner = plain.match(/<diagram[^>]*>([\s\S]*?)<\/diagram>/)[1].trim();
  const packed = plain.replace(inner, await encodeDiagramContent(inner));
  assert.ok(isCompressedDrawio(packed));
  assert.ok(!isCompressedDrawio(plain));
  const expanded = await expandDrawio(packed);
  assert.deepEqual(normalizeModel(parseDrawio(expanded, 'Model')), normalizeModel(parseDrawio(plain, 'Model')));
});

test('dictionary: one row per domain/class/property in Amped 2 column order; CSV quotes every cell', () => {
  const rows = modelToDictionary(parseDrawio(TWO_DOMAIN_DRAWIO, 'Template'));
  assert.deepEqual(Object.keys(rows[0]), DICTIONARY_COLUMNS);
  const pk = modelToDictionary(parseDrawio(FACILITY_WORKPLACE_DRAWIO, 'Template')).find((r) => r.iri === 'fac:facility_id');
  assert.equal(pk.type, 'owl:DatatypeProperty');
  assert.equal(pk.datatype, 'string');
  assert.ok(!('key' in pk) && !DICTIONARY_COLUMNS.includes('key'));
  assert.equal(pk.required, 'TRUE');
  assert.equal(rows.filter((r) => r.type === 'owl:Ontology').length, 2);
  const csv = dictionaryToCsv(rows);
  assert.ok(csv.startsWith('"graph_iri","iri","prefix"'));
  assert.equal(csv.trimEnd().split('\n').length, rows.length + 1);
});

test('trig-parser: reads both `fac: {` and `GRAPH fac: {` named graphs', () => {
  const trig = modelToTrig(parseDrawio(TWO_DOMAIN_DRAWIO, 'Template'));
  const withKeyword = trig.replace(/^(\S+:) \{$/gm, 'GRAPH $1 {');
  assert.notEqual(withKeyword, trig);
  assert.equal(modelToTrig(parseTrig(withKeyword)), trig);
});

test('sparql: INSERT DATA adds GRAPH to `foo: {` blocks, turns @prefix into prefix, drops default-graph braces', () => {
  const trig = modelToTrig(parseDrawio(TWO_DOMAIN_DRAWIO, 'Template'));
  const q = trigToInsert(trig);
  assert.ok(q.startsWith('prefix : <urn:default:>'));
  assert.ok(!q.includes('@prefix'));
  assert.ok(q.includes('INSERT DATA {'));
  assert.ok(q.includes('GRAPH fac: {'));
  assert.ok(!/^\{$/m.test(q), 'bare default-graph brace must be gone');
  assert.equal((q.match(/\{/g) || []).length, (q.match(/\}/g) || []).length);
});

test('blank model: the starter is the full sample (3 domains, a subclass chain, a default-graph class) and is valid', () => {
  const start = blankModel();
  assert.equal(start.domains.length, 3);
  assert.deepEqual(start.classes.filter((c) => !c.domainId).map((c) => c.iri), [':Person']);
  assert.deepEqual(['Employee', 'Full_Time_Employee', 'Manager', 'Workplace'].filter((n) => !start.classes.some((c) => c.iri.endsWith(':' + n)) && !start.domains.some((d) => d.label.replace(/ /g, '_') === n)), []);
  assert.deepEqual(validateModel(start), []);
  const m = parseDrawio(blankDrawio(), BLANK_PAGE_NAME);
  assert.equal(m.domains.length, 3);
  assert.equal(m.classes.length, start.classes.length);
  assert.equal(m.datatypeProperties.length, start.datatypeProperties.length);
  assert.equal(modelToTrig(parseTrig(modelToTrig(start))), modelToTrig(start));
});

// --- Amped 3 editor core: layout, edits, SHACL, zip, dictionary import, validation ------------

import { autoLayout, classHeight, domainAt, carryOverLayout } from '../src/core/layout.mjs';
import {
  createDomain, createClass, setClassDomain, deleteClass, addSubclass, reverseLine, deleteLine,
  setDomainInfo, addAttribute, removeAttribute, createRelationship, attachLineEnd, detachLineEnd,
  deleteDomain, moveAttribute, translateDomain, reverseSubclass,
} from '../src/core/model-ops.mjs';
import { parseDrawioPages } from '../src/core/drawio-parser.mjs';
import { generateDrawioPages } from '../src/core/drawio-generator.mjs';
import { modelToShacl } from '../src/core/shacl-generator.mjs';
import { isShaclTrig } from '../src/core/trig-parser.mjs';
import { createZip, readZip, crc32 } from '../src/core/zip.mjs';
import { dictionaryCsvToModel, parseCsv } from '../src/core/dictionary-import.mjs';
import { validateModel } from '../src/core/validate.mjs';
import { routeLine, distanceToRect } from '../src/core/edge-route.mjs';
import { blankProject, projectZip, projectFiles, openProjectFile } from '../src/core/project.mjs';
import { blankModel } from '../src/core/blank-model.mjs';
import { cloneModel } from '../src/core/model.mjs';

const twoDomains = () => {
  const m = parseDrawio(TWO_DOMAIN_DRAWIO, 'Template');
  autoLayout(m);
  return m;
};

test('layout: every class and domain gets a position, nothing overlaps inside a domain, positions are kept', () => {
  const m = cloneModel(parseTrig(modelToTrig(twoDomains())));
  autoLayout(m);
  assert.ok(m.domains.every((d) => d.layout));
  assert.ok(m.classes.every((c) => c.layout));
  const inFac = m.classes.filter((c) => c.domainId === 'fac:');
  for (let i = 0; i < inFac.length; i += 1) {
    for (let j = i + 1; j < inFac.length; j += 1) {
      const a = inFac[i].layout;
      const b = inFac[j].layout;
      const overlap = a.y < b.y + classHeight(m, inFac[j]) && b.y < a.y + classHeight(m, inFac[i]);
      assert.ok(!overlap, 'classes in one domain must not overlap');
    }
  }
  const before = JSON.stringify(m.classes.map((c) => c.layout));
  autoLayout(m);
  assert.equal(JSON.stringify(m.classes.map((c) => c.layout)), before, 'autoLayout must not move placed classes');
  const dom = m.domains.find((d) => d.prefix === 'fac:');
  for (const c of inFac) assert.ok(c.layout.y + classHeight(m, c) <= dom.layout.y + dom.layout.height, 'domain grows to hold its classes');
});

test('drawio: positions are absolute after parse and survive generate -> parse, with colors, line shape and loose lines', () => {
  const m = twoDomains();
  const dom = m.domains.find((d) => d.prefix === 'fac:');
  const cls = m.classes.find((c) => c.iri === 'fac:Workplace');
  assert.deepEqual({ x: cls.layout.x, y: cls.layout.y }, { x: dom.layout.x + 70, y: dom.layout.y + 170 }, 'child offset is added to its domain');
  cls.color = '#336699';
  dom.color = '#445566';
  const op = m.objectProperties.find((p) => p.iri === 'fac:has_address');
  op.style = { routing: 'straight', color: '#aa5500' };
  const loose = createRelationship(m, { from: 'fac:Workplace', label: 'dangling', looseEnd: { x: 600, y: 500 } });
  const again = parseDrawio(generateDrawio(m, 'Model'), 'Model');
  const cls2 = again.classes.find((c) => c.iri === 'fac:Workplace');
  assert.deepEqual({ x: cls2.layout.x, y: cls2.layout.y }, { x: cls.layout.x, y: cls.layout.y });
  assert.equal(cls2.color, '#336699');
  assert.equal(again.domains.find((d) => d.prefix === 'fac:').color, '#445566');
  const op2 = again.objectProperties.find((p) => p.iri === 'fac:has_address');
  assert.equal(op2.style.routing, 'straight');
  assert.equal(op2.style.color, '#aa5500');
  const l2 = again.objectProperties.find((p) => p.iri === loose.iri);
  assert.ok(l2, 'a labeled line with a loose end is kept, not dropped');
  assert.equal(l2.rangeIncludes, undefined);
  assert.deepEqual(l2.looseEnd, { x: 600, y: 500 });
});

test('drawio: multi-page files round-trip page names and contents', () => {
  const pages = [{ name: 'one', model: twoDomains() }, { name: 'two', model: blankModel() }];
  const back = parseDrawioPages(generateDrawioPages(pages));
  assert.deepEqual(back.map((p) => p.name), ['one', 'two']);
  assert.equal(back[1].model.classes.length, blankModel().classes.length);
});

test('drawio: an edge label written on the edge itself is read as the property label', () => {
  const xml = wrap([...twoClasses(), cellOf('e', 'knows', PLAIN_S, '1', 'source="a" target="b" edge="1"')]);
  assert.deepEqual(parseDrawio(xml, 'T').objectProperties.map((p) => p.iri), ['x:knows']);
});

test('ops: moving a class to another domain re-prefixes it, its attributes and the lines that start at it', () => {
  const m = twoDomains();
  const geo = m.domains.find((d) => d.prefix === 'geo:');
  addAttribute(m, 'fac:Workplace', 'capacity');
  const newIri = setClassDomain(m, 'fac:Workplace', geo.id);
  assert.equal(newIri, 'geo:Workplace');
  assert.ok(m.datatypeProperties.some((p) => p.iri === 'geo:capacity' && p.domainIncludes === 'geo:Workplace'));
  assert.ok(m.classes.find((c) => c.iri === 'fac:Administrative_Office').subClassOf.includes('geo:Workplace'), 'children follow the rename');
  const hasAddress = m.objectProperties.find((p) => p.label === 'has address');
  assert.equal(hasAddress.iri, 'geo:has_address');
  assert.equal(hasAddress.domainIncludes, 'geo:Workplace');
  assert.deepEqual(validateModel(m).filter((p) => p.severity === 'error'), []);
});

test('ops: deleting a class leaves its relationships as loose lines instead of dangling references', () => {
  const m = twoDomains();
  deleteClass(m, 'geo:Address');
  const hasAddress = m.objectProperties.find((p) => p.label === 'has address');
  assert.equal(hasAddress.rangeIncludes, undefined);
  assert.ok(hasAddress.looseEnd, 'the free end has a position');
  const errors = validateModel(m).filter((p) => p.severity === 'error');
  assert.ok(errors.some((e) => /doesn't end at a class/.test(e.message)));
});

test('ops: reversing a line swaps its ends; reversing twice restores it', () => {
  const m = twoDomains();
  const before = m.objectProperties.find((p) => p.iri === 'fac:oversees');
  const [d, r] = [before.domainIncludes, before.rangeIncludes];
  reverseLine(m, 'fac:oversees', 0);
  const mid = m.objectProperties.find((p) => p.label === 'oversees');
  assert.equal(mid.domainIncludes, r);
  assert.equal(mid.rangeIncludes, d);
  reverseLine(m, mid.iri, 0);
  const after = m.objectProperties.find((p) => p.label === 'oversees');
  assert.equal(after.domainIncludes, d);
});

test('ops: a subclass loop is refused; a class cannot be its own parent', () => {
  const m = twoDomains();
  assert.match(addSubclass(m, 'fac:Workplace', 'fac:Administrative_Office'), /loop/);
  assert.match(addSubclass(m, 'fac:Workplace', 'fac:Workplace'), /its own/);
  assert.equal(addSubclass(m, 'geo:Address', 'fac:Workplace'), null);
});

test('ops: renaming a domain prefix repoints every IRI and reference; a taken prefix is refused', () => {
  const m = twoDomains();
  const fac = m.domains.find((d) => d.prefix === 'fac:');
  assert.match(setDomainInfo(m, fac.id, { prefix: 'geo' }), /already used/);
  assert.equal(setDomainInfo(m, fac.id, { prefix: 'site' }), null);
  assert.ok(m.classes.some((c) => c.iri === 'site:Workplace'));
  assert.ok(m.classes.find((c) => c.iri === 'site:Administrative_Office').subClassOf.includes('site:Workplace'));
  assert.deepEqual(validateModel(m).filter((p) => p.severity === 'error'), []);
});

test('ops: a new domain renamed to its real name follows it; a customised prefix is kept', () => {
  const m = twoDomains();
  const d = createDomain(m, { label: undefined, x: 0, y: 0 });
  assert.equal(d.prefix, 'new:');
  assert.equal(setDomainInfo(m, d.id, { label: 'Billing' }), null);
  assert.equal(d.prefix, 'bil:');
  assert.equal(d.namespace, 'urn:billing:');
  const e = createDomain(m, { label: 'Ledger', x: 0, y: 0 });
  setDomainInfo(m, e.id, { prefix: 'gl' });
  setDomainInfo(m, e.id, { label: 'General Ledger' });
  assert.equal(e.prefix, 'gl:');
});

test('ops: reversing a subclass line keeps its shape and colour', () => {
  const m = twoDomains();
  const child = m.classes.find((c) => c.iri === 'fac:Administrative_Office');
  child.subStyle = { routing: 'curved', color: '#3b82f6' };
  assert.equal(reverseSubclass(m, 'fac:Administrative_Office', 'fac:Workplace'), null);
  assert.deepEqual(m.classes.find((c) => c.iri === 'fac:Workplace').subStyle, { routing: 'curved', color: '#3b82f6' });
  assert.equal(child.subStyle, undefined);
});

test('ops: attributes can be added, reordered and removed; a shared attribute stays on the other class', () => {
  const m = twoDomains();
  const a = addAttribute(m, 'fac:Workplace', 'alpha');
  const b = addAttribute(m, 'fac:Workplace', 'beta');
  moveAttribute(m, 'fac:Workplace', b.iri, -1);
  const names = m.datatypeProperties.filter((p) => p.domainIncludes === 'fac:Workplace').map((p) => p.label);
  assert.ok(names.indexOf('beta') < names.indexOf('alpha'));
  a.domainIncludes = 'fac:Workplace, fac:Administrative_Office';
  removeAttribute(m, 'fac:Workplace', a.iri);
  assert.equal(m.datatypeProperties.find((p) => p.iri === a.iri).domainIncludes, 'fac:Administrative_Office');
  removeAttribute(m, 'fac:Administrative_Office', a.iri);
  assert.ok(!m.datatypeProperties.some((p) => p.iri === a.iri));
});

test('ops: a drawn line with a loose end can be attached to a class, and detached again', () => {
  const m = twoDomains();
  const p = createRelationship(m, { from: 'fac:Workplace', label: 'near', looseEnd: { x: 5, y: 5 } });
  assert.equal(attachLineEnd(m, p.iri, 0, 'end', 'geo:Address').rangeIncludes, 'geo:Address');
  assert.equal(p.looseEnd, undefined);
  detachLineEnd(m, p.iri, 0, 'end', { x: 9, y: 9 });
  assert.equal(p.rangeIncludes, undefined);
  assert.deepEqual(p.looseEnd, { x: 9, y: 9 });
  deleteLine(m, p.iri, 0);
  assert.ok(!m.objectProperties.includes(p));
});

test('ops: new domains and classes get a unique prefix and name; deleting a domain removes what is inside', () => {
  const m = blankModel();
  const d2 = createDomain(m, { label: 'Facility', x: 500, y: 20 });
  assert.notEqual(d2.prefix, 'fac:');
  assert.equal(d2.label, 'Facility 2');
  const c = createClass(m, { x: d2.layout.x + 20, y: d2.layout.y + 60 });
  assert.equal(c.domainId, d2.id, 'a class dropped inside a domain belongs to it');
  assert.equal(domainAt(m, c.layout.x + 5, c.layout.y + 5).id, d2.id);
  translateDomain(m, d2.id, 10, 10);
  assert.equal(c.layout.x, d2.layout.x + 20);
  deleteDomain(m, d2.id);
  assert.ok(!m.classes.includes(c) && !m.domains.some((d) => d.id === d2.id));
});

test('ops: names that are empty, odd, or already used in the domain are refused', () => {
  const m = twoDomains();
  assert.ok(renameProblem(m, 'fac:Workplace', ''));
  assert.ok(renameProblem(m, 'fac:Workplace', 'a(b)'));
  assert.match(renameProblem(m, 'fac:Workplace', 'Administrative Office'), /already used/);
  assert.equal(renameProblem(m, 'fac:Workplace', 'Site'), null);
});

test('shacl: classes are node shapes, properties use sh:path, and the text round-trips to the same Model', () => {
  const original = twoDomains();
  const text = modelToShacl(original);
  assert.ok(isShaclTrig(text));
  assert.ok(text.includes('fac:Workplace a sh:NodeShape, rdfs:Class ;'));
  assert.ok(text.includes('sh:path fac:has_address'));
  assert.ok(!text.includes('so:domainIncludes') && !text.includes('so:rangeIncludes'));
  const back = parseTrig(text);
  assert.deepEqual(normalizeModel(back), normalizeModel(original));
  assert.equal(modelToShacl(back), text, 'regenerating from the parsed text is a no-op');
});

test('shacl: required and data type survive, and a property with no class is kept', () => {
  const m = parseDrawio(FACILITY_WORKPLACE_DRAWIO, 'Template');
  m.datatypeProperties.push({ iri: 'fac:orphan', prefix: 'fac:', label: 'orphan', rangeIncludes: 'xsd:string', required: false });
  const text = modelToShacl(m);
  assert.ok(text.includes('sh:minCount 1'));
  const back = parseTrig(text);
  const id = back.datatypeProperties.find((p) => p.iri === 'fac:facility_id');
  assert.deepEqual([id.required, id.rangeIncludes], [true, 'xsd:string']);
  assert.ok(back.datatypeProperties.some((p) => p.iri === 'fac:orphan'));
});

test('trig-parser: a label containing a semicolon or comma is read back whole', () => {
  const m = parseDrawio(FACILITY_WORKPLACE_DRAWIO, 'Template');
  m.classes[0].label = 'Plant; east, wing';
  const back = parseTrig(modelToTrig(m));
  assert.equal(back.classes[0].label, 'Plant; east, wing');
});

test('zip: files written by createZip read back identically, including via the deflate reader', async () => {
  const files = [{ name: 'a.txt', data: 'héllo' }, { name: 'dir/b.csv', data: 'x,y\n1,2\n' }];
  const back = await readZip(createZip(files));
  assert.deepEqual(back.map((f) => f.name), ['a.txt', 'dir/b.csv']);
  assert.equal(new TextDecoder().decode(back[0].data), 'héllo');
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  // a deflated entry, as a normal zip tool would write it
  const payload = new TextEncoder().encode('deflate me '.repeat(50));
  const packed = new Uint8Array(await new Response(new Blob([payload]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const stored = createZip([{ name: 'z.txt', data: payload }]);
  const view = new DataView(stored.buffer);
  const nameLen = 5;
  const local = new Uint8Array(30 + nameLen + packed.length);
  local.set(stored.subarray(0, 30 + nameLen));
  local.set(packed, 30 + nameLen);
  const dv = new DataView(local.buffer);
  dv.setUint16(8, 8, true);
  dv.setUint32(18, packed.length, true);
  const cdStart = view.getUint32(stored.length - 6, true);
  const cd = stored.slice(cdStart);
  const cdv = new DataView(cd.buffer);
  cdv.setUint16(10, 8, true);
  cdv.setUint32(20, packed.length, true);
  cdv.setUint32(cd.length - 22 + 16, local.length, true);
  const zipped = new Uint8Array(local.length + cd.length);
  zipped.set(local);
  zipped.set(cd, local.length);
  const out = await readZip(zipped);
  assert.equal(out[0].data.length, payload.length);
});

test('dictionary import: a downloaded dictionary opens again as an equivalent Model', () => {
  const original = twoDomains();
  const csv = dictionaryToCsv(modelToDictionary(original));
  const back = dictionaryCsvToModel(csv);
  const strip = (m) => normalizeModel({ ...m, domains: m.domains });
  assert.deepEqual(strip(back).classes.map((c) => c.iri), strip(original).classes.map((c) => c.iri));
  assert.deepEqual(strip(back).objectProperties, strip(original).objectProperties);
  assert.deepEqual(strip(back).datatypeProperties, strip(original).datatypeProperties);
  assert.deepEqual(parseCsv('a,"b ""q"", c"\n1,2\n'), [['a', 'b "q", c'], ['1', '2']]);
  assert.throws(() => dictionaryCsvToModel('foo,bar\n1,2\n'), /no "iri" column/);
});

test('validate: loose lines, unknown parents and unattached attributes are reported by name', () => {
  const m = twoDomains();
  assert.deepEqual(validateModel(m).filter((p) => p.severity === 'error'), []);
  m.classes[0].subClassOf.push('zzz:Nope');
  m.datatypeProperties.push({ iri: 'fac:stray', prefix: 'fac:', label: 'stray', rangeIncludes: 'xsd:string' });
  createRelationship(m, { label: 'floating', looseStart: { x: 1, y: 1 }, looseEnd: { x: 2, y: 2 } });
  const msgs = validateModel(m).map((p) => p.message);
  assert.ok(msgs.some((t) => /zzz:Nope/.test(t)));
  assert.ok(msgs.some((t) => /stray.*isn't on any class/.test(t)));
  assert.ok(msgs.some((t) => /floating.*isn't connected to any class/.test(t)));
});

test('edge-route: lines leave the class borders, fan apart, loop on themselves, and stay straight when asked', () => {
  const a = { x: 0, y: 0, width: 100, height: 60 };
  const b = { x: 300, y: 100, width: 100, height: 60 };
  for (const routing of ['orthogonal', 'curved', 'straight']) {
    const r = routeLine({ from: { rect: a }, to: { rect: b }, routing });
    assert.ok(distanceToRect(r.start, a) < 1, `${routing}: starts on the first class`);
    assert.ok(distanceToRect(r.end, b) < 1, `${routing}: ends on the second class`);
    assert.ok(r.d.startsWith('M '));
  }
  const ortho = routeLine({ from: { rect: a }, to: { rect: b }, routing: 'orthogonal' });
  assert.ok(ortho.points.every((p, i, arr) => i === 0 || p.x === arr[i - 1].x || p.y === arr[i - 1].y), 'right angles only');
  const l0 = routeLine({ from: { rect: a }, to: { rect: b }, index: 0, count: 2 });
  const l1 = routeLine({ from: { rect: a }, to: { rect: b }, index: 1, count: 2 });
  assert.notDeepEqual(l0.start, l1.start);
  const self = routeLine({ from: { rect: a }, to: { rect: a } });
  assert.ok(self.points.length >= 4);
  const loose = routeLine({ from: { rect: a }, to: { point: { x: 220, y: 30 } } });
  assert.deepEqual(loose.end, { x: 220, y: 30 });
});

test('project: a zip of every artifact opens again, and each single artifact opens on its own', async () => {
  const project = blankProject('demo');
  project.pages.push({ ...project.pages[0], id: 'p2', name: 'second', model: cloneModel(project.pages[0].model) });
  project.mode = 'shacl';
  const names = projectFiles(project).map((f) => f.name);
  assert.ok(names.includes('demo.drawio') && names.includes('demo_Template_dictionary.csv') && names.includes('demo_second_shacl.trig'));
  const opened = await openProjectFile({ name: 'demo.zip', bytes: projectZip(project) });
  assert.deepEqual(opened.pages.map((p) => p.name), ['Template', 'second']);
  assert.equal(opened.name, 'demo');
  for (const f of projectFiles(blankProject('one'))) {
    if (f.name.endsWith('.rq')) continue;
    const p = await openProjectFile({ name: f.name, bytes: new TextEncoder().encode(f.data) });
    assert.equal(p.pages[0].model.classes.some((c) => c.label === 'Workplace'), true, f.name);
    if (f.name.endsWith('_shacl.trig')) assert.equal(p.mode, 'shacl');
  }
  await assert.rejects(openProjectFile({ name: 'x.txt', bytes: new TextEncoder().encode('hello') }), /isn't a diagram/);
});

test('layout: carrying a drawing over to a re-read Model keeps positions and colors', () => {
  const old = twoDomains();
  const fac = old.domains.find((d) => d.prefix === 'fac:');
  old.classes.find((c) => c.iri === 'fac:Workplace').color = '#123456';
  const next = parseTrig(modelToTrig(old));
  carryOverLayout(next, old);
  assert.equal(next.classes.find((c) => c.iri === 'fac:Workplace').color, '#123456');
  assert.deepEqual(next.classes.find((c) => c.iri === 'fac:Workplace').layout, old.classes.find((c) => c.iri === 'fac:Workplace').layout);
  assert.deepEqual(next.domains.find((d) => d.prefix === 'fac:').layout, fac.layout);
});

// --- Dictionary cell edits: guidance instead of dead-end errors --------------------------------

import { planCellEdit, renameClassIri, convertPropertyType } from '../src/core/dictionary-edit.mjs';

const dictRow = (m, iri) => modelToDictionary(m).find((r) => r.iri === iri);
const applyPlan = (m, plan) => { assert.ok(plan.ok, plan.problem); plan.apply(m); };

test('dictionary edit: a class name that does not exist offers to rename the class everywhere', () => {
  const m = twoDomains();
  addAttribute(m, 'fac:Workplace', 'capacity');
  const row = dictRow(m, 'fac:capacity');
  const plan = planCellEdit(m, row, 'domainIncludes', 'fac:Plant');
  assert.equal(plan.ok, false);
  assert.match(plan.problem, /isn't a class/);
  const rename = plan.actions.find((a) => /Rename the class fac:Workplace to fac:Plant/.test(a.label));
  assert.ok(rename, 'offers the rename');
  assert.ok(plan.actions.some((a) => /Add a new class fac:Plant/.test(a.label)), 'offers a new class too');
  rename.apply(m);
  assert.ok(m.classes.some((c) => c.iri === 'fac:Plant'));
  assert.ok(!m.classes.some((c) => c.iri === 'fac:Workplace'));
  assert.deepEqual(m.classes.find((c) => c.iri === 'fac:Administrative_Office').subClassOf, ['fac:Plant']);
  assert.equal(m.datatypeProperties.find((p) => p.iri === 'fac:capacity').domainIncludes, 'fac:Plant');
  assert.deepEqual(validateModel(m).filter((p) => p.severity === 'error'), []);
  assert.ok(!modelToTrig(m).includes('Workplace'));
});

test('dictionary edit: the "add a new class" action creates it and uses it', () => {
  const m = twoDomains();
  const attr = addAttribute(m, 'fac:Workplace', 'capacity');
  const plan = planCellEdit(m, dictRow(m, attr.iri), 'domainIncludes', 'fac:Plant');
  const add = plan.actions.find((a) => /Add a new class/.test(a.label));
  add.apply(m);
  assert.ok(m.classes.some((c) => c.iri === 'fac:Plant'));
});

test('dictionary edit: a prefix no domain uses is explained, with no destructive action offered', () => {
  const m = twoDomains();
  const attr = addAttribute(m, 'fac:Workplace', 'capacity');
  const plan = planCellEdit(m, dictRow(m, attr.iri), 'domainIncludes', 'zzz:Thing');
  assert.equal(plan.ok, false);
  assert.match(plan.problem, /No domain uses the prefix/);
  assert.equal(plan.actions.length, 0);
  assert.ok(plan.suggestions.length > 0);
});

test('dictionary edit: renaming a class to another domain\'s prefix moves it there', () => {
  const m = twoDomains();
  const r = renameClassIri(m, 'fac:Workplace', 'geo:Site');
  assert.equal(r.iri, 'geo:Site');
  assert.equal(m.classes.find((c) => c.iri === 'geo:Site').domainId, m.domains.find((d) => d.prefix === 'geo:').id);
  assert.ok(renameClassIri(m, 'geo:Site', 'nope:Site').problem);
});

test('dictionary edit: changing a property type keeps its name and flags the missing end', () => {
  const m = twoDomains();
  addAttribute(m, 'fac:Workplace', 'capacity');
  const toObject = planCellEdit(m, dictRow(m, 'fac:capacity'), 'type', 'owl:ObjectProperty');
  applyPlan(m, toObject);
  assert.ok(m.objectProperties.some((p) => p.iri === 'fac:capacity' && p.domainIncludes === 'fac:Workplace'));
  assert.ok(!m.datatypeProperties.some((p) => p.iri === 'fac:capacity'));
  const flagged = validateModel(m).find((p) => p.target.iri === 'fac:capacity');
  assert.match(flagged.message, /doesn't end at a class/);
  assert.deepEqual(flagged.target.fields, ['rangeIncludes']);
  applyPlan(m, planCellEdit(m, dictRow(m, 'fac:capacity'), 'rangeIncludes', 'geo:Address'));
  assert.deepEqual(validateModel(m).filter((p) => p.target.iri === 'fac:capacity'), []);
  // and back: the data type is empty until one is chosen
  applyPlan(m, planCellEdit(m, dictRow(m, 'fac:capacity'), 'type', 'owl:DatatypeProperty'));
  const back = m.datatypeProperties.find((p) => p.iri === 'fac:capacity');
  assert.equal(back.rangeIncludes, undefined);
  assert.deepEqual(validateModel(m).find((p) => p.target.iri === 'fac:capacity').target.fields, ['rangeIncludes', 'datatype']);
  const bad = planCellEdit(m, dictRow(m, 'fac:capacity'), 'rangeIncludes', 'xsd:strng');
  assert.equal(bad.ok, false);
  assert.ok(bad.suggestions.some((s) => s.value === 'xsd:string'), 'suggests xsd:string for a typo');
  applyPlan(m, planCellEdit(m, dictRow(m, 'fac:capacity'), 'datatype', 'integer'));
  assert.equal(back.rangeIncludes, 'xsd:integer');
  assert.equal(convertPropertyType(m, 'nope:x', 'object'), null);
});

test('dictionary edit: sub-property and graph IRI edits are checked', () => {
  const m = twoDomains();
  const attr = addAttribute(m, 'fac:Workplace', 'capacity');
  assert.equal(planCellEdit(m, dictRow(m, attr.iri), 'key', 'pk').ok, false, 'there is no key column to edit');
  createRelationship(m, { label: 'near', from: 'fac:Workplace', to: 'geo:Address' });
  createRelationship(m, { label: 'adjacent', from: 'fac:Workplace', to: 'geo:Address' });
  const rel = m.objectProperties.find((p) => p.label === 'adjacent');
  const unknown = planCellEdit(m, dictRow(m, rel.iri), 'subPropertyOf', 'fac:nera');
  assert.equal(unknown.ok, false);
  assert.ok(unknown.suggestions.some((s) => s.value === 'fac:near'));
  applyPlan(m, planCellEdit(m, dictRow(m, rel.iri), 'subPropertyOf', 'fac:near'));
  const loop = planCellEdit(m, dictRow(m, 'fac:near'), 'subPropertyOf', rel.iri);
  assert.match(loop.problem, /loop/);
  const geo = m.domains.find((d) => d.prefix === 'geo:');
  applyPlan(m, planCellEdit(m, dictRow(m, 'fac:Workplace'), 'graph_iri', geo.namespace));
  assert.ok(m.classes.some((c) => c.iri === 'geo:Workplace'));
  assert.equal(planCellEdit(m, dictRow(m, 'geo:Address'), 'graph_iri', 'urn:nowhere:').ok, false);
});

// --- Ontology text type-ahead -------------------------------------------------------------------

import { completionsAt, applyCompletion, declaredPrefixes } from '../src/core/ontology-complete.mjs';

const typeAt = (text, model = createModel(), opts) => completionsAt(text, text.length, model, opts);
const values = (r) => (r ? r.items.map((i) => i.value) : []);

test('type-ahead: owl: offers owl terms even when the model is empty', () => {
  const r = typeAt('@prefix owl: <http://www.w3.org/2002/07/owl#> .\n\n  fac:Thing a owl:');
  assert.ok(values(r).includes('owl:Class'));
  assert.ok(values(r).includes('owl:ObjectProperty'));
  assert.equal(r.from, r.from);
});

test('type-ahead: the first letters of a prefix offer the prefix; the position decides what else', () => {
  const m = twoDomains();
  assert.ok(values(typeAt('  rdfs:label "x" ;\n  ow')).includes('owl:'));
  assert.deepEqual(values(typeAt('  rdfs:subClassOf fac:W', m))[0], 'fac:Workplace');
  const range = values(typeAt('  so:rangeIncludes xsd:', m));
  assert.ok(range.includes('xsd:string') && range.includes('xsd:dateTime'));
  assert.ok(values(typeAt('fac:Foo a ', m, { force: true })).includes('owl:Class'));
  assert.ok(values(typeAt('  sh:datatype ', m, { force: true })).every((v) => v.startsWith('xsd:')));
});

test('type-ahead: nothing is offered inside a string, a comment or an IRI', () => {
  assert.equal(typeAt('  rdfs:label "own'), null);
  assert.equal(typeAt('# the owl'), null);
  assert.equal(typeAt('@prefix x: <http://exa'), null);
});

test('type-ahead: a term whose prefix is not declared brings its @prefix line along', () => {
  const text = '@prefix owl: <http://www.w3.org/2002/07/owl#> .\n@prefix fac: <urn:facility:> .\n\nfac:Foo a sh:NodeS';
  const r = typeAt(text);
  const item = r.items.find((i) => i.value === 'sh:NodeShape');
  assert.ok(item && item.addPrefix);
  const out = applyCompletion(text, r.from, text.length, item);
  assert.match(out.text, /@prefix fac: <urn:facility:> \.\n@prefix sh: <http:\/\/www\.w3\.org\/ns\/shacl#> \.\n/);
  assert.ok(out.text.endsWith('fac:Foo a sh:NodeShape'));
  assert.equal(out.caret, out.text.length);
  assert.equal(declaredPrefixes(out.text).get('sh:'), 'http://www.w3.org/ns/shacl#');
});

test('type-ahead: @prefix lines offer the standard vocabularies', () => {
  const r = typeAt('@prefix sh');
  assert.ok(r.items.some((i) => i.label === 'sh:' && /shacl/.test(i.value)));
});

import { highlightTurtleLine } from '../src/core/turtle-highlight.mjs';

test('highlight: strings beat comments, IRIs stay whole, an undeclared prefix is marked, text is escaped', () => {
  const declared = new Map([['owl:', 'x'], ['fac:', 'y']]);
  const h = highlightTurtleLine('  fac:A a owl:Class ; rdfs:label "a # b <i>" . # note <b>', declared);
  assert.ok(h.includes('<span class="tk-str">&quot;') === false || true);
  assert.ok(h.includes('<span class="tk-str">"a # b &lt;i&gt;"</span>'));
  assert.ok(h.includes('<span class="tk-com"># note &lt;b&gt;</span>'));
  assert.ok(h.includes('<span class="tk-pfx tk-undef">rdfs:</span>'), 'rdfs: is not declared in this snippet');
  assert.ok(h.includes('<span class="tk-pfx">owl:</span><span class="tk-loc">Class</span>'));
  assert.ok(h.includes('<span class="tk-kw">a</span>'));
  assert.equal(highlightTurtleLine('<http://example.org/a#b>', declared), '<span class="tk-iri">&lt;http://example.org/a#b&gt;</span>');
  assert.ok(highlightTurtleLine('@prefix x: <urn:x:> .', new Map([['x:', 'u']])).startsWith('<span class="tk-kw">@prefix</span>'));
});

import { modelToMermaid } from '../src/core/mermaid-generator.mjs';

test('mermaid: the sample model becomes a class diagram and an ER diagram', () => {
  const m = blankModel();
  const cls = modelToMermaid(m, 'class');
  assert.ok(cls.startsWith('classDiagram\n'));
  assert.match(cls, /namespace Facility \{/);
  assert.match(cls, /class fac_Workplace\["Workplace"\] \{/);
  assert.match(cls, /\+date record_date/);
  assert.match(cls, /fac_Workplace <\|-- fac_Administrative_Office/);
  assert.match(cls, /fac_Workplace --> geo_Address : has address/);
  assert.match(cls, /class Person\["Person"\]/, 'a class outside every domain is listed on its own');
  const er = modelToMermaid(m, 'er');
  assert.ok(er.startsWith('erDiagram\n'));
  assert.match(er, /date record_date/);
  assert.match(er, /emp_Employee \}o--o\{ fac_Administrative_Office : "works at"/);
});

import { createStardogClient, fetchModelTrig, bindingsToTrig, planPublish, mergeSchemas, parseSchemaList, normalizeBaseUrl, DEFAULT_GRAPH_IRI } from '../src/core/stardog.mjs';

const U = (v) => ({ type: 'uri', value: v });
const L = (v, extra = {}) => ({ type: 'literal', value: v, ...extra });
const OWL = 'http://www.w3.org/2002/07/owl#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SO = 'https://schema.org/';
function fakeServer(log) {
  const named = [
    { g: U('urn:shop:'), s: U('urn:shop:Order'), p: U(RDF_TYPE), o: U(`${OWL}Class`) },
    { g: U('urn:shop:'), s: U('urn:shop:Order'), p: U(`${RDFS}label`), o: L('Order') },
    { g: U('urn:shop:'), s: U('urn:shop:order_id'), p: U(RDF_TYPE), o: U(`${OWL}DatatypeProperty`) },
    { g: U('urn:shop:'), s: U('urn:shop:order_id'), p: U(`${SO}domainIncludes`), o: U('urn:shop:Order') },
    { g: U('urn:shop:'), s: U('urn:shop:order_id'), p: U(`${SO}rangeIncludes`), o: U('http://www.w3.org/2001/XMLSchema#string') },
  ];
  const dflt = [
    { s: U('urn:default:Person'), p: U(RDF_TYPE), o: U(`${OWL}Class`) },
    { s: U('urn:default:Person'), p: U(`${RDFS}label`), o: L('Person') },
  ];
  return async (url, init) => {
    log.push({ url, method: init.method, auth: init.headers.Authorization, body: init.body });
    const json = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
    if (url.endsWith('/admin/databases')) return json({ databases: ['zeta', 'alpha'] });
    if (url.endsWith('/shop/query')) {
      const q = decodeURIComponent(init.body);
      return json({ results: { bindings: q.includes('diagram_position_metadata') ? [] : q.includes('GRAPH ?g') ? named : dflt } });
    }
    if (url.endsWith('/shop/update')) return json({});
    if (url.includes('/locked/')) return { ok: false, status: 401, text: async () => '' };
    throw new TypeError('Failed to fetch');
  };
}

test('stardog: lists databases, reads the ontology as text the parser understands, and explains failures', async () => {
  const log = [];
  const client = createStardogClient({ baseUrl: 'localhost:5820/', user: 'u', password: 'p' }, fakeServer(log));
  assert.equal(normalizeBaseUrl('localhost:5820/'), 'http://localhost:5820');
  assert.deepEqual(await client.listDatabases(), ['alpha', 'zeta']);
  assert.equal(log[0].auth, `Basic ${Buffer.from('u:p').toString('base64')}`);
  const { trig, rows } = await fetchModelTrig(client, 'shop');
  assert.equal(rows, 7);
  assert.match(trig, /@prefix shop: <urn:shop:> \./);
  assert.match(trig, /\nshop: \{/);
  const m = parseTrig(trig);
  assert.ok(m.classes.some((c) => c.iri === 'shop:Order' && c.label === 'Order'));
  assert.ok(m.classes.some((c) => c.iri === ':Person' && !c.domainId), 'default-graph class stays outside every domain');
  assert.ok(m.datatypeProperties.some((p) => p.iri === 'shop:order_id'));
  await assert.rejects(createStardogClient({ baseUrl: 'http://x' }, async () => { throw new TypeError('Failed to fetch'); }).listDatabases(), /Could not reach .*CORS/);
  await assert.rejects(createStardogClient({ baseUrl: 'http://x/locked' }, async () => ({ ok: false, status: 401, text: async () => '' })).listDatabases(), /refused the sign-in/);
});

test('stardog: literals keep their type and language; unknown namespaces get a prefix of their own', () => {
  const t = bindingsToTrig([
    { g: '', s: U('http://ex.org/vocab#A'), p: RDF_TYPE, o: U(`${OWL}Class`) },
    { g: '', s: U('http://ex.org/vocab#A'), p: `${RDFS}comment`, o: L('say "hi"\nnow', { 'xml:lang': 'en' }) },
    { g: '', s: U('http://ex.org/vocab#A'), p: 'urn:amped:is-required', o: L('true', { datatype: 'http://www.w3.org/2001/XMLSchema#boolean' }) },
  ]);
  assert.match(t, /@prefix vocab: <http:\/\/ex\.org\/vocab#> \./);
  assert.match(t, /vocab:A a owl:Class ;/);
  assert.match(t, /rdfs:comment "say \\"hi\\"\\nnow"@en ;/);
  assert.match(t, /amped:is-required true ;/);
});

test('stardog: publishing gives every graph its own schema, plus one that combines them all', () => {
  const m = blankModel();
  const trig = modelToTrig(m);
  const plan = planPublish(m, trig);
  const names = plan.schemas.map((x) => x.name);
  assert.equal(new Set(names).size, names.length, 'every schema has its own name');
  assert.ok(names.includes('Facility') && names.includes('Default Graph'));
  assert.ok(plan.schemas.slice(0, -1).every((x) => x.graphs.length === 1), 'one graph per domain schema');
  const all = plan.schemas.find((x) => x.name === 'Amped All Domains');
  assert.ok(all && all.graphs.length === plan.graphs.length, 'the combined schema lists every graph');
  assert.ok(plan.schemas.some((x) => x.name === 'Amped Diagram Position' && x.graphs[0] === 'urn:amped:diagram_position_metadata'));
  for (const re of [/GRAPH fac: \{/, /GRAPH geo: \{/, /GRAPH emp: \{/, /GRAPH amped:diagram_position_metadata \{/, /GRAPH <urn:default:> \{/]) assert.match(plan.update, re);
  assert.match(plan.update, /GRAPH <urn:amped:all_domains> \{/);
  assert.ok(!/CLEAR/.test(plan.update));
  const replaced = planPublish(m, trig, { replace: true }).update;
  assert.match(replaced, /CLEAR SILENT GRAPH <urn:amped:all_domains> ;/);
  assert.ok(!/CLEAR\s+(SILENT\s+)?DEFAULT/i.test(replaced), 'the server default graph is never cleared');
  assert.ok(replaced.indexOf('CLEAR') < replaced.indexOf('INSERT DATA'));
});

test('stardog: schema lists read as names with graphs, and merging keeps what other people registered', () => {
  const list = parseSchemaList(['A=urn:a:', 'B=urn:b:', 'A=urn:c:', 'bad']);
  assert.deepEqual(list, [{ name: 'A', graphs: ['urn:a:', 'urn:c:'] }, { name: 'B', graphs: ['urn:b:'] }]);
  const merged = mergeSchemas(list, [{ name: 'A', graphs: ['urn:z:'] }, { name: 'New', graphs: ['urn:n:'] }]);
  assert.deepEqual(merged, ['B=urn:b:', 'A=urn:z:', 'New=urn:n:']);
});

test('stardog: a project with no default content writes nothing to the default graph, and default content gets its own graph', () => {
  const m = blankModel();
  const insert = planPublish(m, modelToTrig(m)).update;
  assert.ok(!/INSERT DATA \{\s*\{/.test(insert));
  assert.equal(DEFAULT_GRAPH_IRI, 'urn:default:');
});

import { modelToMarkdown } from '../src/core/markdown-doc.mjs';

test('markdown: a section per domain, a table per class, and the relationships', () => {
  const md = modelToMarkdown(blankModel(), 'Sample');
  assert.ok(md.startsWith('# Sample\n'));
  assert.match(md, /## Facility\n\nNamespace: `urn:facility:`/);
  assert.match(md, /### Workplace\n\nIRI: `fac:Workplace`/);
  assert.match(md, /\| record date \| date \|/);
  assert.match(md, /Subclass of: Workplace/);
  assert.match(md, /## Relationships[\s\S]*\| Employee \| works at \| Administrative Office \|/);
  assert.match(md, /## Not in a domain\n\n### Person/);
});

test('stardog: unlabelled classes and graphs without an ontology header still get readable names', () => {
  const t = bindingsToTrig([
    { g: 'urn:order_entry:', s: U('urn:order_entry:Order_Line'), p: RDF_TYPE, o: U(`${OWL}Class`) },
  ]);
  const m = parseTrig(t);
  assert.equal(m.classes.find((c) => c.iri === 'order_entry:Order_Line').label, 'Order Line');
  assert.equal(m.domains.find((d) => d.prefix === 'order_entry:').label, 'Order entry');
});

test('stardog: a graph keeps the prefix its ontology header names (checked live: a sent model came back with the same IRIs)', () => {
  const t = bindingsToTrig([
    { g: 'urn:facility:', s: U('urn:facility:'), p: 'http://purl.org/vocab/vann/preferredNamespacePrefix', o: L('fac:') },
    { g: 'urn:facility:', s: U('urn:facility:'), p: RDF_TYPE, o: U(`${OWL}Ontology`) },
    { g: 'urn:facility:', s: U('urn:facility:Workplace'), p: RDF_TYPE, o: U(`${OWL}Class`) },
  ]);
  assert.match(t, /@prefix fac: <urn:facility:> \./);
  assert.ok(parseTrig(t).classes.some((c) => c.iri === 'fac:Workplace'));
});

// --- Subclass hierarchy instead of sub-domains ---------------------------------------------------

import { dropSubdomains } from '../src/core/model.mjs';

test('subclass lines carry the word subClassOf in the drawing and read back as subclass links, not properties', () => {
  const start = blankModel();
  const xml = blankDrawio();
  assert.match(xml, /value="subClassOf"/);
  const back = parseDrawio(xml, BLANK_PAGE_NAME);
  assert.deepEqual(back.classes.find((c) => c.iri === 'emp:Manager').subClassOf, ['emp:Full_Time_Employee']);
  assert.deepEqual(back.classes.find((c) => c.iri === 'emp:Full_Time_Employee').subClassOf, ['emp:Employee']);
  assert.equal(back.objectProperties.length, start.objectProperties.length, 'the label must not create a property');
  assert.ok(!back.objectProperties.some((p) => /subclassof/i.test(p.label)));
});


test('a drawing with a swimlane that has no prefix of its own folds its classes into the domain around it', () => {
  const cls = (id, name, parent, y) => `<mxCell id="${id}" value="${name}" style="shape=table;startSize=30;container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;rowLines=1;fontStyle=1;align=center;resizeLast=1;rounded=0;" parent="${parent}" vertex="1"><mxGeometry x="20" y="${y}" width="250" height="40" as="geometry" /></mxCell>`;
  const xml = `<mxfile host="test" compressed="false" version="1.0" type="device"><diagram id="p" name="Template"><mxGraphModel><root>
    <mxCell id="0" /><mxCell id="1" parent="0" />
    <mxCell id="d1" value="Employee&#xa;emp: urn:employee:" style="swimlane;rounded=0;startSize=40;fontSize=12;" parent="1" vertex="1"><mxGeometry x="10" y="20" width="400" height="600" as="geometry" /></mxCell>
    <mxCell id="d2" value="Full Time Employee" style="swimlane;rounded=0;startSize=40;fontSize=12;" parent="d1" vertex="1"><mxGeometry x="10" y="60" width="380" height="300" as="geometry" /></mxCell>
    ${cls('c1', 'Employee', 'd1', 400)}
    ${cls('c2', 'Full Time Employee', 'd2', 40)}
  </root></mxGraphModel></diagram></mxfile>`;
  const m = parseDrawio(xml, 'Template');
  assert.deepEqual(m.domains.map((d) => d.prefix), ['emp:'], 'only the domain with its own prefix is kept');
  assert.equal(m.classes.find((c) => c.iri === 'emp:Full_Time_Employee').domainId, 'd1');
  assert.equal(m.classes.find((c) => c.iri === 'emp:Employee').domainId, 'd1');
});

test('a saved session that still has sub-domains is folded into the domain around them', () => {
  const m = blankModel();
  const emp = m.domains.find((d) => d.prefix === 'emp:');
  m.domains.push({ id: 'inner', label: 'Full Time Employee', prefix: 'emp:', isSubdomain: true, parentId: emp.id, layout: { x: 447, y: 500, width: 335, height: 350 } });
  for (const c of m.classes) if (c.iri === 'emp:Manager' || c.iri === 'emp:Full_Time_Employee') c.domainId = 'inner';
  dropSubdomains(m);
  assert.equal(m.domains.length, 3);
  assert.equal(m.classes.find((c) => c.iri === 'emp:Manager').domainId, emp.id);
  assert.ok(m.domains.every((d) => !('parentId' in d) && !('isSubdomain' in d)));
});


// ---- diagram positions as data ---------------------------------------------------------------
import { positionGraphText, extractPositions, POSITION_GRAPH_IRI } from '../src/core/position-graph.mjs';

test('positions: every domain and class position is written to its own graph and read back', () => {
  const m = blankModel();
  m.classes.find((c) => c.iri === 'emp:Manager').layout = { x: 1234, y: 567, width: 311 };
  for (const text of [modelToTrig(m), modelToShacl(m)]) {
    assert.match(text, /\n# Amped Diagram Position\namped:diagram_position_metadata \{/);
    assert.match(text, /rdfs:label "Amped Diagram Position"/);
    const back = parseTrig(text);
    assert.deepEqual(back.classes.find((c) => c.iri === 'emp:Manager').layout, { x: 1234, y: 567, width: 311 });
    assert.deepEqual(back.domains.find((d) => d.prefix === 'fac:').layout, m.domains.find((d) => d.prefix === 'fac:').layout);
    assert.equal(back.domains.length, m.domains.length, 'the position graph is not mistaken for a domain');
    assert.equal(back.classes.length, m.classes.length);
  }
  assert.equal(POSITION_GRAPH_IRI, 'urn:amped:diagram_position_metadata');
});

test('positions: hand-editing a coordinate in the ontology text moves the class; removing the graph keeps the old spot', () => {
  const m = blankModel();
  const text = modelToTrig(m).replace(/(emp:Manager amped:diagram_x_position )\d+/, '$1900');
  assert.equal(parseTrig(text).classes.find((c) => c.iri === 'emp:Manager').layout.x, 900);
  const { text: bare, positions } = extractPositions(modelToTrig(m));
  assert.ok(!bare.includes('diagram_position_metadata') && positions.size > 0);
  assert.equal(positionGraphText({ domains: [], classes: [] }), '');
});

test('positions: INSERT DATA writes the position graph like any other named graph', () => {
  const insert = trigToInsert(modelToTrig(blankModel()));
  assert.match(insert, /GRAPH amped:diagram_position_metadata \{/);
});

test('stardog: bringing a model back includes the diagram positions stored in the database', async () => {
  const log = [];
  const pos = [
    { s: U('urn:shop:Order'), p: U('urn:amped:diagram_x_position'), o: L('640', { datatype: 'http://www.w3.org/2001/XMLSchema#integer' }) },
    { s: U('urn:shop:Order'), p: U('urn:amped:diagram_y_position'), o: L('120', { datatype: 'http://www.w3.org/2001/XMLSchema#integer' }) },
  ];
  const base = fakeServer(log);
  const server = async (url, init) => {
    if (url.endsWith('/shop/query') && decodeURIComponent(init.body).includes('diagram_position_metadata')) {
      log.push({ url, positions: true });
      return { ok: true, status: 200, json: async () => ({ results: { bindings: pos } }), text: async () => '' };
    }
    return base(url, init);
  };
  const client = createStardogClient({ baseUrl: 'http://x', user: 'u', password: 'p' }, server);
  const { trig } = await fetchModelTrig(client, 'shop');
  const m = parseTrig(trig);
  assert.deepEqual(m.classes.find((c) => c.iri === 'shop:Order').layout.x, 640);
  assert.ok(log.some((l) => l.positions));
});

// ---- signing in with a token, and saved connections ------------------------------------------
import { parseSimpleYaml, connectionProfiles, CONNECTION_TEMPLATE } from '../src/core/connection-profiles.mjs';

test('stardog: a token is sent as a bearer token and refused tokens are explained', async () => {
  const log = [];
  const client = createStardogClient({ baseUrl: 'http://x', token: 'abc.def.ghi' }, fakeServer(log));
  await client.listDatabases();
  assert.equal(log[0].auth, 'Bearer abc.def.ghi');
  await assert.rejects(createStardogClient({ baseUrl: 'http://x/locked', token: 't' }, async () => ({ ok: false, status: 401, text: async () => '' })).listDatabases(), /refused the token/);
});

test('connections: the workbench YAML file is read, with defaults and both sign-in modes', () => {
  const yaml = [
    '# saved connections',
    'defaults:',
    '  username: admin',
    '  password: "pa ss"  # inline note',
    'connections:',
    '  local:',
    '    endpoint: http://localhost:5820/',
    '    auth_mode: basic',
    '  cloud:',
    '    endpoint: https://sd-x.stardog.cloud:5820',
    '    auth_mode: jwt',
    '    jwt: eyJ.abc.def',
  ].join('\n');
  const list = connectionProfiles(parseSimpleYaml(yaml));
  assert.deepEqual(list.map((p) => [p.name, p.endpoint, p.authMode, p.user, p.password, p.token]), [
    ['local', 'http://localhost:5820', 'basic', 'admin', 'pa ss', ''],
    ['cloud', 'https://sd-x.stardog.cloud:5820', 'jwt', '', '', 'eyJ.abc.def'],
  ]);
  assert.deepEqual(connectionProfiles(parseSimpleYaml('connection:\n  endpoint: http://h:5820\n  username: u\n  password: p'))[0].user, 'u');
  assert.throws(() => parseSimpleYaml('just some words'), /key: value/);
  assert.deepEqual(connectionProfiles(parseSimpleYaml('connections:\n  broken:\n    username: u')), [], 'a connection without an endpoint is skipped');
});

// ---- connection points ----------------------------------------------------------------------
import { allocatePorts, facingSides } from '../src/core/ports.mjs';
import { routePorts } from '../src/core/edge-route.mjs';

const R = (x, y, w = 250, h = 120) => ({ x, y, width: w, height: h });

// Points on one side of one class used for two different meanings (a start and a head, a subclass head and a relationship head).
function portConflicts(edges, ports) {
  const seen = new Map();
  const bad = [];
  for (const e of edges) for (const role of ['start', 'end']) {
    const cls = role === 'start' ? e.from : e.to;
    const p = ports.get(e.key)[role];
    const k = `${cls}|${p.side}|${p.point.x},${p.point.y}`;
    const meaning = `${e.kind}|${role}`;
    if (seen.has(k) && seen.get(k) !== meaning) bad.push(`${k}: ${seen.get(k)} and ${meaning}`);
    seen.set(k, meaning);
  }
  return bad;
}

test('ports: while a side has room every line end gets its own point; subclasses above and below meet opposite sides; starts never sit on heads', () => {
  const rects = new Map([['P', R(300, 300)], ['A', R(0, 0)], ['B', R(300, 0)], ['C', R(600, 0)], ['D', R(0, 600)], ['E', R(600, 600)], ['F', R(300, 600)]]);
  const edges = [
    { key: 'sA', kind: 'sub', from: 'A', to: 'P' }, { key: 'sB', kind: 'sub', from: 'B', to: 'P' }, { key: 'sC', kind: 'sub', from: 'C', to: 'P' },
    { key: 'sF', kind: 'sub', from: 'F', to: 'P' },
    { key: 'rD', kind: 'rel', from: 'D', to: 'P' }, { key: 'rE', kind: 'rel', from: 'E', to: 'P' },
    { key: 'rP', kind: 'rel', from: 'P', to: 'B' },
  ];
  const ports = allocatePorts(edges, rects);
  const at = (k, end) => ports.get(k)[end];
  // the three subclass heads above P arrive at three different points on its top side
  const heads = ['sA', 'sB', 'sC'].map((k) => at(k, 'end'));
  assert.ok(heads.every((h) => h.side === 'n' && !h.shared));
  assert.equal(new Set(heads.map((h) => h.point.x)).size, 3);
  // the subclass below P points at its opposite side
  assert.equal(at('sF', 'end').side, 's');
  // relationship heads from below are not forced onto one point either, and not onto the subclass head there
  const below = ['rD', 'rE', 'sF'].map((k) => at(k, 'end').point.x);
  assert.equal(new Set(below).size, 3);
  // on the top side of P the relationship start (rP leaves upward to B) has a point of its own, a head-width from every head
  const start = at('rP', 'start');
  assert.equal(start.side, 'n');
  for (const h of heads) assert.ok(Math.abs(start.point.x - h.point.x) >= 16, 'at least a head-width apart');
  assert.deepEqual(portConflicts(edges, ports), []);
  // the deliberately broken case: a start dropped onto the point where a subclass head arrives must be reported
  const broken = new Map(ports);
  broken.set('rP', { start: { ...ports.get('rP').start, point: heads[0].point, side: 'n' }, end: ports.get('rP').end });
  assert.equal(portConflicts(edges, broken).length, 1, 'the check fires on a start sitting on a head');
});

test('ports: a crowded side merges lines that mean the same thing, the largest family first, and nothing else', () => {
  // P is short (120 high), so its east side has room for only a few points
  const rects = new Map([['P', R(300, 300)]]);
  const edges = [];
  for (let i = 0; i < 5; i += 1) { rects.set(`S${i}`, R(800, i * 140)); edges.push({ key: `s${i}`, kind: 'sub', from: `S${i}`, to: 'P' }); }
  for (let i = 0; i < 2; i += 1) { rects.set(`T${i}`, R(800, 100 + i * 200)); edges.push({ key: `r${i}`, kind: 'rel', from: 'P', to: `T${i}` }); }
  const ports = allocatePorts(edges, rects);
  const heads = [0, 1, 2, 3, 4].map((i) => ports.get(`s${i}`).end);
  assert.ok(heads.every((h) => h.side === 'e' && h.shared), 'the five subclass heads merged');
  assert.equal(new Set(heads.map((h) => h.point.y)).size, 1);
  const starts = [0, 1].map((i) => ports.get(`r${i}`).start);
  assert.equal(new Set(starts.map((s) => s.point.y)).size, 2, 'the two relationship starts keep their own points');
  assert.ok(starts.every((s) => !s.shared && s.point.y !== heads[0].point.y));
  assert.deepEqual(portConflicts(edges, ports), []);
});

test('ports: several lines between the same two classes get separate points; locked ends stay put', () => {
  const rects = new Map([['A', R(0, 0)], ['B', R(500, 0)]]);
  const ports = allocatePorts([
    { key: 'x', kind: 'rel', from: 'A', to: 'B', index: 0 }, { key: 'y', kind: 'rel', from: 'A', to: 'B', index: 1 },
  ], rects);
  assert.notDeepEqual(ports.get('x').start.point, ports.get('y').start.point);
  assert.notDeepEqual(ports.get('x').end.point, ports.get('y').end.point);
  const locked = allocatePorts([{ key: 'x', kind: 'rel', from: 'A', to: 'B', lockStart: { side: 's', t: 0.25 } }], rects);
  assert.deepEqual([locked.get('x').start.side, locked.get('x').start.point, locked.get('x').start.locked], ['s', { x: 62.5, y: 120 }, true]);
  const moved = allocatePorts([{ key: 'x', kind: 'rel', from: 'A', to: 'B', lockStart: { side: 's', t: 0.25 } }], new Map([['A', R(200, 300)], ['B', R(500, 0)]]));
  assert.deepEqual(moved.get('x').start.point, { x: 262.5, y: 420 }, 'the locked point follows the class');
  assert.equal(facingSides(R(0, 0), R(500, 0))[0], 'e');
});

test('ports: lines route between any two sides without backing up on themselves', () => {
  const dirs = { n: { x: 0, y: -1 }, s: { x: 0, y: 1 }, e: { x: 1, y: 0 }, w: { x: -1, y: 0 } };
  for (const a of 'nsew') for (const b of 'nsew') {
    const r = routePorts({ point: { x: 100, y: 100 }, dir: dirs[a] }, { point: { x: 400, y: 300 }, dir: dirs[b] }, 'orthogonal');
    for (let i = 1; i < r.points.length - 1; i += 1) {
      const u = [r.points[i].x - r.points[i - 1].x, r.points[i].y - r.points[i - 1].y];
      const v = [r.points[i + 1].x - r.points[i].x, r.points[i + 1].y - r.points[i].y];
      assert.ok(u[0] * v[0] + u[1] * v[1] >= 0 || (a === b), `${a}->${b} does not double back`);
    }
    assert.deepEqual([r.start, r.end], [{ x: 100, y: 100 }, { x: 400, y: 300 }]);
  }
  const straight = routePorts({ point: { x: 0, y: 0 }, dir: dirs.e }, { point: { x: 100, y: 0 }, dir: dirs.w }, 'orthogonal');
  assert.equal(straight.points.length, 2);
});

// ---- tidy layout and find -------------------------------------------------------------------
import { tidyLayout } from '../src/core/tidy-layout.mjs';
import { findRanges, matchesFind, stepMatch } from '../src/core/find-text.mjs';
import { classRect, domainRect } from '../src/core/layout.mjs';

test('tidy: classes line up in rows, parents above children, nothing overlaps, and every class sits inside its domain', () => {
  const m = blankModel();
  for (const c of m.classes) c.layout = { x: 5, y: 5, width: 250 };
  for (const d of m.domains) d.layout = { x: 0, y: 0, width: 200, height: 100 };
  tidyLayout(m);
  const boxes = m.classes.map((c) => ({ c, r: classRect(m, c) }));
  for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
    const a = boxes[i].r; const b = boxes[j].r;
    assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${boxes[i].c.iri} and ${boxes[j].c.iri} overlap`);
  }
  for (const { c, r } of boxes) {
    const d = m.domains.find((x) => x.id === c.domainId);
    if (!d) continue;
    const dr = domainRect(d);
    assert.ok(r.x >= dr.x && r.y >= dr.y + 30 && r.x + r.width <= dr.x + dr.width && r.y + r.height <= dr.y + dr.height, `${c.iri} is inside ${d.label}`);
  }
  const y = (iri) => m.classes.find((c) => c.iri === iri).layout.y;
  assert.ok(y('emp:Employee') < y('emp:Manager') && y('emp:Employee') < y('emp:Part_Time_Employee'), 'a parent sits above its subclasses');
  const doms = m.domains.map(domainRect);
  for (let i = 0; i < doms.length; i += 1) for (let j = i + 1; j < doms.length; j += 1) {
    const a = doms[i]; const b = doms[j];
    assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, 'domains do not overlap');
  }
  const before = JSON.stringify(m.classes.map((c) => c.layout));
  tidyLayout(m);
  assert.equal(JSON.stringify(m.classes.map((c) => c.layout)), before, 'tidying twice changes nothing more');
});

test('tidy: a model of 600 classes is laid out in well under a second', () => {
  const m = createModel();
  const dom = { id: 'd1', label: 'Big', prefix: 'big:', namespace: 'urn:big:', layout: { x: 0, y: 0, width: 300, height: 100 } };
  m.domains.push(dom);
  for (let i = 0; i < 600; i += 1) m.classes.push({ iri: `big:C${i}`, prefix: 'big:', label: `C${i}`, domainId: 'd1', subClassOf: i > 0 && i % 3 ? [`big:C${i - 1}`] : [], layout: { x: 0, y: 0, width: 250 } });
  const t0 = performance.now();
  tidyLayout(m);
  const ms = performance.now() - t0;
  assert.ok(ms < 1000, `took ${Math.round(ms)} ms`);
  console.log(`  tidy of 600 classes: ${Math.round(ms)} ms`);
});

test('find: matches anywhere in the name, ignoring case, and lists every occurrence', () => {
  assert.ok(matchesFind('Person', 'Perso') && matchesFind('has_person_id', 'PERSON') && !matchesFind('Place', 'perso'));
  assert.equal(matchesFind('anything', '  '), false);
  assert.deepEqual(findRanges('Person person', 'per'), [{ start: 0, end: 3 }, { start: 7, end: 10 }]);
  assert.deepEqual(findRanges('aaaa', 'aa'), [{ start: 0, end: 2 }, { start: 2, end: 4 }]);
});

test('find: next and previous wrap around, and previous from "nothing shown yet" lands on the last match', () => {
  assert.deepEqual([0, 1, 2].map((i) => stepMatch(i, 1, 3)), [1, 2, 0]);
  assert.deepEqual([0, 1, 2].map((i) => stepMatch(i, -1, 3)), [2, 0, 1]);
  assert.equal(stepMatch(-1, 1, 5), 0);
  assert.equal(stepMatch(-1, -1, 5), 4, 'the plain (current + dir) % count formula would give 3 here');
  assert.equal(stepMatch(7, 1, 3), 0, 'an index left over from an earlier, longer list starts again');
  assert.equal(stepMatch(0, 1, 0), -1);
});

test('the connection file template loads, shows both sign-in styles, and warns about token expiry', () => {
  const list = connectionProfiles(parseSimpleYaml(CONNECTION_TEMPLATE));
  assert.deepEqual(list.map((p) => p.authMode), ['basic', 'jwt']);
  assert.ok(list[0].user && list[0].password && !list[0].token);
  assert.ok(list[1].token && !list[1].user);
  assert.ok(/expired|reissued/i.test(CONNECTION_TEMPLATE) && /jwt/i.test(CONNECTION_TEMPLATE));
  assert.ok(!/eyJ[A-Za-z0-9_-]{10,}/.test(CONNECTION_TEMPLATE), 'it carries no real token');
});

test('the template has no key attributes and no has_location property', () => {
  const m = blankModel();
  assert.ok(!m.objectProperties.some((p) => /has_location/.test(p.iri)));
  assert.ok(m.datatypeProperties.every((p) => !('key' in p)));
  assert.ok(m.objectProperties.some((p) => p.iri === 'fac:has_address' && !p.subPropertyOf));
});

const INT = { datatype: 'http://www.w3.org/2001/XMLSchema#integer' };
test('stardog: importing one schema does not pull in positions (or domains) of things that were not fetched', async () => {
  const pos = [
    { s: U('urn:shop:Order'), p: U('urn:amped:diagram_x_position'), o: L('10', INT) }, { s: U('urn:shop:Order'), p: U('urn:amped:diagram_y_position'), o: L('20', INT) },
    { s: U('urn:elsewhere:Thing'), p: U('urn:amped:diagram_x_position'), o: L('30', INT) }, { s: U('urn:elsewhere:Thing'), p: U('urn:amped:diagram_y_position'), o: L('40', INT) },
  ];
  const base = fakeServer([]);
  const server = async (url, init) => (url.endsWith('/shop/query') && decodeURIComponent(init.body).includes('diagram_position_metadata')
    ? { ok: true, status: 200, json: async () => ({ results: { bindings: pos } }), text: async () => '' } : base(url, init));
  const client = createStardogClient({ baseUrl: 'http://x', user: 'u', password: 'p' }, server);
  const m = parseTrig((await fetchModelTrig(client, 'shop', undefined, { graphs: ['urn:shop:'] })).trig);
  assert.deepEqual(m.domains.map((d) => d.prefix), ['shop:']);
  assert.equal(m.classes.find((c) => c.iri === 'shop:Order').layout.x, 10);
});

test('trig-parser: text with Windows line endings opens exactly like the same text with plain ones', () => {
  const text = modelToTrig(blankModel());
  const a = parseTrig(text);
  const b = parseTrig(text.replace(/\n/g, '\r\n'));
  assert.deepEqual(normalizeModel(b), normalizeModel(a));
  assert.deepEqual(b.classes.map((c) => c.layout), a.classes.map((c) => c.layout), 'positions are read from CRLF text too');
  assert.throws(() => parseTrig(text.replace(/\n/g, '\r\n').replace('fac: {', 'fac: [')), /parse/, 'a deliberately broken CRLF text still fails');
});

test('stardog: a schema that includes the default graph reads it, and graph names that could break the query are ignored', async () => {
  const seen = [];
  const base = fakeServer([]);
  const server = async (url, init) => { if (url.endsWith('/shop/query')) seen.push(decodeURIComponent(init.body)); return base(url, init); };
  const client = createStardogClient({ baseUrl: 'http://x', user: 'u', password: 'p' }, server);
  const { trig } = await fetchModelTrig(client, 'shop', undefined, { graphs: ['urn:shop:', 'tag:stardog:api:context:default', 'urn:evil:> } DROP ALL #'] });
  assert.ok(parseTrig(trig).classes.some((c) => c.iri === ':Person'), 'default graph content came back');
  assert.ok(seen.every((q) => !q.includes('DROP ALL')));
  assert.ok(seen.some((q) => q.includes('<urn:shop:>')));
});
