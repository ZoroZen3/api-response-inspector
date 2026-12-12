// Plain textarea editor with a syntax-highlight overlay. A textarea keeps
// native undo/redo, IME input, spell-check off and screen-reader support.

import { useMemo, useRef, type KeyboardEvent } from 'react';
import { highlightLines, markVariables, type Language } from '../lib/highlight';
import { cx } from './ui';

const MAX_OVERLAY_CHARS = 200 * 1024;
const LINE_HEIGHT = 18;

export interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language: Language;
  label: string;
  placeholder?: string;
  isKnownVariable?: (name: string) => boolean;
  minRows?: number;
  className?: string;
  /** Highlights a 1-based line (e.g. the location of a parse error). */
  errorLine?: number;
}

/** Inserts text at the selection, keeping the browser's undo stack intact. */
function insertText(el: HTMLTextAreaElement, text: string): void {
  el.focus();
  // execCommand is deprecated but is the only way to keep native undo in a textarea.
  const ok = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
  if (!ok) el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
}

export function CodeEditor({ value, onChange, language, label, placeholder, isKnownVariable, minRows = 8, className, errorLine }: CodeEditorProps) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const overlayRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const escaped = useRef(false);
  const lines = useMemo(() => value.split('\n'), [value]);
  const overlay = useMemo(() => {
    if (value.length > MAX_OVERLAY_CHARS) return null;
    const tokenLines = highlightLines(lines, language);
    return isKnownVariable ? tokenLines.map((t) => markVariables(t, isKnownVariable)) : tokenLines;
  }, [lines, language, value.length, isKnownVariable]);

  const syncScroll = () => {
    const ta = taRef.current;
    if (!ta) return;
    if (overlayRef.current) {
      overlayRef.current.scrollTop = ta.scrollTop;
      overlayRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    if (e.key === 'Escape') {
      // Escape, then Tab, moves focus out of the editor (keyboard accessibility).
      escaped.current = true;
      return;
    }
    if (e.key === 'Tab' && !escaped.current && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const { selectionStart: start, selectionEnd: end } = ta;
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      if (start !== end && value.slice(start, end).includes('\n')) {
        // Indent or outdent every selected line.
        const block = value.slice(lineStart, end);
        const changed = e.shiftKey ? block.replace(/^ {1,2}/gm, '') : block.replace(/^/gm, '  ');
        ta.setSelectionRange(lineStart, end);
        insertText(ta, changed);
        ta.setSelectionRange(lineStart, lineStart + changed.length);
      } else if (e.shiftKey) {
        const lead = /^ {1,2}/.exec(value.slice(lineStart));
        if (lead) {
          ta.setSelectionRange(lineStart, lineStart + lead[0].length);
          insertText(ta, '');
          const pos = Math.max(lineStart, start - lead[0].length);
          ta.setSelectionRange(pos, pos);
        }
      } else {
        insertText(ta, '  ');
      }
      return;
    }
    escaped.current = false;
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      const start = ta.selectionStart;
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const line = value.slice(lineStart, start);
      const indent = /^\s*/.exec(line)?.[0] ?? '';
      const opens = /[{[(]\s*$/.test(line);
      if (indent || opens) {
        e.preventDefault();
        insertText(ta, `\n${indent}${opens ? '  ' : ''}`);
      }
    }
  };

  const rows = Math.max(minRows, Math.min(lines.length + 1, 40));
  return (
    <div className={cx('relative flex min-h-0 overflow-hidden rounded-[2px] border border-input-border bg-input focus-within:border-focus', className)} style={{ minHeight: minRows * LINE_HEIGHT + 10 }}>
      <div ref={gutterRef} aria-hidden className="mono shrink-0 overflow-hidden border-r border-border px-2 py-[5px] text-right text-muted select-none" style={{ lineHeight: `${LINE_HEIGHT}px` }}>
        {lines.map((_, i) => (
          <div key={i} className={cx(errorLine === i + 1 && 'text-error')}>
            {i + 1}
          </div>
        ))}
      </div>
      <div className="relative min-w-0 flex-1">
        {overlay && (
          <pre ref={overlayRef} aria-hidden className="mono pointer-events-none absolute inset-0 m-0 overflow-hidden px-2 py-[5px] whitespace-pre" style={{ lineHeight: `${LINE_HEIGHT}px` }}>
            {overlay.map((tokens, i) => (
              <div key={i} className={cx(errorLine === i + 1 && 'bg-diff-remove')}>
                {tokens.map((t, j) => (
                  <span key={j} className={`tok-${t.kind}`}>
                    {t.text}
                  </span>
                ))}
                {tokens.length === 0 ? ' ' : ''}
              </div>
            ))}
          </pre>
        )}
        <textarea
          ref={taRef}
          aria-label={label}
          value={value}
          rows={rows}
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          onChange={(e) => onChange(e.target.value)}
          onScroll={syncScroll}
          onKeyDown={onKeyDown}
          className={cx(
            'mono relative block h-full w-full resize-none overflow-auto border-0 bg-transparent px-2 py-[5px] whitespace-pre outline-none scroll-thin',
            overlay ? 'text-transparent caret-[var(--vscode-editorCursor-foreground,var(--vscode-foreground))] selection:bg-[var(--vscode-editor-selectionBackground)] selection:text-transparent' : 'text-input-fg',
          )}
          style={{ lineHeight: `${LINE_HEIGHT}px` }}
        />
      </div>
    </div>
  );
}
