// draw.io's at-rest page format: each <diagram> holds either the plain <mxGraphModel> XML or
// base64(raw-deflate(encodeURIComponent(xml))). The parser only reads plain XML, so files
// saved with draw.io's default compression are expanded here first. Uses the platform's
// native (De)CompressionStream — available in current browsers and Node 18+, no library.

async function pump(bytes, stream) {
  const writer = stream.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const chunks = [];
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

function fromBase64(b64) {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export async function decodeDiagramContent(b64) {
  const inflated = await pump(fromBase64(b64), new DecompressionStream('deflate-raw'));
  return decodeURIComponent(new TextDecoder().decode(inflated));
}

export async function encodeDiagramContent(xml) {
  const bytes = new TextEncoder().encode(encodeURIComponent(xml));
  return toBase64(await pump(bytes, new CompressionStream('deflate-raw')));
}

export function isCompressedDrawio(xmlText) {
  const re = /<diagram\b[^>]*>\s*([^<\s][^<]*)</g;
  return re.test(xmlText);
}

// Returns the document with every compressed <diagram> body replaced by its plain XML.
// A document that is already plain comes back unchanged.
export async function expandDrawio(xmlText) {
  const re = /(<diagram\b[^>]*>)\s*([^<\s][^<]*)(<\/diagram>)/g;
  const found = [];
  let m;
  while ((m = re.exec(xmlText))) found.push({ whole: m[0], open: m[1], body: m[2], close: m[3] });
  let out = xmlText;
  for (const f of found) {
    const plain = await decodeDiagramContent(f.body.trim());
    out = out.replace(f.whole, () => `${f.open}${plain}${f.close}`);
  }
  return out.replace(/(<mxfile\b[^>]*?)\scompressed="true"/, '$1 compressed="false"');
}
