# Amped 2 — architecture reference

Distilled from reading the R source directly (`app.R`, `R/read_drawio.R`,
`R/encode_decode_drawio.R`, `R/data_dictionary_to_trig.R`, `R/trig_to_insert.R`,
`R/drawio_pages.R`, `R/convenience_functions.R`, `www/edit_drawio.js`, `www/blank_model.drawio`,
skimmed `R/ttl_to_mx.R` / `R/mx_make_doc.R` / `R/ttl_clean.R`).
This doc is the map — read this before
re-reading that source.

## What it is

An R Shiny app for multi-domain ontology modeling. The user draws classes, properties, and
relationships as a **draw.io (diagrams.net) diagram** using a specific visual convention; the app
interprets that diagram and generates: a data dictionary (CSV), an RDF ontology (TriG), and a
SPARQL `INSERT DATA` statement to load that ontology into a triplestore (Stardog). It can also
(experimentally, incompletely) go the other direction: read a `.ttl` file and generate a diagram.

## Stack

- R Shiny app (`app.R`), single-page UI (`fluidPage`), no routing.
- Diagram editing is NOT reimplemented — it embeds the real draw.io editor via iframe
  (`https://embed.diagrams.net/?embed=1`) using the documented postMessage protocol: post the XML
  in, get edited XML back on save. See `www/edit_drawio.js` — `edit()` opens a full-screen iframe,
  listens for `'ready'` then posts the XML, listens for the next message as the saved XML.
- A **second**, read-only render of the current diagram uses `mxClient`/`embed_unmin.js` loaded
  locally (1.5MB vendored file) — this is the static preview shown on the page before you click
  "Edit Diagram". This is the main piece of bloat Amped 3 should NOT carry over (see Amped 3 plan).
- draw.io's own `www/compression.js` (deflate + base64, drawio's page-XML-at-rest format) is run
  through embedded V8 (R's `V8` package) to encode/decode. Modern browsers can do this natively
  with `CompressionStream`/`DecompressionStream('deflate-raw')` — no vendored JS needed.
- `xml2` for parsing, `tidyverse`/`magrittr` for the tibble pipelines that do the interpretation,
  `DT` for the data dictionary table, `shinyjs` for small DOM tweaks.

## UI structure (`app.R`)

Top row (always visible): "now showing" text (active file + page) · page selector (`selectInput`,
one draw.io "page" = one document you can flip between) · "Edit Diagram" button · "Download
Diagram" button.

Tabs:
1. **Open/New Model** — upload a `.ttl`/`.trig` (experimental reverse path) or a `.drawio` file,
   or type a name and click "Create New Diagram" (starts from the bundled blank template).
2. **Dictionary** — the interpreted model as a table (`DT::dataTableOutput`), download-as-CSV
   button above it.
3. **Ontology** — the generated TriG text (rendered as escaped HTML in a scrollable div), with
   "Download model" (.trig) and "Download SPARQL INSERT" (.rq) buttons.

State is 3 reactive values: `active_model` (current draw.io XML, uncompressed), `active_model_filename`,
and everything else (`dictionary1`, `data_dictionary`, `model_ontology`, `model_insert`) is derived
reactively from `active_model` + the selected page.

## The diagram convention — this is the part worth preserving exactly

Interpretation walks every `mxCell` on the selected `<diagram name="...">` page and classifies it
by regex on its `style` attribute (`R/read_drawio.R`, `read_drawio()`):

| `type` | style match | meaning |
|---|---|---|
| `swimlane` | `style` starts with `swimlane` | a **named-graph domain** container (or subdomain, if nested inside another swimlane) |
| `class` | style contains `shape=table` | an OWL class |
| `field` | style starts with `shape=partialRectangle` | one row/attribute inside a class table = a datatype property |
| `open_arrow` | `edgeStyle=orthogonalEdgeStyle` **and** `endArrow=block` | a drawn arrow with a solid arrowhead = object property, or `subClassOf` if unlabeled |
| `arrow` | `edgeStyle=orthogonalEdgeStyle`, no `endArrow=block` | a plain connector (not currently given ontological meaning beyond providing a label edge) |
| `edgeLabel` | style starts with `edgeLabel` | text label attached to an edge (the property name, or `subClassOf`/`<br>rdfs:subPropertyOf X`) |

**Swimlane (domain) `value` syntax**: `"DomainName\nprefix: http://namespace/uri#"` — name on the
first line, then `prefix:` and the full namespace IRI on the second line, e.g.
`"Facility\nfac: http://www.example.com/amped/facility#"`. A swimlane with no second line (no
`\n`) is a **subdomain**: a purely organizational nested container with no own IRI, whose classes
inherit the nearest ancestor swimlane's prefix. `id == "1"` (page root) is the implicit "Default
Graph" with prefix `:`.

**Class `value`**: the class name (plain text), e.g. `Workplace`. Its IRI is
`prefix + label-with-spaces-replaced-by-underscore`.

**Field row `value` syntax**: `"label (modifier, modifier, ...)"`, e.g.
`"facility id (pk, required, string)"`. Modifiers, order-independent, matched case-insensitively:
- `pk` or `fk` → `key` column (`pk` also sets `is-primary-key true`)
- `required` → `is-required true`
- one of `string|boolean|integer|double|date|datetime|day|month|year` → XSD datatype
  (`xsd:<word>`), becomes the property's `rangeIncludes`
- everything in `(...)` is stripped from the label itself

**Prefix inheritance**: every cell inherits its `prefix` from its nearest ancestor (via `parent`
chain) that has one; R does this with an iterative self-join-until-no-NAs loop. In Amped 3 this
should just be a single upward tree walk with memoization — much simpler.

**Edges → properties**:
- An `open_arrow` or plain `arrow` from class A to class B, with an attached `edgeLabel`, becomes an
  `owl:ObjectProperty` named after the label, `domainIncludes` A's IRI, `rangeIncludes` B's IRI.
- An `open_arrow` with **no** label is `rdfs:subClassOf` (B becomes A's parent class).
- An edge label containing `<br>rdfs:subPropertyOf X` (or `<br>subPropertyOf X`) sets that
  property's `subPropertyOf`.
- `dashed=1` on an edge style → `amped:is-dashed true` annotation on the resulting triple (a
  visual-only "tentative/inferred relationship" flag, not standard RDF/OWL).
- A class with no explicit `subClassOf` gets `rdfs:subClassOf <domain-prefix>:Thing` by default
  (every domain gets an implicit top-level `Thing` class, generated in the TriG step, not drawn).

> **Amped 3 differs here (2026-12-08):** a drawn line with a missing end is kept as a *loose line*
> and flagged red, rather than silently skipped; the `dashed` dictionary column was dropped.

**Known gaps in Amped 2 itself** (don't silently "fix" these into different behavior without
noting it — they're documented product limitations, not bugs to preserve accidentally):
multiple parent classes (`subClassOf`) are not properly supported (`read_drawio.R` top-of-file
comment says so explicitly); property inheritance across `subClassOf` is not implemented;
disconnected properties (a field row with no containing class?) aren't handled; the reverse
ttl→diagram path (`ttl_to_mx.R`) and SHACL export (`shacl=` flag exists in
`data_dictionary_to_trig()` but no UI wires it) are unfinished/experimental.

**Correction (2026-12-08)**: an earlier version of this note claimed the bundled template's
"has address" demo edge (plain `arrow` style, no `endArrow=block`) produces no object property.
That was wrong. `read_drawio()`'s `things` path turns every *labeled* edge, plain `arrow` or
`open_arrow`, into an object property; only the *unlabeled* `open_arrow` means `subClassOf`, and
an unlabeled plain `arrow` is ignored. Amped 3 follows that, and its fixtures keep the template's
original edge style. Same-IRI properties (the same label on several classes/edges) are merged into
one property whose `domainIncludes`/`rangeIncludes` are comma-joined lists.

**Amped 2 quirk deliberately not reproduced**: R writes `amped:key-type pk` unquoted, which is not
valid Turtle. Amped 3 writes `amped:key-type "pk"`.

## Generation (`R/data_dictionary_to_trig.R`, `R/trig_to_insert.R`)

Output is TriG: one `@prefix` per domain (`prefix <namespace> .`), plus fixed prefixes
(`rdf, rdfs, owl, xsd, so` (schema.org, used for `domainIncludes`/`rangeIncludes` — Amped's choice
instead of `rdfs:domain`/`range`, deliberately permissive/multi-valued), `vann`, `amped:` (custom
namespace for Amped-specific annotations: `amped:is-required`, `amped:is-dashed`)). Then one `GRAPH <prefix> { ... }` block per domain
(named-graph-per-domain is the point of "multi-domain" modeling), with a default (un-graphed)
block for anything with prefix `:`. Inside each graph: one `owl:Ontology` resource for the domain
itself (carries `vann:preferredNamespacePrefix`), then one resource per class/property with
`rdfs:label`, `rdfs:subClassOf`/`subPropertyOf`, `so:domainIncludes`/`rangeIncludes`, and the
`amped:` annotations, each terminated `.` and each graph closed with `}`.

`trig_to_insert()` is a light text transform of the same TriG: strip `@prefix` lines out into bare
`prefix` lines (SPARQL update syntax), turn `foo: {` into `GRAPH foo: {`, drop the default graph's
bare `{`/`}` (SPARQL `INSERT DATA` doesn't wrap the default graph in a block), and wrap everything
in `INSERT DATA { ... }`.

## Files worth knowing about, not otherwise covered above

- `R/drawio_pages.R` — lists page names on a `.drawio` file (one XML `<diagram name="...">` per
  page); this is what populates the page selector.
- `R/encode_decode_drawio.R` — draw.io's at-rest page format is deflate + base64 + URI-encoded per
  `<diagram>` element, `compressed="true|false"` attribute on `<mxfile>` tracks whether pages are
  currently encoded. `is_valid_drawio()`/`is_compressed_drawio()` are simple regex sniffs.
- `www/blank_model.drawio` — the bundled starter template; a good fixture to hand-translate into a
  known-good test case for Amped 3's parser (one domain "Facility", one class "Workplace", two
  field rows including a `pk, required, string` one — verifies prefix/type/key/required/datatype
  parsing in one small fixture).
