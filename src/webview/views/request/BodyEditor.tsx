import { useMemo, useState } from 'react';
import type { BodyType, HttpMethod, KeyValue, MultipartField, RequestBody } from '../../../shared/models';
import { BODY_TYPES } from '../../../shared/models';
import { newId } from '../../../shared/ids';
import { parseJsonWithLocation } from '../../../response-inspector/json';
import { prettyMarkup } from '../../../response-inspector/xml';
import { post } from '../../vscode';
import { CodeEditor } from '../../components/CodeEditor';
import { KeyValueEditor } from '../../components/KeyValueEditor';
import { VariableInput, type VariableContext } from '../../components/VariableInput';
import { Button, Notice, cx } from '../../components/ui';

export const BODY_LABELS: Record<BodyType, string> = {
  none: 'None',
  json: 'JSON',
  text: 'Text',
  xml: 'XML',
  'form-urlencoded': 'Form',
  multipart: 'Multipart',
};

/** Converts a body to another type, carrying text over where it makes sense. */
export function convertBody(body: RequestBody, type: BodyType): RequestBody {
  if (body.type === type) return body;
  const text = 'text' in body ? body.text : '';
  const rows: KeyValue[] = body.type === 'form-urlencoded' ? body.fields : body.type === 'multipart' ? body.fields.filter((f) => f.kind === 'text').map((f) => ({ id: f.id, key: f.key, value: f.value, enabled: f.enabled })) : [];
  switch (type) {
    case 'none':
      return { type: 'none' };
    case 'json':
      return { type: 'json', text: text || '{\n  \n}' };
    case 'text':
      return { type: 'text', text };
    case 'xml':
      return { type: 'xml', text: text || '<?xml version="1.0" encoding="UTF-8"?>\n' };
    case 'form-urlencoded':
      return { type: 'form-urlencoded', fields: rows };
    case 'multipart':
      return { type: 'multipart', fields: rows.map((r) => ({ id: r.id, key: r.key, value: r.value, enabled: r.enabled, kind: 'text' as const })) };
  }
}

export function BodyEditor({ body, method, context, onChange }: { body: RequestBody; method: HttpMethod; context: VariableContext; onChange: (b: RequestBody) => void }) {
  const jsonCheck = useMemo(() => {
    if (body.type !== 'json' || body.text.trim() === '') return null;
    // {{variables}} are allowed in JSON bodies: substitute placeholders before checking syntax.
    const probe = body.text.replace(/"[^"\n]*\{\{[^{}]+\}\}[^"\n]*"/g, '""').replace(/\{\{[^{}]+\}\}/g, '0');
    const r = parseJsonWithLocation(probe);
    return r.ok ? null : r;
  }, [body]);
  const [formatError, setFormatError] = useState<string | null>(null);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div role="radiogroup" aria-label="Body type" className="flex flex-wrap items-center gap-3">
        {BODY_TYPES.map((t) => (
          <label key={t} className="inline-flex cursor-pointer items-center gap-1.5">
            <input type="radio" name="body-type" checked={body.type === t} onChange={() => onChange(convertBody(body, t))} />
            {BODY_LABELS[t]}
          </label>
        ))}
        {(body.type === 'json' || body.type === 'xml') && (
          <Button
            variant="ghost"
            className="ml-auto"
            onClick={() => {
              setFormatError(null);
              if (body.type === 'json') {
                if (body.text.includes('{{')) {
                  setFormatError('Formatting is unavailable while the body contains {{variables}}.');
                  return;
                }
                const r = parseJsonWithLocation(body.text);
                if (r.ok) onChange({ type: 'json', text: JSON.stringify(r.value, null, 2) });
                else setFormatError(`Cannot format: ${r.message}`);
              } else {
                onChange({ type: 'xml', text: prettyMarkup(body.text) });
              }
            }}
          >
            Format
          </Button>
        )}
      </div>
      {(method === 'GET' || method === 'HEAD') && body.type !== 'none' && <Notice tone="info">{method} requests with a body are unusual; many servers ignore or reject the body.</Notice>}
      {body.type === 'none' && <p className="text-muted">This request has no body.</p>}
      {(body.type === 'json' || body.type === 'text' || body.type === 'xml') && (
        <>
          <CodeEditor
            value={body.text}
            onChange={(text) => onChange({ type: body.type, text } as RequestBody)}
            language={body.type === 'json' ? 'json' : body.type === 'xml' ? 'xml' : 'text'}
            label="Request body"
            isKnownVariable={context.isKnown}
            className="flex-1"
            minRows={10}
            {...(jsonCheck?.line ? { errorLine: jsonCheck.line } : {})}
          />
          {jsonCheck && (
            <div className="text-[0.9em] text-error" role="status">
              Invalid JSON{jsonCheck.line ? ` at line ${jsonCheck.line}, column ${jsonCheck.column}` : ''}: {jsonCheck.message}
            </div>
          )}
          {formatError && <div className="text-[0.9em] text-warning">{formatError}</div>}
        </>
      )}
      {body.type === 'form-urlencoded' && <KeyValueEditor rows={body.fields} onChange={(fields) => onChange({ type: 'form-urlencoded', fields })} context={context} label="Form fields" keyPlaceholder="Field" />}
      {body.type === 'multipart' && <MultipartEditor fields={body.fields} context={context} onChange={(fields) => onChange({ type: 'multipart', fields })} />}
    </div>
  );
}

function MultipartEditor({ fields, context, onChange }: { fields: MultipartField[]; context: VariableContext; onChange: (f: MultipartField[]) => void }) {
  const update = (id: string, patch: Partial<MultipartField>) => onChange(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  return (
    <div className="flex flex-col gap-2">
      <table className="w-full border-collapse" aria-label="Multipart fields">
        <thead>
          <tr className="text-left text-[0.85em] text-muted">
            <th className="w-7 font-normal">
              <span className="sr-only">Enabled</span>
            </th>
            <th className="w-[28%] px-1 font-normal">Field</th>
            <th className="w-24 px-1 font-normal">Type</th>
            <th className="px-1 font-normal">Value</th>
            <th className="w-[18%] px-1 font-normal">Content type</th>
            <th className="w-7" />
          </tr>
        </thead>
        <tbody>
          {fields.map((f) => (
            <tr key={f.id} className={cx(!f.enabled && 'opacity-60')}>
              <td className="text-center">
                <input type="checkbox" checked={f.enabled} onChange={(e) => update(f.id, { enabled: e.target.checked })} aria-label={`Enable ${f.key || 'field'}`} />
              </td>
              <td className="px-0.5 py-0.5">
                <input className="w-full px-1.5 py-1" value={f.key} aria-label="Field name" onChange={(e) => update(f.id, { key: e.target.value })} />
              </td>
              <td className="px-0.5 py-0.5">
                <select className="w-full px-1 py-1" value={f.kind} aria-label="Field type" onChange={(e) => update(f.id, { kind: e.target.value as 'text' | 'file', value: '' })}>
                  <option value="text">Text</option>
                  <option value="file">File</option>
                </select>
              </td>
              <td className="px-0.5 py-0.5">
                {f.kind === 'text' ? (
                  <VariableInput value={f.value} onChange={(value) => update(f.id, { value })} context={context} aria-label={`Value of ${f.key}`} />
                ) : (
                  <div className="flex items-center gap-1.5">
                    <span className="mono min-w-0 flex-1 truncate text-[0.9em]" title={f.value}>
                      {f.value || <span className="text-muted">No file chosen</span>}
                    </span>
                    <Button onClick={() => post({ type: 'pickFile', fieldId: f.id })}>Choose…</Button>
                  </div>
                )}
              </td>
              <td className="px-0.5 py-0.5">
                <input className="w-full px-1.5 py-1" value={f.contentType ?? ''} placeholder="auto" aria-label="Content type" onChange={(e) => update(f.id, { contentType: e.target.value || undefined })} />
              </td>
              <td className="text-center">
                <button type="button" className="px-1 text-muted hover:text-error" aria-label={`Remove ${f.key || 'field'}`} onClick={() => onChange(fields.filter((x) => x.id !== f.id))}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex gap-2">
        <Button onClick={() => onChange([...fields, { id: newId(), key: '', value: '', enabled: true, kind: 'text' }])}>Add text field</Button>
        <Button onClick={() => onChange([...fields, { id: newId(), key: '', value: '', enabled: true, kind: 'file' }])}>Add file</Button>
      </div>
      <p className="text-[0.85em] text-muted">Files are read from disk when the request is sent. Only the file path is saved with the request.</p>
    </div>
  );
}
