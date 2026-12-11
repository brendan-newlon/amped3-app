// Minimal, dependency-free XML helpers scoped to draw.io's flat mxCell format (no vendored
// XML library, by design). mxCell elements are never
// nested inside each other in draw.io's own output — parent/child structure is expressed via
// the `parent` attribute, not XML nesting — so a flat attribute-tag scan is sufficient; we
// don't need a general-purpose XML parser.

export function unescapeXml(str) {
  if (!str) return str;
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function escapeXml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

function attrValue(attrString, name) {
  const m = attrString.match(new RegExp('(?:^|\\s)' + name + '="([^"]*)"'));
  return m ? unescapeXml(m[1]) : undefined;
}

// Returns the raw inner XML of the <diagram name="pageName"> ... </diagram> block, or null.
export function extractDiagramPage(xmlText, pageName) {
  const diagramRe = /<diagram\b([^>]*)>([\s\S]*?)<\/diagram>/g;
  let m;
  while ((m = diagramRe.exec(xmlText))) {
    if (attrValue(m[1], 'name') === pageName) return m[2];
  }
  return null;
}

// Lists the page names present in a .drawio file (uncompressed), in document order.
export function listPageNames(xmlText) {
  const diagramRe = /<diagram\b([^>]*)>/g;
  const names = [];
  let m;
  while ((m = diagramRe.exec(xmlText))) {
    const name = attrValue(m[1], 'name');
    if (name !== undefined) names.push(name);
  }
  return names;
}

// Flat list of { id, style, value, parent, source, target, geometry } cell records.
export function extractMxCells(pageXml) {
  const cells = [];
  const cellRe = /<mxCell\b([^>]*?)(\/)?>/g;
  let m;
  while ((m = cellRe.exec(pageXml))) {
    const attrString = m[1];
    const selfClosing = !!m[2];
    const cell = {
      id: attrValue(attrString, 'id'),
      style: attrValue(attrString, 'style') || '',
      value: attrValue(attrString, 'value') || '',
      parent: attrValue(attrString, 'parent'),
      source: attrValue(attrString, 'source'),
      target: attrValue(attrString, 'target'),
      edge: attrValue(attrString, 'edge') === '1',
    };
    if (!selfClosing) {
      const bodyStart = cellRe.lastIndex;
      const closeIdx = pageXml.indexOf('</mxCell>', bodyStart);
      const body = closeIdx >= 0 ? pageXml.slice(bodyStart, closeIdx) : '';
      const geoMatch = body.match(/<mxGeometry\b([^>]*)/);
      if (geoMatch) {
        const g = geoMatch[1];
        const num = (n) => {
          const v = attrValue(g, n);
          return v !== undefined ? Number(v) : undefined;
        };
        cell.geometry = {
          x: num('x') || 0,
          y: num('y') || 0,
          width: num('width'),
          height: num('height'),
        };
      }
      // Loose edge ends: <mxPoint as="sourcePoint"|"targetPoint" x= y= />
      const pointRe = /<mxPoint\b([^>]*)\/?>/g;
      let pm;
      while ((pm = pointRe.exec(body))) {
        const as = attrValue(pm[1], 'as');
        if (as !== 'sourcePoint' && as !== 'targetPoint') continue;
        cell[as] = { x: Number(attrValue(pm[1], 'x')) || 0, y: Number(attrValue(pm[1], 'y')) || 0 };
      }
      if (closeIdx >= 0) cellRe.lastIndex = closeIdx + '</mxCell>'.length;
    }
    cells.push(cell);
  }
  return cells;
}
