// Request configuration tabs.

import { useState } from 'react';
import type { ApiRequest, AuthConfig, ExecutionResult, RequestBody } from '../../../shared/models';
import type { RequestViewState } from '../../../shared/messages';
import { isSensitiveName } from '../../../shared/redaction';
import { post } from '../../vscode';
import { Button, Checkbox, Field, Notice, Select, Tabs, TextInput, type TabDef } from '../../components/ui';
import { KeyValueEditor } from '../../components/KeyValueEditor';
import type { VariableContext } from '../../components/VariableInput';
import { BodyEditor, BODY_LABELS } from './BodyEditor';
import { AuthEditor, AUTH_LABELS } from './AuthEditor';
import { TestsEditor } from './TestsEditor';
import { ScriptsEditor } from './ScriptsEditor';

type Tab = 'params' | 'headers' | 'body' | 'auth' | 'settings' | 'tests' | 'scripts' | 'schema';

export const COMMON_HEADERS = [
  'Accept',
  'Accept-Encoding',
  'Accept-Language',
  'Authorization',
  'Cache-Control',
  'Content-Type',
  'Cookie',
  'If-Match',
  'If-None-Match',
  'If-Modified-Since',
  'Origin',
  'Prefer',
  'Referer',
  'User-Agent',
  'X-Api-Key',
  'X-Correlation-Id',
  'X-Request-Id',
  'X-Requested-With',
];

export interface RequestEditorProps {
  state: RequestViewState;
  context: VariableContext;
  change: (updater: (r: ApiRequest) => ApiRequest) => void;
  lastResult?: ExecutionResult;
}

export function RequestEditor({ state, context, change, lastResult }: RequestEditorProps) {
  const [tab, setTab] = useState<Tab>('params');
  const r = state.request;
  const count = (rows: Array<{ enabled: boolean; key: string }>) => rows.filter((x) => x.enabled && x.key).length || undefined;
  const scriptCount = (r.scripts.preRequest.trim() ? 1 : 0) + (r.scripts.postResponse.trim() ? 1 : 0);
  const tabs: Array<TabDef<Tab>> = [
    { id: 'params', label: 'Params', badge: count(r.params) },
    { id: 'headers', label: 'Headers', badge: count(r.headers) },
    { id: 'body', label: 'Body', badge: r.body.type === 'none' ? undefined : BODY_LABELS[r.body.type], badgeTone: 'muted' },
    { id: 'auth', label: 'Auth', badge: r.auth.type === 'none' ? undefined : AUTH_LABELS[r.auth.type], badgeTone: 'muted' },
    { id: 'settings', label: 'Settings', badge: r.settings.verifyTls ? undefined : 'TLS off', badgeTone: 'warning' },
    { id: 'tests', label: 'Tests', badge: r.assertions.length + r.extractions.length || undefined },
    { id: 'scripts', label: 'Scripts', badge: scriptCount || undefined },
    { id: 'schema', label: 'Schema', badge: r.schemaId || r.openapi ? '✓' : undefined, badgeTone: 'muted' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Tabs tabs={tabs} active={tab} onChange={setTab} label="Request" />
      <div role="tabpanel" aria-label={tab} className="min-h-0 flex-1 overflow-auto p-3 scroll-thin">
        {tab === 'params' && (
          <>
            <KeyValueEditor rows={r.params} onChange={(params) => change((x) => ({ ...x, params }))} context={context} label="Query parameters" keyPlaceholder="Parameter" showDescription isSensitive={isSensitiveName} />
            <p className="mt-2 text-[0.85em] text-muted">Parameters stay in sync with the URL bar. Values are sent as typed; spaces and reserved characters are encoded, existing %XX escapes are kept.</p>
          </>
        )}
        {tab === 'headers' && (
          <>
            <KeyValueEditor rows={r.headers} onChange={(headers) => change((x) => ({ ...x, headers }))} context={context} label="Headers" keyPlaceholder="Header" keySuggestions={COMMON_HEADERS} showDescription isSensitive={isSensitiveName} />
            <p className="mt-2 text-[0.85em] text-muted">
              Added automatically unless you set them: User-Agent, Accept-Encoding, Content-Type (from the body) and the Auth tab’s header. Sensitive header values are redacted in history and exports; use secret variables such as <code>{'{{token}}'}</code>.
            </p>
          </>
        )}
        {tab === 'body' && <BodyEditor body={r.body} method={r.method} context={context} onChange={(body: RequestBody) => change((x) => ({ ...x, body }))} />}
        {tab === 'auth' && <AuthEditor auth={r.auth} secrets={state.secrets} inheritedAuth={state.inheritedAuth} inCollection={!!state.collectionId} onChange={(auth: AuthConfig) => change((x) => ({ ...x, auth }))} />}
        {tab === 'settings' && <SettingsEditor request={r} change={change} />}
        {tab === 'tests' && <TestsEditor request={r} change={change} lastResult={lastResult} />}
        {tab === 'scripts' && <ScriptsEditor request={r} change={change} allowed={state.scriptsAllowed} />}
        {tab === 'schema' && <SchemaEditor state={state} hasJsonResponse={!!lastResult?.response?.body.text && lastResult.response.body.kind === 'json'} />}
      </div>
    </div>
  );
}

function SettingsEditor({ request, change }: { request: ApiRequest; change: RequestEditorProps['change'] }) {
  const s = request.settings;
  const set = (patch: Partial<ApiRequest['settings']>) => change((r) => ({ ...r, settings: { ...r.settings, ...patch } }));
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <Field label="Timeout (ms)" hint="0 waits without a time limit. Press Esc or Cancel to stop a request at any time.">
        <TextInput type="number" min={0} max={3600000} value={s.timeoutMs} onChange={(e) => set({ timeoutMs: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} className="w-40" />
      </Field>
      <div className="flex flex-col gap-2">
        <Checkbox checked={s.followRedirects} onChange={(followRedirects) => set({ followRedirects })} label="Follow redirects" />
        {s.followRedirects && (
          <Field label="Maximum redirects">
            <TextInput type="number" min={0} max={50} value={s.maxRedirects} onChange={(e) => set({ maxRedirects: Math.min(50, Math.max(0, Math.floor(Number(e.target.value) || 0))) })} className="w-24" />
          </Field>
        )}
        <span className="text-[0.85em] text-muted">Authorization, Cookie and API key headers are removed when a redirect goes to another origin.</span>
      </div>
      <div className="flex flex-col gap-2">
        <Checkbox checked={s.verifyTls} onChange={(verifyTls) => set({ verifyTls })} label="Verify TLS certificates" />
        {!s.verifyTls && (
          <Notice tone="warning">
            Certificate verification is off <strong>for this request only</strong>. Any certificate is accepted, including forged ones, so traffic could be intercepted. To trust a private or self-signed CA instead, add its PEM file to the <code>apiInspector.tls.extraCaCertificates</code> setting.
          </Notice>
        )}
      </div>
    </div>
  );
}

function SchemaEditor({ state, hasJsonResponse }: { state: RequestViewState; hasJsonResponse: boolean }) {
  const r = state.request;
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Field label="JSON Schema used to validate every response" hint="Validation results appear in the response’s Validation tab. Add a “schema is valid” assertion in Tests to make it pass/fail.">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={r.schemaId ?? ''} onChange={(e) => post({ type: 'attachSchema', schemaId: e.target.value || null })} className="min-w-56">
            <option value="">No schema</option>
            {state.schemas.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            {r.schemaId && !state.schemas.some((s) => s.id === r.schemaId) && <option value={r.schemaId}>(removed schema)</option>}
          </Select>
          <Button onClick={() => post({ type: 'importSchema' })}>Import…</Button>
          <Button onClick={() => post({ type: 'generateSchema' })} disabled={!hasJsonResponse} title={hasJsonResponse ? 'Infer a schema from the last JSON response' : 'Send the request and get a JSON response first'}>
            Generate from Response…
          </Button>
        </div>
      </Field>
      <div>
        <h3 className="mb-1 text-[0.9em] text-muted">OpenAPI contract</h3>
        {state.openapi ? (
          state.openapi.missing ? (
            <Notice tone="warning">
              Linked to <code>{state.openapi.operationKey}</code>, but the spec was removed. Import it again to restore contract validation.
            </Notice>
          ) : (
            <p>
              Responses are validated against <code>{state.openapi.operationKey}</code> in “{state.openapi.specTitle}” (status code, content type and body schema).
            </p>
          )
        ) : (
          <p className="text-muted">Not linked. Requests created from an imported OpenAPI spec are validated against their operation automatically.</p>
        )}
      </div>
    </div>
  );
}
