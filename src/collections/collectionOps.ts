// Pure operations on a collection tree. Functions that change a collection
// return a new Collection; inputs are never mutated.

import type { ApiRequest, AuthConfig, Collection, CollectionItem, FolderNode, RequestNode } from '../shared/models';
import { cloneJson, cloneRequestWithNewIds } from '../shared/defaults';
import { newId } from '../shared/ids';
import type { AuthOwner } from '../authentication/auth';

export function itemId(item: CollectionItem): string {
  return item.kind === 'request' ? item.request.id : item.id;
}

export function itemName(item: CollectionItem): string {
  return item.kind === 'request' ? item.request.name : item.name;
}

export interface FoundItem {
  item: CollectionItem;
  /** Folders from the collection root down to the item's parent. */
  ancestors: FolderNode[];
  parentItems: CollectionItem[];
  index: number;
}

export function findItem(collection: Collection, id: string): FoundItem | undefined {
  const visit = (items: CollectionItem[], ancestors: FolderNode[]): FoundItem | undefined => {
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      if (itemId(item) === id) return { item, ancestors, parentItems: items, index: i };
      if (item.kind === 'folder') {
        const found = visit(item.items, [...ancestors, item]);
        if (found) return found;
      }
    }
    return undefined;
  };
  return visit(collection.items, []);
}

export function findRequest(collection: Collection, requestId: string): ApiRequest | undefined {
  const found = findItem(collection, requestId);
  return found?.item.kind === 'request' ? found.item.request : undefined;
}

/** Yields every request with the folders that contain it, in tree order. */
export function* walkRequests(items: CollectionItem[], ancestors: FolderNode[] = []): Generator<{ request: ApiRequest; ancestors: FolderNode[] }> {
  for (const item of items) {
    if (item.kind === 'request') yield { request: item.request, ancestors };
    else yield* walkRequests(item.items, [...ancestors, item]);
  }
}

/** Auth chain for inheritance: request, enclosing folders (inner first), collection. */
export function authChain(collection: Collection, request: ApiRequest): AuthOwner[] {
  const found = findItem(collection, request.id);
  const folders = found ? [...found.ancestors].reverse() : [];
  return [
    { ownerId: request.id, auth: request.auth },
    ...folders.map((f) => ({ ownerId: f.id, auth: f.auth })),
    { ownerId: collection.id, auth: collection.auth },
  ];
}

function touch(c: Collection): Collection {
  return { ...c, updatedAt: Date.now() };
}

function mapItems(items: CollectionItem[], fn: (item: CollectionItem) => CollectionItem | null): CollectionItem[] {
  const out: CollectionItem[] = [];
  for (const item of items) {
    const mapped = fn(item);
    if (mapped === null) continue;
    if (mapped.kind === 'folder') out.push({ ...mapped, items: mapItems(mapped.items, fn) });
    else out.push(mapped);
  }
  return out;
}

/** Inserts an item into a folder (or the collection root when parentId is null/the collection id). */
export function insertItem(collection: Collection, parentId: string | null, item: CollectionItem, index?: number): Collection {
  const c = cloneJson(collection);
  if (parentId === null || parentId === c.id) {
    c.items.splice(index ?? c.items.length, 0, item);
    return touch(c);
  }
  const parent = findItem(c, parentId);
  if (!parent || parent.item.kind !== 'folder') throw new Error('Target folder not found.');
  parent.item.items.splice(index ?? parent.item.items.length, 0, item);
  return touch(c);
}

export function removeItem(collection: Collection, id: string): Collection {
  return touch({ ...collection, items: mapItems(collection.items, (item) => (itemId(item) === id ? null : item)) });
}

export function renameItem(collection: Collection, id: string, name: string): Collection {
  return touch({
    ...collection,
    items: mapItems(collection.items, (item) => {
      if (itemId(item) !== id) return item;
      return item.kind === 'request' ? { ...item, request: { ...item.request, name } } : { ...item, name };
    }),
  });
}

export function setItemDescription(collection: Collection, id: string, description: string): Collection {
  return touch({
    ...collection,
    items: mapItems(collection.items, (item) => {
      if (itemId(item) !== id) return item;
      return item.kind === 'request' ? { ...item, request: { ...item.request, description } } : { ...item, description };
    }),
  });
}

export function setFolderAuth(collection: Collection, folderId: string, auth: AuthConfig): Collection {
  return touch({
    ...collection,
    items: mapItems(collection.items, (item) => (item.kind === 'folder' && item.id === folderId ? { ...item, auth } : item)),
  });
}

export function updateRequest(collection: Collection, request: ApiRequest): Collection {
  let found = false;
  const items = mapItems(collection.items, (item) => {
    if (item.kind === 'request' && item.request.id === request.id) {
      found = true;
      return { kind: 'request', request: cloneJson(request) };
    }
    return item;
  });
  if (!found) throw new Error('Request not found in collection.');
  return touch({ ...collection, items });
}

export interface IdMapping {
  /** old request/folder id → new id (for copying secrets). */
  ids: Map<string, string>;
}

/** Deep-clones an item with fresh ids everywhere. */
export function cloneItemWithNewIds(item: CollectionItem, mapping: IdMapping = { ids: new Map() }): CollectionItem {
  if (item.kind === 'request') {
    const request = cloneRequestWithNewIds(item.request);
    mapping.ids.set(item.request.id, request.id);
    return { kind: 'request', request } satisfies RequestNode;
  }
  const folderId = newId();
  mapping.ids.set(item.id, folderId);
  return { ...cloneJson(item), id: folderId, items: item.items.map((child) => cloneItemWithNewIds(child, mapping)) };
}

/** Duplicates an item next to the original. Returns the new collection and the id mapping. */
export function duplicateItem(collection: Collection, id: string): { collection: Collection; copy: CollectionItem; mapping: IdMapping } {
  const found = findItem(collection, id);
  if (!found) throw new Error('Item not found.');
  const mapping: IdMapping = { ids: new Map() };
  const copy = cloneItemWithNewIds(found.item, mapping);
  if (copy.kind === 'request') copy.request.name = `${copy.request.name} (copy)`;
  else copy.name = `${copy.name} (copy)`;
  const parentId = found.ancestors.length > 0 ? found.ancestors[found.ancestors.length - 1]!.id : null;
  return { collection: insertItem(collection, parentId, copy, found.index + 1), copy, mapping };
}

/** Moves an item to another folder or the root. Refuses to move a folder into itself. */
export function moveItem(collection: Collection, id: string, targetParentId: string | null, index?: number): Collection {
  const found = findItem(collection, id);
  if (!found) throw new Error('Item not found.');
  if (targetParentId !== null && targetParentId !== collection.id) {
    if (targetParentId === id) throw new Error('Cannot move a folder into itself.');
    if (found.item.kind === 'folder' && findItem({ ...collection, items: found.item.items }, targetParentId)) {
      throw new Error('Cannot move a folder into one of its own subfolders.');
    }
  }
  return insertItem(removeItem(collection, id), targetParentId, cloneJson(found.item), index);
}

export function countRequests(items: CollectionItem[]): number {
  let n = 0;
  for (const _ of walkRequests(items)) n++;
  return n;
}
