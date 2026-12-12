// Runs inside VS Code via @vscode/test-cli (see .vscode-test.mjs).

import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

const EXTENSION_ID = 'Zen.api-response-inspector';

function webviewTabs(viewTypeSuffix: string): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((g) => g.tabs)
    .filter((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith(viewTypeSuffix));
}

async function waitFor(check: () => boolean, timeoutMs = 10000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('API Response Inspector', () => {
  let extension: vscode.Extension<unknown>;

  before(async () => {
    const found = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(found, `extension ${EXTENSION_ID} is installed`);
    extension = found;
    await extension.activate();
  });

  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('activates', () => {
    assert.equal(extension.isActive, true);
  });

  it('registers every command declared in package.json', async () => {
    const declared = (extension.packageJSON as { contributes: { commands: Array<{ command: string }> } }).contributes.commands.map((c) => c.command);
    const registered = new Set(await vscode.commands.getCommands(true));
    const missing = declared.filter((c) => !registered.has(c));
    assert.deepEqual(missing, [], `commands without a handler: ${missing.join(', ')}`);
  });

  it('opens a request editor panel', async () => {
    await vscode.commands.executeCommand('apiInspector.newRequest');
    await waitFor(() => webviewTabs('apiInspector.request').length === 1);
    assert.equal(webviewTabs('apiInspector.request').length, 1);
  });

  it('opens the monitor dashboard once and reuses it', async () => {
    await vscode.commands.executeCommand('apiInspector.monitor.openDashboard');
    await vscode.commands.executeCommand('apiInspector.monitor.openDashboard');
    await waitFor(() => webviewTabs('apiInspector.monitors').length >= 1);
    assert.equal(webviewTabs('apiInspector.monitors').length, 1);
  });

  it('shows the log output channel without errors', async () => {
    await vscode.commands.executeCommand('apiInspector.showLogs');
  });

  it('contributes the sidebar views', async () => {
    for (const view of ['apiInspector.collections', 'apiInspector.history', 'apiInspector.environments', 'apiInspector.openapi', 'apiInspector.monitors']) {
      await vscode.commands.executeCommand(`${view}.focus`);
    }
  });
});
