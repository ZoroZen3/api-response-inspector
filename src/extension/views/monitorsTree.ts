import * as vscode from 'vscode';
import type { MonitorRepository } from '../../storage/repositories';
import type { MonitorScheduler } from '../../monitoring/scheduler';
import { formatDuration } from '../../shared/format';

export type MonitorNode = { kind: 'monitor'; id: string };

const HEALTH_ICON: Record<string, vscode.ThemeIcon> = {
  up: new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed')),
  degraded: new vscode.ThemeIcon('warning', new vscode.ThemeColor('charts.orange')),
  down: new vscode.ThemeIcon('error', new vscode.ThemeColor('testing.iconFailed')),
  unknown: new vscode.ThemeIcon('circle-outline'),
};

export class MonitorsTreeProvider implements vscode.TreeDataProvider<MonitorNode> {
  private readonly emitter = new vscode.EventEmitter<MonitorNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(
    private readonly repo: MonitorRepository,
    private readonly scheduler: MonitorScheduler,
  ) {
    repo.onDidChange(() => this.emitter.fire(undefined));
    scheduler.onDidChange(() => this.emitter.fire(undefined));
  }

  getTreeItem(node: MonitorNode): vscode.TreeItem {
    const def = this.repo.get(node.id);
    if (!def) return new vscode.TreeItem('(missing)');
    const state = this.scheduler.getState(def);
    const item = new vscode.TreeItem(def.name, vscode.TreeItemCollapsibleState.None);
    item.id = `mon:${def.id}`;
    item.iconPath = state.running && state.checks.length === 0 ? new vscode.ThemeIcon('loading~spin') : HEALTH_ICON[state.health];
    const last = state.checks[state.checks.length - 1];
    item.description = [
      state.running ? `every ${def.intervalSeconds}s` : 'stopped',
      last ? (last.ok ? `${last.status ?? ''} · ${formatDuration(last.durationMs)}` : 'failing') : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
    item.contextValue = state.running ? 'monitor.running' : 'monitor.stopped';
    item.tooltip = last?.error ?? `Health: ${state.health}`;
    item.command = { command: 'apiInspector.monitor.openDashboard', title: 'Open Dashboard', arguments: [] };
    return item;
  }

  getChildren(node?: MonitorNode): MonitorNode[] {
    if (node) return [];
    return this.repo.list().map((m) => ({ kind: 'monitor', id: m.id }));
  }
}
