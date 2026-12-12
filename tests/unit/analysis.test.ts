import { describe, expect, it } from 'vitest';
import { diffJson, diffBodies } from '../../src/response-diff/jsonDiff';
import { inferSchema } from '../../src/schema-validator/infer';
import { SchemaValidator } from '../../src/schema-validator/validator';
import { generateTypeScript, singularize, toPascalCase } from '../../src/type-generator/typescript';
import { parseJsonWithLocation, prettyJson } from '../../src/response-inspector/json';
import { prettyMarkup } from '../../src/response-inspector/xml';
import { parseSetCookie, cookiesFromHeaders } from '../../src/response-inspector/cookies';
import { analyzeBody, parseContentType, sniffBinary, looksLikeText } from '../../src/response-inspector/analyze';
import { analyzePerformance, computeStats } from '../../src/performance/analyze';
import type { ApiResponse } from '../../src/shared/models';

describe('diffJson', () => {
  it('detects added, removed, changed and type-changed fields', () => {
    const before = { id: 1, name: 'Ada', role: 'admin', age: 36, nested: { a: 1 } };
    const after = { id: 1, name: 'Grace', age: '36', nested: { a: 1, b: 2 }, extra: true };
    const result = diffJson(before, after);
    const byPath = Object.fromEntries(result.changes.map((c) => [c.path, c.kind]));
    expect(byPath).toEqual({
      '$.name': 'changed',
      '$.role': 'removed',
      '$.age': 'type-changed',
      '$.nested.b': 'added',
      '$.extra': 'added',
    });
    expect(result.counts.added).toBe(2);
    expect(result.identical).toBe(false);
  });

  it('reports array length differences and item changes', () => {
    const result = diffJson({ items: [1, 2, 3] }, { items: [1, 5] });
    expect(result.changes).toEqual([
      { path: '$.items', kind: 'array-length', before: 3, after: 2 },
      { path: '$.items[1]', kind: 'changed', before: 2, after: 5, beforeType: 'number', afterType: 'number' },
      { path: '$.items[2]', kind: 'removed', before: 3, beforeType: 'number' },
    ]);
  });

  it('matches array items by key so reordering is not a change', () => {
    const a = { users: [{ id: 1, n: 'a' }, { id: 2, n: 'b' }] };
    const b = { users: [{ id: 2, n: 'b' }, { id: 1, n: 'A' }] };
    const result = diffJson(a, b, { arrayMatch: { key: 'id' } });
    expect(result.changes).toEqual([{ path: '$.users[1].n', kind: 'changed', before: 'a', after: 'A', beforeType: 'string', afterType: 'string' }]);
  });

  it('honours ignore paths and caps', () => {
    expect(diffJson({ a: 1, meta: { t: 1 } }, { a: 1, meta: { t: 2 } }, { ignorePaths: ['$.meta'] }).identical).toBe(true);
    const big = diffJson({}, Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, i])), { maxChanges: 10 });
    expect(big.changes).toHaveLength(10);
    expect(big.truncated).toBe(true);
  });

  it('diffs non-JSON bodies as text', () => {
    expect(diffBodies('a', 'a').identical).toBe(true);
    expect(diffBodies('a', 'b').counts.changed).toBe(1);
  });
});

describe('schema inference and validation', () => {
  const sample = {
    id: 1,
    email: 'a@b.co',
    createdAt: '2024-01-02T03:04:05Z',
    score: 1.5,
    tags: ['x'],
    items: [{ id: 1, note: 'n' }, { id: 2 }],
    deleted: null,
  };
  const validator = new SchemaValidator();

  it('infers types, formats and required fields', () => {
    const schema = inferSchema(sample) as Record<string, any>;
    expect(schema.$schema).toContain('2020-12');
    expect(schema.type).toBe('object');
    expect(schema.properties.id.type).toBe('integer');
    expect(schema.properties.email.format).toBe('email');
    expect(schema.properties.createdAt.format).toBe('date-time');
    expect(schema.properties.deleted.type).toBe('null');
    expect(schema.properties.items.items.required).toEqual(['id']);
    expect(schema.required).toContain('items');
  });

  it('validates the sample against its own schema', () => {
    const schema = inferSchema(sample);
    expect(validator.validate(schema, sample, 'inferred').valid).toBe(true);
  });

  it('reports missing fields and wrong types with JSON paths', () => {
    const schema = inferSchema(sample);
    const report = validator.validate(schema, { ...sample, id: 'one', items: [{ note: 'x' }], email: undefined }, 'inferred');
    expect(report.valid).toBe(false);
    const messages = report.issues.map((i) => `${i.path} ${i.message}`);
    expect(messages).toContain('$.id Expected integer but got string.');
    expect(messages).toContain('$.items[0].id Missing required property "id".');
    expect(messages).toContain('$.email Missing required property "email".');
  });

  it('supports draft-07 schemas and reports invalid schemas', () => {
    const draft7 = { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', required: ['a'] };
    expect(validator.validate(draft7, { a: 1 }, 'd7').valid).toBe(true);
    expect(validator.validate(draft7, {}, 'd7').issues[0]!.path).toBe('$.a');
    const broken = { type: 'not-a-type' };
    const report = validator.validate(broken, {}, 'broken');
    expect(report.valid).toBe(false);
    expect(report.issues[0]!.keyword).toBe('schema');
  });

  it('can treat additional properties as warnings', () => {
    const schema = { type: 'object', properties: { a: { type: 'number' } }, additionalProperties: false };
    const report = validator.validate(schema, { a: 1, b: 2 }, 's', { additionalPropertiesAsWarnings: true });
    expect(report.valid).toBe(true);
    expect(report.issues[0]).toMatchObject({ path: '$.b', severity: 'warning' });
  });
});

describe('TypeScript generator', () => {
  it('generates nested interfaces with optional and nullable fields', () => {
    const { code } = generateTypeScript(
      { id: 1, user: { name: 'a', avatar: null }, items: [{ sku: 'x', qty: 1 }, { sku: 'y' }], 'weird-key': true },
      { rootName: 'Order' },
    );
    expect(code).toContain('export interface Order {');
    expect(code).toContain('  user: User;');
    expect(code).toContain('  avatar: null;');
    expect(code).toContain('  items: Item[];');
    expect(code).toContain('  qty?: number;');
    expect(code).toContain('  "weird-key": boolean;');
    expect(code.indexOf('interface Order')).toBeLessThan(code.indexOf('interface User'));
  });

  it('suggests enums for low-cardinality strings', () => {
    const data = [
      { status: 'active' },
      { status: 'inactive' },
      { status: 'active' },
      { status: 'active' },
    ];
    const comment = generateTypeScript(data, { rootName: 'Users' });
    expect(comment.code).toContain("export type Users = User[];");
    expect(comment.code).toContain("status: string; // possible values: 'active' | 'inactive'");
    expect(comment.enumSuggestions[0]!.values).toEqual(['active', 'inactive']);
    const union = generateTypeScript(data, { rootName: 'Users', enums: 'union' });
    expect(union.code).toContain("status: 'active' | 'inactive';");
  });

  it('supports type aliases, readonly and deduplication', () => {
    const { code } = generateTypeScript(
      { a: { x: 1 }, b: { x: 2 } },
      { declaration: 'type', readonly: true, exported: false, rootName: 'root' },
    );
    expect(code).toContain('type Root = {');
    expect(code).toContain('  readonly a: A;');
    expect(code).toContain('  readonly b: A;');
    expect(code).not.toContain('export');
  });

  it('handles primitives, empty arrays and mixed arrays', () => {
    expect(generateTypeScript('x').code).toBe('export type ApiResponse = string;\n');
    expect(generateTypeScript([]).code).toBe('export type ApiResponse = unknown[];\n');
    expect(generateTypeScript([1, 'a']).code).toBe('export type ApiResponse = (string | number)[];\n');
  });

  it('names types sensibly', () => {
    expect(toPascalCase('user_profile')).toBe('UserProfile');
    expect(toPascalCase('class')).toBe('ClassType');
    expect(toPascalCase('123abc')).toBe('T123abc');
    expect(singularize('categories')).toBe('category');
    expect(singularize('boxes')).toBe('box');
    expect(singularize('status')).toBe('status');
  });
});

describe('response inspection helpers', () => {
  it('locates JSON syntax errors', () => {
    const r = parseJsonWithLocation('{\n  "a": 1,,\n}');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.line).toBe(2);
      expect(r.column).toBeGreaterThan(0);
    }
    expect(parseJsonWithLocation('[1]').ok).toBe(true);
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
  });

  it('pretty prints XML and HTML', () => {
    expect(prettyMarkup('<?xml version="1.0"?><a><b>text</b><c/><d><e>1</e></d></a>')).toBe(
      '<?xml version="1.0"?>\n<a>\n  <b>text</b>\n  <c/>\n  <d>\n    <e>1</e>\n  </d>\n</a>',
    );
    expect(prettyMarkup('<div><br><script>if (a<b) {}</script></div>')).toContain('if (a<b) {}');
  });

  it('parses cookies', () => {
    expect(parseSetCookie('session=abc; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=60')).toEqual({
      name: 'session',
      value: 'abc',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
      maxAge: 60,
      partitioned: false,
    });
    expect(cookiesFromHeaders([{ name: 'Set-Cookie', value: 'a=1' }, { name: 'X', value: 'y' }])).toHaveLength(1);
    expect(parseSetCookie('invalid')).toBeNull();
  });

  it('classifies bodies and sniffs binaries', () => {
    expect(parseContentType('application/json; charset=UTF-8')).toMatchObject({ mimeType: 'application/json', charset: 'utf-8' });
    expect(analyzeBody(Buffer.from('{"a":1}'), undefined, null, false).kind).toBe('json');
    expect(analyzeBody(Buffer.from('<?xml version="1.0"?><a/>'), 'application/octet-stream', null, false).kind).toBe('xml');
    expect(analyzeBody(Buffer.from('plain'), 'text/plain', null, false).kind).toBe('text');
    expect(analyzeBody(Buffer.alloc(0), 'text/plain', null, false).kind).toBe('empty');
    const pdf = analyzeBody(Buffer.from('%PDF-1.7\n\x00\x01\x02'), 'application/pdf', null, false);
    expect(pdf.kind).toBe('binary');
    expect(pdf.detectedType).toBe('PDF document');
    expect(sniffBinary(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.type).toBe('JPEG image');
    expect(looksLikeText(Buffer.from([0, 1, 2]))).toBe(false);
  });
});

describe('performance analysis', () => {
  const response = (total: number, ttfb: number | null = null, size = 100): ApiResponse => ({
    status: 200,
    statusText: 'OK',
    httpVersion: '1.1',
    url: 'http://x',
    headers: [],
    body: { kind: 'json', contentType: 'application/json', size, encodedSize: null, truncated: false, text: '{}' },
    timings: { total, dns: null, tcp: 1, tls: null, ttfb, download: 1, notes: [] },
    sizes: { headers: 10, body: size },
    redirects: [],
    warnings: [],
    timestamp: Date.now(),
  });

  it('computes statistics', () => {
    expect(computeStats([5, 1, 3, 2, 4])).toEqual({ count: 5, min: 1, max: 5, median: 3, p95: 5, mean: 3 });
    expect(computeStats([])).toBeNull();
  });

  it('warns about slow responses and regressions', () => {
    const history = [100, 110, 90, 105].map((total, i) => ({ timestamp: i, total, status: 200 }));
    const report = analyzePerformance(response(1200, 1100, 20 * 1024), history, { slowThresholdMs: 1000, regressionFactor: 1.5 });
    const text = report.warnings.map((w) => w.message).join('\n');
    expect(text).toMatch(/Slow response/);
    expect(text).toMatch(/slower than the median/);
    expect(text).toMatch(/first byte/);
    expect(text).toMatch(/not compressed/);
    expect(report.samples).toHaveLength(5);
  });

  it('stays quiet for normal responses', () => {
    const report = analyzePerformance(response(80), [], { slowThresholdMs: 1000, regressionFactor: 1.5 });
    expect(report.warnings).toEqual([]);
  });
});
