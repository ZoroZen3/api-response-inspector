// Keeps the URL bar and the query parameter table in sync, and encodes query
// components without double-encoding text that is already percent-encoded.

import { newId } from './ids';
import type { KeyValue } from './models';

export interface SplitUrl {
  base: string;
  query: string | null;
  hash: string;
}

export function splitUrl(full: string): SplitUrl {
  const hashIdx = full.indexOf('#');
  const beforeHash = hashIdx === -1 ? full : full.slice(0, hashIdx);
  const hash = hashIdx === -1 ? '' : full.slice(hashIdx);
  const q = beforeHash.indexOf('?');
  if (q === -1) return { base: beforeHash, query: null, hash };
  return { base: beforeHash.slice(0, q), query: beforeHash.slice(q + 1), hash };
}

/** Splits a raw query string into key/value pairs without decoding. */
export function parseQueryString(query: string): Array<{ key: string; value: string }> {
  if (query === '') return [];
  return query
    .split('&')
    .filter((part) => part !== '')
    .map((part) => {
      const eq = part.indexOf('=');
      return eq === -1 ? { key: part, value: '' } : { key: part.slice(0, eq), value: part.slice(eq + 1) };
    });
}

/**
 * Parses a URL typed into the URL bar. Returns the base URL and a new params
 * list: enabled params come from the URL's query string (reusing ids of
 * matching existing rows); disabled rows are preserved.
 */
export function syncParamsFromUrl(fullUrl: string, existing: readonly KeyValue[]): { url: string; params: KeyValue[] } {
  const { base, query, hash } = splitUrl(fullUrl);
  const disabled = existing.filter((p) => !p.enabled);
  if (query === null) {
    return { url: base + hash, params: [...disabled] };
  }
  const enabledExisting = existing.filter((p) => p.enabled);
  const parsed = parseQueryString(query);
  const used = new Set<string>();
  const params: KeyValue[] = parsed.map((pair, index) => {
    const byIndex = enabledExisting[index];
    const match =
      byIndex && byIndex.key === pair.key && !used.has(byIndex.id)
        ? byIndex
        : enabledExisting.find((p) => p.key === pair.key && !used.has(p.id));
    if (match) {
      used.add(match.id);
      return { ...match, key: pair.key, value: pair.value, enabled: true };
    }
    return { id: newId(), key: pair.key, value: pair.value, enabled: true };
  });
  return { url: base + hash, params: [...params, ...disabled] };
}

/** Builds the text shown in the URL bar from the base URL and params. */
export function buildDisplayUrl(url: string, params: readonly KeyValue[]): string {
  const enabled = params.filter((p) => p.enabled && p.key !== '');
  const { base, hash } = splitUrl(url);
  if (enabled.length === 0) return base + hash;
  const query = enabled.map((p) => (p.value === '' ? p.key : `${p.key}=${p.value}`)).join('&');
  return `${base}?${query}${hash}`;
}

const HEX = '0123456789ABCDEF';

/**
 * Percent-encodes a query key or value. Characters that are safe in a query
 * component are kept, and existing `%XX` escapes are preserved, so text that
 * is already encoded is not encoded twice. `&`, `=`, `+` and `#` are always
 * encoded because they would change the meaning of the query.
 */
export function encodeQueryComponent(raw: string): string {
  let out = '';
  const bytes = new TextEncoder().encode(raw);
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    const ch = String.fromCharCode(b);
    if (
      ch === '%' &&
      i + 2 < bytes.length &&
      isHexByte(bytes[i + 1]!) &&
      isHexByte(bytes[i + 2]!)
    ) {
      out += '%' + String.fromCharCode(bytes[i + 1]!, bytes[i + 2]!).toUpperCase();
      i += 2;
      continue;
    }
    if (b < 0x80 && /[A-Za-z0-9\-._~!$'()*,;:@/?]/.test(ch)) {
      out += ch;
    } else {
      out += '%' + HEX[b >> 4] + HEX[b & 15];
    }
  }
  return out;
}

function isHexByte(b: number): boolean {
  return (b >= 48 && b <= 57) || (b >= 65 && b <= 70) || (b >= 97 && b <= 102);
}

export function buildQueryString(pairs: ReadonlyArray<{ key: string; value: string }>): string {
  return pairs
    .filter((p) => p.key !== '')
    .map((p) => (p.value === '' ? encodeQueryComponent(p.key) : `${encodeQueryComponent(p.key)}=${encodeQueryComponent(p.value)}`))
    .join('&');
}
