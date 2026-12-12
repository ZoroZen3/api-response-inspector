// Generic repositories on top of JsonFileStore, plus the concrete ones.

import { z } from 'zod';
import { Emitter } from '../shared/events';
import type { Baseline, Collection, MonitorDefinition, RequestTemplate, StoredSchema, StoredSpec } from '../shared/models';
import {
  BaselineSchema,
  CollectionSchema,
  MonitorDefinitionSchema,
  RequestTemplateSchema,
  StoredSchemaSchema,
  StoredSpecSchema,
} from '../shared/validation';
import type { JsonFileStore } from './jsonFileStore';

const SAFE_KEY = /^[A-Za-z0-9_-]+$/;

function assertSafeKey(key: string): void {
  if (!SAFE_KEY.test(key)) throw new Error(`Invalid storage key "${key}".`);
}

/** One JSON file per item in a folder, cached in memory. */
export class DirectoryRepository<T> {
  private cache = new Map<string, T>();
  private loaded: Promise<void> | null = null;
  private readonly changed = new Emitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    protected readonly store: JsonFileStore,
    private readonly dir: string,
    private readonly schema: z.ZodType<T>,
    private readonly keyOf: (item: T) => string,
  ) {}

  load(): Promise<void> {
    if (!this.loaded) {
      this.loaded = (async () => {
        const keys = await this.store.list(this.dir);
        for (const key of keys) {
          if (!SAFE_KEY.test(key)) continue;
          const item = await this.store.read(`${this.dir}/${key}.json`, this.schema);
          if (item !== undefined) this.cache.set(this.keyOf(item), item);
        }
      })();
    }
    return this.loaded;
  }

  async reload(): Promise<void> {
    this.loaded = null;
    this.cache = new Map();
    await this.load();
    this.changed.fire();
  }

  list(): T[] {
    return [...this.cache.values()];
  }

  get(key: string): T | undefined {
    return this.cache.get(key);
  }

  async save(item: T): Promise<void> {
    const key = this.keyOf(item);
    assertSafeKey(key);
    await this.store.write(`${this.dir}/${key}.json`, item);
    this.cache.set(key, item);
    this.changed.fire();
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    await this.store.delete(`${this.dir}/${key}.json`);
    this.cache.delete(key);
    this.changed.fire();
  }
}

/** A list of items kept in a single JSON file. */
export class ListFileRepository<T extends { id: string }> {
  private items: T[] = [];
  private loaded: Promise<void> | null = null;
  private readonly changed = new Emitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly fileSchema: z.ZodType<{ version: 1; items: T[] }>;

  constructor(
    private readonly store: JsonFileStore,
    private readonly file: string,
    itemSchema: z.ZodType<T>,
  ) {
    this.fileSchema = z.object({ version: z.literal(1), items: z.array(itemSchema) }) as unknown as z.ZodType<{ version: 1; items: T[] }>;
  }

  load(): Promise<void> {
    if (!this.loaded) {
      this.loaded = (async () => {
        const data = await this.store.read(this.file, this.fileSchema);
        this.items = data?.items ?? [];
      })();
    }
    return this.loaded;
  }

  list(): T[] {
    return [...this.items];
  }

  get(id: string): T | undefined {
    return this.items.find((i) => i.id === id);
  }

  async save(item: T): Promise<void> {
    const idx = this.items.findIndex((i) => i.id === item.id);
    const next = [...this.items];
    if (idx === -1) next.push(item);
    else next[idx] = item;
    await this.persist(next);
  }

  async delete(id: string): Promise<void> {
    await this.persist(this.items.filter((i) => i.id !== id));
  }

  private async persist(items: T[]): Promise<void> {
    await this.store.write(this.file, { version: 1, items });
    this.items = items;
    this.changed.fire();
  }
}

export class CollectionRepository extends DirectoryRepository<Collection> {
  constructor(store: JsonFileStore) {
    super(store, 'collections', CollectionSchema, (c) => c.id);
  }

  sorted(): Collection[] {
    return this.list().sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }
}

export class SchemaRepository extends DirectoryRepository<StoredSchema> {
  constructor(store: JsonFileStore) {
    super(store, 'schemas', StoredSchemaSchema, (s) => s.id);
  }
}

export class SpecRepository extends DirectoryRepository<StoredSpec> {
  constructor(store: JsonFileStore) {
    super(store, 'specs', StoredSpecSchema, (s) => s.id);
  }
}

export class BaselineRepository extends DirectoryRepository<Baseline> {
  constructor(store: JsonFileStore) {
    super(store, 'baselines', BaselineSchema, (b) => b.requestId);
  }
}

export class TemplateRepository extends ListFileRepository<RequestTemplate> {
  constructor(store: JsonFileStore) {
    super(store, 'templates.json', RequestTemplateSchema);
  }
}

export class MonitorRepository extends ListFileRepository<MonitorDefinition> {
  constructor(store: JsonFileStore) {
    super(store, 'monitors.json', MonitorDefinitionSchema);
  }
}
