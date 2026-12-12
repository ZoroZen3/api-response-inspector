// Single-line input with {{variable}} completion and unresolved-variable hints.

import { useId, useMemo, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type Ref } from 'react';
import type { VariableInfo } from '../../shared/messages';
import { referencedVariables } from '../lib/highlight';
import { cx } from './ui';

export const DYNAMIC_VARIABLE_NAMES = ['$guid', '$uuid', '$timestamp', '$timestampMs', '$isoTimestamp', '$randomInt', '$randomBoolean'];

export interface VariableContext {
  variables: VariableInfo[];
  isKnown: (name: string) => boolean;
}

export function makeVariableContext(variables: VariableInfo[], extra: string[] = []): VariableContext {
  const names = new Set([...variables.map((v) => v.name), ...DYNAMIC_VARIABLE_NAMES, ...extra]);
  return { variables, isKnown: (name) => names.has(name) };
}

/** Returns the partial variable name being typed before the caret, if any. */
export function completionPrefix(text: string, caret: number): { start: number; partial: string } | null {
  const before = text.slice(0, caret);
  const m = /\{\{\s*([^{}\s]*)$/.exec(before);
  if (!m) return null;
  return { start: caret - m[1]!.length, partial: m[1]! };
}

/** Inserts the chosen variable name, closing the braces when needed. */
export function applyCompletion(text: string, caret: number, start: number, name: string): { text: string; caret: number } {
  const before = text.slice(0, start);
  const after = text.slice(caret);
  const existing = /^\s*\}\}/.exec(after);
  if (existing) return { text: `${before}${name}${after}`, caret: start + name.length + existing[0].length };
  return { text: `${before}${name}}}${after}`, caret: start + name.length + 2 };
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  context: VariableContext;
  inputRef?: Ref<HTMLInputElement>;
};

export function VariableInput({ value, onChange, context, inputRef, className, onKeyDown, onBlur, ...rest }: Props) {
  const ownRef = useRef<HTMLInputElement | null>(null);
  const [suggest, setSuggest] = useState<{ start: number; partial: string } | null>(null);
  const [index, setIndex] = useState(0);
  const unknown = useMemo(() => referencedVariables(value).filter((n) => !context.isKnown(n)), [value, context]);

  const options = useMemo(() => {
    if (!suggest) return [];
    const q = suggest.partial.toLowerCase();
    const all = [
      ...context.variables.map((v) => ({ name: v.name, detail: v.secret ? `${v.source} · secret` : `${v.source}${v.preview !== undefined ? ` · ${v.preview}` : ''}` })),
      ...DYNAMIC_VARIABLE_NAMES.map((n) => ({ name: n, detail: 'dynamic' })),
    ];
    return all.filter((o) => o.name.toLowerCase().includes(q)).slice(0, 12);
  }, [suggest, context.variables]);

  const refresh = (el: HTMLInputElement) => {
    const caret = el.selectionStart ?? el.value.length;
    const p = completionPrefix(el.value, caret);
    setSuggest(p);
    setIndex(0);
  };

  const accept = (name: string) => {
    const el = ownRef.current;
    if (!el || !suggest) return;
    const caret = el.selectionStart ?? value.length;
    const r = applyCompletion(value, caret, suggest.start, name);
    onChange(r.text);
    setSuggest(null);
    requestAnimationFrame(() => el.setSelectionRange(r.caret, r.caret));
  };

  const handleKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (suggest && options.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setIndex((i) => (i + 1) % options.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setIndex((i) => (i - 1 + options.length) % options.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        accept(options[index]!.name);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSuggest(null);
        return;
      }
    }
    onKeyDown?.(e);
  };

  const listId = useId();
  return (
    <div className="relative min-w-0 flex-1">
      <input
        {...rest}
        ref={(el) => {
          ownRef.current = el;
          if (typeof inputRef === 'function') inputRef(el);
          else if (inputRef && typeof inputRef === 'object') (inputRef as { current: HTMLInputElement | null }).current = el;
        }}
        value={value}
        spellCheck={false}
        autoComplete="off"
        role="combobox"
        aria-expanded={!!suggest && options.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-invalid={unknown.length > 0 || undefined}
        title={unknown.length > 0 ? `Not defined in the active environment, collection or globals: ${unknown.join(', ')}` : rest.title}
        onChange={(e) => {
          onChange(e.target.value);
          refresh(e.target);
        }}
        onClick={(e) => refresh(e.currentTarget)}
        onKeyDown={handleKey}
        onBlur={(e) => {
          setTimeout(() => setSuggest(null), 150);
          onBlur?.(e);
        }}
        className={cx(
          'w-full min-w-0 px-1.5 py-1 focus:border-focus focus:outline-none',
          unknown.length > 0 && 'underline decoration-error decoration-wavy underline-offset-4',
          className,
        )}
      />
      {suggest && options.length > 0 && (
        <ul id={listId} role="listbox" className="absolute top-full left-0 z-40 mt-0.5 max-h-64 min-w-64 overflow-auto rounded-[2px] border border-border bg-raised py-0.5 shadow-lg">
          {options.map((o, i) => (
            <li
              key={o.name}
              role="option"
              aria-selected={i === index}
              onMouseDown={(e) => {
                e.preventDefault();
                accept(o.name);
              }}
              className={cx('flex cursor-pointer items-baseline gap-2 px-2 py-0.5', i === index ? 'bg-selected text-selected-fg' : 'hover:bg-hover')}
            >
              <span className="mono">{o.name}</span>
              <span className="truncate text-[0.85em] opacity-75">{o.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
