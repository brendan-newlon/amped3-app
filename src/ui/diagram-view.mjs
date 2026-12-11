// The diagram editor: an SVG canvas that draws the current page's Model and edits it directly.
// Nothing is stored in the picture itself — every change is an edit to the Model (through
// api.commit / api.begin+end), and the picture is redrawn from the Model. Browser-only.
//
// Things a person can do here: add domains (swimlanes), classes (tables with attribute rows)
// and lines; drag things around; right-click anything to change its color, line shape,
// direction, attributes and so on. A line that isn't attached to a class at both ends is drawn
// red, and a red ring marks a free end that is close enough to a class to look attached.

import {
  CLASS_W, HEADER_H, ROW_H, DOMAIN_HEADER, MIN_CLASS_W, MIN_DOMAIN_W, MIN_DOMAIN_H,
  attributesOf, classRect, classHeight, domainRect, domainAt, edgePairs, looseEndPoint,
} from '../core/layout.mjs';
import { routeLine, distanceToRect, arrowHead } from '../core/edge-route.mjs';
import { allocatePorts } from '../core/ports.mjs';
import { tidyLayout } from '../core/tidy-layout.mjs';
import { matchesFind, normalizeFind, stepMatch } from '../core/find-text.mjs';
import { iriList, renameLabel, renameProblem, findItem } from '../core/model.mjs';
import {
  createClass, createDomain, createRelationship, addAttribute, removeAttribute, moveAttribute,
  deleteClass, deleteDomain, translateDomain, syncMembership, addSubclass,
  reverseSubclass, removeSubclass, reverseLine, deleteLine, attachLineEnd, detachLineEnd,
  moveLooseEnd, setDomainInfo, countDependents,
} from '../core/model-ops.mjs';
import { el, openMenu, closeMenu, openDialog, editInPlace, showToast } from './menu.mjs';

const DV_NEAR = 34;
const DV_CLASS_COLOR = '#47607f';
const DV_DOMAIN_COLOR = '#5c6b80';
const DV_LINE_COLOR = '#9fb3c8';
const DV_RED = '#ff5d5d';
const DV_DATATYPES = ['string', 'integer', 'double', 'boolean', 'date', 'datetime', 'day', 'month', 'year'];

const dvEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dvSnap = (v, off) => (off ? Math.round(v) : Math.round(v / 10) * 10);
const dvTrunc = (text, px, charW) => {
  const max = Math.max(3, Math.floor(px / charW));
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const dvPlain = (iri) => iri.slice(iri.indexOf(':') + 1);

const DV_ICONS = {
  select: '<path d="M5 3l12 8-5 1.5L9.5 18z" fill="currentColor"/>',
  domain: '<rect x="3" y="4" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 2"/><path d="M3 8h16" stroke="currentColor" stroke-width="1.6"/>',
  class: '<rect x="4" y="4" width="14" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4 9h14M4 13.5h14" stroke="currentColor" stroke-width="1.4"/>',
  line: '<path d="M3 17L16 6" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M19 4l-7 1.2 5 5z" fill="currentColor"/>',
  subclass: '<path d="M3 17L14 8" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M19 4l-7.5 1 5.2 5.4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  undo: '<path d="M8 7L4 11l4 4M4 11h9a4 4 0 010 8h-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  redo: '<path d="M14 7l4 4-4 4M18 11H9a4 4 0 000 8h3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
};
const dvIcon = (name) => `<svg viewBox="0 0 22 22" width="20" height="20" aria-hidden="true">${DV_ICONS[name]}</svg>`;

const DV_TOOLS = [
  { id: 'select', label: 'Select and move', key: 'V' },
  { id: 'domain', label: 'Add a domain — drag out a box', key: 'D' },
  { id: 'class', label: 'Add a class — click where it goes', key: 'C' },
  { id: 'line', label: 'Add a relationship — drag from a class', key: 'R' },
  { id: 'subclass', label: 'Add a subclass line — drag from the child to the parent', key: 'S' },
];

const DV_HINTS = {
  select: 'Right-click anything to change it · drag the background to pan · scroll to pan, Ctrl+scroll to zoom',
  domain: 'Drag out a box for the new domain. Classes inside it belong to it. Esc to cancel.',
  class: 'Click where the new class should go. Esc to cancel.',
  line: 'Drag from a class to another class. Letting go in empty space leaves a red, unattached end. Esc to cancel.',
  subclass: 'Drag from the child class to its parent class. Esc to cancel.',
};

export function createDiagramView({ host, api }) {
  const state = { scale: 1, tx: 40, ty: 40, sel: null, tool: 'select', drag: null, dropDomain: null, edges: new Map(), viewed: new Set(), renderQueued: false, find: '', findList: [], findAt: -1 };
  const views = new Map(); // page id -> { scale, tx, ty }

  host.textContent = '';
  host.classList.add('dv');
  host.tabIndex = 0;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'dv-svg');
  svg.innerHTML = `
    <defs>
      <pattern id="dv-grid-s" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".8" fill="#2b323d"/></pattern>
      <pattern id="dv-grid-l" width="100" height="100" patternUnits="userSpaceOnUse"><rect width="100" height="100" fill="url(#dv-grid-s)"/><circle cx="1" cy="1" r="1.4" fill="#3a4350"/></pattern>
    </defs>
    <rect class="dv-bg" x="-100000" y="-100000" width="200000" height="200000" fill="url(#dv-grid-l)"/>
    <g class="dv-world"><g class="dv-layer-domains"></g><g class="dv-layer-edges"></g><g class="dv-layer-classes"></g><g class="dv-layer-labels"></g><g class="dv-layer-overlay"></g></g>`;
  host.append(svg);
  const world = svg.querySelector('.dv-world');
  const layers = {
    domains: svg.querySelector('.dv-layer-domains'), edges: svg.querySelector('.dv-layer-edges'),
    classes: svg.querySelector('.dv-layer-classes'), labels: svg.querySelector('.dv-layer-labels'),
    overlay: svg.querySelector('.dv-layer-overlay'),
  };

  // ---- chrome: toolbar, zoom, hint -------------------------------------------------------
  const toolbar = el('div', { class: 'dv-toolbar', role: 'toolbar', 'aria-label': 'Diagram tools' });
  const toolButtons = new Map();
  for (const t of DV_TOOLS) {
    const b = el('button', { class: 'dv-tool', type: 'button', title: `${t.label} (${t.key})`, 'aria-label': t.label, onclick: () => setTool(t.id) });
    b.innerHTML = dvIcon(t.id);
    toolButtons.set(t.id, b);
    toolbar.append(b);
  }
  const undoBtn = el('button', { class: 'dv-tool', type: 'button', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', onclick: () => api.undo() });
  undoBtn.innerHTML = dvIcon('undo');
  const redoBtn = el('button', { class: 'dv-tool', type: 'button', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', onclick: () => api.redo() });
  redoBtn.innerHTML = dvIcon('redo');
  toolbar.append(el('div', { class: 'dv-tool-sep' }), undoBtn, redoBtn);

  const zoomLabel = el('button', { class: 'dv-zoom-label', type: 'button', title: 'Reset zoom to 100%', text: '100%', onclick: () => zoomTo(1) });
  const zoomBox = el('div', { class: 'dv-zoom' }, [
    el('button', { class: 'dv-zbtn', type: 'button', title: 'Zoom out', text: '−', onclick: () => zoomBy(1 / 1.2) }),
    zoomLabel,
    el('button', { class: 'dv-zbtn', type: 'button', title: 'Zoom in', text: '+', onclick: () => zoomBy(1.2) }),
    el('button', { class: 'dv-zbtn dv-zfit', type: 'button', title: 'Fit the whole diagram in view', text: 'Fit', onclick: () => fit() }),
    el('button', { class: 'dv-zbtn dv-ztidy', type: 'button', title: 'Tidy up: line the domains and classes up in neat rows (Undo brings the old arrangement back)', text: 'Tidy', onclick: () => tidy() }),
  ]);
  const hint = el('div', { class: 'dv-hint' });
  const empty = el('div', { class: 'dv-empty', hidden: true }, [
    el('p', { class: 'dv-empty-title', text: 'This page is empty' }),
    el('p', { text: 'Add a domain or a class from the toolbar on the left, or right-click anywhere on the canvas.' }),
  ]);
  host.append(toolbar, zoomBox, hint, empty);

  // ---- coordinates -----------------------------------------------------------------------
  const clientToWorld = (cx, cy) => {
    const r = svg.getBoundingClientRect();
    return { x: (cx - r.left - state.tx) / state.scale, y: (cy - r.top - state.ty) / state.scale };
  };
  const worldToClient = (wx, wy) => {
    const r = svg.getBoundingClientRect();
    return { x: r.left + state.tx + wx * state.scale, y: r.top + state.ty + wy * state.scale };
  };
  const clientBox = (wx, wy, ww, wh) => {
    const a = worldToClient(wx, wy);
    return { left: a.x, top: a.y, width: ww * state.scale, height: wh * state.scale };
  };

  function applyView() {
    world.setAttribute('transform', `translate(${state.tx} ${state.ty}) scale(${state.scale})`);
    const bg = svg.querySelector('.dv-bg');
    bg.setAttribute('transform', '');
    zoomLabel.textContent = `${Math.round(state.scale * 100)}%`;
    const pageId = api.pageId();
    if (pageId) views.set(pageId, { scale: state.scale, tx: state.tx, ty: state.ty });
  }

  function zoomAt(factor, cx, cy) {
    const next = Math.max(0.15, Math.min(2.5, state.scale * factor));
    const r = svg.getBoundingClientRect();
    const px = cx - r.left;
    const py = cy - r.top;
    state.tx = px - ((px - state.tx) / state.scale) * next;
    state.ty = py - ((py - state.ty) / state.scale) * next;
    state.scale = next;
    applyView();
  }
  function zoomBy(f) { const r = svg.getBoundingClientRect(); zoomAt(f, r.left + r.width / 2, r.top + r.height / 2); }
  function zoomTo(s) { zoomBy(s / state.scale); }

  function contentBounds() {
    const m = api.model();
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    const take = (r) => { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height); };
    for (const d of m.domains) if (d.layout) take(domainRect(d));
    for (const c of m.classes) if (c.layout) take(classRect(m, c));
    for (const e of state.edges.values()) for (const p of [e.route.start, e.route.end]) take({ x: p.x, y: p.y, width: 0, height: 0 });
    return x1 < x0 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }

  function tidy() {
    const m = api.model();
    if (!m.classes.length && !m.domains.length) { showToast('There is nothing to tidy yet.'); return; }
    api.commit('Tidy layout', (mm) => tidyLayout(mm));
    fit();
    showToast('Layout tidied.', { label: 'Undo', run: () => api.undo() });
  }

  let fitWhenSized = false;
  new ResizeObserver(() => {
    if (fitWhenSized && svg.getBoundingClientRect().width) { fitWhenSized = false; fit(); }
  }).observe(svg);

  function fit() {
    const b = contentBounds();
    const r = svg.getBoundingClientRect();
    // The page may not have been laid out yet (the editor is on a tab that isn't showing):
    // fit as soon as it has a size.
    if (!r.width) { fitWhenSized = true; return; }
    if (!b) { state.scale = 1; state.tx = 80; state.ty = 40; applyView(); return; }
    const pad = 70;
    const s = Math.max(0.15, Math.min(1.25, (r.width - pad * 2) / Math.max(b.width, 1), (r.height - pad * 2) / Math.max(b.height, 1)));
    state.scale = s;
    state.tx = (r.width - b.width * s) / 2 - b.x * s;
    state.ty = (r.height - b.height * s) / 2 - b.y * s;
    applyView();
  }

  // ---- drawing ---------------------------------------------------------------------------
  function collectEdges(m, rects) {
    const edges = new Map();
    const groups = new Map();
    const add = (e) => { edges.set(e.key, e); if (e.group) { if (!groups.has(e.group)) groups.set(e.group, []); groups.get(e.group).push(e); } };
    m.objectProperties.forEach((p, pi) => {
      edgePairs(p).forEach(([d, r], idx) => {
        const dRect = d && rects.get(d);
        const rRect = r && rects.get(r);
        add({
          key: `r|${p.iri}|${idx}`, kind: 'rel', p, idx, d, r, dRect, rRect, propIndex: pi,
          group: dRect && rRect ? [d, r].sort().join('>') : null,
        });
      });
    });
    for (const c of m.classes) {
      for (const parent of c.subClassOf || []) {
        if (!rects.has(parent)) continue;
        add({ key: `s|${c.iri}|${parent}`, kind: 'sub', cls: c, d: c.iri, r: parent, dRect: rects.get(c.iri), rRect: rects.get(parent), group: [c.iri, parent].sort().join('>') });
      }
    }
    for (const list of groups.values()) list.forEach((e, i) => { e.index = i; e.count = list.length; });
    // Several lines of one kind between the same two classes get separate connection points.
    const kindCounts = new Map();
    for (const e of edges.values()) {
      if (!e.group) continue;
      const k = `${e.kind}|${e.group}`;
      e.pindex = kindCounts.get(k) || 0;
      kindCounts.set(k, e.pindex + 1);
    }
    const ports = allocatePorts([...edges.values()].filter((e) => e.group && e.d !== e.r).map((e) => {
      const locks = (e.kind === 'rel' ? (e.p.style || {}).locks && (e.p.style || {}).locks[`${e.d}>${e.r}`] : (e.cls.subStyle || {}).locks && (e.cls.subStyle || {}).locks[e.r]) || {};
      return { key: e.key, kind: e.kind, from: e.d, to: e.r, index: e.pindex || 0, lockStart: locks.start, lockEnd: locks.end };
    }), rects);
    for (const e of edges.values()) {
      const style = e.kind === 'rel' ? (e.p.style || {}) : (e.cls.subStyle || {});
      e.routing = style.routing || 'orthogonal';
      e.color = style.color || DV_LINE_COLOR;
      const from = e.dRect ? { rect: e.dRect } : { point: e.kind === 'rel' ? looseEndPoint(m, e.p, 'start', e.propIndex) : { x: 0, y: 0 } };
      const to = e.rRect ? { rect: e.rRect } : { point: e.kind === 'rel' ? looseEndPoint(m, e.p, 'end', e.propIndex) : { x: 0, y: 0 } };
      e.loose = !e.dRect || !e.rRect;
      e.ports = ports.get(e.key) || null;
      e.route = routeLine({ from, to, routing: e.routing, index: e.index || 0, count: e.count || 1, ports: e.ports });
    }
    return edges;
  }

  function nearClass(point, rects) {
    for (const r of rects.values()) if (distanceToRect(point, r) <= DV_NEAR) return true;
    return false;
  }

  function render() {
    const m = api.model();
    const rects = new Map(m.classes.filter((c) => c.layout).map((c) => [c.iri, classRect(m, c)]));
    state.edges = collectEdges(m, rects);
    const sel = state.sel;
    const fq = state.find;
    const hit = (...texts) => !!fq && texts.some((t) => matchesFind(t, fq));
    state.findList = [];
    svg.classList.toggle('finding', !!fq);

    const doms = m.domains.filter((d) => d.layout);
    let html = '';
    for (const d of doms) {
      const r = domainRect(d);
      const color = d.color || DV_DOMAIN_COLOR;
      const selected = sel && sel.kind === 'domain' && sel.id === d.id;
      const sub = `${d.prefix}  ${d.namespace || 'no namespace yet'}`;
      const dHit = hit(d.label, sub);
      if (dHit) state.findList.push({ kind: 'domain', id: d.id });
      html += `<g class="dv-domain${selected ? ' sel' : ''}${dHit ? ' hit' : ''}${state.dropDomain === d.id ? ' drop' : ''}" data-id="${dvEsc(d.id)}">
        <rect class="dv-domain-body" x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="8" fill="${color}" fill-opacity=".10" stroke="${color}"/>
        <rect class="dv-domain-edge" data-k="domain" data-id="${dvEsc(d.id)}" x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="8"/>
        <path class="dv-domain-head" data-k="domain" data-id="${dvEsc(d.id)}" d="M${r.x} ${r.y + 8}a8 8 0 0 1 8-8h${r.width - 16}a8 8 0 0 1 8 8v${DOMAIN_HEADER - 8}h-${r.width}z" fill="${color}" fill-opacity=".5"/>
        <text class="dv-domain-title" x="${r.x + 14}" y="${r.y + 18}">${dvEsc(dvTrunc(d.label, r.width - 28, 8))}</text>
        <text class="dv-domain-sub" x="${r.x + 14}" y="${r.y + 33}">${dvEsc(dvTrunc(sub, r.width - 28, 6.2))}</text></g>`;
    }
    layers.domains.innerHTML = html;

    // classes
    html = '';
    for (const c of m.classes) {
      if (!c.layout) continue;
      const r = rects.get(c.iri);
      const color = c.color || DV_CLASS_COLOR;
      const selected = sel && ((sel.kind === 'class' && sel.id === c.iri) || (sel.kind === 'row' && sel.classIri === c.iri));
      const attrs = attributesOf(m, c.iri);
      let rows = '';
      let rowHits = 0;
      const cHit = hit(c.label);
      if (cHit) state.findList.push({ kind: 'class', iri: c.iri });
      attrs.forEach((p, i) => {
        const y = r.y + HEADER_H + i * ROW_H;
        const isSel = sel && sel.kind === 'row' && sel.id === p.iri && sel.classIri === c.iri;
        const type = p.rangeIncludes ? dvPlain(p.rangeIncludes) : 'no type';
        const rHit = hit(p.label, type);
        if (rHit) { rowHits += 1; state.findList.push({ kind: 'attribute', iri: p.iri, classIri: c.iri }); }
        const labelX = r.x + 12;
        const typeW = type.length * 6.2 + 12;
        const label = dvTrunc(p.label, r.width - (labelX - r.x) - typeW - (p.required ? 16 : 4), 6.7);
        rows += `<g class="dv-row${isSel ? ' sel' : ''}${rHit ? ' hit' : ''}" data-k="row" data-id="${dvEsc(p.iri)}" data-class="${dvEsc(c.iri)}">
          <rect class="dv-row-hit" x="${r.x + 1}" y="${y}" width="${r.width - 2}" height="${ROW_H}"/>
          <path class="dv-row-line" d="M${r.x} ${y} h${r.width}"/>
          <text class="dv-row-label" x="${labelX}" y="${y + 18}">${dvEsc(label)}${p.required ? '<tspan class="dv-req"> *</tspan>' : ''}</text>
          <text class="dv-row-type${p.rangeIncludes ? '' : ' none'}" x="${r.x + r.width - 10}" y="${y + 18}" text-anchor="end">${dvEsc(type)}</text></g>`;
      });
      if (!attrs.length) rows = `<text class="dv-row-empty" x="${r.x + 12}" y="${r.y + HEADER_H + 19}">no attributes yet</text>`;
      html += `<g class="dv-class${selected ? ' sel' : ''}${c.dashed ? ' dashed' : ''}${cHit ? ' hit' : ''}${rowHits ? ' has-hit' : ''}" data-id="${dvEsc(c.iri)}">
        <rect class="dv-class-body" data-k="class" data-id="${dvEsc(c.iri)}" x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="6" stroke="${color}"/>
        <path class="dv-class-head" data-k="class" data-id="${dvEsc(c.iri)}" d="M${r.x} ${r.y + 6}a6 6 0 0 1 6-6h${r.width - 12}a6 6 0 0 1 6 6v${HEADER_H - 6}h-${r.width}z" fill="${color}"/>
        <text class="dv-class-title" data-k="class" data-id="${dvEsc(c.iri)}" x="${r.x + r.width / 2}" y="${r.y + 21}" text-anchor="middle">${dvEsc(dvTrunc(c.label, r.width - 24, 7.6))}</text>
        ${rows}
        ${[['n', r.x + r.width / 2, r.y], ['s', r.x + r.width / 2, r.y + r.height], ['w', r.x, r.y + r.height / 2], ['e', r.x + r.width, r.y + r.height / 2]]
          .map(([side, x, y]) => `<circle class="dv-dot" data-k="dot" data-id="${dvEsc(c.iri)}" data-side="${side}" cx="${x}" cy="${y}" r="6"/>`).join('')}</g>`;
    }
    layers.classes.innerHTML = html;

    // lines
    let eHtml = '';
    let lHtml = '';
    let oHtml = '';
    for (const e of state.edges.values()) {
      const selected = sel && sel.kind === 'edge' && sel.id === e.key;
      const stroke = e.loose ? DV_RED : e.color;
      const dash = e.kind === 'rel' && e.p.dashed ? ' stroke-dasharray="7 5"' : '';
      const head = arrowHead(e.route.end, e.route.endDir);
      const pts = head.map((p) => `${p.x},${p.y}`).join(' ');
      eHtml += `<g class="dv-edge${selected ? ' sel' : ''}${e.loose ? ' loose' : ''}" data-k="edge" data-id="${dvEsc(e.key)}">
        <path class="dv-hit" d="${e.route.d}"/>
        <path class="dv-line" d="${e.route.d}" stroke="${stroke}"${dash}/>
        <polygon class="dv-arrow${e.kind === 'sub' ? ' hollow' : ''}" points="${pts}" stroke="${stroke}" fill="${e.kind === 'sub' ? '#1b1f26' : stroke}"/></g>`;
      if (e.kind === 'rel' || e.kind === 'sub') {
        const text = e.kind === 'sub' ? 'subClassOf' : dvTrunc(e.p.label, 220, 6.4);
        const w = text.length * 6.4 + 14;
        const eHit = hit(e.kind === 'sub' ? text : e.p.label);
        if (eHit) state.findList.push({ kind: 'edge', key: e.key });
        lHtml += `<g class="dv-label${e.kind === 'sub' ? ' sub' : ''}${selected ? ' sel' : ''}${e.loose ? ' loose' : ''}${eHit ? ' hit' : ''}" data-k="edge" data-id="${dvEsc(e.key)}">
          <rect x="${e.route.mid.x - w / 2}" y="${e.route.mid.y - 10}" width="${w}" height="20" rx="4"/>
          <text x="${e.route.mid.x}" y="${e.route.mid.y + 4}" text-anchor="middle">${dvEsc(text)}</text></g>`;
      }
      const ends = [['start', e.route.start, !e.dRect], ['end', e.route.end, !e.rRect]];
      for (const [end, pt, free] of ends) {
        if (free) {
          const near = nearClass(pt, rects);
          oHtml += `<g class="dv-freeend" data-k="handle" data-id="${dvEsc(e.key)}" data-end="${end}">
            ${near ? `<circle class="dv-warn-ring" cx="${pt.x}" cy="${pt.y}" r="12"/>` : ''}
            <circle class="dv-freedot" cx="${pt.x}" cy="${pt.y}" r="5"/></g>`;
        } else if (selected) {
          oHtml += `<circle class="dv-handle${e.ports && e.ports[end].locked ? ' locked' : ''}" data-k="handle" data-id="${dvEsc(e.key)}" data-end="${end}" cx="${pt.x}" cy="${pt.y}" r="6"/>`;
        }
      }
    }
    layers.edges.innerHTML = eHtml;
    layers.labels.innerHTML = lHtml;

    // selection handles
    if (sel && sel.kind === 'domain') {
      const d = m.domains.find((x) => x.id === sel.id);
      if (d && d.layout) {
        const r = domainRect(d);
        const hs = [['nw', r.x, r.y], ['n', r.x + r.width / 2, r.y], ['ne', r.x + r.width, r.y], ['e', r.x + r.width, r.y + r.height / 2],
          ['se', r.x + r.width, r.y + r.height], ['s', r.x + r.width / 2, r.y + r.height], ['sw', r.x, r.y + r.height], ['w', r.x, r.y + r.height / 2]];
        oHtml += hs.map(([h, x, y]) => `<rect class="dv-hsq ${h}" data-k="dresize" data-h="${h}" x="${x - 5}" y="${y - 5}" width="10" height="10" rx="2"/>`).join('');
      }
    }
    if (sel && (sel.kind === 'class' || sel.kind === 'row')) {
      const iri = sel.kind === 'class' ? sel.id : sel.classIri;
      const r = rects.get(iri);
      if (r) {
        oHtml += `<rect class="dv-hsq se" data-k="cresize" data-id="${dvEsc(iri)}" x="${r.x + r.width - 5}" y="${r.y + r.height - 5}" width="10" height="10" rx="2"/>`;
        oHtml += `<g class="dv-addrow" data-k="addrow" data-id="${dvEsc(iri)}"><circle cx="${r.x + r.width / 2}" cy="${r.y + r.height}" r="11"/><path d="M${r.x + r.width / 2 - 5} ${r.y + r.height}h10M${r.x + r.width / 2} ${r.y + r.height - 5}v10"/><title>Add an attribute</title></g>`;
      }
    }
    layers.overlay.innerHTML = oHtml;

    empty.hidden = m.classes.length > 0 || m.domains.length > 0;
    hint.textContent = DV_HINTS[state.tool];
    undoBtn.disabled = !api.canUndo();
    redoBtn.disabled = !api.canRedo();
    for (const [id, b] of toolButtons) b.classList.toggle('on', id === state.tool);
    svg.classList.toggle('tool-draw', state.tool !== 'select');
    applyView();
  }

  function queueRender() {
    if (state.renderQueued) return;
    state.renderQueued = true;
    requestAnimationFrame(() => { state.renderQueued = false; render(); });
  }

  // ---- selection and tools ----------------------------------------------------------------
  function select(sel) { state.sel = sel; render(); }
  function setTool(t) {
    state.tool = t;
    if (t !== 'select') state.sel = null;
    render();
    host.focus({ preventScroll: true });
  }
  function validSelection() {
    const sel = state.sel;
    if (!sel) return;
    const m = api.model();
    const ok = (sel.kind === 'class' && m.classes.some((c) => c.iri === sel.id))
      || (sel.kind === 'row' && m.datatypeProperties.some((p) => p.iri === sel.id))
      || (sel.kind === 'domain' && m.domains.some((d) => d.id === sel.id))
      || (sel.kind === 'edge' && state.edges.has(sel.id));
    if (!ok) state.sel = null;
  }

  // ---- hit testing ------------------------------------------------------------------------
  function classAt(w, exclude) {
    const m = api.model();
    for (let i = m.classes.length - 1; i >= 0; i -= 1) {
      const c = m.classes[i];
      if (!c.layout || c.iri === exclude) continue;
      const r = classRect(m, c);
      if (w.x >= r.x && w.x <= r.x + r.width && w.y >= r.y && w.y <= r.y + r.height) return c;
    }
    return null;
  }

  // ---- pointer handling -------------------------------------------------------------------
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    closeMenu();
    host.focus({ preventScroll: true });
    const t = e.target.closest('[data-k]');
    const w = clientToWorld(e.clientX, e.clientY);
    const base = { pointerId: e.pointerId, startClient: { x: e.clientX, y: e.clientY }, startWorld: w, started: false, alt: e.altKey };

    if (state.tool !== 'select') {
      state.drag = { ...base, type: `tool-${state.tool}`, from: state.tool === 'class' ? null : classAt(w) };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    if (!t) {
      select(null);
      state.drag = { ...base, type: 'pan', tx: state.tx, ty: state.ty };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    const k = t.dataset.k;
    const m = api.model();
    if (k === 'addrow') {
      const iri = t.dataset.id;
      api.commit('Add attribute', (mm) => addAttribute(mm, iri));
      const added = attributesOf(api.model(), iri).slice(-1)[0];
      if (added) { select({ kind: 'row', id: added.iri, classIri: iri }); renameRow(added.iri, iri); }
      return;
    }
    if (k === 'handle') {
      state.drag = { ...base, type: 'endDrag', key: t.dataset.id, end: t.dataset.end };
    } else if (k === 'dot') {
      state.drag = { ...base, type: 'newline', from: m.classes.find((c) => c.iri === t.dataset.id) };
    } else if (k === 'cresize') {
      const c = m.classes.find((x) => x.iri === t.dataset.id);
      state.drag = { ...base, type: 'classWidth', cls: c, startWidth: c.layout.width || CLASS_W };
    } else if (k === 'dresize') {
      const d = m.domains.find((x) => x.id === state.sel.id);
      state.drag = { ...base, type: 'domainResize', dom: d, h: t.dataset.h, startRect: { ...d.layout }, before: classesTouching(m, d.layout) };
    } else if (k === 'row') {
      const c = m.classes.find((x) => x.iri === t.dataset.class);
      state.sel = { kind: 'row', id: t.dataset.id, classIri: t.dataset.class };
      state.drag = { ...base, type: 'classMove', cls: c, startLayout: { ...c.layout } };
      render();
    } else if (k === 'class') {
      const c = m.classes.find((x) => x.iri === t.dataset.id);
      state.sel = { kind: 'class', id: c.iri };
      state.drag = { ...base, type: 'classMove', cls: c, startLayout: { ...c.layout } };
      render();
    } else if (k === 'domain') {
      const d = m.domains.find((x) => x.id === t.dataset.id);
      state.sel = { kind: 'domain', id: d.id };
      state.drag = { ...base, type: 'domainMove', dom: d, applied: { x: 0, y: 0 }, before: classesTouching(m, d.layout) };
      render();
    } else if (k === 'edge') {
      state.sel = { kind: 'edge', id: t.dataset.id };
      state.drag = { ...base, type: 'edgeClick' };
      render();
    }
    svg.setPointerCapture(e.pointerId);
  });

  function classesTouching(m, rect) {
    // classes whose center is inside the rect now: the ones that may change domain when it moves/resizes
    return m.classes.filter((c) => {
      if (!c.layout) return false;
      const cx = c.layout.x + (c.layout.width || CLASS_W) / 2;
      return cx >= rect.x && cx <= rect.x + rect.width && c.layout.y + 20 >= rect.y && c.layout.y + 20 <= rect.y + rect.height;
    }).map((c) => c.iri);
  }

  svg.addEventListener('pointermove', (e) => {
    const d = state.drag;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startClient.x;
    const dy = e.clientY - d.startClient.y;
    if (!d.started && Math.hypot(dx, dy) < 4) return;
    const w = clientToWorld(e.clientX, e.clientY);
    const m = api.model();
    const off = e.altKey;

    if (!d.started) {
      d.started = true;
      if (['classMove', 'domainMove', 'classWidth', 'domainResize'].includes(d.type)) api.begin();
    }
    switch (d.type) {
      case 'pan':
        state.tx = d.tx + dx; state.ty = d.ty + dy; applyView();
        break;
      case 'classMove': {
        d.cls.layout.x = dvSnap(d.startLayout.x + (w.x - d.startWorld.x), off);
        d.cls.layout.y = dvSnap(d.startLayout.y + (w.y - d.startWorld.y), off);
        const target = domainAt(m, d.cls.layout.x + (d.cls.layout.width || CLASS_W) / 2, d.cls.layout.y + 20);
        state.dropDomain = target ? target.id : null;
        queueRender();
        break;
      }
      case 'domainMove': {
        const tx = dvSnap(w.x - d.startWorld.x, off);
        const ty = dvSnap(w.y - d.startWorld.y, off);
        translateDomain(m, d.dom.id, tx - d.applied.x, ty - d.applied.y);
        d.applied = { x: tx, y: ty };
        queueRender();
        break;
      }
      case 'classWidth':
        d.cls.layout.width = Math.max(MIN_CLASS_W, dvSnap(d.startWidth + (w.x - d.startWorld.x), off));
        queueRender();
        break;
      case 'domainResize': {
        const s = d.startRect;
        const L = d.dom.layout;
        const px = dvSnap(w.x, off);
        const py = dvSnap(w.y, off);
        let x0 = s.x; let y0 = s.y; let x1 = s.x + s.width; let y1 = s.y + s.height;
        if (d.h.includes('w')) x0 = Math.min(px, x1 - MIN_DOMAIN_W);
        if (d.h.includes('e')) x1 = Math.max(px, x0 + MIN_DOMAIN_W);
        if (d.h.includes('n')) y0 = Math.min(py, y1 - MIN_DOMAIN_H);
        if (d.h.includes('s')) y1 = Math.max(py, y0 + MIN_DOMAIN_H);
        L.x = x0; L.y = y0; L.width = x1 - x0; L.height = y1 - y0;
        queueRender();
        break;
      }
      case 'newline':
      case 'tool-line':
      case 'tool-subclass':
        if (d.from || d.type === 'tool-line') drawPreview(d, w);
        break;
      case 'tool-domain':
        drawBoxPreview(d, w, off);
        break;
      case 'endDrag':
        drawEndPreview(d, w);
        break;
      default:
        break;
    }
  });

  function previewPath(pathD, color) {
    layers.overlay.querySelector('.dv-preview')?.remove();
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('class', 'dv-preview');
    p.setAttribute('d', pathD);
    if (color) p.setAttribute('stroke', color);
    layers.overlay.append(p);
  }
  function drawPreview(d, w) {
    const m = api.model();
    const from = d.from ? { rect: classRect(m, d.from) } : { point: d.startWorld };
    const target = classAt(w, null);
    const to = target ? { rect: classRect(m, target) } : { point: w };
    previewPath(routeLine({ from, to, routing: 'straight' }).d, target ? '#7fd1a0' : DV_RED);
  }
  function drawBoxPreview(d, w, off) {
    const x = dvSnap(Math.min(d.startWorld.x, w.x), off);
    const y = dvSnap(Math.min(d.startWorld.y, w.y), off);
    const width = Math.max(MIN_DOMAIN_W, dvSnap(Math.abs(w.x - d.startWorld.x), off));
    const height = Math.max(MIN_DOMAIN_H, dvSnap(Math.abs(w.y - d.startWorld.y), off));
    d.box = { x, y, width, height };
    previewPath(`M${x} ${y}h${width}v${height}h-${width}z`, '#7fb4ff');
  }
  function drawEndPreview(d, w) {
    const e = state.edges.get(d.key);
    if (!e) return;
    const fixed = d.end === 'start' ? { rect: e.rRect, point: e.route.end } : { rect: e.dRect, point: e.route.start };
    const target = classAt(w, null);
    const moving = target ? { rect: classRect(api.model(), target) } : { point: w };
    const fixedEnd = fixed.rect ? { rect: fixed.rect } : { point: fixed.point };
    const route = d.end === 'start' ? routeLine({ from: moving, to: fixedEnd, routing: 'straight' }) : routeLine({ from: fixedEnd, to: moving, routing: 'straight' });
    previewPath(route.d, target ? '#7fd1a0' : DV_RED);
  }

  function finishDrag(e, cancelled) {
    const d = state.drag;
    if (!d || (e && d.pointerId !== e.pointerId)) return;
    state.drag = null;
    state.dropDomain = null;
    try { svg.releasePointerCapture(d.pointerId); } catch (err) { /* already released */ }
    layers.overlay.querySelector('.dv-preview')?.remove();
    const w = e ? clientToWorld(e.clientX, e.clientY) : d.startWorld;
    const m = api.model();
    const off = e ? e.altKey : false;

    if (cancelled) { if (d.started && d.type !== 'pan') api.end(false); render(); return; }

    switch (d.type) {
      case 'classMove':
        if (!d.started) { render(); return; }
        {
          const changes = syncMembership(m, [d.cls.iri]);
          api.end(true);
          if (changes.length) {
            const c = changes[0];
            state.sel = { kind: 'class', id: c.to };
            showToast(c.domain ? `"${dvPlain(c.from)}" moved into ${c.domain}. Its name is now ${c.to}.` : `"${dvPlain(c.from)}" is no longer in a domain. Its name is now ${c.to}.`, { label: 'Undo', run: () => api.undo() });
          }
          render();
        }
        break;
      case 'domainMove':
      case 'domainResize':
        if (!d.started) { render(); return; }
        {
          const touched = new Set(d.before);
          for (const iri of classesTouching(m, d.dom.layout)) touched.add(iri);
          const changes = syncMembership(m, [...touched]);
          api.end(true);
          if (changes.length) {
            showToast(`${changes.length} ${changes.length === 1 ? 'class changed' : 'classes changed'} domain, so ${changes.length === 1 ? 'its name' : 'their names'} changed too.`, { label: 'Undo', run: () => api.undo() });
          }
          validSelection();
          render();
        }
        break;
      case 'classWidth':
        api.end(d.started);
        render();
        break;
      case 'tool-class': {
        let created;
        api.commit('Add class', (mm) => { created = createClass(mm, { x: dvSnap(w.x, off), y: dvSnap(w.y, off) }); });
        state.tool = 'select';
        select({ kind: 'class', id: created.iri });
        renameClass(created.iri);
        break;
      }
      case 'tool-domain': {
        const box = d.started && d.box ? d.box : { x: dvSnap(d.startWorld.x, off), y: dvSnap(d.startWorld.y, off), width: 360, height: 260 };
        let created;
        let changes = [];
        api.commit('Add domain', (mm) => {
          created = createDomain(mm, { x: box.x, y: box.y });
          created.layout = { ...box };
          changes = syncMembership(mm, classesTouching(mm, created.layout));
        });
        state.tool = 'select';
        select({ kind: 'domain', id: created.id });
        if (changes.length) showToast(`${changes.length} ${changes.length === 1 ? 'class is' : 'classes are'} now inside "${created.label}" and renamed to match.`, { label: 'Undo', run: () => api.undo() });
        renameDomain(created.id);
        break;
      }
      case 'tool-line':
      case 'newline':
      case 'tool-subclass': {
        const sub = d.type === 'tool-subclass';
        const from = d.from;
        if (d.type !== 'newline' && !d.started) { state.tool = 'select'; render(); return; }
        if (!d.started) { render(); return; }
        const target = classAt(w, null);
        if (sub) {
          if (!from || !target) { showToast('A subclass line has to join two classes.'); state.tool = 'select'; render(); return; }
          let problem = null;
          api.commit('Add subclass line', (mm) => { problem = addSubclass(mm, from.iri, target.iri); });
          if (problem) showToast(problem);
          state.tool = 'select';
          select({ kind: 'edge', id: `s|${from.iri}|${target.iri}` });
          return;
        }
        let created;
        api.commit('Add relationship', (mm) => {
          created = createRelationship(mm, {
            from: from ? from.iri : null, to: target ? target.iri : null,
            looseStart: from ? undefined : d.startWorld, looseEnd: target ? undefined : { x: dvSnap(w.x, off), y: dvSnap(w.y, off) },
          });
        });
        state.tool = 'select';
        select({ kind: 'edge', id: `r|${created.iri}|0` });
        renameEdge(`r|${created.iri}|0`);
        if (!from || !target) showToast('One end isn’t attached to a class yet — it is drawn in red. Drag the end onto a class to fix it.');
        break;
      }
      case 'endDrag': {
        if (!d.started) { render(); return; }
        const e2 = state.edges.get(d.key);
        if (!e2) { render(); return; }
        const target = classAt(w, null);
        let problem = null;
        if (e2.kind === 'sub') {
          if (!target) { showToast('A subclass line has to stay joined to two classes.'); render(); return; }
          api.commit('Reconnect subclass line', (mm) => {
            const child = d.end === 'start' ? target.iri : e2.d;
            const parent = d.end === 'start' ? e2.r : target.iri;
            removeSubclass(mm, e2.d, e2.r);
            problem = addSubclass(mm, child, parent);
            if (problem) addSubclass(mm, e2.d, e2.r);
          });
          if (problem) showToast(problem);
        } else {
          api.commit('Reconnect line', (mm) => {
            if (target) attachLineEnd(mm, e2.p.iri, e2.idx, d.end, target.iri);
            else if (d.end === 'start' ? !e2.dRect : !e2.rRect) moveLooseEnd(mm, e2.p.iri, d.end, { x: dvSnap(w.x, off), y: dvSnap(w.y, off) });
            else detachLineEnd(mm, e2.p.iri, e2.idx, d.end, { x: dvSnap(w.x, off), y: dvSnap(w.y, off) });
          });
          if (!target) showToast('That end isn’t attached to a class now — the line is drawn in red.');
        }
        state.sel = null;
        render();
        break;
      }
      default:
        render();
        break;
    }
  }
  svg.addEventListener('pointerup', (e) => finishDrag(e, false));
  svg.addEventListener('pointercancel', (e) => finishDrag(e, true));

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    else { state.tx -= e.shiftKey ? e.deltaY : e.deltaX; state.ty -= e.shiftKey ? 0 : e.deltaY; applyView(); }
  }, { passive: false });

  // ---- renaming ---------------------------------------------------------------------------
  function renameClass(iri) {
    const m = api.model();
    const c = m.classes.find((x) => x.iri === iri);
    if (!c) return;
    const r = classRect(m, c);
    editInPlace(clientBox(r.x + 6, r.y + 4, r.width - 12, HEADER_H - 8), c.label, (text) => {
      const bad = renameProblem(api.model(), iri, text);
      if (bad) return bad;
      let nextIri = iri;
      api.commit('Rename class', (mm) => { nextIri = renameLabel(mm, iri, text); });
      state.sel = { kind: 'class', id: nextIri };
      render();
      return null;
    }, { bold: true, align: 'center', fontSize: 13 * state.scale });
  }
  function renameRow(propIri, classIri) {
    const m = api.model();
    const c = m.classes.find((x) => x.iri === classIri);
    const p = m.datatypeProperties.find((x) => x.iri === propIri);
    if (!c || !p) return;
    const r = classRect(m, c);
    const i = attributesOf(m, classIri).findIndex((x) => x.iri === propIri);
    editInPlace(clientBox(r.x + 4, r.y + HEADER_H + i * ROW_H + 2, r.width - 8, ROW_H - 4), p.label, (text) => {
      const bad = renameProblem(api.model(), propIri, text);
      if (bad) return bad;
      let nextIri = propIri;
      api.commit('Rename attribute', (mm) => { nextIri = renameLabel(mm, propIri, text); });
      state.sel = { kind: 'row', id: nextIri, classIri };
      render();
      return null;
    }, { fontSize: 12.5 * state.scale });
  }
  function renameDomain(id) {
    const m = api.model();
    const d = m.domains.find((x) => x.id === id);
    if (!d) return;
    const r = domainRect(d);
    editInPlace(clientBox(r.x + 8, r.y + 3, Math.min(r.width - 16, 300), 22), d.label, (text) => {
      let problem = null;
      api.commit('Rename domain', (mm) => { problem = setDomainInfo(mm, id, { label: text }); });
      if (problem) return problem;
      render();
      return null;
    }, { bold: true, fontSize: 13 * state.scale });
  }
  function renameEdge(key) {
    const e = state.edges.get(key);
    if (!e || e.kind !== 'rel') return;
    const w = Math.max(120, e.p.label.length * 8 + 30);
    editInPlace(clientBox(e.route.mid.x - w / 2, e.route.mid.y - 12, w, 24), e.p.label, (text) => {
      const bad = renameProblem(api.model(), e.p.iri, text);
      if (bad) return bad;
      let nextIri = e.p.iri;
      api.commit('Rename relationship', (mm) => { nextIri = renameLabel(mm, e.p.iri, text); });
      state.sel = { kind: 'edge', id: `r|${nextIri}|${e.idx}` };
      render();
      return null;
    }, { fontSize: 12.5 * state.scale, align: 'center' });
  }

  svg.addEventListener('dblclick', (e) => {
    const t = e.target.closest('[data-k]');
    const w = clientToWorld(e.clientX, e.clientY);
    if (!t) {
      if (state.tool !== 'select') return;
      let created;
      api.commit('Add class', (mm) => { created = createClass(mm, { x: dvSnap(w.x - CLASS_W / 2, e.altKey), y: dvSnap(w.y - 16, e.altKey) }); });
      select({ kind: 'class', id: created.iri });
      renameClass(created.iri);
      return;
    }
    if (t.dataset.k === 'class') renameClass(t.dataset.id);
    else if (t.dataset.k === 'row') renameRow(t.dataset.id, t.dataset.class);
    else if (t.dataset.k === 'domain') renameDomain(t.dataset.id);
    else if (t.dataset.k === 'edge') renameEdge(t.dataset.id);
  });

  // ---- deleting ---------------------------------------------------------------------------
  function deleteSelection() {
    const sel = state.sel;
    if (!sel) return;
    const m = api.model();
    const undo = { label: 'Undo', run: () => api.undo() };
    if (sel.kind === 'class') {
      const c = m.classes.find((x) => x.iri === sel.id);
      api.commit('Delete class', (mm) => deleteClass(mm, sel.id));
      state.sel = null; render();
      showToast(`Deleted class "${c ? c.label : sel.id}".`, undo);
    } else if (sel.kind === 'row') {
      api.commit('Delete attribute', (mm) => removeAttribute(mm, sel.classIri, sel.id));
      state.sel = null; render();
      showToast('Deleted the attribute.', undo);
    } else if (sel.kind === 'edge') {
      const e = state.edges.get(sel.id);
      if (!e) return;
      api.commit('Delete line', (mm) => (e.kind === 'rel' ? deleteLine(mm, e.p.iri, e.idx) : removeSubclass(mm, e.d, e.r)));
      state.sel = null; render();
      showToast(e.kind === 'rel' ? `Deleted relationship "${e.p.label}".` : 'Deleted the subclass line.', undo);
    } else if (sel.kind === 'domain') {
      const d = m.domains.find((x) => x.id === sel.id);
      const inside = m.classes.filter((c) => c.domainId === sel.id).length;
      const doIt = () => {
        api.commit('Delete domain', (mm) => deleteDomain(mm, sel.id));
        state.sel = null; render();
        showToast(`Deleted domain "${d ? d.label : ''}".`, undo);
      };
      if (!inside) { doIt(); return; }
      openDialog({
        title: 'Delete this domain?', intro: `"${d.label}" holds ${inside} ${inside === 1 ? 'class' : 'classes'}. They are deleted with it. You can undo this.`,
        submitLabel: 'Delete domain', danger: true, onSubmit: doIt,
      });
    }
  }

  // ---- context menu -----------------------------------------------------------------------
  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const t = e.target.closest('[data-k]');
    const w = clientToWorld(e.clientX, e.clientY);
    const m = api.model();
    const k = t ? t.dataset.k : null;
    const go = (label, fn) => api.commit(label, fn);
    const colorItems = (current, apply) => [{ heading: 'Color' }, { swatches: { current, onPick: apply } }];

    if (k === 'class' || k === 'dot' || k === 'cresize' || k === 'addrow') {
      const iri = t.dataset.id;
      const c = m.classes.find((x) => x.iri === iri);
      select({ kind: 'class', id: iri });
      const dep = countDependents(m, iri);
      openMenu(e.clientX, e.clientY, [
        { label: 'Rename', onClick: () => renameClass(iri) },
        { label: 'Add attribute', onClick: () => { go('Add attribute', (mm) => addAttribute(mm, iri)); const a = attributesOf(api.model(), iri).slice(-1)[0]; if (a) { select({ kind: 'row', id: a.iri, classIri: iri }); renameRow(a.iri, iri); } } },
        { divider: true },
        ...colorItems(c.color, (col) => go('Change color', (mm) => { mm.classes.find((x) => x.iri === iri).color = col; })),
        { label: 'Dashed outline (tentative)', checked: !!c.dashed, onClick: () => go('Toggle dashed', (mm) => { const x = mm.classes.find((y) => y.iri === iri); x.dashed = x.dashed ? undefined : true; }) },
        { divider: true },
        { label: `Delete class${dep.lines + dep.attributes ? ` (and ${dep.attributes} attribute${dep.attributes === 1 ? '' : 's'})` : ''}`, danger: true, onClick: deleteSelection },
      ]);
    } else if (k === 'row') {
      const iri = t.dataset.id;
      const classIri = t.dataset.class;
      const p = m.datatypeProperties.find((x) => x.iri === iri);
      select({ kind: 'row', id: iri, classIri });
      const setField = (label, patch) => go(label, (mm) => Object.assign(mm.datatypeProperties.find((x) => x.iri === iri), patch));
      openMenu(e.clientX, e.clientY, [
        { label: 'Rename', onClick: () => renameRow(iri, classIri) },
        { heading: 'Data type' },
        { chips: true, choices: DV_DATATYPES.map((n) => ({ label: n, value: `xsd:${n}` })), current: p.rangeIncludes, onPick: (v) => setField('Change data type', { rangeIncludes: v }) },
        { divider: true },
        { label: 'Required', checked: !!p.required, onClick: () => setField('Toggle required', { required: !p.required }) },
        { label: 'Move up', onClick: () => go('Move attribute', (mm) => moveAttribute(mm, classIri, iri, -1)) },
        { label: 'Move down', onClick: () => go('Move attribute', (mm) => moveAttribute(mm, classIri, iri, 1)) },
        { divider: true },
        { label: 'Delete attribute', danger: true, onClick: deleteSelection },
      ]);
    } else if (k === 'edge' || k === 'handle') {
      const key = t.dataset.id;
      const edge = state.edges.get(key);
      if (!edge) return;
      select({ kind: 'edge', id: key });
      const setStyle = (label, patch) => go(label, (mm) => {
        if (edge.kind === 'rel') { const p = mm.objectProperties.find((x) => x.iri === edge.p.iri); p.style = { ...(p.style || {}), ...patch }; }
        else { const c = mm.classes.find((x) => x.iri === edge.d); c.subStyle = { ...(c.subStyle || {}), ...patch }; }
      });
      const items = [];
      if (edge.kind === 'rel') items.push({ label: 'Rename', onClick: () => renameEdge(key) });
      items.push({
        label: 'Reverse direction',
        onClick: () => {
          let problem = null;
          go('Reverse direction', (mm) => {
            const owner = edge.kind === 'rel' ? mm.objectProperties.find((x) => x.iri === edge.p.iri) : mm.classes.find((x) => x.iri === edge.d);
            const st = owner && (edge.kind === 'rel' ? owner.style : owner.subStyle);
            if (st && st.locks) delete st.locks[edge.kind === 'rel' ? `${edge.d}>${edge.r}` : edge.r];
            problem = edge.kind === 'rel' ? (reverseLine(mm, edge.p.iri, edge.idx), null) : reverseSubclass(mm, edge.d, edge.r);
          });
          if (problem) showToast(problem);
          state.sel = null; render();
        },
      });
      if (edge.ports) {
        const lockWhere = (end) => (edge.kind === 'rel' ? { holder: 'objectProperties', id: edge.p.iri, style: 'style', at: `${edge.d}>${edge.r}` } : { holder: 'classes', id: edge.d, style: 'subStyle', at: edge.r });
        const setLock = (end, value) => go(value ? 'Lock connection point' : 'Unlock connection point', (mm) => {
          const w = lockWhere(end);
          const owner = mm[w.holder].find((x) => x.iri === w.id);
          const style = { ...(owner[w.style] || {}) };
          const locks = { ...(style.locks || {}) };
          const cur = { ...(locks[w.at] || {}) };
          if (value) cur[end] = value; else delete cur[end];
          if (Object.keys(cur).length) locks[w.at] = cur; else delete locks[w.at];
          if (Object.keys(locks).length) style.locks = locks; else delete style.locks;
          owner[w.style] = style;
        });
        const lockItem = (end, noun) => {
          const port = edge.ports[end];
          return port.locked
            ? { label: `Unlock the ${noun} point`, onClick: () => setLock(end, null) }
            : { label: `Lock the ${noun} point where it is`, onClick: () => setLock(end, { side: port.side, t: Math.round(port.t * 1000) / 1000 }) };
        };
        items.push({ heading: 'Connection points' }, lockItem('start', 'source'), lockItem('end', 'target'));
      }
      items.push(
        { heading: 'Line shape' },
        { chips: true, choices: [{ label: 'Rectangular', value: 'orthogonal' }, { label: 'Curved', value: 'curved' }, { label: 'Straight', value: 'straight' }], current: edge.routing, onPick: (v) => setStyle('Change line shape', { routing: v }) },
        ...colorItems(edge.kind === 'rel' ? (edge.p.style || {}).color : (edge.cls.subStyle || {}).color, (col) => setStyle('Change color', { color: col })),
      );
      if (edge.kind === 'rel') {
        items.push({ label: 'Dashed (tentative)', checked: !!edge.p.dashed, onClick: () => go('Toggle dashed', (mm) => { const p = mm.objectProperties.find((x) => x.iri === edge.p.iri); p.dashed = p.dashed ? undefined : true; }) });
        items.push({ label: edge.p.subPropertyOf ? `Sub-property of ${edge.p.subPropertyOf}…` : 'Make a sub-property…', onClick: () => editSubProperty(edge.p.iri) });
      }
      items.push({ divider: true }, { label: edge.kind === 'rel' ? 'Delete relationship' : 'Delete subclass line', danger: true, onClick: deleteSelection });
      openMenu(e.clientX, e.clientY, items);
    } else if (k === 'domain') {
      const id = t.dataset.id;
      const d = m.domains.find((x) => x.id === id);
      select({ kind: 'domain', id });
      openMenu(e.clientX, e.clientY, [
        { label: 'Rename', onClick: () => renameDomain(id) },
        { label: 'Prefix and namespace…', onClick: () => editDomainInfo(id) },
        { label: 'Add a class here', onClick: () => addClassAt(w.x, w.y) },
        { divider: true },
        ...colorItems(d.color, (col) => go('Change color', (mm) => { mm.domains.find((x) => x.id === id).color = col; })),
        { divider: true },
        { label: 'Delete domain', danger: true, onClick: deleteSelection },
      ]);
    } else {
      select(null);
      const inside = domainAt(m, w.x, w.y);
      const items = [
        { label: inside ? `Add a class in ${inside.label}` : 'Add a class here', onClick: () => addClassAt(w.x, w.y) },
        { label: 'Add a domain here', onClick: () => addDomainAt(w.x, w.y) },
      ];
      items.push({ divider: true }, { label: 'Fit everything in view', onClick: () => fit() });
      openMenu(e.clientX, e.clientY, items);
    }
  });

  function addClassAt(x, y) {
    let created;
    api.commit('Add class', (mm) => { created = createClass(mm, { x: dvSnap(x - CLASS_W / 2), y: dvSnap(y - 16) }); });
    select({ kind: 'class', id: created.iri });
    renameClass(created.iri);
  }
  function addDomainAt(x, y) {
    let created;
    let changes = [];
    api.commit('Add domain', (mm) => {
      created = createDomain(mm, { x: dvSnap(x), y: dvSnap(y) });
      changes = syncMembership(mm, classesTouching(mm, created.layout));
    });
    select({ kind: 'domain', id: created.id });
    if (changes.length) showToast(`${changes.length} ${changes.length === 1 ? 'class is' : 'classes are'} now inside "${created.label}" and renamed to match.`, { label: 'Undo', run: () => api.undo() });
    renameDomain(created.id);
  }
  function editDomainInfo(id) {
    const d = api.model().domains.find((x) => x.id === id);
    openDialog({
      title: 'Prefix and namespace',
      intro: 'The prefix starts every name in this domain (for example fac:Workplace). Changing it renames everything in the domain.',
      fields: [
        { name: 'prefix', label: 'Prefix', value: d.prefix.replace(/:$/, '') },
        { name: 'namespace', label: 'Namespace', value: d.namespace || '', hint: 'A full address, for example urn:facility:' },
      ],
      submitLabel: 'Apply',
      validate: (v) => {
        const probe = JSON.parse(JSON.stringify(api.model()));
        return setDomainInfo(probe, id, { prefix: v.prefix, namespace: v.namespace });
      },
      onSubmit: (v) => api.commit('Change prefix', (mm) => setDomainInfo(mm, id, { prefix: v.prefix, namespace: v.namespace })),
    });
  }
  function editSubProperty(iri) {
    const m = api.model();
    const p = m.objectProperties.find((x) => x.iri === iri);
    openDialog({
      title: 'Sub-property of',
      intro: 'Pick the broader relationship this one specializes, or none.',
      fields: [{
        name: 'parent', label: 'Broader relationship', value: p.subPropertyOf || '',
        options: [{ label: '(none)', value: '' }, ...m.objectProperties.filter((x) => x.iri !== iri).map((x) => ({ label: x.iri, value: x.iri }))],
      }],
      submitLabel: 'Apply',
      onSubmit: (v) => api.commit('Set sub-property', (mm) => { mm.objectProperties.find((x) => x.iri === iri).subPropertyOf = v.parent || null; }),
    });
  }

  // ---- keyboard ---------------------------------------------------------------------------
  host.addEventListener('keydown', (e) => {
    if (e.target !== host && e.target.closest && e.target.closest('input, textarea, select')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
    if (e.key === 'Escape') { if (state.drag) finishDrag(null, true); setTool('select'); select(null); return; }
    if (e.key === 'F2' && state.sel) {
      const sel = state.sel;
      if (sel.kind === 'class') renameClass(sel.id);
      else if (sel.kind === 'row') renameRow(sel.id, sel.classIri);
      else if (sel.kind === 'domain') renameDomain(sel.id);
      else if (sel.kind === 'edge') renameEdge(sel.id);
      return;
    }
    if (!mod && !e.altKey) {
      const tool = DV_TOOLS.find((t) => t.key.toLowerCase() === e.key.toLowerCase());
      if (tool) { setTool(tool.id); return; }
    }
    const step = e.shiftKey ? 1 : 10;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (arrows[e.key] && state.sel && (state.sel.kind === 'class' || state.sel.kind === 'row' || state.sel.kind === 'domain')) {
      e.preventDefault();
      const [ax, ay] = arrows[e.key];
      const sel = state.sel;
      api.commit('Nudge', (mm) => {
        if (sel.kind === 'domain') translateDomain(mm, sel.id, ax, ay);
        else { const c = mm.classes.find((x) => x.iri === (sel.kind === 'class' ? sel.id : sel.classIri)); c.layout.x += ax; c.layout.y += ay; }
      });
      render();
    }
  });

  return {
    render() { validSelection(); render(); },
    // Show this page's saved view, or fit it the first time.
    show() {
      const saved = views.get(api.pageId());
      render();
      if (saved) { state.scale = saved.scale; state.tx = saved.tx; state.ty = saved.ty; applyView(); } else fit();
    },
    fit,
    // The Find box: emphasize everything drawn that contains the text: domain names, prefixes and
    // namespaces, class names, attribute names and types, relationship names and subclass labels.
    setFind(q, rerender = true) {
      state.find = normalizeFind(q);
      state.findAt = -1;
      if (rerender) render();
    },
    findCount() { return state.findList.length; },
    findIndex() { return state.findAt; },
    findNext(dir = 1) {
      const list = state.findList;
      if (!list.length) return;
      state.findAt = stepMatch(state.findAt, dir, list.length);
      this.focus(list[state.findAt]);
    },
    // Select and bring into view whatever a problem report points at.
    focus(target) {
      const m = api.model();
      let sel = null;
      let rect = null;
      if (target.kind === 'class') { sel = { kind: 'class', id: target.iri }; const c = m.classes.find((x) => x.iri === target.iri); if (c && c.layout) rect = classRect(m, c); }
      else if (target.kind === 'domain') { sel = { kind: 'domain', id: target.id }; const d = m.domains.find((x) => x.id === target.id); if (d && d.layout) rect = domainRect(d); }
      else if (target.kind === 'relationship' || target.kind === 'edge') { sel = { kind: 'edge', id: target.key || `r|${target.iri}|0` }; const e = state.edges.get(sel.id); if (e) rect = { x: e.route.mid.x - 60, y: e.route.mid.y - 40, width: 120, height: 80 }; }
      else if (target.kind === 'attribute' || target.kind === 'item') {
        const p = findItem(m, target.iri);
        const clsIri = target.classIri || (p && iriList(p.domainIncludes)[0]);
        const cls = clsIri && m.classes.find((x) => x.iri === clsIri);
        if (cls && cls.layout) { sel = { kind: 'row', id: target.iri, classIri: cls.iri }; rect = classRect(m, cls); }
      }
      state.sel = sel;
      render();
      if (rect) {
        const r = svg.getBoundingClientRect();
        state.tx = r.width / 2 - (rect.x + rect.width / 2) * state.scale;
        state.ty = r.height / 2 - (rect.y + rect.height / 2) * state.scale;
        applyView();
      }
    },
  };
}
