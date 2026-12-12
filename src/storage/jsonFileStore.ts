// Atomic JSON file storage with corruption quarantine.
//
// - Writes go to a temporary file, then are renamed over the target, so
//   a crash can never leave a half-written file.
// - Writes to the same file are serialised.
// - A file that fails to parse or validate is renamed to
//   `<name>.corrupt-<timestamp>` (never silently overwritten) and reported.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { z } from 'zod';
import { formatZodError } from '../shared/validation';

export type CorruptionHandler = (file: string, reason: string, quarantinedAs: string) => void;

export class JsonFileStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    readonly root: string,
    private readonly onCorrupt: CorruptionHandler = () => undefined,
  ) {}

  resolve(relPath: string): string {
    const full = path.resolve(this.root, relPath);
    const rel = path.relative(this.root, full);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Refusing to access a path outside the storage folder: ${relPath}`);
    }
    return full;
  }

  /** Reads and validates a JSON file. Returns undefined if missing or corrupt. */
  async read<T>(relPath: string, schema: z.ZodType<T>): Promise<T | undefined> {
    const file = this.resolve(relPath);
    let text: string;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw err;
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (err) {
      await this.quarantine(file, `invalid JSON: ${(err as Error).message}`);
      return undefined;
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      await this.quarantine(file, `unexpected structure: ${formatZodError(parsed.error)}`);
      return undefined;
    }
    return parsed.data;
  }

  async write(relPath: string, data: unknown): Promise<void> {
    const file = this.resolve(relPath);
    return this.enqueue(file, async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
      try {
        await renameWithRetry(tmp, file);
      } catch (err) {
        await fs.rm(tmp, { force: true });
        throw err;
      }
    });
  }

  async delete(relPath: string): Promise<void> {
    const file = this.resolve(relPath);
    return this.enqueue(file, () => fs.rm(file, { force: true }));
  }

  /** Lists `.json` files (names without extension) in a folder. */
  async list(relDir: string): Promise<string[]> {
    const dir = this.resolve(relDir);
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      return entries.filter((e) => e.isFile() && e.name.endsWith('.json')).map((e) => e.name.slice(0, -5));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  async removeDir(relDir: string): Promise<void> {
    const dir = this.resolve(relDir);
    await fs.rm(dir, { recursive: true, force: true });
  }

  private async quarantine(file: string, reason: string): Promise<void> {
    const target = `${file}.corrupt-${Date.now()}`;
    try {
      await fs.rename(file, target);
    } catch {
      // If the rename fails we still refuse to use the file.
    }
    this.onCorrupt(file, reason, target);
  }

  private enqueue<T>(file: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(file) ?? Promise.resolve();
    const next = previous.then(task, task);
    const settled = next.catch(() => undefined);
    this.queues.set(file, settled);
    void settled.then(() => {
      if (this.queues.get(file) === settled) this.queues.delete(file);
    });
    return next;
  }
}

/** Windows can briefly lock files (antivirus, indexers); retry renames. */
async function renameWithRetry(from: string, to: string, attempts = 5): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (i >= attempts - 1 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw err;
      await new Promise((r) => setTimeout(r, 20 * (i + 1)));
    }
  }
}
