// Turns an ApiRequest plus its context into a PreparedRequest that the HTTP
// client can send: variables substituted, auth applied, body serialised,
// URL validated.

import type { ApiRequest, HttpHeader, HttpMethod, RequestSettings } from '../shared/models';
import type { VariableResolver } from '../environments/variables';
import { applyAuth, type AuthOwner } from '../authentication/auth';
import type { SecretStore } from '../storage/secretStore';
import { buildQueryString, splitUrl, parseQueryString } from '../shared/urlParams';
import { buildBody, type FileReader } from './body';
import { RequestError } from './errors';
import { validateUrl } from './urlValidation';

export interface PreparedRequest {
  method: HttpMethod;
  url: URL;
  headers: HttpHeader[];
  body: Buffer | null;
  bodyPreview?: string;
  settings: RequestSettings;
  /** Resolved secret values (for log scrubbing). */
  secretValues: string[];
  /**
   * Lower-case names of headers that carry credentials: set by the auth
   * settings, or containing a secret value. They are dropped on cross-origin
   * redirects even when the name does not look sensitive.
   */
  credentialHeaders: string[];
  warnings: string[];
  unresolved: string[];
}

export interface PrepareContext {
  resolver: VariableResolver;
  secrets: SecretStore;
  /** Effective auth (already resolved through inheritance). */
  auth: AuthOwner;
  readFile: FileReader;
  /** Base URL of the active environment, used for relative URLs ("/users"). */
  baseUrl?: string;
  userAgent?: string;
  /** Values of secret variables, to recognise headers that contain them. */
  secretVariableValues?: readonly string[];
}

const DEFAULT_ACCEPT_ENCODING = 'gzip, deflate, br';

function hasHeader(headers: readonly HttpHeader[], name: string): boolean {
  const lower = name.toLowerCase();
  return headers.some((h) => h.name.toLowerCase() === lower);
}

function joinUrl(base: string, relative: string): string {
  return `${base.replace(/\/+$/, '')}/${relative.replace(/^\/+/, '')}`;
}

export async function prepareRequest(request: ApiRequest, ctx: PrepareContext): Promise<PreparedRequest> {
  const unresolved = new Set<string>();
  const warnings: string[] = [];
  const sub = (text: string): string => {
    const r = ctx.resolver.substitute(text);
    for (const n of r.unresolved) unresolved.add(n);
    return r.text;
  };

  // URL: substitute, resolve relative paths against the environment base URL.
  let rawUrl = sub(request.url.trim());
  if (rawUrl.startsWith('/')) {
    const base = ctx.baseUrl ? sub(ctx.baseUrl.trim()) : '';
    if (base === '') {
      throw new RequestError('INVALID_URL', `"${request.url}" is a relative URL but no base URL is set.`, {
        hint: 'Set a base URL on the active environment, or enter a full URL.',
      });
    }
    rawUrl = joinUrl(base, rawUrl);
  }

  // Query: params typed directly into the URL plus enabled param rows.
  const { base, query } = splitUrl(rawUrl);
  const pairs: Array<{ key: string; value: string }> = [];
  if (query) pairs.push(...parseQueryString(query));
  for (const p of request.params) {
    if (p.enabled && p.key !== '') pairs.push({ key: sub(p.key), value: sub(p.value) });
  }

  // Auth may add headers or query parameters.
  const auth = await applyAuth(ctx.auth, ctx.secrets, ctx.resolver);
  for (const n of auth.unresolved) unresolved.add(n);
  warnings.push(...auth.warnings);
  pairs.push(...auth.query);

  const queryString = buildQueryString(pairs);
  const fullUrl = queryString ? `${base}?${queryString}` : base;

  if (unresolved.size > 0 && /\{\{/.test(fullUrl)) {
    throw new RequestError('VARIABLE_ERROR', `Unresolved variable(s) in URL: ${[...unresolved].join(', ')}`, {
      hint: 'Define the variables in the active environment, the collection, or globals.',
    });
  }
  const check = validateUrl(fullUrl);
  warnings.push(...check.warnings);

  // Headers: user-defined first; they take precedence over auth headers.
  const headers: HttpHeader[] = [];
  for (const h of request.headers) {
    if (!h.enabled || h.key.trim() === '') continue;
    headers.push({ name: sub(h.key).trim(), value: sub(h.value) });
  }
  for (const h of auth.headers) {
    if (hasHeader(headers, h.name)) {
      warnings.push(`The "${h.name}" header from the Headers tab overrides the authentication settings.`);
    } else {
      headers.push(h);
    }
  }

  // Body
  const method = request.method;
  let body: Buffer | null = null;
  let bodyPreview: string | undefined;
  if (request.body.type !== 'none') {
    if (method === 'GET' || method === 'HEAD') {
      warnings.push(`${method} requests normally have no body; the body is sent anyway.`);
    }
    const built = await buildBody(request.body, ctx.resolver, ctx.readFile);
    for (const n of built.unresolved) unresolved.add(n);
    warnings.push(...built.warnings);
    body = built.data;
    bodyPreview = built.preview;
    if (built.contentType) {
      const existing = headers.find((h) => h.name.toLowerCase() === 'content-type');
      if (!existing) {
        headers.push({ name: 'Content-Type', value: built.contentType });
      } else if (request.body.type === 'multipart' && !/boundary=/i.test(existing.value)) {
        existing.value = built.contentType;
        warnings.push('Content-Type was replaced so the multipart boundary is included.');
      }
    }
  }

  if (!hasHeader(headers, 'accept')) headers.push({ name: 'Accept', value: '*/*' });
  if (!hasHeader(headers, 'accept-encoding')) headers.push({ name: 'Accept-Encoding', value: DEFAULT_ACCEPT_ENCODING });
  if (ctx.userAgent && !hasHeader(headers, 'user-agent')) headers.push({ name: 'User-Agent', value: ctx.userAgent });

  if (!request.settings.verifyTls && check.url.protocol === 'https:') {
    warnings.push('TLS certificate verification is turned off for this request.');
  }

  // Same minimum length as SecretScrubber, so short values cannot match by chance.
  const knownSecrets = [...auth.secretValues, ...(ctx.secretVariableValues ?? [])].filter((s) => s.length >= 4);
  const credentialHeaders = new Set(auth.headers.map((h) => h.name.toLowerCase()));
  for (const h of headers) {
    if (knownSecrets.some((s) => h.value.includes(s))) credentialHeaders.add(h.name.toLowerCase());
  }

  return {
    method,
    url: check.url,
    headers,
    body,
    bodyPreview,
    settings: request.settings,
    secretValues: auth.secretValues,
    credentialHeaders: [...credentialHeaders],
    warnings,
    unresolved: [...unresolved],
  };
}
