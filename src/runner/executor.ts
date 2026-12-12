// Executes a request end to end:
//   variables → pre-request script → prepare (auth, body, URL) → HTTP →
//   analysis → contract/schema validation → assertions → extractions →
//   post-response script → baseline diff → performance → history.
// All side effects go through injected dependencies, so this stays testable.

import type { ApiRequest, Collection, ExecutionResult, ExtractedVariable, HistoryEntry, KeyValue, RequestBody, VariableScope } from '../shared/models';
import { cloneJson, createKeyValue } from '../shared/defaults';
import { newId } from '../shared/ids';
import { redactHeaders, redactKeyValues, redactUrl, type SecretScrubber } from '../shared/redaction';
import { syncParamsFromUrl, buildDisplayUrl } from '../shared/urlParams';
import { VariableResolver, type VariableSource } from '../environments/variables';
import type { EnvironmentService } from '../environments/environmentService';
import { resolveEffectiveAuth } from '../authentication/auth';
import { authChain } from '../collections/collectionOps';
import { prepareRequest } from '../api-client/prepare';
import type { FileReader } from '../api-client/body';
import { HttpClient } from '../api-client/httpClient';
import { RequestError } from '../api-client/errors';
import { buildApiResponse, getHeader } from '../response-inspector/analyze';
import { parseJsonWithLocation } from '../response-inspector/json';
import { evaluateAssertions } from './assertions';
import { applyExtractions } from './extractions';
import type { SchemaValidator } from '../schema-validator/validator';
import { findOperation } from '../openapi/operations';
import { validateAgainstOperation } from '../openapi/contract';
import { diffBodies } from '../response-diff/jsonDiff';
import { analyzePerformance } from '../performance/analyze';
import type { ScriptSandbox, ScriptOutput, ScriptPhase, ScriptRequestData } from '../scripting/sandbox';
import type { CollectionRepository, SchemaRepository, SpecRepository, BaselineRepository } from '../storage/repositories';
import type { HistoryRepository } from '../storage/historyRepository';
import type { SecretStore } from '../storage/secretStore';

export interface ExecutorConfig {
  userAgent: string;
  maxResponseBytes: number;
  extraCaCertificates: string[];
  slowThresholdMs: number;
  regressionFactor: number;
  scriptsEnabled: boolean;
  scriptTimeoutMs: number;
}

export type ScriptDecision = 'run' | 'skip';

/** Implemented by the extension: workspace trust + per-script consent. */
export interface ScriptPolicy {
  decide(request: ApiRequest, phase: ScriptPhase, code: string, interactive: boolean): Promise<{ decision: ScriptDecision; reason?: string }>;
}

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  debug(message: string): void;
}

export interface ExecutorDeps {
  environments: EnvironmentService;
  collections: CollectionRepository;
  history: HistoryRepository;
  schemas: SchemaRepository;
  specs: SpecRepository;
  baselines: BaselineRepository;
  secrets: SecretStore;
  validator: SchemaValidator;
  sandbox: ScriptSandbox;
  scriptPolicy: ScriptPolicy;
  config: () => ExecutorConfig;
  readFile: FileReader;
  logger: Logger;
  scrubber: SecretScrubber;
}

export interface ExecuteOptions {
  collectionId?: string;
  signal?: AbortSignal;
  saveHistory?: boolean;
  /** Variables scoped to a run; highest precedence. */
  runVariables?: Map<string, string>;
  /** Receives variables set by extractions/scripts. Defaults to EnvironmentService.setByName. */
  onVariable?: (scope: VariableScope, name: string, value: string) => Promise<void>;
  /** Whether consent prompts may be shown (false for monitors). */
  interactive?: boolean;
}

const TEXT_BODY_TYPES = new Set<RequestBody['type']>(['json', 'text', 'xml']);

export class RequestExecutor {
  private clientCache: { key: string; client: HttpClient } | null = null;

  constructor(private readonly deps: ExecutorDeps) {}

  private client(cfg: ExecutorConfig): HttpClient {
    const key = `${cfg.maxResponseBytes}|${cfg.extraCaCertificates.length}|${cfg.extraCaCertificates.join('').length}`;
    if (!this.clientCache || this.clientCache.key !== key) {
      this.clientCache = {
        key,
        client: new HttpClient({ maxResponseBytes: cfg.maxResponseBytes, extraCaCertificates: cfg.extraCaCertificates }),
      };
    }
    return this.clientCache.client;
  }

  /** Builds the variable resolver for a request in a collection. */
  async buildResolver(collection: Collection | undefined, runVariables?: Map<string, string>): Promise<VariableResolver> {
    const env = this.deps.environments;
    const state = env.getState();
    const sources: VariableSource[] = [];
    if (runVariables) sources.push({ name: 'run', values: runVariables });
    sources.push({ name: 'runtime', values: env.runtime });
    sources.push({ name: 'environment', values: await env.resolveValues(state.activeEnvironmentId) });
    if (collection) {
      sources.push({
        name: 'collection',
        values: new Map(collection.variables.filter((v) => v.enabled && v.key).map((v) => [v.key, v.value])),
      });
    }
    sources.push({ name: 'globals', values: await env.resolveValues(state.globals.id) });
    return new VariableResolver(sources);
  }

  async execute(original: ApiRequest, options: ExecuteOptions = {}): Promise<ExecutionResult> {
    const deps = this.deps;
    const cfg = deps.config();
    const collection = options.collectionId ? deps.collections.get(options.collectionId) : undefined;
    let request = cloneJson(original);
    const result: ExecutionResult = {
      requestId: request.id,
      assertions: [],
      scriptTests: [],
      scriptLogs: [],
      extracted: [],
      unresolvedVariables: [],
    };
    const setVariable =
      options.onVariable ??
      (async (scope: VariableScope, name: string, value: string) => {
        await deps.environments.setByName(scope, name, value);
      });
    const runVariables = options.runVariables ?? new Map<string, string>();

    let secretVariableValues = await deps.environments.activeSecretValues();
    for (const s of secretVariableValues) deps.scrubber.add(s);

    // 1. Pre-request script (runs on the unresolved request so it can set variables).
    if (request.scripts.preRequest.trim()) {
      const resolver = await this.buildResolver(collection, runVariables);
      const output = await this.runScript(request, 'preRequest', request.scripts.preRequest, resolver, undefined, options);
      if (output) {
        this.absorbScript(output, result, 'Pre-request');
        for (const v of output.variables) {
          runVariables.set(v.name, v.value);
          await setVariable(v.scope, v.name, v.value);
        }
        if (output.request) request = applyScriptRequest(request, output.request);
        if (output.variables.length > 0) {
          // The script may have changed a secret variable.
          secretVariableValues = await deps.environments.activeSecretValues();
          for (const s of secretVariableValues) deps.scrubber.add(s);
        }
      }
    }

    const resolver = await this.buildResolver(collection, runVariables);
    const effectiveAuth = collection
      ? resolveEffectiveAuth(authChain(collection, request))
      : resolveEffectiveAuth([{ ownerId: request.id, auth: request.auth }]);
    const activeEnv = deps.environments.getActive();
    const historyBase: Omit<HistoryEntry, 'resolvedUrl' | 'hasBody'> = {
      id: newId(),
      timestamp: Date.now(),
      request: redactRequestForStorage(original),
      environmentName: activeEnv?.name ?? null,
      ...(options.collectionId ? { collectionId: options.collectionId } : {}),
    };

    let resolvedUrl = buildDisplayUrl(request.url, request.params);
    try {
      // 2. Prepare
      const prepared = await prepareRequest(request, {
        resolver,
        secrets: deps.secrets,
        auth: effectiveAuth,
        readFile: deps.readFile,
        baseUrl: activeEnv?.baseUrl,
        userAgent: cfg.userAgent,
        secretVariableValues,
      });
      for (const s of prepared.secretValues) deps.scrubber.add(s);
      result.unresolvedVariables = prepared.unresolved;
      resolvedUrl = deps.scrubber.scrub(redactUrl(prepared.url.href));
      result.resolved = {
        method: prepared.method,
        url: resolvedUrl,
        headers: redactHeaders(prepared.headers).map((h) => ({ name: h.name, value: deps.scrubber.scrub(h.value) })),
        ...(prepared.bodyPreview !== undefined ? { bodyPreview: deps.scrubber.scrub(prepared.bodyPreview) } : {}),
        insecureTls: !prepared.settings.verifyTls,
      };

      // 3. Send
      deps.logger.info(`→ ${prepared.method} ${resolvedUrl}`);
      for (const w of prepared.warnings) deps.logger.warn(`  ${w}`);
      const raw = await this.client(cfg).execute(prepared, options.signal);
      const response = buildApiResponse(raw);
      response.warnings.unshift(...prepared.warnings);
      result.response = response;
      deps.logger.info(`← ${response.status} ${response.statusText} · ${Math.round(response.timings.total)} ms · ${response.body.size} B`);

      // 4. Analysis
      let jsonCache: { ok: true; value: unknown } | { ok: false } | undefined;
      const json = () => {
        if (!jsonCache) {
          const text = response.body.text;
          if (text === undefined || text.trim() === '') jsonCache = { ok: false };
          else {
            const parsed = parseJsonWithLocation(text);
            jsonCache = parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
          }
        }
        return jsonCache;
      };

      result.validation = await this.validate(request, response.status, getHeader(response.headers, 'content-type') ?? '', json);
      result.assertions = evaluateAssertions(request.assertions, { response, json, ...(result.validation ? { validation: result.validation } : {}) });

      const extracted = applyExtractions(request.extractions, response, json);
      const extractedOut: ExtractedVariable[] = [];
      for (const ex of extracted) {
        const { value, ...summary } = ex;
        if (ex.ok && value !== undefined) {
          runVariables.set(ex.variable, value);
          await setVariable(ex.scope, ex.variable, value);
        }
        extractedOut.push(summary);
      }
      result.extracted = extractedOut;

      // 5. Post-response script
      if (request.scripts.postResponse.trim()) {
        const postResolver = await this.buildResolver(collection, runVariables);
        const output = await this.runScript(request, 'postResponse', request.scripts.postResponse, postResolver, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
          body: response.body.text ?? '',
          timeMs: response.timings.total,
          size: response.body.size,
        }, options);
        if (output) {
          this.absorbScript(output, result, 'Post-response');
          for (const v of output.variables) {
            runVariables.set(v.name, v.value);
            await setVariable(v.scope, v.name, v.value);
          }
        }
      }

      // 6. Baseline diff and performance
      const baseline = deps.baselines.get(request.id);
      if (baseline && response.body.text !== undefined) {
        result.baselineDiff = { result: diffBodies(baseline.bodyText, response.body.text), baselineTimestamp: baseline.timestamp };
      }
      result.performance = analyzePerformance(response, deps.history.samplesFor(request.id), {
        slowThresholdMs: cfg.slowThresholdMs,
        regressionFactor: cfg.regressionFactor,
      });

      if (options.saveHistory !== false) {
        const entry = await deps.history.add(
          {
            ...historyBase,
            resolvedUrl,
            status: response.status,
            statusText: response.statusText,
            durationMs: response.timings.total,
            size: response.body.size,
            hasBody: false,
          },
          scrubResult(result, deps.scrubber),
        );
        if (entry) result.historyId = entry.id;
      }
    } catch (err) {
      const error = err instanceof RequestError ? err : new RequestError('UNKNOWN', (err as Error)?.message ?? String(err), { cause: err });
      result.error = {
        ...error.toInfo(),
        message: deps.scrubber.scrub(error.message),
        ...(error.detail ? { detail: deps.scrubber.scrub(error.detail) } : {}),
      };
      deps.logger.warn(`✗ ${request.method} ${resolvedUrl}: ${result.error.code} ${result.error.message}`);
      if (options.saveHistory !== false && error.code !== 'CANCELLED') {
        const entry = await deps.history.add(
          {
            ...historyBase,
            resolvedUrl,
            errorCode: error.code,
            errorMessage: result.error.message,
            ...(error.elapsedMs !== undefined ? { durationMs: error.elapsedMs } : {}),
            hasBody: false,
          },
          result,
        );
        if (entry) result.historyId = entry.id;
      }
    }
    return result;
  }

  private async validate(
    request: ApiRequest,
    status: number,
    contentType: string,
    json: () => { ok: true; value: unknown } | { ok: false },
  ): Promise<ExecutionResult['validation']> {
    const deps = this.deps;
    if (request.openapi) {
      const spec = deps.specs.get(request.openapi.specId);
      if (!spec) {
        return { source: 'openapi', schemaName: 'OpenAPI', valid: false, issues: [{ path: '$', keyword: 'spec', severity: 'error', message: 'The linked OpenAPI spec was removed.' }] };
      }
      const op = findOperation(spec.document, request.openapi.operationKey);
      if (!op) {
        return {
          source: 'openapi',
          schemaName: spec.title,
          valid: false,
          issues: [{ path: '$', keyword: 'operation', severity: 'error', message: `Operation ${request.openapi.operationKey} no longer exists in "${spec.title}".` }],
        };
      }
      return validateAgainstOperation({
        doc: spec.document,
        specVersion: spec.specVersion,
        op,
        status,
        contentType,
        body: json(),
        validator: deps.validator,
        name: `${spec.title} ${spec.apiVersion}`.trim(),
      });
    }
    if (request.schemaId) {
      const stored = deps.schemas.get(request.schemaId);
      if (!stored) {
        return { source: 'schema', schemaName: 'Schema', valid: false, issues: [{ path: '$', keyword: 'schema', severity: 'error', message: 'The attached schema was deleted.' }] };
      }
      const body = json();
      if (!body.ok) {
        return { source: 'schema', schemaName: stored.name, valid: false, issues: [{ path: '$', keyword: 'json', severity: 'error', message: 'The response body is not valid JSON.' }] };
      }
      return deps.validator.validate(stored.schema, body.value, stored.name);
    }
    return undefined;
  }

  private async runScript(
    request: ApiRequest,
    phase: ScriptPhase,
    code: string,
    resolver: VariableResolver,
    response: Parameters<ScriptSandbox['run']>[1]['response'],
    options: ExecuteOptions,
  ): Promise<ScriptOutput | undefined> {
    const deps = this.deps;
    const cfg = deps.config();
    const label = phase === 'preRequest' ? 'Pre-request script' : 'Post-response script';
    if (!cfg.scriptsEnabled) {
      return { logs: [`${label} skipped: scripts are disabled in settings (apiInspector.scripts.enabled).`], tests: [], variables: [], durationMs: 0 };
    }
    const decision = await deps.scriptPolicy.decide(request, phase, code, options.interactive !== false);
    if (decision.decision === 'skip') {
      return { logs: [`${label} skipped: ${decision.reason ?? 'not approved'}.`], tests: [], variables: [], durationMs: 0 };
    }
    const variables: Record<string, string> = {};
    for (const name of resolver.listNames()) {
      if (name.startsWith('$')) continue;
      const value = resolver.get(name);
      if (value !== undefined) variables[name] = value;
    }
    const enabledHeaders = request.headers.filter((h) => h.enabled && h.key).map((h) => ({ name: h.key, value: h.value }));
    const scriptRequest: ScriptRequestData = {
      method: request.method,
      url: buildDisplayUrl(request.url, request.params),
      headers: enabledHeaders,
      body: TEXT_BODY_TYPES.has(request.body.type) ? (request.body as { text: string }).text : null,
    };
    const output = await deps.sandbox.run(
      code,
      { phase, request: scriptRequest, ...(response ? { response } : {}), variables },
      { timeoutMs: cfg.scriptTimeoutMs },
    );
    deps.logger.debug(`${label} finished in ${output.durationMs} ms`);
    return output;
  }

  private absorbScript(output: ScriptOutput, result: ExecutionResult, label: string): void {
    const scrub = (s: string) => this.deps.scrubber.scrub(s);
    result.scriptLogs.push(...output.logs.map((l) => `[${label}] ${scrub(l)}`));
    result.scriptTests.push(...output.tests.map((t) => ({ ...t, ...(t.message ? { message: scrub(t.message) } : {}) })));
    if (output.error) {
      result.scriptLogs.push(`[${label}] Error: ${scrub(output.error)}`);
      result.scriptTests.push({ name: `${label} script ran without errors`, passed: false, message: scrub(output.error) });
    }
  }
}

/** Applies method/URL/header/body changes made by a pre-request script. */
export function applyScriptRequest(request: ApiRequest, changed: ScriptRequestData): ApiRequest {
  const next = cloneJson(request);
  const method = changed.method.toUpperCase();
  if (['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method)) next.method = method as ApiRequest['method'];
  const synced = syncParamsFromUrl(changed.url, next.params);
  next.url = synced.url;
  next.params = synced.params;
  const disabled = next.headers.filter((h) => !h.enabled || !h.key);
  const byName = new Map(next.headers.filter((h) => h.enabled && h.key).map((h) => [h.key.toLowerCase(), h]));
  const headers: KeyValue[] = changed.headers.map((h) => {
    const existing = byName.get(h.name.toLowerCase());
    return existing ? { ...existing, key: h.name, value: h.value } : createKeyValue(h.name, h.value);
  });
  next.headers = [...headers, ...disabled];
  if (changed.body !== null && TEXT_BODY_TYPES.has(next.body.type)) {
    (next.body as { text: string }).text = changed.body;
  }
  return next;
}

/** Removes hand-typed secrets from a request before it is stored in history. */
export function redactRequestForStorage(request: ApiRequest): ApiRequest {
  const copy = cloneJson(request);
  const report = { redacted: [] as string[] };
  copy.headers = redactKeyValues(copy.headers, 'header', report);
  copy.params = redactKeyValues(copy.params, 'param', report);
  if (copy.body.type === 'form-urlencoded') copy.body.fields = redactKeyValues(copy.body.fields, 'field', report);
  return copy;
}

export function scrubResult(result: ExecutionResult, scrubber: SecretScrubber): ExecutionResult {
  // Response bodies are the user's own data and are kept; known secret
  // values (tokens we sent) are removed from them before storage.
  const copy = cloneJson(result);
  if (copy.response?.body.text) copy.response.body.text = scrubber.scrub(copy.response.body.text);
  if (copy.response) copy.response.headers = copy.response.headers.map((h) => ({ name: h.name, value: scrubber.scrub(h.value) }));
  return copy;
}
