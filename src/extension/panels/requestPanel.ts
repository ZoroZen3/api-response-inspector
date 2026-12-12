// The request editor/inspector panel: one webview per request.

import * as vscode from 'vscode';
import path from 'node:path';
import type { ApiRequest, ExecutionResult } from '../../shared/models';
import type { EnvironmentSummary, HistoryItemSummary, RequestInbound, RequestOutbound, RequestViewState, VariableInfo } from '../../shared/messages';
import { cloneJson, createRequest } from '../../shared/defaults';
import { newId } from '../../shared/ids';
import { authSecretFields, describeSecret, resolveEffectiveAuth } from '../../authentication/auth';
import { authChain, findItem, findRequest, insertItem, updateRequest } from '../../collections/collectionOps';
import { secretKeys } from '../../storage/secretStore';
import { inferSchema } from '../../schema-validator/infer';
import { renderResponseReport } from '../../reports/html';
import { scrubResult } from '../../runner/executor';
import { truncate } from '../../shared/format';
import { parseRequestMessage } from '../protocol';
import type { Services } from '../services';
import { defaultRequestSettings } from '../config';
import { pickCollectionAndFolder } from '../pickers';
import { handleCommonMessage, renderWebviewHtml, webviewOptions, writeReport } from './base';
import type { DiffContentProvider } from '../diffProvider';

export const REQUEST_VIEW_TYPE = 'apiInspector.request';

export interface PanelHub {
  openCompare(left: { label: string; timestamp: number; status?: number; body: string }, right: { label: string; timestamp: number; status?: number; body: string }): void;
  createMonitorFor(collectionId: string, requestId: string): Promise<void>;
}

export interface OpenRequestOptions {
  request: ApiRequest;
  collectionId?: string;
  lastResult?: ExecutionResult;
  dirty?: boolean;
  /** Opens a separate panel even if the request is already open. */
  forceNew?: boolean;
}

interface PersistedState {
  request: ApiRequest;
  collectionId?: string;
  dirty: boolean;
}

const AUTH_LABELS: Record<string, string> = {
  none: 'No auth',
  bearer: 'Bearer token',
  basic: 'Basic auth',
  apiKey: 'API key',
  custom: 'Custom headers',
};

export class RequestPanelManager implements vscode.WebviewPanelSerializer {
  private readonly panels = new Set<RequestPanel>();
  private lastActive: RequestPanel | undefined;

  constructor(
    private readonly services: Services,
    private readonly extensionUri: vscode.Uri,
    readonly diff: DiffContentProvider,
    readonly hub: PanelHub,
  ) {
    services.environments.onDidChange(() => this.forEach((p) => void p.pushEnvironment()));
    services.schemas.onDidChange(() => this.forEach((p) => p.pushSchemas()));
    services.collections.onDidChange(() => this.forEach((p) => p.onCollectionsChanged()));
    services.history.onDidChange(() => this.forEach((p) => p.pushHistory()));
  }

  private forEach(fn: (p: RequestPanel) => void): void {
    for (const p of this.panels) fn(p);
  }

  open(options: OpenRequestOptions): RequestPanel {
    if (!options.forceNew) {
      for (const p of this.panels) {
        if (p.request.id === options.request.id) {
          p.reveal();
          if (options.lastResult) p.showResult(options.lastResult);
          return p;
        }
      }
    }
    const panel = vscode.window.createWebviewPanel(REQUEST_VIEW_TYPE, 'Request', vscode.ViewColumn.Active, webviewOptions(this.extensionUri));
    return this.attach(panel, options);
  }

  private attach(panel: vscode.WebviewPanel, options: OpenRequestOptions): RequestPanel {
    const rp = new RequestPanel(this.services, this, panel, this.extensionUri, options);
    this.panels.add(rp);
    this.lastActive = rp;
    panel.onDidChangeViewState(() => {
      if (panel.active) this.lastActive = rp;
    });
    panel.onDidDispose(() => {
      this.panels.delete(rp);
      if (this.lastActive === rp) this.lastActive = undefined;
    });
    return rp;
  }

  active(): RequestPanel | undefined {
    for (const p of this.panels) if (p.isActive()) return p;
    return this.lastActive;
  }

  /** Called when a request was deleted from a collection. */
  detach(requestIds: Set<string>): void {
    for (const p of this.panels) if (requestIds.has(p.request.id)) p.markDetached();
  }

  async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
    panel.webview.options = webviewOptions(this.extensionUri);
    const s = state as Partial<PersistedState> | undefined;
    const request = s?.request && typeof s.request === 'object' ? (s.request as ApiRequest) : createRequest({}, defaultRequestSettings());
    this.attach(panel, { request, ...(s?.collectionId ? { collectionId: s.collectionId } : {}), dirty: s?.dirty ?? false });
  }
}

export class RequestPanel {
  request: ApiRequest;
  private collectionId: string | undefined;
  private dirty: boolean;
  private lastResult: ExecutionResult | undefined;
  private abort: AbortController | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly services: Services,
    private readonly manager: RequestPanelManager,
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    options: OpenRequestOptions,
  ) {
    this.request = cloneJson(options.request);
    this.collectionId = options.collectionId;
    this.dirty = options.dirty ?? false;
    this.lastResult = options.lastResult;
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'activity-bar.svg');
    panel.webview.html = renderWebviewHtml(panel.webview, extensionUri, 'Request', { view: 'request' });
    this.updateTitle();
    this.disposables.push(
      panel.webview.onDidReceiveMessage((raw) => void this.onMessage(raw)),
      panel.onDidDispose(() => this.dispose()),
    );
  }

  reveal(): void {
    this.panel.reveal();
  }

  isActive(): boolean {
    return this.panel.active;
  }

  postCommand(command: 'send' | 'save' | 'focusUrl'): void {
    this.post({ type: 'command', command });
  }

  private post(message: RequestOutbound): void {
    void this.panel.webview.postMessage(message);
  }

  private updateTitle(): void {
    const name = this.request.name || 'Request';
    this.panel.title = `${this.dirty ? '● ' : ''}${this.request.method} ${name}`;
  }

  private collection() {
    return this.collectionId ? this.services.collections.get(this.collectionId) : undefined;
  }

  markDetached(): void {
    this.collectionId = undefined;
    this.dirty = true;
    this.updateTitle();
    this.post({ type: 'requestReplaced', request: this.request, dirty: true });
    this.post({ type: 'notify', level: 'warning', message: 'This request was deleted from its collection. Save it to keep it.' });
  }

  showResult(result: ExecutionResult): void {
    this.lastResult = result;
    this.post({ type: 'result', result });
  }

  onCollectionsChanged(): void {
    const collection = this.collection();
    if (this.collectionId && !collection) {
      this.markDetached();
      return;
    }
    if (!collection) return;
    const stored = findRequest(collection, this.request.id);
    if (!stored) return;
    // Pick up renames made in the tree without clobbering unsaved edits.
    if (!this.dirty && JSON.stringify(stored) !== JSON.stringify(this.request)) {
      this.request = cloneJson(stored);
      this.updateTitle();
      this.post({ type: 'requestReplaced', request: this.request, dirty: false, ...this.locationInfo() });
    } else if (stored.name !== this.request.name) {
      this.request = { ...this.request, name: stored.name };
      this.updateTitle();
      this.post({ type: 'requestReplaced', request: this.request, dirty: this.dirty, ...this.locationInfo() });
    }
    void this.pushSecrets();
  }

  private locationInfo(): { collectionName?: string; location?: string[] } {
    const collection = this.collection();
    if (!collection) return {};
    const found = findItem(collection, this.request.id);
    return { collectionName: collection.name, location: found?.ancestors.map((a) => a.name) ?? [] };
  }

  // ---------------------------------------------------------------------------

  private async buildState(): Promise<RequestViewState> {
    const spec = this.request.openapi ? this.services.specs.get(this.request.openapi.specId) : undefined;
    return {
      request: this.request,
      ...(this.collectionId ? { collectionId: this.collectionId } : {}),
      ...this.locationInfo(),
      dirty: this.dirty,
      environment: await this.environmentSummary(),
      secrets: await this.secretStates(),
      ...this.inheritedAuth(),
      schemas: this.schemaList(),
      baseline: this.baselineInfo(),
      ...(this.lastResult ? { lastResult: this.lastResult } : {}),
      history: this.historyList(),
      ...(this.request.openapi
        ? { openapi: { specTitle: spec?.title ?? 'Removed spec', operationKey: this.request.openapi.operationKey, missing: !spec } }
        : {}),
      scriptsAllowed: {
        trusted: vscode.workspace.isTrusted,
        enabled: vscode.workspace.getConfiguration('apiInspector').get<boolean>('scripts.enabled', true),
      },
    };
  }

  private async environmentSummary(): Promise<EnvironmentSummary> {
    const env = this.services.environments;
    const state = env.getState();
    const active = env.getActive();
    const variables = new Map<string, VariableInfo>();
    const add = (name: string, source: string, secret: boolean, value?: string) => {
      if (!name || variables.has(name)) return;
      variables.set(name, { name, source, secret, ...(secret || value === undefined ? {} : { preview: truncate(value, 80) }) });
    };
    for (const [k, v] of env.runtime) add(k, 'runtime', false, v);
    if (active) {
      if (active.baseUrl) add('baseUrl', active.name, false, active.baseUrl);
      for (const v of active.variables) if (v.enabled) add(v.key, active.name, v.secret, v.value);
    }
    const collection = this.collection();
    if (collection) for (const v of collection.variables) if (v.enabled) add(v.key, `collection ${collection.name}`, false, v.value);
    for (const v of state.globals.variables) if (v.enabled) add(v.key, 'globals', v.secret, v.value);
    return {
      activeId: state.activeEnvironmentId,
      activeName: active?.name ?? null,
      environments: state.environments.map((e) => ({ id: e.id, name: e.name })),
      variables: [...variables.values()],
    };
  }

  private async secretStates(): Promise<RequestViewState['secrets']> {
    const out: RequestViewState['secrets'] = {};
    for (const field of authSecretFields(this.request.auth)) {
      out[field] = describeSecret(await this.services.secrets.get(secretKeys.auth(this.request.id, field)));
    }
    return out;
  }

  private inheritedAuth(): { inheritedAuth?: string } {
    if (this.request.auth.type !== 'inherit') return {};
    const collection = this.collection();
    if (!collection) return { inheritedAuth: 'Not in a collection: there is nothing to inherit, so no auth is sent.' };
    const effective = resolveEffectiveAuth(authChain(collection, this.request));
    if (effective.auth.type === 'none') return { inheritedAuth: 'Nothing to inherit: the collection and folders use no auth.' };
    const owner = effective.ownerId === collection.id ? `collection "${collection.name}"` : `folder "${findItem(collection, effective.ownerId)?.item.kind === 'folder' ? (findItem(collection, effective.ownerId)!.item as { name: string }).name : '?'}"`;
    return { inheritedAuth: `Inherits ${AUTH_LABELS[effective.auth.type] ?? effective.auth.type} from ${owner}.` };
  }

  private schemaList(): RequestViewState['schemas'] {
    return this.services.schemas
      .list()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({ id: s.id, name: s.name }));
  }

  private baselineInfo(): RequestViewState['baseline'] {
    const b = this.services.baselines.get(this.request.id);
    return b ? { timestamp: b.timestamp } : null;
  }

  private historyList(): HistoryItemSummary[] {
    return this.services.history
      .list()
      .filter((e) => e.request.id === this.request.id)
      .slice(0, 30)
      .map((e) => ({
        id: e.id,
        timestamp: e.timestamp,
        ...(e.status !== undefined ? { status: e.status } : {}),
        ...(e.durationMs !== undefined ? { durationMs: e.durationMs } : {}),
        ...(e.errorCode ? { errorCode: e.errorCode } : {}),
        hasBody: e.hasBody,
      }));
  }

  async pushEnvironment(): Promise<void> {
    this.post({ type: 'environment', environment: await this.environmentSummary() });
  }

  pushSchemas(): void {
    this.post({ type: 'schemas', schemas: this.schemaList(), attachedId: this.request.schemaId ?? null });
  }

  pushHistory(): void {
    this.post({ type: 'history', history: this.historyList() });
  }

  private async pushSecrets(): Promise<void> {
    this.post({ type: 'secrets', secrets: await this.secretStates(), ...this.inheritedAuth() });
  }

  private setDraft(request: ApiRequest, dirty = true): void {
    const authChanged = JSON.stringify(request.auth) !== JSON.stringify(this.request.auth);
    this.request = request;
    if (dirty !== this.dirty) {
      this.dirty = dirty;
      this.post({ type: 'dirty', dirty });
    }
    this.updateTitle();
    if (authChanged) void this.pushSecrets();
  }

  // ---------------------------------------------------------------------------

  private async onMessage(raw: unknown): Promise<void> {
    const parsed = parseRequestMessage(raw);
    if (!parsed.ok) {
      this.services.logger.warn(parsed.error);
      return;
    }
    const msg = parsed.message;
    try {
      if (await handleCommonMessage(msg, this.services)) return;
      await this.handle(msg);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.services.logger.error(`Request panel: ${message}`);
      this.post({ type: 'notify', level: 'error', message });
    }
  }

  private async handle(msg: RequestInbound): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.post({ type: 'init', state: await this.buildState() });
        return;
      case 'updateDraft':
        this.setDraft(msg.request, true);
        return;
      case 'send':
        this.setDraft(msg.request, this.dirty || JSON.stringify(msg.request) !== JSON.stringify(this.request));
        await this.send();
        return;
      case 'cancel':
        this.abort?.abort();
        return;
      case 'save':
        await this.save(msg.request, false);
        return;
      case 'saveAs':
        await this.save(msg.request, true);
        return;
      case 'setSecret': {
        const value = await vscode.window.showInputBox({
          title: msg.label,
          prompt: 'Stored in VS Code secure storage, never in the collection file. You can use {{variables}}.',
          password: true,
          ignoreFocusOut: true,
        });
        if (value === undefined) return;
        await this.services.secrets.store(secretKeys.auth(this.request.id, msg.field), value);
        await this.pushSecrets();
        return;
      }
      case 'clearSecret':
        await this.services.secrets.delete(secretKeys.auth(this.request.id, msg.field));
        await this.pushSecrets();
        return;
      case 'pickFile': {
        const uris = await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: 'Attach' });
        if (uris?.[0]) this.post({ type: 'filePicked', fieldId: msg.fieldId, path: uris[0].fsPath });
        return;
      }
      case 'generateSchema':
        await this.generateSchema();
        return;
      case 'importSchema':
        await this.importSchema();
        return;
      case 'attachSchema': {
        const next = { ...this.request };
        if (msg.schemaId) next.schemaId = msg.schemaId;
        else delete next.schemaId;
        this.setDraft(next);
        this.post({ type: 'requestReplaced', request: this.request, dirty: this.dirty });
        this.pushSchemas();
        return;
      }
      case 'setBaseline': {
        const body = this.lastResult?.response?.body.text;
        if (body === undefined || !this.lastResult?.response) throw new Error('Send the request first. The baseline is taken from a text response.');
        await this.services.baselines.save({ version: 1, requestId: this.request.id, timestamp: Date.now(), status: this.lastResult.response.status, bodyText: body });
        this.post({ type: 'baseline', baseline: this.baselineInfo() });
        vscode.window.setStatusBarMessage('$(check) Baseline saved; later responses are compared with it', 3000);
        return;
      }
      case 'clearBaseline':
        await this.services.baselines.delete(this.request.id);
        this.post({ type: 'baseline', baseline: null });
        return;
      case 'diffBaselineNative': {
        const baseline = this.services.baselines.get(this.request.id);
        const current = this.lastResult?.response?.body.text;
        if (!baseline || current === undefined) throw new Error('Both a baseline and a current response are needed.');
        await this.manager.diff.openDiff(
          { label: 'baseline', body: baseline.bodyText },
          { label: 'current', body: current },
          `${this.request.name}: baseline ↔ current`,
        );
        return;
      }
      case 'compareWithHistory': {
        const entry = this.services.history.get(msg.historyId);
        const stored = await this.services.history.getResult(msg.historyId);
        const current = this.lastResult?.response;
        if (!entry || !stored?.response?.body.text) throw new Error('That history entry has no stored body.');
        if (!current?.body.text && current?.body.text !== '') throw new Error('Send the request first.');
        this.manager.hub.openCompare(
          { label: `${new Date(entry.timestamp).toLocaleString()}`, timestamp: entry.timestamp, status: stored.response.status, body: stored.response.body.text },
          { label: 'Current response', timestamp: current.timestamp, status: current.status, body: current.body.text ?? '' },
        );
        return;
      }
      case 'loadHistoryResult': {
        const stored = await this.services.history.getResult(msg.historyId);
        if (!stored) throw new Error('History entry not found.');
        this.showResult(stored);
        return;
      }
      case 'exportReport': {
        if (!this.lastResult) throw new Error('Send the request first.');
        // Remove secrets we sent that the server echoed back (as history does).
        const report = renderResponseReport(this.request.name, scrubResult(this.lastResult, this.services.scrubber));
        await writeReport(report, `${this.request.name || 'response'}-report.html`);
        return;
      }
      case 'switchEnvironment':
        await vscode.commands.executeCommand('apiInspector.env.switch');
        return;
      case 'createMonitor':
        if (!this.collectionId || this.dirty) throw new Error('Save the request to a collection first. Monitors run saved requests.');
        await this.manager.hub.createMonitorFor(this.collectionId, this.request.id);
        return;
      case 'saveAsTemplate': {
        const name = await vscode.window.showInputBox({ title: 'Save as template', value: msg.request.name, prompt: 'Template name' });
        if (!name) return;
        const template = cloneJson(msg.request);
        await this.services.templates.save({ id: newId(), name: name.trim(), request: template, createdAt: Date.now() });
        vscode.window.setStatusBarMessage(`$(check) Template "${name}" saved`, 3000);
        return;
      }
      default:
        return;
    }
  }

  private async send(): Promise<void> {
    if (this.abort) this.abort.abort();
    const controller = new AbortController();
    this.abort = controller;
    this.post({ type: 'requestStarted' });
    const collection = this.collection();
    const inCollection = collection && findRequest(collection, this.request.id);
    const result = await this.services.executor.execute(this.request, {
      ...(inCollection ? { collectionId: collection.id } : {}),
      signal: controller.signal,
      interactive: true,
    });
    if (this.abort === controller) this.abort = undefined;
    this.lastResult = result;
    this.post({ type: 'result', result });
    void this.pushEnvironment();
  }

  private async save(request: ApiRequest, saveAs: boolean): Promise<void> {
    this.request = request;
    const collection = this.collection();
    if (!saveAs && collection && findRequest(collection, request.id)) {
      await this.services.collections.save(updateRequest(collection, request));
      this.setDraft(request, false);
      vscode.window.setStatusBarMessage(`$(check) Saved to ${collection.name}`, 2500);
      return;
    }
    const target = await pickCollectionAndFolder(this.services, saveAs ? 'Save request as…' : 'Save request');
    if (!target) return;
    const name = await vscode.window.showInputBox({ title: 'Request name', value: request.name, validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
    if (!name) return;
    let toSave: ApiRequest = { ...cloneJson(request), name: name.trim() };
    if (saveAs && collection && findRequest(collection, request.id)) {
      // "Save as" from a saved request creates an independent copy.
      const oldId = toSave.id;
      toSave = { ...toSave, id: newId() };
      for (const field of authSecretFields(toSave.auth)) {
        const v = await this.services.secrets.get(secretKeys.auth(oldId, field));
        if (v !== undefined) await this.services.secrets.store(secretKeys.auth(toSave.id, field), v);
      }
    }
    await this.services.collections.save(insertItem(target.collection, target.parentId, { kind: 'request', request: toSave }));
    this.collectionId = target.collection.id;
    this.setDraft(toSave, false);
    this.post({ type: 'requestReplaced', request: toSave, dirty: false, ...this.locationInfo() });
    await this.pushSecrets();
    vscode.window.setStatusBarMessage(`$(check) Saved to ${target.collection.name}`, 2500);
  }

  private async generateSchema(): Promise<void> {
    const text = this.lastResult?.response?.body.text;
    if (text === undefined) throw new Error('Send the request first. A JSON response is needed.');
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error('The response body is not valid JSON.');
    }
    const name = await vscode.window.showInputBox({ title: 'Generate JSON Schema from response', value: `${this.request.name} response`, prompt: 'Schema name' });
    if (!name) return;
    const strict = await vscode.window.showQuickPick(
      [
        { label: 'Allow extra properties', description: 'New fields in future responses are accepted', strict: false },
        { label: 'Strict', description: 'Unexpected properties are reported', strict: true },
      ],
      { title: 'Schema strictness' },
    );
    if (!strict) return;
    const schema = inferSchema(value, { title: name, strictObjects: strict.strict });
    const id = newId();
    await this.services.schemas.save({ version: 1, id, name: name.trim(), schema, createdAt: Date.now() });
    this.setDraft({ ...this.request, schemaId: id });
    this.post({ type: 'requestReplaced', request: this.request, dirty: this.dirty });
    this.pushSchemas();
    const open = await vscode.window.showInformationMessage(`Schema "${name}" was created and attached. Responses are now validated against it.`, 'Open Schema');
    if (open) {
      const doc = await vscode.workspace.openTextDocument({ content: JSON.stringify(schema, null, 2), language: 'json' });
      await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
    }
  }

  private async importSchema(): Promise<void> {
    const uris = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'JSON Schema': ['json'] }, openLabel: 'Import Schema' });
    if (!uris?.[0]) return;
    const text = Buffer.from(await vscode.workspace.fs.readFile(uris[0])).toString('utf8');
    let schema: unknown;
    try {
      schema = JSON.parse(text);
    } catch (err) {
      throw new Error(`Not valid JSON: ${(err as Error).message}`, { cause: err });
    }
    if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) throw new Error('A JSON Schema must be an object.');
    const problems = this.services.validator.checkSchema(schema as Record<string, unknown>);
    if (problems.length > 0) throw new Error(`The schema is invalid: ${problems[0]}`);
    const id = newId();
    const name = (typeof (schema as { title?: unknown }).title === 'string' ? (schema as { title: string }).title : '') || path.basename(uris[0].fsPath, '.json');
    await this.services.schemas.save({ version: 1, id, name, schema: schema as Record<string, unknown>, createdAt: Date.now() });
    this.setDraft({ ...this.request, schemaId: id });
    this.post({ type: 'requestReplaced', request: this.request, dirty: this.dirty });
    this.pushSchemas();
  }

  dispose(): void {
    this.abort?.abort();
    for (const d of this.disposables) d.dispose();
  }
}

