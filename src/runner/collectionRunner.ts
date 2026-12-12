// Runs a sequence of requests (a collection or folder) with iterations,
// delays, stop-on-failure and variable chaining between requests.

import type { ApiRequest, RunItemResult, RunOptions, RunSummary, VariableScope } from '../shared/models';
import { newId } from '../shared/ids';
import { buildDisplayUrl } from '../shared/urlParams';
import { redactUrl } from '../shared/redaction';
import type { RequestExecutor } from './executor';
import type { EnvironmentService } from '../environments/environmentService';

export interface RunParams {
  name: string;
  collectionId: string;
  requests: ApiRequest[];
  options: RunOptions;
  signal: AbortSignal;
  onProgress: (summary: RunSummary) => void;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

export class CollectionRunner {
  constructor(
    private readonly executor: RequestExecutor,
    private readonly environments: EnvironmentService,
  ) {}

  async run(params: RunParams): Promise<RunSummary> {
    const { options, signal } = params;
    const iterations = Math.max(1, Math.min(1000, Math.floor(options.iterations)));
    const summary: RunSummary = {
      id: newId(),
      name: params.name,
      environmentName: this.environments.getActive()?.name ?? null,
      startedAt: Date.now(),
      finishedAt: null,
      total: params.requests.length * iterations,
      passed: 0,
      failed: 0,
      cancelled: false,
      options,
      items: [],
    };
    params.onProgress(structuredClone(summary));

    const runVariables = new Map<string, string>();
    const onVariable = async (scope: VariableScope, name: string, value: string) => {
      runVariables.set(name, value);
      if (options.persistVariables && scope !== 'runtime') await this.environments.setByName(scope, name, value);
    };

    let index = 0;
    outer: for (let iteration = 1; iteration <= iterations; iteration++) {
      for (const request of params.requests) {
        if (signal.aborted) {
          summary.cancelled = true;
          break outer;
        }
        const result = await this.executor.execute(request, {
          collectionId: params.collectionId,
          signal,
          runVariables,
          onVariable,
          interactive: true,
        });
        if (result.error?.code === 'CANCELLED') {
          summary.cancelled = true;
          break outer;
        }
        const failedChecks =
          result.assertions.some((a) => !a.passed) ||
          result.scriptTests.some((t) => !t.passed) ||
          (result.validation ? !result.validation.valid : false);
        const passed = !result.error && !failedChecks;
        const item: RunItemResult = {
          index: index++,
          iteration,
          requestId: request.id,
          name: request.name,
          method: request.method,
          url: result.resolved?.url ?? redactUrl(buildDisplayUrl(request.url, request.params)),
          ...(result.response ? { status: result.response.status, durationMs: result.response.timings.total, size: result.response.body.size } : {}),
          passed,
          ...(result.error ? { error: `${result.error.code}: ${result.error.message}` } : {}),
          assertions: result.assertions,
          scriptTests: result.scriptTests,
          ...(result.validation ? { validation: result.validation } : {}),
        };
        summary.items.push(item);
        if (passed) summary.passed++;
        else summary.failed++;
        params.onProgress(structuredClone(summary));
        if (!passed && options.stopOnFailure) break outer;
        await sleep(options.delayMs, signal);
      }
    }
    if (signal.aborted) summary.cancelled = true;
    summary.finishedAt = Date.now();
    params.onProgress(structuredClone(summary));
    return summary;
  }
}
