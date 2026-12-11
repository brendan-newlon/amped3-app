// Where things sit on the diagram, kept as data: one extra named graph,
// <urn:amped:diagram_position_metadata>, holds amped:diagram_x_position / diagram_y_position (and
// width / height) for every domain and class. It travels with the ontology text, the SPARQL
// INSERT and anything published to a database, so whoever opens the model later sees the diagram
// laid out the same way. Domains are identified by their prefix IRI (emp:), classes by their IRI.

export const POSITION_GRAPH = 'amped:diagram_position_metadata';
export const POSITION_GRAPH_IRI = 'urn:amped:diagram_position_metadata';
export const POSITION_GRAPH_LABEL = 'Amped Diagram Position';
export const ALL_DOMAINS_IRI = 'urn:amped:all_domains';
export const ALL_DOMAINS_LABEL = 'Amped All Domains';

const X = 'amped:diagram_x_position';
const Y = 'amped:diagram_y_position';
const W = 'amped:diagram_width';
const H = 'amped:diagram_height';

const num = (n) => String(Math.round(Number(n) * 10) / 10);

function stanza(subject, box) {
  const parts = [`${X} ${num(box.x)}`, `${Y} ${num(box.y)}`];
  if (box.width != null) parts.push(`${W} ${num(box.width)}`);
  if (box.height != null) parts.push(`${H} ${num(box.height)}`);
  return `  ${subject} ${parts.join(' ;\n    ')} .\n\n`;
}

// The TriG block for the model's positions, or '' when nothing has been placed yet.
export function positionGraphText(model) {
  let body = '';
  for (const d of [...model.domains].sort((a, b) => a.prefix.localeCompare(b.prefix))) if (d.namespace && d.layout) body += stanza(d.prefix, d.layout);
  for (const c of [...model.classes].sort((a, b) => a.iri.localeCompare(b.iri))) if (c.layout) body += stanza(c.iri, { x: c.layout.x, y: c.layout.y, width: c.layout.width });
  if (!body) return '';
  return `# ${POSITION_GRAPH_LABEL}\n${POSITION_GRAPH} {\n\n`
    + `  ${POSITION_GRAPH} a owl:Ontology ;\n    rdfs:label "${POSITION_GRAPH_LABEL}" .\n\n`
    + `${body}}\n\n`;
}

// Cuts the position graph out of TriG text. Returns { text, positions } where positions maps a
// subject (emp: or emp:Manager) to { x, y, width?, height? }.
const BLOCK = /^(?:GRAPH\s+)?(?:amped:diagram_position_metadata|<urn:amped:diagram_position_metadata>)\s*\{\n([\s\S]*?)\n\}[ \t]*$/m;

export function extractPositions(text) {
  const m = BLOCK.exec(text);
  const positions = new Map();
  if (!m) return { text, positions };
  for (const chunk of m[1].split(/\n\s*\n/)) {
    const parts = chunk.replace(/\.\s*$/, '').split(';').map((p) => p.trim()).filter(Boolean);
    if (!parts.length) continue;
    const first = parts[0].match(/^(\S+)\s+(\S+)\s+(\S+)$/);
    if (!first || first[2] === 'a') continue; // the ontology header, or something that is not a position
    const subject = first[1];
    const box = positions.get(subject) || {};
    for (const [pred, val] of [[first[2], first[3]], ...parts.slice(1).map((p) => p.split(/\s+/))]) {
      const v = Number(val);
      if (!Number.isFinite(v)) continue;
      if (pred === X) box.x = v; else if (pred === Y) box.y = v; else if (pred === W) box.width = v; else if (pred === H) box.height = v;
    }
    if (box.x !== undefined && box.y !== undefined) positions.set(subject, box);
  }
  return { text: text.slice(0, m.index) + text.slice(m.index + m[0].length), positions };
}

// Applies parsed positions to a model (anything without an entry keeps what it had).
export function applyPositions(model, positions) {
  if (!positions || !positions.size) return model;
  for (const d of model.domains) {
    const p = positions.get(d.prefix);
    if (p && p.width != null && p.height != null) d.layout = { x: p.x, y: p.y, width: p.width, height: p.height };
  }
  for (const c of model.classes) {
    const p = positions.get(c.iri);
    if (p) c.layout = { x: p.x, y: p.y, width: p.width != null ? p.width : (c.layout && c.layout.width) || 250 };
  }
  return model;
}
