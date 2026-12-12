// Dropdown menu button with keyboard navigation.

import { useEffect, useRef, useState } from 'react';
import { cx } from './ui';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  title?: string;
}

export function Menu({ label, items, buttonLabel = '⋯' }: { label: string; items: MenuItem[]; buttonLabel?: string }) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  useEffect(() => {
    if (open) itemRefs.current[index]?.focus();
  }, [open, index]);

  const enabledIdx = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
  const step = (delta: number) => {
    const pos = enabledIdx.indexOf(index);
    const next = enabledIdx[(pos + delta + enabledIdx.length) % enabledIdx.length];
    if (next !== undefined) setIndex(next);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => {
          setIndex(enabledIdx[0] ?? 0);
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIndex(enabledIdx[0] ?? 0);
            setOpen(true);
          }
        }}
        className="rounded-[2px] px-2 py-1 text-fg hover:bg-hover"
      >
        {buttonLabel}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="absolute top-full right-0 z-40 mt-1 min-w-52 rounded-[2px] border border-border bg-raised py-1 shadow-lg"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') step(1);
            else if (e.key === 'ArrowUp') step(-1);
            else if (e.key === 'Escape' || e.key === 'Tab') {
              setOpen(false);
              buttonRef.current?.focus();
            } else return;
            e.preventDefault();
          }}
        >
          {items.map((item, i) => (
            <button
              key={item.label}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              role="menuitem"
              type="button"
              disabled={item.disabled}
              title={item.title}
              tabIndex={i === index ? 0 : -1}
              onClick={() => {
                setOpen(false);
                buttonRef.current?.focus();
                item.onSelect();
              }}
              className={cx('block w-full px-3 py-1 text-left disabled:opacity-45', 'hover:bg-selected hover:text-selected-fg focus:bg-selected focus:text-selected-fg focus:outline-none')}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
