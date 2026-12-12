// Decides whether a script may run: scripts setting, workspace trust and an
// explicit approval of the exact script text (by SHA-256 hash).

import * as vscode from 'vscode';
import type { ApiRequest } from '../shared/models';
import type { ScriptPolicy } from '../runner/executor';
import { scriptHash, type ScriptPhase } from '../scripting/sandbox';

const KEY = 'apiInspector.approvedScripts';
const MAX_APPROVALS = 2000;

export class VscodeScriptPolicy implements ScriptPolicy {
  /** Hashes approved for this session only ("Run once"). */
  private readonly sessionApprovals = new Set<string>();
  private pending = new Map<string, Promise<boolean>>();

  constructor(private readonly state: vscode.Memento) {}

  private approved(): string[] {
    return this.state.get<string[]>(KEY, []);
  }

  async revokeAll(): Promise<void> {
    this.sessionApprovals.clear();
    await this.state.update(KEY, []);
  }

  async decide(request: ApiRequest, phase: ScriptPhase, code: string, interactive: boolean): Promise<{ decision: 'run' | 'skip'; reason?: string }> {
    if (!vscode.workspace.isTrusted) {
      return { decision: 'skip', reason: 'scripts never run in untrusted workspaces' };
    }
    const hash = scriptHash(code);
    if (this.sessionApprovals.has(hash) || this.approved().includes(hash)) return { decision: 'run' };
    if (!interactive) return { decision: 'skip', reason: 'the script has not been approved yet (open the request and send it once to approve)' };

    // Several identical prompts (e.g. in a run) share one dialog.
    let promise = this.pending.get(hash);
    if (!promise) {
      promise = this.ask(request, phase, code, hash);
      this.pending.set(hash, promise);
      void promise.finally(() => this.pending.delete(hash));
    }
    return (await promise) ? { decision: 'run' } : { decision: 'skip', reason: 'you did not approve the script' };
  }

  private async ask(request: ApiRequest, phase: ScriptPhase, code: string, hash: string): Promise<boolean> {
    const label = phase === 'preRequest' ? 'pre-request' : 'post-response';
    const lines = code.split('\n').length;
    const preview =
      code.length > 400
        ? `${code.slice(0, 400)}…\n\n(${code.length - 400} more characters are not shown. To read the whole script before allowing it, cancel and open the request's Scripts tab.)`
        : code;
    const runOnce = 'Run Once';
    const always = 'Always Allow This Script';
    const choice = await vscode.window.showWarningMessage(
      `"${request.name}" has a ${label} script (${lines} line${lines === 1 ? '' : 's'}). Run it?`,
      {
        modal: true,
        detail:
          'Scripts run in an isolated QuickJS sandbox with no network, file system or VS Code access. They can read and change request data and variables, including secret variables.\n\n' +
          `Your approval applies to this exact script. You'll be asked again if it changes.\n\n${preview}`,
      },
      runOnce,
      always,
    );
    if (choice === runOnce) {
      this.sessionApprovals.add(hash);
      return true;
    }
    if (choice === always) {
      const list = [hash, ...this.approved().filter((h) => h !== hash)].slice(0, MAX_APPROVALS);
      await this.state.update(KEY, list);
      return true;
    }
    return false;
  }
}
