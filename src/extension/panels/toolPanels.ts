// Secondary panels: collection runner, response comparison, OpenAPI endpoint
// documentation, breaking-change report and the monitor dashboard.

import * as vscode from 'vscode';
import type { ApiRequest, RunSummary } from '../../shared/models';
import type {
  BreakingInit,
  CompareInit,
  CompareSide,
  InitialPayload,
  MonitorView,
  OpenApiDocInit,
  RunnerInit,
} from '../../shared/messages';
import { DEFAULT_RUN_OPTIONS } from '../../shared/defaults';
import { buildDisplayUrl } from '../../shared/urlParams';
import { diffBodies } from '../../response-diff/jsonDiff';
import { renderRunReport } from '../../reports/html';
import { dereference } from '../../openapi/parse';
import { findOperation } from '../../openapi/operations';
import { requestFromOperation } from '../../openapi/requestGen';
import { findRequest, walkRequests } from '../../collections/collectionOps';
import { parseCommonMessage, parseCompareMessage, parseMonitorMessage, parseOpenApiDocMessage, parseRunnerMessage } from '../protocol';
import type { Services } from '../services';
import type { DiffContentProvider } from '../diffProvider';
import { handleCommonMessage, renderWebviewHtml, saveContentToFile, webviewOptions, writeReport } from './base';

function createPanel(viewType: string, title: string, extensionUri: vscode.Uri, payload: InitialPayload): vscode.WebviewPanel {
  const panel = vscode.window.createWebviewPanel(viewType, title, vscode.ViewColumn.Active, webviewOptions(extensionUri));
  panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'activity-bar.svg');
  panel.webview.html = renderWebviewHtml(panel.webview, extensionUri, title, payload);
  return panel;
}

function notifyError(panel: vscode.WebviewPanel, err: unknown): void {
  void panel.webview.postMessage({ type: 'notify', level: 'error', message: err instanceof Error ? err.message : String(err) });
}

export interface ToolPanelDeps {
  services: Services;
  extensionUri: vscode.Uri;
  diff: DiffContentProvider;
  openRequest: (collectionId: string, requestId: string) => void;
}

// --- Runner -------------------------------------------------------------------

export function openRunner(deps: ToolPanelDeps, collectionId: string, folderId: string | null): void {
  const { services } = deps;
  const collection = services.collections.get(collectionId);
  if (!collection) throw new Error('Collection not found.');
  let items = collection.items;
  let name = collection.name;
  if (folderId) {
    const stack = [...collection.items];
    let found;
    while (stack.length && !found) {
      const item = stack.shift()!;
      if (item.kind === 'folder') {
        if (item.id === folderId) found = item;
        else stack.push(...item.items);
      }
    }
    if (!found || found.kind !== 'folder') throw new Error('Folder not found.');
    items = found.items;
    name = `${collection.name} / ${found.name}`;
  }
  const requests = [...walkRequests(items)];
  if (requests.length === 0) throw new Error('There are no requests to run here.');
  const init: RunnerInit = {
    name,
    collectionId,
    requests: requests.map(({ request, ancestors }) => ({
      id: request.id,
      name: request.name,
      method: request.method,
      url: buildDisplayUrl(request.url, request.params),
      path: ancestors.map((a) => a.name).join(' / '),
    })),
    options: DEFAULT_RUN_OPTIONS,
    environmentName: services.environments.getActive()?.name ?? null,
  };
  const panel = createPanel('apiInspector.runner', `Run: ${name}`, deps.extensionUri, { view: 'runner', init });
  let controller: AbortController | undefined;
  let lastSummary: RunSummary | undefined;
  panel.onDidDispose(() => controller?.abort());
  panel.webview.onDidReceiveMessage(async (raw) => {
    const parsed = parseRunnerMessage(raw);
    if (!parsed.ok) return services.logger.warn(parsed.error);
    const msg = parsed.message;
    try {
      if (await handleCommonMessage(msg, services)) return;
      switch (msg.type) {
        case 'startRun': {
          if (controller) return;
          const latest = services.collections.get(collectionId);
          if (!latest) throw new Error('The collection was deleted.');
          const selected = new Set(msg.requestIds);
          const toRun: ApiRequest[] = [...walkRequests(latest.items)].map((r) => r.request).filter((r) => selected.has(r.id));
          if (toRun.length === 0) throw new Error('Select at least one request.');
          controller = new AbortController();
          void panel.webview.postMessage({ type: 'runState', running: true });
          services.logger.info(`Running ${toRun.length} request(s) from "${name}" × ${msg.options.iterations}`);
          try {
            lastSummary = await services.runner.run({
              name,
              collectionId,
              requests: toRun,
              options: msg.options,
              signal: controller.signal,
              onProgress: (summary) => {
                lastSummary = summary;
                void panel.webview.postMessage({ type: 'runProgress', summary });
              },
            });
          } finally {
            controller = undefined;
            void panel.webview.postMessage({ type: 'runState', running: false });
          }
          return;
        }
        case 'cancelRun':
          controller?.abort();
          return;
        case 'exportRunReport':
          if (!lastSummary) throw new Error('Run the requests first.');
          await writeReport(renderRunReport(lastSummary), `${name.replace(/[\\/]/g, '-')}-run-report.html`);
          return;
        case 'exportRunJson':
          if (!lastSummary) throw new Error('Run the requests first.');
          await saveContentToFile(JSON.stringify(lastSummary, null, 2), `${name.replace(/[\\/]/g, '-')}-run.json`, 'utf8');
          return;
        case 'openRequest':
          deps.openRequest(collectionId, msg.requestId);
          return;
      }
    } catch (err) {
      notifyError(panel, err);
    }
  });
}

// --- Compare ----------------------------------------------------------------------

export function openCompare(deps: ToolPanelDeps, left: CompareSide, right: CompareSide): void {
  const { services } = deps;
  const init: CompareInit = { left, right, diff: diffBodies(left.body, right.body) };
  const panel = createPanel('apiInspector.compare', 'Compare Responses', deps.extensionUri, { view: 'compare', init });
  panel.webview.onDidReceiveMessage(async (raw) => {
    const parsed = parseCompareMessage(raw);
    if (!parsed.ok) return services.logger.warn(parsed.error);
    const msg = parsed.message;
    try {
      if (await handleCommonMessage(msg, services)) return;
      if (msg.type === 'rediff') {
        const diff = diffBodies(left.body, right.body, {
          ...(msg.arrayKey.trim() ? { arrayMatch: { key: msg.arrayKey.trim() } } : {}),
          ignorePaths: msg.ignorePaths.map((p) => p.trim()).filter(Boolean),
        });
        void panel.webview.postMessage({ type: 'diff', diff });
      } else if (msg.type === 'openNativeDiff') {
        await deps.diff.openDiff({ label: left.label, body: left.body }, { label: right.label, body: right.body }, `${left.label} ↔ ${right.label}`);
      }
    } catch (err) {
      notifyError(panel, err);
    }
  });
}

// --- OpenAPI docs ---------------------------------------------------------------------

export function openOperationDoc(deps: ToolPanelDeps, specId: string, operationKey: string, createRequest: (request: ApiRequest) => void): void {
  const { services } = deps;
  const spec = services.specs.get(specId);
  if (!spec) throw new Error('Spec not found.');
  const op = findOperation(spec.document, operationKey);
  if (!op) throw new Error('Operation not found.');
  const init: OpenApiDocInit = {
    specId,
    specTitle: spec.title,
    specVersion: spec.specVersion,
    serverUrl: spec.serverUrl,
    operation: dereference(op, spec.document),
  };
  const panel = createPanel('apiInspector.openapiDoc', operationKey, deps.extensionUri, { view: 'openapiDoc', init });
  panel.webview.onDidReceiveMessage(async (raw) => {
    const parsed = parseOpenApiDocMessage(raw);
    if (!parsed.ok) return services.logger.warn(parsed.error);
    try {
      if (await handleCommonMessage(parsed.message, services)) return;
      if (parsed.message.type === 'createRequest') createRequest(requestFromOperation(op, specId));
    } catch (err) {
      notifyError(panel, err);
    }
  });
}

// --- Breaking changes -------------------------------------------------------------------

export function openBreakingReport(deps: ToolPanelDeps, init: BreakingInit): void {
  const panel = createPanel('apiInspector.breaking', 'Breaking Changes', deps.extensionUri, { view: 'breaking', init });
  panel.webview.onDidReceiveMessage(async (raw) => {
    const parsed = parseCommonMessage(raw);
    if (!parsed.ok) return deps.services.logger.warn(parsed.error);
    try {
      await handleCommonMessage(parsed.message, deps.services);
    } catch (err) {
      notifyError(panel, err);
    }
  });
}

// --- Monitors --------------------------------------------------------------------------

export class MonitorDashboard {
  private panel: vscode.WebviewPanel | undefined;

  constructor(private readonly deps: ToolPanelDeps) {
    deps.services.scheduler.onDidChange(() => this.push());
    deps.services.monitors.onDidChange(() => this.push());
  }

  views(): MonitorView[] {
    const { services } = this.deps;
    return services.monitors.list().map((definition) => {
      const state = services.scheduler.getState(definition);
      const collection = services.collections.get(definition.collectionId);
      const request = collection ? findRequest(collection, definition.requestId) : undefined;
      return {
        ...state,
        requestName: request?.name ?? '(deleted request)',
        collectionName: collection?.name ?? '(deleted collection)',
      };
    });
  }

  private push(): void {
    if (this.panel) void this.panel.webview.postMessage({ type: 'monitors', monitors: this.views() });
  }

  open(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    const { services } = this.deps;
    const panel = createPanel('apiInspector.monitors', 'Health Monitors', this.deps.extensionUri, { view: 'monitor', monitors: this.views() });
    this.panel = panel;
    panel.onDidDispose(() => (this.panel = undefined));
    panel.webview.onDidReceiveMessage(async (raw) => {
      const parsed = parseMonitorMessage(raw);
      if (!parsed.ok) return services.logger.warn(parsed.error);
      const msg = parsed.message;
      try {
        if (await handleCommonMessage(msg, services)) return;
        switch (msg.type) {
          case 'startMonitor':
            await vscode.commands.executeCommand('apiInspector.monitor.start', { kind: 'monitor', id: msg.id });
            return;
          case 'stopMonitor':
            await vscode.commands.executeCommand('apiInspector.monitor.stop', { kind: 'monitor', id: msg.id });
            return;
          case 'deleteMonitor':
            await vscode.commands.executeCommand('apiInspector.monitor.delete', { kind: 'monitor', id: msg.id });
            return;
          case 'openRequest':
            this.deps.openRequest(msg.collectionId, msg.requestId);
            return;
        }
      } catch (err) {
        notifyError(panel, err);
      }
    });
  }
}
