import * as vscode from 'vscode';
import type { AuthConfig, Collection } from '../../shared/models';
import { cloneRequestWithNewIds, createCollection, createFolder, createKeyValue, createRequest } from '../../shared/defaults';
import { newId } from '../../shared/ids';
import {
  duplicateItem,
  findItem,
  findRequest,
  insertItem,
  removeItem,
  renameItem,
  setFolderAuth,
  setItemDescription,
  walkRequests,
} from '../../collections/collectionOps';
import { exportCollection, importCollection } from '../../collections/portability';
import { authSecretFields, copyAuthSecrets, deleteAuthSecrets } from '../../authentication/auth';
import { secretKeys } from '../../storage/secretStore';
import { defaultRequestSettings } from '../config';
import { safe } from '../ui';
import { saveContentToFile } from '../panels/base';
import type { CollectionNode } from '../views/collectionsTree';
import type { CommandContext } from './context';

export function registerCollectionCommands(ctx: CommandContext): vscode.Disposable[] {
  const { services, panels } = ctx;
  const repo = services.collections;

  const requireCollection = (id: string): Collection => {
    const c = repo.get(id);
    if (!c) throw new Error('Collection not found.');
    return c;
  };

  const pickCollection = async (title: string): Promise<Collection | undefined> => {
    const list = repo.sorted();
    if (list.length === 0) {
      void vscode.window.showInformationMessage('There are no collections yet.');
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      list.map((c) => ({ label: c.name, id: c.id })),
      { title },
    );
    return picked ? repo.get(picked.id) : undefined;
  };

  const openFromNode = (node: CollectionNode) => {
    if (node.kind !== 'request') return;
    const collection = requireCollection(node.collectionId);
    const request = findRequest(collection, node.requestId);
    if (!request) throw new Error('Request not found.');
    panels.open({ request, collectionId: collection.id });
  };

  const editAuth = async (node: CollectionNode) => {
    if (node.kind === 'request') {
      openFromNode(node);
      return;
    }
    const collection = requireCollection(node.collectionId);
    const ownerId = node.kind === 'collection' ? collection.id : node.folderId;
    const current: AuthConfig =
      node.kind === 'collection' ? collection.auth : ((findItem(collection, node.folderId)?.item as { auth?: AuthConfig } | undefined)?.auth ?? { type: 'inherit' });
    type Pick = vscode.QuickPickItem & { type: AuthConfig['type'] };
    const options: Pick[] = [
      ...(node.kind === 'folder' ? [{ label: 'Inherit from parent', type: 'inherit' as const }] : []),
      { label: 'No auth', type: 'none' },
      { label: 'Bearer token', type: 'bearer' },
      { label: 'Basic auth', type: 'basic' },
      { label: 'API key', type: 'apiKey' },
    ];
    const picked = await vscode.window.showQuickPick(
      options.map((o) => ({ ...o, description: o.type === current.type ? 'current' : undefined })),
      { title: `Auth for ${node.kind === 'collection' ? collection.name : 'folder'}` },
    );
    if (!picked) return;
    let auth: AuthConfig;
    const askSecret = async (field: 'token' | 'password' | 'apiKey', label: string) => {
      const value = await vscode.window.showInputBox({
        title: label,
        prompt: 'Stored in VS Code secure storage. Leave empty to keep the current value. {{variables}} are allowed.',
        password: true,
        ignoreFocusOut: true,
      });
      if (value) await services.secrets.store(secretKeys.auth(ownerId, field), value);
    };
    switch (picked.type) {
      case 'bearer': {
        const prefix = await vscode.window.showInputBox({ title: 'Token prefix', value: current.type === 'bearer' ? current.prefix : 'Bearer' });
        if (prefix === undefined) return;
        await askSecret('token', 'Bearer token');
        auth = { type: 'bearer', prefix };
        break;
      }
      case 'basic': {
        const username = await vscode.window.showInputBox({ title: 'Username', value: current.type === 'basic' ? current.username : '' });
        if (username === undefined) return;
        await askSecret('password', 'Password');
        auth = { type: 'basic', username };
        break;
      }
      case 'apiKey': {
        const name = await vscode.window.showInputBox({ title: 'API key name', value: current.type === 'apiKey' ? current.name : 'X-API-Key' });
        if (!name) return;
        const where = await vscode.window.showQuickPick(['header', 'query'], { title: 'Send the API key in' });
        if (!where) return;
        await askSecret('apiKey', 'API key value');
        auth = { type: 'apiKey', name, in: where as 'header' | 'query' };
        break;
      }
      case 'inherit':
        auth = { type: 'inherit' };
        break;
      default:
        auth = { type: 'none' };
    }
    const next = node.kind === 'collection' ? { ...collection, auth, updatedAt: Date.now() } : setFolderAuth(collection, node.folderId, auth);
    await repo.save(next);
  };

  const editVariables = async (node?: CollectionNode) => {
    const collection = node ? requireCollection(node.collectionId) : await pickCollection('Edit collection variables');
    if (!collection) return;
    for (;;) {
      const current = repo.get(collection.id);
      if (!current) return;
      type Pick = vscode.QuickPickItem & { id?: string; add?: boolean };
      const picked = await vscode.window.showQuickPick<Pick>(
        [
          { label: '$(add) Add variable', add: true },
          ...current.variables.map((v) => ({ label: v.key || '(unnamed)', description: `${v.value}${v.enabled ? '' : ' (disabled)'}`, id: v.id })),
        ],
        { title: `Variables of ${current.name}`, placeHolder: 'Collection variables are shared by all requests in the collection. Do not put secrets here; use secret environment variables.' },
      );
      if (!picked) return;
      if (picked.add) {
        const key = await vscode.window.showInputBox({ title: 'Variable name', validateInput: (v) => (/^[^{}\s]+$/.test(v) ? undefined : 'Use a name without spaces or braces') });
        if (!key) continue;
        const value = await vscode.window.showInputBox({ title: `Value of ${key}` });
        if (value === undefined) continue;
        await repo.save({ ...current, variables: [...current.variables, createKeyValue(key, value)], updatedAt: Date.now() });
        continue;
      }
      const variable = current.variables.find((v) => v.id === picked.id);
      if (!variable) continue;
      const action = await vscode.window.showQuickPick(['Edit value', 'Rename', variable.enabled ? 'Disable' : 'Enable', 'Delete'], { title: variable.key });
      if (!action) continue;
      let variables = current.variables;
      if (action === 'Edit value') {
        const value = await vscode.window.showInputBox({ title: `Value of ${variable.key}`, value: variable.value });
        if (value === undefined) continue;
        variables = variables.map((v) => (v.id === variable.id ? { ...v, value } : v));
      } else if (action === 'Rename') {
        const key = await vscode.window.showInputBox({ title: 'Variable name', value: variable.key });
        if (!key) continue;
        variables = variables.map((v) => (v.id === variable.id ? { ...v, key } : v));
      } else if (action === 'Delete') {
        variables = variables.filter((v) => v.id !== variable.id);
      } else {
        variables = variables.map((v) => (v.id === variable.id ? { ...v, enabled: !v.enabled } : v));
      }
      await repo.save({ ...current, variables, updatedAt: Date.now() });
    }
  };

  return [
    vscode.commands.registerCommand(
      'apiInspector.newRequest',
      safe('New request', () => {
        panels.open({ request: createRequest({}, defaultRequestSettings()) });
      }),
    ),
    vscode.commands.registerCommand('apiInspector.openRequest', safe('Open request', openFromNode)),
    vscode.commands.registerCommand(
      'apiInspector.newCollection',
      safe('New collection', async () => {
        const name = await vscode.window.showInputBox({ title: 'New collection', prompt: 'Collection name', validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
        if (!name) return;
        await repo.save(createCollection(name.trim()));
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.newFolder',
      safe('New folder', async (node: CollectionNode) => {
        if (!node || node.kind === 'request') return;
        const name = await vscode.window.showInputBox({ title: 'New folder', prompt: 'Folder name', validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
        if (!name) return;
        const collection = requireCollection(node.collectionId);
        await repo.save(insertItem(collection, node.kind === 'folder' ? node.folderId : null, createFolder(name.trim())));
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.addRequest',
      safe('Add request', async (node?: CollectionNode) => {
        let collection: Collection | undefined;
        let parentId: string | null = null;
        if (node && node.kind !== 'request') {
          collection = requireCollection(node.collectionId);
          parentId = node.kind === 'folder' ? node.folderId : null;
        } else {
          collection = await pickCollection('Add request to collection');
        }
        if (!collection) return;
        const name = await vscode.window.showInputBox({ title: 'New request', prompt: 'Request name', value: 'New Request' });
        if (!name) return;
        const request = createRequest({ name: name.trim() }, defaultRequestSettings());
        await repo.save(insertItem(collection, parentId, { kind: 'request', request }));
        panels.open({ request, collectionId: collection.id });
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.renameItem',
      safe('Rename', async (node: CollectionNode) => {
        if (!node) return;
        const collection = requireCollection(node.collectionId);
        if (node.kind === 'collection') {
          const name = await vscode.window.showInputBox({ title: 'Rename collection', value: collection.name, validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
          if (name) await repo.save({ ...collection, name: name.trim(), updatedAt: Date.now() });
          return;
        }
        const id = node.kind === 'folder' ? node.folderId : node.requestId;
        const found = findItem(collection, id);
        if (!found) return;
        const current = found.item.kind === 'folder' ? found.item.name : found.item.request.name;
        const name = await vscode.window.showInputBox({ title: 'Rename', value: current, validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
        if (name) await repo.save(renameItem(collection, id, name.trim()));
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.editDescription',
      safe('Edit description', async (node: CollectionNode) => {
        if (!node) return;
        const collection = requireCollection(node.collectionId);
        const id = node.kind === 'collection' ? null : node.kind === 'folder' ? node.folderId : node.requestId;
        const found = id ? findItem(collection, id) : undefined;
        const current = id === null ? collection.description : found ? (found.item.kind === 'folder' ? found.item.description : found.item.request.description) : '';
        const description = await vscode.window.showInputBox({ title: 'Description', value: current, prompt: 'A short description (Markdown supported in tooltips)' });
        if (description === undefined) return;
        await repo.save(id === null ? { ...collection, description, updatedAt: Date.now() } : setItemDescription(collection, id, description));
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.duplicateItem',
      safe('Duplicate', async (node: CollectionNode) => {
        if (!node) return;
        const collection = requireCollection(node.collectionId);
        if (node.kind === 'collection') {
          const copy: Collection = { ...collection, id: newId(), name: `${collection.name} (copy)`, items: [], createdAt: Date.now(), updatedAt: Date.now() };
          let result = copy;
          const mapping = new Map<string, string>();
          for (const item of collection.items) {
            const dup = duplicateItem({ ...collection, items: [item] }, item.kind === 'request' ? item.request.id : item.id);
            const newItem = dup.copy;
            if (newItem.kind === 'request') newItem.request.name = newItem.request.name.replace(/ \(copy\)$/, '');
            else newItem.name = newItem.name.replace(/ \(copy\)$/, '');
            for (const [a, b] of dup.mapping.ids) mapping.set(a, b);
            result = insertItem(result, null, newItem);
          }
          await copySecrets(collection, result, mapping);
          for (const field of authSecretFields(collection.auth)) {
            const v = await services.secrets.get(secretKeys.auth(collection.id, field));
            if (v !== undefined) await services.secrets.store(secretKeys.auth(copy.id, field), v);
          }
          await repo.save(result);
          return;
        }
        const id = node.kind === 'folder' ? node.folderId : node.requestId;
        const { collection: next, mapping } = duplicateItem(collection, id);
        await copySecrets(collection, next, mapping.ids);
        await repo.save(next);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.deleteItem',
      safe('Delete', async (node: CollectionNode) => {
        if (!node) return;
        const collection = requireCollection(node.collectionId);
        const isCollection = node.kind === 'collection';
        const id = node.kind === 'collection' ? collection.id : node.kind === 'folder' ? node.folderId : node.requestId;
        const found = isCollection ? undefined : findItem(collection, id);
        const label = isCollection ? `collection "${collection.name}"` : found?.item.kind === 'folder' ? `folder "${found.item.name}"` : `request "${found?.item.kind === 'request' ? found.item.request.name : ''}"`;
        const items = isCollection ? collection.items : found ? [found.item] : [];
        const requests = [...walkRequests(items)].map((r) => r.request);
        const confirm = await vscode.window.showWarningMessage(
          `Delete ${label}?`,
          { modal: true, detail: requests.length > 1 || isCollection ? `${requests.length} request(s) and their stored secrets will be deleted. This cannot be undone.` : 'This cannot be undone.' },
          'Delete',
        );
        if (confirm !== 'Delete') return;
        for (const r of requests) {
          await deleteAuthSecrets(services.secrets, r.id, r.auth);
          if (services.baselines.get(r.id)) await services.baselines.delete(r.id);
        }
        const removedIds = new Set(requests.map((r) => r.id));
        for (const m of services.monitors.list()) {
          if (removedIds.has(m.requestId) || (isCollection && m.collectionId === collection.id)) {
            services.scheduler.forget(m.id);
            await services.monitors.delete(m.id);
          }
        }
        if (isCollection) {
          await deleteAuthSecrets(services.secrets, collection.id, collection.auth);
          await repo.delete(collection.id);
        } else {
          await repo.save(removeItem(collection, id));
        }
        panels.detach(removedIds);
      }),
    ),
    vscode.commands.registerCommand('apiInspector.editAuth', safe('Edit auth', editAuth)),
    vscode.commands.registerCommand('apiInspector.editCollectionVariables', safe('Edit variables', editVariables)),
    vscode.commands.registerCommand(
      'apiInspector.saveAsTemplate',
      safe('Save as template', async (node: CollectionNode) => {
        if (node?.kind !== 'request') return;
        const request = findRequest(requireCollection(node.collectionId), node.requestId);
        if (!request) return;
        const name = await vscode.window.showInputBox({ title: 'Save as template', value: request.name, prompt: 'Template name' });
        if (!name) return;
        await services.templates.save({ id: newId(), name: name.trim(), request, createdAt: Date.now() });
        vscode.window.setStatusBarMessage(`$(check) Template "${name}" saved`, 3000);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.newRequestFromTemplate',
      safe('New request from template', async () => {
        const templates = services.templates.list();
        if (templates.length === 0) {
          void vscode.window.showInformationMessage('No templates yet. Right-click a saved request and choose "Save as Template…".');
          return;
        }
        const picked = await vscode.window.showQuickPick(
          templates.map((t) => ({ label: t.name, description: `${t.request.method} ${t.request.url}`, id: t.id })),
          { title: 'New request from template' },
        );
        const template = picked ? services.templates.get(picked.id) : undefined;
        if (!template) return;
        const request = cloneRequestWithNewIds(template.request);
        request.name = template.name;
        delete request.openapi;
        panels.open({ request, dirty: true });
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.deleteTemplate',
      safe('Delete template', async () => {
        const templates = services.templates.list();
        if (templates.length === 0) {
          void vscode.window.showInformationMessage('No templates to delete.');
          return;
        }
        const picked = await vscode.window.showQuickPick(
          templates.map((t) => ({ label: t.name, description: `${t.request.method} ${t.request.url}`, id: t.id })),
          { title: 'Delete template', canPickMany: true },
        );
        for (const p of picked ?? []) await services.templates.delete(p.id);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.importCollection',
      safe('Import collection', async () => {
        const uris = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Collection (JSON)': ['json'] }, openLabel: 'Import' });
        if (!uris?.[0]) return;
        const text = Buffer.from(await vscode.workspace.fs.readFile(uris[0])).toString('utf8');
        const result = importCollection(text);
        for (const s of result.pendingSecrets) await services.secrets.store(secretKeys.auth(s.ownerId, s.field), s.value);
        await repo.save(result.collection);
        services.logger.info(`Imported collection "${result.collection.name}" (${result.source}).`);
        for (const w of result.warnings) services.logger.warn(`  ${w}`);
        const message = `Imported "${result.collection.name}"${result.source === 'postman' ? ' from a Postman collection' : ''}.`;
        if (result.warnings.length > 0) {
          const choice = await vscode.window.showInformationMessage(`${message} ${result.warnings.length} note(s).`, 'Show Notes');
          if (choice) services.logger.show();
        } else {
          void vscode.window.showInformationMessage(message);
        }
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.exportCollection',
      safe('Export collection', async (node?: CollectionNode) => {
        const collection = node ? requireCollection(node.collectionId) : await pickCollection('Export collection');
        if (!collection) return;
        const { file, report } = exportCollection(collection);
        if (report.redacted.length > 0) {
          const ok = await vscode.window.showWarningMessage(
            `${report.redacted.length} sensitive value(s) will be replaced with [REDACTED] in the export.`,
            { modal: true, detail: `${report.redacted.slice(0, 15).join('\n')}${report.redacted.length > 15 ? '\n…' : ''}\n\nAuth secrets in secure storage are never exported. Use {{variables}} to share requests without secrets.` },
            'Export',
          );
          if (ok !== 'Export') return;
        }
        const uri = await saveContentToFile(JSON.stringify(file, null, 2), `${collection.name.replace(/[^A-Za-z0-9 _-]/g, '_')}.collection.json`, 'utf8');
        if (uri) void vscode.window.showInformationMessage(`Exported "${collection.name}". No secrets were included.`);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.runCollection',
      safe('Run requests', async (node?: CollectionNode) => {
        if (node && node.kind !== 'request') {
          ctx.openRunner(node.collectionId, node.kind === 'folder' ? node.folderId : null);
          return;
        }
        const collection = await pickCollection('Run collection');
        if (collection) ctx.openRunner(collection.id, null);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.refreshViews',
      safe('Refresh', async () => {
        await repo.reload();
      }),
    ),
  ];

  async function copySecrets(source: Collection, target: Collection, mapping: Map<string, string>): Promise<void> {
    for (const { request } of walkRequests(source.items)) {
      const copiedId = mapping.get(request.id);
      if (!copiedId) continue;
      const copy = findRequest(target, copiedId);
      if (copy) await copyAuthSecrets(services.secrets, request.id, request.auth, copiedId, copy.auth);
    }
    // Folder auth secrets
    const visit = async (items: Collection['items']) => {
      for (const item of items) {
        if (item.kind !== 'folder') continue;
        const to = mapping.get(item.id);
        if (to) await copyAuthSecrets(services.secrets, item.id, item.auth, to, item.auth);
        await visit(item.items);
      }
    };
    await visit(source.items);
  }
}
