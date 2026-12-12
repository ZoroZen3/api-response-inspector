// Structured comparison of two responses.

import { useState } from 'react';
import type { CompareInit, CompareOutbound } from '../../shared/messages';
import type { DiffResult } from '../../shared/models';
import { post, useHostMessages } from '../vscode';
import { Button, Field, Notice, StatusBadge, TextInput, formatDateTime, pushToast } from '../components/ui';
import { DiffChangeList } from './request/ResponsePanels';

export function CompareView({ init }: { init: CompareInit }) {
  const [diff, setDiff] = useState<DiffResult>(init.diff);
  const [arrayKey, setArrayKey] = useState('');
  const [ignore, setIgnore] = useState('');

  useHostMessages<CompareOutbound>((msg) => {
    if (msg.type === 'diff') setDiff(msg.diff);
    else if (msg.type === 'notify') pushToast(msg.level, msg.message);
  });

  const side = (s: CompareInit['left'], label: string) => (
    <div className="min-w-0 flex-1 rounded-[2px] border border-border p-2">
      <div className="text-[0.85em] text-muted">{label}</div>
      <div className="truncate font-semibold" title={s.label}>
        {s.label}
      </div>
      <div className="flex items-center gap-2 text-[0.9em]">
        {s.status !== undefined && <StatusBadge status={s.status} />}
        <span className="text-muted">{formatDateTime(s.timestamp)}</span>
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-4 scroll-thin">
      <div className="flex flex-wrap gap-3">
        {side(init.left, 'Before')}
        {side(init.right, 'After')}
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          post({ type: 'rediff', arrayKey, ignorePaths: ignore.split(/[\n,]/).map((p) => p.trim()).filter(Boolean) });
        }}
      >
        <Field label="Match array items by key" hint="e.g. id; otherwise items are compared by position">
          <TextInput value={arrayKey} onChange={(e) => setArrayKey(e.target.value)} placeholder="id" className="w-40" />
        </Field>
        <Field label="Ignore paths" hint="Comma-separated JSON paths; a path also ignores everything below it, e.g. $.timestamp, $.meta">
          <TextInput value={ignore} onChange={(e) => setIgnore(e.target.value)} placeholder="$.requestId" className="w-96" />
        </Field>
        <Button type="submit" variant="primary">
          Compare Again
        </Button>
        <Button onClick={() => post({ type: 'openNativeDiff' })}>Side-by-Side Text Diff</Button>
      </form>
      {diff.identical ? (
        <Notice tone="success">The two responses are identical{arrayKey || ignore ? ' with these options' : ''}.</Notice>
      ) : (
        <>
          <p>
            {diff.changes.length}
            {diff.truncated ? '+' : ''} difference(s): {diff.counts.added} added, {diff.counts.removed} removed, {diff.counts.changed} changed, {diff.counts['type-changed']} type change(s), {diff.counts['array-length']} array length change(s).
          </p>
          {diff.truncated && <Notice tone="warning">Only the first differences are listed.</Notice>}
          <DiffChangeList changes={diff.changes} />
        </>
      )}
    </div>
  );
}
