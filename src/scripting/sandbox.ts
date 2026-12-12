// Script sandbox built on QuickJS compiled to WebAssembly.
//
// Security model:
//  - Scripts run inside a separate JavaScript engine (QuickJS) inside a
//    WebAssembly instance. They cannot reach Node.js, the file system, the
//    network, or VS Code: NO host functions are exposed at all.
//  - Data goes in as a JSON literal and comes out as a JSON string.
//  - Memory (32 MB), stack size and wall-clock time are limited.
//  - Each run gets a fresh runtime that is disposed afterwards.
// Callers must also check workspace trust and per-script user consent.

import { createHash } from 'node:crypto';
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import type { HttpHeader, ScriptTestResult, VariableScope } from '../shared/models';

export type ScriptPhase = 'preRequest' | 'postResponse';

export interface ScriptRequestData {
  method: string;
  url: string;
  headers: HttpHeader[];
  /** Body text for text-based bodies; null otherwise (read-only then). */
  body: string | null;
}

export interface ScriptResponseData {
  status: number;
  statusText: string;
  headers: HttpHeader[];
  body: string;
  timeMs: number;
  size: number;
}

export interface ScriptInput {
  phase: ScriptPhase;
  request: ScriptRequestData;
  response?: ScriptResponseData;
  variables: Record<string, string>;
}

export interface ScriptOutput {
  logs: string[];
  tests: ScriptTestResult[];
  variables: Array<{ name: string; value: string; scope: VariableScope }>;
  /** Pre-request scripts may change the request. */
  request?: ScriptRequestData;
  error?: string;
  durationMs: number;
}

export interface SandboxLimits {
  timeoutMs: number;
  memoryBytes?: number;
  stackBytes?: number;
}

export function scriptHash(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

// Runs inside QuickJS before the user script. Defines `ai` and `console`.
const PRELUDE = String.raw`
"use strict";
const __logs = [];
const __tests = [];
const __vars = [];
const __fmt = (v) => { if (typeof v === 'string') return v; try { return JSON.stringify(v); } catch (e) { return String(v); } };
const console = {
  log: (...a) => { if (__logs.length < 500) __logs.push(a.map(__fmt).join(' ')); },
};
console.info = console.log; console.warn = (...a) => console.log('[warn]', ...a); console.error = (...a) => console.log('[error]', ...a); console.debug = console.log;

const __headersApi = (list, writable) => {
  const api = {
    get(name) { const n = String(name).toLowerCase(); const h = list.find((x) => x.name.toLowerCase() === n); return h ? h.value : undefined; },
    has(name) { return api.get(name) !== undefined; },
    list() { return list.map((h) => ({ name: h.name, value: h.value })); },
    toObject() { const o = {}; for (const h of list) o[h.name] = h.value; return o; },
  };
  if (writable) {
    api.set = (name, value) => { const n = String(name).toLowerCase(); const i = list.findIndex((x) => x.name.toLowerCase() === n); if (i >= 0) list[i].value = String(value); else list.push({ name: String(name), value: String(value) }); };
    api.remove = (name) => { const n = String(name).toLowerCase(); for (let i = list.length - 1; i >= 0; i--) if (list[i].name.toLowerCase() === n) list.splice(i, 1); };
  }
  return api;
};

const __deepEqual = (a, b) => {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => __deepEqual(a[k], b[k]));
};

const __expect = (actual, negate) => {
  const assert = (ok, msg) => { if (negate ? ok : !ok) throw new Error((negate ? 'Expected not: ' : 'Expected: ') + msg); };
  const m = {
    toBe: (e) => assert(actual === e, __fmt(actual) + ' to be ' + __fmt(e)),
    toEqual: (e) => assert(__deepEqual(actual, e), __fmt(actual) + ' to equal ' + __fmt(e)),
    toBeTruthy: () => assert(!!actual, __fmt(actual) + ' to be truthy'),
    toBeFalsy: () => assert(!actual, __fmt(actual) + ' to be falsy'),
    toBeDefined: () => assert(actual !== undefined, 'value to be defined'),
    toBeNull: () => assert(actual === null, __fmt(actual) + ' to be null'),
    toContain: (e) => assert(actual != null && (typeof actual === 'string' ? actual.includes(e) : Array.isArray(actual) && actual.some((x) => __deepEqual(x, e))), __fmt(actual) + ' to contain ' + __fmt(e)),
    toBeGreaterThan: (e) => assert(actual > e, __fmt(actual) + ' > ' + __fmt(e)),
    toBeGreaterThanOrEqual: (e) => assert(actual >= e, __fmt(actual) + ' >= ' + __fmt(e)),
    toBeLessThan: (e) => assert(actual < e, __fmt(actual) + ' < ' + __fmt(e)),
    toBeLessThanOrEqual: (e) => assert(actual <= e, __fmt(actual) + ' <= ' + __fmt(e)),
    toMatch: (re) => assert(typeof actual === 'string' && (re instanceof RegExp ? re : new RegExp(re)).test(actual), __fmt(actual) + ' to match ' + String(re)),
    toHaveProperty: (p) => assert(actual != null && typeof actual === 'object' && Object.prototype.hasOwnProperty.call(actual, p), 'object to have property ' + __fmt(p)),
    toHaveLength: (n) => assert(actual != null && actual.length === n, 'length ' + (actual == null ? 'undefined' : actual.length) + ' to be ' + n),
    toBeType: (t) => { const got = actual === null ? 'null' : Array.isArray(actual) ? 'array' : typeof actual; assert(got === t, got + ' to be of type ' + t); },
  };
  if (!negate) m.not = __expect(actual, true);
  return m;
};

const __vals = Object.assign({}, __input.variables);
const ai = {
  phase: __input.phase,
  variables: {
    get: (name) => __vals[name],
    set: (name, value, scope) => {
      const s = scope === 'globals' || scope === 'runtime' ? scope : 'environment';
      const v = typeof value === 'string' ? value : JSON.stringify(value);
      __vals[name] = v;
      __vars.push({ name: String(name), value: v, scope: s });
    },
    has: (name) => Object.prototype.hasOwnProperty.call(__vals, name),
  },
  test: (name, fn) => {
    try { fn(); __tests.push({ name: String(name), passed: true }); }
    catch (e) { __tests.push({ name: String(name), passed: false, message: e && e.message ? e.message : String(e) }); }
  },
  expect: (v) => __expect(v, false),
};

const __req = __input.request;
ai.request = {
  get method() { return __req.method; },
  set method(v) { if (__input.phase === 'preRequest') __req.method = String(v).toUpperCase(); },
  get url() { return __req.url; },
  set url(v) { if (__input.phase === 'preRequest') __req.url = String(v); },
  get body() { return __req.body; },
  set body(v) { if (__input.phase === 'preRequest' && __req.body !== null) __req.body = typeof v === 'string' ? v : JSON.stringify(v); },
  headers: __headersApi(__req.headers, __input.phase === 'preRequest'),
};

if (__input.response) {
  const r = __input.response;
  let __parsed; let __parsedOk = false;
  ai.response = {
    status: r.status,
    statusText: r.statusText,
    time: r.timeMs,
    size: r.size,
    text: () => r.body,
    json: () => { if (!__parsedOk) { __parsed = JSON.parse(r.body); __parsedOk = true; } return __parsed; },
    headers: __headersApi(r.headers, false),
  };
}
`;

let modulePromise: Promise<QuickJSWASMModule> | null = null;

function getModule(): Promise<QuickJSWASMModule> {
  if (!modulePromise) modulePromise = newQuickJSWASMModuleFromVariant(variant);
  return modulePromise;
}

export class ScriptSandbox {
  async run(code: string, input: ScriptInput, limits: SandboxLimits): Promise<ScriptOutput> {
    const started = Date.now();
    const QuickJS = await getModule();
    const runtime = QuickJS.newRuntime();
    runtime.setMemoryLimit(limits.memoryBytes ?? 32 * 1024 * 1024);
    runtime.setMaxStackSize(limits.stackBytes ?? 1024 * 1024);
    const deadline = Date.now() + limits.timeoutMs;
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(deadline));
    const vm = runtime.newContext();
    try {
      const inputLiteral = JSON.stringify(JSON.stringify(input));
      const program =
        `const __input = JSON.parse(${inputLiteral});\n${PRELUDE}\n` +
        `let __error = null;\n` +
        `try {\n(function () {\n${code}\n})();\n} catch (e) { __error = (e && e.stack) ? String(e.message || e) : String(e); }\n` +
        `JSON.stringify({ logs: __logs, tests: __tests, variables: __vars, request: __req, error: __error });`;
      const result = vm.evalCode(program, 'script.js');
      if (result.error) {
        const err = vm.dump(result.error) as { message?: string; name?: string } | string;
        result.error.dispose();
        const message = typeof err === 'string' ? err : `${err?.name ?? 'Error'}: ${err?.message ?? 'unknown error'}`;
        const timedOut = Date.now() >= deadline || /interrupted/i.test(message);
        return {
          logs: [],
          tests: [],
          variables: [],
          error: timedOut ? `The script was stopped after ${limits.timeoutMs} ms.` : /out of memory/i.test(message) ? 'The script ran out of memory.' : message,
          durationMs: Date.now() - started,
        };
      }
      const text = vm.dump(result.value) as unknown;
      result.value.dispose();
      const parsed = JSON.parse(String(text)) as Omit<ScriptOutput, 'durationMs'> & { error: string | null };
      const output: ScriptOutput = {
        logs: parsed.logs.map(String),
        tests: parsed.tests,
        variables: parsed.variables,
        durationMs: Date.now() - started,
        ...(input.phase === 'preRequest' ? { request: sanitizeRequest(parsed.request, input.request) } : {}),
        ...(parsed.error ? { error: parsed.error } : {}),
      };
      return output;
    } finally {
      vm.dispose();
      runtime.dispose();
    }
  }
}

function sanitizeRequest(value: unknown, fallback: ScriptRequestData): ScriptRequestData {
  if (!value || typeof value !== 'object') return fallback;
  const v = value as Partial<ScriptRequestData>;
  return {
    method: typeof v.method === 'string' ? v.method : fallback.method,
    url: typeof v.url === 'string' ? v.url : fallback.url,
    headers: Array.isArray(v.headers)
      ? v.headers.filter((h): h is HttpHeader => !!h && typeof h.name === 'string' && typeof h.value === 'string')
      : fallback.headers,
    body: typeof v.body === 'string' || v.body === null ? (v.body ?? null) : fallback.body,
  };
}
