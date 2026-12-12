// The request editor + response inspector.

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import type { ApiRequest, HttpMethod } from '../../../shared/models';
import { HTTP_METHODS } from '../../../shared/models';
import type { RequestOutbound, RequestViewState } from '../../../shared/messages';
import { buildDisplayUrl, syncParamsFromUrl } from '../../../shared/urlParams';
import { getPersistedState, post, setPersistedState, useHostMessages } from '../../vscode';
import { Button, cx, isMod, methodClass, pushToast, Spinner, useShortcut } from '../../components/ui';
import { makeVariableContext, VariableInput } from '../../components/VariableInput';
import { Menu } from '../../components/Menu';
import { RequestEditor } from './RequestEditor';
import { ResponsePane } from './ResponsePane';

type Layout = 'vertical' | 'horizontal';

interface UiState {
  layout: Layout;
  split: number;
}

interface Persisted {
  request: ApiRequest;
  collectionId?: string;
  dirty: boolean;
  ui?: UiState;
}

export function RequestView() {
  const [state, setState] = useState<RequestViewState | null>(null);
  const [sending, setSending] = useState(false);
  const persisted = useMemo(() => getPersistedState<Persisted>(), []);
  const [ui, setUi] = useState<UiState>(persisted?.ui ?? { layout: 'vertical', split: 0.5 });
  const urlRef = useRef<HTMLInputElement>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => post({ type: 'ready' }), []);

  // Persist enough to restore the panel after a reload.
  useEffect(() => {
    if (!state) return;
    setPersistedState({ request: state.request, ...(state.collectionId ? { collectionId: state.collectionId } : {}), dirty: state.dirty, ui } satisfies Persisted);
  }, [state?.request, state?.collectionId, state?.dirty, ui, state]);

  const send = useCallback(() => {
    if (!state) return;
    if (!state.request.url.trim()) {
      pushToast('warning', 'Enter a URL first.');
      urlRef.current?.focus();
      return;
    }
    clearTimeout(draftTimer.current);
    setSending(true);
    post({ type: 'send', request: state.request });
  }, [state]);

  const save = useCallback(() => {
    if (!state) return;
    clearTimeout(draftTimer.current);
    post({ type: 'save', request: state.request });
  }, [state]);

  useHostMessages<RequestOutbound>((msg) => {
    switch (msg.type) {
      case 'init':
        setState(msg.state);
        return;
      case 'requestStarted':
        setSending(true);
        return;
      case 'result':
        setSending(false);
        setState((s) => (s ? { ...s, lastResult: msg.result } : s));
        return;
      case 'secrets':
        setState((s) => {
          if (!s) return s;
          const next = { ...s, secrets: msg.secrets };
          if (msg.inheritedAuth !== undefined) next.inheritedAuth = msg.inheritedAuth;
          else delete next.inheritedAuth;
          return next;
        });
        return;
      case 'environment':
        setState((s) => (s ? { ...s, environment: msg.environment } : s));
        return;
      case 'schemas':
        setState((s) => (s ? { ...s, schemas: msg.schemas } : s));
        return;
      case 'requestReplaced':
        setState((s) => {
          if (!s) return s;
          const next: RequestViewState = { ...s, request: msg.request, dirty: msg.dirty };
          if (msg.collectionName !== undefined) next.collectionName = msg.collectionName;
          if (msg.location !== undefined) next.location = msg.location;
          return next;
        });
        return;
      case 'dirty':
        setState((s) => (s ? { ...s, dirty: msg.dirty } : s));
        return;
      case 'baseline':
        setState((s) => (s ? { ...s, baseline: msg.baseline } : s));
        return;
      case 'filePicked':
        setState((s) => {
          if (!s || s.request.body.type !== 'multipart') return s;
          const fields = s.request.body.fields.map((f) => (f.id === msg.fieldId ? { ...f, value: msg.path } : f));
          const request = { ...s.request, body: { type: 'multipart' as const, fields } };
          scheduleDraft(request);
          return { ...s, request, dirty: true };
        });
        return;
      case 'history':
        setState((s) => (s ? { ...s, history: msg.history } : s));
        return;
      case 'command':
        if (msg.command === 'send') send();
        else if (msg.command === 'save') save();
        else urlRef.current?.focus();
        return;
      case 'notify':
        setSending((v) => (msg.level === 'error' ? false : v));
        pushToast(msg.level, msg.message);
        return;
    }
  });

  const scheduleDraft = (request: ApiRequest) => {
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => post({ type: 'updateDraft', request }), 250);
  };

  const change = useCallback((updater: (r: ApiRequest) => ApiRequest) => {
    setState((s) => {
      if (!s) return s;
      const request = updater(s.request);
      scheduleDraft(request);
      return { ...s, request, dirty: true };
    });
  }, []);

  useShortcut((e) => isMod(e) && e.key === 'Enter', send);
  useShortcut((e) => isMod(e) && !e.shiftKey && e.key.toLowerCase() === 's', save);
  useShortcut((e) => isMod(e) && e.key.toLowerCase() === 'l', () => {
    urlRef.current?.focus();
    urlRef.current?.select();
  });
  useShortcut((e) => e.key === 'Escape' && sending, () => post({ type: 'cancel' }));

  const varContext = useMemo(() => makeVariableContext(state?.environment.variables ?? []), [state?.environment.variables]);

  if (!state) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-muted">
        <Spinner /> Loading request…
      </div>
    );
  }

  const { request } = state;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header state={state} onRename={(name) => change((r) => ({ ...r, name }))} onSave={save} layout={ui.layout} onLayout={(layout) => setUi((u) => ({ ...u, layout }))} />
      <UrlBar
        request={request}
        sending={sending}
        urlRef={urlRef}
        context={varContext}
        onMethod={(method) => change((r) => ({ ...r, method }))}
        onUrl={(text) => change((r) => ({ ...r, ...syncParamsFromUrl(text, r.params) }))}
        onSend={send}
        onCancel={() => post({ type: 'cancel' })}
      />
      <SplitPane layout={ui.layout} split={ui.split} onSplit={(split) => setUi((u) => ({ ...u, split }))}>
        <RequestEditor state={state} context={varContext} change={change} lastResult={state.lastResult} />
        <ResponsePane state={state} sending={sending} onCancel={() => post({ type: 'cancel' })} onSend={send} />
      </SplitPane>
    </div>
  );
}

function Header({ state, onRename, onSave, layout, onLayout }: { state: RequestViewState; onRename: (name: string) => void; onSave: () => void; layout: Layout; onLayout: (l: Layout) => void }) {
  const crumbs = state.collectionName ? [state.collectionName, ...(state.location ?? [])] : [];
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
      <nav aria-label="Location" className="flex min-w-0 flex-1 items-center gap-1 text-muted">
        {crumbs.length === 0 ? <span className="shrink-0 text-[0.9em]">Unsaved request</span> : crumbs.map((c, i) => (
          <span key={i} className="flex shrink-0 items-center gap-1 text-[0.9em]">
            {c}
            <span aria-hidden>/</span>
          </span>
        ))}
        <input
          value={state.request.name}
          onChange={(e) => onRename(e.target.value)}
          aria-label="Request name"
          className="min-w-24 flex-1 border-transparent bg-transparent px-1 py-0.5 font-semibold text-fg hover:border-input-border focus:border-focus focus:outline-none"
        />
        {state.dirty && (
          <span className="shrink-0 text-[0.85em] text-muted" title="Unsaved changes">
            ● unsaved
          </span>
        )}
      </nav>
      <Button variant="ghost" onClick={() => post({ type: 'switchEnvironment' })} title="Switch environment (Ctrl+Alt+Shift+E)">
        <span className="text-muted">Env:</span> {state.environment.activeName ?? 'none'}
      </Button>
      <Button variant={state.dirty ? 'primary' : 'secondary'} onClick={onSave} title="Save (Ctrl+S)">
        Save
      </Button>
      <Menu
        label="More actions"
        items={[
          { label: 'Save As…', onSelect: () => post({ type: 'saveAs', request: state.request }) },
          { label: 'Save as Template…', onSelect: () => post({ type: 'saveAsTemplate', request: state.request }) },
          {
            label: 'Create Health Monitor…',
            onSelect: () => post({ type: 'createMonitor' }),
            disabled: !state.collectionId || state.dirty,
            title: !state.collectionId || state.dirty ? 'Save the request to a collection first' : undefined,
          },
          { label: 'Export Response Report…', onSelect: () => post({ type: 'exportReport' }), disabled: !state.lastResult },
          { label: layout === 'vertical' ? 'Response on the Right' : 'Response Below', onSelect: () => onLayout(layout === 'vertical' ? 'horizontal' : 'vertical') },
          { label: 'Show Logs', onSelect: () => post({ type: 'showLogs' }) },
        ]}
      />
    </div>
  );
}

function UrlBar({
  request,
  sending,
  urlRef,
  context,
  onMethod,
  onUrl,
  onSend,
  onCancel,
}: {
  request: ApiRequest;
  sending: boolean;
  urlRef: RefObject<HTMLInputElement | null>;
  context: ReturnType<typeof makeVariableContext>;
  onMethod: (m: HttpMethod) => void;
  onUrl: (text: string) => void;
  onSend: () => void;
  onCancel: () => void;
}) {
  const display = buildDisplayUrl(request.url, request.params);
  const [text, setText] = useState(display);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(display);
  }, [display, focused]);
  return (
    <div className="flex items-center gap-1.5 px-3 py-2">
      <select
        value={request.method}
        onChange={(e) => onMethod(e.target.value as HttpMethod)}
        aria-label="HTTP method"
        className={cx('mono w-[6.5rem] px-1 py-1 font-semibold focus:border-focus focus:outline-none', methodClass(request.method))}
      >
        {HTTP_METHODS.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <VariableInput
        inputRef={urlRef}
        value={text}
        context={context}
        onChange={(v) => {
          setText(v);
          onUrl(v);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isMod(e)) {
            e.preventDefault();
            onSend();
          }
        }}
        placeholder="https://api.example.com/users or {{baseUrl}}/users"
        aria-label="Request URL"
        className="mono"
      />
      {sending ? (
        <Button variant="secondary" onClick={onCancel} title="Cancel (Esc)" className="min-w-20 justify-center">
          <Spinner label="Sending" /> Cancel
        </Button>
      ) : (
        <Button variant="primary" onClick={onSend} title="Send (Ctrl+Enter)" className="min-w-20 justify-center">
          Send
        </Button>
      )}
    </div>
  );
}

function SplitPane({ layout, split, onSplit, children }: { layout: Layout; split: number; onSplit: (v: number) => void; children: [ReactNode, ReactNode] }) {
  const ref = useRef<HTMLDivElement>(null);
  const vertical = layout === 'vertical';
  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const ratio = vertical ? (ev.clientY - rect.top) / rect.height : (ev.clientX - rect.left) / rect.width;
      onSplit(Math.min(0.85, Math.max(0.15, ratio)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const first = `${(split * 100).toFixed(1)}%`;
  return (
    <div ref={ref} className={cx('flex min-h-0 flex-1', vertical ? 'flex-col' : 'flex-row')}>
      <div className="flex min-h-0 min-w-0 flex-col overflow-hidden" style={{ flexBasis: first, flexGrow: 0, flexShrink: 0 }}>
        {children[0]}
      </div>
      <div
        role="separator"
        aria-orientation={vertical ? 'horizontal' : 'vertical'}
        aria-label="Resize request and response"
        aria-valuenow={Math.round(split * 100)}
        aria-valuemin={15}
        aria-valuemax={85}
        tabIndex={0}
        onPointerDown={startDrag}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.03;
          if (e.key === (vertical ? 'ArrowUp' : 'ArrowLeft')) onSplit(Math.max(0.15, split - step));
          else if (e.key === (vertical ? 'ArrowDown' : 'ArrowRight')) onSplit(Math.min(0.85, split + step));
          else return;
          e.preventDefault();
        }}
        className={cx('shrink-0 bg-border hover:bg-focus focus:bg-focus', vertical ? 'h-[3px] cursor-row-resize' : 'w-[3px] cursor-col-resize')}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children[1]}</div>
    </div>
  );
}

