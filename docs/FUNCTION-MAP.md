# Amped 3 — function map

Where things live and how they're wired, so a future session doesn't have to grep-and-read
`src/` cold to reconstruct context. Update this in the same session as any new module or
non-trivial change.

**Build rule that shapes every module**: `build.mjs` strips `import`/`export` lines and
concatenates all modules into ONE script scope, so a top-level name may exist only once across the
whole project. The build fails with a list of duplicates. Order is `CORE_ORDER` then `UI_ORDER`
inside `build.mjs`; a new module must be added there.

## Model and what it stores (src/core/model.mjs)

`{ domains, classes, datatypeProperties, objectProperties, rules }`. Beyond the identity fields in
AMPED3-ARCHITECTURE.md the Model now also carries everything the diagram needs, so the diagram is
a pure projection and nothing is lost when another view re-renders:

- positions: absolute page coordinates `layout:{x,y,width[,height]}` on domains and classes
  (null until `autoLayout` places them);
- looks: `color` on domains/classes, `style:{routing:'straight'|'curved'|undefined,color}` on
  object properties, `subStyle` on a class (its subclass lines; moves with the line when reversed),
  `dashed`;
- loose line ends: `looseStart`/`looseEnd` `{x,y}` on an object property whose `domainIncludes` /
  `rangeIncludes` is missing (a line drawn but not attached on that side). Never silently dropped.

Functions: `createModel`, lookups (`findDomainByPrefix`, `findClass`, `findProperty`, `findItem`),
`iriFor(prefix,label)` (the only place IRIs are built: spaces → `_`), `iriList`/`appendIri`
(domain/range hold one IRI or `"a, b"`), `repointReferences(model, old, new)`, `renameLabel`
(rename cascade: own iri/label, then every reference), `labelProblem`/`renameProblem` (letters,
digits, space, `_ - .` only; returns a message), `uniqueLabel`, `uid`, `cloneModel`.

## Pure editing operations (src/core/model-ops.mjs)

One function per thing a user can do, shared by the diagram, dictionary and ontology views.
Mutate the Model passed in; return the created item, nothing, or a problem string (never throw
for a user mistake). Views call them inside `commit(label, fn)` in `src/ui/app.mjs`, which
snapshots for undo.

- Domains: `createDomain` (prefix/namespace made up from the name; a domain still carrying the
  made-up prefix and namespace follows a rename, a customised one doesn't), `setDomainInfo`
  (label/prefix/namespace with validation; prefix change cascades through every IRI),
  `translateDomain`, `deleteDomain`.
- Classes: `createClass`, `setClassDomain` (re-prefixes the class, its attributes and
  relationships), `deleteClass` (relationships it anchored become loose lines).
- Subclass lines: `addSubclass` (refuses loops and self), `removeSubclass`, `reverseSubclass`.
- Attributes (rows): `addAttribute`, `removeAttribute` (a row shared with another class stays on
  that class), `moveAttribute`, `setDomainsOf`, `reprefixProperty`.
- Relationships: `createRelationship`, `attachLineEnd`/`detachLineEnd`/`moveLooseEnd`,
  `reverseLine`, `deleteLine`, `setPairs`, `setItemStyle`, `countDependents`, `syncMembership`.
- Membership by position: a class's domain is the domain whose box contains the class centre
  (`domainAt` in layout.mjs). Dragging a class across a boundary calls `setClassDomain`, shows a
  toast with Undo.

## src/core/layout.mjs

Size constants (`CLASS_W`, `HEADER_H`, `ROW_H`, `DOMAIN_HEADER`, …), `classHeight`, `classRect`,
`domainRect`, `attributesOf`, `descendantDomainIds`, `domainAt`, `edgePairs` (one (source, target)
pair per drawn line; null end = loose), `looseEndPoint`, `autoLayout(model)` (places only items with
no layout and grows domains to fit; never moves a placed item; counts attribute rows once so it is
linear), `carryOverLayout(oldModel, newModel)` (when a text edit replaces the Model, keep layout,
colours and line styles).

## src/core/ports.mjs, tidy-layout.mjs, find-text.mjs, position-graph.mjs

- `ports.mjs` — `allocatePorts(edges, rects)`: where each line end meets a class. Each end gets its own point
  along its side (ordered by where the other end is) while the side has room (`PORT_SLOT` px per point); on a
  crowded side, lines meaning the same thing at the same end (all subclass heads, all relationship heads, all
  starts...) merge into one shared point, largest family first; different meanings never share; locked ends
  (`style.locks[idx]` on a relationship, `subStyle.locks[parentIri]` on a subclass line, `{side, t}`) keep their
  spot. Right-click a line → Lock/Unlock the source or target point. Locks are view-only: they are not
  written to the ontology text or the draw.io file.
- `tidy-layout.mjs` — `tidyLayout(model)`: the diagram's Tidy button. Rows per domain (parent above child),
  most-connected domains side by side, shelf-packed.
- `find-text.mjs` — `matchesFind`, `findRanges`, `normalizeFind`, `stepMatch`: the Find box (diagram emphasizes
  anything drawn: domain name/prefix/namespace, class names, attribute names and types, relationship and
  subClassOf labels; dictionary filters and marks every column, IRIs included; ontology text highlights).
  The header has previous/next buttons (Enter / Shift+Enter) and shows "n of m"; each view exposes
  `setFind`, `findCount`, `findIndex`, `findNext(dir)`.
- `connection-profiles.mjs` also exports `CONNECTION_TEMPLATE`: the sample file behind "Download a template" in the Connection dialog.
- `position-graph.mjs` — the `amped:diagram_position_metadata` graph (label "Amped Diagram Position"):
  `amped:diagram_x_position` / `_y_position` / `_width` / `_height` per domain (by prefix) and class (by IRI).
  `positionGraphText(model)`, `extractPositions(text)`, `applyPositions(model, map)`; the parser reads it back
  and it is never mistaken for a domain.

## src/core/edge-route.mjs

`routeLine(...)` → polyline points for orthogonal / curved / straight lines, fan-out offsets for
parallel lines, self-loops, loose ends; `routePorts(start, end, routing)` routes between two allocated ports
(any side to any side, no doubling back); `arrowHead` (polygon points); `distanceToRect`. Pure, so
the diagram only draws what it returns. Red ring rule (in diagram-view): a free end within 34 px
of any class rectangle gets a red ring; every loose line is drawn red.

## draw.io file format (import/export only; no draw.io code or network is used)

- `drawio-xml.mjs` — dependency-free flat mxCell scan: `escapeXml`/`unescapeXml`,
  `extractDiagramPage`, `listPageNames`, `extractMxCells` (`{id,style,value,parent,source,target,
  geometry,edge,sourcePoint,targetPoint}`). Relies on draw.io never nesting `<mxCell>`.
  Beware python/bash heredocs when editing the `\b` regexes here (a literal backspace once crept in).
- `drawio-parser.mjs` — `parseDrawio(xml, pageName)`, `parseDrawioPages(xml)`. Converts relative
  geometry to absolute, reads `fillColor`/`strokeColor`, `curved=1`, `amped_routing=straight`,
  loose edge ends from `mxPoint`, labels on the edge or in a child `edgeLabel`. Classification
  order matters (`classifyType`): swimlane → edgeLabel → class (`shape=table`) → open_arrow
  (`edgeStyle=orthogonalEdgeStyle` and `endArrow=block`) → field (`shape=partialRectangle`) →
  arrow. A labeled edge (either kind) is an object property; an unlabeled open arrow is
  `subClassOf`. Same-IRI properties merge (`appendIri`). Pitfalls: table rows are two nested cells
  (read the label from the wrapper's child); an object property's prefix follows its SOURCE
  class's domain, not the edge's own parent. Non-Amped shapes are not read and not preserved.
- `drawio-generator.mjs` — `generateDrawioPages(pages)`, `generateDrawio(model, name)`; clones the
  Model, runs `autoLayout`, emits `edge="1"` with `relative="1"` geometry, loose points, colours
  and routing. List-aware (a multi-class property is a row on each class; multi-pair lines draw one
  edge per pair).
- `drawio-codec.mjs` — compressed-page format via native `CompressionStream` /
  `DecompressionStream('deflate-raw')`: `isCompressedDrawio`, `expandDrawio`, `encode/decodeDiagramContent`.

## Ontology text

- `trig-generator.mjs` — `modelToTrig(model)`; exports `FIXED_PREFIXES`, `escapeLiteral`,
  `resourceBlock`, `byPrefix` for the SHACL writer. Explicit `GRAPH <prefix> { }` blocks; the
  default graph never gets a `Thing` parent. Keys are not part of the Model (no key column, no `amped:key-type`); an
  `FK`/`PK` marker in an old diagram label is read past and dropped. Ends with the position graph (below).
- `shacl-generator.mjs` — `modelToShacl(model)`, `SHACL_NS`. Classes are `a sh:NodeShape, rdfs:Class`;
  named property shapes carry `sh:path`, `sh:datatype`/`sh:class`, `sh:minCount 1` (required),
  declarations stay as
  `owl:DatatypeProperty`/`owl:ObjectProperty`. Shape names for default-prefix properties have no `___`.
- `trig-parser.mjs` — `parseTrig(text)`, `isShaclTrig(text)`. Reads Amped's own output (OWL or
  SHACL, auto-detected) plus hand edits; NOT a general Turtle parser (plain Turtle without
  `GRAPH` blocks is refused with a line-numbered message). Quote-aware `;`/`,` splitting, multi-type
  heads. The per-domain `Thing` stanza is generator-owned and never stored.
- `sparql-generator.mjs` — `trigToInsert(trig)`.
- `dictionary.mjs` — `modelToDictionary`, `dictionaryToCsv`, `DICTIONARY_COLUMNS` (no `dashed`).
- `dictionary-import.mjs` — `parseCsv`, `isDictionaryCsv`, `dictionaryCsvToModel`.
- `validate.mjs` — `validateModel(model)` → `[{severity, message, target}]` for the problems chip.

## Projects and files

- `project.mjs` — a project is `{name, pages:[{id,name,model}], style}`; `createPage`,
  `blankProject`, `modelToText(model, style)`, `projectFiles`, `projectZip`, `openProjectFile`
  (zip / drawio / trig / ttl / csv), `replacePageModel`, `cloneProject`, `MODEL_STYLES`.
- `zip.mjs` — `crc32`, `createZip` (stored, uncompressed), `readZip` (stored + deflate).
- `blank-model.mjs` — the starter model: Amped 2's own template (Facility, Geo, Employee with a
  subclass chain Manager → Full Time Employee → Employee, and a Person class outside every domain); `blankModel()`, `blankDrawio()`.

## Editing aids, vocabularies, export, Stardog

- `vocab.mjs` — the built-in vocabularies (owl, rdfs, rdf, xsd, sh, vann, so, amped) with a
  one-line description per term; used by type-ahead.
- `dictionary-edit.mjs` — `planCellEdit(model, row, column, text)` → `{ok, label, apply}` or
  `{ok:false, problem, suggestions, actions}`; `renameClassIri`, `convertPropertyType`,
  `cellOptions`, `EDITABLE_COLUMNS`. The dictionary view only displays what this decides.
- `ontology-complete.mjs` — `completionsAt(text, caret, model, {force})` (position decides what is
  offered: prefixes, terms, classes, properties, datatypes; nothing inside strings, comments or
  IRIs), `applyCompletion` (adds the `@prefix` line for a term whose prefix is not declared yet),
  `declaredPrefixes`.
- `turtle-highlight.mjs` — `highlightTurtleLine(line, declaredPrefixes)` → HTML for one line;
  one left-to-right scan, first pattern that matches at a position wins.
- `mermaid-generator.mjs` — `modelToMermaid(model, 'class'|'er')`.
- `markdown-doc.mjs` — `modelToMarkdown(model, title)`.
- `model.mjs` `dropSubdomains(model)` — folds sub-domains from older saved sessions into the domain around them. A drawing swimlane without its own prefix is likewise folded by the parser; hierarchy is expressed with subClassOf, drawn with a "subClassOf" label that the parser reads back as the link (not a property).
- `stardog.mjs` — `createStardogClient(settings, fetch)` (`listDatabases`, `select`, `update`, `getSchemas`,
  `setSchemaEntries`; Basic or Bearer (token); timeout and cancel; plain-language errors incl. CORS),
  `fetchModelTrig(client, db, signal, {graphs})` (reads only things typed owl:Class/Property/Ontology or SHACL
  shapes, never instance data; named graphs and the default graph, or just one schema's graphs; plus the
  position graph rows for what came back), `bindingsToTrig` (compacts IRIs, keeps a graph's `vann` prefix,
  adds labels where the database has none), `planPublish(model, trigText, {replace})` → `{graphs, schemas,
  update}`: every domain, the position graph and the classes outside any domain (graph `urn:default:`, label
  "Default Graph") go to their own named graph and are registered as their own reasoning schema named by label;
  schema "Amped All Domains" (`urn:amped:all_domains`, an ontology that owl:imports them all) repeats the entry
  `name=graph` once per graph, which is how Stardog expresses a union. `parseSchemaList`/`mergeSchemas` keep
  schemas other people registered. With `replace`, only the graphs written are cleared (never the server's default graph). Verified against Stardog 12 on the test server: a sent model reads
  back with identical IRIs, labels and counts. Stardog allows any origin by default.

## src/ui (browser only; verify in the browser pane)

- `menu.mjs` — `el`, `openMenu` (items, headings, swatches, choices, compact chips), `closeMenu`,
  `showToast` (optional action), `openDialog`, `openInfoDialog`, `editInPlace`, `COLOR_CHOICES`.
- `diagram-view.mjs` — `createDiagramView({host, api})`: native SVG editor over the Model. Tools
  Select/Domain/Class/Line/Subclass (V/D/C/R/S), drag with a 4 px threshold, grid snap (Alt =
  free), pan, wheel and Ctrl+wheel zoom, Fit, resize handles only when selected, connector dots,
  "+" add-attribute, right-click menus (class, row, line, domain, canvas), double-click rename,
  line-end reattach/detach, red loose lines with rings, `focus(target)`, per-page saved view.
- `dictionary-view.mjs` — editable table: rename with cascade (reference lists validated),
  datatype select, required checkbox, delete row, add Domain/Class/Attribute/Relationship
  dialogs, sort; the header Find box filters the rows and marks the matches.
- `code-editor.mjs` — `createCodeEditor({textarea, getModel})`: the ontology text box. A transparent
  textarea over a highlighted copy that draws only the visible rows (a 6,000-line text paints in
  ~0.2 s; a plain textarea of that size already costs ~2 s per frame in the preview pane), caret
  popup via `suggest.mjs`, auto-indent, `setErrorLine`, `refresh()`.
- `suggest.mjs` — `createSuggest`: the shared type-ahead popup (auto popup never takes Enter, Tab
  accepts, Esc closes).
- `stardog-dialog.mjs` — the Connection dialog: user name + password or a token, "Import connection file"
  (same YAML the Query Workbench reads, `core/connection-profiles.mjs`), Clear credentials, pick a database, pick
  a model (any reasoning schema, "Amped All Domains" first, or everything), bring it in as a new page, or
  publish the open page (explicit confirmation; one request at a time; Cancel). Passwords and tokens live in
  page memory only; address, user name and sign-in mode are remembered in local storage.
- `app.mjs` — `appState {project, pageId, tab, dirty, undo, redo, pending, problems, …}`; `commit`
  (snapshot for undo, then `afterChange`: `autoLayout`, `validateModel`, re-render all views),
  `beginEdit`/`endEdit` around drags, `undo`/`redo` (80 snapshots), page tabs, ontology text editor
  (Apply, Discard, apply on blur, Ctrl+Enter, mode auto-switch), OWL/SHACL toggle, downloads,
  drag-and-drop + single file selector, hero menu, Export menu (draw.io, Mermaid class/ER, copy
  Mermaid, CSV, Markdown, TriG, INSERT, zip), autosave to local storage with a restore offer, About, unsaved-changes guard (`savedSnap`: the flag clears
  when undo brings the project back to what was last saved), Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z for every view,
  Ctrl+F focuses the Find box.
- `index.template.html` + `app.css` — hero bar, tabs (Open/New Model first, Diagram opens by
  default), dark theme via CSS variables.

Measured on a synthetic 150-class / 750-attribute / 200-relationship model: a full rebuild after
an edit ≈ 140 ms, diagram show 45 ms, one render 21 ms, text generation ≤ 13 ms, parse ≤ 8 ms; a
typical model ≈ 2 ms. No spinner or Cancel is needed at those sizes; revisit above ~500 classes.

## tests/run-tests.mjs, tests/fixtures.mjs

Node's `node:test` + `node:assert/strict`; run with `node tests/run-tests.mjs` or the one-line
`node scripts/check.mjs` (tests + build). Covers: draw.io parse/generate/round-trip (absolute
positions, colours, loose edges, multi-page, edge labels), TriG and SHACL generate/parse
round-trips, punctuation inside labels, SPARQL, dictionary CSV out and in, layout, every
model-op (including the regression checks for domain rename following, subclass style on
reversal, loop refusal), validation, edge routing, zip (stored + deflate), project open, layout
carry-over. **Not covered**: `src/ui/*`.
