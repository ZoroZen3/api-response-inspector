import * as vscode from 'vscode';
import type { SpecRepository } from '../../storage/repositories';
import { groupByTag, listOperations, type OperationInfo } from '../../openapi/operations';
import { methodIcon } from '../ui';

export type SpecNode =
  | { kind: 'spec'; specId: string }
  | { kind: 'tag'; specId: string; tag: string }
  | { kind: 'operation'; specId: string; operationKey: string };

export class OpenApiTreeProvider implements vscode.TreeDataProvider<SpecNode> {
  private readonly emitter = new vscode.EventEmitter<SpecNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private opsCache = new Map<string, { importedAt: number; ops: OperationInfo[] }>();

  constructor(private readonly repo: SpecRepository) {
    repo.onDidChange(() => {
      this.opsCache.clear();
      this.emitter.fire(undefined);
    });
  }

  operations(specId: string): OperationInfo[] {
    const spec = this.repo.get(specId);
    if (!spec) return [];
    const cached = this.opsCache.get(specId);
    if (cached && cached.importedAt === spec.importedAt) return cached.ops;
    const ops = listOperations(spec.document);
    this.opsCache.set(specId, { importedAt: spec.importedAt, ops });
    return ops;
  }

  getTreeItem(node: SpecNode): vscode.TreeItem {
    const spec = this.repo.get(node.specId);
    if (!spec) return new vscode.TreeItem('(missing)');
    if (node.kind === 'spec') {
      const item = new vscode.TreeItem(spec.title, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = `spec:${spec.id}`;
      item.iconPath = new vscode.ThemeIcon('book');
      item.description = `v${spec.apiVersion} · OpenAPI ${spec.specVersion}`;
      item.tooltip = `${spec.title}\nServer: ${spec.serverUrl || '(none)'}${spec.sourcePath ? `\nSource: ${spec.sourcePath}` : ''}`;
      item.contextValue = 'spec';
      return item;
    }
    if (node.kind === 'tag') {
      const item = new vscode.TreeItem(node.tag, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = `tag:${spec.id}:${node.tag}`;
      item.iconPath = new vscode.ThemeIcon('tag');
      item.contextValue = 'tag';
      return item;
    }
    const op = this.operations(spec.id).find((o) => o.key === node.operationKey);
    if (!op) return new vscode.TreeItem('(missing)');
    const item = new vscode.TreeItem(`${op.method} ${op.path}`, vscode.TreeItemCollapsibleState.None);
    item.id = `op:${spec.id}:${op.key}`;
    item.iconPath = methodIcon(op.method);
    item.description = `${op.deprecated ? '(deprecated) ' : ''}${op.summary ?? ''}`;
    item.tooltip = [op.summary, op.description].filter(Boolean).join('\n\n') || op.key;
    item.contextValue = 'operation';
    item.command = { command: 'apiInspector.openapi.viewOperation', title: 'View', arguments: [node] };
    return item;
  }

  getChildren(node?: SpecNode): SpecNode[] {
    if (!node) {
      return this.repo
        .list()
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((s) => ({ kind: 'spec', specId: s.id }));
    }
    if (node.kind === 'spec') {
      const groups = groupByTag(this.operations(node.specId));
      if (groups.size === 1 && groups.has('Other')) {
        return (groups.get('Other') ?? []).map((op) => ({ kind: 'operation', specId: node.specId, operationKey: op.key }));
      }
      return [...groups.keys()].map((tag) => ({ kind: 'tag', specId: node.specId, tag }));
    }
    if (node.kind === 'tag') {
      return (groupByTag(this.operations(node.specId)).get(node.tag) ?? []).map((op) => ({ kind: 'operation', specId: node.specId, operationKey: op.key }));
    }
    return [];
  }
}
