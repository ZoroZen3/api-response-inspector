// Serves read-only documents for VS Code's native diff editor.

import * as vscode from 'vscode';
import { prettyJson } from '../response-inspector/json';

export const DIFF_SCHEME = 'api-inspector-diff';

export class DiffContentProvider implements vscode.TextDocumentContentProvider {
  private readonly docs = new Map<string, string>();
  private counter = 0;
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.emitter.event;

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.docs.get(uri.path) ?? '';
  }

  private put(label: string, content: string): vscode.Uri {
    const id = ++this.counter;
    const safe = label.replace(/[^A-Za-z0-9 ._-]/g, '_').slice(0, 60) || 'body';
    const uri = vscode.Uri.from({ scheme: DIFF_SCHEME, path: `/${id}/${safe}.json` });
    this.docs.set(uri.path, content);
    // Keep memory bounded.
    if (this.docs.size > 40) {
      const first = this.docs.keys().next().value;
      if (first !== undefined) this.docs.delete(first);
    }
    return uri;
  }

  async openDiff(left: { label: string; body: string }, right: { label: string; body: string }, title: string): Promise<void> {
    const l = this.put(left.label, prettyJson(left.body));
    const r = this.put(right.label, prettyJson(right.body));
    await vscode.commands.executeCommand('vscode.diff', l, r, title, { preview: false });
  }
}
