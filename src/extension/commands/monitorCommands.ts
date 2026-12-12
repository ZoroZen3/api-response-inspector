import * as vscode from 'vscode';
import type { MonitorDefinition } from '../../shared/models';
import { newId } from '../../shared/ids';
import { findRequest, walkRequests } from '../../collections/collectionOps';
import { executorConfig } from '../config';
import { safe } from '../ui';
import type { CollectionNode } from '../views/collectionsTree';
import type { MonitorNode } from '../views/monitorsTree';
import type { CommandContext } from './context';

const MIN_INTERVAL_SECONDS = 10;

/** Interactive monitor creation for a saved request (asks for whatever is missing). */
export async function createMonitorFlow(ctx: CommandContext, collectionId?: string, requestId?: string): Promise<void> {
  const { services } = ctx;
  if (!collectionId) {
    const collections = services.collections.sorted().filter((c) => [...walkRequests(c.items)].length > 0);
    if (collections.length === 0) {
      void vscode.window.showInformationMessage('Monitors run saved requests. Save a request to a collection first.');
      return;
    }
    const picked = await vscode.window.showQuickPick(collections.map((c) => ({ label: c.name, id: c.id })), { title: 'Create monitor: choose a collection' });
    if (!picked) return;
    collectionId = picked.id;
  }
  const collection = services.collections.get(collectionId);
  if (!collection) throw new Error('Collection not found.');
  if (!requestId) {
    const picked = await vscode.window.showQuickPick(
      [...walkRequests(collection.items)].map(({ request, ancestors }) => ({
        label: request.name,
        description: `${request.method} ${request.url}`,
        detail: ancestors.map((a) => a.name).join(' / ') || undefined,
        id: request.id,
      })),
      { title: 'Create monitor: choose a request' },
    );
    if (!picked) return;
    requestId = picked.id;
  }
  const request = findRequest(collection, requestId);
  if (!request) throw new Error('Request not found. Save the request to its collection first.');

  const name = await vscode.window.showInputBox({ title: 'Monitor name', value: request.name, validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
  if (!name) return;
  const interval = await vscode.window.showInputBox({
    title: 'Check interval (seconds)',
    value: '60',
    validateInput: (v) => (/^\d+$/.test(v.trim()) && Number(v) >= MIN_INTERVAL_SECONDS ? undefined : `Enter a whole number of at least ${MIN_INTERVAL_SECONDS}`),
  });
  if (!interval) return;
  const threshold = await vscode.window.showInputBox({
    title: 'Degraded when slower than (ms)',
    value: String(executorConfig().slowThresholdMs),
    validateInput: (v) => (/^\d+$/.test(v.trim()) && Number(v) > 0 ? undefined : 'Enter a positive whole number'),
  });
  if (!threshold) return;
  const definition: MonitorDefinition = {
    id: newId(),
    name: name.trim(),
    collectionId: collection.id,
    requestId: request.id,
    intervalSeconds: Number(interval),
    degradedThresholdMs: Number(threshold),
    running: true,
    createdAt: Date.now(),
  };
  await services.monitors.save(definition);
  services.scheduler.start(definition);
  const hasScripts = request.scripts.preRequest.trim() !== '' || request.scripts.postResponse.trim() !== '';
  void vscode.window.showInformationMessage(
    `Monitor "${definition.name}" started. Checks run while VS Code is open; results are kept in memory.${hasScripts ? ' Scripts run only if you have already allowed them ("Always Allow").' : ''}`,
    'Open Dashboard',
  ).then((choice) => {
    if (choice) ctx.dashboard.open();
  });
}

export function registerMonitorCommands(ctx: CommandContext): vscode.Disposable[] {
  const { services } = ctx;

  const definitionOf = (node: MonitorNode | undefined): MonitorDefinition => {
    if (!node) throw new Error('Select a monitor.');
    const def = services.monitors.get(node.id);
    if (!def) throw new Error('Monitor not found.');
    return def;
  };

  return [
    vscode.commands.registerCommand(
      'apiInspector.monitor.create',
      safe('Create monitor', async (node?: CollectionNode) => {
        if (node?.kind === 'request') await createMonitorFlow(ctx, node.collectionId, node.requestId);
        else await createMonitorFlow(ctx, node?.collectionId);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.monitor.start',
      safe('Start monitor', async (node?: MonitorNode) => {
        const def = { ...definitionOf(node), running: true };
        await services.monitors.save(def);
        services.scheduler.start(def);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.monitor.stop',
      safe('Stop monitor', async (node?: MonitorNode) => {
        const def = definitionOf(node);
        services.scheduler.stop(def.id);
        await services.monitors.save({ ...def, running: false });
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.monitor.delete',
      safe('Delete monitor', async (node?: MonitorNode) => {
        const def = definitionOf(node);
        const ok = await vscode.window.showWarningMessage(`Delete monitor "${def.name}"?`, { modal: true }, 'Delete');
        if (ok !== 'Delete') return;
        services.scheduler.forget(def.id);
        await services.monitors.delete(def.id);
      }),
    ),
    vscode.commands.registerCommand('apiInspector.monitor.openDashboard', safe('Open dashboard', () => ctx.dashboard.open())),
  ];
}
