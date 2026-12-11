// A project is the thing a person works on: a name, a model style (OWL or SHACL), and one or
// more diagram pages, each holding one Model. This module builds the downloadable artifacts
// from a project and opens a project back from any one of them.

import { uid, cloneModel } from './model.mjs';
import { autoLayout, carryOverLayout } from './layout.mjs';
import { parseDrawioPages } from './drawio-parser.mjs';
import { generateDrawioPages } from './drawio-generator.mjs';
import { expandDrawio, isCompressedDrawio } from './drawio-codec.mjs';
import { modelToTrig } from './trig-generator.mjs';
import { modelToShacl } from './shacl-generator.mjs';
import { parseTrig, isShaclTrig } from './trig-parser.mjs';
import { trigToInsert } from './sparql-generator.mjs';
import { modelToDictionary, dictionaryToCsv } from './dictionary.mjs';
import { dictionaryCsvToModel, isDictionaryCsv } from './dictionary-import.mjs';
import { createZip, readZip } from './zip.mjs';
import { blankModel, BLANK_PAGE_NAME } from './blank-model.mjs';

export const MODEL_STYLES = ['owl', 'shacl'];

export function createPage(name, model) {
  const m = model || { domains: [], classes: [], datatypeProperties: [], objectProperties: [], rules: [] };
  autoLayout(m);
  return { id: uid('p'), name, model: m };
}

export function blankProject(name = 'my_model') {
  return { name, mode: 'owl', pages: [createPage(BLANK_PAGE_NAME, blankModel())] };
}

export function modelToText(model, mode) {
  return mode === 'shacl' ? modelToShacl(model) : modelToTrig(model);
}

const slug = (s) => String(s).trim().replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'page';
export const stamp = () => new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '');

// Every artifact of a project, ready to save or zip: [{ name, data, type }].
export function projectFiles(project) {
  const base = slug(project.name);
  const multi = project.pages.length > 1;
  const files = [{
    name: `${base}.drawio`, type: 'application/xml',
    data: generateDrawioPages(project.pages.map((p) => ({ name: p.name, model: p.model }))),
  }];
  for (const page of project.pages) {
    const sfx = multi ? `_${slug(page.name)}` : '';
    const text = modelToText(page.model, project.mode);
    files.push({ name: `${base}${sfx}_dictionary.csv`, type: 'text/csv', data: dictionaryToCsv(modelToDictionary(page.model)) });
    files.push({ name: `${base}${sfx}_ontology.trig`, type: 'text/plain', data: modelToTrig(page.model) });
    files.push({ name: `${base}${sfx}_shacl.trig`, type: 'text/plain', data: modelToShacl(page.model) });
    files.push({ name: `${base}${sfx}_insert.rq`, type: 'text/plain', data: trigToInsert(text) });
  }
  return files;
}

export function projectZip(project) {
  return createZip(projectFiles(project).map((f) => ({ name: f.name, data: f.data })));
}

const stripExt = (name) => name.replace(/\.[^.]+$/, '');

function fromPages(name, pages, mode) {
  return { name, mode, pages: pages.map((p) => createPage(p.name, p.model)) };
}

// Open a project from the text of one file. kind: 'drawio' | 'trig' | 'csv'
async function openText(name, text) {
  const base = stripExt(name);
  if (/<(mxfile|diagram)\b/.test(text)) {
    const xml = isCompressedDrawio(text) ? await expandDrawio(text) : text;
    const pages = parseDrawioPages(xml);
    if (!pages.length) throw new Error("That diagram has no pages.");
    // "current_version" sorts first, as in Amped 2.
    pages.sort((a, b) => (b.name === 'current_version') - (a.name === 'current_version'));
    return fromPages(base, pages, 'owl');
  }
  if (isDictionaryCsv(text)) {
    return fromPages(base, [{ name: 'Model', model: dictionaryCsvToModel(text) }], 'owl');
  }
  if (/@prefix|GRAPH\s|^\s*\{|^\S+:\s*\{/m.test(text)) {
    return fromPages(base, [{ name: 'Model', model: parseTrig(text) }], isShaclTrig(text) ? 'shacl' : 'owl');
  }
  throw new Error("That file isn't a diagram (.drawio), a model (.trig or .ttl), a dictionary (.csv) or a project (.zip).");
}

// file: { name, bytes: Uint8Array }. A zip is searched for the richest artifact inside it:
// a diagram (it carries the layout), else a model, else a dictionary.
export async function openProjectFile(file) {
  const dec = new TextDecoder();
  if (/\.zip$/i.test(file.name) || (file.bytes[0] === 0x50 && file.bytes[1] === 0x4b)) {
    const entries = await readZip(file.bytes);
    const rank = (n) => (/\.drawio$/i.test(n) ? 0 : /\.(trig|ttl)$/i.test(n) ? 1 : /\.csv$/i.test(n) ? 2 : 9);
    const best = entries.filter((e) => rank(e.name) < 9).sort((a, b) => rank(a.name) - rank(b.name));
    if (!best.length) throw new Error('That zip has no diagram, model or dictionary file in it.');
    const project = await openText(best[0].name, dec.decode(best[0].data));
    project.name = stripExt(file.name);
    return project;
  }
  return openText(file.name, dec.decode(file.bytes));
}

// Replace a page's Model (after an Ontology text edit or similar) keeping its drawing details.
export function replacePageModel(page, nextModel) {
  carryOverLayout(nextModel, page.model);
  autoLayout(nextModel);
  page.model = nextModel;
}

export function cloneProject(project) {
  return { name: project.name, mode: project.mode, pages: project.pages.map((p) => ({ id: p.id, name: p.name, model: cloneModel(p.model) })) };
}
