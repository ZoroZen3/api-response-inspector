// Generates example values from (dereferenced) schemas, for request bodies
// and parameters created from an OpenAPI operation.

import { isRecord } from './parse';

const FORMAT_SAMPLES: Record<string, unknown> = {
  'date-time': '2024-01-01T00:00:00Z',
  date: '2024-01-01',
  time: '12:00:00',
  email: 'user@example.com',
  uuid: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
  uri: 'https://example.com',
  url: 'https://example.com',
  hostname: 'example.com',
  ipv4: '192.0.2.1',
  ipv6: '2001:db8::1',
  byte: 'U3dhZ2dlciByb2Nrcw==',
  password: '********',
};

export function sampleFromSchema(schema: unknown, depth = 0): unknown {
  if (!isRecord(schema) || depth > 6) return null;
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  if (schema.default !== undefined) return schema.default;
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (Array.isArray(schema.allOf)) {
    const merged: Record<string, unknown> = {};
    for (const part of schema.allOf) {
      const v = sampleFromSchema(part, depth + 1);
      if (isRecord(v)) Object.assign(merged, v);
    }
    return merged;
  }
  for (const key of ['oneOf', 'anyOf'] as const) {
    const list = schema[key];
    if (Array.isArray(list) && list.length > 0) return sampleFromSchema(list[0], depth + 1);
  }
  let type = schema.type;
  if (Array.isArray(type)) type = type.find((t) => t !== 'null') ?? type[0];
  if (type === undefined) {
    if (isRecord(schema.properties)) type = 'object';
    else if (schema.items) type = 'array';
  }
  switch (type) {
    case 'object': {
      const out: Record<string, unknown> = {};
      const props = isRecord(schema.properties) ? schema.properties : {};
      for (const [key, prop] of Object.entries(props)) {
        if (isRecord(prop) && prop.readOnly === true) continue;
        out[key] = sampleFromSchema(prop, depth + 1);
      }
      return out;
    }
    case 'array':
      return schema.items ? [sampleFromSchema(schema.items, depth + 1)] : [];
    case 'string': {
      const format = typeof schema.format === 'string' ? schema.format : '';
      if (format in FORMAT_SAMPLES) return FORMAT_SAMPLES[format];
      return 'string';
    }
    case 'integer':
      return typeof schema.minimum === 'number' ? Math.ceil(schema.minimum) : 0;
    case 'number':
      return typeof schema.minimum === 'number' ? schema.minimum : 0;
    case 'boolean':
      return true;
    case 'null':
      return null;
    default:
      return null;
  }
}
