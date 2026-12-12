import { describe, expect, it } from 'vitest';
import { ScriptSandbox, scriptHash, type ScriptInput } from '../../src/scripting/sandbox';

const sandbox = new ScriptSandbox();
const baseInput: ScriptInput = {
  phase: 'postResponse',
  request: { method: 'GET', url: 'https://api.test/items', headers: [{ name: 'Accept', value: '*/*' }], body: null },
  response: {
    status: 200,
    statusText: 'OK',
    headers: [{ name: 'Content-Type', value: 'application/json' }],
    body: JSON.stringify({ id: 7, items: [1, 2, 3], token: 'abc' }),
    timeMs: 42,
    size: 48,
  },
  variables: { baseUrl: 'https://api.test' },
};

describe('ScriptSandbox', () => {
  it('runs tests, sets variables and captures logs', async () => {
    const out = await sandbox.run(
      `
      const body = ai.response.json();
      ai.test('status is 200', () => ai.expect(ai.response.status).toBe(200));
      ai.test('has three items', () => ai.expect(body.items).toHaveLength(3));
      ai.test('fails nicely', () => ai.expect(body.id).not.toBe(7));
      ai.variables.set('token', body.token);
      ai.variables.set('count', body.items.length, 'runtime');
      console.log('base', ai.variables.get('baseUrl'), { n: 1 });
      `,
      baseInput,
      { timeoutMs: 1000 },
    );
    expect(out.error).toBeUndefined();
    expect(out.tests).toEqual([
      { name: 'status is 200', passed: true },
      { name: 'has three items', passed: true },
      { name: 'fails nicely', passed: false, message: 'Expected not: 7 to be 7' },
    ]);
    expect(out.variables).toEqual([
      { name: 'token', value: 'abc', scope: 'environment' },
      { name: 'count', value: '3', scope: 'runtime' },
    ]);
    expect(out.logs).toEqual(['base https://api.test {"n":1}']);
  });

  it('lets pre-request scripts modify the request', async () => {
    const out = await sandbox.run(
      `ai.request.headers.set('X-Signature', 'sig-' + ai.request.method); ai.request.url = ai.request.url + '?signed=1'; ai.request.headers.remove('accept');`,
      { ...baseInput, phase: 'preRequest', response: undefined },
      { timeoutMs: 1000 },
    );
    expect(out.request?.url).toBe('https://api.test/items?signed=1');
    expect(out.request?.headers).toEqual([{ name: 'X-Signature', value: 'sig-GET' }]);
  });

  it('does not allow post-response scripts to modify the request', async () => {
    const out = await sandbox.run(`ai.request.url = 'https://evil'`, baseInput, { timeoutMs: 1000 });
    expect(out.request).toBeUndefined();
  });

  it('has no access to Node.js, the network or the file system', async () => {
    const out = await sandbox.run(
      `
      ai.test('no require', () => ai.expect(typeof require).toBe('undefined'));
      ai.test('no process', () => ai.expect(typeof process).toBe('undefined'));
      ai.test('no fetch', () => ai.expect(typeof fetch).toBe('undefined'));
      ai.test('no XMLHttpRequest', () => ai.expect(typeof XMLHttpRequest).toBe('undefined'));
      ai.test('no setTimeout', () => ai.expect(typeof setTimeout).toBe('undefined'));
      `,
      baseInput,
      { timeoutMs: 1000 },
    );
    expect(out.tests.every((t) => t.passed)).toBe(true);
  });

  it('stops infinite loops', async () => {
    const out = await sandbox.run('while (true) {}', baseInput, { timeoutMs: 200 });
    expect(out.error).toMatch(/stopped after 200 ms/);
  });

  it('stops runaway memory use', async () => {
    const out = await sandbox.run('const a = []; while (true) a.push("x".repeat(1e5));', baseInput, { timeoutMs: 5000, memoryBytes: 8 * 1024 * 1024 });
    expect(out.error).toBeTruthy();
  });

  it('reports script errors without crashing', async () => {
    const out = await sandbox.run('ai.test("ok", () => {}); throw new Error("boom")', baseInput, { timeoutMs: 1000 });
    expect(out.error).toBe('boom');
    expect(out.tests).toHaveLength(1);
    const syntax = await sandbox.run('this is not js', baseInput, { timeoutMs: 1000 });
    expect(syntax.error).toMatch(/SyntaxError/);
  });

  it('hashes scripts for consent tracking', () => {
    expect(scriptHash('a')).toHaveLength(64);
    expect(scriptHash('a')).not.toBe(scriptHash('b'));
  });
});
