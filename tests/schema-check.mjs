/* A small JSON Schema check covering what the module file schemas (tools/schemas.mjs) use: type, enum, pattern,
   properties, required, additionalProperties, propertyNames (pattern), items (one schema or one per place), oneOf,
   minimum, maximum, exclusiveMinimum, minItems, maxItems. Returns the problems: ["path: what is wrong"]; a value that
   fits none of its oneOf shapes gets the problems of the nearest one of its kind. */

// a kind with its article: an integer, an object, a string
const an = k => (/^[aeiou]/.test(k) ? 'an ' : 'a ') + k;

const kind = v => (Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v);

export function validate(schema, value, where = '') {
  const out = [];
  const at = where || '(top)';
  if (schema.oneOf) {
    const tried = schema.oneOf.map(s => validate(s, value, where));
    const fits = tried.filter(p => !p.length).length;
    if (fits > 1) return [`${at}: fits ${fits} of the ${schema.oneOf.length} shapes it may have`];
    if (fits === 1) return [];
    // fits none: what is wrong with it in the nearest shape, one of its kind (a line object, not a line ID)
    const ofKind = tried.filter(p => !p.some(x => x.startsWith(`${at}: a `) && / not an? /.test(x)));
    const near = (ofKind.length ? ofKind : tried).reduce((a, b) => (b.length < a.length ? b : a));
    return near;
  }
  if (schema.type) {
    const k = kind(value);
    const ok = schema.type === k || (schema.type === 'number' && k === 'integer');
    if (!ok) return [`${at}: ${an(k)}, not ${an(schema.type)}`];
  }
  if (schema.enum && !schema.enum.includes(value)) out.push(`${at}: "${value}" is not one of ${schema.enum.join(', ')}`);
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) out.push(`${at}: "${value}" does not match`);
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push(`${at}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) out.push(`${at}: above ${schema.maximum}`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) out.push(`${at}: not above ${schema.exclusiveMinimum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out.push(`${at}: fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${at}: more than ${schema.maxItems} items`);
    value.forEach((v, i) => {
      const s = Array.isArray(schema.items) ? schema.items[i] : schema.items;
      if (s) out.push(...validate(s, v, `${where}[${i}]`));
    });
  }
  if (kind(value) === 'object') {
    for (const k of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(value, k)) out.push(`${at}: no ${k}`);
    }
    const named = schema.propertyNames && schema.propertyNames.pattern ? new RegExp(schema.propertyNames.pattern) : null;
    for (const [k, v] of Object.entries(value)) {
      if (named && !named.test(k)) out.push(`${where ? where + '.' : ''}${k}: a key of another shape than the schema allows`);
      const own = schema.properties && Object.prototype.hasOwnProperty.call(schema.properties, k) ? schema.properties[k] : null;
      const s = own || (schema.additionalProperties === false ? null : schema.additionalProperties);
      if (!own && schema.additionalProperties === false) out.push(`${where ? where + '.' : ''}${k}: a key the schema does not have`);
      else if (s && typeof s === 'object') out.push(...validate(s, v, where ? `${where}.${k}` : k));
    }
  }
  return out;
}

/* Whether the path (from the app folder) matches an editor settings glob: * is any run without /, ? one character. */
export function globMatch(glob, p) {
  const re = '^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$';
  return new RegExp(re).test(p);
}
