// Extension entry point: creates services, views, panels and commands.

import * as vscode from 'vscode';
import { Services } from './services';
import { DIFF_SCHEME, DiffContentProvider } from './diffProvider';
import { REQUEST_VIEW_TYPE, RequestPanelManager, type PanelHub } from './panels/requestPanel';
import { MonitorDashboard, openBreakingReport, openCompare, openOperationDoc, openRunner, type ToolPanelDeps } from './panels/toolPanels';
import { CollectionsTreeProvider } from './views/collectionsTree';
import { HistoryTreeProvider } from './views/historyTree';
import { EnvironmentsTreeProvider } from './views/environmentsTree';
import { OpenApiTreeProvider } from './views/openapiTree';
import { MonitorsTreeProvider } from './views/monitorsTree';
import { EnvironmentStatusBar } from './statusBar';
import { extraCaCertificates, resumeMonitorsOnStartup } from './config';
import { safe } from './ui';
import { findRequest } from '../collections/collectionOps';
import type { CommandContext } from './commands/context';
import { registerCollectionCommands } from './commands/collectionCommands';
import { registerHistoryCommands } from './commands/historyCommands';
import { registerEnvironmentCommands } from './commands/environmentCommands';
import { registerOpenApiCommands } from './commands/openapiCommands';
import { createMonitorFlow, registerMonitorCommands } from './commands/monitorCommands';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const services = await Services.create(context);
  context.subscriptions.push(services);
  const { extensionUri } = context;

  const diff = new DiffContentProvider();
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diff));

  // Commands and panels refer to each other; `ctx` is assigned before any callback runs.
  // eslint-disable-next-line prefer-const
  let ctx: CommandContext;

  const openRequestById = (collectionId: string, requestId: string) => {
    const collection = services.collections.get(collectionId);
    const request = collection ? findRequest(collection, requestId) : undefined;
    if (!collection || !request) {
      void vscode.window.showWarningMessage('That request no longer exists.');
      return;
    }
    panels.open({ request, collectionId });
  };

  const toolDeps: ToolPanelDeps = { services, extensionUri, diff, openRequest: openRequestById };
  const dashboard = new MonitorDashboard(toolDeps);

  const hub: PanelHub = {
    openCompare: (left, right) => openCompare(toolDeps, left, right),
    createMonitorFor: (collectionId, requestId) => createMonitorFlow(ctx, collectionId, requestId),
  };
  const panels: RequestPanelManager = new RequestPanelManager(services, extensionUri, diff, hub);
  context.subscriptions.push(vscode.window.registerWebviewPanelSerializer(REQUEST_VIEW_TYPE, panels));

  ctx = {
    services,
    panels,
    dashboard,
    openRunner: (collectionId, folderId) => openRunner(toolDeps, collectionId, folderId),
    openCompare: (left, right) => openCompare(toolDeps, left, right),
    openOperationDoc: (specId, operationKey) =>
      openOperationDoc(toolDeps, specId, operationKey, () => {
        void vscode.commands.executeCommand('apiInspector.openapi.createRequest', { kind: 'operation', specId, operationKey });
      }),
    openBreaking: (init) => openBreakingReport(toolDeps, init),
    createMonitorFor: (collectionId, requestId) => createMonitorFlow(ctx, collectionId, requestId),
  };

  // --- Views ------------------------------------------------------------------
  const collectionsTree = new CollectionsTreeProvider(services.collections);
  context.subscriptions.push(
    vscode.window.createTreeView('apiInspector.collections', {
      treeDataProvider: collectionsTree,
      dragAndDropController: collectionsTree,
      showCollapseAll: true,
      canSelectMany: true,
    }),
    vscode.window.createTreeView('apiInspector.history', { treeDataProvider: new HistoryTreeProvider(services.history) }),
    vscode.window.createTreeView('apiInspector.environments', { treeDataProvider: new EnvironmentsTreeProvider(services.environments) }),
    vscode.window.createTreeView('apiInspector.openapi', { treeDataProvider: new OpenApiTreeProvider(services.specs), showCollapseAll: true }),
    vscode.window.createTreeView('apiInspector.monitors', { treeDataProvider: new MonitorsTreeProvider(services.monitors, services.scheduler) }),
    new EnvironmentStatusBar(services.environments),
  );

  // --- Commands -----------------------------------------------------------------
  context.subscriptions.push(
    ...registerCollectionCommands(ctx),
    ...registerHistoryCommands(ctx),
    ...registerEnvironmentCommands(ctx),
    ...registerOpenApiCommands(ctx),
    ...registerMonitorCommands(ctx),
    vscode.commands.registerCommand('apiInspector.showLogs', () => services.logger.show()),
    vscode.commands.registerCommand(
      'apiInspector.revokeScriptConsent',
      safe('Revoke script approvals', async () => {
        const ok = await vscode.window.showWarningMessage(
          'Revoke all script approvals?',
          { modal: true, detail: 'Every pre-request and post-response script will ask for approval again before it runs.' },
          'Revoke',
        );
        if (ok !== 'Revoke') return;
        await services.scriptPolicy.revokeAll();
        void vscode.window.showInformationMessage('Script approvals were revoked.');
      }),
    ),
  );

  // --- Monitors -------------------------------------------------------------------
  context.subscriptions.push(
    services.scheduler.onHealthChange(({ name, from, to, detail }) => {
      services.logger.info(`Monitor "${name}": ${from} → ${to}${detail ? ` (${detail})` : ''}`);
      if (to === 'down') {
        void vscode.window.showWarningMessage(`Monitor "${name}" is down${detail ? `: ${detail}` : ''}`, 'Open Dashboard').then((c) => {
          if (c) dashboard.open();
        });
      } else if (to === 'up' && from === 'down') {
        void vscode.window.showInformationMessage(`Monitor "${name}" recovered.`);
      } else if (to === 'degraded') {
        vscode.window.setStatusBarMessage(`$(warning) Monitor "${name}" is slow`, 8000);
      }
    }),
  );
  if (resumeMonitorsOnStartup()) {
    for (const def of services.monitors.list()) if (def.running) services.scheduler.start(def);
  }

  // --- Configuration --------------------------------------------------------------
  const checkCaFiles = () => {
    const { errors } = extraCaCertificates();
    for (const e of errors) services.logger.error(`Extra CA certificate: ${e}`);
    if (errors.length > 0) {
      void vscode.window.showWarningMessage(`Some extra CA certificate files could not be loaded (${errors.length}).`, 'Show Logs').then((c) => {
        if (c) services.logger.show();
      });
    }
  };
  checkCaFiles();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('apiInspector.tls.extraCaCertificates')) checkCaFiles();
    }),
  );

  services.logger.info('API Response Inspector activated.');
}

export function deactivate(): void {
  // Services (including running monitors) are disposed via context.subscriptions.
}
