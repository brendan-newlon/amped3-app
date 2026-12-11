// A small suggestion popup, shared by the dictionary's cell editors and the ontology editor.
// Behavior kept the same in both places:
//   ↑ ↓      move through the list
//   Tab      take the highlighted entry (or the first one)
//   Enter    takes the entry only after you moved with the arrow keys, so a plain Enter is never
//            swallowed (a new line in the editor, "done" in a cell)
//   Esc      closes the list
// Browser-only.

import { el } from './menu.mjs';
import { rankMatches } from '../core/vocab.mjs';

export function createSuggest({ onPick }) {
  let box = null;
  let items = [];
  let index = 0;
  let moved = false;

  function paint() {
    if (!box) return;
    box.textContent = '';
    items.forEach((it, i) => {
      const row = el('div', { class: `sg-row${i === index ? ' on' : ''}`, role: 'option' }, [
        el('span', { class: 'sg-val', text: it.label || it.value }),
        it.kind ? el('span', { class: 'sg-kind', text: it.kind }) : null,
        it.hint ? el('span', { class: 'sg-hint', text: it.hint }) : null,
      ]);
      row.addEventListener('mousedown', (e) => { e.preventDefault(); onPick(it); });
      box.append(row);
    });
    box.append(el('div', { class: 'sg-foot', text: 'Tab to insert · ↑↓ to choose · Esc to close' }));
    const on = box.querySelector('.sg-row.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }

  function place(rect) {
    const h = Math.min(280, items.length * 24 + 30);
    const below = window.innerHeight - rect.bottom;
    const top = below < h + 8 && rect.top > h + 8 ? rect.top - h - 2 : rect.bottom + 2;
    box.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - 470))}px`;
    box.style.top = `${top}px`;
  }

  return {
    isOpen: () => !!box,
    open(list, rect) {
      if (!list.length) { this.close(); return; }
      items = list;
      index = 0;
      moved = false;
      if (!box) { box = el('div', { class: 'sg-box', role: 'listbox' }); document.body.append(box); }
      paint();
      place(rect);
    },
    close() { if (box) box.remove(); box = null; items = []; },
    // Returns true when the key was used by the popup.
    key(e) {
      if (!box) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        index = (index + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
        moved = true;
        paint();
        return true;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && moved)) { onPick(items[index]); return true; }
      if (e.key === 'Escape') { this.close(); return true; }
      return false;
    },
  };
}

// Type-ahead for a single-line <input>. `getOptions()` returns strings or {value, hint}.
// With `multi`, the list is comma-separated and the entry being typed is the part after the
// last comma.
export function attachInputSuggest(input, getOptions, { multi = false } = {}) {
  const popup = createSuggest({
    onPick(it) {
      const full = input.value;
      const cut = multi ? full.lastIndexOf(',') + 1 : 0;
      const head = full.slice(0, cut) + (cut ? ' ' : '');
      input.value = head + it.value;
      popup.close();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    },
  });
  const refresh = () => {
    const full = input.value;
    const token = (multi ? full.slice(full.lastIndexOf(',') + 1) : full).trim();
    const options = getOptions().map((o) => (typeof o === 'string' ? { value: o } : o));
    const already = multi ? new Set(full.split(',').slice(0, -1).map((s) => s.trim())) : new Set();
    const ranked = rankMatches(options, token, 10).filter((o) => !already.has(o.value) && !(token && o.value === token));
    popup.open(ranked, input.getBoundingClientRect());
  };
  input.addEventListener('input', refresh);
  input.addEventListener('focus', refresh);
  input.addEventListener('blur', () => setTimeout(() => popup.close(), 120));
  // Capture phase: the popup's Tab/Enter/Esc must run before the cell's own handlers.
  input.addEventListener('keydown', (e) => { if (popup.key(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  return popup;
}
