// App wiring. The one piece of state is the project (name, model style, pages, each page's
// Model). The diagram, the dictionary and the ontology text are three live views of the
// current page's Model: every edit in any view goes through commit(), which changes the
// Model, re-places anything new, and redraws the views.
// Browser DOM-dependent; verify in the browser preview, not from Node.

import { autoLayout } from '../core/layout.mjs';
import { cloneModel, dropSubdomains } from '../core/model.mjs';
import { parseTrig, isShaclTrig } from '../core/trig-parser.mjs';
import { trigToInsert } from '../core/sparql-generator.mjs';
import { modelToDictionary, dictionaryToCsv } from '../core/dictionary.mjs';
import { generateDrawioPages } from '../core/drawio-generator.mjs';
import {
  blankProject, createPage, modelToText, projectFiles, projectZip, openProjectFile, replacePageModel, stamp,
} from '../core/project.mjs';
import { createDiagramView } from './diagram-view.mjs';
import { createDictionaryView } from './dictionary-view.mjs';
import { createCodeEditor } from './code-editor.mjs';
import { openStardogDialog } from './stardog-dialog.mjs';
import { normalizeFind } from '../core/find-text.mjs';
import { modelToMermaid } from '../core/mermaid-generator.mjs';
import { modelToMarkdown } from '../core/markdown-doc.mjs';
import { el, openMenu, openDialog, openInfoDialog, showToast, editInPlace, saveBlob } from './menu.mjs';

const UNDO_LIMIT = 80;

const appState = {
  project: blankProject('my_model'),
  pageId: null,
  tab: 'diagram',
  dirty: false,
  savedSnap: null, // the project as last saved or opened; null = never matches
  undo: [],
  redo: [],
  pending: null,
  lastChangeMs: 0,
  ontologyEdited: false,
};
appState.pageId = appState.project.pages[0].id;

const $ = (id) => document.getElementById(id);
const currentPage = () => appState.project.pages.find((p) => p.id === appState.pageId) || appState.project.pages[0];
const currentModel = () => currentPage().model;

// ---- undo / redo -----------------------------------------------------------------------

const snapshot = () => JSON.stringify({
  mode: appState.project.mode,
  pageId: appState.pageId,
  pages: appState.project.pages.map((p) => ({ id: p.id, name: p.name, model: p.model })),
});

function restore(text) {
  const s = JSON.parse(text);
  appState.project.mode = s.mode;
  appState.project.pages = s.pages;
  appState.pageId = s.pages.some((p) => p.id === s.pageId) ? s.pageId : s.pages[0].id;
}

function pushUndo(text) {
  appState.undo.push(text);
  if (appState.undo.length > UNDO_LIMIT) appState.undo.shift();
  appState.redo = [];
}

// "Unsaved changes" means: differs from what was last saved or opened. Undoing back to that
// state clears it again.
function updateDirty() { appState.dirty = appState.savedSnap === null || snapshot() !== appState.savedSnap; }

function undo() {
  if (!appState.undo.length) return;
  appState.redo.push(snapshot());
  restore(appState.undo.pop());
  appState.ontologyEdited = false;
  afterChange({ markDirty: true });
  if (appState.tab === 'ontology') renderOntology(true);
}

function redo() {
  if (!appState.redo.length) return;
  appState.undo.push(snapshot());
  restore(appState.redo.pop());
  appState.ontologyEdited = false;
  afterChange({ markDirty: true });
  if (appState.tab === 'ontology') renderOntology(true);
}

// Ctrl+Z / Ctrl+Y (also Ctrl+Shift+Z) undo and redo model edits made in any view. Inside a text
// field the browser's own undo handles what is being typed, except in the ontology text once its
// edits have been applied (then the model's history is the one that matters).
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  const wantsUndo = k === 'z' && !e.shiftKey;
  const wantsRedo = k === 'y' || (k === 'z' && e.shiftKey);
  if (!wantsUndo && !wantsRedo) return;
  const t = e.target;
  const typing = t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]');
  if (typing && !(t.id === 'trig-text' && !appState.ontologyEdited)) return;
  if (document.querySelector('.dlg-backdrop')) return;
  e.preventDefault();
  if (wantsUndo) undo(); else redo();
}, true);

// A change made in one step: snapshot for undo, apply, refresh everything.
function commit(label, mutate) {
  const before = snapshot();
  try {
    mutate(currentModel());
  } catch (e) {
    restore(before);
    afterChange({ markDirty: false });
    showToast(`That change couldn't be applied: ${e.message}`);
    return;
  }
  pushUndo(before);
  afterChange({ markDirty: true });
}

// A change made over many small steps (a drag): begin() before the first, end() after the last.
function beginEdit() { appState.pending = snapshot(); }
function endEdit(changed) {
  const before = appState.pending;
  appState.pending = null;
  if (!before) return;
  if (changed) { pushUndo(before); afterChange({ markDirty: true }); } else { restore(before); afterChange({ markDirty: false }); }
}

const diagramApi = {
  model: currentModel,
  pageId: () => appState.pageId,
  commit,
  begin: beginEdit,
  end: endEdit,
  undo,
  redo,
  canUndo: () => appState.undo.length > 0,
  canRedo: () => appState.redo.length > 0,
};

// ---- views -------------------------------------------------------------------------------

const diagramView = createDiagramView({ host: $('diagram-host'), api: diagramApi });
const dictionaryView = createDictionaryView({ host: $('dictionary-host'), api: diagramApi });
const ontoEditor = createCodeEditor({ textarea: $('trig-text'), getModel: () => currentModel() });

function afterChange({ markDirty }) {
  const t0 = performance.now();
  autoLayout(currentModel());
  if (markDirty) updateDirty();
  renderAll();
  appState.lastChangeMs = Math.round((performance.now() - t0) * 10) / 10;
}

function renderHero() {
  const box = $('now-showing');
  box.textContent = '';
  box.append(el('span', { class: 'ns-name', text: appState.project.name }), el('span', { class: 'ns-sep', text: '·' }), el('span', { class: 'ns-page', text: currentPage().name }));
  if (appState.dirty) box.append(el('span', { class: 'ns-dirty', title: 'Download the project to keep your changes', text: 'unsaved changes' }));
  for (const b of document.querySelectorAll('.seg button')) b.classList.toggle('on', b.dataset.mode === appState.project.mode);
}

function renderPageTabs() {
  const bar = $('page-tabs');
  bar.textContent = '';
  for (const p of appState.project.pages) {
    const b = el('button', { class: `page-tab${p.id === appState.pageId ? ' on' : ''}`, type: 'button', text: p.name, title: 'Double-click to rename, right-click for more' });
    b.addEventListener('click', () => switchPage(p.id));
    b.addEventListener('dblclick', () => renamePage(p.id, b));
    b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY, [
        { label: 'Rename page', onClick: () => renamePage(p.id, b) },
        { label: 'Duplicate page', onClick: () => duplicatePage(p.id) },
        { divider: true },
        { label: 'Delete page', danger: true, disabled: appState.project.pages.length < 2, onClick: () => deletePage(p.id) },
      ]);
    });
    bar.append(b);
  }
  bar.append(el('button', { class: 'page-tab add', type: 'button', title: 'Add a page', text: '+', onclick: addPage }));
}

function renderOntology(force) {
  const box = $('trig-text');
  if (!force && (document.activeElement === box || appState.ontologyEdited)) return;
  box.value = modelToText(currentModel(), appState.project.mode);
  ontoEditor.refresh();
  ontoEditor.setErrorLine(null);
  $('onto-status').hidden = true;
  $('onto-apply').disabled = true;
  $('onto-revert').disabled = true;
}

function renderActive() {
  if (appState.tab === 'diagram') diagramView.render();
  else if (appState.tab === 'dictionary') dictionaryView.render();
  else if (appState.tab === 'ontology') renderOntology();
}

function renderAll() {
  renderHero();
  renderPageTabs();
  renderActive();
  updateFindCount();
  scheduleAutosave();
}

// ---- keeping work safe -------------------------------------------------------------------
// The open project is copied into this browser's local storage a moment after every change, so a
// closed tab or a crash never loses work. It stays on this computer; Open/New offers it back.

const AUTOSAVE_KEY = 'amped3.autosave';
let autosaveTimer = null;
let autosavedHere = false; // this page session has written a copy
function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    try {
      if (appState.dirty) {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ name: appState.project.name, savedAt: Date.now(), snapshot: snapshot() }));
        autosavedHere = true;
      } else if (autosavedHere && appState.undo.length + appState.redo.length > 0) {
        // undone back to the saved state: the stored copy would only offer edits that were taken back
        localStorage.removeItem(AUTOSAVE_KEY);
        autosavedHere = false;
      }
    } catch { /* storage full or blocked: saving to a file still works */ }
  }, 1200);
}
function savedSession() {
  try {
    const s = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) || 'null');
    if (!s || !s.snapshot) return null;
    const snap = JSON.parse(s.snapshot);
    return { name: s.name, savedAt: s.savedAt, snap };
  } catch { return null; }
}
function restoreSession(saved) {
  for (const pg of saved.snap.pages) dropSubdomains(pg.model);
  loadProject({ name: saved.name, mode: saved.snap.mode, pages: saved.snap.pages });
  appState.pageId = saved.snap.pages.some((p) => p.id === saved.snap.pageId) ? saved.snap.pageId : saved.snap.pages[0].id;
  appState.savedSnap = null;
  appState.dirty = true;
  renderAll();
}
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};
function renderSavedSession() {
  const box = $('saved-session');
  const saved = savedSession();
  box.textContent = '';
  box.hidden = !saved;
  if (!saved) return;
  const n = saved.snap.pages.length;
  box.append(
    el('h4', { text: 'Pick up where you left off' }),
    el('p', { class: 'muted', text: `“${saved.name}”, ${n} ${n === 1 ? 'page' : 'pages'}, kept in this browser ${ago(saved.savedAt)}.` }),
    el('button', { class: 'btn btn-primary', type: 'button', text: 'Restore it', onclick: () => confirmReplace(() => restoreSession(saved)) }),
  );
}

// ---- tabs ----------------------------------------------------------------------------------

function showTab(name) {
  applyOntologyEdits(); // leaving the ontology text with unapplied edits applies them first
  appState.tab = name;
  document.querySelectorAll('.nav-tabs li').forEach((li) => li.classList.toggle('active', li.firstElementChild.dataset.tab === name));
  document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
  document.body.dataset.tab = name;
  const finder = activeFinder();
  if (finder) finder.setFind(findInput.value, name === 'ontology');
  if (name === 'diagram') diagramView.show();
  else renderActive();
  updateFindCount();
}

document.querySelectorAll('.nav-tabs a').forEach((a) => {
  a.addEventListener('click', (e) => { e.preventDefault(); showTab(a.dataset.tab); });
});

// ---- pages -------------------------------------------------------------------------------

function switchPage(id) {
  applyOntologyEdits();
  appState.pageId = id;
  appState.ontologyEdited = false;
  renderHero();
  renderPageTabs();
  if (appState.tab === 'diagram') diagramView.show(); else renderActive();
}

function uniquePageName(base) {
  const names = new Set(appState.project.pages.map((p) => p.name));
  let name = base;
  for (let n = 2; names.has(name); n += 1) name = `${base} ${n}`;
  return name;
}

function addPage() {
  const before = snapshot();
  const page = createPage(uniquePageName('Page'));
  appState.project.pages.push(page);
  pushUndo(before);
  appState.pageId = page.id;
  updateDirty();
  renderAll();
  if (appState.tab === 'diagram') diagramView.show();
}

function duplicatePage(id) {
  const src = appState.project.pages.find((p) => p.id === id);
  const before = snapshot();
  const page = createPage(uniquePageName(`${src.name} copy`), cloneModel(src.model));
  appState.project.pages.splice(appState.project.pages.indexOf(src) + 1, 0, page);
  pushUndo(before);
  appState.pageId = page.id;
  updateDirty();
  renderAll();
  if (appState.tab === 'diagram') diagramView.show();
}

function deletePage(id) {
  if (appState.project.pages.length < 2) return;
  const page = appState.project.pages.find((p) => p.id === id);
  const before = snapshot();
  appState.project.pages = appState.project.pages.filter((p) => p.id !== id);
  pushUndo(before);
  if (appState.pageId === id) appState.pageId = appState.project.pages[0].id;
  updateDirty();
  renderAll();
  if (appState.tab === 'diagram') diagramView.show();
  showToast(`Deleted page "${page.name}".`, { label: 'Undo', run: undo });
}

function renamePage(id, button) {
  const page = appState.project.pages.find((p) => p.id === id);
  const r = button.getBoundingClientRect();
  editInPlace({ left: r.left, top: r.top, width: r.width + 20, height: r.height }, page.name, (text) => {
    if (!text) return 'A page needs a name.';
    if (appState.project.pages.some((p) => p.id !== id && p.name === text)) return `A page named "${text}" already exists.`;
    const before = snapshot();
    page.name = text;
    pushUndo(before);
    updateDirty();
    renderAll();
    return null;
  }, { fontSize: 13 });
}

// ---- ontology text -----------------------------------------------------------------------

function applyOntologyEdits() {
  if (!appState.ontologyEdited) return true;
  const box = $('trig-text');
  const status = $('onto-status');
  if (box.value === modelToText(currentModel(), appState.project.mode)) {
    appState.ontologyEdited = false;
    renderOntology(true);
    return true;
  }
  let next;
  try {
    next = parseTrig(box.value);
  } catch (e) {
    status.hidden = false;
    status.className = 'alert alert-danger';
    status.textContent = `The ontology text can't be read yet, so nothing was changed. ${e.message.replace(/^trig-parser: /, '')}`;
    const at = /line (\d+)/.exec(e.message);
    if (at) ontoEditor.setErrorLine(Number(at[1]));
    return false;
  }
  const before = snapshot();
  replacePageModel(currentPage(), next);
  const shacl = isShaclTrig(box.value);
  if ((appState.project.mode === 'shacl') !== shacl) {
    appState.project.mode = shacl ? 'shacl' : 'owl';
    showToast(shacl ? 'Switched to SHACL style: the text describes node shapes.' : 'Switched to OWL style: the text uses domain and range.');
  }
  pushUndo(before);
  appState.ontologyEdited = false;
  status.hidden = true;
  afterChange({ markDirty: true });
  renderOntology();
  return true;
}

$('trig-text').addEventListener('input', () => {
  ontoEditor.setErrorLine(null);
  appState.ontologyEdited = true;
  $('onto-apply').disabled = false;
  $('onto-revert').disabled = false;
  const s = $('onto-status');
  s.hidden = false;
  s.className = 'alert alert-info';
  s.textContent = 'Edited. The diagram and dictionary update when you click Apply changes or leave this box.';
});
$('trig-text').addEventListener('blur', () => { if (appState.ontologyEdited && appState.tab === 'ontology') applyOntologyEdits(); });
$('trig-text').addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); applyOntologyEdits(); } });
$('onto-apply').addEventListener('click', () => applyOntologyEdits());
$('onto-revert').addEventListener('click', () => { appState.ontologyEdited = false; renderOntology(); });

// ---- model style ---------------------------------------------------------------------------

document.querySelectorAll('.seg button').forEach((b) => {
  b.addEventListener('click', () => {
    if (!applyOntologyEdits()) return;
    if (appState.project.mode === b.dataset.mode) return;
    const before = snapshot();
    appState.project.mode = b.dataset.mode;
    pushUndo(before);
    appState.ontologyEdited = false;
    renderAll();
    showToast(b.dataset.mode === 'shacl'
      ? 'Ontology text now uses SHACL: classes are node shapes and attributes and relationships are property shapes (sh:property, sh:path).'
      : 'Ontology text now uses OWL: attributes and relationships carry domainIncludes and rangeIncludes.');
  });
});

// ---- downloads ---------------------------------------------------------------------------

const saveText = (filename, text, type) => saveBlob(filename, new Blob([text], { type }));
const baseName = () => appState.project.name.replace(/[^A-Za-z0-9._-]+/g, '_');
const pageSuffix = () => (appState.project.pages.length > 1 ? `_${currentPage().name.replace(/[^A-Za-z0-9._-]+/g, '_')}` : '');

function downloadZip() {
  if (!applyOntologyEdits()) return;
  saveBlob(`${baseName()}_${stamp()}.zip`, new Blob([projectZip(appState.project)], { type: 'application/zip' }));
  appState.savedSnap = snapshot();
  appState.dirty = false;
  renderHero();
}
function downloadDiagram() {
  saveText(`${baseName()}_${stamp()}.drawio`, generateDrawioPages(appState.project.pages.map((p) => ({ name: p.name, model: p.model }))), 'application/xml');
  appState.savedSnap = snapshot();
  appState.dirty = false;
  renderHero();
}
const downloadDictionary = () => saveText(`${baseName()}${pageSuffix()}_dictionary_${stamp()}.csv`, dictionaryToCsv(modelToDictionary(currentModel())), 'text/csv');
const downloadOntology = () => saveText(`${baseName()}${pageSuffix()}_${appState.project.mode === 'shacl' ? 'shacl' : 'ontology'}_${stamp()}.trig`, modelToText(currentModel(), appState.project.mode), 'text/plain');
const downloadInsert = () => saveText(`${baseName()}${pageSuffix()}_insert_${stamp()}.rq`, trigToInsert(modelToText(currentModel(), appState.project.mode)), 'text/plain');

const downloadMermaid = (kind) => saveText(`${baseName()}${pageSuffix()}_${kind === 'er' ? 'er' : 'classes'}_${stamp()}.mmd`, modelToMermaid(currentModel(), kind), 'text/plain');
const downloadMarkdown = () => saveText(`${baseName()}${pageSuffix()}_dictionary_${stamp()}.md`, modelToMarkdown(currentModel(), `${appState.project.name} · ${currentPage().name}`), 'text/markdown');
async function copyMermaid(kind) {
  try { await navigator.clipboard.writeText(modelToMermaid(currentModel(), kind)); showToast('Mermaid diagram copied. Paste it into any Mermaid editor, or a GitHub or wiki page.'); } catch { showToast('Copying was blocked by the browser. Use the download instead.'); }
}

// ---- opening and creating ----------------------------------------------------------------

function loadProject(project) {
  appState.project = project;
  appState.pageId = project.pages[0].id;
  appState.undo = [];
  appState.redo = [];
  appState.ontologyEdited = false;
  for (const pg of project.pages) autoLayout(pg.model); // so the saved state already has every position
  appState.savedSnap = snapshot();
  appState.dirty = false;
  $('status-error').hidden = true;
  showTab('diagram');
  renderAll();
}

function confirmReplace(then) {
  if (!appState.dirty) { then(); return; }
  openDialog({
    title: 'Replace what is open?', intro: 'There are changes you have not downloaded. Opening something else discards them.',
    submitLabel: 'Discard and continue', danger: true, onSubmit: then,
  });
}

async function openFile(file) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const project = await openProjectFile({ name: file.name, bytes });
    confirmReplace(() => {
      loadProject(project);
      const n = project.pages.reduce((s, p) => s + p.model.classes.length, 0);
      showToast(`Opened ${file.name}: ${project.pages.length} ${project.pages.length === 1 ? 'page' : 'pages'}, ${n} ${n === 1 ? 'class' : 'classes'}.`);
    });
  } catch (err) {
    const box = $('status-error');
    box.hidden = false;
    box.textContent = `Couldn't open ${file.name}. ${err.message.replace(/^trig-parser: /, '')}`;
    showTab('open');
  }
}

$('open-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  $('open-file-name').value = file.name;
  openFile(file);
  e.target.value = '';
});
$('open-file-btn').addEventListener('click', () => $('open-file').click());

window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  openFile(e.dataTransfer.files[0]);
});

function createNew() {
  const name = $('new-model-name').value.trim() || 'my_model';
  confirmReplace(() => { loadProject(blankProject(name)); });
}
$('new-model-btn').addEventListener('click', createNew);

// ---- hero menu ---------------------------------------------------------------------------

$('menu-btn').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  openMenu(r.left, r.bottom + 4, [
    { label: 'New model…', onClick: () => showTab('open') },
    { label: 'Open a file…', onClick: () => $('open-file').click() },
    { divider: true },
    { label: 'Connection…', onClick: showStardog },
    { label: 'Export…', onClick: () => $('export-btn').click() },
    { divider: true },
    { label: 'About', onClick: showAbout },
  ]);
});

$('export-btn').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const shacl = appState.project.mode === 'shacl';
  openMenu(Math.max(8, r.right - 280), r.bottom + 4, [
    { label: 'Everything as a zip', onClick: downloadZip },
    { heading: 'Diagram' },
    { label: 'draw.io file (.drawio)', onClick: downloadDiagram },
    { label: 'Mermaid class diagram (.mmd)', onClick: () => downloadMermaid('class') },
    { label: 'Mermaid entity-relationship diagram (.mmd)', onClick: () => downloadMermaid('er') },
    { label: 'Copy Mermaid class diagram', onClick: () => copyMermaid('class') },
    { heading: 'Documents' },
    { label: 'Data dictionary (.csv)', onClick: downloadDictionary },
    { label: 'Data dictionary as a readable document (.md)', onClick: downloadMarkdown },
    { heading: 'Ontology' },
    { label: `Ontology text (.trig, ${shacl ? 'SHACL' : 'OWL'})`, onClick: downloadOntology },
    { label: 'SPARQL INSERT (.rq)', onClick: downloadInsert },
  ]);
});

function showStardog() {
  if (!applyOntologyEdits()) return;
  openStardogDialog({
    getModel: currentModel,
    getMode: () => appState.project.mode,
    pageName: () => currentPage().name,
    onImport(model, dbName) {
      const before = snapshot();
      const page = createPage(uniquePageName(dbName), model);
      appState.project.pages.push(page);
      pushUndo(before);
      appState.pageId = page.id;
      updateDirty();
      showTab('diagram');
      renderAll();
    },
  });
}
$('stardog-btn').addEventListener('click', showStardog);

// ---- find in this view -----------------------------------------------------------------------

const findInput = $('find-input');
const findCountEl = $('find-count');
const activeFinder = () => (appState.tab === 'diagram' ? diagramView : appState.tab === 'dictionary' ? dictionaryView : appState.tab === 'ontology' ? ontoEditor : null);
const findPrev = $('find-prev');
const findNextBtn = $('find-next');
function updateFindCount() {
  const finder = activeFinder();
  const has = normalizeFind(findInput.value) !== '';
  findInput.disabled = !finder;
  const n = finder && has ? finder.findCount() : 0;
  findPrev.disabled = !n;
  findNextBtn.disabled = !n;
  if (!finder || !has) { findCountEl.textContent = ''; return; }
  const at = finder.findIndex();
  findCountEl.textContent = !n ? 'No matches' : at >= 0 && at < n ? `${at + 1} of ${n}` : `${n} ${n === 1 ? 'match' : 'matches'}`;
}
function stepFind(dir) {
  const finder = activeFinder();
  if (!finder) return;
  finder.findNext(dir);
  updateFindCount();
}
findPrev.addEventListener('click', () => stepFind(-1));
findNextBtn.addEventListener('click', () => stepFind(1));
findInput.addEventListener('input', () => {
  const finder = activeFinder();
  if (finder) finder.setFind(findInput.value, true);
  updateFindCount();
});
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
  if (e.key === 'Escape') { findInput.value = ''; findInput.dispatchEvent(new Event('input')); findInput.blur(); }
});
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && activeFinder()) { e.preventDefault(); findInput.focus(); findInput.select(); }
});

function showAbout() {
  openInfoDialog('About', [
    'Amped keeps three views of one model in step: a diagram, a data dictionary and an ontology. Change any of them and the other two update straight away.',
    'Everything happens in this page and no internet connection is needed. Nothing leaves it unless you connect to a Stardog server yourself, and then only what you choose to send.',
    'Diagram files use the draw.io file format, so they also open in draw.io (diagrams.net). draw.io is a trademark of JGraph Ltd; Amped is not affiliated with it.',
  ]);
}

window.addEventListener('beforeunload', (e) => {
  if (appState.dirty) { e.preventDefault(); e.returnValue = ''; }
});

// ---- start ------------------------------------------------------------------------------

autoLayout(currentModel());
appState.savedSnap = snapshot();
renderAll();
showTab('diagram');
renderSavedSession();
{
  const saved = savedSession();
  if (saved) showToast(`Your last session “${saved.name}” (${ago(saved.savedAt)}) is available.`, { label: 'Restore', run: () => restoreSession(saved) });
}
