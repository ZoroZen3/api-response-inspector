// Shared webview plumbing: strict-CSP HTML, common message handling.

import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import type { CommonInbound, InitialPayload } from '../../shared/messages';
import type { Services } from '../services';

export function renderWebviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri, title: string, payload: InitialPayload): string {
  const nonce = randomBytes(16).toString('base64');
  const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview.js'));
  const style = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview.css'));
  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource} 'nonce-${nonce}'`,
    `font-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
    // HTML response previews are shown in a sandboxed data: iframe. Data
    // documents inherit this policy, so their scripts cannot run.
    'frame-src data:',
  ].join('; ');
  // Escape "<" so the JSON can never close the script element.
  const data = JSON.stringify(payload).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title.replace(/[<>&"]/g, '')}</title>
<link rel="stylesheet" href="${style}" nonce="${nonce}">
</head>
<body>
<div id="root"></div>
<script type="application/json" id="initial-data">${data}</script>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

export function webviewOptions(extensionUri: vscode.Uri): vscode.WebviewPanelOptions & vscode.WebviewOptions {
  return {
    enableScripts: true,
    retainContextWhenHidden: true,
    enableFindWidget: false,
    localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist'), vscode.Uri.joinPath(extensionUri, 'media')],
  };
}

function defaultSaveFolder(): vscode.Uri {
  return vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
}

export async function saveContentToFile(content: string, defaultName: string, encoding: 'utf8' | 'base64'): Promise<vscode.Uri | undefined> {
  const safeName = path.basename(defaultName).replace(/[<>:"|?*]/g, '_').replace(/\p{Cc}/gu, '_') || 'response';
  const ext = path.extname(safeName).slice(1);
  const uri = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.joinPath(defaultSaveFolder(), safeName),
    ...(ext ? { filters: { [ext.toUpperCase()]: [ext], 'All files': ['*'] } } : {}),
  });
  if (!uri) return undefined;
  const bytes = encoding === 'base64' ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf8');
  await vscode.workspace.fs.writeFile(uri, bytes);
  return uri;
}

/** Handles messages every view understands. Returns true if handled. */
export async function handleCommonMessage(msg: CommonInbound | { type: string }, services: Services): Promise<boolean> {
  const m = msg as CommonInbound;
  switch (m.type) {
    case 'copy':
      await vscode.env.clipboard.writeText(m.text);
      vscode.window.setStatusBarMessage('$(check) Copied to clipboard', 2000);
      return true;
    case 'openInEditor': {
      const doc = await vscode.workspace.openTextDocument({ content: m.content, language: m.language });
      await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Beside });
      return true;
    }
    case 'saveToFile': {
      const uri = await saveContentToFile(m.content, m.defaultName, m.encoding);
      if (uri) vscode.window.setStatusBarMessage(`$(check) Saved ${path.basename(uri.fsPath)}`, 3000);
      return true;
    }
    case 'showLogs':
      services.logger.show();
      return true;
    default:
      return false;
  }
}

export async function writeReport(html: string, defaultName: string): Promise<void> {
  const uri = await saveContentToFile(html, defaultName, 'utf8');
  if (!uri) return;
  const choice = await vscode.window.showInformationMessage(`Report saved to ${path.basename(uri.fsPath)}.`, 'Open in Browser');
  if (choice) await vscode.env.openExternal(uri);
}
