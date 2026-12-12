// Breaking-change report between two OpenAPI versions.

import { useMemo, useState } from 'react';
import type { BreakingInit, CommonOutbound } from '../../shared/messages';
import { post, useHostMessages } from '../vscode';
import { Button, Notice, cx, pushToast } from '../components/ui';

type Severity = BreakingInit['changes'][number]['severity'];
const ORDER: Severity[] = ['breaking', 'warning', 'info'];
const LABEL: Record<Severity, string> = { breaking: 'Breaking', warning: 'Warning', info: 'Info' };
const ICON: Record<Severity, string> = { breaking: '✕', warning: '⚠', info: 'ℹ' };
const TONE: Record<Severity, string> = { breaking: 'text-failed', warning: 'text-warning', info: 'text-info' };

export function reportAsMarkdown(init: BreakingInit): string {
  const lines = [`# API changes: ${init.oldName} → ${init.newName}`, ''];
  for (const sev of ORDER) {
    const list = init.changes.filter((c) => c.severity === sev);
    if (list.length === 0) continue;
    lines.push(`## ${LABEL[sev]} (${list.length})`, '');
    for (const c of list) lines.push(`- **${c.operation}** ${c.location ? `\`${c.location}\` ` : ''}${c.message}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function BreakingView({ init }: { init: BreakingInit }) {
  useHostMessages<CommonOutbound>((msg) => {
    if (msg.type === 'notify') pushToast(msg.level, msg.message);
  });
  const [visible, setVisible] = useState<Set<Severity>>(new Set(['breaking', 'warning']));
  const counts = useMemo(() => Object.fromEntries(ORDER.map((s) => [s, init.changes.filter((c) => c.severity === s).length])) as Record<Severity, number>, [init]);
  const groups = useMemo(() => {
    const map = new Map<string, BreakingInit['changes']>();
    for (const c of init.changes) {
      if (!visible.has(c.severity)) continue;
      const list = map.get(c.operation) ?? [];
      list.push(c);
      map.set(c.operation, list);
    }
    return [...map];
  }, [init, visible]);

  return (
    <div className="h-full overflow-auto p-5 scroll-thin">
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="text-[1.15em] font-semibold">
            {init.oldName} → {init.newName}
          </h1>
          <div className="ml-auto flex gap-1">
            <Button onClick={() => post({ type: 'copy', text: reportAsMarkdown(init) })}>Copy as Markdown</Button>
            <Button onClick={() => post({ type: 'saveToFile', content: reportAsMarkdown(init), defaultName: 'api-changes.md', encoding: 'utf8' })}>Save…</Button>
          </div>
        </header>
        {counts.breaking === 0 ? (
          <Notice tone="success">No breaking changes found. Existing clients should keep working.</Notice>
        ) : (
          <Notice tone="error">
            {counts.breaking} breaking change(s) may break existing clients.
          </Notice>
        )}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show severities">
          {ORDER.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={visible.has(s)}
              onClick={() =>
                setVisible((prev) => {
                  const next = new Set(prev);
                  if (next.has(s)) next.delete(s);
                  else next.add(s);
                  return next;
                })
              }
              className={cx('rounded-full border px-3 py-0.5', visible.has(s) ? 'border-focus bg-inactive-selected' : 'border-border text-muted')}
            >
              <span className={TONE[s]}>{ICON[s]}</span> {LABEL[s]} {counts[s]}
            </button>
          ))}
        </div>
        {groups.length === 0 ? (
          <p className="text-muted">{init.changes.length === 0 ? 'The two versions are equivalent for clients.' : 'No changes for the selected severities.'}</p>
        ) : (
          groups.map(([operation, list]) => (
            <section key={operation} className="rounded-[2px] border border-border">
              <h2 className="mono border-b border-border bg-code px-3 py-1 font-semibold">{operation}</h2>
              <ul className="flex flex-col">
                {list.map((c, i) => (
                  <li key={i} className="flex gap-2 border-b border-border px-3 py-1 last:border-0">
                    <span className={TONE[c.severity]} aria-label={LABEL[c.severity]}>
                      {ICON[c.severity]}
                    </span>
                    <div className="min-w-0">
                      <div>{c.message}</div>
                      {c.location && <div className="mono text-[0.85em] break-all text-muted">{c.location}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
