// Quick-pick flows shared by several commands.

import * as vscode from 'vscode';
import type { Collection, CollectionItem, Environment } from '../shared/models';
import { createCollection } from '../shared/defaults';
import type { Services } from './services';

export async function pickCollectionAndFolder(services: Services, title: string): Promise<{ collection: Collection; parentId: string | null } | undefined> {
  type Pick = vscode.QuickPickItem & { collectionId?: string; create?: boolean };
  const items: Pick[] = [
    { label: '$(add) New Collection…', create: true },
    ...services.collections.sorted().map((c) => ({ label: `$(library) ${c.name}`, collectionId: c.id })),
  ];
  const picked = await vscode.window.showQuickPick(items, { title, placeHolder: 'Choose a collection' });
  if (!picked) return undefined;
  let collection: Collection | undefined;
  if (picked.create) {
    const name = await vscode.window.showInputBox({ title: 'New collection', prompt: 'Collection name', validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
    if (!name) return undefined;
    collection = createCollection(name.trim());
    await services.collections.save(collection);
  } else {
    collection = services.collections.get(picked.collectionId!);
  }
  if (!collection) return undefined;

  const folders: Array<{ id: string; path: string }> = [];
  const walk = (items: CollectionItem[], prefix: string) => {
    for (const item of items) {
      if (item.kind === 'folder') {
        const p = prefix ? `${prefix} / ${item.name}` : item.name;
        folders.push({ id: item.id, path: p });
        walk(item.items, p);
      }
    }
  };
  walk(collection.items, '');
  if (folders.length === 0) return { collection, parentId: null };
  type FolderPick = vscode.QuickPickItem & { folderId: string | null };
  const folder = await vscode.window.showQuickPick<FolderPick>(
    [{ label: '$(library) (collection root)', folderId: null }, ...folders.map((f) => ({ label: `$(folder) ${f.path}`, folderId: f.id }))],
    { title, placeHolder: 'Choose a folder' },
  );
  if (!folder) return undefined;
  return { collection, parentId: folder.folderId };
}

export async function pickEnvironment(services: Services, title: string, includeNone: boolean): Promise<Environment | null | undefined> {
  type Pick = vscode.QuickPickItem & { envId: string | null };
  const state = services.environments.getState();
  const items: Pick[] = state.environments.map((e) => ({
    label: `${e.id === state.activeEnvironmentId ? '$(pass-filled) ' : '$(server-environment) '}${e.name}`,
    description: e.baseUrl || undefined,
    detail: `${e.variables.length} variable(s)`,
    envId: e.id,
  }));
  if (includeNone) items.push({ label: '$(circle-slash) No Environment', envId: null });
  const picked = await vscode.window.showQuickPick(items, { title, placeHolder: items.length ? 'Select an environment' : 'No environments yet' });
  if (!picked) return undefined;
  return picked.envId === null ? null : (services.environments.get(picked.envId) ?? undefined);
}
