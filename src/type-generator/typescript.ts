// Generates TypeScript declarations from example JSON.
// - Nested objects become named interfaces (deduplicated by structure).
// - Properties missing from some array items become optional.
// - null becomes `| null`.
// - Low-cardinality string fields in arrays produce enum suggestions,
//   emitted as literal unions or as comments.

export interface TypeGenOptions {
  rootName: string;
  declaration: 'interface' | 'type';
  exported: boolean;
  readonly: boolean;
  enums: 'union' | 'comment' | 'off';
}

export interface EnumSuggestion {
  path: string;
  property: string;
  values: string[];
}

export interface TypeGenResult {
  code: string;
  enumSuggestions: EnumSuggestion[];
  typeCount: number;
}

export const DEFAULT_TYPEGEN_OPTIONS: TypeGenOptions = {
  rootName: 'ApiResponse',
  declaration: 'interface',
  exported: true,
  readonly: false,
  enums: 'comment',
};

type Kind = 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array';

interface TShape {
  kinds: Set<Kind>;
  props: Map<string, TShape>;
  propCount: Map<string, number>;
  objectCount: number;
  items: TShape | null;
  strings: Map<string, number>;
  stringSamples: number;
  stringOverflow: boolean;
}

const MAX_DISTINCT_STRINGS = 50;

function shape(): TShape {
  return {
    kinds: new Set(),
    props: new Map(),
    propCount: new Map(),
    objectCount: 0,
    items: null,
    strings: new Map(),
    stringSamples: 0,
    stringOverflow: false,
  };
}

function add(s: TShape, value: unknown, depth = 0): void {
  if (depth > 64) return;
  if (value === null) s.kinds.add('null');
  else if (Array.isArray(value)) {
    s.kinds.add('array');
    if (!s.items) s.items = shape();
    for (const v of value) add(s.items, v, depth + 1);
  } else if (typeof value === 'object') {
    s.kinds.add('object');
    s.objectCount++;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      let child = s.props.get(k);
      if (!child) {
        child = shape();
        s.props.set(k, child);
      }
      s.propCount.set(k, (s.propCount.get(k) ?? 0) + 1);
      add(child, v, depth + 1);
    }
  } else if (typeof value === 'string') {
    s.kinds.add('string');
    s.stringSamples++;
    if (!s.stringOverflow) {
      s.strings.set(value, (s.strings.get(value) ?? 0) + 1);
      if (s.strings.size > MAX_DISTINCT_STRINGS) s.stringOverflow = true;
    }
  } else if (typeof value === 'number') s.kinds.add('number');
  else if (typeof value === 'boolean') s.kinds.add('boolean');
}

const RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum',
  'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'null',
  'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'any',
  'boolean', 'number', 'string', 'symbol', 'unknown', 'never', 'object', 'type', 'interface',
]);

export function toPascalCase(input: string): string {
  const words = input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  let name = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
  if (name === '') name = 'Type';
  if (/^\d/.test(name)) name = `T${name}`;
  if (RESERVED.has(name.toLowerCase())) name = `${name}Type`;
  return name;
}

export function singularize(word: string): string {
  if (/ies$/i.test(word) && word.length > 3) return word.slice(0, -3) + 'y';
  if (/(ss|us|is)$/i.test(word)) return word;
  if (/(ch|sh|x|z|ses)es$/i.test(word)) return word.slice(0, -2);
  if (/s$/i.test(word) && word.length > 1) return word.slice(0, -1);
  return word;
}

function propertyKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function enumValues(s: TShape): string[] | null {
  if (s.stringOverflow || s.stringSamples < 3) return null;
  if (s.kinds.has('object') || s.kinds.has('array')) return null;
  const values = [...s.strings.keys()];
  if (values.length < 2 || values.length > 8) return null;
  if (values.length >= s.stringSamples) return null;
  if (!values.every((v) => v.length > 0 && v.length <= 40 && !/[\r\n]/.test(v))) return null;
  return values.sort();
}

export function generateTypeScript(value: unknown, partial: Partial<TypeGenOptions> = {}): TypeGenResult {
  const options: TypeGenOptions = { ...DEFAULT_TYPEGEN_OPTIONS, ...partial };
  const root = shape();
  add(root, value);

  const usedNames = new Set<string>();
  const slots: Array<{ name: string; body: string } | null> = [];
  const bySignature = new Map<string, string>();
  const enumSuggestions: EnumSuggestion[] = [];

  const uniqueName = (hint: string): string => {
    const base = toPascalCase(hint);
    let name = base;
    let n = 2;
    while (usedNames.has(name)) name = `${base}${n++}`;
    usedNames.add(name);
    return name;
  };

  const exp = options.exported ? 'export ' : '';
  const ro = options.readonly ? 'readonly ' : '';

  const declareObject = (s: TShape, hint: string, path: string): string => {
    const name = uniqueName(hint);
    const slot = slots.length;
    slots.push(null);
    const lines: string[] = [];
    for (const [key, child] of s.props) {
      const optional = (s.propCount.get(key) ?? 0) < s.objectCount;
      const childPath = `${path}.${key}`;
      const { expr, comment } = typeExpr(child, key, childPath, key);
      lines.push(`  ${ro}${propertyKey(key)}${optional ? '?' : ''}: ${expr};${comment ? ` // ${comment}` : ''}`);
    }
    const body = lines.join('\n');
    const existing = bySignature.get(body);
    if (existing && body !== '') {
      usedNames.delete(name);
      return existing;
    }
    bySignature.set(body, name);
    slots[slot] = { name, body };
    return name;
  };

  const typeExpr = (s: TShape, hint: string, path: string, property: string): { expr: string; comment?: string } => {
    const parts: string[] = [];
    let comment: string | undefined;
    if (s.kinds.has('object')) parts.push(declareObject(s, hint, path));
    if (s.kinds.has('array')) {
      const items = s.items;
      let itemExpr = 'unknown';
      if (items && items.kinds.size > 0) {
        const inner = typeExpr(items, singularize(hint) === hint ? `${hint}Item` : singularize(hint), `${path}[]`, property);
        itemExpr = inner.expr;
        comment = inner.comment;
      }
      parts.push(/[|&]/.test(itemExpr) ? `(${itemExpr})[]` : `${itemExpr}[]`);
    }
    if (s.kinds.has('string')) {
      const values = options.enums === 'off' ? null : enumValues(s);
      if (values) {
        enumSuggestions.push({ path, property, values });
        const literal = values.map((v) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`).join(' | ');
        if (options.enums === 'union') parts.push(literal);
        else {
          parts.push('string');
          comment = `possible values: ${literal}`;
        }
      } else {
        parts.push('string');
      }
    }
    if (s.kinds.has('number')) parts.push('number');
    if (s.kinds.has('boolean')) parts.push('boolean');
    if (s.kinds.has('null')) parts.push('null');
    return { expr: parts.length > 0 ? parts.join(' | ') : 'unknown', ...(comment ? { comment } : {}) };
  };

  const rootName = toPascalCase(options.rootName || 'ApiResponse');
  let rootAlias: string | null = null;
  if (root.kinds.size === 1 && root.kinds.has('object')) {
    declareObject(root, rootName, '$');
  } else {
    // Reserve the alias name; array items are named after its singular form.
    usedNames.add(rootName);
    const { expr } = typeExpr(root, rootName, '$', '');
    rootAlias = `${exp}type ${rootName} = ${expr};`;
  }

  const blocks: string[] = [];
  if (rootAlias) blocks.push(rootAlias);
  for (const slot of slots) {
    if (!slot) continue;
    if (options.declaration === 'interface') {
      blocks.push(`${exp}interface ${slot.name} {\n${slot.body}${slot.body ? '\n' : ''}}`);
    } else {
      blocks.push(`${exp}type ${slot.name} = {\n${slot.body}${slot.body ? '\n' : ''}};`);
    }
  }
  return {
    code: blocks.join('\n\n') + '\n',
    enumSuggestions,
    typeCount: blocks.length,
  };
}
