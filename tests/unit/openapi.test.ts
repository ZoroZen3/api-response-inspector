import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseOpenApi, dereference, OpenApiError } from '../../src/openapi/parse';
import { listOperations, findOperation, groupByTag } from '../../src/openapi/operations';
import { requestFromOperation } from '../../src/openapi/requestGen';
import { validateAgainstOperation } from '../../src/openapi/contract';
import { detectBreakingChanges } from '../../src/openapi/breaking';
import { toJsonSchema } from '../../src/openapi/schemaConvert';
import { sampleFromSchema } from '../../src/openapi/sample';
import { SchemaValidator } from '../../src/schema-validator/validator';

const yamlText = readFileSync(fileURLToPath(new URL('../fixtures/openapi/bookshelf-v1.yaml', import.meta.url)), 'utf8');
const spec = parseOpenApi(yamlText);
const validator = new SchemaValidator();

describe('parseOpenApi', () => {
  it('parses YAML and expands server variables', () => {
    expect(spec.title).toBe('Bookshelf API');
    expect(spec.specVersion).toBe('3.0.3');
    expect(spec.servers).toEqual(['https://eu.bookshelf.example/v1']);
  });

  it('parses JSON documents', () => {
    const json = parseOpenApi(JSON.stringify({ openapi: '3.1.0', info: { title: 'J', version: '2' }, paths: {} }));
    expect(json.specVersion).toBe('3.1.0');
  });

  it('rejects Swagger 2 and non-OpenAPI documents', () => {
    expect(() => parseOpenApi('{"swagger":"2.0","paths":{}}')).toThrow(/Swagger 2.0/);
    expect(() => parseOpenApi('{"hello":1}')).toThrow(OpenApiError);
    expect(() => parseOpenApi('openapi: 3.0.0\ninfo: [')).toThrow(/parse/);
  });

  it('dereferences circular references safely', () => {
    const book = dereference({ $ref: '#/components/schemas/Book' }, spec.document) as any;
    expect(book.allOf[1].properties.related.items).toEqual({ 'x-circular-ref': '#/components/schemas/Book' });
    expect(book.allOf[0].properties.genre.enum).toEqual(['fiction', 'science', 'history']);
  });
});

describe('operations', () => {
  const ops = listOperations(spec.document);

  it('lists operations with merged parameters and security', () => {
    expect(ops.map((o) => o.key)).toEqual(['GET /books', 'POST /books', 'GET /books/{bookId}', 'DELETE /books/{bookId}', 'GET /health']);
    const get = findOperation(spec.document, 'GET /books/{bookId}')!;
    expect(get.parameters).toMatchObject([{ name: 'bookId', in: 'path', required: true }]);
    expect(get.security[0]).toMatchObject({ type: 'http', scheme: 'bearer' });
    expect(findOperation(spec.document, 'GET /health')!.security).toEqual([]);
    expect([...groupByTag(ops).keys()]).toEqual(['Books', 'Other']);
  });

  it('generates requests from operations', () => {
    const req = requestFromOperation(findOperation(spec.document, 'POST /books')!, 'spec-1');
    expect(req.method).toBe('POST');
    expect(req.url).toBe('{{baseUrl}}/books');
    expect(req.auth).toEqual({ type: 'bearer', prefix: 'Bearer' });
    expect(JSON.parse((req.body as { text: string }).text)).toEqual({ title: 'The Long Afternoon', author: 'string', genre: 'fiction', pages: 0 });
    expect(req.assertions.map((a) => `${a.source}:${a.expected}`)).toEqual(['status:201', 'schema:']);
    expect(req.openapi).toEqual({ specId: 'spec-1', operationKey: 'POST /books' });

    const get = requestFromOperation(findOperation(spec.document, 'GET /books/{bookId}')!, 'spec-1');
    expect(get.url).toBe('{{baseUrl}}/books/{{bookId}}');
    const list = requestFromOperation(findOperation(spec.document, 'GET /books')!, 'spec-1');
    expect(list.params.map((p) => [p.key, p.value, p.enabled])).toEqual([
      ['limit', '20', false],
      ['genre', 'fiction', false],
    ]);
  });
});

describe('contract validation', () => {
  const op = findOperation(spec.document, 'GET /books/{bookId}')!;
  const validBook = { id: '3fa85f64-5717-4562-b3fc-2c963f66afa6', title: 'T', author: 'A', createdAt: '2024-01-01T00:00:00Z', pages: null };
  const run = (status: number, body: unknown, contentType = 'application/json') =>
    validateAgainstOperation({ doc: spec.document, specVersion: spec.specVersion, op, status, contentType, body: { ok: true, value: body }, validator, name: 'Bookshelf' });

  it('accepts a conforming response (with nullable fields)', () => {
    const report = run(200, validBook);
    expect(report.issues).toEqual([]);
    expect(report.valid).toBe(true);
    expect(report.note).toMatch(/GET \/books\/\{bookId\} → 200/);
  });

  it('reports schema violations with paths', () => {
    const report = run(200, { ...validBook, id: 'not-a-uuid', author: undefined, pages: 'many' });
    expect(report.valid).toBe(false);
    const paths = report.issues.map((i) => i.path);
    expect(paths).toContain('$.id');
    expect(paths).toContain('$.author');
    expect(paths).toContain('$.pages');
  });

  it('reports undocumented status codes and content types', () => {
    expect(run(500, {}).issues[0]!.message).toMatch(/not documented/);
    expect(run(200, validBook, 'text/html').issues[0]!.keyword).toBe('contentType');
    expect(run(404, null).valid).toBe(true); // documented, no body schema
  });
});

describe('breaking change detection', () => {
  it('finds breaking changes between versions', () => {
    const v2 = structuredClone(spec.document) as any;
    delete v2.paths['/books/{bookId}'].delete; // operation removed
    v2.paths['/books'].get.parameters.push({ name: 'shelf', in: 'query', required: true, schema: { type: 'string' } });
    v2.components.schemas.Book.allOf[1].properties.createdAt = { type: 'integer' }; // type changed
    v2.components.schemas.NewBook.required.push('genre'); // new required request field
    v2.components.schemas.Genre.enum = ['fiction', 'science']; // enum value removed (request)
    v2.paths['/authors'] = { get: { responses: { '200': { description: 'ok' } } } };

    const changes = detectBreakingChanges(spec.document, v2);
    const text = changes.map((c) => `${c.severity}|${c.operation}|${c.location}|${c.message}`);
    expect(text).toContain('breaking|DELETE /books/{bookId}|DELETE /books/{bookId}|Operation removed.');
    expect(text).toContain('breaking|GET /books|query parameter "shelf"|New required parameter.');
    expect(text.some((t) => t.startsWith('breaking|GET /books/{bookId}|response 200 $.createdAt|Type changed'))).toBe(true);
    expect(text.some((t) => t.startsWith('breaking|POST /books|request body $.genre|Property became required.'))).toBe(true);
    expect(text.some((t) => t.includes('Enum values no longer accepted: "history"'))).toBe(true);
    expect(text).toContain('info|GET /authors|GET /authors|Operation added.');
    expect(changes[0]!.severity).toBe('breaking');
  });

  it('reports nothing for identical documents', () => {
    expect(detectBreakingChanges(spec.document, structuredClone(spec.document))).toEqual([]);
  });
});

describe('schema conversion and samples', () => {
  it('converts OpenAPI 3.0 nullable and exclusive bounds', () => {
    expect(toJsonSchema({ type: 'integer', nullable: true, minimum: 1, exclusiveMinimum: true }, '3.0.3')).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: ['integer', 'null'],
      exclusiveMinimum: 1,
    });
    expect(toJsonSchema({ type: 'object', properties: { nullable: { type: 'string' } } }, '3.0.0')).toMatchObject({
      properties: { nullable: { type: 'string' } },
    });
  });

  it('builds samples from schemas', () => {
    expect(sampleFromSchema({ type: 'object', properties: { a: { type: 'string', format: 'email' }, b: { type: 'array', items: { type: 'boolean' } }, c: { readOnly: true, type: 'string' } } })).toEqual({
      a: 'user@example.com',
      b: [true],
    });
    expect(sampleFromSchema({ oneOf: [{ type: 'integer', minimum: 3 }] })).toBe(3);
  });
});
