// Validates an actual response against the operation's documented responses.

import type { ValidationIssue, ValidationReport } from '../shared/models';
import type { SchemaValidator } from '../schema-validator/validator';
import type { OasDocument } from './parse';
import { dereference } from './parse';
import type { OperationInfo, OasResponse } from './operations';
import { toJsonSchema } from './schemaConvert';

export function pickResponse(op: OperationInfo, status: number): OasResponse | undefined {
  const exact = op.responses.find((r) => r.status === String(status));
  if (exact) return exact;
  const range = op.responses.find((r) => r.status.toUpperCase() === `${String(status)[0]}XX`);
  if (range) return range;
  return op.responses.find((r) => r.status === 'default');
}

function mediaMatches(declared: string, actual: string): boolean {
  const a = actual.split(';')[0]!.trim().toLowerCase();
  const d = declared.toLowerCase();
  if (d === a || d === '*/*') return true;
  if (d.endsWith('/*')) return a.startsWith(d.slice(0, -1));
  return false;
}

export function validateAgainstOperation(params: {
  doc: OasDocument;
  specVersion: string;
  op: OperationInfo;
  status: number;
  contentType: string;
  body: { ok: true; value: unknown } | { ok: false };
  validator: SchemaValidator;
  name: string;
}): ValidationReport {
  const { op, status, contentType, validator, name } = params;
  const issues: ValidationIssue[] = [];
  const response = pickResponse(op, status);
  if (!response) {
    return {
      source: 'openapi',
      schemaName: name,
      valid: false,
      issues: [
        {
          path: '$',
          keyword: 'status',
          severity: 'error',
          message: `Status ${status} is not documented for ${op.key}. Documented: ${op.responses.map((r) => r.status).join(', ') || 'none'}.`,
        },
      ],
    };
  }
  if (response.content.length === 0) {
    return {
      source: 'openapi',
      schemaName: name,
      valid: true,
      issues: [],
      note: `Response ${response.status} declares no body schema.`,
    };
  }
  const media = response.content.find((m) => mediaMatches(m.contentType, contentType));
  if (!media) {
    issues.push({
      path: '$',
      keyword: 'contentType',
      severity: 'error',
      message: `Content-Type "${contentType || '(none)'}" is not documented for status ${response.status}. Expected: ${response.content.map((m) => m.contentType).join(', ')}.`,
    });
    return { source: 'openapi', schemaName: name, valid: false, issues };
  }
  if (!media.schema) {
    return { source: 'openapi', schemaName: name, valid: true, issues: [], note: `No schema is declared for ${media.contentType}.` };
  }
  if (!/json/i.test(media.contentType)) {
    return { source: 'openapi', schemaName: name, valid: true, issues: [], note: `Schema validation is only performed for JSON bodies (${media.contentType}).` };
  }
  if (!params.body.ok) {
    return {
      source: 'openapi',
      schemaName: name,
      valid: false,
      issues: [{ path: '$', keyword: 'json', severity: 'error', message: 'The response body is not valid JSON.' }],
    };
  }
  const external = new Set<string>();
  const schema = toJsonSchema(dereference(media.schema, params.doc, {}, external), params.specVersion);
  const report = validator.validate(schema, params.body.value, name, { source: 'openapi' });
  const notes = [`Validated against ${op.key} → ${response.status} (${media.contentType}).`];
  if (external.size > 0) notes.push(`External $refs were not resolved: ${[...external].join(', ')}.`);
  return { ...report, note: [report.note, ...notes].filter(Boolean).join(' ') };
}
