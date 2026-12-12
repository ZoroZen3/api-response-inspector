// Small presentational building blocks shared by all views.

import { useEffect, useRef, useSyncExternalStore, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type SelectHTMLAttributes } from 'react';
import { statusClass } from '../../shared/format';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({ variant = 'secondary', className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const styles: Record<ButtonVariant, string> = {
    primary: 'bg-btn text-btn-fg hover:bg-btn-hover',
    secondary: 'bg-btn2 text-btn2-fg hover:bg-btn2-hover',
    ghost: 'bg-transparent text-fg hover:bg-hover',
    danger: 'bg-transparent text-error hover:bg-hover',
  };
  return (
    <button
      type="button"
      className={cx('inline-flex items-center gap-1 rounded-[2px] px-2.5 py-1 text-[0.95em] leading-5 whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50', styles[variant], className)}
      {...rest}
    >
      {children}
    </button>
  );
}

export type Tone = 'default' | 'success' | 'warning' | 'error' | 'info' | 'muted';

const TONE_TEXT: Record<Tone, string> = {
  default: 'text-fg',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
  info: 'text-info',
  muted: 'text-muted',
};

export function Badge({ children, tone = 'default', title }: { children: ReactNode; tone?: Tone; title?: string }) {
  if (tone === 'default') {
    return (
      <span title={title} className="inline-flex min-w-4 items-center justify-center rounded-full bg-badge px-1.5 text-[0.8em] leading-4 text-badge-fg">
        {children}
      </span>
    );
  }
  return (
    <span title={title} className={cx('inline-flex items-center rounded-full border border-current px-1.5 text-[0.8em] leading-4', TONE_TEXT[tone])}>
      {children}
    </span>
  );
}

const METHOD_CLASS: Record<string, string> = {
  GET: 'text-m-get',
  POST: 'text-m-post',
  PUT: 'text-m-put',
  PATCH: 'text-m-patch',
  DELETE: 'text-m-delete',
};

export function methodClass(method: string): string {
  return METHOD_CLASS[method] ?? 'text-m-other';
}

export function MethodBadge({ method }: { method: string }) {
  return <span className={cx('mono inline-block min-w-[4.2em] font-semibold', methodClass(method))}>{method}</span>;
}

export function statusTone(status: number | undefined): Tone {
  switch (statusClass(status)) {
    case 'success':
      return 'success';
    case 'redirect':
    case 'info':
      return 'info';
    case 'client-error':
      return 'warning';
    case 'server-error':
      return 'error';
    default:
      return 'muted';
  }
}

export function StatusBadge({ status, text }: { status: number; text?: string }) {
  const tone = statusTone(status);
  return (
    <span className={cx('mono rounded-[2px] border border-current px-1.5 font-semibold', TONE_TEXT[tone])}>
      {status}
      {text ? ` ${text}` : ''}
    </span>
  );
}

export interface TabDef<T extends string> {
  id: T;
  label: string;
  badge?: ReactNode;
  badgeTone?: Tone;
  disabled?: boolean;
  title?: string;
}

/** Accessible tab strip with arrow-key navigation. */
export function Tabs<T extends string>({ tabs, active, onChange, label, small }: { tabs: Array<TabDef<T>>; active: T; onChange: (id: T) => void; label: string; small?: boolean }) {
  const refs = useRef(new Map<T, HTMLButtonElement>());
  const enabled = tabs.filter((t) => !t.disabled);
  const move = (delta: number | 'home' | 'end') => {
    const idx = enabled.findIndex((t) => t.id === active);
    const next = delta === 'home' ? enabled[0] : delta === 'end' ? enabled[enabled.length - 1] : enabled[(idx + delta + enabled.length) % enabled.length];
    if (next) {
      onChange(next.id);
      refs.current.get(next.id)?.focus();
    }
  };
  return (
    <div role="tablist" aria-label={label} className="flex shrink-0 items-end gap-0.5 overflow-x-auto border-b border-border scroll-thin">
      {tabs.map((t) => {
        const selected = t.id === active;
        return (
          <button
            key={t.id}
            ref={(el) => {
              if (el) refs.current.set(t.id, el);
              else refs.current.delete(t.id);
            }}
            role="tab"
            type="button"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={t.disabled}
            title={t.title}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') move(1);
              else if (e.key === 'ArrowLeft') move(-1);
              else if (e.key === 'Home') move('home');
              else if (e.key === 'End') move('end');
              else return;
              e.preventDefault();
            }}
            className={cx(
              'flex items-center gap-1.5 border-b-2 whitespace-nowrap disabled:opacity-40',
              small ? 'px-2 py-1 text-[0.92em]' : 'px-3 py-1.5',
              selected ? 'border-tab-active text-fg' : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {t.label}
            {t.badge !== undefined && t.badge !== null && t.badge !== '' && <Badge tone={t.badgeTone ?? 'default'}>{t.badge}</Badge>}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 p-6 text-center text-muted">
      <div className="text-fg">{title}</div>
      {children && <div className="max-w-md text-[0.95em]">{children}</div>}
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warning' | 'error' | 'success'; children: ReactNode }) {
  const border: Record<string, string> = {
    info: 'border-info',
    warning: 'border-warning',
    error: 'border-error',
    success: 'border-success',
  };
  const icon: Record<string, string> = { info: 'ℹ', warning: '⚠', error: '✕', success: '✓' };
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-2 border-l-2 bg-code px-3 py-2', border[tone])}>
      <span aria-hidden className={TONE_TEXT[tone === 'success' ? 'success' : tone]}>
        {icon[tone]}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span role="status" aria-label={label} className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-muted border-t-transparent" />
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[0.9em] text-muted">{label}</span>
      {children}
      {hint && <span className="text-[0.85em] text-muted">{hint}</span>}
    </label>
  );
}

export function TextInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx('min-w-0 px-1.5 py-1 focus:border-focus focus:outline-none', className)} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx('px-1 py-1 focus:border-focus focus:outline-none', className)} {...rest}>
      {children}
    </select>
  );
}

export function Checkbox({ checked, onChange, label, title, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; title?: string; disabled?: boolean }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5" title={title}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={typeof label === 'string' ? label : title} />
      {label}
    </label>
  );
}

// --- Toasts ------------------------------------------------------------------------

export interface Toast {
  id: number;
  level: 'info' | 'warning' | 'error';
  message: string;
}

let toasts: Toast[] = [];
let nextToastId = 1;
const toastListeners = new Set<() => void>();
const emitToasts = () => toastListeners.forEach((l) => l());

export function pushToast(level: Toast['level'], message: string): void {
  const toast = { id: nextToastId++, level, message };
  toasts = [...toasts.slice(-3), toast];
  emitToasts();
  setTimeout(() => dismissToast(toast.id), level === 'error' ? 10000 : 5000);
}

export function dismissToast(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  emitToasts();
}

export function ToastHost() {
  const list = useSyncExternalStore(
    (cb) => {
      toastListeners.add(cb);
      return () => toastListeners.delete(cb);
    },
    () => toasts,
  );
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-3 bottom-3 z-50 flex max-w-[min(32rem,90vw)] flex-col gap-2">
      {list.map((t) => (
        <div key={t.id} className="pointer-events-auto flex items-start gap-2 rounded border border-border bg-raised px-3 py-2 shadow-lg">
          <span aria-hidden className={t.level === 'error' ? 'text-error' : t.level === 'warning' ? 'text-warning' : 'text-info'}>
            {t.level === 'error' ? '✕' : t.level === 'warning' ? '⚠' : 'ℹ'}
          </span>
          <span className="min-w-0 flex-1 break-words">{t.message}</span>
          <button type="button" aria-label="Dismiss" className="text-muted hover:text-fg" onClick={() => dismissToast(t.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

/** Calls `fn` on a global keyboard shortcut while the component is mounted. */
export function useShortcut(match: (e: KeyboardEvent) => boolean, fn: (e: KeyboardEvent) => void): void {
  const ref = useRef({ match, fn });
  ref.current = { match, fn };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (ref.current.match(e)) {
        e.preventDefault();
        ref.current.fn(e);
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
}

export const isMod = (e: KeyboardEvent | ReactKeyboardEvent) => e.ctrlKey || e.metaKey;

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
