// Parses OpenAPI 3.0/3.1 documents (JSON or YAML) and resolves internal $refs.

import { parse as parseYaml } from 'yaml';

export type OasDocument = Record<string, unknown>;

export interface ParsedSpec {
  document: OasDocument;
  specVersion: string;
  title: string;
  apiVersion: string;
  servers: string[];
}

export class OpenApiError extends Error {}

export function parseOpenApi(text: string): ParsedSpec {
  let data: unknown;
  const trimmed = text.trimStart();
  try {
    data = trimmed.startsWith('{') ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 100, prettyErrors: true });
  } catch (err) {
    throw new OpenApiError(`Could not parse the document: ${(err as Error).message}`);
  }
  if (!isRecord(data)) throw new OpenApiError('The document is not an object.');
  if (typeof data.swagger === 'string') {
    throw new OpenApiError(`Swagger ${data.swagger} documents are not supported. Convert the document to OpenAPI 3.x first (for example with swagger2openapi).`);
  }
  const version = typeof data.openapi === 'string' ? data.openapi : '';
  if (!/^3\.[01]\.\d+/.test(version)) {
    throw new OpenApiError(version ? `OpenAPI version ${version} is not supported (3.0.x and 3.1.x are).` : 'Missing "openapi" version field; this is not an OpenAPI 3.x document.');
  }
  if (!isRecord(data.paths) && !isRecord(data.webhooks)) {
    throw new OpenApiError('The document has no "paths".');
  }
  const info = isRecord(data.info) ? data.info : {};
  const servers = Array.isArray(data.servers)
    ? data.servers.filter(isRecord).map((s) => expandServerUrl(s)).filter((u): u is string => !!u)
    : [];
  return {
    document: data,
    specVersion: version,
    title: typeof info.title === 'string' && info.title.trim() ? info.title : 'Untitled API',
    apiVersion: typeof info.version === 'string' ? info.version : String(info.version ?? ''),
    servers,
  };
}

/** Substitutes server variables with their defaults. */
function expandServerUrl(server: Record<string, unknown>): string | undefined {
  if (typeof server.url !== 'string') return undefined;
  const vars = isRecord(server.variables) ? server.variables : {};
  return server.url.replace(/\{([^}]+)\}/g, (m, name: string) => {
    const v = vars[name];
    return isRecord(v) && v.default !== undefined ? String(v.default) : m;
  });
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Resolves a local JSON pointer such as "#/components/schemas/Pet". */
export function resolvePointer(doc: unknown, ref: string): unknown {
  if (!ref.startsWith('#')) return undefined;
  const parts = ref
    .slice(1)
    .split('/')
    .slice(1)
    .map((p) => decodeURIComponent(p).replace(/~1/g, '/').replace(/~0/g, '~'));
  let current: unknown = doc;
  for (const part of parts) {
    if (Array.isArray(current)) current = current[Number(part)];
    else if (isRecord(current)) current = current[part];
    else return undefined;
  }
  return current;
}

export interface DerefOptions {
  /** Maximum nesting depth before giving up (protects against huge graphs). */
  maxDepth?: number;
}

/**
 * Returns a deep copy of `node` with every internal $ref replaced by its
 * target. Circular references are replaced by an empty schema `{}` carrying
 * an `x-circular-ref` marker, so validation stays permissive at that point.
 * External references (other files/URLs) are left in place and reported.
 */
export function dereference(node: unknown, doc: OasDocument, options: DerefOptions = {}, external: Set<string> = new Set()): unknown {
  const maxDepth = options.maxDepth ?? 64;
  const walk = (value: unknown, stack: string[], depth: number): unknown => {
    if (depth > maxDepth) return {};
    if (Array.isArray(value)) return value.map((v) => walk(v, stack, depth + 1));
    if (!isRecord(value)) return value;
    if (typeof value.$ref === 'string') {
      const ref = value.$ref;
      if (!ref.startsWith('#')) {
        external.add(ref);
        return {};
      }
      if (stack.includes(ref)) return { 'x-circular-ref': ref };
      const target = resolvePointer(doc, ref);
      if (target === undefined) return { 'x-unresolved-ref': ref };
      // Sibling keywords next to $ref (allowed in 3.1) are merged over the target.
      const { $ref: _ref, ...siblings } = value;
      const resolved = walk(target, [...stack, ref], depth + 1);
      return isRecord(resolved) && Object.keys(siblings).length > 0 ? { ...resolved, ...(walk(siblings, stack, depth + 1) as object) } : resolved;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = walk(v, stack, depth + 1);
    return out;
  };
  return walk(node, [], 0);
}
