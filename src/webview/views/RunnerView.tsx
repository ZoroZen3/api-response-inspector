// Collection runner: batch execution with iterations, results and export.

import { Fragment, useMemo, useState } from 'react';
import type { RunItemResult, RunOptions, RunSummary } from '../../shared/models';
import type { RunnerInit, RunnerOutbound } from '../../shared/messages';
import { formatDuration } from '../../shared/format';
import { post, useHostMessages } from '../vscode';
import { Button, Checkbox, Field, MethodBadge, Notice, Spinner, StatusBadge, TextInput, cx, pushToast } from '../components/ui';

export function RunnerView({ init }: { init: RunnerInit }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(init.requests.map((r) => r.id)));
  const [options, setOptions] = useState<RunOptions>(init.options);
  const [running, setRunning] = useState(false);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [onlyFailed, setOnlyFailed] = useState(false);

  useHostMessages<RunnerOutbound>((msg) => {
    if (msg.type === 'runProgress') setSummary(msg.summary);
    else if (msg.type === 'runState') setRunning(msg.running);
    else if (msg.type === 'notify') pushToast(msg.level, msg.message);
  });

  const total = selected.size * options.iterations;
  const done = summary?.items.length ?? 0;
  const items = useMemo(() => (summary ? (onlyFailed ? summary.items.filter((i) => !i.passed) : summary.items) : []), [summary, onlyFailed]);
  const set = (patch: Partial<RunOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const allSelected = selected.size === init.requests.length;

  const start = () => {
    setExpanded(new Set());
    setSummary(null);
    post({ type: 'startRun', options, requestIds: init.requests.filter((r) => selected.has(r.id)).map((r) => r.id) });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2">
        <h1 className="text-[1.1em] font-semibold">Run: {init.name}</h1>
        <span className="text-muted">Environment: {init.environmentName ?? 'none'}</span>
        <div className="ml-auto flex items-center gap-2">
          {running ? (
            <Button onClick={() => post({ type: 'cancelRun' })}>
              <Spinner /> Stop
            </Button>
          ) : (
            <Button variant="primary" onClick={start} disabled={selected.size === 0}>
              Run {selected.size} request{selected.size === 1 ? '' : 's'}
              {options.iterations > 1 ? ` × ${options.iterations}` : ''}
            </Button>
          )}
          <Button onClick={() => post({ type: 'exportRunReport' })} disabled={!summary || running}>
            HTML Report…
          </Button>
          <Button onClick={() => post({ type: 'exportRunJson' })} disabled={!summary || running}>
            JSON…
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-80 shrink-0 flex-col gap-4 overflow-auto border-r border-border p-3 scroll-thin">
          <section className="flex flex-col gap-3">
            <Field label="Iterations">
              <TextInput type="number" min={1} max={1000} value={options.iterations} disabled={running} onChange={(e) => set({ iterations: Math.min(1000, Math.max(1, Math.floor(Number(e.target.value) || 1))) })} className="w-24" />
            </Field>
            <Field label="Delay between requests (ms)">
              <TextInput type="number" min={0} max={600000} value={options.delayMs} disabled={running} onChange={(e) => set({ delayMs: Math.min(600000, Math.max(0, Math.floor(Number(e.target.value) || 0))) })} className="w-28" />
            </Field>
            <Checkbox checked={options.stopOnFailure} disabled={running} onChange={(stopOnFailure) => set({ stopOnFailure })} label="Stop at the first failure" />
            <Checkbox checked={options.persistVariables} disabled={running} onChange={(persistVariables) => set({ persistVariables })} label="Save extracted variables to the environment" />
            {!options.persistVariables && <span className="text-[0.85em] text-muted">Extracted variables are still passed between requests during the run.</span>}
          </section>
          <section>
            <div className="mb-1 flex items-center gap-2">
              <h2 className="font-semibold">Requests</h2>
              <button type="button" className="ml-auto text-[0.85em] text-link disabled:opacity-50" disabled={running} onClick={() => setSelected(allSelected ? new Set() : new Set(init.requests.map((r) => r.id)))}>
                {allSelected ? 'Select none' : 'Select all'}
              </button>
            </div>
            <ul className="flex flex-col">
              {init.requests.map((r) => (
                <li key={r.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-[2px] px-1 py-0.5 hover:bg-hover">
                    <input
                      type="checkbox"
                      disabled={running}
                      checked={selected.has(r.id)}
                      onChange={(e) =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(r.id);
                          else next.delete(r.id);
                          return next;
                        })
                      }
                    />
                    <MethodBadge method={r.method} />
                    <span className="min-w-0 flex-1 truncate" title={`${r.path ? `${r.path} / ` : ''}${r.name}\n${r.url}`}>
                      {r.name}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
          <p className="text-[0.85em] text-muted">Requests run one at a time in this order. Scripts that are not approved yet ask for approval once.</p>
        </aside>
        <main className="flex min-w-0 flex-1 flex-col">
          {summary ? (
            <>
              <div className="flex flex-wrap items-center gap-4 border-b border-border px-4 py-2">
                <span>
                  <span className="text-success">✓ {summary.passed} passed</span>
                </span>
                <span>
                  <span className={summary.failed ? 'text-failed' : 'text-muted'}>✕ {summary.failed} failed</span>
                </span>
                <span className="text-muted">
                  {done} of {summary.total || total}
                  {summary.finishedAt ? ` · ${formatDuration(summary.finishedAt - summary.startedAt)}` : ''}
                </span>
                {summary.cancelled && <span className="text-warning">Stopped</span>}
                <Checkbox checked={onlyFailed} onChange={setOnlyFailed} label="Only failures" />
                <div className="h-1.5 min-w-32 flex-1 overflow-hidden rounded-full bg-code" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={summary.total || total} aria-label="Run progress">
                  <div className="h-full bg-chart transition-[width]" style={{ width: `${((done / Math.max(1, summary.total || total)) * 100).toFixed(1)}%` }} />
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-auto scroll-thin">
                <table className="w-full border-collapse text-left" aria-label="Run results">
                  <thead className="sticky top-0 bg-bg">
                    <tr className="border-b border-border text-[0.85em] text-muted">
                      <th className="w-8 py-1 pl-4 font-normal" />
                      {summary.options.iterations > 1 && <th className="w-12 py-1 font-normal">#</th>}
                      <th className="py-1 font-normal">Request</th>
                      <th className="w-28 py-1 font-normal">Status</th>
                      <th className="w-24 py-1 font-normal">Time</th>
                      <th className="w-24 py-1 pr-4 font-normal">Tests</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => (
                      <ResultRow
                        key={item.index}
                        item={item}
                        showIteration={summary.options.iterations > 1}
                        open={expanded.has(item.index)}
                        onToggle={() =>
                          setExpanded((prev) => {
                            const next = new Set(prev);
                            if (next.has(item.index)) next.delete(item.index);
                            else next.add(item.index);
                            return next;
                          })
                        }
                      />
                    ))}
                  </tbody>
                </table>
                {running && (
                  <div className="flex items-center gap-2 px-4 py-2 text-muted">
                    <Spinner /> Running…
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-muted">
              {running ? (
                <span className="flex items-center gap-2">
                  <Spinner /> Starting…
                </span>
              ) : (
                <div className="flex max-w-md flex-col gap-3 text-center">
                  <span>Choose requests and options, then press Run.</span>
                  <Notice tone="info">Each request’s assertions, script tests, schema validation and baseline comparison decide whether it passes.</Notice>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

function ResultRow({ item, showIteration, open, onToggle }: { item: RunItemResult; showIteration: boolean; open: boolean; onToggle: () => void }) {
  const tests = item.assertions.length + item.scriptTests.length;
  const passedTests = item.assertions.filter((a) => a.passed).length + item.scriptTests.filter((t) => t.passed).length;
  const hasDetails = tests > 0 || !!item.error || !!item.validation;
  return (
    <Fragment>
      <tr className={cx('border-b border-border', hasDetails && 'cursor-pointer hover:bg-hover')} onClick={hasDetails ? onToggle : undefined}>
        <td className="py-1 pl-4">
          <span className={item.passed ? 'text-success' : 'text-failed'} aria-label={item.passed ? 'passed' : 'failed'}>
            {item.passed ? '✓' : '✕'}
          </span>
        </td>
        {showIteration && <td className="py-1 text-muted">{item.iteration + 1}</td>}
        <td className="py-1">
          <div className="flex items-center gap-2">
            <MethodBadge method={item.method} />
            <button
              type="button"
              className="truncate text-left hover:underline"
              onClick={(e) => {
                e.stopPropagation();
                post({ type: 'openRequest', requestId: item.requestId });
              }}
              title="Open request"
            >
              {item.name}
            </button>
            {hasDetails && (
              <button type="button" aria-expanded={open} aria-label="Show details" className="text-muted" onClick={(e) => { e.stopPropagation(); onToggle(); }}>
                {open ? '▾' : '▸'}
              </button>
            )}
          </div>
          <div className="mono truncate text-[0.85em] text-muted" title={item.url}>
            {item.url}
          </div>
        </td>
        <td className="py-1">{item.status !== undefined ? <StatusBadge status={item.status} /> : <span className="text-error">error</span>}</td>
        <td className="py-1 tabular-nums">{formatDuration(item.durationMs)}</td>
        <td className="py-1 pr-4">{tests ? `${passedTests}/${tests}` : <span className="text-muted">—</span>}</td>
      </tr>
      {open && (
        <tr className="border-b border-border bg-code">
          <td />
          <td colSpan={showIteration ? 5 : 4} className="py-2 pr-4">
            {item.error && <div className="mb-1 text-error">{item.error}</div>}
            <ul className="flex flex-col gap-0.5">
              {item.assertions.map((a) => (
                <li key={a.assertionId}>
                  <span className={a.passed ? 'text-success' : 'text-failed'}>{a.passed ? '✓' : '✕'}</span> <span className="mono">{a.label}</span>
                  {!a.passed && <span className="text-muted"> — {a.message}</span>}
                </li>
              ))}
              {item.scriptTests.map((t, i) => (
                <li key={i}>
                  <span className={t.passed ? 'text-success' : 'text-failed'}>{t.passed ? '✓' : '✕'}</span> {t.name}
                  {t.message && <span className="text-muted"> — {t.message}</span>}
                </li>
              ))}
              {item.validation && !item.validation.valid && (
                <li>
                  <span className="text-failed">✕</span> {item.validation.issues.length} validation problem(s) against “{item.validation.schemaName}”, first: <span className="mono">{item.validation.issues[0]?.path}</span> {item.validation.issues[0]?.message}
                </li>
              )}
            </ul>
          </td>
        </tr>
      )}
    </Fragment>
  );
}
