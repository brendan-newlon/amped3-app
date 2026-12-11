// The Dictionary tab: the Model as a flat table you can edit. A change to a cell is an edit to
// the Model (so the diagram and ontology text follow at once). A value that doesn't fit is not
// applied: the cell stays open, says why, and offers ways forward (other values that would
// work, or a bigger fix such as renaming a class everywhere). Cells that need attention are
// outlined. Browser-only; the decisions live in core/dictionary-edit.mjs.

import { DICTIONARY_COLUMNS, modelToDictionary } from '../core/dictionary.mjs';
import { labelProblem, findItem, iriFor } from '../core/model.mjs';
import { createClass, createDomain, createRelationship, addAttribute, deleteClass, deleteDomain } from '../core/model-ops.mjs';
import { planCellEdit, cellOptions, EDITABLE_COLUMNS, DATATYPE_NAMES } from '../core/dictionary-edit.mjs';
import { validateModel } from '../core/validate.mjs';
import { XSD_TYPES } from '../core/vocab.mjs';
import { findRanges, normalizeFind, stepMatch } from '../core/find-text.mjs';
import { el, openDialog, showToast } from './menu.mjs';
import { attachInputSuggest } from './suggest.mjs';

const DICT_TYPE_LABEL = {
  'owl:Ontology': 'domain', 'owl:Class': 'class', 'owl:DatatypeProperty': 'attribute', 'owl:ObjectProperty': 'relationship',
};
const LIST_COLUMNS = new Set(['domainIncludes', 'subClassOf']);
const XSD_HINT = new Map(XSD_TYPES);

export function createDictionaryView({ host, api }) {
  const state = { sort: { col: null, dir: 1 }, filter: '', flash: null, focusCell: null };

  host.textContent = '';
  const status = el('div', { class: 'dt-status', role: 'alert', hidden: true });
  const addBar = el('div', { class: 'dt-add' }, [
    el('span', { class: 'dt-add-label', text: 'Add' }),
    ...[['Domain', addDomainDialog], ['Class', addClassDialog], ['Attribute', addAttributeDialog], ['Relationship', addRelationshipDialog]].map(([label, fn]) =>
      el('button', { class: 'btn btn-default btn-small', type: 'button', text: `+ ${label}`, onclick: fn })),
  ]);
  const table = el('table', { class: 'dt-table', id: 'dictionary-table' }, [el('thead'), el('tbody')]);
  const info = el('div', { class: 'dt-info' });
  host.append(el('div', { class: 'dt-top' }, [addBar, el('span', { class: 'dt-toolbar-slot' })]), status, table, info);

  // The message area: a plain message, or a message with other values to try and bigger fixes.
  function say(msg, { suggestions = [], actions = [], onSuggest, onAction, anchor } = {}) {
    status.textContent = '';
    status.hidden = !msg;
    status.classList.toggle('float', !!anchor);
    if (!msg) return;
    status.append(el('div', { class: 'dt-msg', text: `⚠ ${msg}` }));
    if (suggestions.length) {
      status.append(el('span', { class: 'dt-lead', text: 'Did you mean' }));
      for (const s of suggestions) status.append(el('button', { class: 'dt-chip', type: 'button', text: s.label, onmousedown: (e) => e.preventDefault(), onclick: () => onSuggest(s) }));
    }
    for (const a of actions) status.append(el('button', { class: 'dt-act', type: 'button', text: a.label, onmousedown: (e) => e.preventDefault(), onclick: () => onAction(a) }));
    if (anchor) {
      // Next to the cell being edited, so it is seen wherever the table is scrolled to.
      const r = anchor.getBoundingClientRect();
      const h = status.offsetHeight || 90;
      status.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 540))}px`;
      status.style.top = `${r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
    }
  }

  // ---- applying a cell edit ----------------------------------------------------------------
  // Returns null when applied, or the plan that explains why not.
  function applyCell(row, col, value) {
    const plan = planCellEdit(api.model(), row, col, value);
    if (!plan.ok) return plan;
    api.commit(plan.label, plan.apply);
    if (col === 'type' && plan.label !== 'No change') {
      const after = DICT_TYPE_LABEL[row.type] === 'attribute' ? 'rangeIncludes' : 'datatype';
      state.focusCell = { iri: row.iri, col: after };
      state.flash = row.iri;
      showToast(after === 'rangeIncludes'
        ? `"${row.label}" is now a relationship. Choose the class it points to.`
        : `"${row.label}" is now an attribute. Choose its data type.`, { label: 'Undo', run: () => api.undo() });
    }
    return null;
  }

  function deleteRow(row) {
    const model = api.model();
    const undo = { label: 'Undo', run: () => api.undo() };
    if (row.type === 'owl:Class') api.commit('Delete class', (m) => deleteClass(m, row.iri));
    else if (row.type === 'owl:DatatypeProperty') api.commit('Delete attribute', (m) => { m.datatypeProperties = m.datatypeProperties.filter((p) => p.iri !== row.iri); });
    else if (row.type === 'owl:ObjectProperty') api.commit('Delete relationship', (m) => { m.objectProperties = m.objectProperties.filter((p) => p.iri !== row.iri); });
    else {
      const dom = model.domains.find((d) => d.prefix === row.iri);
      if (!dom) return;
      const inside = model.classes.filter((c) => c.prefix === dom.prefix).length;
      const run = () => { api.commit('Delete domain', (m) => deleteDomain(m, dom.id)); showToast(`Deleted domain "${dom.label}".`, undo); };
      if (!inside) { run(); return; }
      openDialog({ title: 'Delete this domain?', intro: `"${dom.label}" holds ${inside} ${inside === 1 ? 'class' : 'classes'}. They are deleted with it. You can undo this.`, submitLabel: 'Delete domain', danger: true, onSubmit: run });
      return;
    }
    showToast(`Deleted ${DICT_TYPE_LABEL[row.type]} "${row.label}".`, undo);
  }

  // ---- inline editors -----------------------------------------------------------------------
  function optionsFor(row, col) {
    const model = api.model();
    const values = cellOptions(model, row, col);
    if (col === 'datatype') return values.map((value) => ({ value, hint: XSD_HINT.get(value) || '' }));
    if (col === 'rangeIncludes' && row.type === 'owl:DatatypeProperty') return values.map((value) => ({ value, hint: XSD_HINT.get(value.slice(4)) || '' }));
    if (col === 'graph_iri') return values.map((value) => ({ value, hint: (model.domains.find((d) => d.namespace === value) || {}).label || '' }));
    return values;
  }

  function startEdit(td, row, col) {
    if (td.querySelector('input, select')) return;
    const current = row[col];
    let input;
    if (col === 'type') {
      const options = ['owl:DatatypeProperty', 'owl:ObjectProperty'];
      input = el('select', { class: 'dt-input dt-select' }, options.map((o) => el('option', { value: o, text: o || '(none)', selected: o === current })));
      input.addEventListener('change', () => finish(true));
    } else {
      input = el('input', { class: 'dt-input', type: 'text', value: current, spellcheck: 'false', autocomplete: 'off' });
      if (cellOptions(api.model(), row, col).length) attachInputSuggest(input, () => optionsFor(row, col), { multi: LIST_COLUMNS.has(col) || (col === 'rangeIncludes' && row.type === 'owl:ObjectProperty') });
    }
    td.textContent = '';
    td.append(input);
    td.classList.add('editing');
    let done = false;
    function finish(commit) {
      if (done) return;
      if (commit && input.value.trim() !== String(current).trim()) {
        const plan = applyCell(row, col, input.value.trim());
        if (plan) {
          td.classList.add('bad');
          input.classList.add('bad');
          input.title = plan.problem;
          say(plan.problem, {
            anchor: td,
            suggestions: plan.suggestions,
            actions: plan.actions,
            onSuggest: (s) => { input.value = s.value; td.classList.remove('bad'); input.classList.remove('bad'); finish(true); },
            onAction: (a) => {
              try { api.commit(a.label, a.apply); done = true; say(''); showToast(a.label.replace(/ and use it here$/, '') + ' — done.', { label: 'Undo', run: () => api.undo() }); render(); } catch (err) { say(err.message); }
            },
          });
          input.focus();
          return;
        }
      }
      done = true;
      say('');
      render();
    }
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); done = true; say(''); render(); }
    });
    input.addEventListener('blur', () => { if (!td.classList.contains('bad')) setTimeout(() => finish(true), 130); });
    input.addEventListener('input', () => { td.classList.remove('bad'); input.classList.remove('bad'); say(''); });
    input.focus();
    if (input.select) input.select();
  }

  // The cell's text, with whatever the Find box matched marked.
  function fillCell(td, text) {
    const ranges = findRanges(text, state.filter);
    if (!ranges.length) { td.textContent = text; return; }
    let at = 0;
    for (const r of ranges) {
      if (r.start > at) td.append(text.slice(at, r.start));
      td.append(el('mark', { class: 'dt-hit', text: text.slice(r.start, r.end) }));
      at = r.end;
    }
    if (at < text.length) td.append(text.slice(at));
  }

  // ---- table -------------------------------------------------------------------------------
  function render() {
    const model = api.model();
    const rows = modelToDictionary(model);
    const flagged = new Map(); // iri -> Map(column -> {message, severity})
    for (const p of validateModel(model)) {
      if (!p.target || !p.target.iri || !p.target.fields) continue;
      const cols = flagged.get(p.target.iri) || new Map();
      for (const f of p.target.fields) if (!cols.has(f) || p.severity === 'error') cols.set(f, p);
      flagged.set(p.target.iri, cols);
    }

    const head = table.tHead;
    head.textContent = '';
    const tr = el('tr');
    tr.append(el('th', { class: 'idx' }));
    for (const col of DICTIONARY_COLUMNS) {
      const th = el('th', { text: col, title: `Sort by ${col}` });
      if (state.sort.col === col) th.classList.add(state.sort.dir > 0 ? 'asc' : 'desc');
      th.addEventListener('click', () => {
        if (state.sort.col === col) state.sort.dir = -state.sort.dir;
        else state.sort = { col, dir: 1 };
        render();
      });
      tr.append(th);
    }
    tr.append(el('th', { class: 'act' }));
    head.append(tr);

    const needle = state.filter.trim().toLowerCase();
    let shown = rows.map((r, i) => ({ r, n: i + 1 }));
    if (needle) shown = shown.filter(({ r }) => DICTIONARY_COLUMNS.some((c) => r[c].toLowerCase().includes(needle)));
    state.shown = shown.length;
    const { col, dir } = state.sort;
    if (col) shown.sort((a, b) => dir * a.r[col].localeCompare(b.r[col], undefined, { numeric: true }));

    const body = table.tBodies[0];
    body.textContent = '';
    const frag = document.createDocumentFragment();
    let flashRow = null;
    let focusTd = null;
    for (const { r, n } of shown) {
      const row = el('tr', { 'data-iri': r.iri, class: state.flash === r.iri ? 'flash' : '' });
      if (state.flash === r.iri) flashRow = row;
      row.append(el('td', { class: 'idx', text: String(n) }));
      const editable = EDITABLE_COLUMNS[r.type] || [];
      const bad = flagged.get(r.iri);
      for (const c of DICTIONARY_COLUMNS) {
        const td = el('td', { 'data-col': c });
        if (c === 'required' && r.type === 'owl:DatatypeProperty') {
          const box = el('input', { type: 'checkbox', class: 'dt-check', 'aria-label': `${r.label} is required` });
          box.checked = r.required === 'TRUE';
          box.addEventListener('change', () => applyCell(r, 'required', box.checked ? 'TRUE' : ''));
          td.append(box);
        } else {
          fillCell(td, r[c]);
          if (editable.includes(c)) {
            td.classList.add('editable');
            td.title = 'Click to edit';
            td.addEventListener('click', () => startEdit(td, r, c));
          }
          if (c === 'type') td.classList.add('kind', DICT_TYPE_LABEL[r.type] || '');
        }
        const issue = bad && bad.get(c);
        if (issue) {
          td.classList.add('flagged');
          if (issue.severity !== 'error') td.classList.add('warn');
          td.title = `${issue.message}${td.classList.contains('editable') ? ' Click to fix it.' : ''}`;
        }
        if (state.focusCell && state.focusCell.iri === r.iri && state.focusCell.col === c) focusTd = { td, r, c };
        row.append(td);
      }
      row.append(el('td', { class: 'act' }, [el('button', { class: 'dt-del', type: 'button', title: `Delete this ${DICT_TYPE_LABEL[r.type]}`, 'aria-label': `Delete ${r.label}`, text: '×', onclick: () => deleteRow(r) })]));
      frag.append(row);
    }
    body.append(frag);
    if (flashRow) { flashRow.scrollIntoView({ block: 'nearest' }); state.flash = null; }
    if (focusTd) {
      const { td, r, c } = focusTd;
      state.focusCell = null;
      td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      startEdit(td, r, c);
    }

    const total = rows.length;
    let text = shown.length ? `Showing 1 to ${shown.length} of ${shown.length} entries` : 'Showing 0 to 0 of 0 entries';
    if (shown.length !== total) text += ` (filtered from ${total} total entries)`;
    info.textContent = text;
  }

  // ---- adding ------------------------------------------------------------------------------
  const domainOptions = (model) => [{ label: '(no domain)', value: '' }, ...model.domains.map((d) => ({ label: d.label, value: d.id }))];
  const classOptions = (model, none) => [...(none ? [{ label: '(not attached)', value: '' }] : []), ...model.classes.map((c) => ({ label: c.iri, value: c.iri }))];

  function addDomainDialog() {
    openDialog({
      title: 'Add a domain', intro: 'A domain groups classes and gives their names a shared prefix.',
      fields: [{ name: 'label', label: 'Name', value: '' }], submitLabel: 'Add domain',
      validate: (v) => labelProblem(v.label) || (api.model().domains.some((d) => d.label === v.label.trim()) ? `A domain named "${v.label.trim()}" already exists.` : null),
      onSubmit: (v) => { let d; api.commit('Add domain', (m) => { d = createDomain(m, { label: v.label.trim() }); }); state.flash = d.prefix; render(); },
    });
  }
  function addClassDialog() {
    const model = api.model();
    openDialog({
      title: 'Add a class', fields: [{ name: 'label', label: 'Name', value: '' }, { name: 'domain', label: 'Domain', value: model.domains[0] ? model.domains[0].id : '', options: domainOptions(model) }],
      submitLabel: 'Add class',
      validate: (v) => {
        const bad = labelProblem(v.label);
        if (bad) return bad;
        const d = api.model().domains.find((x) => x.id === v.domain);
        return findItem(api.model(), iriFor(d ? d.prefix : ':', v.label.trim())) ? `"${v.label.trim()}" is already used in that domain.` : null;
      },
      onSubmit: (v) => { let c; api.commit('Add class', (m) => { c = createClass(m, { label: v.label.trim(), domainId: v.domain || null }); }); state.flash = c.iri; render(); },
    });
  }
  function addAttributeDialog() {
    const model = api.model();
    if (!model.classes.length) { showToast('Add a class first — an attribute belongs to a class.'); return; }
    openDialog({
      title: 'Add an attribute',
      fields: [
        { name: 'label', label: 'Name', value: '' },
        { name: 'cls', label: 'On class', value: model.classes[0].iri, options: classOptions(model) },
        { name: 'type', label: 'Data type', value: 'string', options: DATATYPE_NAMES.map((t) => ({ label: t, value: t })) },
      ],
      submitLabel: 'Add attribute',
      validate: (v) => {
        const bad = labelProblem(v.label);
        if (bad) return bad;
        const c = api.model().classes.find((x) => x.iri === v.cls);
        return c && findItem(api.model(), iriFor(c.prefix, v.label.trim())) ? `"${v.label.trim()}" is already used in that domain.` : null;
      },
      onSubmit: (v) => {
        let p;
        api.commit('Add attribute', (m) => { p = addAttribute(m, v.cls, v.label.trim()); p.rangeIncludes = `xsd:${v.type}`; });
        state.flash = p.iri; render();
      },
    });
  }
  function addRelationshipDialog() {
    const model = api.model();
    openDialog({
      title: 'Add a relationship', intro: 'A relationship points from one class to another. Leave an end unattached to fill it in later.',
      fields: [
        { name: 'label', label: 'Name', value: '' },
        { name: 'from', label: 'From class', value: model.classes[0] ? model.classes[0].iri : '', options: classOptions(model, true) },
        { name: 'to', label: 'To class', value: model.classes[1] ? model.classes[1].iri : '', options: classOptions(model, true) },
      ],
      submitLabel: 'Add relationship',
      validate: (v) => {
        const bad = labelProblem(v.label);
        if (bad) return bad;
        const c = api.model().classes.find((x) => x.iri === v.from);
        return findItem(api.model(), iriFor(c ? c.prefix : ':', v.label.trim())) ? `"${v.label.trim()}" is already used in that domain.` : null;
      },
      onSubmit: (v) => {
        let p;
        api.commit('Add relationship', (m) => { p = createRelationship(m, { label: v.label.trim(), from: v.from || null, to: v.to || null }); });
        state.flash = p.iri; render();
      },
    });
  }

  return {
    render,
    // The Find box: only the rows containing the text stay, with the text marked.
    setFind(q, rerender = true) {
      state.filter = normalizeFind(q);
      state.findAt = -1;
      if (rerender) render();
    },
    findCount() { return state.filter ? table.querySelectorAll('mark.dt-hit').length : 0; },
    findIndex() { return state.findAt == null ? -1 : state.findAt; },
    findNext(dir = 1) {
      const marks = [...table.querySelectorAll('mark.dt-hit')];
      if (!marks.length) return;
      for (const m of marks) m.classList.remove('now');
      state.findAt = stepMatch(state.findAt, dir, marks.length);
      marks[state.findAt].classList.add('now');
      marks[state.findAt].scrollIntoView({ block: 'center', inline: 'nearest' });
    },
  };
}
