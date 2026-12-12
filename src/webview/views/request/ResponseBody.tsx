// Response body: pretty, raw, tree and preview modes.

import { useEffect, useMemo, useState } from 'react';
import type { ApiResponse } from '../../../shared/models';
import { formatBytes } from '../../../shared/format';
import { parseJsonWithLocation } from '../../../response-inspector/json';
import { prettyMarkup } from '../../../response-inspector/xml';
import { languageForContentType } from '../../lib/highlight';
import { CodeViewer, ToggleChip } from '../../components/CodeViewer';
import { JsonTree } from '../../components/JsonTree';
import { EmptyState, Notice } from '../../components/ui';

type Mode = 'pretty' | 'raw' | 'tree' | 'preview';
const MAX_PREVIEW_HTML = 2 * 1024 * 1024;
const MAX_PRETTY = 10 * 1024 * 1024;

export function ResponseBody({ response }: { response: ApiResponse }) {
  const body = response.body;
  const text = body.text ?? '';
  const language = languageForContentType(body.contentType, body.kind);
  const parsed = useMemo(() => (body.kind === 'json' && text ? parseJsonWithLocation(text) : null), [body.kind, text]);

  const modes = useMemo<Mode[]>(() => {
    if (body.kind === 'image') return ['preview'];
    if (body.kind === 'binary' || body.kind === 'empty') return [];
    const list: Mode[] = ['pretty', 'raw'];
    if (parsed?.ok) list.push('tree');
    if (body.kind === 'html') list.push('preview');
    return list;
  }, [body.kind, parsed]);

  const [mode, setMode] = useState<Mode>(modes[0] ?? 'raw');
  useEffect(() => {
    if (!modes.includes(mode)) setMode(modes[0] ?? 'raw');
  }, [modes, mode]);

  const pretty = useMemo(() => {
    if (mode !== 'pretty' || text.length > MAX_PRETTY) return text;
    if (parsed?.ok) return JSON.stringify(parsed.value, null, 2);
    if (body.kind === 'xml' || body.kind === 'html') return prettyMarkup(text);
    return text;
  }, [mode, text, parsed, body.kind]);

  const notices = (
    <>
      {body.truncated && (
        <Notice tone="warning">
          The body was cut off at the size limit ({formatBytes(body.size)} kept). Raise <code>apiInspector.request.maxResponseSizeMB</code> to receive more.
        </Notice>
      )}
      {parsed && !parsed.ok && (
        <Notice tone="warning">
          The server said this is JSON, but it does not parse{parsed.line ? ` (line ${parsed.line}, column ${parsed.column})` : ''}: {parsed.message}
        </Notice>
      )}
    </>
  );

  if (body.kind === 'empty') return <EmptyState title="No body">The response has no content{response.status === 204 ? ' (204 No Content)' : ''}.</EmptyState>;

  if (body.kind === 'binary') {
    return (
      <div className="flex flex-col gap-3 p-3">
        {notices}
        <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">Detected type</dt>
          <dd>{body.detectedType ?? 'Unknown binary data'}</dd>
          <dt className="text-muted">Content-Type</dt>
          <dd className="mono">{body.contentType || '(none)'}</dd>
          <dt className="text-muted">Size</dt>
          <dd>{formatBytes(body.size)}</dd>
        </dl>
        <p className="text-muted">Binary content is not displayed. Use “Save Body” to write it to a file{body.base64Truncated ? ' (only the first part was kept in memory because the body is large)' : ''}.</p>
      </div>
    );
  }

  if (body.kind === 'image') {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
        {notices}
        {body.base64 && !body.base64Truncated ? (
          <div className="flex flex-col items-start gap-2">
            <img src={`data:${body.contentType || 'image/png'};base64,${body.base64}`} alt="Response image" className="max-w-full border border-border bg-[repeating-conic-gradient(rgba(128,128,128,0.15)_0_25%,transparent_0_50%)] bg-[length:16px_16px]" />
            <span className="text-[0.85em] text-muted">
              {body.detectedType ?? body.contentType} · {formatBytes(body.size)}
            </span>
          </div>
        ) : (
          <p className="text-muted">The image is too large to preview ({formatBytes(body.size)}). Save it to view it.</p>
        )}
      </div>
    );
  }

  const switcher = (
    <div className="flex items-center gap-0.5" role="group" aria-label="Body view">
      {modes.map((m) => (
        <ToggleChip key={m} active={mode === m} onClick={() => setMode(m)} label={m === 'pretty' ? 'Pretty' : m === 'raw' ? 'Raw' : m === 'tree' ? 'Tree' : 'Preview'}>
          {m === 'pretty' ? 'Pretty' : m === 'raw' ? 'Raw' : m === 'tree' ? 'Tree' : 'Preview'}
        </ToggleChip>
      ))}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {(body.truncated || (parsed && !parsed.ok)) && <div className="p-2">{notices}</div>}
      {mode === 'tree' && parsed?.ok ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="border-b border-border px-2 py-1">{switcher}</div>
          <div className="min-h-0 flex-1">
            <JsonTree value={parsed.value} />
          </div>
        </div>
      ) : mode === 'preview' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-border px-2 py-1">
            {switcher}
            <span className="text-[0.85em] text-muted">Sandboxed: scripts, forms and external resources are blocked.</span>
          </div>
          {text.length > MAX_PREVIEW_HTML ? (
            <EmptyState title="Too large to preview">HTML over {formatBytes(MAX_PREVIEW_HTML)} is not previewed.</EmptyState>
          ) : (
            <iframe title="HTML preview" sandbox="" referrerPolicy="no-referrer" className="min-h-0 w-full flex-1 border-0 bg-white" src={`data:text/html;charset=utf-8,${encodeURIComponent(text)}`} />
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <CodeViewer key={mode} text={mode === 'pretty' ? pretty : text} language={language} toolbar={switcher} initialWrap={mode === 'raw'} />
        </div>
      )}
    </div>
  );
}
