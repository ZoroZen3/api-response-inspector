// Helpers that stop credentials from leaking into logs, history and exports.

import type { HttpHeader, KeyValue } from './models';

export const REDACTED = '[REDACTED]';
export const MASK = '••••••••';

const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'x-access-token',
  'x-amz-security-token',
  'x-csrf-token',
  'x-xsrf-token',
]);

const SENSITIVE_NAME_PATTERN = /(token|secret|passw(or)?d|passwd|api[-_]?key|credential|session|signature|private)/i;

/** True if a header or parameter name typically carries a credential. */
export function isSensitiveName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return SENSITIVE_HEADER_NAMES.has(lower) || SENSITIVE_NAME_PATTERN.test(lower);
}

const VARIABLE_REF = /\{\{\s*[^{}]+?\s*\}\}/g;
const SCHEME_WORDS = /^(bearer|basic|token|apikey|api-key|digest|negotiate)$/i;

/**
 * True if the value contains only `{{variable}}` references, optionally
 * preceded by an auth scheme word, e.g. "{{token}}" or "Bearer {{token}}".
 * Such values reveal nothing secret and can be exported safely.
 */
export function isOnlyVariableReferences(value: string): boolean {
  if (!VARIABLE_REF.test(value)) {
    VARIABLE_REF.lastIndex = 0;
    return false;
  }
  VARIABLE_REF.lastIndex = 0;
  const rest = value.replace(VARIABLE_REF, ' ').trim();
  if (rest === '') return true;
  return rest.split(/\s+/).every((w) => SCHEME_WORDS.test(w));
}

export function redactHeaderValue(name: string, value: string): string {
  if (!isSensitiveName(name)) return value;
  if (isOnlyVariableReferences(value)) return value;
  if (value === '') return value;
  return REDACTED;
}

export function redactHeaders(headers: readonly HttpHeader[]): HttpHeader[] {
  return headers.map((h) => ({ name: h.name, value: redactHeaderValue(h.name, h.value) }));
}

export interface RedactionReport {
  /** Human-readable descriptions of the values that were redacted. */
  redacted: string[];
}

/** Redacts sensitive key/value rows in place, recording each redaction. */
export function redactKeyValues(rows: KeyValue[], context: string, report: RedactionReport): KeyValue[] {
  return rows.map((row) => {
    const redacted = redactHeaderValue(row.key, row.value);
    if (redacted !== row.value) {
      report.redacted.push(`${context}: ${row.key}`);
      return { ...row, value: redacted };
    }
    return row;
  });
}

/** Masks userinfo and sensitive query parameters in a URL string. */
export function redactUrl(url: string): string {
  let out = url.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/i, (_m, scheme: string) => `${scheme}${REDACTED}@`);
  const q = out.indexOf('?');
  if (q === -1) return out;
  const hashIdx = out.indexOf('#', q);
  const base = out.slice(0, q + 1);
  const query = hashIdx === -1 ? out.slice(q + 1) : out.slice(q + 1, hashIdx);
  const hash = hashIdx === -1 ? '' : out.slice(hashIdx);
  const parts = query.split('&').map((part) => {
    const eq = part.indexOf('=');
    if (eq === -1) return part;
    const key = part.slice(0, eq);
    let decodedKey = key;
    try {
      decodedKey = decodeURIComponent(key);
    } catch {
      // keep raw key
    }
    const value = part.slice(eq + 1);
    if (isSensitiveName(decodedKey) || /^(key|sig|code)$/i.test(decodedKey)) {
      return isOnlyVariableReferences(value) ? part : `${key}=${REDACTED}`;
    }
    return part;
  });
  out = base + parts.join('&') + hash;
  return out;
}

/**
 * Scrubs known secret values out of free text (log lines, error messages).
 * Values shorter than 4 characters are ignored to avoid mangling text.
 */
export class SecretScrubber {
  private readonly secrets = new Set<string>();

  add(value: string | undefined | null): void {
    if (!value || value.length < 4) return;
    this.secrets.add(value);
    // Secrets substituted into a URL appear percent-encoded there.
    const encoded = encodeURIComponent(value);
    if (encoded !== value) this.secrets.add(encoded);
  }

  clear(): void {
    this.secrets.clear();
  }

  scrub(text: string): string {
    let out = text;
    // Longest first so that overlapping secrets are fully removed.
    const sorted = [...this.secrets].sort((a, b) => b.length - a.length);
    for (const s of sorted) {
      if (out.includes(s)) out = out.split(s).join(REDACTED);
    }
    return out;
  }
}
