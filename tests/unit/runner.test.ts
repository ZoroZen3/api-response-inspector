import { describe, expect, it } from 'vitest';
import { evaluateAssertions, describeAssertion } from '../../src/runner/assertions';
import { applyExtractions } from '../../src/runner/extractions';
import { createAssertion, createExtraction } from '../../src/shared/defaults';
import type { ApiResponse } from '../../src/shared/models';

const body = { data: { id: 42, name: 'Ada', tags: ['x', 'y'], price: 9.5 }, ok: true };
const response: ApiResponse = {
  status: 201,
  statusText: 'Created',
  httpVersion: '1.1',
  url: 'http://x/items',
  headers: [
    { name: 'Content-Type', value: 'application/json' },
    { name: 'X-Request-Id', value: 'req-1' },
  ],
  body: { kind: 'json', contentType: 'application/json', size: 64, encodedSize: null, truncated: false, text: JSON.stringify(body) },
  timings: { total: 120, dns: null, tcp: 1, tls: null, ttfb: 100, download: 2, notes: [] },
  sizes: { headers: 50, body: 64 },
  redirects: [],
  warnings: [],
  timestamp: 0,
};
const json = () => ({ ok: true as const, value: body });

describe('assertions', () => {
  it('evaluates every source and operator', () => {
    const assertions = [
      createAssertion({ source: 'status', operator: 'equals', expected: '201' }),
      createAssertion({ source: 'status', operator: 'lessThan', expected: '300' }),
      createAssertion({ source: 'responseTime', operator: 'lessThanOrEqual', expected: '500' }),
      createAssertion({ source: 'header', property: 'x-request-id', operator: 'equals', expected: 'req-1' }),
      createAssertion({ source: 'header', property: 'X-Missing', operator: 'notExists', expected: '' }),
      createAssertion({ source: 'contentType', operator: 'contains', expected: 'json' }),
      createAssertion({ source: 'jsonPath', property: '$.data.id', operator: 'equals', expected: '42' }),
      createAssertion({ source: 'jsonPath', property: '$.data.name', operator: 'equals', expected: 'Ada' }),
      createAssertion({ source: 'jsonPath', property: '$.data.name', operator: 'equals', expected: '"Ada"' }),
      createAssertion({ source: 'jsonPath', property: '$.data.tags', operator: 'contains', expected: 'x' }),
      createAssertion({ source: 'jsonPath', property: '$.data.tags', operator: 'equals', expected: '["x","y"]' }),
      createAssertion({ source: 'jsonPath', property: '$.data.price', operator: 'isType', expected: 'number' }),
      createAssertion({ source: 'jsonPath', property: '$.data.id', operator: 'isType', expected: 'integer' }),
      createAssertion({ source: 'jsonPath', property: '$.ok', operator: 'equals', expected: 'true' }),
      createAssertion({ source: 'jsonPath', property: '$.data.name', operator: 'matches', expected: '/^ad/i' }),
      createAssertion({ source: 'jsonPath', property: '$.data.missing', operator: 'notExists', expected: '' }),
      createAssertion({ source: 'body', operator: 'contains', expected: '"Ada"' }),
      createAssertion({ source: 'size', operator: 'greaterThan', expected: '10' }),
    ];
    const results = evaluateAssertions(assertions, { response, json });
    const failed = results.filter((r) => !r.passed);
    expect(failed).toEqual([]);
    expect(results).toHaveLength(assertions.length);
  });

  it('reports failures with actual values', () => {
    const [r] = evaluateAssertions([createAssertion({ source: 'status', operator: 'equals', expected: '200' })], { response, json });
    expect(r!.passed).toBe(false);
    expect(r!.actual).toBe('201');
    expect(r!.message).toContain('got 201');
  });

  it('skips disabled assertions and handles non-JSON bodies', () => {
    const disabled = createAssertion({ enabled: false });
    expect(evaluateAssertions([disabled], { response, json })).toEqual([]);
    const [r] = evaluateAssertions([createAssertion({ source: 'jsonPath', property: '$.a', operator: 'exists' })], {
      response,
      json: () => ({ ok: false }),
    });
    expect(r!.passed).toBe(false);
    expect(r!.message).toMatch(/not valid JSON/);
  });

  it('checks schema validity', () => {
    const a = createAssertion({ source: 'schema', operator: 'isValid' });
    expect(evaluateAssertions([a], { response, json })[0]!.passed).toBe(false);
    expect(
      evaluateAssertions([a], { response, json, validation: { source: 'schema', schemaName: 's', valid: true, issues: [] } })[0]!.passed,
    ).toBe(true);
  });

  it('describes assertions', () => {
    expect(describeAssertion(createAssertion({ source: 'jsonPath', property: '$.id', operator: 'greaterThan', expected: '1' }))).toBe('$.id greater than 1');
    expect(describeAssertion(createAssertion({ source: 'header', property: 'ETag', operator: 'exists' }))).toBe('header "ETag" exists');
  });
});

describe('extractions', () => {
  it('extracts from JSON, headers, status and regex', () => {
    const results = applyExtractions(
      [
        createExtraction({ source: 'jsonPath', expression: '$.data.id', variable: 'itemId' }),
        createExtraction({ source: 'jsonPath', expression: '$.data.tags', variable: 'tags' }),
        createExtraction({ source: 'header', expression: 'x-request-id', variable: 'reqId', scope: 'runtime' }),
        createExtraction({ source: 'status', expression: '', variable: 'code' }),
        createExtraction({ source: 'bodyRegex', expression: '"name":"(\\w+)"', variable: 'name' }),
        createExtraction({ source: 'jsonPath', expression: '$.nope', variable: 'missing' }),
        createExtraction({ variable: '' }),
      ],
      response,
      json,
    );
    expect(results.map((r) => [r.variable, r.value, r.ok])).toEqual([
      ['itemId', '42', true],
      ['tags', '["x","y"]', true],
      ['reqId', 'req-1', true],
      ['code', '201', true],
      ['name', 'Ada', true],
      ['missing', undefined, false],
    ]);
    expect(results[2]!.scope).toBe('runtime');
  });
});
