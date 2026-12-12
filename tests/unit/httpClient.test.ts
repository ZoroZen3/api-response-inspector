import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpClient } from '../../src/api-client/httpClient';
import { prepareRequest, type PreparedRequest } from '../../src/api-client/prepare';
import { RequestError } from '../../src/api-client/errors';
import { buildApiResponse } from '../../src/response-inspector/analyze';
import { VariableResolver } from '../../src/environments/variables';
import { InMemorySecretStore, secretKeys } from '../../src/storage/secretStore';
import { createKeyValue, createRequest } from '../../src/shared/defaults';
import type { ApiRequest } from '../../src/shared/models';
import { startHttpServer, startHttpsServer, startRawServer, testCertificate, type TestServer } from '../helpers/testServer';

let server: TestServer;
let tlsServer: TestServer;
const client = new HttpClient({ maxResponseBytes: 10 * 1024 * 1024 });

beforeAll(async () => {
  server = await startHttpServer();
  tlsServer = await startHttpsServer();
});
afterAll(async () => {
  await server.close();
  await tlsServer.close();
});

async function prepare(partial: Partial<ApiRequest>, secrets = new InMemorySecretStore(), vars: Record<string, string> = {}): Promise<PreparedRequest> {
  const request = createRequest(partial);
  return prepareRequest(request, {
    resolver: new VariableResolver([{ name: 'env', values: new Map(Object.entries(vars)) }]),
    secrets,
    auth: { ownerId: request.id, auth: request.auth.type === 'inherit' ? { type: 'none' } : request.auth },
    readFile: async () => Buffer.from('file-content'),
    userAgent: 'test-agent',
  });
}

async function send(partial: Partial<ApiRequest>, signal?: AbortSignal) {
  const raw = await client.execute(await prepare(partial), signal);
  return buildApiResponse(raw);
}

async function expectError(promise: Promise<unknown>, code: string): Promise<RequestError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(RequestError);
    expect((err as RequestError).code).toBe(code);
    return err as RequestError;
  }
  throw new Error(`Expected error ${code}, but the request succeeded`);
}

describe('HttpClient — successful responses', () => {
  it('performs a GET and parses JSON', async () => {
    const res = await send({ url: `${server.url}/json` });
    expect(res.status).toBe(200);
    expect(res.statusText).toBe('OK');
    expect(res.body.kind).toBe('json');
    expect(JSON.parse(res.body.text!)).toMatchObject({ id: 1, name: 'Ada' });
    expect(res.timings.total).toBeGreaterThan(0);
    expect(res.sizes.headers).toBeGreaterThan(0);
  });

  it('records measured phase timings and explains unavailable ones', async () => {
    const res = await send({ url: `${server.url}/json` });
    expect(res.timings.dns).toBeNull(); // 127.0.0.1 needs no lookup
    expect(res.timings.notes.join(' ')).toMatch(/IP address/);
    expect(res.timings.tls).toBeNull();
    expect(res.timings.tcp).not.toBeNull();
    expect(res.timings.ttfb).not.toBeNull();
    expect(res.timings.download).not.toBeNull();
  });

  it('sends method, query params, headers and JSON body', async () => {
    const res = await send({
      method: 'POST',
      url: `${server.url}/echo`,
      params: [createKeyValue('q', 'hello world'), createKeyValue('off', 'x', false)],
      headers: [createKeyValue('X-Custom', '{{val}}')],
      body: { type: 'json', text: '{"a":1}' },
    });
    const echoed = JSON.parse(res.body.text!);
    expect(echoed.method).toBe('POST');
    expect(echoed.url).toBe('/echo?q=hello%20world');
    expect(echoed.headers['content-type']).toBe('application/json');
    expect(echoed.headers['user-agent']).toBe('test-agent');
    expect(echoed.body).toBe('{"a":1}');
  });

  it('substitutes variables in URL and headers', async () => {
    const prepared = await prepare(
      { url: '{{base}}/echo', headers: [createKeyValue('X-Token', '{{token}}')] },
      new InMemorySecretStore(),
      { base: server.url, token: 't-123' },
    );
    const res = buildApiResponse(await client.execute(prepared));
    expect(JSON.parse(res.body.text!).headers['x-token']).toBe('t-123');
  });

  it('supports every HTTP method', async () => {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const) {
      const res = await send({ method, url: `${server.url}/echo` });
      expect(JSON.parse(res.body.text!).method).toBe(method);
    }
    const head = await send({ method: 'HEAD', url: `${server.url}/json` });
    expect(head.status).toBe(200);
    expect(head.body.kind).toBe('empty');
  });

  it('sends url-encoded and multipart bodies', async () => {
    const form = await send({
      method: 'POST',
      url: `${server.url}/echo`,
      body: { type: 'form-urlencoded', fields: [createKeyValue('a', '1 2'), createKeyValue('b', '&')] },
    });
    expect(JSON.parse(form.body.text!).body).toBe('a=1+2&b=%26');

    const multipart = await send({
      method: 'POST',
      url: `${server.url}/echo`,
      body: {
        type: 'multipart',
        fields: [
          { id: '1', key: 'field', enabled: true, kind: 'text', value: 'value' },
          { id: '2', key: 'upload', enabled: true, kind: 'file', value: '/tmp/a.txt' },
        ],
      },
    });
    const echoed = JSON.parse(multipart.body.text!);
    expect(echoed.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(echoed.body).toContain('name="field"');
    expect(echoed.body).toContain('filename="a.txt"');
    expect(echoed.body).toContain('file-content');
  });

  it('decompresses gzip, brotli and raw deflate', async () => {
    const gz = await send({ url: `${server.url}/gzip` });
    expect(JSON.parse(gz.body.text!).compressed).toBe(true);
    expect(gz.body.encodedSize).not.toBeNull();
    expect(gz.body.encodedSize!).toBeLessThan(gz.body.size);
    expect((await send({ url: `${server.url}/br` })).body.text).toBe('brotli text body');
    expect((await send({ url: `${server.url}/deflate-raw` })).body.text).toBe('raw deflate body');
  });

  it('classifies HTML, images and charsets', async () => {
    expect((await send({ url: `${server.url}/html` })).body.kind).toBe('html');
    const png = await send({ url: `${server.url}/png` });
    expect(png.body.kind).toBe('image');
    expect(png.body.detectedType).toBe('PNG image');
    expect(png.body.base64).toBeTruthy();
    expect((await send({ url: `${server.url}/latin1` })).body.text).toBe('café');
  });

  it('handles empty responses', async () => {
    const res = await send({ url: `${server.url}/empty` });
    expect(res.status).toBe(204);
    expect(res.body.kind).toBe('empty');
    expect(res.body.size).toBe(0);
  });

  it('keeps invalid JSON as text', async () => {
    const res = await send({ url: `${server.url}/invalid-json` });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('json'); // declared JSON; the UI shows the parse error
    expect(res.body.text).toBe('{"a": 1,, }');
  });

  it('preserves duplicate response headers (Set-Cookie)', async () => {
    const res = await send({ url: `${server.url}/cookies` });
    expect(res.headers.filter((h) => h.name.toLowerCase() === 'set-cookie')).toHaveLength(2);
  });
});

describe('HttpClient — error responses', () => {
  it('returns 4xx and 5xx responses as responses, not errors', async () => {
    for (const code of [400, 401, 404, 422, 500, 502, 503]) {
      const res = await send({ url: `${server.url}/status/${code}` });
      expect(res.status).toBe(code);
      expect(JSON.parse(res.body.text!).error).toBe(`status ${code}`);
    }
  });

  it('reports connection refused', async () => {
    const closed = await startHttpServer();
    const url = closed.url;
    await closed.close();
    await expectError(send({ url: `${url}/json` }), 'CONNECTION_REFUSED');
  });

  it('reports DNS failures', async () => {
    await expectError(send({ url: 'http://does-not-exist.invalid/' }), 'DNS_FAILURE');
  });

  it('reports connection resets', async () => {
    await expectError(send({ url: `${server.url}/reset` }), 'CONNECTION_RESET');
  });

  it('reports malformed HTTP responses', async () => {
    const raw = await startRawServer('HTTP/1.1 200 OK\r\nBad Header Name: x\r\nContent-Length: 2\r\n\r\nok');
    try {
      await expectError(send({ url: `${raw.url}/` }), 'MALFORMED_RESPONSE');
    } finally {
      await raw.close();
    }
  });

  it('rejects invalid URLs and unsupported protocols', async () => {
    await expectError(prepare({ url: 'ftp://example.com/file' }), 'UNSUPPORTED_PROTOCOL');
    await expectError(prepare({ url: 'http://exa mple.com' }), 'INVALID_URL');
    await expectError(prepare({ url: '' }), 'INVALID_URL');
    await expectError(prepare({ url: '{{missing}}/x' }), 'VARIABLE_ERROR');
  });

  it('rejects header values with line breaks', async () => {
    await expectError(send({ url: `${server.url}/json`, headers: [createKeyValue('X-Bad', 'a\r\nInjected: 1')] }), 'INVALID_REQUEST');
  });
});

describe('HttpClient — timeouts and cancellation', () => {
  it('times out', async () => {
    const err = await expectError(
      send({ url: `${server.url}/slow?ms=3000`, settings: { timeoutMs: 200, followRedirects: true, maxRedirects: 5, verifyTls: true } }),
      'TIMEOUT',
    );
    expect(err.message).toMatch(/200 ms/);
    expect(err.elapsedMs).toBeGreaterThanOrEqual(150);
  });

  it('can be cancelled', async () => {
    const controller = new AbortController();
    const promise = send({ url: `${server.url}/slow?ms=3000` }, controller.signal);
    setTimeout(() => controller.abort(), 100);
    await expectError(promise, 'CANCELLED');
  });

  it('rejects immediately when already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expectError(send({ url: `${server.url}/json` }, controller.signal), 'CANCELLED');
  });
});

describe('HttpClient — large responses', () => {
  it('reads multi-megabyte bodies', async () => {
    const res = await send({ url: `${server.url}/large?bytes=${3 * 1024 * 1024}` });
    expect(res.body.size).toBe(3 * 1024 * 1024);
    expect(res.body.truncated).toBe(false);
  });

  it('truncates bodies over the size limit', async () => {
    const small = new HttpClient({ maxResponseBytes: 100 * 1024 });
    const raw = await small.execute(await prepare({ url: `${server.url}/large?bytes=${1024 * 1024}` }));
    expect(raw.truncated).toBe(true);
    expect(raw.body.length).toBe(100 * 1024);
    expect(raw.warnings.join(' ')).toMatch(/size limit/);
  });
});

describe('HttpClient — redirects', () => {
  it('follows redirects and records hops', async () => {
    const res = await send({ url: `${server.url}/redirect?to=/json` });
    expect(res.status).toBe(200);
    expect(res.redirects).toHaveLength(1);
    expect(res.redirects[0]!.status).toBe(302);
    expect(res.url).toBe(`${server.url}/json`);
  });

  it('does not follow redirects when disabled', async () => {
    const res = await send({
      url: `${server.url}/redirect?to=/json`,
      settings: { timeoutMs: 5000, followRedirects: false, maxRedirects: 5, verifyTls: true },
    });
    expect(res.status).toBe(302);
    expect(res.redirects).toHaveLength(0);
  });

  it('stops redirect loops', async () => {
    await expectError(
      send({ url: `${server.url}/loop`, settings: { timeoutMs: 5000, followRedirects: true, maxRedirects: 3, verifyTls: true } }),
      'TOO_MANY_REDIRECTS',
    );
  });

  it('switches POST to GET on 303 and drops the body', async () => {
    const res = await send({ method: 'POST', url: `${server.url}/redirect?code=303&to=/echo`, body: { type: 'json', text: '{"x":1}' } });
    const echoed = JSON.parse(res.body.text!);
    expect(echoed.method).toBe('GET');
    expect(echoed.body).toBe('');
  });

  it('keeps method and body on 307', async () => {
    const res = await send({ method: 'POST', url: `${server.url}/redirect?code=307&to=/echo`, body: { type: 'text', text: 'payload' } });
    const echoed = JSON.parse(res.body.text!);
    expect(echoed.method).toBe('POST');
    expect(echoed.body).toBe('payload');
  });

  it('strips credentials when redirected to another origin', async () => {
    const other = await startHttpServer();
    try {
      const res = await send({
        url: `${server.url}/redirect?to=${encodeURIComponent(`${other.url}/echo`)}`,
        headers: [createKeyValue('Authorization', 'Bearer secret-token'), createKeyValue('X-Keep', 'yes')],
      });
      const echoed = JSON.parse(res.body.text!);
      expect(echoed.headers.authorization).toBeUndefined();
      expect(echoed.headers['x-keep']).toBe('yes');
      expect(res.redirects[0]!.strippedHeaders).toEqual(['Authorization']);
    } finally {
      await other.close();
    }
  });

  it('strips auth and secret-bearing headers with ordinary names on cross-origin redirects', async () => {
    const other = await startHttpServer();
    try {
      const secrets = new InMemorySecretStore();
      const request = createRequest({
        url: `${server.url}/redirect?to=${encodeURIComponent(`${other.url}/echo`)}`,
        auth: { type: 'apiKey', name: 'Ocp-Apim-Subscription-Key', in: 'header' },
        headers: [createKeyValue('X-Tenant', '{{tenantSecret}}'), createKeyValue('X-Keep', 'yes')],
      });
      await secrets.store(secretKeys.auth(request.id, 'apiKey'), 'sub-key-123');
      const prepared = await prepareRequest(request, {
        resolver: new VariableResolver([{ name: 'env', values: new Map([['tenantSecret', 'tenant-secret-9']]) }]),
        secrets,
        auth: { ownerId: request.id, auth: request.auth },
        readFile: async () => Buffer.from(''),
        secretVariableValues: ['tenant-secret-9'],
      });
      expect(prepared.credentialHeaders.sort()).toEqual(['ocp-apim-subscription-key', 'x-tenant']);

      const res = buildApiResponse(await client.execute(prepared));
      const echoed = JSON.parse(res.body.text!);
      expect(echoed.headers['ocp-apim-subscription-key']).toBeUndefined();
      expect(echoed.headers['x-tenant']).toBeUndefined();
      expect(echoed.headers['x-keep']).toBe('yes');
      expect(res.redirects[0]!.strippedHeaders).toEqual(['X-Tenant', 'Ocp-Apim-Subscription-Key']);
    } finally {
      await other.close();
    }
  });

  it('keeps credentials on same-origin redirects', async () => {
    const res = await send({
      url: `${server.url}/redirect?to=/echo`,
      headers: [createKeyValue('Authorization', 'Bearer secret-token')],
    });
    expect(JSON.parse(res.body.text!).headers.authorization).toBe('Bearer secret-token');
  });
});

describe('HttpClient — TLS', () => {
  it('rejects self-signed certificates by default with a clear message', async () => {
    const err = await expectError(send({ url: `${tlsServer.url}/json` }), 'TLS_ERROR');
    expect(err.message).toMatch(/self-signed/i);
    expect(err.hint).toBeTruthy();
  });

  it('allows a single request to skip verification and reports it', async () => {
    const res = await send({ url: `${tlsServer.url}/json`, settings: { timeoutMs: 5000, followRedirects: true, maxRedirects: 5, verifyTls: false } });
    expect(res.status).toBe(200);
    expect(res.tls?.verificationDisabled).toBe(true);
    expect(res.tls?.authorized).toBe(false);
    expect(res.timings.tls).not.toBeNull();
  });

  it('trusts extra CA certificates without disabling verification', async () => {
    const trusting = new HttpClient({ maxResponseBytes: 1024 * 1024, extraCaCertificates: [testCertificate()] });
    const raw = await trusting.execute(await prepare({ url: `${tlsServer.url}/json` }));
    expect(raw.status).toBe(200);
    expect(raw.tls?.authorized).toBe(true);
    expect(raw.tls?.subject).toContain('CN=localhost');
  });
});

describe('prepareRequest — auth', () => {
  it('applies bearer tokens from secret storage', async () => {
    const secrets = new InMemorySecretStore();
    const request = createRequest({ url: `${server.url}/echo`, auth: { type: 'bearer', prefix: 'Bearer' } });
    await secrets.store(secretKeys.auth(request.id, 'token'), '{{tok}}');
    const prepared = await prepareRequest(request, {
      resolver: new VariableResolver([{ name: 'env', values: new Map([['tok', 'abc']]) }]),
      secrets,
      auth: { ownerId: request.id, auth: request.auth },
      readFile: async () => Buffer.alloc(0),
    });
    expect(prepared.headers.find((h) => h.name === 'Authorization')?.value).toBe('Bearer abc');
    expect(prepared.secretValues).toContain('abc');
  });

  it('applies basic auth and API keys in query', async () => {
    const secrets = new InMemorySecretStore();
    const basic = createRequest({ url: `${server.url}/echo`, auth: { type: 'basic', username: 'user' } });
    await secrets.store(secretKeys.auth(basic.id, 'password'), 'pass');
    const p1 = await prepareRequest(basic, {
      resolver: new VariableResolver([]),
      secrets,
      auth: { ownerId: basic.id, auth: basic.auth },
      readFile: async () => Buffer.alloc(0),
    });
    expect(p1.headers.find((h) => h.name === 'Authorization')?.value).toBe(`Basic ${Buffer.from('user:pass').toString('base64')}`);

    const key = createRequest({ url: `${server.url}/echo`, auth: { type: 'apiKey', name: 'api_key', in: 'query' } });
    await secrets.store(secretKeys.auth(key.id, 'apiKey'), 'k1');
    const p2 = await prepareRequest(key, {
      resolver: new VariableResolver([]),
      secrets,
      auth: { ownerId: key.id, auth: key.auth },
      readFile: async () => Buffer.alloc(0),
    });
    expect(p2.url.search).toBe('?api_key=k1');
  });

  it('warns when a secret is missing and lets explicit headers win', async () => {
    const request = createRequest({
      url: `${server.url}/echo`,
      auth: { type: 'bearer', prefix: 'Bearer' },
      headers: [createKeyValue('Authorization', 'Manual')],
    });
    const prepared = await prepareRequest(request, {
      resolver: new VariableResolver([]),
      secrets: new InMemorySecretStore(),
      auth: { ownerId: request.id, auth: request.auth },
      readFile: async () => Buffer.alloc(0),
    });
    expect(prepared.warnings.join(' ')).toMatch(/Bearer token is not set/);
    expect(prepared.headers.filter((h) => h.name.toLowerCase() === 'authorization')).toEqual([{ name: 'Authorization', value: 'Manual' }]);
  });

  it('resolves relative URLs against the environment base URL', async () => {
    const request = createRequest({ url: '/json' });
    const prepared = await prepareRequest(request, {
      resolver: new VariableResolver([]),
      secrets: new InMemorySecretStore(),
      auth: { ownerId: request.id, auth: { type: 'none' } },
      readFile: async () => Buffer.alloc(0),
      baseUrl: `${server.url}/`,
    });
    expect(prepared.url.href).toBe(`${server.url}/json`);
  });
});
