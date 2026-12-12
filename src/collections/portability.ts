// Import/export of collections as portable JSON files.
//
// Export never includes secrets: auth secrets live in SecretStorage and are
// not part of the collection, and hand-typed sensitive values (Authorization
// headers, api_key params, password fields...) are replaced by [REDACTED]
// unless they are pure {{variable}} references. The caller gets a report of
// everything that was redacted.
//
// Import accepts this extension's format and Postman Collection v2.0/v2.1.
// Imported collections always get fresh ids. Credentials found in a Postman
// file are returned as `pendingSecrets` so the caller can move them into
// SecretStorage instead of keeping them in the collection.

import type { ApiRequest, AuthConfig, Collection, CollectionItem, KeyValue, RequestBody } from '../shared/models';
import { COLLECTION_FORMAT, CollectionExportFileSchema, CollectionSchema, formatZodError, type CollectionExportFile } from '../shared/validation';
import { redactKeyValues, type RedactionReport } from '../shared/redaction';
import { cloneJson, createCollection, createFolder, createKeyValue, createRequest } from '../shared/defaults';
import { HTTP_METHODS, type HttpMethod } from '../shared/models';
import { cloneItemWithNewIds, walkRequests } from './collectionOps';
import type { AuthSecretField } from '../storage/secretStore';
import { newId } from '../shared/ids';
import { syncParamsFromUrl } from '../shared/urlParams';

export interface ExportResult {
  file: CollectionExportFile;
  report: RedactionReport;
}

export function exportCollection(collection: Collection): ExportResult {
  const report: RedactionReport = { redacted: [] };
  const copy = cloneJson(collection);
  copy.variables = redactKeyValues(copy.variables, 'Collection variable', report);
  for (const { request, ancestors } of walkRequests(copy.items)) {
    const where = [...ancestors.map((a) => a.name), request.name].join(' / ');
    request.headers = redactKeyValues(request.headers, `${where} › header`, report);
    request.params = redactKeyValues(request.params, `${where} › query parameter`, report);
    if (request.body.type === 'form-urlencoded') {
      request.body.fields = redactKeyValues(request.body.fields, `${where} › form field`, report);
    } else if (request.body.type === 'multipart') {
      const rows = request.body.fields.map((f) => ({ id: f.id, key: f.key, value: f.kind === 'text' ? f.value : '', enabled: f.enabled }));
      const redacted = redactKeyValues(rows, `${where} › form field`, report);
      request.body.fields = request.body.fields.map((f, i) => (f.kind === 'text' ? { ...f, value: redacted[i]!.value } : f));
    }
  }
  return {
    file: { format: COLLECTION_FORMAT, formatVersion: 1, exportedAt: new Date().toISOString(), collection: copy },
    report,
  };
}

export interface PendingSecret {
  ownerId: string;
  field: AuthSecretField;
  value: string;
}

export interface ImportResult {
  collection: Collection;
  warnings: string[];
  pendingSecrets: PendingSecret[];
  source: 'native' | 'postman';
  hasScripts: boolean;
}

export class ImportError extends Error {}

export function importCollection(text: string): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new ImportError(`The file is not valid JSON: ${(err as Error).message}`);
  }
  if (isRecord(data) && data.format === COLLECTION_FORMAT) {
    const parsed = CollectionExportFileSchema.safeParse(data);
    if (!parsed.success) throw new ImportError(`The collection file is invalid: ${formatZodError(parsed.error)}`);
    return finishNative(parsed.data.collection);
  }
  if (isRecord(data) && isRecord(data.info) && Array.isArray(data.item)) {
    return importPostman(data);
  }
  // A bare collection object (e.g. copied from storage).
  if (isRecord(data) && Array.isArray(data.items) && typeof data.name === 'string') {
    const parsed = CollectionSchema.safeParse(data);
    if (parsed.success) return finishNative(parsed.data);
  }
  throw new ImportError('Unrecognised file. Expected an API Response Inspector collection or a Postman Collection v2.x file.');
}

function finishNative(collection: Collection): ImportResult {
  const fresh: Collection = {
    ...collection,
    id: newId(),
    items: collection.items.map((item) => cloneItemWithNewIds(item)),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  let hasScripts = false;
  for (const { request } of walkRequests(fresh.items)) {
    if (request.scripts.preRequest.trim() || request.scripts.postResponse.trim()) hasScripts = true;
  }
  const warnings: string[] = [];
  if (hasScripts) warnings.push('This collection contains scripts. Each script asks for your approval before it first runs.');
  return { collection: fresh, warnings, pendingSecrets: [], source: 'native', hasScripts };
}

// ---------------------------------------------------------------------------
// Postman Collection v2.x
// ---------------------------------------------------------------------------

type Rec = Record<string, unknown>;

function isRecord(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : fallback;
}

function description(v: unknown): string {
  if (typeof v === 'string') return v;
  if (isRecord(v)) return str(v.content);
  return '';
}

function kvList(v: unknown): KeyValue[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isRecord).map((row) => ({ ...createKeyValue(str(row.key), str(row.value), row.disabled !== true) }));
}

function authParams(v: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (Array.isArray(v)) {
    for (const p of v) if (isRecord(p)) map.set(str(p.key), str(p.value));
  } else if (isRecord(v)) {
    for (const [k, val] of Object.entries(v)) map.set(k, str(val));
  }
  return map;
}

function convertAuth(raw: unknown, ownerId: string, pending: PendingSecret[], warnings: string[], where: string, inheritByDefault: boolean): AuthConfig {
  if (!isRecord(raw)) return inheritByDefault ? { type: 'inherit' } : { type: 'none' };
  const type = str(raw.type);
  const params = authParams(raw[type]);
  switch (type) {
    case 'noauth':
      return { type: 'none' };
    case 'bearer': {
      const token = params.get('token') ?? '';
      if (token) pending.push({ ownerId, field: 'token', value: token });
      return { type: 'bearer', prefix: 'Bearer' };
    }
    case 'basic': {
      const password = params.get('password') ?? '';
      if (password) pending.push({ ownerId, field: 'password', value: password });
      return { type: 'basic', username: params.get('username') ?? '' };
    }
    case 'apikey': {
      const value = params.get('value') ?? '';
      if (value) pending.push({ ownerId, field: 'apiKey', value });
      return { type: 'apiKey', name: params.get('key') ?? 'X-API-Key', in: params.get('in') === 'query' ? 'query' : 'header' };
    }
    default:
      warnings.push(`${where}: auth type "${type}" is not supported and was skipped.`);
      return { type: 'none' };
  }
}

function convertBody(raw: unknown, warnings: string[], where: string): RequestBody {
  if (!isRecord(raw)) return { type: 'none' };
  const mode = str(raw.mode);
  switch (mode) {
    case 'raw': {
      const text = str(raw.raw);
      const lang = isRecord(raw.options) && isRecord(raw.options.raw) ? str(raw.options.raw.language) : '';
      if (lang === 'json' || (lang === '' && /^\s*[[{]/.test(text))) return { type: 'json', text };
      if (lang === 'xml') return { type: 'xml', text };
      return { type: 'text', text };
    }
    case 'urlencoded':
      return { type: 'form-urlencoded', fields: kvList(raw.urlencoded) };
    case 'formdata': {
      const fields = Array.isArray(raw.formdata) ? raw.formdata.filter(isRecord) : [];
      return {
        type: 'multipart',
        fields: fields.map((f) => {
          const isFile = str(f.type) === 'file';
          if (isFile) warnings.push(`${where}: file field "${str(f.key)}" was imported without a file; choose the file again.`);
          return {
            id: newId(),
            key: str(f.key),
            enabled: f.disabled !== true,
            kind: isFile ? ('file' as const) : ('text' as const),
            value: isFile ? '' : str(f.value),
          };
        }),
      };
    }
    case 'graphql': {
      const gql = isRecord(raw.graphql) ? raw.graphql : {};
      let variables: unknown;
      try {
        variables = typeof gql.variables === 'string' && gql.variables.trim() ? JSON.parse(gql.variables) : {};
      } catch {
        variables = {};
      }
      return { type: 'json', text: JSON.stringify({ query: str(gql.query), variables }, null, 2) };
    }
    case '':
      return { type: 'none' };
    default:
      warnings.push(`${where}: body mode "${mode}" is not supported; the body was skipped.`);
      return { type: 'none' };
  }
}

function convertRequest(raw: Rec, pending: PendingSecret[], warnings: string[], path: string): ApiRequest {
  const name = str(raw.name, 'Request');
  const where = path ? `${path} / ${name}` : name;
  const req = isRecord(raw.request) ? raw.request : typeof raw.request === 'string' ? { url: raw.request } : {};
  const methodRaw = str(req.method, 'GET').toUpperCase();
  const method: HttpMethod = (HTTP_METHODS as readonly string[]).includes(methodRaw) ? (methodRaw as HttpMethod) : 'GET';
  if (methodRaw !== method) warnings.push(`${where}: method ${methodRaw} is not supported; using GET.`);
  let url = '';
  let params: KeyValue[] = [];
  if (typeof req.url === 'string') {
    url = req.url;
  } else if (isRecord(req.url)) {
    url = str(req.url.raw);
    if (Array.isArray(req.url.query)) {
      // Prefer the structured query list (it carries the disabled flag).
      params = kvList(req.url.query);
      url = url.split('?')[0] ?? url;
    }
  }
  if (params.length === 0) {
    const synced = syncParamsFromUrl(url, []);
    url = synced.url;
    params = synced.params;
  }
  const request = createRequest({
    name,
    description: description(req.description),
    method,
    url,
    params,
    headers: kvList(req.header),
    body: convertBody(req.body, warnings, where),
  });
  request.auth = convertAuth(req.auth, request.id, pending, warnings, where, true);
  if (Array.isArray(raw.event) && raw.event.length > 0) {
    warnings.push(`${where}: Postman scripts use a different API and were not imported. Re-create them as assertions or scripts.`);
  }
  return request;
}

function convertItems(items: unknown[], pending: PendingSecret[], warnings: string[], path: string): CollectionItem[] {
  const out: CollectionItem[] = [];
  for (const raw of items) {
    if (!isRecord(raw)) continue;
    if (Array.isArray(raw.item)) {
      const folder = createFolder(str(raw.name, 'Folder'));
      folder.description = description(raw.description);
      folder.auth = convertAuth(raw.auth, folder.id, pending, warnings, folder.name, true);
      folder.items = convertItems(raw.item, pending, warnings, path ? `${path} / ${folder.name}` : folder.name);
      out.push(folder);
    } else {
      out.push({ kind: 'request', request: convertRequest(raw, pending, warnings, path) });
    }
  }
  return out;
}

function importPostman(data: Rec): ImportResult {
  const info = data.info as Rec;
  const schema = str(info.schema);
  const warnings: string[] = [];
  if (schema && !/v2\.[01]/.test(schema)) {
    warnings.push(`Unrecognised Postman schema "${schema}"; the import may be incomplete.`);
  }
  const pending: PendingSecret[] = [];
  const collection = createCollection(str(info.name, 'Imported collection'));
  collection.description = description(info.description);
  collection.auth = convertAuth(data.auth, collection.id, pending, warnings, 'Collection', false);
  collection.variables = kvList(data.variable);
  collection.items = convertItems(data.item as unknown[], pending, warnings, '');
  if (Array.isArray(data.event) && data.event.length > 0) {
    warnings.push('Collection-level Postman scripts were not imported.');
  }
  if (pending.length > 0) {
    warnings.push(`${pending.length} credential(s) from the file were moved to VS Code secure storage.`);
  }
  return { collection, warnings, pendingSecrets: pending, source: 'postman', hasScripts: false };
}
