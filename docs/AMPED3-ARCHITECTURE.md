# Amped 3 — architecture & plan

This is the living design doc for Amped 3 itself (as opposed to
[AMPED2-REFERENCE.md](AMPED2-REFERENCE.md), which documents the R app being rebuilt). Read this
before making any structural decision about the Model, the sync engine, or the Stardog
connection. Decisions below marked **(confirmed)** were explicitly chosen by the user; decisions
marked **(default)** were made as project defaults and are
mentioned, not asked about — reversible if wrong.

## Core principle: one Model, N synchronized views

Amped 2 was one-directional: drawio → dictionary → TriG. Amped 3 must be **omnidirectional**: the
Diagram, the Table, and the TriG text are three live views of one underlying artifact, editable in
any of the three, with edits in any one immediately reflected in the other two.

The way to build this without an N² web of pairwise converters is a **single normalized in-memory
Model** that every view both renders from and writes back to:

```
Model = {
  domains: [ { prefix, namespace, label, layout: {x,y,w,h} } ],
  classes: [ { iri, prefix, label, domainId, subClassOf: [iri...], layout: {x,y,w,h} } ],
  datatypeProperties: [ { iri, prefix, label, domainIncludes: iri, rangeIncludes: xsdType,
                           required: bool, dashed: bool } ],
  objectProperties: [ { iri, prefix, label, domainIncludes: iri, rangeIncludes: iri,
                         subPropertyOf: iri|null, dashed: bool, ruleId: iri|null } ],
  rules: [ { iri, label, description, ifPattern: text, thenPattern: text } ],
}
```

(`layout` fields are new — Amped 2's Model equivalent, the "things" tibble, had no concept of
diagram position because the diagram was the only editable-and-authoritative surface. Now that
Table and TriG edits can also create/move elements, layout has to live in the Model so the diagram
doesn't get blindly re-laid-out on every unrelated edit.)

Each view is a **projector + editor** pair:

| View | Model → View (projector) | View → Model (editor) |
|---|---|---|
| Table | direct render, already structured | direct write, already structured — no parsing needed |
| Diagram | generate drawio XML (mx_make_doc-equivalent; grid layout for *new* elements only, respect existing `layout` for everything else) | parse drawio XML (read_drawio-equivalent, per AMPED2-REFERENCE.md) on every save-from-editor event; full re-derive of touched elements |
| TriG | generate TriG text (data_dictionary_to_trig-equivalent, extended for rules → `stardog:Rule`) | **parse** TriG text back into the Model — new work, no Amped 2 equivalent existed for this direction |

**Edit flow, always**: edit arrives in one view → that view's editor normalizes it into a Model
patch → apply patch to Model → regenerate the *other* views from the new Model. Never diff two
non-Model formats against each other directly.

### Sub-decisions (defaults, not asked about)

- **TriG editing applies on blur / explicit "Apply" action, not per-keystroke.** Reparsing
  Turtle-family syntax on every keystroke means constantly treating normal mid-edit text as a
  parse error. Show inline "couldn't parse line N" feedback on Apply, don't try to live-validate
  while typing.
- **The TriG parser is scoped, not a full arbitrary-Turtle implementation.** It must round-trip
  what Amped 3's own generator produces, plus reasonable hand edits (add/remove a triple, change a
  literal, add a new resource following the existing pattern). It does not need to support
  arbitrary exotic Turtle a user might paste from somewhere else — fail with a clear line-numbered
  error rather than silently mis-parsing.
- **Renaming a class/property label cascades.** Since IRI = `prefix + label`, renaming in the
  Table view is treated as a rename operation that updates every `domainIncludes`/
  `rangeIncludes`/`subClassOf`/`subPropertyOf` reference to the old IRI — not a delete+recreate,
  which would orphan references and lose the diagram box's identity/position.
- **New elements from a non-diagram edit get placed in an open grid slot in their domain's
  swimlane**, not triggered a full diagram re-layout. Manual diagram arrangement is a real editing
  investment and shouldn't be destroyed by an unrelated Table edit.

## Rules — dedicated tab + diagram markers **(confirmed)**

A fourth tab, **Rules**, alongside Model/Table/Ontology: a structured list, one rule per row/card
— `label`, free-text `description`, and `ifPattern`/`thenPattern` edited as text (SPARQL-pattern-
style, matching how Stardog rules are actually authored). This is the *only* place rule logic
itself is edited — rule bodies are inherently textual/logical and don't have a natural
boxes-and-arrows form the way classes/properties do.

Sync to TriG: each rule becomes a `stardog:Rule` resource (need to confirm exact Stardog rule
vocabulary/serialization convention against real Stardog docs when implementing this tab — not
yet verified in this planning pass).

Diagram tie-in: extend Amped 2's existing `dashed=1` edge convention. An object property that's
`ruleId`-linked (i.e., derived by a rule rather than just drawn as a direct relationship) renders
as a dashed arrow in the diagram, same visual language Amped 2 already used for "tentative"
relationships. Clicking/selecting that arrow surfaces (read-only link, not inline editing) which
rule backs it and jumps to it in the Rules tab. This is additive to an existing convention, not a
new one invented from scratch.

## Stardog connection — read + write-back **(confirmed)**

Full detail from reading `query_plan_IDE`'s connection layer directly (not re-summarized from
memory — re-read that project's `request()`/`requestDetailed()`/`authHeaders()`/`pathTemplate()`
functions and the YAML-import pipeline when implementing this, they're portable nearly verbatim):

- **No backend/proxy** — direct browser `fetch()` calls from Amped 3's own origin to the Stardog
  base URL. Requires the target Stardog to have CORS enabled; surface a clear diagnostic (borrow
  `classifyConnectionFailure`'s pattern) rather than a bare fetch error when it isn't.
- **Three auth modes**, all in one `authHeaders()`-equivalent function: `basic` (base64
  user:pass), `jwt` (static pasted bearer token), `sso` (OAuth2 device-code flow against a
  configurable OIDC provider — this one's the most involved to port, consider deferring it behind
  basic/JWT for the very first connection-capable milestone and adding SSO once the simpler paths
  work).
- **Connection config via imported YAML, not `localStorage`.** Matches Amped 3's existing
  file-based ethos (open/save diagrams, dictionaries, TriG) — a connection profile is just another
  file the user opens. Reuse `query_plan_IDE`'s hand-rolled minimal YAML parser rather than pulling
  in a YAML library.
- **v1 scope is read + write-back**: browse databases/virtual graphs, pull an existing model's
  triples in as a starting Model (import path — this needs new logic: SPARQL-query-the-schema →
  Model, roughly the inverse of TriG-text → Model, but querying live data instead of parsing a
  static file), *and* push an edited Model to Stardog directly (`POST /{database}/update` with a
  SPARQL `INSERT DATA`/graph-replace body — reuse the existing `trig_to_insert`-equivalent
  generator, just send it over HTTP instead of only offering it as a download).
- Endpoints/paths needed (from the reference doc's endpoint table): `/admin/databases` (list),
  `/{database}/query` (pull existing model triples), `/{database}/update` (write back),
  `/{database}/{virtualGraph}/mappingsString/SMS` (only if the mapping-coverage idea below gets
  built).

## Mapping / "coverage" idea — brainstormed, not committed

`.stardogdesigner`'s mapping format (CSV-column → property-IRI, tied to an uploaded file resource)
and `query_plan_IDE`'s Query Source Map (SPARQL-query → SQL-source provenance, built from parsing
SMS2 mapping text + optionally a live query plan) are **structurally unrelated** — Amped 3 building
"a mapping feature" doesn't mean one thing shared by both.

What's actually reusable from QSM isn't a mapping editor, it's the underlying machinery: an
ontology hierarchy parser (subclass/subproperty expansion), a "struct key" identity-matching
technique, and a predicted-vs-actual (static-model vs. live-Stardog) reconciliation pattern. The
concrete idea worth keeping on the backlog: a **coverage indicator** — once live Stardog
connectivity exists, pull each class/property's backing virtual-graph mappings
(`mappingsString/SMS` endpoint) and flag in the Table/Diagram views which model elements already
have a live mapping in Stardog vs. which don't yet. Not scoped into any phase below yet — revisit
once live connectivity (Phase 4) is working and there's a concrete need.

## Diagram editor — native, offline **(confirmed 2026-12-08, supersedes the staged draw.io embed)**

The Diagram tab is a purpose-built SVG editor (`src/ui/diagram-view.mjs`) over the Model, not an
embedded draw.io. The embed was tried first (Phase A) and dropped: it needed the internet, and the
full draw.io toolset (hundreds of shapes, styling panes) was far more than this app uses. The editor
offers only domains (swimlanes), classes (tables with attribute rows) and lines (relationships,
subclass), with right-click menus for colour, line shape (rectangular / curved / straight),
reverse direction, add/delete attribute. Zero network requests; verified with a resource check.

- draw.io is now an **import/export file format only** (`drawio-parser.mjs`/`drawio-generator.mjs`),
  so diagrams still open in a real draw.io editor and existing Amped 2 diagrams still load. Shapes
  Amped doesn't use are not read and are not preserved on re-export.
- No draw.io code is vendored, so no Apache-2.0 redistribution obligations from draw.io arise. The
  About text carries the draw.io trademark / "not affiliated" note.
- Positions live in the Model as absolute page coordinates; a class belongs to the domain whose
  box contains its centre, so moving a class across a boundary re-prefixes it (with Undo).
- A relationship whose end is not on a class is a **loose line**: it stays in the Model
  (`looseStart`/`looseEnd`), is drawn red, and gets a red ring on the free end when that end is
  within 34 px of a class (looks connected, isn't). It also shows in the problems chip.

## Model style: OWL or SHACL **(confirmed 2026-12-08)**

A project-level toggle (hero bar) picks how the Ontology tab expresses the same Model.
OWL (default): `so:domainIncludes`/`so:rangeIncludes`. SHACL: classes are `sh:NodeShape`, attributes
and relationships are named property shapes with `sh:path`, `sh:datatype`/`sh:class`,
`sh:minCount 1` (required), `sh:maxCount 1` (primary key). Declarations are kept so the file also
reads as plain OWL. Pasting or opening text in the other style switches the toggle; Model content
is identical either way (`shacl-generator.mjs`, `trig-parser.mjs`).

## Editing contract: every view edits the one Model

Diagram, Dictionary and Ontology text all call the same pure operations in `model-ops.mjs` through
`commit()`, which snapshots for undo and re-renders every view. Protections: names are validated
(letters/digits/space/`_ - .`), a rename repoints every reference, a bad reference typed in the
Dictionary is refused with a message instead of applied, subclass loops are refused, deleting a
class leaves loose lines rather than dangling IRIs, and text that doesn't parse is rejected with a
line number while the Model is left unchanged. Positions and styling survive text edits
(`carryOverLayout`).

## Projects, files and publishing

A project is several diagram pages (tabs), each with its own Model, plus the style toggle. One file
selector opens a .zip project, .drawio, .trig/.ttl, or a dictionary .csv; "Download all as a zip"
writes every artifact.

## `.stardogdesigner` (Designer) export — future phase, not now

Per Designer_Decoder's own research notes: the encode/decode/apply primitives needed to drive a
`.stardogdesigner` file from a simple class/property model already exist there
(`applyClassToProject`, `applyDatatypePropertyToProject`, etc.) and are close to directly reusable.
Two real caveats to respect whenever this phase is picked up: the from-scratch (empty-project)
path has **never been confirmed to open in real Stardog Designer**, and the newer binary "STAR"
format was reverse-engineered without an official spec — validate against a real Designer install
before relying on either. This is export-only sync (Amped 3 never renders/edits `.stardogdesigner`
itself — Designer owns that view); Amped keeps it in sync only at export time, per the user's
framing.

## Phased build roadmap

1. **Core sync engine**: Model schema, Table view (render + edit), TriG generation + the new TriG
   parser, Diagram generation (native editor, see above) + the existing parser logic ported
   from Amped 2's convention. Round-trip all three for the `blank_model.drawio`-equivalent fixture.
2. **Parity downloads**: CSV dictionary, .trig, SPARQL `INSERT DATA` (Amped 2 parity).
3. **Rules tab** + dashed-edge diagram markers + TriG `stardog:Rule` sync.
4. **Stardog live connection**: basic+JWT auth first, browse/import, write-back. SSO device-flow
   can trail behind if it adds significant complexity.
5. ~~draw.io offline vendoring~~ — replaced by the native offline editor (done).
6. Backlog, not scheduled: `.stardogdesigner` export, mapping-coverage indicator,
   SSO auth (if deferred out of phase 4).
