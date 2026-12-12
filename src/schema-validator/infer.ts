// Infers a JSON Schema (draft 2020-12) from example JSON values.
// Arrays merge the shapes of all items: a property is "required" only if
// every item has it, and differing types become type unions.

export type JsonSchema = Record<string, unknown>;

export interface InferOptions {
  title?: string;
  /** Detect string formats such as date-time, email, uri and uuid. */
  detectFormats?: boolean;
  /** Add `additionalProperties: false` to objects (strict contract). */
  strictObjects?: boolean;
}

const FORMAT_TESTS: Array<[string, RegExp]> = [
  ['date-time', /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})?$/],
  ['date', /^\d{4}-\d{2}-\d{2}$/],
  ['uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i],
  ['email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/],
  ['uri', /^https?:\/\/[^\s]+$/],
  ['ipv4', /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/],
];

function detectFormat(value: string): string | undefined {
  for (const [format, re] of FORMAT_TESTS) {
    if (re.test(value)) return format;
  }
  return undefined;
}

interface Shape {
  types: Set<string>;
  formats: Set<string | undefined>;
  properties: Map<string, Shape>;
  /** How many object samples contained each property. */
  propertyCounts: Map<string, number>;
  objectSamples: number;
  items: Shape | null;
  arraySamples: number;
}

function emptyShape(): Shape {
  return {
    types: new Set(),
    formats: new Set(),
    properties: new Map(),
    propertyCounts: new Map(),
    objectSamples: 0,
    items: null,
    arraySamples: 0,
  };
}

function addSample(shape: Shape, value: unknown, detectFormats: boolean, depth = 0): void {
  if (depth > 64) return;
  if (value === null) {
    shape.types.add('null');
  } else if (Array.isArray(value)) {
    shape.types.add('array');
    shape.arraySamples++;
    if (!shape.items) shape.items = emptyShape();
    for (const item of value) addSample(shape.items, item, detectFormats, depth + 1);
  } else if (typeof value === 'object') {
    shape.types.add('object');
    shape.objectSamples++;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      let child = shape.properties.get(k);
      if (!child) {
        child = emptyShape();
        shape.properties.set(k, child);
      }
      shape.propertyCounts.set(k, (shape.propertyCounts.get(k) ?? 0) + 1);
      addSample(child, v, detectFormats, depth + 1);
    }
  } else if (typeof value === 'number') {
    shape.types.add(Number.isInteger(value) ? 'integer' : 'number');
  } else if (typeof value === 'string') {
    shape.types.add('string');
    shape.formats.add(detectFormats ? detectFormat(value) : undefined);
  } else if (typeof value === 'boolean') {
    shape.types.add('boolean');
  }
}

function shapeToSchema(shape: Shape, options: InferOptions): JsonSchema {
  const types = new Set(shape.types);
  if (types.has('integer') && types.has('number')) types.delete('integer');
  const typeList = [...types];
  const schema: JsonSchema = {};
  if (typeList.length === 0) return schema;
  schema.type = typeList.length === 1 ? typeList[0] : typeList;

  if (types.has('string') && shape.formats.size === 1) {
    const [format] = [...shape.formats];
    if (format) schema.format = format;
  }
  if (types.has('object')) {
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];
    for (const [key, child] of shape.properties) {
      properties[key] = shapeToSchema(child, options);
      if ((shape.propertyCounts.get(key) ?? 0) === shape.objectSamples) required.push(key);
    }
    schema.properties = properties;
    if (required.length > 0) schema.required = required;
    if (options.strictObjects) schema.additionalProperties = false;
  }
  if (types.has('array')) {
    schema.items = shape.items && shape.items.types.size > 0 ? shapeToSchema(shape.items, options) : {};
  }
  return schema;
}

export function inferSchema(value: unknown, options: InferOptions = {}): JsonSchema {
  const shape = emptyShape();
  addSample(shape, value, options.detectFormats ?? true);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    ...(options.title ? { title: options.title } : {}),
    ...shapeToSchema(shape, options),
  };
}
