// Health monitor dashboard.

import { useEffect, useState } from 'react';
import type { MonitorOutbound, MonitorView as MonitorInfo } from '../../shared/messages';
import { formatDuration } from '../../shared/format';
import { computeStats } from '../../performance/analyze';
import { post, useHostMessages } from '../vscode';
import { Sparkline } from '../components/Charts';
import { Button, EmptyState, cx, formatDateTime, formatTime, pushToast } from '../components/ui';

const HEALTH: Record<MonitorInfo['health'], { icon: string; label: string; tone: string }> = {
  up: { icon: '✓', label: 'Up', tone: 'text-success' },
  degraded: { icon: '⚠', label: 'Slow', tone: 'text-warning' },
  down: { icon: '✕', label: 'Down', tone: 'text-failed' },
  unknown: { icon: '○', label: 'No checks yet', tone: 'text-muted' },
};

export function MonitorDashboard({ initial }: { initial: MonitorInfo[] }) {
  const [monitors, setMonitors] = useState(initial);
  const [now, setNow] = useState(Date.now());
  useHostMessages<MonitorOutbound>((msg) => {
    if (msg.type === 'monitors') setMonitors(msg.monitors);
    else if (msg.type === 'notify') pushToast(msg.level, msg.message);
  });
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  if (monitors.length === 0) {
    return (
      <EmptyState title="No monitors">
        Right-click a saved request in the Collections view and choose “Create Health Monitor…”.
      </EmptyState>
    );
  }
  return (
    <div className="h-full overflow-auto p-4 scroll-thin">
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <header className="flex items-baseline gap-3">
          <h1 className="text-[1.15em] font-semibold">Health monitors</h1>
          <span className="text-[0.9em] text-muted">Checks run while VS Code is open. Results are kept in memory for this session.</span>
        </header>
        {monitors.map((m) => (
          <MonitorCard key={m.definition.id} m={m} now={now} />
        ))}
      </div>
    </div>
  );
}

function MonitorCard({ m, now }: { m: MonitorInfo; now: number }) {
  const h = HEALTH[m.health];
  const checks = m.checks.slice(-60);
  const durations = m.checks.filter((c) => c.ok && c.durationMs !== undefined).map((c) => c.durationMs!);
  const stats = computeStats(durations);
  const uptime = m.checks.length ? (m.checks.filter((c) => c.ok).length / m.checks.length) * 100 : null;
  const failures = checks.filter((c) => !c.ok).length;
  const last = m.checks[m.checks.length - 1];
  const next = m.nextRunAt ? Math.max(0, Math.round((m.nextRunAt - now) / 1000)) : null;

  return (
    <section className="rounded-[2px] border border-border" aria-label={`Monitor ${m.definition.name}`}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-2">
        <span className={cx('font-semibold', h.tone)}>
          {h.icon} {h.label}
        </span>
        <span className="font-semibold">{m.definition.name}</span>
        <button type="button" className="text-[0.9em] text-link hover:underline" onClick={() => post({ type: 'openRequest', collectionId: m.definition.collectionId, requestId: m.definition.requestId })}>
          {m.collectionName} / {m.requestName}
        </button>
        <span className="text-[0.9em] text-muted">
          every {m.definition.intervalSeconds}s · slow above {formatDuration(m.definition.degradedThresholdMs)}
          {m.running ? (next !== null ? ` · next check in ${next}s` : ' · checking…') : ' · stopped'}
        </span>
        <div className="ml-auto flex gap-1">
          {m.running ? (
            <Button onClick={() => post({ type: 'stopMonitor', id: m.definition.id })}>Stop</Button>
          ) : (
            <Button variant="primary" onClick={() => post({ type: 'startMonitor', id: m.definition.id })}>
              Start
            </Button>
          )}
          <Button variant="danger" onClick={() => post({ type: 'deleteMonitor', id: m.definition.id })}>
            Delete
          </Button>
        </div>
      </div>
      <div className="grid gap-4 p-3 md:grid-cols-[14rem_1fr]">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 self-start">
          <div>
            <dt className="text-[0.85em] text-muted">Uptime</dt>
            <dd className="font-semibold">{uptime === null ? '—' : `${uptime.toFixed(uptime === 100 ? 0 : 1)}%`}</dd>
          </div>
          <div>
            <dt className="text-[0.85em] text-muted">Checks</dt>
            <dd className="font-semibold">{m.checks.length}</dd>
          </div>
          <div>
            <dt className="text-[0.85em] text-muted">Median</dt>
            <dd className="font-semibold">{stats ? formatDuration(stats.median) : '—'}</dd>
          </div>
          <div>
            <dt className="text-[0.85em] text-muted">95th pct.</dt>
            <dd className="font-semibold">{stats ? formatDuration(stats.p95) : '—'}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[0.85em] text-muted">Last check</dt>
            <dd>
              {last ? (
                <>
                  {formatTime(last.timestamp)} · {last.ok ? `HTTP ${last.status ?? '?'} in ${formatDuration(last.durationMs)}` : <span className="text-failed">{last.error ?? `HTTP ${last.status ?? '?'}`}{last.failedAssertions ? ` · ${last.failedAssertions} failed test(s)` : ''}</span>}
                </>
              ) : (
                '—'
              )}
            </dd>
          </div>
        </dl>
        <div className="min-w-0">
          <div className="mb-1 flex items-baseline gap-2 text-[0.85em] text-muted">
            <span>Response time, last {checks.length} check(s)</span>
            {failures > 0 && (
              <span className="text-failed">
                ✕ {failures} failed (marked at the top)
              </span>
            )}
          </div>
          {checks.length > 0 ? (
            <Sparkline
              label={`Response times for ${m.definition.name}`}
              values={checks.map((c) => (c.durationMs !== undefined ? c.durationMs : null))}
              failed={(i) => !checks[i]?.ok}
              threshold={{ value: m.definition.degradedThresholdMs, label: 'slow' }}
              describe={(i) => {
                const c = checks[i];
                if (!c) return '';
                return `${formatDateTime(c.timestamp)} · ${c.ok ? `HTTP ${c.status ?? '?'}` : `failed: ${c.error ?? `HTTP ${c.status ?? '?'}`}`}`;
              }}
            />
          ) : (
            <p className="text-muted">{m.running ? 'Waiting for the first check…' : 'Start the monitor to collect checks.'}</p>
          )}
          {m.checks.some((c) => !c.ok) && (
            <details className="mt-2">
              <summary className="cursor-pointer text-[0.9em] text-muted">Recent failures</summary>
              <ul className="mt-1 flex flex-col gap-0.5 text-[0.9em]">
                {m.checks
                  .filter((c) => !c.ok)
                  .slice(-10)
                  .reverse()
                  .map((c, i) => (
                    <li key={i}>
                      <span className="text-muted">{formatDateTime(c.timestamp)}</span> {c.error ?? `HTTP ${c.status ?? '?'}`}
                      {c.failedAssertions ? ` · ${c.failedAssertions} failed test(s)` : ''}
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    </section>
  );
}
