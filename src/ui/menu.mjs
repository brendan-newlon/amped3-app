// Small DOM building blocks shared by the views: context menus, dialogs, toasts, and an
// in-place text editor. Browser-only.

export const COLOR_CHOICES = [
  '#4a78b5', '#3f9aa8', '#4f9a6a', '#8a9a3d', '#c9a227', '#c8742e', '#c4524f', '#a35f9e', '#6f6fb5', '#7a8699',
];

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) if (c != null) node.append(c);
  return node;
}

// ---- context menu -----------------------------------------------------------------------

let openMenuNode = null;

// Hand a file to the browser's download.
export function saveBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function closeMenu() {
  if (openMenuNode) openMenuNode.remove();
  openMenuNode = null;
}

// items: { label, onClick, checked, disabled, danger } | { divider: true } | { heading }
//      | { swatches: { current, onPick } } | { choices: [{label, value}], current, onPick }
export function openMenu(clientX, clientY, items) {
  closeMenu();
  const menu = el('div', { class: 'ctx-menu', role: 'menu' });
  const pick = (fn) => () => { closeMenu(); fn(); };
  for (const it of items) {
    if (it.divider) { menu.append(el('div', { class: 'ctx-divider' })); continue; }
    if (it.heading) { menu.append(el('div', { class: 'ctx-heading', text: it.heading })); continue; }
    if (it.swatches) {
      const row = el('div', { class: 'ctx-swatches' });
      row.append(el('button', {
        class: `ctx-swatch ctx-swatch-none${!it.swatches.current ? ' on' : ''}`, title: 'Default color', type: 'button',
        onclick: pick(() => it.swatches.onPick(undefined)),
      }));
      for (const c of COLOR_CHOICES) {
        row.append(el('button', {
          class: `ctx-swatch${it.swatches.current === c ? ' on' : ''}`, style: `background:${c}`, title: c, type: 'button',
          onclick: pick(() => it.swatches.onPick(c)),
        }));
      }
      menu.append(row);
      continue;
    }
    if (it.choices && it.chips) {
      const row = el('div', { class: 'ctx-chips' });
      for (const ch of it.choices) {
        row.append(el('button', {
          class: `ctx-chip${it.current === ch.value ? ' on' : ''}`, type: 'button', role: 'menuitemradio',
          onclick: pick(() => it.onPick(ch.value)), text: ch.label,
        }));
      }
      menu.append(row);
      continue;
    }
    if (it.choices) {
      for (const ch of it.choices) {
        menu.append(el('button', {
          class: 'ctx-item', type: 'button', role: 'menuitemradio',
          onclick: pick(() => it.onPick(ch.value)),
        }, [el('span', { class: 'ctx-check', text: it.current === ch.value ? '●' : '' }), ch.label]));
      }
      continue;
    }
    menu.append(el('button', {
      class: `ctx-item${it.danger ? ' danger' : ''}`, type: 'button', disabled: it.disabled, role: 'menuitem',
      onclick: pick(it.onClick),
    }, [el('span', { class: 'ctx-check', text: it.checked ? '✓' : '' }), it.label]));
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(clientX, window.innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(clientY, window.innerHeight - r.height - 4))}px`;
  openMenuNode = menu;
}

document.addEventListener('pointerdown', (e) => {
  if (openMenuNode && !openMenuNode.contains(e.target)) closeMenu();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
window.addEventListener('blur', closeMenu);

// ---- toast ------------------------------------------------------------------------------

let toastTimer = null;

export function showToast(message, action) {
  let box = document.getElementById('toast');
  if (!box) { box = el('div', { id: 'toast', class: 'toast', role: 'status' }); document.body.append(box); }
  box.textContent = '';
  box.append(el('span', { text: message }));
  if (action) {
    box.append(el('button', { class: 'toast-action', type: 'button', text: action.label, onclick: () => { box.hidden = true; action.run(); } }));
  }
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, action ? 8000 : 4500);
}

// ---- dialogs ----------------------------------------------------------------------------

let openDialogNode = null;

// Show a dialog built elsewhere, as the one open dialog.
export function adoptDialog(node) {
  closeDialog();
  document.body.append(node);
  openDialogNode = node;
}

export function closeDialog() {
  if (openDialogNode) openDialogNode.remove();
  openDialogNode = null;
}

// fields: [{ name, label, value, hint, options: [{label,value}] }]; validate(values) -> problem|null
export function openDialog({ title, intro, fields = [], submitLabel = 'OK', danger = false, validate, onSubmit }) {
  closeDialog();
  const inputs = {};
  const form = el('form', { class: 'dlg-form', novalidate: true });
  if (intro) form.append(el('p', { class: 'dlg-intro', text: intro }));
  for (const f of fields) {
    const input = f.options
      ? el('select', { class: 'form-control', name: f.name }, f.options.map((o) => el('option', { value: o.value, text: o.label, selected: o.value === f.value })))
      : el('input', { class: 'form-control', name: f.name, type: 'text', value: f.value == null ? '' : f.value, autocomplete: 'off', spellcheck: 'false' });
    inputs[f.name] = input;
    form.append(el('label', { class: 'dlg-field' }, [el('span', { text: f.label }), input, f.hint ? el('small', { text: f.hint }) : null]));
  }
  const problem = el('div', { class: 'dlg-problem', hidden: true });
  const submit = el('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'submit', text: submitLabel });
  const cancel = el('button', { class: 'btn btn-default', type: 'button', text: 'Cancel', onclick: closeDialog });
  form.append(problem, el('div', { class: 'dlg-buttons' }, [cancel, submit]));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const values = Object.fromEntries(Object.entries(inputs).map(([k, n]) => [k, n.value]));
    const bad = validate ? validate(values) : null;
    if (bad) { problem.textContent = bad; problem.hidden = false; return; }
    closeDialog();
    onSubmit(values);
  });
  const card = el('div', { class: 'dlg-card', role: 'dialog', 'aria-label': title }, [el('h4', { text: title }), form]);
  const backdrop = el('div', { class: 'dlg-backdrop' }, [card]);
  backdrop.addEventListener('pointerdown', (e) => { if (e.target === backdrop) closeDialog(); });
  backdrop.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDialog(); });
  document.body.append(backdrop);
  openDialogNode = backdrop;
  const first = Object.values(inputs)[0] || submit;
  first.focus();
  if (first.select) first.select();
}

// A read-only dialog with a body of text paragraphs.
export function openInfoDialog(title, paragraphs) {
  closeDialog();
  const card = el('div', { class: 'dlg-card dlg-wide', role: 'dialog', 'aria-label': title }, [
    el('h4', { text: title }),
    ...paragraphs.map((p) => el('p', { text: p })),
    el('div', { class: 'dlg-buttons' }, [el('button', { class: 'btn btn-default', type: 'button', text: 'Close', onclick: closeDialog })]),
  ]);
  const backdrop = el('div', { class: 'dlg-backdrop' }, [card]);
  backdrop.addEventListener('pointerdown', (e) => { if (e.target === backdrop) closeDialog(); });
  backdrop.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDialog(); });
  document.body.append(backdrop);
  openDialogNode = backdrop;
}

// ---- in-place text editor ---------------------------------------------------------------

// Put a text box over `box` ({left, top, width, height} in client pixels). onCommit(text)
// returns a problem string to keep the box open (shown in red), or null/undefined to accept.
export function editInPlace(box, value, onCommit, { fontSize = 13, bold = false, align = 'left' } = {}) {
  const input = el('input', { class: 'inplace', type: 'text', value, spellcheck: 'false', autocomplete: 'off' });
  Object.assign(input.style, {
    left: `${box.left}px`, top: `${box.top}px`, width: `${Math.max(60, box.width)}px`, height: `${box.height}px`,
    fontSize: `${fontSize}px`, fontWeight: bold ? '600' : '400', textAlign: align,
  });
  const tip = el('div', { class: 'inplace-tip', hidden: true });
  document.body.append(input, tip);
  let done = false;
  const finish = (commit) => {
    if (done) return;
    if (commit) {
      const bad = onCommit(input.value.trim());
      if (bad) {
        input.classList.add('bad');
        tip.textContent = bad;
        tip.hidden = false;
        tip.style.left = `${box.left}px`;
        tip.style.top = `${box.top + box.height + 4}px`;
        return;
      }
    }
    done = true;
    input.remove();
    tip.remove();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('input', () => { input.classList.remove('bad'); tip.hidden = true; });
  input.addEventListener('blur', () => finish(input.value.trim() !== value.trim()));
  input.focus();
  input.select();
  return input;
}
