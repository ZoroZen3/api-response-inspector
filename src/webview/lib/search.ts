// Text search used by the response viewers.

export interface SearchOptions {
  caseSensitive: boolean;
  regex: boolean;
}

export interface Match {
  line: number;
  start: number;
  end: number;
}

export type CompiledSearch = { ok: true; re: RegExp } | { ok: false; error: string } | null;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function compileSearch(query: string, options: SearchOptions): CompiledSearch {
  if (query === '') return null;
  try {
    const source = options.regex ? query : escapeRegExp(query);
    return { ok: true, re: new RegExp(source, options.caseSensitive ? 'g' : 'gi') };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Finds matches line by line. Zero-length matches are skipped. */
export function findMatches(lines: readonly string[], re: RegExp, limit = 10000): { matches: Match[]; capped: boolean } {
  const matches: Match[] = [];
  const global = re.global ? re : new RegExp(re.source, `${re.flags}g`);
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    global.lastIndex = 0;
    for (let m = global.exec(text); m; m = global.exec(text)) {
      if (m[0].length === 0) {
        global.lastIndex++;
        if (global.lastIndex > text.length) break;
        continue;
      }
      matches.push({ line, start: m.index, end: m.index + m[0].length });
      if (matches.length >= limit) return { matches, capped: true };
    }
  }
  return { matches, capped: false };
}

/** Splits a line into segments marking matched ranges. */
export function splitByMatches(text: string, ranges: ReadonlyArray<{ start: number; end: number; current?: boolean }>): Array<{ text: string; match: 'none' | 'match' | 'current' }> {
  if (ranges.length === 0) return [{ text, match: 'none' }];
  const out: Array<{ text: string; match: 'none' | 'match' | 'current' }> = [];
  let pos = 0;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.start < pos) continue;
    if (r.start > pos) out.push({ text: text.slice(pos, r.start), match: 'none' });
    out.push({ text: text.slice(r.start, r.end), match: r.current ? 'current' : 'match' });
    pos = r.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), match: 'none' });
  return out;
}

export interface Segment<K extends string = string> {
  text: string;
  kind: K;
  match: 'none' | 'match' | 'current';
}

/** Splits highlighted tokens at match boundaries so both can be shown at once. */
export function mergeTokensWithMatches<K extends string>(
  tokens: ReadonlyArray<{ text: string; kind: K }>,
  ranges: ReadonlyArray<{ start: number; end: number; current?: boolean }>,
): Array<Segment<K>> {
  if (ranges.length === 0) return tokens.map((t) => ({ text: t.text, kind: t.kind, match: 'none' }));
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const out: Array<Segment<K>> = [];
  let offset = 0;
  for (const token of tokens) {
    const tStart = offset;
    const tEnd = offset + token.text.length;
    let pos = tStart;
    for (const r of sorted) {
      if (r.end <= pos || r.start >= tEnd) continue;
      const s = Math.max(r.start, pos);
      const e = Math.min(r.end, tEnd);
      if (s > pos) out.push({ text: token.text.slice(pos - tStart, s - tStart), kind: token.kind, match: 'none' });
      out.push({ text: token.text.slice(s - tStart, e - tStart), kind: token.kind, match: r.current ? 'current' : 'match' });
      pos = e;
    }
    if (pos < tEnd) out.push({ text: token.text.slice(pos - tStart), kind: token.kind, match: 'none' });
    offset = tEnd;
  }
  return out;
}
