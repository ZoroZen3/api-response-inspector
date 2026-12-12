import type { AuthConfig, AuthType, SecretFieldState } from '../../../shared/models';
import type { RequestViewState } from '../../../shared/messages';
import type { AuthSecretField } from '../../../storage/secretStore';
import { newId } from '../../../shared/ids';
import { post } from '../../vscode';
import { Button, Checkbox, Field, Notice, Select, TextInput } from '../../components/ui';

export const AUTH_LABELS: Record<AuthType, string> = {
  inherit: 'Inherit',
  none: 'No auth',
  bearer: 'Bearer',
  basic: 'Basic',
  apiKey: 'API key',
  custom: 'Custom',
};

function defaultFor(type: AuthType, current: AuthConfig): AuthConfig {
  switch (type) {
    case 'bearer':
      return { type, prefix: current.type === 'bearer' ? current.prefix : 'Bearer' };
    case 'basic':
      return { type, username: current.type === 'basic' ? current.username : '' };
    case 'apiKey':
      return current.type === 'apiKey' ? current : { type, name: 'X-API-Key', in: 'header' };
    case 'custom':
      return current.type === 'custom' ? current : { type, headers: [{ id: newId(), name: '', enabled: true }] };
    default:
      return { type };
  }
}

function SecretField({ field, label, state }: { field: AuthSecretField; label: string; state: SecretFieldState | undefined }) {
  const isSet = state?.isSet ?? false;
  return (
    <Field label={label} hint="Stored in VS Code secure storage, never in the collection file, history or exports. {{variables}} are allowed.">
      <div className="flex items-center gap-2">
        <span className="mono min-w-40 rounded-[2px] border border-input-border bg-input px-1.5 py-1" aria-live="polite">
          {isSet ? state?.display : <span className="text-muted">not set</span>}
        </span>
        <Button onClick={() => post({ type: 'setSecret', field, label })}>{isSet ? 'Change…' : 'Set…'}</Button>
        {isSet && (
          <Button variant="danger" onClick={() => post({ type: 'clearSecret', field })}>
            Clear
          </Button>
        )}
      </div>
    </Field>
  );
}

export function AuthEditor({
  auth,
  secrets,
  inheritedAuth,
  inCollection,
  onChange,
}: {
  auth: AuthConfig;
  secrets: RequestViewState['secrets'];
  inheritedAuth?: string;
  inCollection: boolean;
  onChange: (a: AuthConfig) => void;
}) {
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Field label="Type">
        <Select value={auth.type} onChange={(e) => onChange(defaultFor(e.target.value as AuthType, auth))} className="w-56">
          {(Object.keys(AUTH_LABELS) as AuthType[]).map((t) => (
            <option key={t} value={t}>
              {t === 'inherit' ? 'Inherit from collection / folder' : t === 'custom' ? 'Custom headers' : t === 'bearer' ? 'Bearer token' : t === 'basic' ? 'Basic auth' : AUTH_LABELS[t]}
            </option>
          ))}
        </Select>
      </Field>

      {auth.type === 'inherit' && (
        <Notice tone="info">
          {inheritedAuth ?? 'Uses the auth of the enclosing folder or collection.'}
          {inCollection && <> Set collection or folder auth from its context menu in the Collections view.</>}
        </Notice>
      )}
      {auth.type === 'none' && <p className="text-muted">No authentication is added. Headers you set yourself are still sent.</p>}

      {auth.type === 'bearer' && (
        <>
          <Field label="Prefix" hint='Usually "Bearer". Leave empty to send the token on its own.'>
            <TextInput value={auth.prefix} onChange={(e) => onChange({ ...auth, prefix: e.target.value })} className="w-48" />
          </Field>
          <SecretField field="token" label="Token" state={secrets.token} />
        </>
      )}

      {auth.type === 'basic' && (
        <>
          <Field label="Username">
            <TextInput value={auth.username} onChange={(e) => onChange({ ...auth, username: e.target.value })} className="w-72" autoComplete="off" />
          </Field>
          <SecretField field="password" label="Password" state={secrets.password} />
        </>
      )}

      {auth.type === 'apiKey' && (
        <>
          <div className="flex flex-wrap gap-4">
            <Field label="Key name">
              <TextInput value={auth.name} onChange={(e) => onChange({ ...auth, name: e.target.value })} className="w-56" />
            </Field>
            <Field label="Send in">
              <Select value={auth.in} onChange={(e) => onChange({ ...auth, in: e.target.value as 'header' | 'query' })}>
                <option value="header">Header</option>
                <option value="query">Query parameter</option>
              </Select>
            </Field>
          </div>
          {auth.in === 'query' && <Notice tone="warning">API keys in the URL can end up in server and proxy logs. Prefer a header when the API supports it.</Notice>}
          <SecretField field="apiKey" label="Key value" state={secrets.apiKey} />
        </>
      )}

      {auth.type === 'custom' && (
        <div className="flex flex-col gap-3">
          <p className="text-muted">Headers whose values are kept in secure storage, for schemes such as signed tokens or vendor-specific keys.</p>
          {auth.headers.map((h) => (
            <div key={h.id} className="flex flex-col gap-2 border-l-2 border-border pl-3">
              <div className="flex items-center gap-2">
                <Checkbox checked={h.enabled} onChange={(enabled) => onChange({ ...auth, headers: auth.headers.map((x) => (x.id === h.id ? { ...x, enabled } : x)) })} title="Enabled" />
                <TextInput
                  value={h.name}
                  placeholder="Header name"
                  aria-label="Header name"
                  onChange={(e) => onChange({ ...auth, headers: auth.headers.map((x) => (x.id === h.id ? { ...x, name: e.target.value } : x)) })}
                  className="w-64"
                />
                <Button variant="danger" onClick={() => {
                  post({ type: 'clearSecret', field: `header:${h.id}` });
                  onChange({ ...auth, headers: auth.headers.filter((x) => x.id !== h.id) });
                }}>
                  Remove
                </Button>
              </div>
              <SecretField field={`header:${h.id}`} label={`Value of ${h.name || 'header'}`} state={secrets[`header:${h.id}`]} />
            </div>
          ))}
          <div>
            <Button onClick={() => onChange({ ...auth, headers: [...auth.headers, { id: newId(), name: '', enabled: true }] })}>Add header</Button>
          </div>
        </div>
      )}
    </div>
  );
}
