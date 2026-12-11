# Amped 3

A tool for multi-domain ontology modeling, in a single HTML file. Draw domains, classes,
attributes and relationships on a diagram, or edit the data dictionary, or edit the ontology
text — the other views update immediately. It produces:

- a data dictionary (CSV)
- a TriG ontology, in OWL or SHACL style
- a SPARQL `INSERT DATA` statement
- a draw.io-compatible diagram, also exportable as Mermaid and Markdown

It can also read an ontology from, or send one to, a Stardog database. It works offline: no
server and nothing to install. Open `amped3.html` in a browser.

**Try it online:** the published page is served from this repository with GitHub Pages.
Connecting to a database from the online copy needs the database to be reachable over HTTPS
(browsers block a secure page from calling a plain `http://` address) and to allow
cross-origin requests. For a database that is not, download `amped3.html` and open it from
your computer instead.

## Running and developing

`amped3.html` is generated. The source is a set of small ES modules under `src/`, built into
the single file with:

```
node build.mjs
```

Tests, and a one-command check (tests, rebuild, page script valid):

```
node tests/run-tests.mjs
node scripts/check.mjs
```

There are no dependencies to install; a recent Node is enough.

- `src/core/` — pure logic (model, draw.io and TriG parsers and generators, layout, the
  database layer). Importable from Node and covered by the tests.
- `src/ui/` — the browser interface.
- `docs/AMPED3-ARCHITECTURE.md` — design notes. `docs/FUNCTION-MAP.md` — where things live.
  `docs/AMPED2-REFERENCE.md` — the conventions of the earlier R Shiny version that Amped 3
  keeps for diagrams and outputs.

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
