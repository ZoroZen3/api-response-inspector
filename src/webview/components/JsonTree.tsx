// Collapsible, virtualized JSON tree with search and copy actions.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { copyText, expandableIds, flattenJson, previewValue, searchJson, DEFAULT_CHILD_LIMIT, type TreeRow } from '../lib/jsonTree';
import { post } from '../vscode';
import { Button, cx } from './ui';

const ROW_HEIGHT = 20;
const OVERSCAN = 20;

export function JsonTree({ value }: { value: unknown }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => expandableIds(value, 1));
  const [limits, setLimits] = useState<Map<string, number>>(new Map());
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(300);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setExpanded(expandableIds(value, 1));
    setLimits(new Map());
    setSelected(0);
  }, [value]);

  const search = useMemo(() => searchJson(value, query.trim()), [value, query]);
  const matchSet = useMemo(() => new Set(search.matches), [search]);
  useEffect(() => {
    if (search.ancestors.size > 0) setExpanded((prev) => new Set([...prev, ...search.ancestors]));
  }, [search]);

  const rows = useMemo(() => flattenJson(value, expanded, limits), [value, expanded, limits]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const ensureVisible = (index: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const top = index * ROW_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
  };

  const toggle = (row: TreeRow, open?: boolean) => {
    if (row.kind === 'more') {
      setLimits((prev) => new Map(prev).set(row.id.replace(/#more$/, ''), (prev.get(row.id.replace(/#more$/, '')) ?? DEFAULT_CHILD_LIMIT) + DEFAULT_CHILD_LIMIT * 4));
      return;
    }
    if (row.childCount === 0) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      const shouldOpen = open ?? !prev.has(row.id);
      if (shouldOpen) next.add(row.id);
      else next.delete(row.id);
      return next;
    });
  };

  const goToMatch = (delta: number) => {
    if (search.matches.length === 0) return;
    const ids = rows.map((r) => r.id);
    const currentId = rows[selected]?.id;
    const currentMatchIdx = currentId ? search.matches.indexOf(currentId) : -1;
    const nextId = search.matches[(currentMatchIdx + delta + search.matches.length) % search.matches.length]!;
    const idx = ids.indexOf(nextId);
    if (idx >= 0) {
      setSelected(idx);
      ensureVisible(idx);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const row = rows[selected];
    if (!row) return;
    let next = selected;
    if (e.key === 'ArrowDown') next = Math.min(rows.length - 1, selected + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, selected - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = rows.length - 1;
    else if (e.key === 'PageDown') next = Math.min(rows.length - 1, selected + Math.floor(height / ROW_HEIGHT));
    else if (e.key === 'PageUp') next = Math.max(0, selected - Math.floor(height / ROW_HEIGHT));
    else if (e.key === 'ArrowRight') {
      if (row.childCount > 0 && !row.expanded) toggle(row, true);
      else next = Math.min(rows.length - 1, selected + 1);
    } else if (e.key === 'ArrowLeft') {
      if (row.expanded) toggle(row, false);
      else {
        const parentIdx = rows.slice(0, selected).map((r) => r.depth).lastIndexOf(row.depth - 1);
        if (parentIdx >= 0) next = parentIdx;
      }
    } else if (e.key === 'Enter' || e.key === ' ') toggle(row);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') post({ type: 'copy', text: e.shiftKey ? row.id : copyText(row.value) });
    else return;
    e.preventDefault();
    setSelected(next);
    ensureVisible(next);
  };

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(rows.length, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);
  const current = rows[selected];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-2 py-1">
        <Button variant="ghost" onClick={() => setExpanded(expandableIds(value))} title="Expand all (up to 5,000 nodes)">
          Expand all
        </Button>
        <Button variant="ghost" onClick={() => setExpanded(new Set(['$']))}>
          Collapse all
        </Button>
        {current && current.kind !== 'more' && (
          <>
            <span className="mx-1 h-4 border-l border-border" />
            <span className="mono max-w-[40ch] truncate text-[0.9em] text-muted" title={current.id}>
              {current.id}
            </span>
            <Button variant="ghost" onClick={() => post({ type: 'copy', text: current.id })} title="Copy path (Ctrl+Shift+C)">
              Copy path
            </Button>
            <Button variant="ghost" onClick={() => post({ type: 'copy', text: copyText(current.value) })} title="Copy value (Ctrl+C)">
              Copy value
            </Button>
          </>
        )}
        <div className="ml-auto flex items-center gap-1">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                goToMatch(e.shiftKey ? -1 : 1);
              } else if (e.key === 'Escape') setQuery('');
            }}
            placeholder="Filter keys and values"
            aria-label="Search keys and values"
            className="w-44 px-1.5 py-0.5 focus:border-focus focus:outline-none"
          />
          <span className="min-w-14 text-center text-[0.85em] text-muted" aria-live="polite">
            {query.trim() ? `${search.matches.length}${search.matches.length >= 2000 ? '+' : ''} found` : ''}
          </span>
        </div>
      </div>
      <div
        ref={scrollRef}
        role="tree"
        aria-label="JSON tree"
        aria-activedescendant={current ? `node-${selected}` : undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="mono relative min-h-0 flex-1 overflow-auto scroll-thin"
      >
        <div style={{ height: rows.length * ROW_HEIGHT, position: 'relative' }}>
          {rows.slice(start, end).map((row, i) => {
            const index = start + i;
            return (
              <div
                key={row.id}
                id={`node-${index}`}
                role="treeitem"
                aria-level={row.depth + 1}
                aria-expanded={row.childCount > 0 ? row.expanded : undefined}
                aria-selected={index === selected}
                onClick={() => {
                  setSelected(index);
                  if (row.kind === 'more') toggle(row);
                }}
                onDoubleClick={() => toggle(row)}
                className={cx('absolute left-0 flex min-w-full cursor-default items-center pr-3 whitespace-pre', index === selected ? 'bg-inactive-selected' : 'hover:bg-hover', matchSet.has(row.id) && 'match')}
                style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT, paddingLeft: 8 + row.depth * 16 }}
              >
                <TreeRowContent row={row} onToggle={() => toggle(row)} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function TreeRowContent({ row, onToggle }: { row: TreeRow; onToggle: () => void }) {
  if (row.kind === 'more') {
    return <span className="text-link underline">… show {Math.min(row.hidden ?? 0, DEFAULT_CHILD_LIMIT * 4)} more of {row.hidden} hidden items</span>;
  }
  const container = row.kind === 'object' || row.kind === 'array';
  const keyEl =
    row.key === null ? (
      <span className="tok-punct">$</span>
    ) : typeof row.key === 'number' ? (
      <span className="tok-number">{row.key}</span>
    ) : (
      <span className="tok-key">{JSON.stringify(row.key)}</span>
    );
  return (
    <>
      <span
        className="inline-block w-4 shrink-0 text-center text-muted"
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        aria-hidden
      >
        {container && row.childCount > 0 ? (row.expanded ? '▾' : '▸') : ''}
      </span>
      {keyEl}
      <span className="tok-punct">: </span>
      {container ? (
        <span className="text-muted">
          {row.kind === 'array' ? `[${row.childCount}]` : `{${row.childCount}}`}
          {!row.expanded && row.childCount > 0 ? <span className="ml-2 opacity-70">{previewValue(row.value)}</span> : null}
        </span>
      ) : (
        <span className={`tok-${row.kind}`}>{previewValue(row.value, 400)}</span>
      )}
    </>
  );
}
