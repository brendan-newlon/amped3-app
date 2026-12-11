// Zero-dependency build: concatenates src/core/*.mjs + src/ui/*.mjs (stripping import/export
// keywords, in dependency order) and src/**/*.css into src/index.template.html, writing the
// single distributable amped3.html at the project root. Run with: node build.mjs
//
// Gotcha (cost real debugging time — see docs/FUNCTION-MAP.md): every top-level const/
// function/let name across ALL of src/core/*.mjs and src/ui/*.mjs shares ONE script scope
// after stripping — there's no module isolation left post-build. A name reused across two
// files (e.g. a helper called FIXED_PREFIXES in two modules) throws a silent-until-runtime
// "already declared" SyntaxError in the browser with no build-time warning. Keep top-level
// names unique project-wide, not just per-file.

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

function findFiles(dir, ext) {
  let results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) results = results.concat(findFiles(full, ext));
    else if (full.endsWith(ext)) results.push(full);
  }
  return results;
}

function stripModuleSyntax(code) {
  return code
    // Spans multi-line `import { a, b } from '...';` too — [^;] matches newlines, so this
    // reaches the statement's terminating ';' regardless of how many lines it's wrapped over.
    .replace(/^import\s[^;]*;/gm, '')
    .replace(/^export\s+(default\s+)?/gm, '');
}

// Dependency order matters: each file must only reference symbols already defined by an
// earlier file in this list, since after stripping there's no module resolution left — it's
// all one script scope. See docs/FUNCTION-MAP.md for what each module exports.
const CORE_ORDER = [
  'src/core/model.mjs',
  'src/core/layout.mjs',
  'src/core/model-ops.mjs',
  'src/core/drawio-xml.mjs',
  'src/core/drawio-parser.mjs',
  'src/core/drawio-generator.mjs',
  'src/core/drawio-codec.mjs',
  'src/core/position-graph.mjs',
  'src/core/ports.mjs',
  'src/core/tidy-layout.mjs',
  'src/core/find-text.mjs',
  'src/core/trig-generator.mjs',
  'src/core/shacl-generator.mjs',
  'src/core/trig-parser.mjs',
  'src/core/sparql-generator.mjs',
  'src/core/dictionary.mjs',
  'src/core/dictionary-import.mjs',
  'src/core/vocab.mjs',
  'src/core/dictionary-edit.mjs',
  'src/core/turtle-highlight.mjs',
  'src/core/ontology-complete.mjs',
  'src/core/validate.mjs',
  'src/core/mermaid-generator.mjs',
  'src/core/stardog.mjs',
  'src/core/markdown-doc.mjs',
  'src/core/connection-profiles.mjs',
  'src/core/edge-route.mjs',
  'src/core/zip.mjs',
  'src/core/blank-model.mjs',
  'src/core/project.mjs',
];
const UI_ORDER = [
  'src/ui/menu.mjs',
  'src/ui/suggest.mjs',
  'src/ui/code-editor.mjs',
  'src/ui/stardog-dialog.mjs',
  'src/ui/diagram-view.mjs',
  'src/ui/dictionary-view.mjs',
  'src/ui/app.mjs',
];

const modulePaths = [...CORE_ORDER, ...UI_ORDER].map((p) => join(root, p));
// Every top-level name must be unique across all modules (one shared script scope after stripping).
{
  const seen = new Map();
  const dupes = [];
  for (const p of modulePaths) {
    const code = readFileSync(p, 'utf8');
    for (const m of code.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      const name = m[1];
      if (seen.has(name) && seen.get(name) !== p) dupes.push(`${name} (${seen.get(name)} and ${p})`);
      else seen.set(name, p);
    }
  }
  if (dupes.length) { console.error(`Duplicate top-level names:\n  ${dupes.join('\n  ')}`); process.exit(1); }
}
const script = modulePaths.map((p) => stripModuleSyntax(readFileSync(p, 'utf8'))).join('\n\n');

const cssFiles = findFiles(join(root, 'src'), '.css');
const css = cssFiles.map((p) => readFileSync(p, 'utf8')).join('\n\n');

let template = readFileSync(join(root, 'src/index.template.html'), 'utf8');
template = template.replace('/*BUILD:STYLE*/', () => css);
template = template.replace('/*BUILD:SCRIPT*/', () => script);

writeFileSync(join(root, 'amped3.html'), template);
console.log(`Built amped3.html (${modulePaths.length} modules, ${cssFiles.length} css file(s))`);
