// HTTP engine built on node:http/node:https.
//
// Why not fetch/axios? Only raw sockets expose real per-phase timings
// (DNS, TCP connect, TLS handshake, time to first byte, download). Phases
// that did not happen are reported as null with a reason, never estimated.

import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { performance } from 'node:perf_hooks';
import { rootCertificates, type TLSSocket, type PeerCertificate } from 'node:tls';
import zlib from 'node:zlib';
import type { Transform } from 'node:stream';
import type { HttpHeader, HttpMethod, RedirectHop, Timings, TlsInfo } from '../shared/models';
import { isSensitiveName } from '../shared/redaction';
import { RequestError, mapNodeError } from './errors';
import type { PreparedRequest } from './prepare';
import { sameOrigin } from './urlValidation';

export interface HttpClientOptions {
  /** Maximum decoded body size; larger bodies are truncated. */
  maxResponseBytes: number;
  /** Extra trusted CA certificates (PEM). Added to Node's default roots. */
  extraCaCertificates?: string[];
}

export interface RawResponse {
  status: number;
  statusText: string;
  httpVersion: string;
  url: string;
  headers: HttpHeader[];
  headerBytes: number;
  body: Buffer;
  /** Bytes on the wire when a Content-Encoding was applied; otherwise null. */
  encodedSize: number | null;
  truncated: boolean;
  timings: Timings;
  redirects: RedirectHop[];
  tls?: TlsInfo;
  remoteAddress?: string;
  warnings: string[];
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

interface HopResult {
  status: number;
  statusText: string;
  httpVersion: string;
  rawHeaders: string[];
  body: Buffer;
  encodedSize: number | null;
  truncated: boolean;
  phases: PhaseMarks;
  tls?: TlsInfo;
  remoteAddress?: string;
  warnings: string[];
}

interface PhaseMarks {
  start: number;
  socket?: number;
  lookup?: number;
  connect?: number;
  secure?: number;
  sent?: number;
  firstByte?: number;
  end?: number;
}

type AbortKind = 'CANCELLED' | 'TIMEOUT';

class AbortReason {
  constructor(readonly kind: AbortKind, readonly timeoutMs = 0) {}
}

function abortError(reason: unknown): RequestError {
  if (reason instanceof AbortReason && reason.kind === 'TIMEOUT') {
    return new RequestError('TIMEOUT', `The request timed out after ${reason.timeoutMs} ms.`, {
      hint: 'Increase the timeout in the request Settings tab, or check whether the server is responding.',
    });
  }
  return new RequestError('CANCELLED', 'The request was cancelled.');
}

function toNodeHeaders(headers: readonly HttpHeader[]): http.OutgoingHttpHeaders {
  const out: Record<string, string | string[]> = {};
  const canonical = new Map<string, string>();
  for (const { name, value } of headers) {
    const lower = name.toLowerCase();
    const key = canonical.get(lower) ?? name;
    canonical.set(lower, key);
    const existing = out[key];
    if (existing === undefined) out[key] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else out[key] = [existing, value];
  }
  return out;
}

function pairsFromRaw(raw: readonly string[]): HttpHeader[] {
  const out: HttpHeader[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) out.push({ name: raw[i]!, value: raw[i + 1]! });
  return out;
}

function formatDn(dn: unknown): string | undefined {
  if (!dn || typeof dn !== 'object') return undefined;
  const parts = Object.entries(dn as Record<string, unknown>).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('+') : String(v)}`);
  return parts.length ? parts.join(', ') : undefined;
}

function readTls(socket: TLSSocket, verifyTls: boolean): TlsInfo {
  let cert: PeerCertificate | undefined;
  try {
    cert = socket.getPeerCertificate();
  } catch {
    cert = undefined;
  }
  const hasCert = cert && Object.keys(cert).length > 0;
  const authError = socket.authorizationError;
  return {
    protocol: socket.getProtocol() ?? null,
    cipher: socket.getCipher()?.name ?? null,
    authorized: socket.authorized,
    ...(authError ? { authorizationError: String(authError) } : {}),
    ...(hasCert
      ? {
          subject: formatDn(cert!.subject),
          issuer: formatDn(cert!.issuer),
          validFrom: cert!.valid_from,
          validTo: cert!.valid_to,
          fingerprint256: cert!.fingerprint256,
        }
      : {}),
    verificationDisabled: !verifyTls,
  };
}

function createDecoder(encoding: string, firstBytes: Buffer): Transform | null {
  switch (encoding) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
    case 'deflate': {
      // "deflate" is meant to be zlib-wrapped, but some servers send raw deflate.
      const b0 = firstBytes[0] ?? 0;
      const b1 = firstBytes[1] ?? 0;
      const zlibWrapped = (b0 & 0x0f) === 8 && ((b0 << 8) | b1) % 31 === 0;
      return zlibWrapped
        ? zlib.createInflate({ finishFlush: zlib.constants.Z_SYNC_FLUSH })
        : zlib.createInflateRaw({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
    }
    case 'br':
      return zlib.createBrotliDecompress({ finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH });
    case 'zstd': {
      const factory = (zlib as unknown as { createZstdDecompress?: () => Transform }).createZstdDecompress;
      return typeof factory === 'function' ? factory() : null;
    }
    default:
      return null;
  }
}

/** Decodes `data` through `decoder`, stopping once `maxBytes` of output is produced. */
function decodeBounded(decoder: Transform, data: Buffer, maxBytes: number): Promise<{ data: Buffer; truncated: boolean; partial: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    const finish = (truncated: boolean, partial: boolean) => {
      if (done) return;
      done = true;
      resolve({ data: Buffer.concat(chunks, total), truncated, partial });
    };
    decoder.on('data', (chunk: Buffer) => {
      if (done) return;
      if (total + chunk.length > maxBytes) {
        const take = maxBytes - total;
        chunks.push(chunk.subarray(0, take));
        total += take;
        decoder.destroy();
        finish(true, false);
        return;
      }
      chunks.push(chunk);
      total += chunk.length;
    });
    decoder.on('end', () => finish(false, false));
    decoder.on('error', (err) => {
      if (done) return;
      // Truncated compressed input still yields usable output.
      if (total > 0) finish(false, true);
      else {
        done = true;
        reject(err);
      }
    });
    decoder.end(data);
  });
}

function decodeHeaderBytes(status: number, statusText: string, httpVersion: string, raw: readonly string[]): number {
  let bytes = Buffer.byteLength(`HTTP/${httpVersion} ${status} ${statusText}\r\n`);
  for (let i = 0; i + 1 < raw.length; i += 2) {
    bytes += Buffer.byteLength(`${raw[i]}: ${raw[i + 1]}\r\n`);
  }
  return bytes + 2;
}

export class HttpClient {
  constructor(private readonly options: HttpClientOptions) {}

  async execute(prepared: PreparedRequest, signal?: AbortSignal): Promise<RawResponse> {
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort(new AbortReason('CANCELLED'));
    if (signal?.aborted) throw abortError(new AbortReason('CANCELLED'));
    signal?.addEventListener('abort', onOuterAbort, { once: true });

    const timeoutMs = prepared.settings.timeoutMs;
    const timer =
      timeoutMs > 0 ? setTimeout(() => controller.abort(new AbortReason('TIMEOUT', timeoutMs)), timeoutMs) : undefined;

    const start = performance.now();
    try {
      return await this.executeWithRedirects(prepared, controller.signal, start);
    } catch (err) {
      const mapped = err instanceof RequestError ? err : mapNodeError(err, prepared.url.hostname);
      mapped.elapsedMs = performance.now() - start;
      throw mapped;
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onOuterAbort);
    }
  }

  private async executeWithRedirects(prepared: PreparedRequest, signal: AbortSignal, start: number): Promise<RawResponse> {
    const { followRedirects, maxRedirects, verifyTls } = prepared.settings;
    let url = prepared.url;
    let method: HttpMethod = prepared.method;
    let headers = [...prepared.headers];
    let body = prepared.body;
    const redirects: RedirectHop[] = [];
    const warnings: string[] = [];

    for (;;) {
      const hop = await this.sendOnce({
        url,
        method,
        headers,
        body,
        verifyTls,
        signal,
        shouldReadBody: (status, location) => !(followRedirects && REDIRECT_STATUSES.has(status) && location),
      });
      warnings.push(...hop.warnings);
      const location = pairsFromRaw(hop.rawHeaders).find((h) => h.name.toLowerCase() === 'location')?.value;

      if (followRedirects && REDIRECT_STATUSES.has(hop.status) && location) {
        if (redirects.length >= maxRedirects) {
          throw new RequestError('TOO_MANY_REDIRECTS', `Stopped after ${maxRedirects} redirects.`, {
            hint: 'The server may be redirecting in a loop. Increase "Max redirects" or turn off redirect following to inspect each response.',
          });
        }
        let next: URL;
        try {
          next = new URL(location, url);
        } catch {
          throw new RequestError('MALFORMED_RESPONSE', `The server redirected to an invalid location: ${location}`);
        }
        if (next.protocol !== 'http:' && next.protocol !== 'https:') {
          warnings.push(`A redirect to the unsupported protocol "${next.protocol}" was not followed.`);
          return this.toRaw(hop, url, redirects, warnings, start);
        }
        let nextMethod = method;
        let nextBody = body;
        if ((hop.status === 303 && method !== 'HEAD') || ((hop.status === 301 || hop.status === 302) && method === 'POST')) {
          nextMethod = 'GET';
          nextBody = null;
        }
        const stripped: string[] = [];
        let nextHeaders = headers;
        if (!sameOrigin(url, next)) {
          nextHeaders = headers.filter((h) => {
            const sensitive = isSensitiveName(h.name) || prepared.credentialHeaders.includes(h.name.toLowerCase());
            if (sensitive) stripped.push(h.name);
            return !sensitive;
          });
        }
        if (url.protocol === 'https:' && next.protocol === 'http:') {
          warnings.push(`Redirected from HTTPS to insecure HTTP (${next.origin}). Sensitive headers were not sent.`);
        }
        if (nextBody === null) {
          nextHeaders = nextHeaders.filter((h) => !/^(content-type|content-length|transfer-encoding)$/i.test(h.name));
        }
        redirects.push({ status: hop.status, method, url: url.href, location: next.href, strippedHeaders: stripped });
        url = next;
        method = nextMethod;
        body = nextBody;
        headers = nextHeaders;
        continue;
      }
      return this.toRaw(hop, url, redirects, warnings, start);
    }
  }

  private toRaw(hop: HopResult, url: URL, redirects: RedirectHop[], warnings: string[], start: number): RawResponse {
    const p = hop.phases;
    const notes: string[] = [];
    const end = p.end ?? performance.now();
    let dns: number | null = null;
    if (p.lookup !== undefined && p.socket !== undefined) dns = p.lookup - p.socket;
    else if (isIP(url.hostname.replace(/^\[|\]$/g, ''))) notes.push('DNS: no lookup needed (the host is an IP address).');
    else notes.push('DNS: not measured (the lookup was not observable, for example when going through a proxy).');
    let tcp: number | null = null;
    if (p.connect !== undefined) tcp = p.connect - (p.lookup ?? p.socket ?? p.start);
    else notes.push('TCP connect: not measured.');
    let tlsMs: number | null = null;
    if (url.protocol === 'https:') {
      if (p.secure !== undefined && p.connect !== undefined) tlsMs = p.secure - p.connect;
      else notes.push('TLS handshake: not measured.');
    } else {
      notes.push('TLS handshake: not applicable (plain HTTP).');
    }
    const requestDone = p.sent ?? p.secure ?? p.connect;
    const ttfb = p.firstByte !== undefined && requestDone !== undefined ? p.firstByte - requestDone : null;
    if (ttfb === null) notes.push('Time to first byte: not measured.');
    const download = p.firstByte !== undefined ? end - p.firstByte : null;
    if (redirects.length > 0) {
      notes.push(`Phase timings are for the final request; the total includes ${redirects.length} redirect(s).`);
    }
    const round = (n: number | null) => (n === null ? null : Math.max(0, Math.round(n * 100) / 100));
    const headersList = pairsFromRaw(hop.rawHeaders);
    return {
      status: hop.status,
      statusText: hop.statusText,
      httpVersion: hop.httpVersion,
      url: url.href,
      headers: headersList,
      headerBytes: decodeHeaderBytes(hop.status, hop.statusText, hop.httpVersion, hop.rawHeaders),
      body: hop.body,
      encodedSize: hop.encodedSize,
      truncated: hop.truncated,
      timings: {
        total: round(end - start) ?? 0,
        dns: round(dns),
        tcp: round(tcp),
        tls: round(tlsMs),
        ttfb: round(ttfb),
        download: round(download),
        notes,
      },
      redirects,
      ...(hop.tls ? { tls: hop.tls } : {}),
      ...(hop.remoteAddress ? { remoteAddress: hop.remoteAddress } : {}),
      warnings,
    };
  }

  private sendOnce(params: {
    url: URL;
    method: HttpMethod;
    headers: HttpHeader[];
    body: Buffer | null;
    verifyTls: boolean;
    signal: AbortSignal;
    shouldReadBody: (status: number, location: string | undefined) => boolean;
  }): Promise<HopResult> {
    const { url, method, headers, body, verifyTls, signal } = params;
    const maxBytes = this.options.maxResponseBytes;
    const extraCa = this.options.extraCaCertificates;

    return new Promise<HopResult>((resolve, reject) => {
      const phases: PhaseMarks = { start: performance.now() };
      const isHttps = url.protocol === 'https:';
      const host = url.hostname.replace(/^\[|\]$/g, '');
      let settled = false;
      let req: http.ClientRequest | undefined;
      let res: http.IncomingMessage | undefined;
      let tlsInfo: TlsInfo | undefined;
      let remoteAddress: string | undefined;

      const onAbort = () => fail(abortError(signal.reason));
      const cleanup = () => signal.removeEventListener('abort', onAbort);
      function fail(err: unknown) {
        if (settled) return;
        settled = true;
        cleanup();
        res?.destroy();
        req?.destroy();
        reject(err instanceof RequestError ? err : mapNodeError(err, host));
      }
      function succeed(result: HopResult) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      }

      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });

      const requestHeaders = toNodeHeaders(headers);
      if (body && !Object.keys(requestHeaders).some((k) => k.toLowerCase() === 'content-length')) {
        requestHeaders['Content-Length'] = String(body.length);
      }

      const options: https.RequestOptions = {
        method,
        protocol: url.protocol,
        hostname: host,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        headers: requestHeaders,
        agent: false,
        insecureHTTPParser: false,
      };
      if (url.username || url.password) {
        options.auth = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
      }
      if (isHttps) {
        options.rejectUnauthorized = verifyTls;
        if (!isIP(host)) options.servername = host;
        if (extraCa && extraCa.length > 0) {
          options.ca = [...rootCertificates, ...extraCa];
        }
      }

      try {
        req = (isHttps ? https : http).request(options);
      } catch (err) {
        fail(err);
        return;
      }

      req.on('socket', (socket) => {
        phases.socket = performance.now();
        socket.once('lookup', () => {
          phases.lookup = performance.now();
        });
        socket.once('connect', () => {
          phases.connect = performance.now();
        });
        if (isHttps) {
          socket.once('secureConnect', () => {
            phases.secure = performance.now();
            tlsInfo = readTls(socket as TLSSocket, verifyTls);
          });
        }
      });
      req.on('finish', () => {
        phases.sent = performance.now();
      });
      req.on('error', (err) => fail(err));
      req.on('response', (incoming) => {
        res = incoming;
        phases.firstByte = performance.now();
        remoteAddress = incoming.socket?.remoteAddress ?? undefined;
        const status = incoming.statusCode ?? 0;
        const statusText = incoming.statusMessage ?? '';
        const httpVersion = incoming.httpVersion;
        const rawHeaders = incoming.rawHeaders;
        const location = typeof incoming.headers.location === 'string' ? incoming.headers.location : undefined;
        const warnings: string[] = [];

        if (!params.shouldReadBody(status, location)) {
          incoming.resume();
          incoming.on('end', () => {
            phases.end = performance.now();
            succeed({ status, statusText, httpVersion, rawHeaders, body: Buffer.alloc(0), encodedSize: null, truncated: false, phases, tls: tlsInfo, remoteAddress, warnings });
          });
          incoming.on('error', (err) => fail(err));
          return;
        }

        const chunks: Buffer[] = [];
        let received = 0;
        let truncatedOnWire = false;
        let ended = false;

        const complete = async (connectionClosedEarly: boolean) => {
          if (ended) return;
          ended = true;
          phases.end = performance.now();
          let data: Buffer = Buffer.concat(chunks, received);
          const encodingHeader = String(incoming.headers['content-encoding'] ?? '').trim().toLowerCase();
          let encodedSize: number | null = null;
          let truncated = truncatedOnWire;
          if (connectionClosedEarly) {
            warnings.push('The connection closed before the complete body was received; the body is incomplete.');
            truncated = true;
          }
          if (encodingHeader && encodingHeader !== 'identity' && data.length > 0) {
            encodedSize = data.length;
            const encodings = encodingHeader.split(',').map((e) => e.trim()).filter((e) => e && e !== 'identity').reverse();
            try {
              for (const enc of encodings) {
                const decoder = createDecoder(enc, data);
                if (!decoder) {
                  warnings.push(`Content-Encoding "${enc}" is not supported; the body is shown as received.`);
                  break;
                }
                const decoded = await decodeBounded(decoder, data, maxBytes);
                data = decoded.data;
                if (decoded.truncated) truncated = true;
                if (decoded.partial) {
                  warnings.push('The compressed body ended unexpectedly; it was only partly decoded.');
                  truncated = true;
                }
              }
            } catch (err) {
              fail(err);
              return;
            }
          }
          if (truncatedOnWire) {
            warnings.push(`The response exceeded the size limit of ${Math.round(maxBytes / 1048576)} MB and was truncated.`);
          }
          succeed({ status, statusText, httpVersion, rawHeaders, body: data, encodedSize, truncated, phases, tls: tlsInfo, remoteAddress, warnings });
        };

        incoming.on('data', (chunk: Buffer) => {
          if (truncatedOnWire) return;
          if (received + chunk.length > maxBytes) {
            const take = maxBytes - received;
            chunks.push(chunk.subarray(0, take));
            received += take;
            truncatedOnWire = true;
            incoming.destroy();
            void complete(false);
            return;
          }
          chunks.push(chunk);
          received += chunk.length;
        });
        incoming.on('end', () => void complete(false));
        incoming.on('error', (err) => {
          if (truncatedOnWire || ended || signal.aborted) return;
          // A reset mid-body still leaves a usable partial body.
          if (received > 0) void complete(true);
          else fail(err);
        });
        incoming.on('close', () => {
          if (!ended && !truncatedOnWire && !signal.aborted && !incoming.complete) {
            if (received > 0) void complete(true);
            else fail(new RequestError('CONNECTION_RESET', 'The connection closed before the response body was received.'));
          }
        });
      });

      if (body) req.end(body);
      else req.end();
    });
  }
}
