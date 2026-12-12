// Interval health monitors. Each running monitor executes its request on a
// timer (never overlapping with itself) and keeps the most recent checks in
// memory. Monitors never prompt: scripts that are not yet approved are skipped.

import type { MonitorCheck, MonitorDefinition } from '../shared/models';
import { Emitter } from '../shared/events';
import type { RequestExecutor } from '../runner/executor';
import type { CollectionRepository } from '../storage/repositories';
import { findRequest } from '../collections/collectionOps';

export type MonitorHealth = 'up' | 'degraded' | 'down' | 'unknown';

export interface MonitorState {
  definition: MonitorDefinition;
  checks: MonitorCheck[];
  health: MonitorHealth;
  running: boolean;
  nextRunAt: number | null;
}

const MAX_CHECKS = 500;

export class MonitorScheduler {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly busy = new Set<string>();
  private readonly checks = new Map<string, MonitorCheck[]>();
  private readonly nextRun = new Map<string, number>();
  private readonly changed = new Emitter<string>();
  /** Fires with the monitor id whenever its state changes. */
  readonly onDidChange = this.changed.event;
  private readonly healthChanged = new Emitter<{ id: string; name: string; from: MonitorHealth; to: MonitorHealth; detail: string }>();
  readonly onHealthChange = this.healthChanged.event;
  private readonly controllers = new Map<string, AbortController>();
  /** Monitors restarted while a check was still in flight. */
  private readonly restartPending = new Set<string>();

  constructor(
    private readonly executor: RequestExecutor,
    private readonly collections: CollectionRepository,
    private readonly definitions: () => MonitorDefinition[],
  ) {}

  isRunning(id: string): boolean {
    return this.timers.has(id) || this.busy.has(id);
  }

  getState(definition: MonitorDefinition): MonitorState {
    const checks = this.checks.get(definition.id) ?? [];
    return {
      definition,
      checks,
      health: healthOf(checks, definition),
      running: this.isRunning(definition.id),
      nextRunAt: this.nextRun.get(definition.id) ?? null,
    };
  }

  start(definition: MonitorDefinition): void {
    const wasBusy = this.busy.has(definition.id);
    this.stop(definition.id);
    // The in-flight check was aborted; it restarts the loop when it settles.
    if (wasBusy) this.restartPending.add(definition.id);
    else void this.tick(definition.id);
  }

  stop(id: string): void {
    this.restartPending.delete(id);
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
    this.nextRun.delete(id);
    this.controllers.get(id)?.abort();
    this.controllers.delete(id);
    this.changed.fire(id);
  }

  stopAll(): void {
    for (const id of [...this.timers.keys(), ...this.controllers.keys()]) this.stop(id);
  }

  forget(id: string): void {
    this.stop(id);
    this.checks.delete(id);
  }

  private schedule(definition: MonitorDefinition): void {
    const delay = definition.intervalSeconds * 1000;
    this.nextRun.set(definition.id, Date.now() + delay);
    this.timers.set(
      definition.id,
      setTimeout(() => void this.tick(definition.id), delay),
    );
    this.changed.fire(definition.id);
  }

  private async tick(id: string): Promise<void> {
    const definition = this.definitions().find((d) => d.id === id);
    if (!definition) return;
    this.timers.delete(id);
    if (this.busy.has(id)) return;
    this.busy.add(id);
    this.changed.fire(id);
    const controller = new AbortController();
    this.controllers.set(id, controller);
    const before = healthOf(this.checks.get(id) ?? [], definition);
    let check: MonitorCheck;
    try {
      const collection = this.collections.get(definition.collectionId);
      const request = collection ? findRequest(collection, definition.requestId) : undefined;
      if (!collection || !request) {
        check = { timestamp: Date.now(), ok: false, error: 'The monitored request no longer exists.', failedAssertions: 0 };
      } else {
        const result = await this.executor.execute(request, {
          collectionId: collection.id,
          signal: controller.signal,
          saveHistory: false,
          interactive: false,
          // Monitors keep extracted variables in memory only.
          onVariable: async () => undefined,
        });
        const failedAssertions = result.assertions.filter((a) => !a.passed).length + result.scriptTests.filter((t) => !t.passed).length;
        const status = result.response?.status;
        check = {
          timestamp: Date.now(),
          ok: !result.error && status !== undefined && status < 500 && failedAssertions === 0 && (status < 400 || request.assertions.some((a) => a.source === 'status')),
          ...(status !== undefined ? { status } : {}),
          ...(result.response ? { durationMs: result.response.timings.total } : {}),
          ...(result.error ? { error: `${result.error.code}: ${result.error.message}` } : {}),
          failedAssertions,
        };
      }
    } catch (err) {
      check = { timestamp: Date.now(), ok: false, error: (err as Error).message, failedAssertions: 0 };
    } finally {
      this.busy.delete(id);
      this.controllers.delete(id);
    }
    if (controller.signal.aborted) {
      if (this.restartPending.delete(id)) void this.tick(id);
      else this.changed.fire(id);
      return;
    }
    const list = [...(this.checks.get(id) ?? []), check].slice(-MAX_CHECKS);
    this.checks.set(id, list);
    const after = healthOf(list, definition);
    if (before !== after && before !== 'unknown') {
      this.healthChanged.fire({
        id,
        name: definition.name,
        from: before,
        to: after,
        detail: check.error ?? (check.status !== undefined ? `HTTP ${check.status}` : ''),
      });
    } else if (before === 'unknown' && after === 'down') {
      this.healthChanged.fire({ id, name: definition.name, from: before, to: after, detail: check.error ?? `HTTP ${check.status ?? '?'}` });
    }
    this.schedule(definition);
  }
}

export function healthOf(checks: readonly MonitorCheck[], definition: MonitorDefinition): MonitorHealth {
  const last = checks[checks.length - 1];
  if (!last) return 'unknown';
  if (!last.ok) return 'down';
  if (last.durationMs !== undefined && last.durationMs > definition.degradedThresholdMs) return 'degraded';
  return 'up';
}

export function uptimePercent(checks: readonly MonitorCheck[]): number | null {
  if (checks.length === 0) return null;
  return (checks.filter((c) => c.ok).length / checks.length) * 100;
}
