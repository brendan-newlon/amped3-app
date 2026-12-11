// Model → diagram file. Generates a .drawio document using the same style strings/shape
// convention as Amped 2's blank_model.drawio (swimlane/table/partialRectangle/edge with a label
// child) so the output opens correctly in draw.io and round-trips through drawio-parser.mjs.
//
// Positions come from the Model's absolute layout; anything without a position is placed by
// autoLayout() first (on a copy — the caller's Model is not modified).

import { escapeXml } from './drawio-xml.mjs';
import { cloneModel } from './model.mjs';
import {
  autoLayout, edgePairs, attributesOf, classHeight, looseEndPoint,
  HEADER_H, ROW_H, CLASS_W,
} from './layout.mjs';

const SWIMLANE_STYLE = 'swimlane;rounded=0;startSize=40;fontSize=12;';
const CLASS_STYLE = `shape=table;startSize=${HEADER_H};container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;rowLines=1;fontStyle=1;align=center;resizeLast=1;rounded=0;`;
const ROW_WRAPPER_STYLE = 'shape=partialRectangle;collapsible=0;dropTarget=0;pointerEvents=0;fillColor=none;top=0;left=0;bottom=1;right=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;rounded=0;align=left;';
const ROW_TEXT_STYLE = 'shape=partialRectangle;connectable=0;fillColor=none;top=0;left=0;bottom=0;right=0;fontStyle=0;overflow=hidden;rounded=0;align=left;';
const EDGE_LABEL_STYLE = 'edgeLabel;html=1;align=center;verticalAlign=middle;resizable=0;points=[];';

const fillStyle = (color) => (color ? `fillColor=${color};` : '');

function lineStyleString({ routing, color, dashed, open }) {
  let s = routing === 'straight' ? 'amped_routing=straight;' : 'edgeStyle=orthogonalEdgeStyle;';
  if (routing === 'curved') s += 'curved=1;';
  s += 'orthogonalLoop=1;jettySize=auto;html=1;fontSize=12;';
  if (open) s += 'endArrow=block;endFill=0;';
  if (color) s += `strokeColor=${color};`;
  if (dashed) s += 'dashed=1;';
  return s;
}

function fieldValue(p) {
  const mods = [];
  if (p.required) mods.push('required');
  if (p.rangeIncludes && p.rangeIncludes.startsWith('xsd:')) mods.push(p.rangeIncludes.slice(4));
  return mods.length ? `${p.label} (${mods.join(', ')})` : p.label;
}

function diagramBlock(sourceModel, pageName, pageIndex) {
  const model = cloneModel(sourceModel);
  autoLayout(model);

  let counter = 0;
  const nextId = () => `c${counter += 1}`;
  const cells = [];
  const domainCellId = new Map();
  const classCellId = new Map();
  const domainById = new Map(model.domains.map((d) => [d.id, d]));

  const attrs = (o) => Object.entries(o).map(([k, v]) => `${k}="${escapeXml(v)}"`).join(' ');
  const vertex = (a, g) => {
    const id = nextId();
    cells.push(
      `        <mxCell id="${id}" ${attrs(a)} vertex="1">\n` +
      `          <mxGeometry x="${Math.round(g.x)}" y="${Math.round(g.y)}" width="${Math.round(g.width)}" height="${Math.round(g.height)}" as="geometry" />\n` +
      '        </mxCell>',
    );
    return id;
  };
  const edge = (a, points = '') => {
    const id = nextId();
    cells.push(
      `        <mxCell id="${id}" ${attrs(a)} edge="1">\n` +
      `          <mxGeometry relative="1" as="geometry">${points}</mxGeometry>\n` +
      '        </mxCell>',
    );
    return id;
  };

  // Children are stored relative to their container.
  const domainOrigin = (domainId) => {  // a class sits inside its domain, so its position is stored relative to it
    const d = domainId && domainById.get(domainId);
    return d && d.layout ? { x: d.layout.x, y: d.layout.y } : { x: 0, y: 0 };
  };

  for (const d of model.domains) {
    const id = vertex(
      { value: `${d.label}\n${d.prefix} ${d.namespace || ''}`, style: SWIMLANE_STYLE + fillStyle(d.color), parent: '1' },
      { x: d.layout.x, y: d.layout.y, width: d.layout.width, height: d.layout.height },
    );
    domainCellId.set(d.id, id);
  }

  for (const cls of model.classes) {
    const parentCell = cls.domainId && domainCellId.has(cls.domainId) ? domainCellId.get(cls.domainId) : '1';
    const o = parentCell === '1' ? { x: 0, y: 0 } : domainOrigin(cls.domainId);
    const width = cls.layout.width || CLASS_W;
    const style = CLASS_STYLE + fillStyle(cls.color) + (cls.dashed ? 'dashed=1;' : '');
    const id = vertex(
      { value: cls.label, style, parent: parentCell },
      { x: cls.layout.x - o.x, y: cls.layout.y - o.y, width, height: classHeight(model, cls) },
    );
    classCellId.set(cls.iri, id);
    let rowY = HEADER_H;
    for (const p of attributesOf(model, cls.iri)) {
      const wrapperId = vertex({ style: ROW_WRAPPER_STYLE, parent: id }, { x: 0, y: rowY, width, height: ROW_H });
      vertex({ value: fieldValue(p), style: ROW_TEXT_STYLE, parent: wrapperId }, { x: 0, y: 0, width, height: ROW_H });
      rowY += ROW_H;
    }
  }

  for (const cls of model.classes) {
    for (const parentIri of cls.subClassOf || []) {
      const targetId = classCellId.get(parentIri);
      const sourceId = classCellId.get(cls.iri);
      if (!targetId || !sourceId) continue; // parent is a synthesized Thing IRI, not a real class
      const s = cls.subStyle || {};
      const edgeId = edge({
        style: lineStyleString({ routing: s.routing, color: s.color, open: true }),
        parent: '1', source: sourceId, target: targetId,
      });
      // The word on the line makes the hierarchy readable to someone new to the notation;
      // reading the drawing back treats it as the subclass link, not a property.
      cells.push(
        `        <mxCell id="${nextId()}" value="subClassOf" style="${EDGE_LABEL_STYLE}" vertex="1" connectable="0" parent="${edgeId}">\n` +
        '          <mxGeometry relative="1" as="geometry"><mxPoint as="offset" /></mxGeometry>\n' +
        '        </mxCell>',
      );
    }
  }

  model.objectProperties.forEach((p, propIndex) => {
    const labelText = p.subPropertyOf ? `${p.label}<br>subPropertyOf ${p.subPropertyOf}` : p.label;
    const s = p.style || {};
    const style = lineStyleString({ routing: s.routing, color: s.color, dashed: p.dashed });
    for (const [domainIri, rangeIri] of edgePairs(p)) {
      const sourceId = domainIri && classCellId.get(domainIri);
      const targetId = rangeIri && classCellId.get(rangeIri);
      const a = { style, parent: '1' };
      let points = '';
      if (sourceId) a.source = sourceId;
      else {
        const pt = looseEndPoint(model, p, 'start', propIndex);
        points += `<mxPoint x="${Math.round(pt.x)}" y="${Math.round(pt.y)}" as="sourcePoint" />`;
      }
      if (targetId) a.target = targetId;
      else {
        const pt = looseEndPoint(model, p, 'end', propIndex);
        points += `<mxPoint x="${Math.round(pt.x)}" y="${Math.round(pt.y)}" as="targetPoint" />`;
      }
      const edgeId = edge(a, points);
      cells.push(
        `        <mxCell id="${nextId()}" value="${escapeXml(labelText)}" style="${EDGE_LABEL_STYLE}" vertex="1" connectable="0" parent="${edgeId}">\n` +
        '          <mxGeometry relative="1" as="geometry"><mxPoint as="offset" /></mxGeometry>\n' +
        '        </mxCell>',
      );
    }
  });

  return `  <diagram id="amped3-page-${pageIndex + 1}" name="${escapeXml(pageName)}">
    <mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="850" pageHeight="1100" math="0" shadow="0">
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />
${cells.join('\n')}
      </root>
    </mxGraphModel>
  </diagram>`;
}

// One page per entry: [{ name, model }].
export function generateDrawioPages(pages) {
  const blocks = pages.map((pg, i) => diagramBlock(pg.model, pg.name, i));
  return `<mxfile host="Amped3" compressed="false" version="1.0" type="device">\n${blocks.join('\n')}\n</mxfile>\n`;
}

export function generateDrawio(model, pageName = 'Model') {
  return generateDrawioPages([{ name: pageName, model }]);
}

