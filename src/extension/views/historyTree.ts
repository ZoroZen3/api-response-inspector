import * as vscode from 'vscode';
import type { HistoryEntry } from '../../shared/models';
import type { HistoryRepository } from '../../storage/historyRepository';
import { formatBytes, formatDuration } from '../../shared/format';
import { relativeTime, shortUrl, statusIcon } from '../ui';

export type HistoryNode = { kind: 'day'; label: string; ids: string[] } | { kind: 'entry'; id: string };

function dayLabel(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
}

export class HistoryTreeProvider implements vscode.TreeDataProvider<HistoryNode> {
  private readonly emitter = new vscode.EventEmitter<HistoryNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly repo: HistoryRepository) {
    repo.onDidChange(() => this.emitter.fire(undefined));
  }

  getTreeItem(node: HistoryNode): vscode.TreeItem {
    if (node.kind === 'day') {
      const item = new vscode.TreeItem(node.label, node.label === 'Today' ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      item.id = `day:${node.label}`;
      item.description = `${node.ids.length}`;
      item.contextValue = 'historyDay';
      return item;
    }
    const e = this.repo.get(node.id);
    if (!e) return new vscode.TreeItem('(removed)');
    const label = e.request.name && e.request.name !== 'New Request' ? e.request.name : shortUrl(e.resolvedUrl, 50);
    const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
    item.id = `h:${e.id}`;
    item.iconPath = e.errorCode ? statusIcon(undefined, true) : statusIcon(e.status);
    item.description = describe(e);
    item.contextValue = 'historyEntry';
    const tip = new vscode.MarkdownString();
    tip.appendMarkdown(`**${e.request.method}** \`${e.resolvedUrl.replace(/`/g, "'").slice(0, 300)}\`\n\n`);
    tip.appendMarkdown(`${new Date(e.timestamp).toLocaleString()}${e.environmentName ? ` · env: ${e.environmentName}` : ''}`);
    if (e.errorMessage) tip.appendMarkdown(`\n\n${e.errorCode}: ${e.errorMessage}`);
    item.tooltip = tip;
    item.command = { command: 'apiInspector.history.open', title: 'Open', arguments: [node] };
    return item;
  }

  getChildren(node?: HistoryNode): HistoryNode[] {
    if (node?.kind === 'day') return node.ids.map((id) => ({ kind: 'entry', id }));
    if (node) return [];
    const groups = new Map<string, string[]>();
    for (const e of this.repo.list()) {
      const label = dayLabel(e.timestamp);
      const list = groups.get(label) ?? [];
      list.push(e.id);
      groups.set(label, list);
    }
    return [...groups].map(([label, ids]) => ({ kind: 'day', label, ids }));
  }
}

function describe(e: HistoryEntry): string {
  const parts: string[] = [e.request.method];
  if (e.errorCode) parts.push(e.errorCode);
  else if (e.status !== undefined) parts.push(String(e.status));
  if (e.durationMs !== undefined) parts.push(formatDuration(e.durationMs));
  if (e.size !== undefined) parts.push(formatBytes(e.size));
  parts.push(relativeTime(e.timestamp));
  return parts.join(' · ');
}
