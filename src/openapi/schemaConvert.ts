// Converts OpenAPI schema objects to JSON Schema that AJV can validate.
// OpenAPI 3.0 uses a JSON Schema dialect with differences (nullable,
// boolean exclusiveMinimum/Maximum). OpenAPI 3.1 is JSON Schema 2020-12.

import { isRecord } from './parse';

const DROP_KEYWORDS = new Set(['discriminator', 'xml', 'externalDocs', 'example', 'x-circular-ref', 'x-unresolved-ref']);

export function toJsonSchema(schema: unknown, specVersion: string): Record<string, unknown> {
  const is30 = specVersion.startsWith('3.0');
  const convert = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(convert);
    if (!isRecord(node)) return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (DROP_KEYWORDS.has(key)) continue;
      if (key === 'properties' || key === 'patternProperties' || key === '$defs' || key === 'definitions') {
        // Keys are property names, not keywords.
        out[key] = isRecord(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, convert(v)])) : value;
      } else {
        out[key] = convert(value);
      }
    }
    if (is30) {
      if (out.nullable === true) {
        if (typeof out.type === 'string') out.type = [out.type, 'null'];
        else if (Array.isArray(out.type) && !out.type.includes('null')) out.type = [...out.type, 'null'];
        if (Array.isArray(out.enum) && !out.enum.includes(null)) out.enum = [...out.enum, null];
      }
      delete out.nullable;
      if (out.exclusiveMinimum === true && typeof out.minimum === 'number') {
        out.exclusiveMinimum = out.minimum;
        delete out.minimum;
      } else if (typeof out.exclusiveMinimum === 'boolean') {
        delete out.exclusiveMinimum;
      }
      if (out.exclusiveMaximum === true && typeof out.maximum === 'number') {
        out.exclusiveMaximum = out.maximum;
        delete out.maximum;
      } else if (typeof out.exclusiveMaximum === 'boolean') {
        delete out.exclusiveMaximum;
      }
    }
    return out;
  };
  const converted = convert(schema);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    ...(isRecord(converted) ? converted : {}),
  };
}
