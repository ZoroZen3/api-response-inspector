import * as vscode from 'vscode';
import type { HistoryEntry } from '../../shared/models';
import type { CompareSide } from '../../shared/messages';
import { cloneRequestWithNewIds } from '../../shared/defaults';
import { findRequest, insertItem } from '../../collections/collectionOps';
import { copyAuthSecrets } from '../../authentication/auth';
import { REDACTED } from '../../shared/redaction';
import { safe } from '../ui';
import { pickCollectionAndFolder } from '../pickers';
import type { HistoryNode } from '../views/historyTree';
import type { CommandContext } from './context';

const COMPARE_CONTEXT_KEY = 'apiInspector.historyCompareSelected';

export function registerHistoryCommands(ctx: CommandContext): vscode.Disposable[] {
  const { services, panels } = ctx;
  let selectedForCompare: string | undefined;

  const entryOf = (node: HistoryNode | undefined): HistoryEntry => {
    if (node?.kind !== 'entry') throw new Error('Select a history entry.');
    const entry = services.history.get(node.id);
    if (!entry) throw new Error('This history entry no longer exists.');
    return entry;
  };

  const setSelected = (id: string | undefined) => {
    selectedForCompare = id;
    void vscode.commands.executeCommand('setContext', COMPARE_CONTEXT_KEY, id !== undefined);
  };

  const compareSide = async (entry: HistoryEntry): Promise<CompareSide> => {
    const result = await services.history.getResult(entry.id);
    const text = result?.response?.body.text;
    if (text === undefined) {
      throw new Error(
        `The response body of "${entry.request.name}" (${new Date(entry.timestamp).toLocaleString()}) was not stored. ` +
          'Check the apiInspector.history.saveResponseBodies and maxStoredBodyKB settings.',
      );
    }
    return {
      label: `${entry.request.method} ${entry.request.name} @ ${new Date(entry.timestamp).toLocaleTimeString()}`,
      timestamp: entry.timestamp,
      ...(entry.status !== undefined ? { status: entry.status } : {}),
      body: text,
    };
  };

  services.history.onDidChange(() => {
    if (selectedForCompare && !services.history.get(selectedForCompare)) setSelected(undefined);
  });

  return [
    vscode.commands.registerCommand(
      'apiInspector.history.open',
      safe('Open history entry', async (node: HistoryNode) => {
        const entry = entryOf(node);
        const result = await services.history.getResult(entry.id);
        const collection = entry.collectionId ? services.collections.get(entry.collectionId) : undefined;
        const saved = collection ? findRequest(collection, entry.request.id) : undefined;
        if (collection && saved) {
          // Show the stored response next to the current version of the saved request.
          panels.open({ request: saved, collectionId: collection.id, ...(result ? { lastResult: result } : {}) });
        } else {
          panels.open({ request: entry.request, ...(result ? { lastResult: result } : {}) });
        }
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.history.delete',
      safe('Delete history entry', async (node: HistoryNode) => {
        await services.history.delete(entryOf(node).id);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.history.clear',
      safe('Clear history', async () => {
        if (services.history.list().length === 0) return;
        const ok = await vscode.window.showWarningMessage('Clear all request history?', { modal: true, detail: 'Stored responses are deleted too. This cannot be undone.' }, 'Clear History');
        if (ok === 'Clear History') {
          await services.history.clear();
          setSelected(undefined);
        }
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.history.selectForCompare',
      safe('Select for compare', (node: HistoryNode) => {
        const entry = entryOf(node);
        if (!entry.hasBody) throw new Error('This entry has no stored response body to compare.');
        setSelected(entry.id);
        vscode.window.setStatusBarMessage(`$(diff) Selected "${entry.request.name}" for comparison. Right-click another entry and choose "Compare with Selected".`, 5000);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.history.compareWithSelected',
      safe('Compare responses', async (node: HistoryNode) => {
        const right = entryOf(node);
        const left = selectedForCompare ? services.history.get(selectedForCompare) : undefined;
        if (!left) throw new Error('First choose "Select for Compare" on another history entry.');
        if (left.id === right.id) throw new Error('Choose a different entry to compare with.');
        const [older, newer] = left.timestamp <= right.timestamp ? [left, right] : [right, left];
        ctx.openCompare(await compareSide(older), await compareSide(newer));
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.history.saveToCollection',
      safe('Save to collection', async (node: HistoryNode) => {
        const entry = entryOf(node);
        const target = await pickCollectionAndFolder(services, 'Save request to collection');
        if (!target) return;
        const name = await vscode.window.showInputBox({ title: 'Request name', value: entry.request.name || 'Request', validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
        if (!name) return;
        const request = cloneRequestWithNewIds(entry.request);
        request.name = name.trim();
        // Auth secrets are keyed by the original request id; carry them over.
        await copyAuthSecrets(services.secrets, entry.request.id, entry.request.auth, request.id, request.auth);
        await services.collections.save(insertItem(target.collection, target.parentId, { kind: 'request', request }));
        const redacted = JSON.stringify(entry.request).includes(REDACTED);
        if (redacted) {
          void vscode.window.showWarningMessage(
            `Saved "${request.name}". Some values were redacted in history and still read [REDACTED]; replace them with {{variables}} or auth settings.`,
          );
        }
        panels.open({ request, collectionId: target.collection.id });
      }),
    ),
  ];
}
