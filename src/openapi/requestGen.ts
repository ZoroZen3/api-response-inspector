// Builds an ApiRequest from an OpenAPI operation.

import type { ApiRequest, AuthConfig, HttpMethod, KeyValue, RequestBody } from '../shared/models';
import { HTTP_METHODS } from '../shared/models';
import { createAssertion, createKeyValue, createRequest } from '../shared/defaults';
import { newId } from '../shared/ids';
import type { OperationInfo, OasParameter } from './operations';
import { sampleFromSchema } from './sample';

function paramValue(p: OasParameter): string {
  const v = p.example !== undefined ? p.example : sampleFromSchema(p.schema);
  if (v === null || v === undefined) return '';
  return typeof v === 'string' ? v : JSON.stringify(v);
}

function authFromSecurity(op: OperationInfo): { auth: AuthConfig; note?: string } {
  const s = op.security[0];
  if (!s) return { auth: { type: 'inherit' } };
  if (s.type === 'http' && s.scheme === 'bearer') return { auth: { type: 'bearer', prefix: 'Bearer' } };
  if (s.type === 'http' && s.scheme === 'basic') return { auth: { type: 'basic', username: '' } };
  if (s.type === 'apiKey' && (s.in === 'header' || s.in === 'query') && s.paramName) {
    return { auth: { type: 'apiKey', name: s.paramName, in: s.in } };
  }
  if (s.type === 'oauth2' || s.type === 'openIdConnect') {
    return { auth: { type: 'bearer', prefix: 'Bearer' }, note: `Security scheme "${s.name}" (${s.type}): paste an access token in the Auth tab.` };
  }
  return { auth: { type: 'inherit' }, note: `Security scheme "${s.name}" (${s.type}) is not supported automatically.` };
}

export function requestFromOperation(op: OperationInfo, specId: string): ApiRequest {
  const method: HttpMethod = (HTTP_METHODS as readonly string[]).includes(op.method) ? (op.method as HttpMethod) : 'GET';
  const path = op.path.replace(/\{([^}]+)\}/g, (_m, name: string) => `{{${name}}}`);
  const params: KeyValue[] = op.parameters
    .filter((p) => p.in === 'query')
    .map((p) => ({ ...createKeyValue(p.name, paramValue(p), p.required), ...(p.description ? { description: p.description } : {}) }));
  const headers: KeyValue[] = op.parameters
    .filter((p) => p.in === 'header' && !/^(accept|content-type|authorization)$/i.test(p.name))
    .map((p) => ({ ...createKeyValue(p.name, paramValue(p), p.required), ...(p.description ? { description: p.description } : {}) }));

  let body: RequestBody = { type: 'none' };
  const media = op.requestBody?.content ?? [];
  const json = media.find((m) => /json/i.test(m.contentType));
  const form = media.find((m) => m.contentType === 'application/x-www-form-urlencoded');
  const multipart = media.find((m) => m.contentType.startsWith('multipart/'));
  const xml = media.find((m) => /xml/i.test(m.contentType));
  const text = media.find((m) => m.contentType.startsWith('text/'));
  if (json) {
    const example = json.example !== undefined ? json.example : sampleFromSchema(json.schema);
    body = { type: 'json', text: JSON.stringify(example ?? {}, null, 2) };
    if (json.contentType !== 'application/json') headers.push(createKeyValue('Content-Type', json.contentType));
  } else if (form) {
    const sample = sampleFromSchema(form.schema);
    const fields = sample && typeof sample === 'object' && !Array.isArray(sample)
      ? Object.entries(sample).map(([k, v]) => createKeyValue(k, typeof v === 'string' ? v : JSON.stringify(v)))
      : [];
    body = { type: 'form-urlencoded', fields };
  } else if (multipart) {
    const props = multipart.schema && typeof multipart.schema.properties === 'object' && multipart.schema.properties ? (multipart.schema.properties as Record<string, Record<string, unknown>>) : {};
    body = {
      type: 'multipart',
      fields: Object.entries(props).map(([k, s]) => {
        const isFile = s?.format === 'binary' || s?.format === 'base64' || s?.contentMediaType !== undefined;
        const sample = isFile ? '' : sampleFromSchema(s);
        return { id: newId(), key: k, enabled: true, kind: isFile ? ('file' as const) : ('text' as const), value: typeof sample === 'string' ? sample : sample == null ? '' : JSON.stringify(sample) };
      }),
    };
  } else if (xml) {
    body = { type: 'xml', text: typeof xml.example === 'string' ? xml.example : '' };
  } else if (text) {
    body = { type: 'text', text: typeof text.example === 'string' ? text.example : '' };
  }

  const { auth, note } = authFromSecurity(op);
  const success = op.responses.find((r) => /^2\d\d$/.test(r.status));
  const assertions = [];
  if (success) assertions.push(createAssertion({ source: 'status', operator: 'equals', expected: success.status }));
  if (success?.content.some((c) => c.schema)) assertions.push(createAssertion({ source: 'schema', operator: 'isValid', expected: '' }));

  const descriptionParts = [op.summary, op.description, note].filter((s): s is string => !!s && s.trim() !== '');
  return createRequest({
    name: op.summary?.trim() || op.operationId || op.key,
    description: descriptionParts.join('\n\n'),
    method,
    url: `{{baseUrl}}${path}`,
    params,
    headers,
    body,
    auth,
    assertions,
    openapi: { specId, operationKey: op.key },
  });
}
