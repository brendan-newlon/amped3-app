// "Connection" dialog: sign in to a Stardog server (user name and password, or a token), pick a
// database, bring one of its models in as a new page, or publish the open project to it. One
// request at a time, with Cancel. Passwords and tokens are kept in memory for this session only
// and are never written to storage. Browser-only; the protocol and text conversion are in
// core/stardog.mjs, saved connections in core/connection-profiles.mjs.

import { el, closeDialog, adoptDialog, showToast, saveBlob } from './menu.mjs';
import {
  createStardogClient, fetchModelTrig, planPublish, mergeSchemas, normalizeBaseUrl, IMPORT_ROW_LIMIT,
} from '../core/stardog.mjs';
import { parseTrig } from '../core/trig-parser.mjs';
import { modelToText } from '../core/project.mjs';
import { parseSimpleYaml, connectionProfiles, CONNECTION_TEMPLATE, CONNECTION_TEMPLATE_NAME } from '../core/connection-profiles.mjs';

const MEMORY_KEY = 'amped3.stardog';
const remembered = () => { try { return JSON.parse(localStorage.getItem(MEMORY_KEY) || '{}'); } catch { return {}; } };
const remember = (o) => { try { localStorage.setItem(MEMORY_KEY, JSON.stringify(o)); } catch { /* storage may be unavailable */ } };

// Lives as long as the page does. Closing the dialog keeps you signed in; Clear credentials or
// reloading the page ends it.
const session = { settings: null, client: null, databases: [], profiles: [] };

const EVERYTHING = '*';

// host: { getModel(), getMode(), pageName(), onImport(model, name) }
export function openStardogDialog(host) {
  closeDialog();
  const saved = remembered();
  let busy = null; // AbortController of the running request
  const text = (name, value, placeholder = '', type = 'text') => el('input', { class: 'form-control', name, type, value: value || '', placeholder, autocomplete: 'off', spellcheck: 'false' });
  const server = text('server', (session.settings && session.settings.baseUrl) || saved.server, 'http://localhost:5820');
  const user = text('user', (session.settings && session.settings.user) || saved.user);
  const pass = text('password', (session.settings && session.settings.password) || '', '', 'password');
  const token = text('token', (session.settings && session.settings.token) || '', 'Paste the token here', 'password');
  const mode = el('select', { class: 'form-control', name: 'auth' }, [
    el('option', { value: 'basic', text: 'User name and password' }),
    el('option', { value: 'jwt', text: 'Token (JWT)' }),
  ]);
  mode.value = (session.settings && session.settings.token ? 'jwt' : session.settings && session.settings.user ? 'basic' : saved.auth) || 'basic';
  const profileSelect = el('select', { class: 'form-control', name: 'profile' });
  const field = (label, node, hint, cls) => el('label', { class: `dlg-field${cls ? ` ${cls}` : ''}` }, [el('span', { text: label }), node, hint ? el('small', { text: hint }) : null]);
  const basicRow = el('div', { class: 'cx-grid' }, [field('User name', user), field('Password', pass)]);
  const jwtRow = field('Token', token, 'A JSON Web Token for this server. It is kept in memory and never saved.');
  const profileRow = field('Saved connections', profileSelect, 'From the connection file you loaded.');

  const status = el('div', { class: 'sd-status', role: 'status' });
  const connectBtn = el('button', { class: 'btn btn-primary', type: 'button', text: 'Connect' });
  const cancelBtn = el('button', { class: 'btn btn-default', type: 'button', text: 'Cancel request', hidden: true });
  const fileInput = el('input', { type: 'file', accept: '.yaml,.yml,text/yaml', hidden: true });
  const importFileBtn = el('button', { class: 'btn btn-default btn-small', type: 'button', text: 'Import connection file', title: 'Load saved connections from a YAML file (the same file the Query Workbench reads)' });
  const clearBtn = el('button', { class: 'btn btn-default btn-small', type: 'button', text: 'Clear credentials', title: 'Forget the password and token and disconnect' });
  const closeBtn = el('button', { class: 'btn btn-default', type: 'button', text: 'Close', onclick: () => closeDialog() });

  const dbSelect = el('select', { class: 'form-control', name: 'database' });
  const modelSelect = el('select', { class: 'form-control', name: 'model' });
  const modelNote = el('small', { class: 'sd-note' });
  const replace = el('input', { type: 'checkbox', id: 'sd-replace' });
  const importBtn = el('button', { class: 'btn btn-default', type: 'button', text: 'Bring it in as a new page' });
  const sendBtn = el('button', { class: 'btn btn-default', type: 'button', text: 'Publish this project…' });
  const confirmBox = el('div', { class: 'sd-confirm', hidden: true });
  const after = el('div', { class: 'sd-after', hidden: true }, [
    field('Database', dbSelect),
    el('h5', { text: 'Bring a model in' }),
    field('Model', modelSelect),
    modelNote,
    el('div', { class: 'sd-actions' }, [importBtn]),
    el('h5', { text: 'Publish the open project' }),
    el('p', { class: 'sd-note', text: 'Each domain, the diagram positions, and the classes outside any domain are written to their own graph and registered as their own reasoning schema. One more schema, “Amped All Domains”, combines them all.' }),
    el('label', { class: 'sd-check' }, [replace, el('span', { text: ' Empty those graphs first' })]),
    el('div', { class: 'sd-actions' }, [sendBtn]),
    confirmBox,
  ]);

  const say = (msg, bad) => { status.textContent = msg; status.className = `sd-status${bad ? ' sd-bad' : ''}`; };
  function setBusy(ctl, msg) {
    busy = ctl;
    [connectBtn, importBtn, sendBtn].forEach((b) => { b.disabled = !!ctl; });
    connectBtn.classList.toggle('connecting', !!ctl && ctl.what === 'connect');
    cancelBtn.hidden = !ctl;
    if (msg) say(msg);
  }
  async function run(msg, job, what) {
    if (busy) return undefined;
    const ctl = new AbortController();
    ctl.what = what;
    setBusy(ctl, msg);
    try { return await job(ctl.signal); } catch (e) { say(e.message, e.kind !== 'cancelled'); return undefined; } finally { setBusy(null); }
  }
  cancelBtn.addEventListener('click', () => { if (busy) busy.abort(); });

  const syncMode = () => { basicRow.hidden = mode.value !== 'basic'; jwtRow.hidden = mode.value !== 'jwt'; };
  mode.addEventListener('change', syncMode);
  syncMode();

  function fillProfiles() {
    profileRow.hidden = !session.profiles.length;
    profileSelect.textContent = '';
    profileSelect.append(el('option', { value: '', text: '(choose one)' }));
    session.profiles.forEach((p, i) => profileSelect.append(el('option', { value: String(i), text: `${p.name} — ${p.endpoint}` })));
  }
  profileSelect.addEventListener('change', () => {
    const p = session.profiles[Number(profileSelect.value)];
    if (!p) return;
    server.value = p.endpoint; mode.value = p.authMode; user.value = p.user; pass.value = p.password; token.value = p.token;
    syncMode();
    say(`Loaded “${p.name}”. Choose Connect to sign in.`);
  });
  fillProfiles();

  {
    importFileBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      try {
        const list = connectionProfiles(parseSimpleYaml(await file.text()));
        if (!list.length) { say('That file has no connections in it. Each one needs an endpoint.', true); return; }
        session.profiles = list;
        fillProfiles();
        profileSelect.value = '0';
        profileSelect.dispatchEvent(new Event('change'));
        say(`Loaded ${list.length} ${list.length === 1 ? 'connection' : 'connections'} from ${file.name}. ${list.length > 1 ? 'Pick one from Saved connections, then Connect.' : 'Choose Connect to sign in.'}`);
      } catch (e) { say(`${file.name} could not be read. ${e.message}`, true); }
    });
  }

  function showDatabases(dbs, keep) {
    dbSelect.textContent = '';
    dbs.forEach((d) => dbSelect.append(el('option', { value: d, text: d })));
    if (keep && dbs.includes(keep)) dbSelect.value = keep;
    after.hidden = !dbs.length;
  }

  async function loadModels() {
    const db = dbSelect.value;
    modelSelect.textContent = '';
    modelNote.textContent = '';
    if (!db || !session.client) return;
    let schemas = [];
    try { schemas = await session.client.getSchemas(db); } catch { modelNote.textContent = 'This sign-in cannot list the database’s reasoning schemas, so the whole database is read.'; }
    schemas.sort((a, b) => (a.name === 'Amped All Domains' ? -1 : b.name === 'Amped All Domains' ? 1 : a.name.localeCompare(b.name)));
    for (const s of schemas) modelSelect.append(el('option', { value: s.name, text: `${s.name} (${s.graphs.length} ${s.graphs.length === 1 ? 'graph' : 'graphs'})` }));
    modelSelect.append(el('option', { value: EVERYTHING, text: 'Everything in the database (all graphs)' }));
    modelSelect.dataset.schemas = JSON.stringify(schemas);
  }
  dbSelect.addEventListener('change', loadModels);

  async function connect() {
    const addr = normalizeBaseUrl(server.value);
    if (!addr) { say('Enter the server address, for example http://localhost:5820.', true); return; }
    const jwt = mode.value === 'jwt';
    if (jwt && !token.value.trim()) { say('Paste the token, or switch to user name and password.', true); token.focus(); return; }
    const settings = { baseUrl: addr, user: jwt ? '' : user.value.trim(), password: jwt ? '' : pass.value, token: jwt ? token.value.trim().replace(/^bearer\s+/i, '') : '' };
    const client = createStardogClient(settings);
    const dbs = await run(`Connecting to ${addr}…`, (signal) => client.listDatabases(signal), 'connect');
    if (!dbs) return;
    session.settings = settings; session.client = client; session.databases = dbs;
    remember({ server: addr, user: settings.user, auth: mode.value });
    showDatabases(dbs);
    say(dbs.length ? `Connected to ${addr}. ${dbs.length} ${dbs.length === 1 ? 'database' : 'databases'} available.` : `Connected to ${addr}, but there are no databases you can see.`);
    if (dbs.length) await loadModels();
  }
  connectBtn.addEventListener('click', connect);

  clearBtn.addEventListener('click', () => {
    session.settings = null; session.client = null; session.databases = []; session.profiles = [];
    pass.value = ''; token.value = ''; after.hidden = true; fillProfiles();
    say('Credentials cleared. You are no longer connected.');
  });

  importBtn.addEventListener('click', async () => {
    const db = dbSelect.value;
    const which = modelSelect.value;
    const schemas = JSON.parse(modelSelect.dataset.schemas || '[]');
    const chosen = schemas.find((s) => s.name === which);
    const label = chosen ? chosen.name : db;
    const got = await run(`Reading ${chosen ? `“${chosen.name}”` : 'the models'} from ${db}…`, (signal) => fetchModelTrig(session.client, db, signal, chosen ? { graphs: chosen.graphs } : {}));
    if (!got) return;
    let model;
    try { model = parseTrig(got.trig); } catch (e) { say(`The data in ${db} could not be read as a model. ${e.message.replace(/^trig-parser: /, '')}`, true); return; }
    if (!model.classes.length) { say(`No classes were found${chosen ? ` in “${chosen.name}”` : ` in ${db}`}. Only things typed as owl:Class, owl:ObjectProperty, owl:DatatypeProperty or as SHACL shapes are read.`, true); return; }
    closeDialog();
    host.onImport(model, label);
    showToast(`Brought in ${model.classes.length} ${model.classes.length === 1 ? 'class' : 'classes'} from ${label}.${got.limited ? ` Only the first ${IMPORT_ROW_LIMIT} rows were read.` : ''}`);
  });

  sendBtn.addEventListener('click', () => {
    const db = dbSelect.value;
    const model = host.getModel();
    const plan = planPublish(model, modelToText(model, host.getMode()), { replace: replace.checked });
    confirmBox.hidden = false;
    confirmBox.textContent = '';
    const go = el('button', { class: 'btn btn-danger', type: 'button', text: replace.checked ? 'Empty those graphs and publish' : 'Publish', onclick: async () => {
      confirmBox.hidden = true;
      const ok = await run(`Publishing to ${db}…`, async (signal) => {
        await session.client.update(db, plan.update, signal);
        try {
          const existing = await session.client.getSchemas(db, signal);
          await session.client.setSchemaEntries(db, mergeSchemas(existing, plan.schemas), signal);
        } catch (e) {
          if (e.kind === 'cancelled') throw e;
          return 'partial';
        }
        return 'done';
      });
      if (ok === 'done') { say(`Published ${model.classes.length} classes to ${db}: ${plan.graphs.length} graphs and ${plan.schemas.length} reasoning schemas registered.`); await loadModels(); }
      else if (ok === 'partial') say(`The graphs were written to ${db}, but the reasoning schemas could not be registered. Registering them needs permission to change the database’s options.`, true);
    } });
    confirmBox.append(
      el('p', { text: `Publish “${host.pageName()}” (${model.classes.length} classes) to the database “${db}” on ${session.client.base}?` }),
      el('p', { class: 'muted', text: `It writes ${plan.graphs.length} ${plan.graphs.length === 1 ? 'graph' : 'graphs'} (${plan.graphs.map((g) => g.label).join(', ')}) and registers ${plan.schemas.length} reasoning ${plan.schemas.length === 1 ? 'schema' : 'schemas'}.${replace.checked ? ' Everything currently in those graphs is removed first.' : ' Existing data stays; statements already there are not duplicated.'}` }),
      go, el('button', { class: 'btn btn-default', type: 'button', text: 'Not now', onclick: () => { confirmBox.hidden = true; } }),
    );
  });

  const card = el('div', { class: 'dlg-card dlg-wide sd-card', role: 'dialog', 'aria-label': 'Connection' }, [
    el('div', { class: 'cx-head' }, [el('h4', { text: 'Connection' }), el('div', { class: 'cx-tools' }, [importFileBtn, clearBtn])]),
    fileInput,
    el('p', { class: 'dlg-intro', text: 'Connect to a Stardog server to bring one of its models in as a new page, or to publish the open project to it. Passwords and tokens stay in this page’s memory and are never saved.' }),
    el('p', { class: 'cx-template' }, [
      'Not sure what a connection file looks like? ',
      el('button', { class: 'link-btn', type: 'button', text: 'Download a template', title: 'A sample file showing both user name and password and token sign-in', onclick: () => saveBlob(CONNECTION_TEMPLATE_NAME, new Blob([CONNECTION_TEMPLATE], { type: 'text/yaml' })) }),
      '.',
    ]),
    profileRow,
    field('Endpoint', server, 'The server must allow requests from this page (its CORS setting).'),
    field('Sign in with', mode),
    basicRow,
    jwtRow,
    el('div', { class: 'dlg-buttons sd-row' }, [cancelBtn, connectBtn]),
    status,
    after,
    el('div', { class: 'dlg-buttons' }, [closeBtn]),
  ]);
  const backdrop = el('div', { class: 'dlg-backdrop' }, [card]);
  backdrop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (busy) busy.abort(); else closeDialog(); }
    if (e.key === 'Enter' && (e.target === server || e.target === user || e.target === pass)) { e.preventDefault(); connectBtn.click(); }
  });
  adoptDialog(backdrop);
  if (session.client) { showDatabases(session.databases); say(`Connected to ${session.client.base}.`); loadModels(); } else server.focus();
  return backdrop;
}
