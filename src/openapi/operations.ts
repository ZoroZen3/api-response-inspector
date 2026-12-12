// Lists operations from an OpenAPI document in a normalised form.

import { dereference, isRecord, type OasDocument } from './parse';

export const OAS_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const;

export interface OasParameter {
  name: string;
  in: 'query' | 'header' | 'path' | 'cookie';
  required: boolean;
  description?: string;
  deprecated?: boolean;
  schema?: Record<string, unknown>;
  example?: unknown;
}

export interface OasMediaType {
  contentType: string;
  schema?: Record<string, unknown>;
  example?: unknown;
}

export interface OasResponse {
  status: string;
  description: string;
  content: OasMediaType[];
}

export interface OasSecurityScheme {
  name: string;
  type: string;
  scheme?: string;
  in?: string;
  paramName?: string;
  bearerFormat?: string;
}

export interface OperationInfo {
  /** "GET /pets/{petId}" */
  key: string;
  method: string;
  path: string;
  operationId?: string;
  summary?: string;
  description?: string;
  tags: string[];
  deprecated: boolean;
  parameters: OasParameter[];
  requestBody?: { required: boolean; description?: string; content: OasMediaType[] };
  responses: OasResponse[];
  security: OasSecurityScheme[];
}

function mediaTypes(content: unknown): OasMediaType[] {
  if (!isRecord(content)) return [];
  return Object.entries(content).map(([contentType, media]) => {
    const m = isRecord(media) ? media : {};
    let example = m.example;
    if (example === undefined && isRecord(m.examples)) {
      const first = Object.values(m.examples)[0];
      if (isRecord(first) && 'value' in first) example = first.value;
    }
    return {
      contentType,
      ...(isRecord(m.schema) ? { schema: m.schema } : {}),
      ...(example !== undefined ? { example } : {}),
    };
  });
}

function parameters(raw: unknown): OasParameter[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).flatMap((p) => {
    if (typeof p.name !== 'string' || typeof p.in !== 'string') return [];
    if (!['query', 'header', 'path', 'cookie'].includes(p.in)) return [];
    return [
      {
        name: p.name,
        in: p.in as OasParameter['in'],
        required: p.in === 'path' ? true : p.required === true,
        ...(typeof p.description === 'string' ? { description: p.description } : {}),
        ...(p.deprecated === true ? { deprecated: true } : {}),
        ...(isRecord(p.schema) ? { schema: p.schema } : {}),
        ...(p.example !== undefined ? { example: p.example } : {}),
      },
    ];
  });
}

function securitySchemes(doc: OasDocument, requirements: unknown): OasSecurityScheme[] {
  const components = isRecord(doc.components) ? doc.components : {};
  const schemes = isRecord(components.securitySchemes) ? (dereference(components.securitySchemes, doc) as Record<string, unknown>) : {};
  if (!Array.isArray(requirements)) return [];
  const out: OasSecurityScheme[] = [];
  for (const req of requirements) {
    if (!isRecord(req)) continue;
    for (const name of Object.keys(req)) {
      const s = schemes[name];
      if (!isRecord(s) || typeof s.type !== 'string') continue;
      out.push({
        name,
        type: s.type,
        ...(typeof s.scheme === 'string' ? { scheme: s.scheme.toLowerCase() } : {}),
        ...(typeof s.in === 'string' ? { in: s.in } : {}),
        ...(typeof s.name === 'string' ? { paramName: s.name } : {}),
        ...(typeof s.bearerFormat === 'string' ? { bearerFormat: s.bearerFormat } : {}),
      });
    }
  }
  return out;
}

export function listOperations(doc: OasDocument): OperationInfo[] {
  const paths = isRecord(doc.paths) ? doc.paths : {};
  const ops: OperationInfo[] = [];
  for (const [path, rawItem] of Object.entries(paths)) {
    const item = dereference(rawItem, doc);
    if (!isRecord(item)) continue;
    const shared = parameters(item.parameters);
    for (const method of OAS_METHODS) {
      const op = item[method];
      if (!isRecord(op)) continue;
      // Operation-level parameters override path-level ones with the same name+location.
      const own = parameters(op.parameters);
      const merged = [...shared.filter((s) => !own.some((o) => o.name === s.name && o.in === s.in)), ...own];
      const body = isRecord(op.requestBody) ? op.requestBody : undefined;
      const responses = isRecord(op.responses)
        ? Object.entries(op.responses).map(([status, r]) => {
            const resp = isRecord(r) ? r : {};
            return { status, description: typeof resp.description === 'string' ? resp.description : '', content: mediaTypes(resp.content) };
          })
        : [];
      ops.push({
        key: `${method.toUpperCase()} ${path}`,
        method: method.toUpperCase(),
        path,
        ...(typeof op.operationId === 'string' ? { operationId: op.operationId } : {}),
        ...(typeof op.summary === 'string' ? { summary: op.summary } : {}),
        ...(typeof op.description === 'string' ? { description: op.description } : {}),
        tags: Array.isArray(op.tags) ? op.tags.filter((t): t is string => typeof t === 'string') : [],
        deprecated: op.deprecated === true,
        parameters: merged,
        ...(body
          ? {
              requestBody: {
                required: body.required === true,
                ...(typeof body.description === 'string' ? { description: body.description } : {}),
                content: mediaTypes(body.content),
              },
            }
          : {}),
        responses,
        security: securitySchemes(doc, op.security ?? doc.security),
      });
    }
  }
  return ops;
}

export function findOperation(doc: OasDocument, key: string): OperationInfo | undefined {
  return listOperations(doc).find((o) => o.key === key);
}

/** Groups operations by their first tag ("Other" when untagged). */
export function groupByTag(ops: OperationInfo[]): Map<string, OperationInfo[]> {
  const groups = new Map<string, OperationInfo[]>();
  for (const op of ops) {
    const tag = op.tags[0] ?? 'Other';
    const list = groups.get(tag) ?? [];
    list.push(op);
    groups.set(tag, list);
  }
  return groups;
}
