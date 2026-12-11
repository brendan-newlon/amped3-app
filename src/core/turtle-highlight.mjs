// Syntax colouring for TriG / Turtle text, one line at a time. The line is scanned left to right
// and, at each position, the first pattern in the list that matches wins, so a `#` inside a string
// or an IRI is not a comment and a prefixed name is not mistaken for a keyword. Returns HTML (already escaped);
// each token is a <span class="tk-…">. Prefixed names are split in two (the prefix and the local
// name), and a prefix the text never declares is marked so a typo shows up at once.

const TK_PATTERNS = [
  [/"""[\s\S]*?"""|'''[\s\S]*?'''/g, 'str'],
  [/"(?:[^"\\]|\\.)*"?/g, 'str'],
  [/<[^<>\s"{}|\\^`]*>/g, 'iri'],
  [/#.*/g, 'com'],
  [/\^\^/g, 'op'],
  [/@[A-Za-z]+(?:-[A-Za-z0-9]+)*/g, 'at'],
  [/_:[A-Za-z0-9_-]+/g, 'blank'],
  [/[A-Za-z_][A-Za-z0-9_-]*:[A-Za-z0-9_.\-%]*|:[A-Za-z0-9_.\-%]+/g, 'pname'],
  [/\b(?:PREFIX|BASE|GRAPH)\b/g, 'kw'],
  [/\ba\b/g, 'kw'],
  [/\b(?:true|false)\b/g, 'bool'],
  [/[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g, 'num'],
  [/[.;,{}()[\]]/g, 'op'],
];

const TK_ALL = new RegExp(TK_PATTERNS.map(([re]) => `(${re.source})`).join('|'), 'g');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// `at` tokens: @prefix and @base are keywords, anything else is a language tag.
function atClass(token) { return /^@(?:prefix|base)$/i.test(token) ? 'kw' : 'lang'; }

export function highlightTurtleLine(line, declared) {
  if (!line) return '';
  // One scan from left to right: at each position the first pattern that matches there wins.
  const segs = [];
  TK_ALL.lastIndex = 0;
  let m;
  while ((m = TK_ALL.exec(line)) !== null) {
    if (!m[0].length) { TK_ALL.lastIndex += 1; continue; }
    let i = 1;
    while (m[i] === undefined) i += 1;
    segs.push({ start: m.index, end: m.index + m[0].length, type: TK_PATTERNS[i - 1][1] });
  }
  let html = '';
  let pos = 0;
  for (const s of segs) {
    if (s.start > pos) html += esc(line.slice(pos, s.start));
    const text = line.slice(s.start, s.end);
    if (s.type === 'pname') {
      const c = text.indexOf(':');
      const prefix = text.slice(0, c + 1);
      const undeclared = declared && prefix !== ':' && !declared.has(prefix);
      html += `<span class="tk-pfx${undeclared ? ' tk-undef' : ''}">${esc(prefix)}</span>${c + 1 < text.length ? `<span class="tk-loc">${esc(text.slice(c + 1))}</span>` : ''}`;
    } else {
      html += `<span class="tk-${s.type === 'at' ? atClass(text) : s.type}">${esc(text)}</span>`;
    }
    pos = s.end;
  }
  return html + esc(line.slice(pos));
}
