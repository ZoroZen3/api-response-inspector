// JSON path helpers. `formatPath` builds canonical paths such as
// `$.data.items[0]["odd key"]`. `queryJsonPath` evaluates the practical subset
// of JSONPath used by assertions and extractions:
//   $            root
//   .name        child
//   ['name']     child (quoted, any characters)
//   [0] [-1]     array index (negative counts from the end)
//   [*] .*       wildcard
//   ..name       recursive descent
//   .length      array/string length when no such property exists

export type PathSegment = string | number;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function formatPath(segments: readonly PathSegment[]): string {
  let out = '$';
  for (const seg of segments) {
    if (typeof seg === 'number') {
      out += `[${seg}]`;
    } else if (IDENTIFIER.test(seg)) {
      out += `.${seg}`;
    } else {
      out += `[${JSON.stringify(seg)}]`;
    }
  }
  return out;
}

/** Converts a JSON Pointer (RFC 6901, as used by AJV) to a JSON path. */
export function pointerToPath(pointer: string): string {
  if (pointer === '' || pointer === '/') return '$';
  const segments = pointer
    .split('/')
    .slice(1)
    .map((raw) => raw.replace(/~1/g, '/').replace(/~0/g, '~'))
    .map((s) => (/^(0|[1-9]\d*)$/.test(s) ? Number(s) : s));
  return formatPath(segments);
}

type Token =
  | { type: 'child'; name: string }
  | { type: 'index'; index: number }
  | { type: 'wildcard' }
  | { type: 'descend'; name: string | null };

export class JsonPathError extends Error {}

export function parseJsonPath(path: string): Token[] {
  const src = path.trim();
  if (!src.startsWith('$')) {
    throw new JsonPathError('JSON path must start with "$"');
  }
  const tokens: Token[] = [];
  let i = 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '.') {
      if (src[i + 1] === '.') {
        i += 2;
        if (src[i] === '*') {
          tokens.push({ type: 'descend', name: null });
          i++;
          continue;
        }
        const m = /^[A-Za-z0-9_$-]+/.exec(src.slice(i));
        if (!m) throw new JsonPathError(`Expected a property name after ".." at position ${i}`);
        tokens.push({ type: 'descend', name: m[0] });
        i += m[0].length;
        continue;
      }
      i++;
      if (src[i] === '*') {
        tokens.push({ type: 'wildcard' });
        i++;
        continue;
      }
      const m = /^[A-Za-z0-9_$-]+/.exec(src.slice(i));
      if (!m) throw new JsonPathError(`Expected a property name at position ${i}`);
      tokens.push({ type: 'child', name: m[0] });
      i += m[0].length;
      continue;
    }
    if (ch === '[') {
      const rest = src.slice(i + 1);
      if (rest.startsWith('*]')) {
        tokens.push({ type: 'wildcard' });
        i += 3;
        continue;
      }
      const quote = rest[0];
      if (quote === '"' || quote === "'") {
        let j = 1;
        let name = '';
        while (j < rest.length && rest[j] !== quote) {
          if (rest[j] === '\\' && j + 1 < rest.length) {
            name += rest[j + 1];
            j += 2;
          } else {
            name += rest[j];
            j++;
          }
        }
        if (rest[j] !== quote || rest[j + 1] !== ']') {
          throw new JsonPathError(`Unterminated quoted name at position ${i}`);
        }
        tokens.push({ type: 'child', name });
        i += j + 3;
        continue;
      }
      const m = /^(-?\d+)\]/.exec(rest);
      if (!m) throw new JsonPathError(`Invalid bracket expression at position ${i}`);
      tokens.push({ type: 'index', index: Number(m[1]) });
      i += m[0].length + 1;
      continue;
    }
    throw new JsonPathError(`Unexpected character "${ch}" at position ${i}`);
  }
  return tokens;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function childOf(value: unknown, name: string): unknown[] {
  if (isObject(value)) {
    if (Object.prototype.hasOwnProperty.call(value, name)) return [value[name]];
    return [];
  }
  if (Array.isArray(value)) {
    if (name === 'length') return [value.length];
    return [];
  }
  if (typeof value === 'string' && name === 'length') return [value.length];
  return [];
}

function descendAll(value: unknown, name: string | null, out: unknown[]): void {
  if (isObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (name === null || k === name) out.push(v);
      descendAll(v, name, out);
    }
  } else if (Array.isArray(value)) {
    for (const v of value) {
      if (name === null) out.push(v);
      descendAll(v, name, out);
    }
  }
}

/** Evaluates a JSON path and returns all matching values. */
export function queryJsonPath(root: unknown, path: string): unknown[] {
  const tokens = parseJsonPath(path);
  let current: unknown[] = [root];
  for (const token of tokens) {
    const next: unknown[] = [];
    for (const value of current) {
      switch (token.type) {
        case 'child':
          next.push(...childOf(value, token.name));
          break;
        case 'index':
          if (Array.isArray(value)) {
            const idx = token.index < 0 ? value.length + token.index : token.index;
            if (idx >= 0 && idx < value.length) next.push(value[idx]);
          }
          break;
        case 'wildcard':
          if (Array.isArray(value)) next.push(...value);
          else if (isObject(value)) next.push(...Object.values(value));
          break;
        case 'descend':
          descendAll(value, token.name, next);
          break;
      }
    }
    current = next;
  }
  return current;
}

/** True if the path contains wildcards or recursive descent (may match many values). */
export function isMultiMatchPath(path: string): boolean {
  try {
    return parseJsonPath(path).some((t) => t.type === 'wildcard' || t.type === 'descend');
  } catch {
    return false;
  }
}

/** JSON type name: null, array, object, string, number, boolean. */
export function jsonTypeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
