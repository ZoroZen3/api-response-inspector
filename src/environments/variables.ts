// Variable resolution and {{variable}} substitution.
//
// Precedence (highest first):
//   1. runtime variables (set by scripts/extractions during this session or run)
//   2. active environment variables (plus {{baseUrl}} from the environment)
//   3. collection variables
//   4. global variables
// Dynamic variables ({{$guid}}, {{$timestamp}}, ...) are always available.

import { newId } from '../shared/ids';

export interface VariableSource {
  name: string;
  values: ReadonlyMap<string, string>;
}

const VARIABLE_PATTERN = /\{\{\s*([^{}]+?)\s*\}\}/g;

export interface SubstitutionResult {
  text: string;
  unresolved: string[];
}

export type DynamicVariableFn = () => string;

export const DYNAMIC_VARIABLES: Readonly<Record<string, DynamicVariableFn>> = {
  $guid: () => newId(),
  $uuid: () => newId(),
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $timestampMs: () => String(Date.now()),
  $isoTimestamp: () => new Date().toISOString(),
  $randomInt: () => String(Math.floor(Math.random() * 1001)),
  $randomBoolean: () => String(Math.random() < 0.5),
};

export class VariableResolver {
  private readonly sources: VariableSource[];

  /** Sources ordered from highest to lowest precedence. */
  constructor(sources: VariableSource[]) {
    this.sources = sources;
  }

  get(name: string): string | undefined {
    for (const source of this.sources) {
      const value = source.values.get(name);
      if (value !== undefined) return value;
    }
    const dyn = DYNAMIC_VARIABLES[name];
    return dyn ? dyn() : undefined;
  }

  /** Returns the name of the source that defines `name`, if any. */
  sourceOf(name: string): string | undefined {
    for (const source of this.sources) {
      if (source.values.has(name)) return source.name;
    }
    return DYNAMIC_VARIABLES[name] ? 'dynamic' : undefined;
  }

  /**
   * Replaces {{name}} references. Variables may reference other variables;
   * resolution stops after a fixed depth to guard against cycles.
   */
  substitute(text: string, maxDepth = 5): SubstitutionResult {
    if (!text.includes('{{')) return { text, unresolved: [] };
    let current = text;
    for (let depth = 0; depth < maxDepth; depth++) {
      let replacedAny = false;
      current = current.replace(VARIABLE_PATTERN, (match, rawName: string) => {
        const value = this.get(rawName.trim());
        if (value === undefined) return match;
        replacedAny = true;
        return value;
      });
      if (!replacedAny) break;
    }
    // References left after the loop are unresolved (or circular).
    return { text: current, unresolved: findVariables(current) };
  }

  /** Lists every variable name visible to this resolver (for autocomplete). */
  listNames(): string[] {
    const names = new Set<string>();
    for (const s of this.sources) for (const k of s.values.keys()) names.add(k);
    for (const k of Object.keys(DYNAMIC_VARIABLES)) names.add(k);
    return [...names].sort();
  }
}

/** Returns the distinct variable names referenced in `text`. */
export function findVariables(text: string): string[] {
  const names = new Set<string>();
  for (const m of text.matchAll(VARIABLE_PATTERN)) {
    if (m[1]) names.add(m[1].trim());
  }
  return [...names];
}

export function mapFromEntries(entries: Iterable<readonly [string, string]>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [k, v] of entries) {
    if (k !== '') map.set(k, v);
  }
  return map;
}
