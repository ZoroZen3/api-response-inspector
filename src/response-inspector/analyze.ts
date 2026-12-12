// Turns raw response bytes into a classified, decoded ResponseBody.

import type { ApiResponse, BodyKind, HttpHeader, ResponseBody } from '../shared/models';
import type { RawResponse } from '../api-client/httpClient';

/** Images/binaries larger than this are described but not sent to the UI. */
export const MAX_BINARY_PREVIEW_BYTES = 5 * 1024 * 1024;

export interface ParsedContentType {
  mimeType: string;
  charset?: string;
  params: Record<string, string>;
}

export function parseContentType(value: string | undefined): ParsedContentType {
  if (!value) return { mimeType: '', params: {} };
  const [type, ...rest] = value.split(';');
  const params: Record<string, string> = {};
  for (const part of rest) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    let val = part.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    params[key] = val;
  }
  return { mimeType: (type ?? '').trim().toLowerCase(), ...(params.charset ? { charset: params.charset.toLowerCase() } : {}), params };
}

export function getHeader(headers: readonly HttpHeader[], name: string): string | undefined {
  const lower = name.toLowerCase();
  return headers.find((h) => h.name.toLowerCase() === lower)?.value;
}

const SIGNATURES: Array<{ bytes: number[]; offset?: number; type: string; mime: string }> = [
  { bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], type: 'PNG image', mime: 'image/png' },
  { bytes: [0xff, 0xd8, 0xff], type: 'JPEG image', mime: 'image/jpeg' },
  { bytes: [0x47, 0x49, 0x46, 0x38], type: 'GIF image', mime: 'image/gif' },
  { bytes: [0x42, 0x4d], type: 'BMP image', mime: 'image/bmp' },
  { bytes: [0x00, 0x00, 0x01, 0x00], type: 'ICO image', mime: 'image/x-icon' },
  { bytes: [0x25, 0x50, 0x44, 0x46], type: 'PDF document', mime: 'application/pdf' },
  { bytes: [0x50, 0x4b, 0x03, 0x04], type: 'ZIP archive (or DOCX/XLSX/JAR)', mime: 'application/zip' },
  { bytes: [0x1f, 0x8b], type: 'GZIP archive', mime: 'application/gzip' },
  { bytes: [0x00, 0x61, 0x73, 0x6d], type: 'WebAssembly module', mime: 'application/wasm' },
  { bytes: [0x66, 0x74, 0x79, 0x70], offset: 4, type: 'MP4/ISO media', mime: 'video/mp4' },
  { bytes: [0x49, 0x44, 0x33], type: 'MP3 audio', mime: 'audio/mpeg' },
  { bytes: [0x4f, 0x67, 0x67, 0x53], type: 'Ogg media', mime: 'audio/ogg' },
  { bytes: [0x77, 0x4f, 0x46, 0x32], type: 'WOFF2 font', mime: 'font/woff2' },
  { bytes: [0x77, 0x4f, 0x46, 0x46], type: 'WOFF font', mime: 'font/woff' },
];

/** Identifies common binary formats by their magic bytes. */
export function sniffBinary(data: Uint8Array): { type: string; mime: string } | undefined {
  if (data.length >= 12 && data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46) {
    const kind = String.fromCharCode(data[8]!, data[9]!, data[10]!, data[11]!);
    if (kind === 'WEBP') return { type: 'WebP image', mime: 'image/webp' };
    if (kind === 'WAVE') return { type: 'WAV audio', mime: 'audio/wav' };
  }
  for (const sig of SIGNATURES) {
    const off = sig.offset ?? 0;
    if (data.length < off + sig.bytes.length) continue;
    if (sig.bytes.every((b, i) => data[off + i] === b)) return { type: sig.type, mime: sig.mime };
  }
  return undefined;
}

/** Heuristic: true if the bytes look like text (valid UTF-8, few control characters). */
export function looksLikeText(data: Uint8Array): boolean {
  const sample = data.subarray(0, Math.min(data.length, 8192));
  if (sample.length === 0) return true;
  let control = 0;
  for (const b of sample) {
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) control++;
  }
  if (control / sample.length > 0.02) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(
      // A multi-byte character may be cut at the sample boundary.
      sample.length === data.length ? sample : sample.subarray(0, sample.length - 4),
    );
    return true;
  } catch {
    return false;
  }
}

export function decodeText(data: Uint8Array, charset: string | undefined): string {
  const label = (charset ?? 'utf-8').toLowerCase();
  try {
    const decoder = new TextDecoder(label === 'latin1' ? 'iso-8859-1' : label);
    let text = decoder.decode(data);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  } catch {
    return new TextDecoder('utf-8').decode(data);
  }
}

function isJsonMime(mime: string): boolean {
  return mime === 'application/json' || mime === 'text/json' || mime.endsWith('+json') || mime === 'application/x-ndjson' || mime === 'application/problem+json';
}

function isXmlMime(mime: string): boolean {
  return mime === 'application/xml' || mime === 'text/xml' || mime.endsWith('+xml');
}

function isTextMime(mime: string): boolean {
  return (
    mime.startsWith('text/') ||
    mime === 'application/javascript' ||
    mime === 'application/ecmascript' ||
    mime === 'application/x-www-form-urlencoded' ||
    mime === 'application/yaml' ||
    mime === 'application/x-yaml' ||
    mime === 'application/graphql' ||
    mime === 'application/sql'
  );
}

export function classifyBody(mime: string, text: string | null, data: Uint8Array): BodyKind {
  if (data.length === 0) return 'empty';
  if (isJsonMime(mime)) return 'json';
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html';
  if (isXmlMime(mime)) return 'xml';
  if (mime.startsWith('image/') && mime !== 'image/svg+xml') return 'image';
  if (text !== null) {
    const start = text.trimStart().slice(0, 100).toLowerCase();
    if ((start.startsWith('{') || start.startsWith('[')) && isParsableJson(text)) return 'json';
    if (start.startsWith('<!doctype html') || start.startsWith('<html')) return 'html';
    if (start.startsWith('<?xml') || (mime === 'image/svg+xml' && start.startsWith('<'))) return 'xml';
    return 'text';
  }
  return 'binary';
}

function isParsableJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export function analyzeBody(data: Buffer, contentTypeHeader: string | undefined, encodedSize: number | null, truncated: boolean): ResponseBody {
  const ct = parseContentType(contentTypeHeader);
  const sniffed = data.length > 0 ? sniffBinary(data) : undefined;
  const textual =
    data.length > 0 &&
    !(ct.mimeType.startsWith('image/') && ct.mimeType !== 'image/svg+xml') &&
    (isJsonMime(ct.mimeType) || isXmlMime(ct.mimeType) || isTextMime(ct.mimeType) || ct.mimeType === 'application/xhtml+xml' || (!sniffed && looksLikeText(data)));
  const text = textual ? decodeText(data, ct.charset) : null;
  let kind = classifyBody(ct.mimeType, text, data);
  if (kind === 'binary' && sniffed?.mime.startsWith('image/')) kind = 'image';

  const body: ResponseBody = {
    kind,
    contentType: contentTypeHeader ?? '',
    ...(ct.charset ? { charset: ct.charset } : {}),
    size: data.length,
    encodedSize,
    truncated,
  };
  if (text !== null && kind !== 'image' && kind !== 'binary') {
    body.text = text;
  } else if (kind === 'image' || kind === 'binary') {
    if (sniffed) body.detectedType = sniffed.type;
    if (data.length <= MAX_BINARY_PREVIEW_BYTES) {
      body.base64 = data.toString('base64');
    } else {
      body.base64 = data.subarray(0, 4096).toString('base64');
      body.base64Truncated = true;
    }
  }
  return body;
}

export function buildApiResponse(raw: RawResponse): ApiResponse {
  const contentType = getHeader(raw.headers, 'content-type');
  return {
    status: raw.status,
    statusText: raw.statusText,
    httpVersion: raw.httpVersion,
    url: raw.url,
    headers: raw.headers,
    body: analyzeBody(raw.body, contentType, raw.encodedSize, raw.truncated),
    timings: raw.timings,
    sizes: { headers: raw.headerBytes, body: raw.encodedSize ?? raw.body.length },
    redirects: raw.redirects,
    ...(raw.tls ? { tls: raw.tls } : {}),
    ...(raw.remoteAddress ? { remoteAddress: raw.remoteAddress } : {}),
    warnings: raw.warnings,
    timestamp: Date.now(),
  };
}
