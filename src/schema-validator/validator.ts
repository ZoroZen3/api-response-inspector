// JSON Schema validation with AJV. Supports draft-07, 2019-09 and 2020-12
// (selected by `$schema`), reports issues with JSON paths and friendly
// messages for missing required fields and unexpected types.

import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import Ajv2019 from 'ajv/dist/2019';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import type { ValidationIssue, ValidationReport } from '../shared/models';
import { jsonTypeOf, pointerToPath } from '../shared/jsonPath';

type AnyAjv = Ajv | Ajv2019 | Ajv2020;

export interface ValidateOptions {
  /** Report unexpected properties (additionalProperties: false) as warnings instead of errors. */
  additionalPropertiesAsWarnings?: boolean;
  source?: 'schema' | 'openapi';
}

const MAX_ISSUES = 500;

function createAjv<T extends AnyAjv>(Ctor: new (opts: object) => T): T {
  const ajv = new Ctor({
    allErrors: true,
    strict: false,
    verbose: true,
    validateFormats: true,
    discriminator: true,
    allowUnionTypes: true,
  });
  addFormats(ajv as unknown as Ajv);
  // OpenAPI annotations that AJV does not know about.
  for (const keyword of ['example', 'xml', 'externalDocs', 'nullable', 'x-nullable']) {
    try {
      ajv.addKeyword(keyword);
    } catch {
      // Already known to this dialect.
    }
  }
  return ajv;
}

export class SchemaValidator {
  private readonly ajv07 = createAjv(Ajv);
  private readonly ajv2019 = createAjv(Ajv2019);
  private readonly ajv2020 = createAjv(Ajv2020);
  private readonly cache = new WeakMap<object, ValidateFunction>();

  private pick(schema: Record<string, unknown>): AnyAjv {
    const dialect = typeof schema.$schema === 'string' ? schema.$schema : '';
    if (/draft-0[467]/.test(dialect)) return this.ajv07;
    if (/2019-09/.test(dialect)) return this.ajv2019;
    return this.ajv2020;
  }

  /** Returns a list of problems with the schema itself, or [] if it compiles. */
  checkSchema(schema: Record<string, unknown>): string[] {
    try {
      this.compile(schema);
      return [];
    } catch (err) {
      return [(err as Error).message];
    }
  }

  private compile(schema: Record<string, unknown>): ValidateFunction {
    const cached = this.cache.get(schema);
    if (cached) return cached;
    // Strip $id so the same schema can be compiled repeatedly without
    // "schema with key or id already exists" errors.
    const { $id: _ignored, ...rest } = schema;
    const fn = this.pick(schema).compile(rest);
    this.cache.set(schema, fn);
    return fn;
  }

  validate(schema: Record<string, unknown>, data: unknown, schemaName: string, options: ValidateOptions = {}): ValidationReport {
    const source = options.source ?? 'schema';
    let fn: ValidateFunction;
    try {
      fn = this.compile(schema);
    } catch (err) {
      return {
        source,
        schemaName,
        valid: false,
        issues: [{ path: '$', keyword: 'schema', severity: 'error', message: `The schema is invalid: ${(err as Error).message}` }],
      };
    }
    const valid = fn(data) as boolean;
    if (valid) return { source, schemaName, valid: true, issues: [] };
    const issues = toIssues(fn.errors ?? [], options);
    return {
      source,
      schemaName,
      valid: issues.every((i) => i.severity !== 'error'),
      issues: issues.slice(0, MAX_ISSUES),
      ...(issues.length > MAX_ISSUES ? { note: `Showing the first ${MAX_ISSUES} of ${issues.length} issues.` } : {}),
    };
  }
}

function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

export function toIssues(errors: readonly ErrorObject[], options: ValidateOptions = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const e of errors) {
    // anyOf/oneOf produce one summary error plus details; keep the details.
    if (e.keyword === 'anyOf' || e.keyword === 'oneOf' || e.keyword === 'if') continue;
    let path = pointerToPath(e.instancePath);
    let message = e.message ?? 'is invalid';
    let severity: ValidationIssue['severity'] = 'error';
    const params = e.params as Record<string, unknown>;
    switch (e.keyword) {
      case 'required': {
        const prop = String(params.missingProperty);
        path = pointerToPath(`${e.instancePath}/${escapePointer(prop)}`);
        message = `Missing required property "${prop}".`;
        break;
      }
      case 'type': {
        const expected = Array.isArray(params.type) ? (params.type as string[]).join(' or ') : String(params.type);
        message = `Expected ${expected} but got ${jsonTypeOf(e.data)}.`;
        break;
      }
      case 'additionalProperties': {
        const prop = String(params.additionalProperty);
        path = pointerToPath(`${e.instancePath}/${escapePointer(prop)}`);
        message = `Unexpected property "${prop}" (not declared in the schema).`;
        if (options.additionalPropertiesAsWarnings) severity = 'warning';
        break;
      }
      case 'enum': {
        const allowed = (params.allowedValues as unknown[] | undefined)?.map((v) => JSON.stringify(v)).join(', ');
        message = `Value ${JSON.stringify(e.data)} is not one of: ${allowed}.`;
        break;
      }
      case 'const':
        message = `Value must equal ${JSON.stringify(params.allowedValue)}.`;
        break;
      case 'format':
        message = `Value ${JSON.stringify(e.data)} does not match format "${String(params.format)}".`;
        break;
      default:
        message = message.charAt(0).toUpperCase() + message.slice(1) + (message.endsWith('.') ? '' : '.');
    }
    const key = `${path}|${e.keyword}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push({ path, message, keyword: e.keyword, severity });
  }
  return issues;
}
