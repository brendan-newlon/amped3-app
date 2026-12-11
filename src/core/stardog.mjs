// Talking to a Stardog server over HTTP, and turning what it returns into model text.
// The network functions take a `fetch`-like function so they can be tested without a server; the
// text functions are pure. Only read queries and one explicit update are ever sent, and nothing
// here stores a password.

import { positionGraphText, POSITION_GRAPH, POSITION_GRAPH_IRI, POSITION_GRAPH_LABEL, ALL_DOMAINS_IRI, ALL_DOMAINS_LABEL } from './position-graph.mjs';
import { trigToInsert } from './sparql-generator.mjs';

// Classes that sit outside every domain are published into this named graph.
export const DEFAULT_GRAPH_IRI = 'urn:default:';
export const DEFAULT_GRAPH_LABEL = 'Default Graph';

const STANDARD_PREFIXES = [
  ['rdf:', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'],
  ['rdfs:', 'http://www.w3.org/2000/01/rdf-schema#'],
  ['owl:', 'http://www.w3.org/2002/07/owl#'],
  ['xsd:', 'http://www.w3.org/2001/XMLSchema#'],
  ['so:', 'https://schema.org/'],
  ['vann:', 'http://purl.org/vocab/vann/'],
  ['sh:', 'http://www.w3.org/ns/shacl#'],
  ['amped:', 'urn:amped:'],
  [':', 'urn:default:'],
];

export const IMPORT_ROW_LIMIT = 50000;

const TYPES = ['owl:Class', 'owl:ObjectProperty', 'owl:DatatypeProperty', 'owl:Ontology', 'sh:NodeShape', 'sh:PropertyShape']
  .map((t) => t.replace('owl:', '<http://www.w3.org/2002/07/owl#').replace('sh:', '<http://www.w3.org/ns/shacl#') + '>');

// Only the triples about ontology things (classes, properties, shapes, ontology headers) are read,
// never instance data. One query for the named graphs, one for the default graph.
const MODEL_PATTERN = `?s ?p ?o . ?s a ?t . FILTER(?t IN (${TYPES.join(', ')}))`;
export const QUERY_NAMED = `SELECT DISTINCT ?g ?s ?p ?o WHERE { GRAPH ?g { ${MODEL_PATTERN} } } LIMIT ${IMPORT_ROW_LIMIT}`;
export const QUERY_POSITIONS = `SELECT DISTINCT ?s ?p ?o WHERE { GRAPH <${POSITION_GRAPH_IRI}> { ?s ?p ?o } } LIMIT ${IMPORT_ROW_LIMIT}`;
export const QUERY_DEFAULT = `SELECT DISTINCT ?s ?p ?o WHERE { ${MODEL_PATTERN} } LIMIT ${IMPORT_ROW_LIMIT}`;

export function normalizeBaseUrl(url) {
  let u = String(url || '').trim().replace(/\/+$/, '');
  if (u && !/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = `http://${u}`;
  return u;
}

function authHeader({ user, password, token }) {
  if (token) return `Bearer ${token}`;
  if (user) {
    const raw = `${user}:${password || ''}`;
    const bytes = new TextEncoder().encode(raw);
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return `Basic ${btoa(bin)}`;
  }
  return '';
}

export class StardogError extends Error {
  constructor(message, kind, status) { super(message); this.kind = kind; this.status = status; }
}

// settings: { baseUrl, user, password, token, timeoutMs }
export function createStardogClient(settings, fetchImpl) {
  const base = normalizeBaseUrl(settings.baseUrl);
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  async function request(method, path, { headers = {}, body, signal } = {}) {
    const auth = authHeader(settings);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort('timeout'), settings.timeoutMs || 60000);
    if (signal) signal.addEventListener('abort', () => ctl.abort('cancelled'), { once: true });
    let res;
    try {
      res = await doFetch(`${base}${path}`, { method, headers: { ...(auth ? { Authorization: auth } : {}), ...headers }, body, signal: ctl.signal });
    } catch (e) {
      if (ctl.signal.aborted) throw new StardogError(ctl.signal.reason === 'cancelled' ? 'Cancelled.' : 'The server did not answer in time.', ctl.signal.reason === 'cancelled' ? 'cancelled' : 'timeout');
      throw new StardogError(`Could not reach ${base}. Check the address, that the server is running, and that it allows requests from this page (browsers block cross-site requests unless the server's CORS setting permits them).`, 'network');
    } finally { clearTimeout(timer); }
    if (res.status === 401 || res.status === 403) throw new StardogError(settings.token ? 'The server refused the token. It may have expired, or it may not be a token this server accepts.' : 'The server refused the sign-in. Check the user name and password.', 'auth', res.status);
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
      throw new StardogError(`The server answered ${res.status}${detail ? `: ${detail}` : ''}`, 'http', res.status);
    }
    return res;
  }
  return {
    base,
    async listDatabases(signal) {
      const res = await request('GET', '/admin/databases', { headers: { Accept: 'application/json' }, signal });
      const j = await res.json();
      return (j.databases || []).slice().sort((a, b) => a.localeCompare(b));
    },
    // Named reasoning schemas: [{ name, graphs: [iri…] }]. A schema made of several graphs is
    // stored as several "name=graph" entries with the same name.
    async getSchemas(db, signal) {
      const res = await request('PUT', `/admin/databases/${encodeURIComponent(db)}/options`, {
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ 'reasoning.schemas': '' }), signal,
      });
      const j = await res.json();
      return parseSchemaList(j['reasoning.schemas']);
    },
    // Replaces the whole list; callers pass the entries to keep plus the ones to add.
    async setSchemaEntries(db, entries, signal) {
      await request('POST', `/admin/databases/${encodeURIComponent(db)}/options`, {
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ 'reasoning.schemas': entries }), signal,
      });
    },
    async select(db, sparql, signal) {
      const res = await request('POST', `/${encodeURIComponent(db)}/query`, {
        headers: { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `query=${encodeURIComponent(sparql)}`, signal,
      });
      return (await res.json()).results.bindings;
    },
    async update(db, sparql, signal) {
      await request('POST', `/${encodeURIComponent(db)}/update`, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `update=${encodeURIComponent(sparql)}`, signal,
      });
    },
  };
}

// ---- named reasoning schemas ------------------------------------------------------------

// The database option lists entries as "name=graph"; one name repeated means the union of its graphs.
export function parseSchemaList(value) {
  const list = Array.isArray(value) ? value : (typeof value === 'string' && value ? [value] : []);
  const byName = new Map();
  for (const entry of list) {
    const at = String(entry).indexOf('=');
    if (at <= 0) continue;
    const name = entry.slice(0, at).trim();
    const graph = entry.slice(at + 1).trim();
    if (!name || !graph) continue;
    if (!byName.has(name)) byName.set(name, []);
    if (!byName.get(name).includes(graph)) byName.get(name).push(graph);
  }
  return [...byName.entries()].map(([name, graphs]) => ({ name, graphs }));
}

const schemaEntries = (schemas) => schemas.flatMap((s) => s.graphs.map((g) => `${s.name}=${g}`));

// Keeps every schema in the database except the ones being replaced (matched by name).
export function mergeSchemas(existing, mine) {
  const replaced = new Set(mine.map((s) => s.name));
  return schemaEntries([...existing.filter((s) => !replaced.has(s.name)), ...mine]);
}

// Reads the ontology out of a database as TriG text (the same layout the app writes).
// `graphs` limits the read to those graphs (a named schema's members); the diagram positions
// stored in the database come along either way.
export async function fetchModelTrig(client, db, signal, { graphs } = {}) {
  let named;
  let dflt = [];
  if (graphs && graphs.length) {
    const DEFAULT_MEMBER = 'tag:stardog:api:context:default';
    const valid = graphs.filter((g) => g !== DEFAULT_MEMBER && /^[^\s<>"{}|\\^`]+$/.test(g));
    named = valid.length
      ? await client.select(db, `SELECT DISTINCT ?g ?s ?p ?o WHERE { GRAPH ?g { ${MODEL_PATTERN} } FILTER(?g IN (${valid.map((g) => `<${g}>`).join(', ')})) } LIMIT ${IMPORT_ROW_LIMIT}`, signal)
      : [];
    if (graphs.includes(DEFAULT_MEMBER)) dflt = await client.select(db, QUERY_DEFAULT, signal);
  } else {
    named = await client.select(db, QUERY_NAMED, signal);
    dflt = await client.select(db, QUERY_DEFAULT, signal);
  }
  const positions = await client.select(db, QUERY_POSITIONS, signal);
  // Only positions of things that came back with this model (a single domain's schema must not drag in the others).
  const known = new Set([...(graphs || []), ...named.map((x) => x.s.value), ...dflt.map((x) => x.s.value)]);
  const rows = [
    ...named.map((b) => ({ g: b.g.value, s: b.s, p: b.p.value, o: b.o })),
    ...dflt.map((b) => ({ g: '', s: b.s, p: b.p.value, o: b.o })),
    ...positions.filter((b) => known.has(b.s.value)).map((b) => ({ g: POSITION_GRAPH_IRI, s: b.s, p: b.p.value, o: b.o })),
  ];
  const limited = named.length >= IMPORT_ROW_LIMIT || dflt.length >= IMPORT_ROW_LIMIT;
  return { trig: bindingsToTrig(rows), rows: rows.length, limited };
}

// ---- bindings → TriG ---------------------------------------------------------------------

const LOCAL = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const ttlEsc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');

function guessPrefix(ns) {
  const parts = ns.replace(/[#/:]+$/, '').split(/[#/:]/).filter(Boolean);
  const last = (parts.pop() || 'ns').toLowerCase().replace(/[^a-z0-9_]/g, '');
  return /^[a-z]/.test(last) ? last : `n${last}`;
}

// rows: [{ g: graphIri | '', s: {type,value}, p: iri, o: {type,value,datatype,'xml:lang'} }]
export function bindingsToTrig(rowsIn) {
  const rows = rowsIn.map((r) => (r.g === DEFAULT_GRAPH_IRI ? { ...r, g: '' } : r));
  const prefixes = new Map(STANDARD_PREFIXES.map(([p, ns]) => [ns, p]));
  const used = new Set(prefixes.values());
  // A graph that carries its preferred prefix (vann:preferredNamespacePrefix) keeps that name.
  const wanted = new Map();
  for (const r of rows) {
    if (r.p === 'http://purl.org/vocab/vann/preferredNamespacePrefix' && r.o.type === 'literal' && /^[A-Za-z_][A-Za-z0-9_-]*:$/.test(r.o.value)) wanted.set(r.s.value, r.o.value);
  }
  const register = (ns) => {
    if (prefixes.has(ns)) return prefixes.get(ns);
    const base = guessPrefix(ns);
    let p = wanted.has(ns) && !used.has(wanted.get(ns)) ? wanted.get(ns) : `${base}:`; let i = 2;
    while (used.has(p)) { p = `${base}${i}:`; i += 1; }
    prefixes.set(ns, p); used.add(p);
    return p;
  };
  // Graph names claim their prefix first, so a domain keeps a readable name.
  for (const r of rows) if (r.g && r.g !== POSITION_GRAPH_IRI) register(r.g);
  const compact = (iri) => {
    if (prefixes.has(iri)) return prefixes.get(iri);
    let best = null;
    for (const ns of prefixes.keys()) {
      if (iri.startsWith(ns) && LOCAL.test(iri.slice(ns.length)) && (!best || ns.length > best.length)) best = ns;
    }
    if (best) return `${prefixes.get(best)}${iri.slice(best.length)}`;
    const cut = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'), iri.lastIndexOf(':')) + 1;
    if (cut > 0 && LOCAL.test(iri.slice(cut))) return `${register(iri.slice(0, cut))}${iri.slice(cut)}`;
    return `<${iri}>`;
  };
  const term = (t) => {
    if (t.type === 'uri') return compact(t.value);
    if (t.type === 'bnode') return `_:${t.value}`;
    const dt = t.datatype;
    if (dt === 'http://www.w3.org/2001/XMLSchema#boolean' && /^(true|false)$/.test(t.value)) return t.value;
    if (/#(integer|decimal|double|float)$/.test(dt || '') && /^-?\d+(\.\d+)?$/.test(t.value)) return t.value;
    const lit = `"${ttlEsc(t.value)}"`;
    if (t['xml:lang']) return `${lit}@${t['xml:lang']}`;
    if (dt && dt !== 'http://www.w3.org/2001/XMLSchema#string') return `${lit}^^${compact(dt)}`;
    return lit;
  };

  // graph → subject → predicate → objects (insertion order kept, repeats dropped)
  const graphs = new Map();
  for (const r of rows) {
    if (r.s.type !== 'uri') continue;
    if (!graphs.has(r.g)) graphs.set(r.g, new Map());
    const subs = graphs.get(r.g);
    const sKey = compact(r.s.value);
    if (!subs.has(sKey)) subs.set(sKey, new Map());
    const pKey = r.p === 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type' ? 'a' : compact(r.p);
    const preds = subs.get(sKey);
    if (!preds.has(pKey)) preds.set(pKey, []);
    const o = term(r.o);
    if (!preds.get(pKey).includes(o)) preds.get(pKey).push(o);
  }
  // Things a database does not label get a readable name from their IRI, and a graph with no
  // ontology header gets one, so the diagram shows names rather than raw IRIs.
  const nice = (name) => { const t = name.replace(/:$/, '').replace(/^.*:/, '').replace(/[_-]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
  const NAMED = ['owl:Class', 'owl:ObjectProperty', 'owl:DatatypeProperty'];
  for (const [g, subs] of graphs) {
    for (const [sKey, preds] of subs) {
      if (!preds.has('rdfs:label') && (preds.get('a') || []).some((t) => NAMED.includes(t))) preds.set('rdfs:label', [`"${ttlEsc(nice(sKey))}"`]);
    }
    if (g !== '' && g !== POSITION_GRAPH_IRI && ![...subs.values()].some((preds) => (preds.get('a') || []).includes('owl:Ontology'))) {
      const name = register(g);
      subs.set(name, new Map([['a', ['owl:Ontology']], ['rdfs:label', [`"${ttlEsc(nice(name))}"`]]]));
    }
  }
  const block = (subs) => [...subs.entries()].map(([s, preds]) => {
    const entries = [...preds.entries()].sort(([a], [b]) => (a === 'a' ? -1 : b === 'a' ? 1 : 0));
    const [first, ...rest] = entries;
    const lines = [`  ${s} ${first[0]} ${first[1].join(', ')}`];
    for (const [p, os] of rest) lines.push(`    ${p} ${os.join(', ')}`);
    return `${lines.join(' ;\n')} .`;
  }).join('\n\n');

  const body = [];
  if (graphs.has('')) body.push(`# Default graph\n{\n\n${block(graphs.get(''))}\n\n}`);
  for (const [g, subs] of graphs) {
    if (g === '') continue;
    const name = g === POSITION_GRAPH_IRI ? POSITION_GRAPH : register(g);
    body.push(`# ${g === POSITION_GRAPH_IRI ? POSITION_GRAPH_LABEL : name}\n${name} {\n\n${block(subs)}\n\n}`);
  }
  const header = [...prefixes.entries()].map(([ns, p]) => `@prefix ${p} <${ns}> .`).join('\n');
  return `${header}\n\n${body.join('\n\n')}\n`;
}

// ---- model → update ----------------------------------------------------------------------

// What publishing a project does: every part goes to its own named graph, each graph is registered
// as its own reasoning schema (named by the graph's label), and one more schema, "Amped All Domains",
// is the union of them all, so importing any one of them gives back exactly that part.
//   trigText: the project's ontology text (what the Ontology tab shows)
// Returns { graphs: [{ iri, label }], schemas: [{ name, graphs }], update, clears }.
export function planPublish(model, trigText, { replace = false } = {}) {
  const graphs = [];
  const hasDefault = [model.classes, model.datatypeProperties, model.objectProperties].some((l) => l.some((x) => x.prefix === ':'));
  if (hasDefault) graphs.push({ iri: DEFAULT_GRAPH_IRI, label: DEFAULT_GRAPH_LABEL });
  for (const d of model.domains) if (d.namespace) graphs.push({ iri: d.namespace, label: d.label });
  if (positionGraphText(model)) graphs.push({ iri: POSITION_GRAPH_IRI, label: POSITION_GRAPH_LABEL });
  const taken = new Set([ALL_DOMAINS_LABEL]);
  const schemas = graphs.map((g) => {
    let name = g.label; let n = 2;
    while (taken.has(name)) { name = `${g.label} ${n}`; n += 1; }
    taken.add(name);
    return { name, graphs: [g.iri] };
  });
  if (graphs.length) schemas.push({ name: ALL_DOMAINS_LABEL, graphs: graphs.map((g) => g.iri) });

  const NL = '\n';
  const owl = 'http://www.w3.org/2002/07/owl#';
  const rdfs = 'http://www.w3.org/2000/01/rdf-schema#';
  const imports = graphs.length ? [`    <${owl}imports> ${graphs.map((g) => `<${g.iri}>`).join(', ')}`] : [];
  const head = [`  <${ALL_DOMAINS_IRI}> a <${owl}Ontology>`, `    <${rdfs}label> "${ALL_DOMAINS_LABEL}"`, ...imports].join(` ;${NL}`);
  const header = `GRAPH <${ALL_DOMAINS_IRI}> {${NL}${head} .${NL}}`;
  let update = trigToInsert(trigText, { defaultGraph: DEFAULT_GRAPH_IRI });
  const close = update.lastIndexOf('}');
  update = `${update.slice(0, close).trimEnd()}${NL}${NL}${header}${NL}${NL}}${NL}`;
  const written = [...graphs.map((g) => g.iri), ALL_DOMAINS_IRI];
  if (replace) {
    const at = update.indexOf('INSERT DATA');
    const clears = written.map((g) => `CLEAR SILENT GRAPH <${g}>`).join(` ;${NL}`);
    update = `${update.slice(0, at)}${clears} ;${NL}${NL}${update.slice(at)}`;
  }
  return { graphs, schemas, update, written };
}
