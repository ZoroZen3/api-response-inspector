import { describe, expect, it } from 'vitest';
import { highlightLines, markVariables, referencedVariables, tokenizeJsLine, tokenizeJsonLine, tokenizeMarkupLine, INITIAL_MARKUP_STATE, languageForContentType } from '../../src/webview/lib/highlight';
import { compileSearch, findMatches, mergeTokensWithMatches, splitByMatches } from '../../src/webview/lib/search';
import { childCount, copyText, expandableIds, flattenJson, previewValue, searchJson, DEFAULT_CHILD_LIMIT } from '../../src/webview/lib/jsonTree';
import { buildSparkline, buildWaterfall, nearestIndex } from '../../src/webview/lib/charts';

const join = (tokens: Array<{ text: string }>) => tokens.map((t) => t.text).join('');

describe('highlight', () => {
  it('tokenizes JSON keys, strings, numbers and literals without losing text', () => {
    const line = '  "id": 12.5e3, "ok": true, "x": null, "s": "a \\" b"';
    const tokens = tokenizeJsonLine(line);
    expect(join(tokens)).toBe(line);
    expect(tokens.find((t) => t.text === '"id"')?.kind).toBe('key');
    expect(tokens.find((t) => t.text === '12.5e3')?.kind).toBe('number');
    expect(tokens.find((t) => t.text === 'true')?.kind).toBe('boolean');
    expect(tokens.find((t) => t.text === 'null')?.kind).toBe('null');
    expect(tokens.find((t) => t.text === '"a \\" b"')?.kind).toBe('string');
  });

  it('handles unterminated strings while typing', () => {
    const tokens = tokenizeJsonLine('{"name": "unfinished');
    expect(join(tokens)).toBe('{"name": "unfinished');
    expect(tokens[tokens.length - 1]?.kind).toBe('string');
  });

  it('carries markup state across lines (comments and attribute values)', () => {
    const lines = ['<a href="x', 'y">text <!-- c', 'omment --> <b/>'];
    const out = highlightLines(lines, 'xml');
    out.forEach((tokens, i) => expect(join(tokens)).toBe(lines[i]));
    expect(out[1]![0]).toEqual({ text: 'y"', kind: 'attrValue' });
    expect(out[2]![0]).toEqual({ text: 'omment -->', kind: 'comment' });
    expect(out[2]!.some((t) => t.kind === 'tag' && t.text === '<b')).toBe(true);
  });

  it('tokenizes markup tags and attributes', () => {
    const { tokens, state } = tokenizeMarkupLine('<div class="a" id=\'b\'>hi</div>', INITIAL_MARKUP_STATE);
    expect(state.mode).toBe('text');
    expect(tokens.filter((t) => t.kind === 'attr').map((t) => t.text)).toEqual(['class', 'id']);
    expect(tokens.filter((t) => t.kind === 'attrValue').map((t) => t.text).join('')).toBe('"a"\'b\'');
  });

  it('tokenizes JavaScript keywords, strings and comments', () => {
    const tokens = tokenizeJsLine("const a = 'x'; // note");
    expect(join(tokens)).toBe("const a = 'x'; // note");
    expect(tokens.find((t) => t.text === 'const')?.kind).toBe('keyword');
    expect(tokens.find((t) => t.text === "'x'")?.kind).toBe('string');
    expect(tokens[tokens.length - 1]).toEqual({ text: '// note', kind: 'comment' });
  });

  it('marks known and unknown variables', () => {
    const tokens = markVariables([{ text: '{{baseUrl}}/users/{{ id }}', kind: 'plain' }], (n) => n === 'baseUrl');
    expect(tokens).toEqual([
      { text: '{{baseUrl}}', kind: 'variable' },
      { text: '/users/', kind: 'plain' },
      { text: '{{ id }}', kind: 'variableUnknown' },
    ]);
    expect(referencedVariables('{{a}} {{ b }} {{a}}')).toEqual(['a', 'b']);
  });

  it('picks a language from the content type', () => {
    expect(languageForContentType('application/problem+json', 'text')).toBe('json');
    expect(languageForContentType('text/html', 'html')).toBe('html');
    expect(languageForContentType('application/xml', 'xml')).toBe('xml');
    expect(languageForContentType('text/plain', 'text')).toBe('text');
  });
});

describe('search', () => {
  it('finds plain and regex matches, case-insensitively by default', () => {
    const lines = ['Hello hello', 'HELLO', 'none'];
    const plain = compileSearch('hello', { caseSensitive: false, regex: false });
    expect(plain?.ok && findMatches(lines, plain.re).matches).toEqual([
      { line: 0, start: 0, end: 5 },
      { line: 0, start: 6, end: 11 },
      { line: 1, start: 0, end: 5 },
    ]);
    const cs = compileSearch('hello', { caseSensitive: true, regex: false });
    expect(cs?.ok && findMatches(lines, cs.re).matches).toHaveLength(1);
  });

  it('escapes special characters unless regex mode is on', () => {
    const literal = compileSearch('a.b', { caseSensitive: false, regex: false });
    expect(literal?.ok && findMatches(['axb a.b'], literal.re).matches).toEqual([{ line: 0, start: 4, end: 7 }]);
    expect(compileSearch('(', { caseSensitive: false, regex: true })).toMatchObject({ ok: false });
    expect(compileSearch('', { caseSensitive: false, regex: false })).toBeNull();
  });

  it('skips zero-length matches and respects the limit', () => {
    const re = compileSearch('x*', { caseSensitive: false, regex: true });
    expect(re?.ok && findMatches(['abc'], re.re).matches).toEqual([]);
    const many = compileSearch('a', { caseSensitive: false, regex: false });
    expect(many?.ok && findMatches(['aaaa'], many.re, 2)).toEqual({ matches: [{ line: 0, start: 0, end: 1 }, { line: 0, start: 1, end: 2 }], capped: true });
  });

  it('splits tokens at match boundaries', () => {
    const segs = mergeTokensWithMatches(
      [
        { text: '"key"', kind: 'key' },
        { text: ': ', kind: 'punct' },
      ],
      [{ start: 3, end: 6, current: true }],
    );
    expect(segs).toEqual([
      { text: '"ke', kind: 'key', match: 'none' },
      { text: 'y"', kind: 'key', match: 'current' },
      { text: ':', kind: 'punct', match: 'current' },
      { text: ' ', kind: 'punct', match: 'none' },
    ]);
    expect(splitByMatches('abcdef', [{ start: 1, end: 3 }])).toEqual([
      { text: 'a', match: 'none' },
      { text: 'bc', match: 'match' },
      { text: 'def', match: 'none' },
    ]);
  });
});

describe('jsonTree', () => {
  const doc = { users: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Grace' }], 'odd key': null };

  it('shows only expanded containers', () => {
    const rows = flattenJson(doc, new Set(['$']));
    expect(rows.map((r) => r.id)).toEqual(['$', '$.users', '$["odd key"]']);
    const deeper = flattenJson(doc, new Set(['$', '$.users', '$.users[1]']));
    expect(deeper.map((r) => r.id)).toEqual(['$', '$.users', '$.users[0]', '$.users[1]', '$.users[1].id', '$.users[1].name', '$["odd key"]']);
    expect(deeper.find((r) => r.id === '$.users[1].name')).toMatchObject({ depth: 3, key: 'name', kind: 'string', value: 'Grace' });
  });

  it('caps children and adds a "more" row', () => {
    const big = Array.from({ length: DEFAULT_CHILD_LIMIT + 7 }, (_, i) => i);
    const rows = flattenJson(big, new Set(['$']));
    expect(rows).toHaveLength(DEFAULT_CHILD_LIMIT + 2);
    expect(rows[rows.length - 1]).toMatchObject({ kind: 'more', hidden: 7 });
    const more = flattenJson(big, new Set(['$']), new Map([['$', DEFAULT_CHILD_LIMIT + 10]]));
    expect(more).toHaveLength(DEFAULT_CHILD_LIMIT + 8);
  });

  it('expands up to a depth and searches keys and values', () => {
    expect([...expandableIds(doc, 1)]).toEqual(['$', '$.users']);
    const found = searchJson(doc, 'grace');
    expect(found.matches).toEqual(['$.users[1].name']);
    expect([...found.ancestors]).toEqual(['$', '$.users', '$.users[1]']);
    expect(searchJson(doc, 'odd').matches).toEqual(['$["odd key"]']);
  });

  it('previews and copies values', () => {
    expect(previewValue([1, 2, 3])).toBe('Array(3)');
    expect(previewValue({ a: 1, b: 2, c: 3, d: 4, e: 5 })).toBe('{a, b, c, d, …}');
    expect(previewValue('x'.repeat(10), 5)).toBe('"xxx…');
    expect(copyText('plain')).toBe('plain');
    expect(copyText({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(childCount({ a: 1, b: 2 })).toBe(2);
  });
});

describe('charts', () => {
  it('lays out measured phases one after another and reports unattributed time', () => {
    const w = buildWaterfall({ total: 100, dns: null, tcp: 10, tls: null, ttfb: 50, download: 20, notes: [] });
    expect(w.phases.map((p) => [p.name, p.start, p.duration])).toEqual([
      ['dns', null, null],
      ['tcp', 0, 10],
      ['tls', null, null],
      ['ttfb', 10, 50],
      ['download', 60, 20],
    ]);
    expect(w.unattributed).toBe(20);
    expect(w.total).toBe(100);
  });

  it('builds a zero-based sparkline and breaks the line at gaps', () => {
    const s = buildSparkline([10, null, 20, 40], 100, 50, 0);
    expect(s.max).toBe(40);
    expect(s.points.map((p) => p.index)).toEqual([0, 2, 3]);
    expect(s.points[2]!.y).toBe(0);
    expect(s.yOf(0)).toBe(50);
    expect(s.line.match(/M/g)).toHaveLength(2);
    expect(s.area).toBe('');
    expect(nearestIndex(s.points, 70)).toBe(2);
    const full = buildSparkline([1, 2], 100, 50, 0, 10);
    expect(full.max).toBe(10);
    expect(full.area).toMatch(/Z$/);
  });
});
