// Read-only, virtualized code viewer with syntax highlighting and search.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { highlightLines, type Language, type Token } from '../lib/highlight';
import { compileSearch, findMatches, mergeTokensWithMatches, type Match } from '../lib/search';
import { cx, isMod } from './ui';

const LINE_HEIGHT = 18;
const OVERSCAN = 30;
const MAX_HIGHLIGHT_CHARS = 3 * 1024 * 1024;
const MAX_WRAP_LINES = 4000;

export function CodeViewer({ text, language, toolbar, initialWrap = false }: { text: string; language: Language; toolbar?: ReactNode; initialWrap?: boolean }) {
  const lines = useMemo(() => text.split(/\r?\n/), [text]);
  const highlighted = useMemo<Token[][] | null>(
    () => (text.length <= MAX_HIGHLIGHT_CHARS && language !== 'text' ? highlightLines(lines, language) : null),
    [lines, language, text.length],
  );
  const canWrap = lines.length <= MAX_WRAP_LINES;
  const [wrap, setWrap] = useState(initialWrap && canWrap);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regex, setRegex] = useState(false);
  const [current, setCurrent] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);

  const compiled = useMemo(() => compileSearch(query, { caseSensitive, regex }), [query, caseSensitive, regex]);
  const { matches, capped } = useMemo(() => (compiled?.ok ? findMatches(lines, compiled.re) : { matches: [] as Match[], capped: false }), [compiled, lines]);
  const byLine = useMemo(() => {
    const map = new Map<number, Array<Match & { current?: boolean }>>();
    matches.forEach((m, i) => {
      const list = map.get(m.line) ?? [];
      list.push(i === current ? { ...m, current: true } : m);
      map.set(m.line, list);
    });
    return map;
  }, [matches, current]);

  useEffect(() => setCurrent(0), [query, caseSensitive, regex, text]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  // Bring the current match into view.
  useEffect(() => {
    const m = matches[current];
    const el = scrollRef.current;
    if (!m || !el) return;
    if (wrap) {
      el.querySelector(`[data-line="${m.line}"]`)?.scrollIntoView({ block: 'center' });
      return;
    }
    const top = m.line * LINE_HEIGHT;
    if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - LINE_HEIGHT * 2) el.scrollTop = Math.max(0, top - el.clientHeight / 3);
  }, [current, matches, wrap]);

  const go = (delta: number) => {
    if (matches.length === 0) return;
    setCurrent((c) => (c + delta + matches.length) % matches.length);
  };

  const gutterWidth = `${String(lines.length).length + 1}ch`;
  const gutter = (index: number) => (
    <span className="sticky left-0 inline-block shrink-0 bg-bg pr-3 text-right text-muted select-none" style={{ width: `calc(${gutterWidth} + 0.75rem)` }} aria-hidden>
      {index + 1}
    </span>
  );
  const content = (index: number) => {
    const tokens = highlighted?.[index] ?? [{ text: lines[index] ?? '', kind: 'plain' as const }];
    return mergeTokensWithMatches(tokens, byLine.get(index) ?? []).map((seg, i) => (
      <span key={i} className={cx(`tok-${seg.kind}`, seg.match === 'match' && 'match', seg.match === 'current' && 'match-current')}>
        {seg.text}
      </span>
    ));
  };

  let body: ReactNode;
  if (wrap) {
    body = (
      <div className="mono px-2" style={{ lineHeight: `${LINE_HEIGHT}px` }}>
        {lines.map((_, i) => (
          <div key={i} data-line={i} className="flex">
            {gutter(i)}
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{content(i)}</span>
          </div>
        ))}
      </div>
    );
  } else {
    const start = Math.max(0, Math.floor(scrollTop / LINE_HEIGHT) - OVERSCAN);
    const end = Math.min(lines.length, Math.ceil((scrollTop + height) / LINE_HEIGHT) + OVERSCAN);
    const rows: ReactNode[] = [];
    for (let i = start; i < end; i++) {
      rows.push(
        <div key={i} className="absolute left-0 min-w-full px-2 whitespace-pre" style={{ top: i * LINE_HEIGHT, height: LINE_HEIGHT, lineHeight: `${LINE_HEIGHT}px` }}>
          {gutter(i)}
          {content(i)}
        </div>,
      );
    }
    body = (
      <div className="mono relative" style={{ height: lines.length * LINE_HEIGHT }}>
        {rows}
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onKeyDown={(e) => {
        if (isMod(e) && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          searchRef.current?.focus();
          searchRef.current?.select();
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-2 py-1">
        {toolbar}
        <div className="ml-auto flex items-center gap-1">
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                go(e.shiftKey ? -1 : 1);
              } else if (e.key === 'Escape') setQuery('');
            }}
            placeholder="Find (Ctrl+F)"
            aria-label="Find in response"
            className={cx('w-40 px-1.5 py-0.5 focus:border-focus focus:outline-none', compiled && !compiled.ok && 'border-error!')}
            title={compiled && !compiled.ok ? compiled.error : undefined}
          />
          <ToggleChip active={caseSensitive} onClick={() => setCaseSensitive((v) => !v)} label="Match case">
            Aa
          </ToggleChip>
          <ToggleChip active={regex} onClick={() => setRegex((v) => !v)} label="Use regular expression">
            .*
          </ToggleChip>
          <span className="min-w-16 text-center text-[0.85em] text-muted" aria-live="polite">
            {query ? (matches.length ? `${current + 1} of ${matches.length}${capped ? '+' : ''}` : 'No results') : ''}
          </span>
          <button type="button" className="px-1 text-muted hover:text-fg disabled:opacity-40" disabled={!matches.length} onClick={() => go(-1)} aria-label="Previous match" title="Previous match (Shift+Enter)">
            ↑
          </button>
          <button type="button" className="px-1 text-muted hover:text-fg disabled:opacity-40" disabled={!matches.length} onClick={() => go(1)} aria-label="Next match" title="Next match (Enter)">
            ↓
          </button>
          <ToggleChip active={wrap} disabled={!canWrap} onClick={() => setWrap((v) => !v)} label={canWrap ? 'Word wrap' : `Word wrap is available up to ${MAX_WRAP_LINES} lines`}>
            Wrap
          </ToggleChip>
        </div>
      </div>
      <div
        ref={scrollRef}
        tabIndex={0}
        role="region"
        aria-label="Response body"
        className="relative min-h-0 flex-1 overflow-auto scroll-thin"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {body}
      </div>
      {highlighted === null && language !== 'text' && <div className="border-t border-border px-2 py-0.5 text-[0.85em] text-muted">Syntax highlighting is off for bodies over 3 MB.</div>}
    </div>
  );
}

export function ToggleChip({ active, onClick, label, children, disabled }: { active: boolean; onClick: () => void; label: string; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'mono rounded-[2px] border px-1.5 text-[0.85em] leading-5 disabled:opacity-40',
        active ? 'border-focus bg-inactive-selected text-fg' : 'border-transparent text-muted hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}
