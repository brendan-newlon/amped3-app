// The ontology text box, with colour and type-ahead. The real <textarea> stays on top (so
// editing, selection, undo and the clipboard are all the browser's own) with its text made
// invisible; a coloured copy of the same text is drawn underneath, line for line, and scrolled in
// step. Type-ahead is shown beside the caret. Browser-only; the colours come from
// core/turtle-highlight.mjs and the suggestions from core/ontology-complete.mjs.

import { highlightTurtleLine } from '../core/turtle-highlight.mjs';
import { completionsAt, applyCompletion, declaredPrefixes } from '../core/ontology-complete.mjs';
import { findRanges, stepMatch } from '../core/find-text.mjs';
import { el } from './menu.mjs';
import { createSuggest } from './suggest.mjs';

export function createCodeEditor({ textarea, getModel }) {
  const shell = el('div', { class: 'code-shell' });
  const overlay = el('div', { class: 'code-overlay', 'aria-hidden': 'true' });
  const inner = el('div', { class: 'code-inner' });
  overlay.append(inner);
  textarea.replaceWith(shell);
  textarea.classList.add('code-ta');
  shell.append(overlay, textarea);

  let errorLine = null;
  let signature = '';
  let cache = new Map();
  let queued = false;
  let metrics = null;
  let findQuery = '';
  let findHits = []; // [{ line, start, end }] over the whole text
  let findAt = -1;

  function measure() {
    const cs = getComputedStyle(textarea);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${cs.fontSize} ${cs.fontFamily}`;
    metrics = {
      charW: ctx.measureText('M').width,
      lineH: parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.55,
      padL: parseFloat(cs.paddingLeft),
      padT: parseFloat(cs.paddingTop),
      tab: parseInt(cs.tabSize, 10) || 4,
    };
  }

  // Only the rows on screen (plus a margin) are drawn; every row has the same height, so the
  // rest is a blank spacer. This keeps a model of many thousands of lines as fast as a small one.
  const MARGIN = 25;
  let drawnFrom = 0;
  let drawnTo = 0;
  let total = 0;
  function visibleRange() {
    if (!metrics) measure();
    const first = Math.max(0, Math.floor(textarea.scrollTop / metrics.lineH) - MARGIN);
    const rows = Math.ceil(textarea.clientHeight / metrics.lineH);
    return [first, Math.min(total, first + rows + 2 * MARGIN)];
  }

  function paint() {
    queued = false;
    if (!metrics) measure();
    const text = textarea.value;
    const declared = declaredPrefixes(text);
    const sig = [...declared.keys()].join(' ');
    if (sig !== signature || cache.size > 6000) { cache = new Map(); signature = sig; }
    const lines = text.split('\n');
    total = lines.length;
    const lineHits = new Map();
    if (findQuery) {
      findHits = [];
      lines.forEach((l, li) => { for (const r of findRanges(l, findQuery)) { const hit = { line: li, start: r.start, end: r.end, n: findHits.length }; findHits.push(hit); if (!lineHits.has(li)) lineHits.set(li, []); lineHits.get(li).push(hit); } });
    } else findHits = [];
    let widest = 0;
    for (const l of lines) if (l.length > widest) widest = l.length;
    const [from, to] = visibleRange();
    drawnFrom = from; drawnTo = to;
    const html = [];
    for (let i = from; i < to; i += 1) {
      let h = cache.get(lines[i]);
      if (h === undefined) { h = highlightTurtleLine(lines[i], declared); cache.set(lines[i], h); }
      let marks = '';
      if (findHits.length) {
        for (const hit of lineHits.get(i) || []) marks += `<i class="tk-hit${hit.n === findAt ? ' now' : ''}" style="left:${hit.start * metrics.charW}px;width:${(hit.end - hit.start) * metrics.charW}px"></i>`;
      }
      html.push(`<div class="tk-row${i + 1 === errorLine ? ' tk-err' : ''}">${marks}${h || '&#8203;'}</div>`);
    }
    inner.style.height = `${total * metrics.lineH}px`;
    inner.style.width = `${Math.ceil(widest * metrics.charW) + 60}px`;
    inner.innerHTML = `<div class="code-rows" style="top:${from * metrics.lineH}px">${html.join('')}</div>`;
    overlay.scrollTop = textarea.scrollTop;
    overlay.scrollLeft = textarea.scrollLeft;
  }
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };

  textarea.addEventListener('scroll', () => {
    overlay.scrollTop = textarea.scrollTop;
    overlay.scrollLeft = textarea.scrollLeft;
    if (!metrics) return;
    const top = Math.floor(textarea.scrollTop / metrics.lineH);
    const rows = Math.ceil(textarea.clientHeight / metrics.lineH);
    if ((top < drawnFrom + 5 && drawnFrom > 0) || (top + rows > drawnTo - 5 && drawnTo < total)) schedule();
  }, { passive: true });
  new ResizeObserver(() => { metrics = null; schedule(); }).observe(textarea);

  // ---- type-ahead --------------------------------------------------------------------------
  let pending = null; // { from, to } of the word being completed
  const popup = createSuggest({
    onPick(item) {
      if (!pending) return;
      const caret = textarea.selectionStart;
      const to = Math.max(pending.to, caret);
      const out = applyCompletion(textarea.value, pending.from, to, item);
      textarea.value = out.text;
      textarea.setSelectionRange(out.caret, out.caret);
      popup.close();
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.focus();
    },
  });

  function caretRect() {
    if (!metrics) measure();
    const pos = textarea.selectionStart;
    const before = textarea.value.slice(0, pos);
    const row = before.split('\n').length - 1;
    // Keep the caret's line in view (typing normally does this; programmatic edits may not).
    const y = row * metrics.lineH;
    if (y + metrics.lineH * 2 > textarea.scrollTop + textarea.clientHeight) textarea.scrollTop = y + metrics.lineH * 2 - textarea.clientHeight;
    else if (y < textarea.scrollTop) textarea.scrollTop = y;
    const lineText = before.slice(before.lastIndexOf('\n') + 1);
    let col = 0;
    for (const ch of lineText) col = ch === '\t' ? col + metrics.tab - (col % metrics.tab) : col + 1;
    const r = textarea.getBoundingClientRect();
    const left = r.left + metrics.padL + col * metrics.charW - textarea.scrollLeft;
    const top = r.top + metrics.padT + row * metrics.lineH - textarea.scrollTop;
    return { left, top, bottom: top + metrics.lineH };
  }

  function offer(force) {
    if (textarea.selectionStart !== textarea.selectionEnd) { popup.close(); return; }
    const res = completionsAt(textarea.value, textarea.selectionStart, getModel(), { force });
    if (!res) { popup.close(); pending = null; return; }
    pending = { from: res.from, to: res.to };
    popup.open(res.items, caretRect());
  }

  textarea.addEventListener('input', (e) => {
    schedule();
    const t = e.inputType || '';
    if (t === 'insertText' || t === 'insertCompositionText') offer(false);
    else popup.close();
  });
  textarea.addEventListener('keydown', (e) => {
    if (popup.key(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key === ' ') { e.preventDefault(); offer(true); return; }
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) popup.close();
    // A new line keeps the indentation of the line above.
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey && textarea.selectionStart === textarea.selectionEnd) {
      const v = textarea.value;
      const at = textarea.selectionStart;
      const indent = (v.slice(v.lastIndexOf('\n', at - 1) + 1, at).match(/^[ \t]*/) || [''])[0];
      e.preventDefault();
      if (!document.execCommand('insertText', false, `\n${indent}`)) {
        textarea.setRangeText(`\n${indent}`, at, at, 'end');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }, true);
  textarea.addEventListener('mousedown', () => popup.close());
  textarea.addEventListener('blur', () => setTimeout(() => popup.close(), 120));

  measure();
  paint();

  return {
    // Call after the text was replaced from outside.
    refresh() { metrics = null; paint(); },
    // Mark a line as the one with a problem (or clear it with null) and bring it into view.
    setErrorLine(n) {
      errorLine = n || null;
      paint();
      if (errorLine) {
        if (!metrics) measure();
        const y = (errorLine - 1) * metrics.lineH;
        if (y < textarea.scrollTop || y > textarea.scrollTop + textarea.clientHeight - 2 * metrics.lineH) textarea.scrollTop = Math.max(0, y - 3 * metrics.lineH);
      }
    },
    focus() { textarea.focus(); },
    // Highlight every place the text appears; Enter in the Find box steps through them.
    setFind(q, rerender = true) {
      findQuery = String(q || '').trim();
      findAt = -1;
      if (rerender) paint(); else findHits = [];
    },
    findCount() { return findHits.length; },
    findIndex() { return findAt; },
    findNext(dir = 1) {
      if (!findHits.length) return;
      findAt = stepMatch(findAt, dir, findHits.length);
      if (!metrics) measure();
      const hit = findHits[findAt];
      const y = hit.line * metrics.lineH;
      textarea.scrollTop = Math.max(0, y - textarea.clientHeight / 3);
      paint();
    },
  };
}
