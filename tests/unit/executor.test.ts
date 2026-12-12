import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JsonFileStore } from '../../src/storage/jsonFileStore';
import { BaselineRepository, CollectionRepository, SchemaRepository, SpecRepository } from '../../src/storage/repositories';
import { HistoryRepository } from '../../src/storage/historyRepository';
import { InMemorySecretStore, secretKeys } from '../../src/storage/secretStore';
import { EnvironmentService } from '../../src/environments/environmentService';
import { RequestExecutor, type ExecutorDeps, type ScriptPolicy, applyScriptRequest, scrubResult } from '../../src/runner/executor';
import { CollectionRunner } from '../../src/runner/collectionRunner';
import { SchemaValidator } from '../../src/schema-validator/validator';
import { ScriptSandbox } from '../../src/scripting/sandbox';
import { SecretScrubber, REDACTED } from '../../src/shared/redaction';
import { createAssertion, createCollection, createExtraction, createKeyValue, createRequest, DEFAULT_RUN_OPTIONS } from '../../src/shared/defaults';
import { insertItem } from '../../src/collections/collectionOps';
import { inferSchema } from '../../src/schema-validator/infer';
import { renderRunReport, renderResponseReport } from '../../src/reports/html';
import { startHttpServer, type TestServer } from '../helpers/testServer';

let server: TestServer;
let dir: string;
let deps: ExecutorDeps;
let executor: RequestExecutor;
let policyCalls: string[];
let allowScripts = true;

beforeAll(async () => {
  server = await startHttpServer();
});
afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'api-inspector-exec-'));
  const store = new JsonFileStore(dir);
  const secrets = new InMemorySecretStore();
  const environments = new EnvironmentService(store, secrets);
  const collections = new CollectionRepository(store);
  const history = new HistoryRepository(store, () => ({ maxEntries: 50, saveBodies: true, maxBodyBytes: 1024 * 1024 }));
  const schemas = new SchemaRepository(store);
  const specs = new SpecRepository(store);
  const baselines = new BaselineRepository(store);
  await Promise.all([environments.load(), collections.load(), history.load(), schemas.load(), specs.load(), baselines.load()]);
  policyCalls = [];
  allowScripts = true;
  const scriptPolicy: ScriptPolicy = {
    decide: async (_r, phase) => {
      policyCalls.push(phase);
      return allowScripts ? { decision: 'run' } : { decision: 'skip', reason: 'not approved' };
    },
  };
  deps = {
    environments,
    collections,
    history,
    schemas,
    specs,
    baselines,
    secrets,
    validator: new SchemaValidator(),
    sandbox: new ScriptSandbox(),
    scriptPolicy,
    config: () => ({
      userAgent: 'test',
      maxResponseBytes: 5 * 1024 * 1024,
      extraCaCertificates: [],
      slowThresholdMs: 5000,
      regressionFactor: 2,
      scriptsEnabled: true,
      scriptTimeoutMs: 1000,
    }),
    readFile: async () => Buffer.alloc(0),
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined },
    scrubber: new SecretScrubber(),
  };
  executor = new RequestExecutor(deps);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('RequestExecutor', () => {
  it('runs a request with environment variables, assertions and history', async () => {
    const env = await deps.environments.create('Local', server.url);
    await deps.environments.setActive(env.id);
    const request = createRequest({
      url: '/json',
      assertions: [
        createAssertion({ source: 'status', operator: 'equals', expected: '200' }),
        createAssertion({ source: 'jsonPath', property: '$.name', operator: 'equals', expected: 'Ada' }),
        createAssertion({ source: 'jsonPath', property: '$.missing', operator: 'exists' }),
      ],
    });
    const result = await executor.execute(request);
    expect(result.error).toBeUndefined();
    expect(result.response?.status).toBe(200);
    expect(result.assertions.map((a) => a.passed)).toEqual([true, true, false]);
    expect(result.historyId).toBeTruthy();
    expect(deps.history.list()[0]?.status).toBe(200);
    expect(result.performance?.samples).toHaveLength(1);
  });

  it('uses inherited collection auth from secret storage and redacts it everywhere', async () => {
    let collection = createCollection('Secure');
    collection.auth = { type: 'bearer', prefix: 'Bearer' };
    const request = createRequest({ url: `${server.url}/echo`, auth: { type: 'inherit' } });
    collection = insertItem(collection, null, { kind: 'request', request });
    await deps.collections.save(collection);
    await deps.secrets.store(secretKeys.auth(collection.id, 'token'), 'very-secret-token');

    const result = await executor.execute(request, { collectionId: collection.id });
    const echoed = JSON.parse(result.response!.body.text!);
    expect(echoed.headers.authorization).toBe('Bearer very-secret-token'); // sent on the wire
    expect(result.resolved?.headers.find((h) => h.name === 'Authorization')?.value).toBe(REDACTED); // never shown
    const stored = await deps.history.getResult(result.historyId!);
    expect(JSON.stringify(stored)).not.toContain('very-secret-token'); // scrubbed from stored body too
  });

  it('masks secret variables used in the URL path in the resolved request and history', async () => {
    const env = await deps.environments.create('Secret env');
    await deps.environments.addVariable(env.id, 'accountKey', 'acct"4<2>', true); // percent-encoded in the path
    await deps.environments.setActive(env.id);
    const request = createRequest({ url: `${server.url}/accounts/{{accountKey}}/summary` });

    const result = await executor.execute(request);
    expect(result.error?.message).toBeUndefined();
    expect(result.resolved?.url).toContain('/accounts/');
    expect(result.resolved!.url).not.toContain('acct');
    expect(result.resolved!.url).toContain(REDACTED);
    const entry = deps.history.list()[0];
    expect(JSON.stringify(entry)).not.toContain('acct');
  });

  it('chains requests through extracted variables', async () => {
    const first = createRequest({
      url: `${server.url}/json`,
      extractions: [createExtraction({ source: 'jsonPath', expression: '$.id', variable: 'userId', scope: 'runtime' })],
    });
    const second = createRequest({ url: `${server.url}/echo`, params: [createKeyValue('user', '{{userId}}')] });
    await executor.execute(first);
    const result = await executor.execute(second);
    expect(JSON.parse(result.response!.body.text!).url).toBe('/echo?user=1');
  });

  it('runs scripts in the sandbox after the policy approves them', async () => {
    const request = createRequest({
      url: `${server.url}/echo`,
      scripts: {
        preRequest: `ai.request.headers.set('X-From-Script', 'yes'); ai.variables.set('stamp', 'abc', 'runtime');`,
        postResponse: `const b = ai.response.json(); ai.test('header arrived', () => ai.expect(b.headers['x-from-script']).toBe('yes')); console.log('stamp', ai.variables.get('stamp'));`,
      },
    });
    const result = await executor.execute(request);
    expect(policyCalls).toEqual(['preRequest', 'postResponse']);
    expect(result.scriptTests).toEqual([{ name: 'header arrived', passed: true }]);
    expect(result.scriptLogs).toEqual(['[Post-response] stamp abc']);

    allowScripts = false;
    const skipped = await executor.execute(request);
    expect(skipped.scriptTests).toEqual([]);
    expect(skipped.scriptLogs.join(' ')).toMatch(/skipped: not approved/);
  });

  it('validates against an attached JSON Schema', async () => {
    const schema = inferSchema({ id: 1, name: 'x', tags: ['a'], active: true, profile: { age: 1 } });
    (schema.properties as Record<string, unknown>).name = { type: 'integer' };
    await deps.schemas.save({ version: 1, id: 's1', name: 'User', schema, createdAt: 0 });
    const result = await executor.execute(createRequest({ url: `${server.url}/json`, schemaId: 's1' }));
    expect(result.validation?.valid).toBe(false);
    expect(result.validation?.issues[0]).toMatchObject({ path: '$.name' });
  });

  it('diffs against a baseline', async () => {
    const request = createRequest({ url: `${server.url}/json` });
    await deps.baselines.save({ version: 1, requestId: request.id, timestamp: 1, status: 200, bodyText: JSON.stringify({ id: 1, name: 'Grace' }) });
    const result = await executor.execute(request);
    const kinds = result.baselineDiff!.result.changes.map((c) => `${c.kind}:${c.path}`);
    expect(kinds).toContain('changed:$.name');
    expect(kinds).toContain('added:$.tags');
  });

  it('records errors in the result and history', async () => {
    const result = await executor.execute(createRequest({ url: 'http://127.0.0.1:1/' }));
    expect(result.error?.code).toBe('CONNECTION_REFUSED');
    expect(deps.history.list()[0]?.errorCode).toBe('CONNECTION_REFUSED');
  });

  it('applies script request changes to the request model', () => {
    const request = createRequest({ url: 'https://a.test/x', headers: [createKeyValue('Keep', '1'), { ...createKeyValue('Off', '0'), enabled: false }], body: { type: 'json', text: '{}' } });
    const next = applyScriptRequest(request, { method: 'post', url: 'https://a.test/y?q=1', headers: [{ name: 'Keep', value: '2' }], body: '{"a":1}' });
    expect(next.method).toBe('POST');
    expect(next.url).toBe('https://a.test/y');
    expect(next.params.map((p) => p.key)).toEqual(['q']);
    expect(next.headers.map((h) => `${h.key}=${h.value}:${h.enabled}`)).toEqual(['Keep=2:true', 'Off=0:false']);
    expect(next.body).toEqual({ type: 'json', text: '{"a":1}' });
  });
});

describe('CollectionRunner', () => {
  it('runs requests in order with chaining, iterations and a report', async () => {
    let collection = createCollection('Flow');
    const login = createRequest({
      name: 'Login',
      url: `${server.url}/json`,
      extractions: [createExtraction({ source: 'jsonPath', expression: '$.name', variable: 'who' })],
    });
    const use = createRequest({
      name: 'Use',
      url: `${server.url}/echo`,
      headers: [createKeyValue('X-Who', '{{who}}')],
      assertions: [createAssertion({ source: 'jsonPath', property: "$.headers['x-who']", operator: 'equals', expected: 'Ada' })],
    });
    const failing = createRequest({ name: 'Broken', url: `${server.url}/status/500`, assertions: [createAssertion({ expected: '200' })] });
    collection = insertItem(collection, null, { kind: 'request', request: login });
    collection = insertItem(collection, null, { kind: 'request', request: use });
    collection = insertItem(collection, null, { kind: 'request', request: failing });
    await deps.collections.save(collection);

    const runner = new CollectionRunner(executor, deps.environments);
    const progress: number[] = [];
    const summary = await runner.run({
      name: 'Flow',
      collectionId: collection.id,
      requests: [login, use, failing],
      options: { ...DEFAULT_RUN_OPTIONS, iterations: 2, persistVariables: false },
      signal: new AbortController().signal,
      onProgress: (s) => progress.push(s.items.length),
    });
    expect(summary.total).toBe(6);
    expect(summary.items.map((i) => `${i.iteration}:${i.name}:${i.passed}`)).toEqual([
      '1:Login:true',
      '1:Use:true',
      '1:Broken:false',
      '2:Login:true',
      '2:Use:true',
      '2:Broken:false',
    ]);
    expect(summary.passed).toBe(4);
    expect(summary.failed).toBe(2);
    expect(progress.at(-1)).toBe(6);
    // persistVariables: false keeps extracted values out of the environment
    expect((await deps.environments.resolveValues('__globals__')).has('who')).toBe(false);

    const html = renderRunReport(summary);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Flow — run report');
    expect(html).toContain('FAIL');
  });

  it('stops on failure and can be cancelled', async () => {
    const collection = createCollection('C');
    await deps.collections.save(collection);
    const runner = new CollectionRunner(executor, deps.environments);
    const bad = createRequest({ name: 'Bad', url: `${server.url}/status/404`, assertions: [createAssertion({ expected: '200' })] });
    const good = createRequest({ name: 'Good', url: `${server.url}/json` });
    const stopped = await runner.run({
      name: 'C',
      collectionId: collection.id,
      requests: [bad, good],
      options: { ...DEFAULT_RUN_OPTIONS, stopOnFailure: true },
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(stopped.items).toHaveLength(1);

    const controller = new AbortController();
    controller.abort();
    const cancelled = await runner.run({
      name: 'C',
      collectionId: collection.id,
      requests: [good],
      options: DEFAULT_RUN_OPTIONS,
      signal: controller.signal,
      onProgress: () => undefined,
    });
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.items).toHaveLength(0);
  });
});

describe('reports', () => {
  it('escapes HTML in response reports', async () => {
    const result = await executor.execute(createRequest({ url: `${server.url}/html` }));
    const html = renderResponseReport('<script>alert(1)</script>', result);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;h1&gt;Hello&lt;/h1&gt;');
  });

  it('redacts session cookies and echoed secrets in response reports', async () => {
    const cookies = await executor.execute(createRequest({ url: `${server.url}/cookies` }));
    const cookieReport = renderResponseReport('Cookies', scrubResult(cookies, deps.scrubber));
    expect(cookieReport).not.toContain('abc123');
    expect(cookieReport).toContain(REDACTED);

    const env = await deps.environments.create('Report env');
    await deps.environments.addVariable(env.id, 'reportToken', 'report-token-77', true);
    await deps.environments.setActive(env.id);
    const echoed = await executor.execute(
      createRequest({ url: `${server.url}/echo`, headers: [createKeyValue('X-Trace', '{{reportToken}}')] }),
    );
    expect(echoed.response?.body.text).toContain('report-token-77'); // the server echoed it back
    const echoReport = renderResponseReport('Echo', scrubResult(echoed, deps.scrubber));
    expect(echoReport).not.toContain('report-token-77');
  });
});
