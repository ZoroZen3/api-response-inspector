// Declarative assertions (regression tests) evaluated against a response.

import type { ApiResponse, Assertion, AssertionResult, ValidationReport } from '../shared/models';
import { isMultiMatchPath, jsonTypeOf, queryJsonPath } from '../shared/jsonPath';
import { getHeader } from '../response-inspector/analyze';
import { truncate } from '../shared/format';

export interface AssertionContext {
  response: ApiResponse;
  /** Lazily parsed JSON body; undefined when the body is not JSON. */
  json: () => { ok: true; value: unknown } | { ok: false };
  validation?: ValidationReport;
}

const NOT_FOUND = Symbol('not-found');
type Actual = unknown | typeof NOT_FOUND;

export function describeAssertion(a: Assertion): string {
  const subject =
    a.source === 'header' ? `header "${a.property}"` : a.source === 'jsonPath' ? a.property || '$' : a.source === 'responseTime' ? 'response time (ms)' : a.source === 'contentType' ? 'content type' : a.source === 'size' ? 'body size (bytes)' : a.source;
  const op = a.operator.replace(/([A-Z])/g, ' $1').toLowerCase();
  const needsExpected = !['exists', 'notExists', 'isValid'].includes(a.operator);
  return needsExpected ? `${subject} ${op} ${a.expected}` : `${subject} ${op}`;
}

function resolveActual(a: Assertion, ctx: AssertionContext): Actual {
  const r = ctx.response;
  switch (a.source) {
    case 'status':
      return r.status;
    case 'responseTime':
      return r.timings.total;
    case 'header': {
      const v = getHeader(r.headers, a.property);
      return v === undefined ? NOT_FOUND : v;
    }
    case 'contentType':
      return getHeader(r.headers, 'content-type') ?? NOT_FOUND;
    case 'size':
      return r.body.size;
    case 'body':
      return r.body.text ?? '';
    case 'jsonPath': {
      const parsed = ctx.json();
      if (!parsed.ok) throw new Error('The response body is not valid JSON.');
      const path = a.property.trim() || '$';
      const matches = queryJsonPath(parsed.value, path);
      if (matches.length === 0) return NOT_FOUND;
      return isMultiMatchPath(path) ? matches : matches[0];
    }
    case 'schema':
      return ctx.validation ? ctx.validation.valid : NOT_FOUND;
  }
}

function parseExpected(expected: string): unknown {
  const trimmed = expected.trim();
  if (trimmed === '') return '';
  try {
    return JSON.parse(trimmed);
  } catch {
    return expected;
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === 'object') {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const ak = Object.keys(ao);
    const bk = Object.keys(bo);
    return ak.length === bk.length && ak.every((k) => Object.prototype.hasOwnProperty.call(bo, k) && deepEqual(ao[k], bo[k]));
  }
  return false;
}

function looseEquals(actual: unknown, expected: string): boolean {
  if (typeof actual === 'string') {
    // Compare strings literally, but allow quoting the expected value.
    if (actual === expected) return true;
    const parsed = parseExpected(expected);
    return typeof parsed === 'string' && parsed === actual;
  }
  const parsed = parseExpected(expected);
  if (typeof actual === 'number' && typeof parsed === 'number') return actual === parsed;
  return deepEqual(actual, parsed);
}

function toNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n)) throw new Error(`"${String(value)}" is not a number.`);
  return n;
}

function stringify(value: unknown): string {
  if (value === NOT_FOUND) return '(not found)';
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? String(value);
}

function toRegExp(pattern: string): RegExp {
  const m = /^\/(.*)\/([dgimsuy]*)$/s.exec(pattern.trim());
  return m ? new RegExp(m[1]!, m[2]) : new RegExp(pattern);
}

function check(a: Assertion, actual: Actual): boolean {
  const found = actual !== NOT_FOUND;
  switch (a.operator) {
    case 'exists':
      return found;
    case 'notExists':
      return !found;
    case 'isValid':
      return actual === true;
  }
  if (!found) return a.operator === 'notEquals' || a.operator === 'notContains';
  switch (a.operator) {
    case 'equals':
      return looseEquals(actual, a.expected);
    case 'notEquals':
      return !looseEquals(actual, a.expected);
    case 'contains':
    case 'notContains': {
      let contains: boolean;
      if (Array.isArray(actual)) {
        const needle = parseExpected(a.expected);
        contains = actual.some((v) => deepEqual(v, needle) || (typeof v === 'string' && v === a.expected));
      } else {
        contains = stringify(actual).includes(a.expected);
      }
      return a.operator === 'contains' ? contains : !contains;
    }
    case 'lessThan':
      return toNumber(actual) < toNumber(a.expected);
    case 'lessThanOrEqual':
      return toNumber(actual) <= toNumber(a.expected);
    case 'greaterThan':
      return toNumber(actual) > toNumber(a.expected);
    case 'greaterThanOrEqual':
      return toNumber(actual) >= toNumber(a.expected);
    case 'matches':
      return toRegExp(a.expected).test(stringify(actual));
    case 'isType': {
      const expected = a.expected.trim().toLowerCase();
      if (expected === 'integer') return typeof actual === 'number' && Number.isInteger(actual);
      return jsonTypeOf(actual) === expected;
    }
  }
  return false;
}

export function evaluateAssertions(assertions: readonly Assertion[], ctx: AssertionContext): AssertionResult[] {
  const results: AssertionResult[] = [];
  for (const a of assertions) {
    if (!a.enabled) continue;
    const label = describeAssertion(a);
    try {
      if (a.source === 'schema' && !ctx.validation) {
        results.push({ assertionId: a.id, label, passed: false, message: 'No schema or OpenAPI operation is attached to this request.' });
        continue;
      }
      const actual = resolveActual(a, ctx);
      const passed = check(a, actual);
      const actualText = truncate(stringify(actual), 200);
      results.push({
        assertionId: a.id,
        label,
        passed,
        actual: actualText,
        message: passed ? 'Passed' : `Expected ${label}, got ${actualText}`,
      });
    } catch (err) {
      results.push({ assertionId: a.id, label, passed: false, message: (err as Error).message });
    }
  }
  return results;
}
