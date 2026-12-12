import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JsonFileStore } from '../../src/storage/jsonFileStore';
import { CollectionRepository, TemplateRepository } from '../../src/storage/repositories';
import { HistoryRepository } from '../../src/storage/historyRepository';
import { InMemorySecretStore, secretKeys } from '../../src/storage/secretStore';
import { EnvironmentService } from '../../src/environments/environmentService';
import { createCollection, createFolder, createKeyValue, createRequest } from '../../src/shared/defaults';
import { CollectionSchema } from '../../src/shared/validation';
import {
  authChain,
  duplicateItem,
  findItem,
  insertItem,
  moveItem,
  removeItem,
  renameItem,
  updateRequest,
  walkRequests,
} from '../../src/collections/collectionOps';
import { exportCollection, importCollection, ImportError } from '../../src/collections/portability';
import { resolveEffectiveAuth, copyAuthSecrets, describeSecret } from '../../src/authentication/auth';
import { REDACTED, MASK } from '../../src/shared/redaction';
import type { ExecutionResult, HistoryEntry } from '../../src/shared/models';

let dir: string;
let corrupt: string[];
let store: JsonFileStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'api-inspector-test-'));
  corrupt = [];
  store = new JsonFileStore(dir, (file) => corrupt.push(file));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('JsonFileStore', () => {
  it('writes atomically and reads back', async () => {
    const c = createCollection('A');
    await store.write('collections/x.json', c);
    expect(await store.read('collections/x.json', CollectionSchema)).toEqual(c);
    const files = await readdir(path.join(dir, 'collections'));
    expect(files).toEqual(['x.json']); // no temp files left behind
  });

  it('quarantines corrupt files instead of overwriting them', async () => {
    await mkdir(path.join(dir, 'collections'), { recursive: true });
    await writeFile(path.join(dir, 'collections', 'bad.json'), '{not json');
    expect(await store.read('collections/bad.json', CollectionSchema)).toBeUndefined();
    expect(corrupt).toHaveLength(1);
    const files = await readdir(path.join(dir, 'collections'));
    expect(files.some((f) => f.startsWith('bad.json.corrupt-'))).toBe(true);
  });

  it('refuses paths outside the storage folder', () => {
    expect(() => store.resolve('../escape.json')).toThrow(/outside/);
  });

  it('serialises concurrent writes to the same file', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => store.write('n.json', { version: 1, items: [], n: i })));
    const data = JSON.parse(await readFile(path.join(dir, 'n.json'), 'utf8'));
    expect(data.n).toBe(19);
  });
});

describe('collections', () => {
  it('persists collections across repository instances', async () => {
    const repo = new CollectionRepository(store);
    await repo.load();
    let c = createCollection('Users API');
    c = insertItem(c, null, { kind: 'request', request: createRequest({ name: 'List', url: 'https://x/users' }) });
    await repo.save(c);
    const again = new CollectionRepository(store);
    await again.load();
    expect(again.get(c.id)?.items).toHaveLength(1);
  });

  it('supports folder operations, duplication and moves', () => {
    let c = createCollection('C');
    const folder = createFolder('Folder');
    const sub = createFolder('Sub');
    const req = createRequest({ name: 'R' });
    c = insertItem(c, null, folder);
    c = insertItem(c, folder.id, sub);
    c = insertItem(c, sub.id, { kind: 'request', request: req });
    expect(findItem(c, req.id)?.ancestors.map((a) => a.name)).toEqual(['Folder', 'Sub']);

    c = renameItem(c, req.id, 'Renamed');
    expect(findItem(c, req.id)?.item.kind === 'request' && findItem(c, req.id)?.item).toBeTruthy();
    const dup = duplicateItem(c, folder.id);
    expect(dup.collection.items).toHaveLength(2);
    expect([...walkRequests(dup.collection.items)].map((r) => r.request.name)).toEqual(['Renamed', 'Renamed']);
    expect(dup.mapping.ids.get(req.id)).toBeTruthy();
    expect(dup.mapping.ids.get(req.id)).not.toBe(req.id);

    c = moveItem(c, req.id, null);
    expect(c.items.map((i) => i.kind)).toEqual(['folder', 'request']);
    expect(() => moveItem(c, folder.id, sub.id)).toThrow(/subfolders/);

    const updated = updateRequest(c, { ...req, name: 'X', url: 'https://changed' });
    expect(findItem(updated, req.id)?.item).toMatchObject({ request: { url: 'https://changed' } });
    expect(removeItem(updated, req.id).items).toHaveLength(1);
    expect(c).not.toBe(updated); // immutability
  });

  it('resolves inherited auth through folders', () => {
    let c = createCollection('C');
    c.auth = { type: 'bearer', prefix: 'Bearer' };
    const folder = createFolder('F');
    folder.auth = { type: 'basic', username: 'u' };
    const req = createRequest();
    c = insertItem(c, null, folder);
    c = insertItem(c, folder.id, { kind: 'request', request: req });
    expect(resolveEffectiveAuth(authChain(c, req))).toEqual({ ownerId: folder.id, auth: folder.auth });
    const c2 = { ...c, items: [{ kind: 'request' as const, request: req }] };
    expect(resolveEffectiveAuth(authChain(c2, req)).auth.type).toBe('bearer');
  });
});

describe('collection import/export', () => {
  it('redacts sensitive values on export but keeps variable references', () => {
    let c = createCollection('Export me');
    c.variables = [createKeyValue('api_key', 'live-key'), createKeyValue('page', '1')];
    c = insertItem(c, null, {
      kind: 'request',
      request: createRequest({
        name: 'Secret request',
        headers: [createKeyValue('Authorization', 'Bearer real-token'), createKeyValue('X-Token', '{{token}}'), createKeyValue('Accept', 'json')],
        params: [createKeyValue('access_token', 'abc')],
        body: { type: 'form-urlencoded', fields: [createKeyValue('password', 'hunter2')] },
      }),
    });
    const { file, report } = exportCollection(c);
    const text = JSON.stringify(file);
    for (const secret of ['live-key', 'real-token', 'hunter2', '"abc"']) expect(text).not.toContain(secret);
    expect(text).toContain('{{token}}');
    expect(report.redacted).toHaveLength(4);
    const req = [...walkRequests(file.collection.items)][0]!.request;
    expect(req.headers[0]!.value).toBe(REDACTED);
    expect(req.headers[2]!.value).toBe('json');
  });

  it('round-trips through the native format with fresh ids', () => {
    let c = createCollection('Round trip');
    const req = createRequest({ name: 'R', scripts: { preRequest: 'ai.variables.set("a", 1)', postResponse: '' } });
    c = insertItem(c, null, { kind: 'request', request: req });
    const { file } = exportCollection(c);
    const imported = importCollection(JSON.stringify(file));
    expect(imported.source).toBe('native');
    expect(imported.collection.name).toBe('Round trip');
    expect(imported.collection.id).not.toBe(c.id);
    expect([...walkRequests(imported.collection.items)][0]!.request.id).not.toBe(req.id);
    expect(imported.hasScripts).toBe(true);
  });

  it('imports Postman v2.1 collections and moves credentials to pending secrets', () => {
    const postman = {
      info: { name: 'Postman API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      auth: { type: 'bearer', bearer: [{ key: 'token', value: 'pm-token', type: 'string' }] },
      variable: [{ key: 'baseUrl', value: 'https://api.test' }],
      item: [
        {
          name: 'Folder',
          item: [
            {
              name: 'Create',
              request: {
                method: 'POST',
                url: { raw: '{{baseUrl}}/items?draft=true', query: [{ key: 'draft', value: 'true' }, { key: 'x', value: '1', disabled: true }] },
                header: [{ key: 'Content-Type', value: 'application/json' }],
                body: { mode: 'raw', raw: '{"a":1}', options: { raw: { language: 'json' } } },
                auth: { type: 'basic', basic: [{ key: 'username', value: 'u' }, { key: 'password', value: 'p' }] },
              },
              event: [{ listen: 'test', script: { exec: ['pm.test()'] } }],
            },
          ],
        },
        { name: 'Simple', request: 'https://api.test/ping' },
      ],
    };
    const result = importCollection(JSON.stringify(postman));
    expect(result.source).toBe('postman');
    const requests = [...walkRequests(result.collection.items)].map((r) => r.request);
    expect(requests).toHaveLength(2);
    const create = requests[0]!;
    expect(create.method).toBe('POST');
    expect(create.url).toBe('{{baseUrl}}/items');
    expect(create.params.map((p) => [p.key, p.enabled])).toEqual([['draft', true], ['x', false]]);
    expect(create.body).toEqual({ type: 'json', text: '{"a":1}' });
    expect(create.auth).toEqual({ type: 'basic', username: 'u' });
    expect(requests[1]!.url).toBe('https://api.test/ping');
    expect(result.collection.auth).toEqual({ type: 'bearer', prefix: 'Bearer' });
    expect(result.pendingSecrets.map((s) => [s.field, s.value]).sort()).toEqual([['password', 'p'], ['token', 'pm-token']]);
    expect(JSON.stringify(result.collection)).not.toContain('pm-token');
    expect(result.warnings.join(' ')).toMatch(/scripts/);
  });

  it('rejects unknown and invalid files', () => {
    expect(() => importCollection('nope')).toThrow(ImportError);
    expect(() => importCollection('{"hello":1}')).toThrow(/Unrecognised/);
    expect(() => importCollection('{"format":"api-response-inspector.collection","formatVersion":1,"collection":{"items":"x"}}')).toThrow(/invalid/);
  });
});

describe('secrets', () => {
  it('describes secrets without revealing them', () => {
    expect(describeSecret(undefined)).toEqual({ isSet: false, display: '' });
    expect(describeSecret('abc')).toEqual({ isSet: true, display: MASK });
    expect(describeSecret('{{token}}')).toEqual({ isSet: true, display: '{{token}}' });
  });

  it('copies auth secrets for duplicated requests', async () => {
    const secrets = new InMemorySecretStore();
    await secrets.store(secretKeys.auth('a', 'header:h1'), 'v1');
    await copyAuthSecrets(
      secrets,
      'a',
      { type: 'custom', headers: [{ id: 'h1', name: 'X', enabled: true }] },
      'b',
      { type: 'custom', headers: [{ id: 'h2', name: 'X', enabled: true }] },
    );
    expect(await secrets.get(secretKeys.auth('b', 'header:h2'))).toBe('v1');
  });
});

describe('EnvironmentService', () => {
  it('keeps secret values out of the JSON file', async () => {
    const secrets = new InMemorySecretStore();
    const service = new EnvironmentService(store, secrets);
    await service.load();
    const env = await service.create('Development', 'http://localhost:3000');
    await service.addVariable(env.id, 'token', 'dev-secret', true);
    await service.addVariable(env.id, 'user', 'ada', false);
    const fileText = await readFile(path.join(dir, 'environments.json'), 'utf8');
    expect(fileText).not.toContain('dev-secret');
    expect(fileText).toContain('ada');
    const values = await service.resolveValues(env.id);
    expect(values.get('token')).toBe('dev-secret');
    expect(values.get('baseUrl')).toBe('http://localhost:3000');
    expect(await service.activeSecretValues()).toEqual(['dev-secret']);
  });

  it('switches environments and toggles secret storage', async () => {
    const secrets = new InMemorySecretStore();
    const service = new EnvironmentService(store, secrets);
    await service.load();
    const dev = await service.create('Development');
    const prod = await service.create('Production');
    expect(service.getActive()?.id).toBe(dev.id); // first one becomes active
    await service.setActive(prod.id);
    expect(service.getActive()?.name).toBe('Production');
    const v = await service.addVariable(prod.id, 'key', 'value', false);
    await service.setVariableSecret(prod.id, v.id, true);
    expect(service.get(prod.id)!.variables[0]!.value).toBe('');
    expect(await service.getVariableValue(prod.id, v.id)).toBe('value');
    await service.setVariableSecret(prod.id, v.id, false);
    expect(service.get(prod.id)!.variables[0]!.value).toBe('value');
    await service.delete(prod.id);
    expect(service.getActive()).toBeNull();
  });

  it('sets variables by name for extraction and chaining', async () => {
    const service = new EnvironmentService(store, new InMemorySecretStore());
    await service.load();
    await service.setByName('environment', 'orderId', '42'); // no active env → globals
    expect((await service.resolveValues('__globals__')).get('orderId')).toBe('42');
    const env = await service.create('Test');
    await service.setActive(env.id);
    const result = await service.setByName('environment', 'auth_token', 'tok');
    expect(result.scope).toBe('environment');
    expect(service.get(env.id)!.variables[0]).toMatchObject({ key: 'auth_token', secret: true, value: '' });
    await service.setByName('runtime', 'temp', 'x');
    expect(service.runtime.get('temp')).toBe('x');
  });

  it('exports without secrets and imports Postman environments', async () => {
    const secrets = new InMemorySecretStore();
    const service = new EnvironmentService(store, secrets);
    await service.load();
    const env = await service.create('Staging');
    await service.addVariable(env.id, 'password', 'p@ss', true);
    const { file, secretsOmitted } = service.exportEnvironments([env.id], false);
    expect(JSON.stringify(file)).not.toContain('p@ss');
    expect(secretsOmitted).toEqual(['Staging: password']);

    const result = await service.importEnvironments(
      JSON.stringify({ name: 'Staging', values: [{ key: 'host', value: 'h', enabled: true }, { key: 'apiKey', value: 'k-1', type: 'secret', enabled: true }] }),
    );
    expect(result.imported).toEqual(['Staging (imported)']);
    const importedEnv = service.list().find((e) => e.name === 'Staging (imported)')!;
    expect(importedEnv.variables.find((v) => v.key === 'apiKey')).toMatchObject({ secret: true, value: '' });
    expect((await service.resolveValues(importedEnv.id)).get('apiKey')).toBe('k-1');
  });
});

describe('HistoryRepository', () => {
  const entry = (id: string, requestId = 'r1', duration = 100): HistoryEntry => ({
    id,
    timestamp: Date.now(),
    request: createRequest({ id: requestId }),
    resolvedUrl: 'http://x',
    environmentName: null,
    status: 200,
    durationMs: duration,
    hasBody: false,
  });
  const result = (size: number): ExecutionResult => ({
    requestId: 'r1',
    response: {
      status: 200,
      statusText: 'OK',
      httpVersion: '1.1',
      url: 'http://x',
      headers: [],
      body: { kind: 'text', contentType: 'text/plain', size, encodedSize: null, truncated: false, text: 'x'.repeat(size) },
      timings: { total: 1, dns: null, tcp: null, tls: null, ttfb: null, download: null, notes: [] },
      sizes: { headers: 0, body: size },
      redirects: [],
      warnings: [],
      timestamp: 0,
    },
    assertions: [],
    scriptTests: [],
    scriptLogs: [],
    extracted: [],
    unresolvedVariables: [],
  });

  it('caps entries and skips large bodies', async () => {
    const repo = new HistoryRepository(store, () => ({ maxEntries: 3, saveBodies: true, maxBodyBytes: 10 }));
    await repo.load();
    for (let i = 0; i < 5; i++) await repo.add(entry(`e${i}`, 'r1', 100 + i), result(5));
    expect(repo.list().map((e) => e.id)).toEqual(['e4', 'e3', 'e2']);
    expect((await repo.getResult('e4'))?.response?.body.text).toBe('xxxxx');
    expect(await repo.getResult('e0')).toBeUndefined();
    const big = await repo.add(entry('big'), result(50));
    expect(big?.hasBody).toBe(false);
    expect((await repo.getResult('big'))?.response?.body.text).toBeUndefined();
    expect(repo.samplesFor('r1').map((s) => s.total)).toEqual([103, 104, 100]);
    await repo.clear();
    expect(repo.list()).toEqual([]);
  });
});

describe('ListFileRepository', () => {
  it('saves, updates and deletes', async () => {
    const repo = new TemplateRepository(store);
    await repo.load();
    const t = { id: 't1', name: 'T', request: createRequest(), createdAt: 1 };
    await repo.save(t);
    await repo.save({ ...t, name: 'T2' });
    expect(repo.list().map((x) => x.name)).toEqual(['T2']);
    const again = new TemplateRepository(store);
    await again.load();
    expect(again.get('t1')?.name).toBe('T2');
    await again.delete('t1');
    expect(again.list()).toEqual([]);
  });
});
