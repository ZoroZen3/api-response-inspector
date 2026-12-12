// Editable key/value table (params, headers, form fields, variables) with a
// bulk-edit text mode.

import { useState } from 'react';
import type { KeyValue } from '../../shared/models';
import { newId } from '../../shared/ids';
import { VariableInput, type VariableContext } from './VariableInput';
import { Button, cx } from './ui';

/** "key: value" per line; disabled rows start with "//". */
export function rowsToBulk(rows: readonly KeyValue[], separator = ': '): string {
  return rows.map((r) => `${r.enabled ? '' : '// '}${r.key}${separator}${r.value}`).join('\n');
}

export function bulkToRows(text: string, existing: readonly KeyValue[], separator = ':'): KeyValue[] {
  const pool = [...existing];
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => {
      let enabled = true;
      let body = line;
      const disabled = /^\s*\/\/\s?/.exec(body);
      if (disabled) {
        enabled = false;
        body = body.slice(disabled[0].length);
      }
      const idx = body.indexOf(separator);
      const key = (idx === -1 ? body : body.slice(0, idx)).trim();
      const value = idx === -1 ? '' : body.slice(idx + separator.length).replace(/^ /, '');
      const reuse = pool.findIndex((r) => r.key === key);
      const prev = reuse === -1 ? undefined : pool.splice(reuse, 1)[0];
      return { ...(prev ?? {}), id: prev?.id ?? newId(), key, value, enabled };
    });
}

export interface KeyValueEditorProps {
  rows: KeyValue[];
  onChange: (rows: KeyValue[]) => void;
  context: VariableContext;
  label: string;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  keySuggestions?: readonly string[];
  showDescription?: boolean;
  /** Marks a value as sensitive (shows a hint to use secret variables). */
  isSensitive?: (key: string) => boolean;
}

export function KeyValueEditor({ rows, onChange, context, label, keyPlaceholder = 'Key', valuePlaceholder = 'Value', keySuggestions, showDescription, isSensitive }: KeyValueEditorProps) {
  const [ghostId, setGhostId] = useState(() => newId());
  const [bulk, setBulk] = useState<string | null>(null);
  const listId = `${label.replace(/\W/g, '')}-keys`;

  const update = (id: string, patch: Partial<KeyValue>) => {
    if (id === ghostId) {
      onChange([...rows, { id: ghostId, key: '', value: '', enabled: true, ...patch }]);
      setGhostId(newId());
      return;
    }
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };
  const remove = (id: string) => onChange(rows.filter((r) => r.id !== id));

  if (bulk !== null) {
    return (
      <div className="flex flex-col gap-2">
        <textarea
          aria-label={`${label} (bulk edit)`}
          className="mono min-h-40 w-full resize-y p-2 focus:border-focus focus:outline-none"
          value={bulk}
          spellCheck={false}
          onChange={(e) => setBulk(e.target.value)}
          placeholder={'key: value\n// disabled: value'}
        />
        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            onClick={() => {
              onChange(bulkToRows(bulk, rows));
              setBulk(null);
            }}
          >
            Apply
          </Button>
          <Button onClick={() => setBulk(null)}>Cancel</Button>
          <span className="text-[0.85em] text-muted">One “key: value” per line. Lines starting with // are disabled.</span>
        </div>
      </div>
    );
  }

  const all = [...rows, { id: ghostId, key: '', value: '', enabled: true }];
  return (
    <div className="flex flex-col gap-1">
      <table className="w-full border-collapse" aria-label={label}>
        <thead>
          <tr className="text-left text-[0.85em] text-muted">
            <th className="w-7 font-normal">
              <span className="sr-only">Enabled</span>
            </th>
            <th className="w-[35%] px-1 font-normal">{keyPlaceholder}</th>
            <th className="px-1 font-normal">{valuePlaceholder}</th>
            {showDescription && <th className="w-[25%] px-1 font-normal">Description</th>}
            <th className="w-7" />
          </tr>
        </thead>
        <tbody>
          {all.map((row) => {
            const ghost = row.id === ghostId;
            const sensitive = !ghost && isSensitive?.(row.key) && row.value !== '' && !/^\s*\{\{[^{}]+\}\}\s*$/.test(row.value);
            return (
              <tr key={row.id} className={cx('group', !row.enabled && 'opacity-60')}>
                <td className="text-center">
                  {!ghost && <input type="checkbox" checked={row.enabled} onChange={(e) => update(row.id, { enabled: e.target.checked })} aria-label={`Enable ${row.key || 'row'}`} />}
                </td>
                <td className="px-0.5 py-0.5">
                  <input
                    className="w-full px-1.5 py-1 focus:border-focus focus:outline-none"
                    value={row.key}
                    placeholder={ghost ? `Add ${keyPlaceholder.toLowerCase()}` : keyPlaceholder}
                    aria-label={`${keyPlaceholder}`}
                    spellCheck={false}
                    list={keySuggestions ? listId : undefined}
                    onChange={(e) => update(row.id, { key: e.target.value })}
                  />
                </td>
                <td className="px-0.5 py-0.5">
                  <div className="flex items-center gap-1">
                    <VariableInput value={row.value} onChange={(value) => update(row.id, { value })} context={context} placeholder={valuePlaceholder} aria-label={`${valuePlaceholder} for ${row.key || 'new row'}`} />
                    {sensitive && (
                      <span className="text-warning" title="This looks like a secret. Prefer a secret environment variable such as {{token}}: literal values are redacted in history and exports.">
                        ⚠
                      </span>
                    )}
                  </div>
                </td>
                {showDescription && (
                  <td className="px-0.5 py-0.5">
                    <input className="w-full px-1.5 py-1 focus:border-focus focus:outline-none" value={row.description ?? ''} placeholder="Description" aria-label="Description" onChange={(e) => update(row.id, { description: e.target.value })} />
                  </td>
                )}
                <td className="text-center">
                  {!ghost && (
                    <button type="button" className="px-1 text-muted opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-error focus:opacity-100" aria-label={`Remove ${row.key || 'row'}`} onClick={() => remove(row.id)}>
                      ×
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {keySuggestions && (
        <datalist id={listId}>
          {keySuggestions.map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
      )}
      <div>
        <Button variant="ghost" className="text-[0.85em] text-muted" onClick={() => setBulk(rowsToBulk(rows))}>
          Bulk edit
        </Button>
      </div>
    </div>
  );
}
