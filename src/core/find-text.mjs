// The Find box: case-insensitive "contains" matching, shared by the diagram, the dictionary and
// the ontology text. Typing "perso" finds "Person" and "has_person_id" alike.

export const normalizeFind = (q) => String(q == null ? '' : q).trim().toLowerCase();

export function matchesFind(text, query) {
  const q = normalizeFind(query);
  return q !== '' && String(text == null ? '' : text).toLowerCase().includes(q);
}

// Which match to show next: stepping forward from "none yet" lands on the first one, stepping
// back from "none yet" on the last one, and both wrap around the ends. -1 when there is nothing.
export function stepMatch(current, dir, count) {
  if (!count) return -1;
  if (!(current >= 0 && current < count)) return dir < 0 ? count - 1 : 0;
  return (current + (dir < 0 ? -1 : 1) + count) % count;
}

// [{ start, end }] of every occurrence of the query in the text, left to right, not overlapping.
export function findRanges(text, query) {
  const q = normalizeFind(query);
  if (!q) return [];
  const hay = String(text == null ? '' : text).toLowerCase();
  const out = [];
  for (let at = hay.indexOf(q); at !== -1; at = hay.indexOf(q, at + q.length)) out.push({ start: at, end: at + q.length });
  return out;
}
