// Response history: a small index file plus one file per stored body, so
// large bodies never slow down listing.

import { z } from 'zod';
import type { ExecutionResult, HistoryEntry, TimingSample } from '../shared/models';
import { ApiRequestSchema } from '../shared/validation';
import { ERROR_CODES } from '../shared/models';
import { Emitter } from '../shared/events';
import { cloneJson } from '../shared/defaults';
import type { JsonFileStore } from './jsonFileStore';

export interface HistoryConfig {
  maxEntries: number;
  saveBodies: boolean;
  maxBodyBytes: number;
}

const HistoryEntrySchema: z.ZodType<HistoryEntry> = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/),
  timestamp: z.number(),
  request: ApiRequestSchema,
  resolvedUrl: z.string(),
  environmentName: z.string().nullable(),
  collectionId: z.string().optional(),
  status: z.number().optional(),
  statusText: z.string().optional(),
  durationMs: z.number().optional(),
  size: z.number().optional(),
  errorCode: z.enum(ERROR_CODES).optional(),
  errorMessage: z.string().optional(),
  hasBody: z.boolean().default(false),
});

const IndexSchema = z.object({ version: z.literal(1), entries: z.array(HistoryEntrySchema) });
const BodySchema = z.object({ version: z.literal(1), id: z.string(), result: z.record(z.string(), z.unknown()) });

const INDEX = 'history/index.json';
const bodyPath = (id: string) => `history/bodies/${id}.json`;

export class HistoryRepository {
  private entries: HistoryEntry[] = [];
  private loaded: Promise<void> | null = null;
  private readonly changed = new Emitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly store: JsonFileStore,
    private readonly config: () => HistoryConfig,
  ) {}

  load(): Promise<void> {
    if (!this.loaded) {
      this.loaded = (async () => {
        const data = await this.store.read(INDEX, IndexSchema);
        this.entries = data?.entries ?? [];
      })();
    }
    return this.loaded;
  }

  /** Newest first. */
  list(): HistoryEntry[] {
    return [...this.entries];
  }

  get(id: string): HistoryEntry | undefined {
    return this.entries.find((e) => e.id === id);
  }

  async add(entry: HistoryEntry, result: ExecutionResult): Promise<HistoryEntry | undefined> {
    const cfg = this.config();
    if (cfg.maxEntries <= 0) return undefined;
    const stored = cloneJson(result);
    const bodySize = stored.response?.body.size ?? 0;
    let hasBody = false;
    if (stored.response) {
      if (cfg.saveBodies && bodySize <= cfg.maxBodyBytes) {
        hasBody = true;
      } else {
        delete stored.response.body.text;
        delete stored.response.body.base64;
      }
    }
    const finalEntry: HistoryEntry = { ...entry, hasBody };
    await this.store.write(bodyPath(entry.id), { version: 1, id: entry.id, result: stored });
    const next = [finalEntry, ...this.entries.filter((e) => e.id !== entry.id)];
    const removed = next.splice(cfg.maxEntries);
    await this.store.write(INDEX, { version: 1, entries: next });
    this.entries = next;
    for (const r of removed) await this.store.delete(bodyPath(r.id));
    this.changed.fire();
    return finalEntry;
  }

  async getResult(id: string): Promise<ExecutionResult | undefined> {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) return undefined;
    const data = await this.store.read(bodyPath(id), BodySchema);
    return data ? (data.result as unknown as ExecutionResult) : undefined;
  }

  async delete(id: string): Promise<void> {
    this.entries = this.entries.filter((e) => e.id !== id);
    await this.store.write(INDEX, { version: 1, entries: this.entries });
    await this.store.delete(bodyPath(id));
    this.changed.fire();
  }

  async clear(): Promise<void> {
    this.entries = [];
    await this.store.write(INDEX, { version: 1, entries: [] });
    await this.store.removeDir('history/bodies');
    this.changed.fire();
  }

  /** Timing samples for a request, oldest first. */
  samplesFor(requestId: string, limit = 50): TimingSample[] {
    return this.entries
      .filter((e) => e.request.id === requestId && e.durationMs !== undefined && e.status !== undefined)
      .slice(0, limit)
      .map((e) => ({ timestamp: e.timestamp, total: e.durationMs!, status: e.status! }))
      .reverse();
  }

  /** Most recent entries with stored bodies for a request (newest first). */
  recentWithBody(requestId: string, limit = 10): HistoryEntry[] {
    return this.entries.filter((e) => e.request.id === requestId && e.hasBody).slice(0, limit);
  }
}
