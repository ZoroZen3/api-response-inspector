// Response inspector: status line and result tabs.

import { useMemo, useState } from 'react';
import type { ExecutionResult } from '../../../shared/models';
import type { RequestViewState } from '../../../shared/messages';
import { formatBytes, formatDuration } from '../../../shared/format';
import { cookiesFromHeaders } from '../../../response-inspector/cookies';
import { languageForContentType } from '../../lib/highlight';
import { post } from '../../vscode';
import { Button, EmptyState, Notice, Spinner, StatusBadge, Tabs, type TabDef } from '../../components/ui';
import { ResponseBody } from './ResponseBody';
import { CookiesPanel, DiffPanel, HeadersPanel, HistoryPanel, RequestSummaryPanel, TestsPanel, TimingPanel, TypesPanel, ValidationPanel } from './ResponsePanels';

type Tab = 'body' | 'headers' | 'cookies' | 'timing' | 'tests' | 'validation' | 'types' | 'diff' | 'history' | 'request';

const EXTENSIONS: Record<string, string> = { json: 'json', html: 'html', xml: 'xml', javascript: 'js', text: 'txt' };

export function ResponsePane({ state, sending, onCancel, onSend }: { state: RequestViewState; sending: boolean; onCancel: () => void; onSend: () => void }) {
  const result = state.lastResult;
  const [tab, setTab] = useState<Tab>('body');

  if (!result) {
    return sending ? (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted">
        <div className="flex items-center gap-2">
          <Spinner /> Sending request…
        </div>
        <Button onClick={onCancel}>Cancel (Esc)</Button>
      </div>
    ) : (
      <EmptyState title="No response yet">
        <div className="flex flex-col items-center gap-2">
          <span>
            Press <kbd>Ctrl</kbd>+<kbd>Enter</kbd> or <Button variant="primary" onClick={onSend}>Send</Button> to send the request.
          </span>
          <span className="text-[0.9em]">
            <kbd>Ctrl</kbd>+<kbd>S</kbd> saves · <kbd>Ctrl</kbd>+<kbd>L</kbd> focuses the URL · <kbd>Esc</kbd> cancels
          </span>
        </div>
      </EmptyState>
    );
  }

  return <ResultView result={result} state={state} sending={sending} tab={tab} setTab={setTab} />;
}

function ResultView({ result, state, sending, tab, setTab }: { result: ExecutionResult; state: RequestViewState; sending: boolean; tab: Tab; setTab: (t: Tab) => void }) {
  const response = result.response;
  const cookies = useMemo(() => (response ? cookiesFromHeaders(response.headers) : []), [response]);
  const testsTotal = result.assertions.length + result.scriptTests.length;
  const testsPassed = result.assertions.filter((a) => a.passed).length + result.scriptTests.filter((t) => t.passed).length;
  const validation = result.validation;
  const diff = result.baselineDiff?.result;

  const tabs: Array<TabDef<Tab>> = [
    { id: 'body', label: 'Body', disabled: !response },
    { id: 'headers', label: 'Headers', badge: response?.headers.length, disabled: !response },
    { id: 'cookies', label: 'Cookies', badge: cookies.length || undefined, disabled: !response },
    { id: 'timing', label: 'Timing', disabled: !response },
    { id: 'tests', label: 'Tests', badge: testsTotal ? `${testsPassed}/${testsTotal}` : result.scriptLogs.length ? 'logs' : undefined, badgeTone: testsTotal ? (testsPassed === testsTotal ? 'success' : 'error') : 'muted' },
    { id: 'validation', label: 'Validation', badge: validation ? (validation.valid ? '✓' : validation.issues.length) : undefined, badgeTone: validation ? (validation.valid ? 'success' : 'error') : 'muted', disabled: !response },
    { id: 'types', label: 'Types', disabled: !response || response.body.kind !== 'json' },
    { id: 'diff', label: 'Diff', badge: diff ? (diff.identical ? '=' : diff.changes.length) : undefined, badgeTone: diff ? (diff.identical ? 'success' : 'warning') : 'muted', disabled: !response },
    { id: 'history', label: 'History', badge: state.history.length || undefined },
    { id: 'request', label: 'Request' },
  ];
  const activeTab: Tab = tabs.find((t) => t.id === tab && !t.disabled) ? tab : response ? 'body' : 'request';

  const language = response ? languageForContentType(response.body.contentType, response.body.kind) : 'text';
  const fileBase = (state.request.name || 'response').replace(/[^A-Za-z0-9 _-]/g, '_');
  const warnings = [...(response?.warnings ?? []), ...(result.performance?.warnings.filter((w) => w.level === 'warning').map((w) => w.message) ?? [])];

  return (
    <div className={`flex h-full min-h-0 flex-col ${sending ? 'opacity-60' : ''}`} aria-busy={sending}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-3 py-1.5">
        {response ? (
          <>
            <StatusBadge status={response.status} text={response.statusText} />
            <span title="Total time">
              <span className="text-muted">Time </span>
              {formatDuration(response.timings.total)}
            </span>
            <span title={response.body.encodedSize !== null ? `${formatBytes(response.body.encodedSize)} on the wire (compressed)` : undefined}>
              <span className="text-muted">Size </span>
              {formatBytes(response.body.size)}
              {response.body.encodedSize !== null && <span className="text-muted"> ({formatBytes(response.body.encodedSize)} compressed)</span>}
            </span>
            <span className="text-muted">HTTP/{response.httpVersion}</span>
            {response.redirects.length > 0 && <span className="text-muted">{response.redirects.length} redirect(s)</span>}
            {result.resolved?.insecureTls && <span className="text-warning">⚠ TLS not verified</span>}
          </>
        ) : (
          <span className="font-semibold text-error">✕ {result.error?.code.replace(/_/g, ' ').toLowerCase() ?? 'failed'}</span>
        )}
        {sending && (
          <span className="flex items-center gap-1 text-muted">
            <Spinner /> sending…
          </span>
        )}
        {response && (
          <div className="ml-auto flex items-center gap-1">
            {response.body.text !== undefined && (
              <>
                <Button variant="ghost" onClick={() => post({ type: 'copy', text: response.body.text ?? '' })}>
                  Copy
                </Button>
                <Button variant="ghost" onClick={() => post({ type: 'openInEditor', content: response.body.text ?? '', language: language === 'text' ? 'plaintext' : language })}>
                  Open in Editor
                </Button>
              </>
            )}
            {(response.body.text !== undefined || (response.body.base64 && !response.body.base64Truncated)) && (
              <Button
                variant="ghost"
                onClick={() =>
                  response.body.text !== undefined
                    ? post({ type: 'saveToFile', content: response.body.text, defaultName: `${fileBase}.${EXTENSIONS[language] ?? 'txt'}`, encoding: 'utf8' })
                    : post({ type: 'saveToFile', content: response.body.base64 ?? '', defaultName: `${fileBase}.bin`, encoding: 'base64' })
                }
              >
                Save Body…
              </Button>
            )}
          </div>
        )}
      </div>

      {result.error && (
        <div className="p-3">
          <Notice tone="error">
            <div className="font-semibold">{result.error.message}</div>
            {result.error.detail && <div className="mono mt-1 text-[0.9em] break-all whitespace-pre-wrap text-muted">{result.error.detail}</div>}
            {result.error.hint && <div className="mt-1">{result.error.hint}</div>}
            {result.error.elapsedMs !== undefined && <div className="mt-1 text-[0.85em] text-muted">After {formatDuration(result.error.elapsedMs)}</div>}
          </Notice>
        </div>
      )}
      {result.unresolvedVariables.length > 0 && (
        <div className="px-3 pt-2">
          <Notice tone="warning">
            Unresolved variables were sent as typed: {result.unresolvedVariables.map((v) => `{{${v}}}`).join(', ')}. Define them in the active environment, the collection or globals.
          </Notice>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="px-3 pt-2">
          <Notice tone="warning">
            {warnings.length === 1 ? (
              warnings[0]
            ) : (
              <ul className="list-disc pl-4">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </Notice>
        </div>
      )}

      <Tabs tabs={tabs} active={activeTab} onChange={setTab} label="Response" small />
      <div role="tabpanel" aria-label={activeTab} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'body' && response && <ResponseBody response={response} />}
        {activeTab === 'headers' && response && <HeadersPanel response={response} />}
        {activeTab === 'cookies' && <CookiesPanel cookies={cookies} />}
        {activeTab === 'timing' && response && <TimingPanel result={result} response={response} />}
        {activeTab === 'tests' && <TestsPanel result={result} />}
        {activeTab === 'validation' && <ValidationPanel result={result} hasSchema={!!state.request.schemaId || !!state.request.openapi} />}
        {activeTab === 'types' && response && <TypesPanel response={response} requestName={state.request.name} />}
        {activeTab === 'diff' && <DiffPanel result={result} state={state} />}
        {activeTab === 'history' && <HistoryPanel state={state} />}
        {activeTab === 'request' && <RequestSummaryPanel result={result} />}
      </div>
    </div>
  );
}
