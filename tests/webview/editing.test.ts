import { describe, expect, it } from 'vitest';
import type { KeyValue } from '../../src/shared/models';
import { bulkToRows, rowsToBulk } from '../../src/webview/components/KeyValueEditor';
import { applyCompletion, completionPrefix, makeVariableContext } from '../../src/webview/components/VariableInput';
import { convertBody } from '../../src/webview/views/request/BodyEditor';
import { operatorsFor } from '../../src/webview/views/request/TestsEditor';
import { reportAsMarkdown } from '../../src/webview/views/BreakingView';

describe('bulk edit', () => {
  const rows: KeyValue[] = [
    { id: '1', key: 'Accept', value: 'application/json', enabled: true },
    { id: '2', key: 'X-Debug', value: '1', enabled: false },
  ];

  it('round-trips rows and keeps ids of matching keys', () => {
    const text = rowsToBulk(rows);
    expect(text).toBe('Accept: application/json\n// X-Debug: 1');
    const back = bulkToRows(`${text}\nX-New: a: b`, rows);
    expect(back.map((r) => [r.id === '1' || r.id === '2' ? r.id : 'new', r.key, r.value, r.enabled])).toEqual([
      ['1', 'Accept', 'application/json', true],
      ['2', 'X-Debug', '1', false],
      ['new', 'X-New', 'a: b', true],
    ]);
  });

  it('ignores blank lines and accepts keys without values', () => {
    expect(bulkToRows('\n  \nflag\n', []).map((r) => [r.key, r.value])).toEqual([['flag', '']]);
  });
});

describe('variable completion', () => {
  it('detects the partial name before the caret', () => {
    expect(completionPrefix('{{base', 6)).toEqual({ start: 2, partial: 'base' });
    expect(completionPrefix('x {{ to', 7)).toEqual({ start: 5, partial: 'to' });
    expect(completionPrefix('{{done}} rest', 13)).toBeNull();
    expect(completionPrefix('no braces', 9)).toBeNull();
  });

  it('inserts the name and closes the braces once', () => {
    expect(applyCompletion('{{ba/users', 4, 2, 'baseUrl')).toEqual({ text: '{{baseUrl}}/users', caret: 11 });
    expect(applyCompletion('{{ba}}/users', 4, 2, 'baseUrl')).toEqual({ text: '{{baseUrl}}/users', caret: 11 });
  });

  it('knows environment and dynamic variables', () => {
    const ctx = makeVariableContext([{ name: 'token', source: 'Dev', secret: true }]);
    expect(ctx.isKnown('token')).toBe(true);
    expect(ctx.isKnown('$guid')).toBe(true);
    expect(ctx.isKnown('missing')).toBe(false);
  });
});

describe('request editing helpers', () => {
  it('converts bodies and carries text and fields over', () => {
    expect(convertBody({ type: 'json', text: '{"a":1}' }, 'text')).toEqual({ type: 'text', text: '{"a":1}' });
    expect(convertBody({ type: 'none' }, 'json')).toEqual({ type: 'json', text: '{\n  \n}' });
    const form = convertBody({ type: 'form-urlencoded', fields: [{ id: 'f', key: 'a', value: '1', enabled: true }] }, 'multipart');
    expect(form).toEqual({ type: 'multipart', fields: [{ id: 'f', key: 'a', value: '1', enabled: true, kind: 'text' }] });
    const back = convertBody({ type: 'multipart', fields: [{ id: 'm', key: 'file', value: '/x', enabled: true, kind: 'file' }, { id: 't', key: 'n', value: 'v', enabled: true, kind: 'text' }] }, 'form-urlencoded');
    expect(back).toEqual({ type: 'form-urlencoded', fields: [{ id: 't', key: 'n', value: 'v', enabled: true }] });
  });

  it('offers operators that make sense for each assertion subject', () => {
    expect(operatorsFor('schema')).toEqual(['isValid']);
    expect(operatorsFor('status')).toContain('lessThan');
    expect(operatorsFor('status')).not.toContain('contains');
    expect(operatorsFor('jsonPath')).toContain('isType');
    expect(operatorsFor('jsonPath')).not.toContain('isValid');
  });

  it('renders a breaking-change report as Markdown grouped by severity', () => {
    const md = reportAsMarkdown({
      oldName: 'v1',
      newName: 'v2',
      changes: [
        { severity: 'info', operation: 'GET /a', location: '', message: 'Operation added.' },
        { severity: 'breaking', operation: 'GET /b', location: 'response 200', message: 'Property removed.' },
      ],
    });
    expect(md).toBe('# API changes: v1 → v2\n\n## Breaking (1)\n\n- **GET /b** `response 200` Property removed.\n\n## Info (1)\n\n- **GET /a** Operation added.\n');
  });
});
