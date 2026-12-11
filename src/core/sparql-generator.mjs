// TriG text → SPARQL `INSERT DATA` update. A light text transform, as in Amped 2: @prefix
// lines become `prefix` lines, `foo: {` graph blocks become `GRAPH foo: {`, the default graph's braces are
// dropped (INSERT DATA takes default-graph triples directly), all wrapped in INSERT DATA { }.

// With `defaultGraph`, the default block is written into that named graph instead of the server's
// default graph (used when publishing, so every part of a project is a named graph).
export function trigToInsert(trig, { defaultGraph } = {}) {
  const lines = trig.split('\n');
  const prefixes = [];
  const body = [];
  let inDefault = false;
  for (const line of lines) {
    if (/^@prefix\b/.test(line)) {
      prefixes.push(line.replace(/^@prefix/, 'prefix').replace(/\s*\.\s*$/, ''));
    } else if (line === '{') {
      inDefault = true;
      if (defaultGraph) body.push(`GRAPH <${defaultGraph}> {`);
    } else if (inDefault && line === '}') {
      inDefault = false;
      if (defaultGraph) body.push('}');
    } else if (/^[^\s{}#@][^\s{}]*\s*\{\s*$/.test(line)) {
      body.push(`GRAPH ${line.trim()}`);
    } else {
      body.push(line);
    }
  }
  const text = body.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return `${prefixes.join('\n')}\n\nINSERT DATA {\n${text}\n\n}\n`;
}
