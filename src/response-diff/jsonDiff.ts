// Structural JSON diff. Reports added and removed fields, changed values,
// changed types, array length differences and nested differences, each with
// the JSON path where it occurs.

import type { DiffChange, DiffKind, DiffResult } from '../shared/models';
import { formatPath, jsonTypeOf, type PathSegment } from '../shared/jsonPath';

export interface DiffOptions {
  /**
   * How array items are paired. `index` compares position by position.
   * `{ key: 'id' }` pairs objects by the value of that property, so a
   * reordered list is not reported as a change.
   */
  arrayMatch?: 'index' | { key: string };
  /** Stop collecting after this many changes (the result is marked truncated). */
  maxChanges?: number;
  /** JSON paths to ignore, e.g. "$.meta.requestId" (exact match, prefix match for subtrees). */
  ignorePaths?: string[];
}

class Collector {
  readonly changes: DiffChange[] = [];
  truncated = false;
  constructor(private readonly max: number) {}

  add(change: DiffChange): boolean {
    if (this.changes.length >= this.max) {
      this.truncated = true;
      return false;
    }
    this.changes.push(change);
    return true;
  }

  get full(): boolean {
    return this.truncated;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function preview(value: unknown): unknown {
  if (Array.isArray(value)) return `[array(${value.length})]`;
  if (isPlainObject(value)) return `{object(${Object.keys(value).length} keys)}`;
  if (typeof value === 'string' && value.length > 500) return `${value.slice(0, 500)}…`;
  return value;
}

export function diffJson(before: unknown, after: unknown, options: DiffOptions = {}): DiffResult {
  const collector = new Collector(options.maxChanges ?? 2000);
  const ignore = new Set(options.ignorePaths ?? []);
  const isIgnored = (path: string) => {
    if (ignore.size === 0) return false;
    for (const p of ignore) {
      if (path === p || path.startsWith(`${p}.`) || path.startsWith(`${p}[`)) return true;
    }
    return false;
  };

  const walk = (a: unknown, b: unknown, segments: PathSegment[]): void => {
    if (collector.full) return;
    const path = formatPath(segments);
    if (isIgnored(path)) return;

    const ta = jsonTypeOf(a);
    const tb = jsonTypeOf(b);
    if (ta !== tb) {
      collector.add({ path, kind: 'type-changed', before: preview(a), after: preview(b), beforeType: ta, afterType: tb });
      return;
    }
    if (isPlainObject(a) && isPlainObject(b)) {
      for (const key of Object.keys(a)) {
        if (!Object.prototype.hasOwnProperty.call(b, key)) {
          const p = formatPath([...segments, key]);
          if (!isIgnored(p)) collector.add({ path: p, kind: 'removed', before: preview(a[key]), beforeType: jsonTypeOf(a[key]) });
        } else {
          walk(a[key], b[key], [...segments, key]);
        }
        if (collector.full) return;
      }
      for (const key of Object.keys(b)) {
        if (!Object.prototype.hasOwnProperty.call(a, key)) {
          const p = formatPath([...segments, key]);
          if (!isIgnored(p)) collector.add({ path: p, kind: 'added', after: preview(b[key]), afterType: jsonTypeOf(b[key]) });
          if (collector.full) return;
        }
      }
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) {
        collector.add({ path, kind: 'array-length', before: a.length, after: b.length });
      }
      const match = options.arrayMatch;
      if (match && match !== 'index') {
        diffArrayByKey(a, b, segments, match.key);
        return;
      }
      const common = Math.min(a.length, b.length);
      for (let i = 0; i < common; i++) {
        walk(a[i], b[i], [...segments, i]);
        if (collector.full) return;
      }
      for (let i = common; i < b.length; i++) {
        if (!collector.add({ path: formatPath([...segments, i]), kind: 'added', after: preview(b[i]), afterType: jsonTypeOf(b[i]) })) return;
      }
      for (let i = common; i < a.length; i++) {
        if (!collector.add({ path: formatPath([...segments, i]), kind: 'removed', before: preview(a[i]), beforeType: jsonTypeOf(a[i]) })) return;
      }
      return;
    }
    if (a !== b) {
      collector.add({ path, kind: 'changed', before: preview(a), after: preview(b), beforeType: ta, afterType: tb });
    }
  };

  const diffArrayByKey = (a: unknown[], b: unknown[], segments: PathSegment[], key: string): void => {
    const keyOf = (item: unknown): string | undefined => {
      if (!isPlainObject(item) || !(key in item)) return undefined;
      const v = item[key];
      return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? `${typeof v}:${String(v)}` : undefined;
    };
    const indexB = new Map<string, number>();
    b.forEach((item, i) => {
      const k = keyOf(item);
      if (k !== undefined && !indexB.has(k)) indexB.set(k, i);
    });
    const matchedB = new Set<number>();
    a.forEach((item, i) => {
      if (collector.full) return;
      const k = keyOf(item);
      const j = k !== undefined ? indexB.get(k) : undefined;
      if (j === undefined) {
        // No key: fall back to positional comparison.
        if (k === undefined && i < b.length && keyOf(b[i]) === undefined && !matchedB.has(i)) {
          matchedB.add(i);
          walk(item, b[i], [...segments, i]);
        } else {
          collector.add({ path: formatPath([...segments, i]), kind: 'removed', before: preview(item), beforeType: jsonTypeOf(item) });
        }
        return;
      }
      matchedB.add(j);
      walk(item, b[j], [...segments, j]);
    });
    b.forEach((item, j) => {
      if (collector.full || matchedB.has(j)) return;
      collector.add({ path: formatPath([...segments, j]), kind: 'added', after: preview(item), afterType: jsonTypeOf(item) });
    });
  };

  walk(before, after, []);

  const counts: Record<DiffKind, number> = { added: 0, removed: 0, changed: 0, 'type-changed': 0, 'array-length': 0 };
  for (const c of collector.changes) counts[c.kind]++;
  return { changes: collector.changes, counts, identical: collector.changes.length === 0, truncated: collector.truncated };
}

/** Diffs two bodies given as text. Non-JSON bodies are compared as strings. */
export function diffBodies(beforeText: string, afterText: string, options?: DiffOptions): DiffResult {
  let a: unknown;
  let b: unknown;
  try {
    a = JSON.parse(beforeText);
    b = JSON.parse(afterText);
  } catch {
    const identical = beforeText === afterText;
    const changes: DiffChange[] = identical ? [] : [{ path: '$', kind: 'changed', before: preview(beforeText), after: preview(afterText), beforeType: 'string', afterType: 'string' }];
    return {
      changes,
      counts: { added: 0, removed: 0, changed: identical ? 0 : 1, 'type-changed': 0, 'array-length': 0 },
      identical,
      truncated: false,
    };
  }
  return diffJson(a, b, options);
}
