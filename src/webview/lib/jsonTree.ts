// Flattens a JSON value into visible rows for a virtualized, collapsible tree.

import { formatPath, jsonTypeOf, type PathSegment } from '../../shared/jsonPath';

export type JsonKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export interface TreeRow {
  /** JSON path of the node, e.g. `$.items[0].id`; also the row key. */
  id: string;
  path: PathSegment[];
  depth: number;
  key: PathSegment | null;
  kind: JsonKind | 'more';
  value: unknown;
  childCount: number;
  expanded: boolean;
  /** For `more` rows: children not shown yet. */
  hidden?: number;
}

export const DEFAULT_CHILD_LIMIT = 500;

function kindOf(value: unknown): JsonKind {
  const t = jsonTypeOf(value);
  return t === 'integer' ? 'number' : (t as JsonKind);
}

function entries(value: unknown): Array<[PathSegment, unknown]> {
  if (Array.isArray(value)) return value.map((v, i) => [i, v]);
  if (value && typeof value === 'object') return Object.entries(value as Record<string, unknown>);
  return [];
}

export function childCount(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object') return Object.keys(value).length;
  return 0;
}

/**
 * Produces the rows currently visible. `expanded` holds row ids; `limits`
 * raises the per-node child cap when the user asks to show more.
 */
export function flattenJson(
  root: unknown,
  expanded: ReadonlySet<string>,
  limits: ReadonlyMap<string, number> = new Map(),
  maxRows = 200000,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const visit = (value: unknown, path: PathSegment[], key: PathSegment | null, depth: number) => {
    if (rows.length >= maxRows) return;
    const id = formatPath(path);
    const kind = kindOf(value);
    const count = childCount(value);
    const isOpen = (kind === 'object' || kind === 'array') && count > 0 && expanded.has(id);
    rows.push({ id, path, depth, key, kind, value, childCount: count, expanded: isOpen });
    if (!isOpen) return;
    const limit = limits.get(id) ?? DEFAULT_CHILD_LIMIT;
    const children = entries(value);
    for (let i = 0; i < children.length && i < limit; i++) {
      const [k, v] = children[i]!;
      visit(v, [...path, k], k, depth + 1);
    }
    if (children.length > limit) {
      rows.push({ id: `${id}#more`, path, depth: depth + 1, key: null, kind: 'more', value: undefined, childCount: 0, expanded: false, hidden: children.length - limit });
    }
  };
  visit(root, [], null, 0);
  return rows;
}

/** Ids of all containers up to `maxDepth`, capped so huge documents stay usable. */
export function expandableIds(root: unknown, maxDepth = Infinity, cap = 5000): Set<string> {
  const ids = new Set<string>();
  const visit = (value: unknown, path: PathSegment[], depth: number) => {
    if (ids.size >= cap || depth > maxDepth) return;
    if (childCount(value) === 0) return;
    ids.add(formatPath(path));
    for (const [k, v] of entries(value)) visit(v, [...path, k], depth + 1);
  };
  visit(root, [], 0);
  return ids;
}

/**
 * Finds nodes whose key or primitive value contains `query` (case-insensitive).
 * Returns their ids and the ancestor ids that must be expanded to show them.
 */
export function searchJson(root: unknown, query: string, cap = 2000): { matches: string[]; ancestors: Set<string> } {
  const q = query.toLowerCase();
  const matches: string[] = [];
  const ancestors = new Set<string>();
  if (!q) return { matches, ancestors };
  const visit = (value: unknown, path: PathSegment[], key: PathSegment | null, chain: string[]) => {
    if (matches.length >= cap) return;
    const id = formatPath(path);
    const keyHit = key !== null && String(key).toLowerCase().includes(q);
    const valueHit = (value === null || typeof value !== 'object') && String(value).toLowerCase().includes(q);
    if (keyHit || valueHit) {
      matches.push(id);
      for (const a of chain) ancestors.add(a);
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of entries(value)) visit(v, [...path, k], k, [...chain, id]);
    }
  };
  visit(root, [], null, []);
  return { matches, ancestors };
}

/** Short one-line preview of a value. */
export function previewValue(value: unknown, max = 120): string {
  if (Array.isArray(value)) return `Array(${value.length})`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    const shown = keys.slice(0, 4).join(', ');
    return `{${shown}${keys.length > 4 ? ', …' : ''}}`;
  }
  const text = typeof value === 'string' ? JSON.stringify(value) : String(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Value as text for copying: strings unquoted, everything else as JSON. */
export function copyText(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2) ?? String(value);
}
