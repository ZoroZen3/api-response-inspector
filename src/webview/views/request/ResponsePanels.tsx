// Secondary response tabs.

import { useMemo, useState, type ReactNode } from 'react';
import type { ApiResponse, DiffChange, DiffKind, ExecutionResult } from '../../../shared/models';
import type { RequestViewState } from '../../../shared/messages';
import { formatBytes, formatDuration, truncate } from '../../../shared/format';
import type { ParsedCookie } from '../../../response-inspector/cookies';
import { generateTypeScript, toPascalCase, type TypeGenOptions } from '../../../type-generator/typescript';
import { post } from '../../vscode';
import { CodeViewer } from '../../components/CodeViewer';
import { Sparkline, TimingWaterfall } from '../../components/Charts';
import { Badge, Button, Checkbox, EmptyState, Notice, Select, StatusBadge, TextInput, cx, formatDateTime, formatTime } from '../../components/ui';

function Panel({ children }: { children: ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-auto p-3 scroll-thin">{children}</div>;
}

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  return (
    <button type="button" className="px-1 text-[0.85em] text-muted opacity-0 group-hover:opacity-100 hover:text-fg focus:opacity-100" onClick={() => post({ type: 'copy', text })} aria-label={label}>
      Copy
    </button>
  );
}

export function HeadersPanel({ response }: { response: ApiResponse }) {
  const [filter, setFilter] = useState('');
  const q = filter.toLowerCase();
  const rows = response.headers.filter((h) => !q || h.name.toLowerCase().includes(q) || h.value.toLowerCase().includes(q));
  return (
    <Panel>
      <div className="mb-2 flex items-center gap-2">
        <TextInput value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter headers" aria-label="Filter headers" className="w-56" />
        <Button variant="ghost" onClick={() => post({ type: 'copy', text: response.headers.map((h) => `${h.name}: ${h.value}`).join('\n') })}>
          Copy all
        </Button>
      </div>
      <table className="w-full border-collapse" aria-label="Response headers">
        <tbody>
          {rows.map((h, i) => (
            <tr key={i} className="group border-b border-border align-top">
              <td className="mono w-[30%] py-1 pr-3 font-semibold break-all">{h.name}</td>
              <td className="mono py-1 break-all">{h.value}</td>
              <td className="w-12 text-right">
                <CopyButton text={h.value} label={`Copy ${h.name}`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {response.redirects.length > 0 && (
        <section className="mt-4">
          <h3 className="mb-1 font-semibold">Redirects</h3>
          <ol className="flex flex-col gap-1">
            {response.redirects.map((r, i) => (
              <li key={i} className="mono text-[0.9em]">
                <StatusBadge status={r.status} /> {r.method} {r.url} → {r.location}
                {r.strippedHeaders.length > 0 && <span className="ml-2 text-warning">removed on cross-origin hop: {r.strippedHeaders.join(', ')}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </Panel>
  );
}

export function CookiesPanel({ cookies }: { cookies: ParsedCookie[] }) {
  if (cookies.length === 0) return <EmptyState title="No cookies">The response did not set any cookies.</EmptyState>;
  return (
    <Panel>
      <table className="w-full border-collapse text-left" aria-label="Cookies">
        <thead>
          <tr className="border-b border-border text-[0.85em] text-muted">
            <th className="py-1 pr-3 font-normal">Name</th>
            <th className="py-1 pr-3 font-normal">Value</th>
            <th className="py-1 pr-3 font-normal">Domain</th>
            <th className="py-1 pr-3 font-normal">Path</th>
            <th className="py-1 pr-3 font-normal">Expires</th>
            <th className="py-1 font-normal">Flags</th>
          </tr>
        </thead>
        <tbody>
          {cookies.map((c, i) => (
            <tr key={i} className="border-b border-border align-top">
              <td className="mono py-1 pr-3 font-semibold">{c.name}</td>
              <td className="mono max-w-[24rem] py-1 pr-3 break-all">{truncate(c.value, 300)}</td>
              <td className="py-1 pr-3">{c.domain ?? <span className="text-muted">host only</span>}</td>
              <td className="py-1 pr-3">{c.path ?? '/'}</td>
              <td className="py-1 pr-3">{c.maxAge !== undefined ? `max-age ${c.maxAge}s` : (c.expires ?? <span className="text-muted">session</span>)}</td>
              <td className="py-1">
                <div className="flex flex-wrap gap-1">
                  {c.secure && <Badge tone="success">Secure</Badge>}
                  {c.httpOnly && <Badge tone="success">HttpOnly</Badge>}
                  {c.sameSite && <Badge tone="muted">SameSite={c.sameSite}</Badge>}
                  {c.partitioned && <Badge tone="muted">Partitioned</Badge>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

export function TimingPanel({ result, response }: { result: ExecutionResult; response: ApiResponse }) {
  const perf = result.performance;
  const samples = perf?.samples ?? [];
  const tls = response.tls;
  return (
    <Panel>
      <div className="flex max-w-3xl flex-col gap-5">
        <section>
          <h3 className="mb-2 font-semibold">Phases</h3>
          <TimingWaterfall timings={response.timings} />
          {response.timings.notes.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-[0.85em] text-muted">
              {response.timings.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </section>

        {perf && (
          <section>
            <h3 className="mb-2 font-semibold">Recent response times for this request</h3>
            {perf.stats && perf.stats.count > 1 ? (
              <>
                <dl className="mb-3 grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-3">
                  {(
                    [
                      ['Samples', String(perf.stats.count)],
                      ['Fastest', formatDuration(perf.stats.min)],
                      ['Median', formatDuration(perf.stats.median)],
                      ['95th percentile', formatDuration(perf.stats.p95)],
                      ['Slowest', formatDuration(perf.stats.max)],
                    ] as const
                  ).map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-[0.85em] text-muted">{k}</dt>
                      <dd className="font-semibold">{v}</dd>
                    </div>
                  ))}
                </dl>
                <Sparkline
                  label={`Response time of the last ${samples.length} requests`}
                  values={samples.map((s) => s.total)}
                  describe={(i) => {
                    const s = samples[i];
                    return s ? `${formatDateTime(s.timestamp)} · HTTP ${s.status}` : '';
                  }}
                />
                <p className="mt-1 text-[0.85em] text-muted">Oldest on the left. Hover or use the arrow keys for details. Each sample is listed in the History tab.</p>
              </>
            ) : (
              <p className="text-muted">Send the request a few more times to compare response times. Samples come from history.</p>
            )}
            {perf.warnings.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1">
                {perf.warnings.map((w, i) => (
                  <li key={i} className={w.level === 'warning' ? 'text-warning' : 'text-muted'}>
                    {w.level === 'warning' ? '⚠ ' : 'ℹ '}
                    {w.message}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section>
          <h3 className="mb-2 font-semibold">Connection</h3>
          <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted">Final URL</dt>
            <dd className="mono break-all">{response.url}</dd>
            <dt className="text-muted">Remote address</dt>
            <dd className="mono">{response.remoteAddress ?? <span className="text-muted">not available</span>}</dd>
            <dt className="text-muted">Protocol</dt>
            <dd>HTTP/{response.httpVersion}</dd>
            <dt className="text-muted">Header size</dt>
            <dd>{formatBytes(response.sizes.headers)}</dd>
            {tls && (
              <>
                <dt className="text-muted">TLS</dt>
                <dd>
                  {tls.protocol ?? '?'} · {tls.cipher ?? '?'}
                </dd>
                <dt className="text-muted">Certificate</dt>
                <dd>
                  {tls.verificationDisabled ? (
                    <span className="text-warning">⚠ not verified (verification turned off for this request){tls.authorizationError ? `: ${tls.authorizationError}` : ''}</span>
                  ) : tls.authorized ? (
                    <span className="text-success">✓ trusted</span>
                  ) : (
                    <span className="text-error">✕ {tls.authorizationError}</span>
                  )}
                </dd>
                {tls.subject && (
                  <>
                    <dt className="text-muted">Subject</dt>
                    <dd className="mono break-all">{tls.subject}</dd>
                  </>
                )}
                {tls.issuer && (
                  <>
                    <dt className="text-muted">Issuer</dt>
                    <dd className="mono break-all">{tls.issuer}</dd>
                  </>
                )}
                {tls.validTo && (
                  <>
                    <dt className="text-muted">Valid</dt>
                    <dd>
                      {tls.validFrom} – {tls.validTo}
                    </dd>
                  </>
                )}
                {tls.fingerprint256 && (
                  <>
                    <dt className="text-muted">SHA-256</dt>
                    <dd className="mono text-[0.85em] break-all">{tls.fingerprint256}</dd>
                  </>
                )}
              </>
            )}
          </dl>
        </section>
      </div>
    </Panel>
  );
}

export function TestsPanel({ result }: { result: ExecutionResult }) {
  const empty = result.assertions.length === 0 && result.scriptTests.length === 0 && result.extracted.length === 0 && result.scriptLogs.length === 0;
  if (empty) return <EmptyState title="No tests">Add assertions, variable extractions or a post-response script in the request’s Tests and Scripts tabs.</EmptyState>;
  return (
    <Panel>
      <div className="flex flex-col gap-5">
        {result.assertions.length > 0 && (
          <section>
            <h3 className="mb-1 font-semibold">Assertions</h3>
            <ul className="flex flex-col gap-1">
              {result.assertions.map((a) => (
                <li key={a.assertionId} className="flex gap-2">
                  <span className={a.passed ? 'text-success' : 'text-failed'} aria-label={a.passed ? 'passed' : 'failed'}>
                    {a.passed ? '✓' : '✕'}
                  </span>
                  <div>
                    <div className="mono">{a.label}</div>
                    {!a.passed && <div className="text-[0.9em] text-muted">{a.message}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {result.scriptTests.length > 0 && (
          <section>
            <h3 className="mb-1 font-semibold">Script tests</h3>
            <ul className="flex flex-col gap-1">
              {result.scriptTests.map((t, i) => (
                <li key={i} className="flex gap-2">
                  <span className={t.passed ? 'text-success' : 'text-failed'} aria-label={t.passed ? 'passed' : 'failed'}>
                    {t.passed ? '✓' : '✕'}
                  </span>
                  <div>
                    <div>{t.name}</div>
                    {t.message && <div className="text-[0.9em] text-muted">{t.message}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {result.extracted.length > 0 && (
          <section>
            <h3 className="mb-1 font-semibold">Extracted variables</h3>
            <table className="border-collapse" aria-label="Extracted variables">
              <tbody>
                {result.extracted.map((x, i) => (
                  <tr key={i}>
                    <td className="pr-2">{x.ok ? <span className="text-success">✓</span> : <span className="text-failed">✕</span>}</td>
                    <td className="mono pr-3">{`{{${x.variable}}}`}</td>
                    <td className="pr-3 text-muted">{x.scope === 'runtime' ? 'session' : x.scope}</td>
                    <td className="mono break-all">{x.ok ? x.preview : <span className="text-muted">{x.message}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {result.scriptLogs.length > 0 && (
          <section>
            <h3 className="mb-1 font-semibold">Script output</h3>
            <pre className="mono m-0 rounded-[2px] bg-code p-2 whitespace-pre-wrap">{result.scriptLogs.join('\n')}</pre>
          </section>
        )}
      </div>
    </Panel>
  );
}

export function ValidationPanel({ result, hasSchema }: { result: ExecutionResult; hasSchema: boolean }) {
  const v = result.validation;
  if (!v) {
    return (
      <EmptyState title={hasSchema ? 'Not validated' : 'No schema'}>
        {hasSchema ? 'This response was not validated (for example, it is not JSON).' : 'Attach a JSON Schema in the request’s Schema tab, or create the request from an OpenAPI spec, to validate responses.'}
      </EmptyState>
    );
  }
  return (
    <Panel>
      <div className="mb-3 flex items-center gap-2">
        {v.valid ? <span className="text-success">✓ Valid</span> : <span className="text-failed">✕ {v.issues.filter((i) => i.severity === 'error').length} problem(s)</span>}
        <span className="text-muted">
          against {v.source === 'openapi' ? 'the OpenAPI contract' : 'schema'} “{v.schemaName}”
        </span>
      </div>
      {v.note && <Notice tone="info">{v.note}</Notice>}
      {v.issues.length > 0 && (
        <table className="mt-2 w-full border-collapse text-left" aria-label="Validation issues">
          <thead>
            <tr className="border-b border-border text-[0.85em] text-muted">
              <th className="py-1 pr-3 font-normal">Path</th>
              <th className="py-1 pr-3 font-normal">Problem</th>
              <th className="py-1 font-normal">Rule</th>
            </tr>
          </thead>
          <tbody>
            {v.issues.map((issue, i) => (
              <tr key={i} className="group border-b border-border align-top">
                <td className="mono py-1 pr-3 break-all">
                  {issue.path} <CopyButton text={issue.path} label="Copy path" />
                </td>
                <td className={cx('py-1 pr-3', issue.severity === 'error' ? 'text-error' : 'text-warning')}>{issue.message}</td>
                <td className="mono py-1 text-muted">{issue.keyword}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

export function TypesPanel({ response, requestName }: { response: ApiResponse; requestName: string }) {
  const [options, setOptions] = useState<TypeGenOptions>({
    rootName: `${toPascalCase(requestName || 'Api') || 'Api'}Response`,
    declaration: 'interface',
    exported: true,
    readonly: false,
    enums: 'comment',
  });
  const generated = useMemo(() => {
    try {
      return { ok: true as const, ...generateTypeScript(JSON.parse(response.body.text ?? ''), { ...options, rootName: toPascalCase(options.rootName) || 'ApiResponse' }) };
    } catch (err) {
      return { ok: false as const, error: (err as Error).message };
    }
  }, [response.body.text, options]);

  if (!generated.ok) return <EmptyState title="Cannot generate types">The body is not valid JSON: {generated.error}</EmptyState>;
  const set = (patch: Partial<TypeGenOptions>) => setOptions((o) => ({ ...o, ...patch }));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-1.5">
        <label className="flex items-center gap-1.5">
          <span className="text-muted">Root</span>
          <TextInput value={options.rootName} onChange={(e) => set({ rootName: e.target.value })} className="w-40" aria-label="Root type name" />
        </label>
        <Select value={options.declaration} onChange={(e) => set({ declaration: e.target.value as 'interface' | 'type' })} aria-label="Declaration style">
          <option value="interface">interface</option>
          <option value="type">type</option>
        </Select>
        <Select value={options.enums} onChange={(e) => set({ enums: e.target.value as TypeGenOptions['enums'] })} aria-label="Enum suggestions">
          <option value="comment">Enum hints as comments</option>
          <option value="union">Enum hints as unions</option>
          <option value="off">No enum hints</option>
        </Select>
        <Checkbox checked={options.exported} onChange={(exported) => set({ exported })} label="export" />
        <Checkbox checked={options.readonly} onChange={(readonly) => set({ readonly })} label="readonly" />
        <div className="ml-auto flex gap-1">
          <Button variant="ghost" onClick={() => post({ type: 'copy', text: generated.code })}>
            Copy
          </Button>
          <Button variant="ghost" onClick={() => post({ type: 'openInEditor', content: generated.code, language: 'typescript' })}>
            Open in Editor
          </Button>
          <Button variant="ghost" onClick={() => post({ type: 'saveToFile', content: generated.code, defaultName: `${toPascalCase(options.rootName) || 'types'}.ts`, encoding: 'utf8' })}>
            Save…
          </Button>
        </div>
      </div>
      {generated.enumSuggestions.length > 0 && options.enums !== 'off' && (
        <div className="border-b border-border px-3 py-1 text-[0.85em] text-muted">
          Inferred from a single response: {generated.enumSuggestions.length} field(s) look like enums. Check them against the API documentation.
        </div>
      )}
      <div className="min-h-0 flex-1">
        <CodeViewer text={generated.code} language="javascript" />
      </div>
    </div>
  );
}

const KIND_LABELS: Record<DiffKind, string> = {
  added: 'Added',
  removed: 'Removed',
  changed: 'Changed',
  'type-changed': 'Type changed',
  'array-length': 'Array length',
};

export function DiffChangeList({ changes }: { changes: DiffChange[] }) {
  const [filter, setFilter] = useState<DiffKind | 'all'>('all');
  const shown = filter === 'all' ? changes : changes.filter((c) => c.kind === filter);
  const show = (v: unknown) => (v === undefined ? '' : truncate(JSON.stringify(v) ?? String(v), 200));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter changes">
        {(['all', 'added', 'removed', 'changed', 'type-changed', 'array-length'] as const).map((k) => {
          const n = k === 'all' ? changes.length : changes.filter((c) => c.kind === k).length;
          if (k !== 'all' && n === 0) return null;
          return (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={cx('rounded-full border px-2 text-[0.85em]', filter === k ? 'border-focus bg-inactive-selected' : 'border-border text-muted hover:text-fg')}>
              {k === 'all' ? 'All' : KIND_LABELS[k]} {n}
            </button>
          );
        })}
      </div>
      <table className="w-full border-collapse text-left" aria-label="Differences">
        <thead>
          <tr className="border-b border-border text-[0.85em] text-muted">
            <th className="py-1 pr-3 font-normal">Path</th>
            <th className="py-1 pr-3 font-normal">Change</th>
            <th className="py-1 pr-3 font-normal">Before</th>
            <th className="py-1 font-normal">After</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((c, i) => (
            <tr key={i} className="border-b border-border align-top">
              <td className="mono py-1 pr-3 break-all">{c.path}</td>
              <td className="py-1 pr-3 whitespace-nowrap">
                <span aria-hidden className={c.kind === 'added' ? 'text-success' : c.kind === 'removed' ? 'text-failed' : 'text-warning'}>
                  {c.kind === 'added' ? '+ ' : c.kind === 'removed' ? '− ' : '~ '}
                </span>
                {KIND_LABELS[c.kind]}
                {c.kind === 'type-changed' && (
                  <span className="text-muted">
                    {' '}
                    ({c.beforeType} → {c.afterType})
                  </span>
                )}
              </td>
              <td className="mono py-1 pr-3 break-all">{c.kind !== 'added' && <span className="bg-diff-remove">{show(c.before)}</span>}</td>
              <td className="mono py-1 break-all">{c.kind !== 'removed' && <span className="bg-diff-add">{show(c.after)}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DiffPanel({ result, state }: { result: ExecutionResult; state: RequestViewState }) {
  const bd = result.baselineDiff;
  const withBodies = state.history.filter((h) => h.hasBody && h.id !== result.historyId);
  const [historyId, setHistoryId] = useState('');
  const hasText = result.response?.body.text !== undefined;
  return (
    <Panel>
      <div className="flex flex-col gap-5">
        <section>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">Regression baseline</h3>
            <span className="text-muted">{state.baseline ? `Saved ${formatDateTime(state.baseline.timestamp)}` : 'No baseline saved'}</span>
            <div className="ml-auto flex gap-1">
              <Button onClick={() => post({ type: 'setBaseline' })} disabled={!hasText} title="Use this response as the expected result for later runs">
                {state.baseline ? 'Replace with This Response' : 'Save as Baseline'}
              </Button>
              {state.baseline && (
                <>
                  <Button onClick={() => post({ type: 'diffBaselineNative' })} disabled={!hasText}>
                    Side-by-Side
                  </Button>
                  <Button variant="danger" onClick={() => post({ type: 'clearBaseline' })}>
                    Remove
                  </Button>
                </>
              )}
            </div>
          </div>
          {bd ? (
            bd.result.identical ? (
              <Notice tone="success">The response body matches the baseline from {formatDateTime(bd.baselineTimestamp)}.</Notice>
            ) : (
              <>
                <p className="mb-2">
                  {bd.result.changes.length}
                  {bd.result.truncated ? '+' : ''} difference(s) compared with the baseline from {formatDateTime(bd.baselineTimestamp)}.
                </p>
                <DiffChangeList changes={bd.result.changes} />
              </>
            )
          ) : (
            <p className="text-muted">{state.baseline ? 'Send the request again to compare it with the baseline.' : 'Save a response as the baseline; later responses are compared with it automatically and the runner reports the differences.'}</p>
          )}
        </section>
        <section>
          <h3 className="mb-2 font-semibold">Compare with an earlier response</h3>
          {withBodies.length === 0 ? (
            <p className="text-muted">No earlier responses of this request have a stored body.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Select value={historyId} onChange={(e) => setHistoryId(e.target.value)} aria-label="Earlier response">
                <option value="">Choose a response…</option>
                {withBodies.map((h) => (
                  <option key={h.id} value={h.id}>
                    {formatDateTime(h.timestamp)} · {h.status ?? h.errorCode} · {formatDuration(h.durationMs)}
                  </option>
                ))}
              </Select>
              <Button disabled={!historyId || !hasText} onClick={() => post({ type: 'compareWithHistory', historyId })}>
                Compare
              </Button>
            </div>
          )}
        </section>
      </div>
    </Panel>
  );
}

export function HistoryPanel({ state }: { state: RequestViewState }) {
  if (state.history.length === 0) return <EmptyState title="No history">Responses to this request appear here after you send it.</EmptyState>;
  const hasCurrent = state.lastResult?.response?.body.text !== undefined;
  return (
    <Panel>
      <table className="w-full border-collapse text-left" aria-label="History of this request">
        <thead>
          <tr className="border-b border-border text-[0.85em] text-muted">
            <th className="py-1 pr-3 font-normal">When</th>
            <th className="py-1 pr-3 font-normal">Status</th>
            <th className="py-1 pr-3 font-normal">Time</th>
            <th className="py-1 font-normal" />
          </tr>
        </thead>
        <tbody>
          {state.history.map((h) => (
            <tr key={h.id} className={cx('border-b border-border', h.id === state.lastResult?.historyId && 'bg-inactive-selected')}>
              <td className="py-1 pr-3" title={formatDateTime(h.timestamp)}>
                {formatTime(h.timestamp)}
              </td>
              <td className="py-1 pr-3">{h.status !== undefined ? <StatusBadge status={h.status} /> : <span className="text-error">{h.errorCode}</span>}</td>
              <td className="py-1 pr-3 tabular-nums">{formatDuration(h.durationMs)}</td>
              <td className="py-1 text-right whitespace-nowrap">
                <Button variant="ghost" onClick={() => post({ type: 'loadHistoryResult', historyId: h.id })}>
                  Show
                </Button>
                {h.hasBody && (
                  <Button variant="ghost" disabled={!hasCurrent || h.id === state.lastResult?.historyId} onClick={() => post({ type: 'compareWithHistory', historyId: h.id })}>
                    Compare
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

export function RequestSummaryPanel({ result }: { result: ExecutionResult }) {
  const r = result.resolved;
  if (!r) return <EmptyState title="Not sent">The request failed before it was sent. See the error above.</EmptyState>;
  return (
    <Panel>
      <div className="flex flex-col gap-4">
        <div className="mono break-all">
          <span className="font-semibold">{r.method}</span> {r.url}
        </div>
        {r.insecureTls && <Notice tone="warning">TLS certificate verification was off for this request.</Notice>}
        <section>
          <h3 className="mb-1 font-semibold">Headers sent</h3>
          <p className="mb-1 text-[0.85em] text-muted">Sensitive values are shown as [REDACTED].</p>
          <table className="w-full border-collapse" aria-label="Request headers sent">
            <tbody>
              {r.headers.map((h, i) => (
                <tr key={i} className="border-b border-border align-top">
                  <td className="mono w-[30%] py-1 pr-3 font-semibold break-all">{h.name}</td>
                  <td className="mono py-1 break-all">{h.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        {r.bodyPreview !== undefined && (
          <section>
            <h3 className="mb-1 font-semibold">Body sent</h3>
            <pre className="mono m-0 max-h-80 overflow-auto rounded-[2px] bg-code p-2 whitespace-pre-wrap">{r.bodyPreview}</pre>
          </section>
        )}
      </div>
    </Panel>
  );
}
