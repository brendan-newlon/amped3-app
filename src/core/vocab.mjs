// Common vocabulary terms (OWL, RDFS, RDF, XSD, SHACL, schema.org, plus the few annotation
// terms this app writes), used for typeahead in the ontology editor and for suggesting valid
// values in the dictionary. A term is [name, short description].

export const XSD_TYPES = [
  ['string', 'text'], ['integer', 'whole number'], ['int', '32-bit whole number'], ['long', '64-bit whole number'],
  ['short', '16-bit whole number'], ['decimal', 'exact decimal number'], ['double', '64-bit floating point'],
  ['float', '32-bit floating point'], ['boolean', 'true or false'], ['date', 'calendar date'],
  ['dateTime', 'date and time'], ['time', 'time of day'], ['gYear', 'a year'], ['gYearMonth', 'a year and month'],
  ['gMonth', 'a month'], ['gDay', 'a day of the month'], ['duration', 'a length of time'], ['anyURI', 'a web address or IRI'],
  ['byte', '8-bit whole number'], ['nonNegativeInteger', 'zero or more'], ['positiveInteger', 'one or more'],
  ['base64Binary', 'binary data as text'], ['normalizedString', 'text without line breaks'], ['token', 'tokenised text'],
  ['language', 'a language code'],
];

// What the dictionary's data type menu offers, in Amped's order. Any xsd: type is accepted.
export const AMPED_DATATYPES = ['string', 'integer', 'double', 'boolean', 'date', 'datetime', 'day', 'month', 'year'];

export const VOCABULARIES = {
  rdf: {
    namespace: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
    terms: [
      ['type', 'the class of a resource'], ['Property', 'a property'], ['List', 'an RDF list'], ['first', 'first item of a list'],
      ['rest', 'rest of a list'], ['nil', 'the empty list'], ['value', 'the main value of a structured value'],
      ['langString', 'text with a language tag'], ['XMLLiteral', 'XML content'], ['Statement', 'a reified statement'],
      ['subject', 'subject of a statement'], ['predicate', 'predicate of a statement'], ['object', 'object of a statement'],
    ],
  },
  rdfs: {
    namespace: 'http://www.w3.org/2000/01/rdf-schema#',
    terms: [
      ['label', 'a human-readable name'], ['comment', 'a description'], ['subClassOf', 'this class is a kind of another class'],
      ['subPropertyOf', 'this property specialises another property'], ['domain', 'classes a property applies to'],
      ['range', 'values a property can take'], ['Class', 'a class'], ['Resource', 'anything'], ['Literal', 'a literal value'],
      ['Datatype', 'a data type'], ['seeAlso', 'a related resource'], ['isDefinedBy', 'where this is defined'],
      ['member', 'a member of a container'], ['Container', 'a container'],
    ],
  },
  owl: {
    namespace: 'http://www.w3.org/2002/07/owl#',
    terms: [
      ['Class', 'an OWL class'], ['Thing', 'the class of everything'], ['Nothing', 'the empty class'],
      ['ObjectProperty', 'links two resources'], ['DatatypeProperty', 'links a resource to a value'],
      ['AnnotationProperty', 'an annotation'], ['Ontology', 'the ontology itself'], ['equivalentClass', 'same instances as another class'],
      ['equivalentProperty', 'same meaning as another property'], ['sameAs', 'the same individual'], ['differentFrom', 'a different individual'],
      ['disjointWith', 'shares no instances with a class'], ['inverseOf', 'the opposite direction of a property'],
      ['FunctionalProperty', 'at most one value'], ['InverseFunctionalProperty', 'value identifies the subject'],
      ['TransitiveProperty', 'a→b and b→c means a→c'], ['SymmetricProperty', 'a→b means b→a'],
      ['AsymmetricProperty', 'a→b means not b→a'], ['ReflexiveProperty', 'everything relates to itself'],
      ['Restriction', 'a restriction on a property'], ['onProperty', 'the restricted property'], ['someValuesFrom', 'at least one value from a class'],
      ['allValuesFrom', 'all values from a class'], ['hasValue', 'a specific value'], ['minCardinality', 'at least this many values'],
      ['maxCardinality', 'at most this many values'], ['cardinality', 'exactly this many values'],
      ['unionOf', 'any of these classes'], ['intersectionOf', 'all of these classes'], ['complementOf', 'not this class'],
      ['oneOf', 'exactly these individuals'], ['imports', 'another ontology to include'], ['versionInfo', 'version note'],
      ['versionIRI', 'version address'], ['deprecated', 'marks a term as deprecated'], ['priorVersion', 'earlier version'],
      ['NamedIndividual', 'a named individual'], ['topObjectProperty', 'relates everything to everything'],
    ],
  },
  xsd: { namespace: 'http://www.w3.org/2001/XMLSchema#', terms: XSD_TYPES },
  sh: {
    namespace: 'http://www.w3.org/ns/shacl#',
    terms: [
      ['NodeShape', 'a shape for a class of things'], ['PropertyShape', 'a shape for one property'], ['property', 'a property shape of a node shape'],
      ['path', 'the property a shape is about'], ['targetClass', 'the class the shape applies to'], ['datatype', 'required data type'],
      ['class', 'required class of a value'], ['minCount', 'fewest values allowed'], ['maxCount', 'most values allowed'],
      ['nodeKind', 'IRI, blank node or literal'], ['IRI', 'node kind: an IRI'], ['Literal', 'node kind: a literal'],
      ['BlankNode', 'node kind: a blank node'], ['pattern', 'a regular expression the text must match'], ['minLength', 'shortest text'],
      ['maxLength', 'longest text'], ['minInclusive', 'smallest allowed value'], ['maxInclusive', 'largest allowed value'],
      ['in', 'one of these values'], ['hasValue', 'must include this value'], ['name', 'display name of a property'],
      ['description', 'description of a property'], ['order', 'position in a form'], ['group', 'the group a property belongs to'],
      ['closed', 'no other properties allowed'], ['ignoredProperties', 'properties allowed when closed'],
      ['node', 'values must conform to another shape'], ['or', 'any of these shapes'], ['and', 'all of these shapes'],
      ['not', 'must not conform'], ['uniqueLang', 'one value per language'], ['severity', 'how serious a violation is'],
      ['message', 'text shown on violation'], ['deactivated', 'switches a shape off'], ['targetNode', 'a specific node'],
      ['targetSubjectsOf', 'subjects of this property'], ['targetObjectsOf', 'objects of this property'],
    ],
  },
  so: {
    namespace: 'https://schema.org/',
    terms: [
      ['domainIncludes', 'classes a property is used on'], ['rangeIncludes', 'values a property can take'],
      ['name', 'name'], ['description', 'description'], ['identifier', 'an identifier'], ['url', 'web address'],
    ],
  },
  vann: {
    namespace: 'http://purl.org/vocab/vann/',
    terms: [['preferredNamespacePrefix', 'the usual prefix of a namespace'], ['preferredNamespaceUri', 'the usual namespace address']],
  },
  amped: {
    namespace: 'urn:amped:',
    terms: [['is-required', 'true when a value is required'], ['is-dashed', 'drawn dashed']],
  },
};

// Words that are valid in a TriG/Turtle file but aren't prefixed names.
export const TURTLE_KEYWORDS = [
  ['@prefix', 'declare a prefix'], ['@base', 'declare a base address'], ['a', 'shorthand for rdf:type'],
  ['true', 'boolean true'], ['false', 'boolean false'], ['GRAPH', 'a named graph block'], ['PREFIX', 'declare a prefix (SPARQL style)'],
];

// Rank `options` ([value, detail?] or strings) against what has been typed. Prefix matches
// first, then word-start matches, then anywhere; ties keep the original order. Returns up to `limit`.
export function rankMatches(options, typed, limit = 12) {
  const needle = String(typed || '').toLowerCase();
  const scored = [];
  options.forEach((opt, i) => {
    const value = Array.isArray(opt) ? opt[0] : typeof opt === 'string' ? opt : opt.value;
    const hay = String(value).toLowerCase();
    let score;
    if (!needle) score = 3;
    else if (hay === needle) score = -1;
    else if (hay.startsWith(needle)) score = 0;
    else if (hay.split(/[:_\-./# ]/).some((w) => w.startsWith(needle))) score = 1;
    else if (hay.includes(needle)) score = 2;
    else return;
    scored.push({ opt, score, i });
  });
  scored.sort((a, b) => a.score - b.score || a.i - b.i);
  return scored.slice(0, limit).map((s) => s.opt);
}

// Edit distance, for "did you mean" suggestions.
function distance(a, b) {
  const m = a.length;
  const n = b.length;
  const row = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[n];
}

// The few `options` (strings) that look most like `typed`, for "did you mean".
export function closestMatches(options, typed, limit = 5) {
  const t = String(typed || '').toLowerCase();
  const local = (s) => s.slice(s.indexOf(':') + 1);
  const scored = options.map((o, i) => {
    const s = String(o).toLowerCase();
    const d = Math.min(distance(s, t), distance(local(s), local(t)) + 1);
    const contains = s.includes(t) || t.includes(s) || local(s).includes(local(t));
    return { o, d: contains ? Math.min(d, 1) : d, i };
  });
  const cutoff = Math.max(3, Math.ceil(t.length / 3));
  return scored.filter((s) => s.d <= cutoff).sort((a, b) => a.d - b.d || a.i - b.i).slice(0, limit).map((s) => s.o);
}
