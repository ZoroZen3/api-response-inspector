import * as vscode from 'vscode';
import type { Collection, CollectionItem } from '../../shared/models';
import type { CollectionRepository } from '../../storage/repositories';
import { countRequests, findItem, insertItem, itemId, moveItem, removeItem } from '../../collections/collectionOps';
import { buildDisplayUrl } from '../../shared/urlParams';
import { methodIcon, shortUrl } from '../ui';

export type CollectionNode =
  | { kind: 'collection'; collectionId: string }
  | { kind: 'folder'; collectionId: string; folderId: string }
  | { kind: 'request'; collectionId: string; requestId: string };

const MIME = 'application/vnd.code.tree.apiinspector.collections';

export class CollectionsTreeProvider implements vscode.TreeDataProvider<CollectionNode>, vscode.TreeDragAndDropController<CollectionNode> {
  private readonly emitter = new vscode.EventEmitter<CollectionNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  readonly dragMimeTypes = [MIME];
  readonly dropMimeTypes = [MIME];

  constructor(private readonly repo: CollectionRepository) {
    repo.onDidChange(() => this.refresh());
  }

  refresh(): void {
    this.emitter.fire(undefined);
  }

  getTreeItem(node: CollectionNode): vscode.TreeItem {
    const collection = this.repo.get(node.collectionId);
    if (!collection) return new vscode.TreeItem('(missing)');
    if (node.kind === 'collection') {
      const item = new vscode.TreeItem(collection.name, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = `c:${collection.id}`;
      item.iconPath = new vscode.ThemeIcon('library');
      item.contextValue = 'collection';
      const n = countRequests(collection.items);
      item.description = `${n} request${n === 1 ? '' : 's'}`;
      item.tooltip = collection.description || collection.name;
      return item;
    }
    const found = findItem(collection, node.kind === 'folder' ? node.folderId : node.requestId);
    if (!found) return new vscode.TreeItem('(missing)');
    if (found.item.kind === 'folder') {
      const item = new vscode.TreeItem(found.item.name, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = `f:${found.item.id}`;
      item.iconPath = vscode.ThemeIcon.Folder;
      item.contextValue = 'folder';
      item.tooltip = found.item.description || found.item.name;
      return item;
    }
    const r = found.item.request;
    const item = new vscode.TreeItem(r.name, vscode.TreeItemCollapsibleState.None);
    item.id = `r:${r.id}`;
    item.iconPath = methodIcon(r.method);
    item.description = r.method;
    item.contextValue = 'request';
    const tooltip = new vscode.MarkdownString();
    tooltip.appendMarkdown(`**${r.method}** \`${shortUrl(buildDisplayUrl(r.url, r.params), 120).replace(/`/g, "'")}\``);
    if (r.description) tooltip.appendMarkdown(`\n\n${r.description.slice(0, 500)}`);
    tooltip.isTrusted = false;
    item.tooltip = tooltip;
    item.command = { command: 'apiInspector.openRequest', title: 'Open Request', arguments: [node] };
    return item;
  }

  getChildren(node?: CollectionNode): CollectionNode[] {
    if (!node) return this.repo.sorted().map((c) => ({ kind: 'collection', collectionId: c.id }));
    const collection = this.repo.get(node.collectionId);
    if (!collection) return [];
    let items: CollectionItem[] = [];
    if (node.kind === 'collection') items = collection.items;
    else if (node.kind === 'folder') {
      const found = findItem(collection, node.folderId);
      items = found?.item.kind === 'folder' ? found.item.items : [];
    }
    return items.map((item) => toNode(collection.id, item));
  }

  getParent(node: CollectionNode): CollectionNode | undefined {
    if (node.kind === 'collection') return undefined;
    const collection = this.repo.get(node.collectionId);
    if (!collection) return undefined;
    const found = findItem(collection, node.kind === 'folder' ? node.folderId : node.requestId);
    const parent = found?.ancestors[found.ancestors.length - 1];
    return parent ? { kind: 'folder', collectionId: collection.id, folderId: parent.id } : { kind: 'collection', collectionId: collection.id };
  }

  handleDrag(source: readonly CollectionNode[], data: vscode.DataTransfer): void {
    const movable = source.filter((n) => n.kind !== 'collection');
    if (movable.length > 0) data.set(MIME, new vscode.DataTransferItem(movable));
  }

  async handleDrop(target: CollectionNode | undefined, data: vscode.DataTransfer): Promise<void> {
    const transfer = data.get(MIME);
    if (!transfer || !target) return;
    const nodes = transfer.value as CollectionNode[];
    for (const node of nodes) {
      if (node.kind === 'collection') continue;
      const id = node.kind === 'folder' ? node.folderId : node.requestId;
      const source = this.repo.get(node.collectionId);
      const dest = this.repo.get(target.collectionId);
      if (!source || !dest) continue;
      const found = findItem(source, id);
      if (!found) continue;

      // Work out the destination parent and position.
      let parentId: string | null = null;
      let index: number | undefined;
      if (target.kind === 'folder') parentId = target.folderId;
      else if (target.kind === 'request') {
        const t = findItem(dest, target.requestId);
        parentId = t?.ancestors[t.ancestors.length - 1]?.id ?? null;
        index = t?.index;
      }
      try {
        if (source.id === dest.id) {
          if (target.kind === 'request' && target.requestId === id) continue;
          await this.repo.save(moveItem(source, id, parentId, index));
        } else {
          if (parentId !== null && found.item.kind === 'folder' && findItem({ ...dest, items: [found.item] }, parentId)) continue;
          await this.repo.save(insertItem(dest, parentId, found.item, index));
          await this.repo.save(removeItem(source, id));
        }
      } catch (err) {
        void vscode.window.showErrorMessage(`Could not move item: ${(err as Error).message}`);
      }
    }
  }
}

function toNode(collectionId: string, item: CollectionItem): CollectionNode {
  return item.kind === 'folder'
    ? { kind: 'folder', collectionId, folderId: item.id }
    : { kind: 'request', collectionId, requestId: itemId(item) };
}

export function nodeOwnerId(node: CollectionNode): string {
  return node.kind === 'collection' ? node.collectionId : node.kind === 'folder' ? node.folderId : node.requestId;
}

export function collectionOf(repo: CollectionRepository, node: CollectionNode): Collection {
  const c = repo.get(node.collectionId);
  if (!c) throw new Error('Collection not found.');
  return c;
}
