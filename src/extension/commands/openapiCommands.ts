import * as vscode from 'vscode';
import path from 'node:path';
import type { CollectionItem, FolderNode, StoredSpec } from '../../shared/models';
import { createCollection, createFolder, createKeyValue } from '../../shared/defaults';
import { newId } from '../../shared/ids';
import { parseOpenApi, type OasDocument } from '../../openapi/parse';
import { findOperation, groupByTag, listOperations, type OperationInfo } from '../../openapi/operations';
import { requestFromOperation } from '../../openapi/requestGen';
import { sampleFromSchema } from '../../openapi/sample';
import { detectBreakingChanges } from '../../openapi/breaking';
import { safe } from '../ui';
import type { SpecNode } from '../views/openapiTree';
import type { CommandContext } from './context';

const SPEC_FILTERS = { 'OpenAPI 3.x (JSON, YAML)': ['json', 'yaml', 'yml'] };

export function registerOpenApiCommands(ctx: CommandContext): vscode.Disposable[] {
  const { services, panels } = ctx;

  const requireSpec = (specId: string): StoredSpec => {
    const spec = services.specs.get(specId);
    if (!spec) throw new Error('This spec was removed.');
    return spec;
  };

  const requireOperation = (spec: StoredSpec, key: string): OperationInfo => {
    const op = findOperation(spec.document, key);
    if (!op) throw new Error(`Operation ${key} was not found in "${spec.title}".`);
    return op;
  };

  const pickServer = async (servers: string[], current: string): Promise<string | undefined> => {
    type Pick = vscode.QuickPickItem & { url?: string; custom?: boolean };
    const items: Pick[] = [
      ...servers.map((s) => ({ label: s, description: s === current ? 'current' : undefined, url: s })),
      { label: '$(edit) Enter a URL…', custom: true },
      { label: '$(circle-slash) None (use the environment base URL)', url: '' },
    ];
    const picked = await vscode.window.showQuickPick(items, { title: 'Server URL for generated requests', placeHolder: 'Requests use {{baseUrl}}; this value is the default when no environment sets baseUrl' });
    if (!picked) return undefined;
    if (!picked.custom) return picked.url ?? '';
    return vscode.window.showInputBox({
      title: 'Server URL',
      value: current,
      validateInput: (v) => {
        if (!v.trim()) return undefined;
        try {
          const u = new URL(v.trim());
          return u.protocol === 'http:' || u.protocol === 'https:' ? undefined : 'Use an http:// or https:// URL';
        } catch {
          return 'Enter a full URL';
        }
      },
    });
  };

  /** Turns an operation into a standalone (unsaved) request. */
  const createRequestFor = (spec: StoredSpec, op: OperationInfo) => {
    const request = requestFromOperation(op, spec.id);
    if (spec.serverUrl && !services.environments.getActive()?.baseUrl) {
      request.url = request.url.replace('{{baseUrl}}', spec.serverUrl.replace(/\/+$/, ''));
    }
    panels.open({ request, dirty: true });
  };

  const readSpecFile = async (uri: vscode.Uri) => {
    const text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
    return parseOpenApi(text);
  };

  const pickSpecDocument = async (title: string, exclude?: string): Promise<{ name: string; document: OasDocument } | undefined> => {
    type Pick = vscode.QuickPickItem & { specId?: string; file?: boolean };
    const items: Pick[] = [
      ...services.specs
        .list()
        .filter((s) => s.id !== exclude)
        .map((s) => ({ label: `$(book) ${s.title}`, description: `v${s.apiVersion}`, detail: s.sourcePath, specId: s.id })),
      { label: '$(file) Choose a file…', file: true },
    ];
    const picked = await vscode.window.showQuickPick(items, { title });
    if (!picked) return undefined;
    if (picked.specId) {
      const spec = requireSpec(picked.specId);
      return { name: `${spec.title} v${spec.apiVersion}`, document: spec.document };
    }
    const uris = await vscode.window.showOpenDialog({ canSelectMany: false, filters: SPEC_FILTERS, openLabel: 'Select' });
    if (!uris?.[0]) return undefined;
    const parsed = await readSpecFile(uris[0]);
    return { name: `${parsed.title} v${parsed.apiVersion} (${path.basename(uris[0].fsPath)})`, document: parsed.document };
  };

  return [
    vscode.commands.registerCommand(
      'apiInspector.openapi.import',
      safe('Import OpenAPI spec', async () => {
        const uris = await vscode.window.showOpenDialog({ canSelectMany: false, filters: SPEC_FILTERS, openLabel: 'Import' });
        if (!uris?.[0]) return;
        const parsed = await readSpecFile(uris[0]);
        const ops = listOperations(parsed.document);
        const serverUrl = parsed.servers.length <= 1 ? (parsed.servers[0] ?? '') : await pickServer(parsed.servers, parsed.servers[0] ?? '');
        if (serverUrl === undefined) return;
        const existing = services.specs.list().find((s) => s.sourcePath === uris[0]!.fsPath);
        const spec: StoredSpec = {
          version: 1,
          id: existing?.id ?? newId(),
          title: parsed.title,
          specVersion: parsed.specVersion,
          apiVersion: parsed.apiVersion,
          sourcePath: uris[0].fsPath,
          serverUrl: serverUrl.trim(),
          importedAt: Date.now(),
          document: parsed.document,
        };
        await services.specs.save(spec);
        services.logger.info(`Imported OpenAPI ${spec.specVersion} "${spec.title}" with ${ops.length} operation(s).`);
        const choice = await vscode.window.showInformationMessage(
          `${existing ? 'Updated' : 'Imported'} "${spec.title}" (${ops.length} endpoint${ops.length === 1 ? '' : 's'}).`,
          'Generate Collection',
        );
        if (choice) await vscode.commands.executeCommand('apiInspector.openapi.generateCollection', { kind: 'spec', specId: spec.id } satisfies SpecNode);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.openapi.remove',
      safe('Remove spec', async (node?: SpecNode) => {
        if (!node) return;
        const spec = requireSpec(node.specId);
        const ok = await vscode.window.showWarningMessage(
          `Remove "${spec.title}"?`,
          { modal: true, detail: 'Requests generated from it are kept, but contract validation for them will report that the spec was removed.' },
          'Remove',
        );
        if (ok === 'Remove') await services.specs.delete(spec.id);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.openapi.viewOperation',
      safe('View endpoint', (node?: SpecNode) => {
        if (node?.kind !== 'operation') return;
        ctx.openOperationDoc(node.specId, node.operationKey);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.openapi.createRequest',
      safe('Create request', (node?: SpecNode) => {
        if (node?.kind !== 'operation') return;
        const spec = requireSpec(node.specId);
        createRequestFor(spec, requireOperation(spec, node.operationKey));
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.openapi.generateCollection',
      safe('Generate collection', async (node?: SpecNode) => {
        let specId = node?.specId;
        if (!specId) {
          const picked = await vscode.window.showQuickPick(
            services.specs.list().map((s) => ({ label: s.title, description: `v${s.apiVersion}`, id: s.id })),
            { title: 'Generate collection from spec' },
          );
          specId = picked?.id;
        }
        if (!specId) return;
        const spec = requireSpec(specId);
        const ops = listOperations(spec.document);
        if (ops.length === 0) throw new Error('The spec has no operations.');
        const name = await vscode.window.showInputBox({ title: 'Collection name', value: `${spec.title} v${spec.apiVersion}`, validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
        if (!name) return;

        const collection = createCollection(name.trim());
        collection.description = `Generated from OpenAPI ${spec.specVersion} "${spec.title}" v${spec.apiVersion}.`;
        if (spec.serverUrl) collection.variables.push(createKeyValue('baseUrl', spec.serverUrl.replace(/\/+$/, '')));
        // Path parameters become collection variables with sample values.
        const pathVars = new Map<string, string>();
        for (const op of ops) {
          for (const p of op.parameters) {
            if (p.in !== 'path' || pathVars.has(p.name)) continue;
            const sample = p.example !== undefined ? p.example : sampleFromSchema(p.schema);
            pathVars.set(p.name, sample === null || sample === undefined ? '' : typeof sample === 'string' ? sample : JSON.stringify(sample));
          }
        }
        for (const [k, v] of pathVars) collection.variables.push(createKeyValue(k, v));

        const groups = groupByTag(ops);
        const items: CollectionItem[] = [];
        if (groups.size === 1 && groups.has('Other')) {
          for (const op of ops) items.push({ kind: 'request', request: requestFromOperation(op, spec.id) });
        } else {
          for (const [tag, tagOps] of groups) {
            const folder: FolderNode = { ...createFolder(tag), items: tagOps.map((op) => ({ kind: 'request' as const, request: requestFromOperation(op, spec.id) })) };
            items.push(folder);
          }
        }
        collection.items = items;
        await services.collections.save(collection);
        const notes = ops.some((op) => op.security.some((s) => s.type === 'oauth2' || s.type === 'openIdConnect'));
        void vscode.window.showInformationMessage(
          `Created collection "${collection.name}" with ${ops.length} request(s).${notes ? ' Some endpoints use OAuth 2 / OpenID Connect: paste an access token in their Auth settings.' : ''}`,
        );
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.openapi.setBaseUrl',
      safe('Set server URL', async (node?: SpecNode) => {
        if (!node) return;
        const spec = requireSpec(node.specId);
        const servers = parseServersSafe(spec.document);
        const url = await pickServer(servers, spec.serverUrl);
        if (url === undefined) return;
        await services.specs.save({ ...spec, serverUrl: url.trim() });
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.openapi.compareSpecs',
      safe('Compare specs', async (node?: SpecNode) => {
        let oldSide: { name: string; document: OasDocument } | undefined;
        if (node) {
          const spec = requireSpec(node.specId);
          oldSide = { name: `${spec.title} v${spec.apiVersion}`, document: spec.document };
        } else {
          oldSide = await pickSpecDocument('Old (current) version of the API');
        }
        if (!oldSide) return;
        const newSide = await pickSpecDocument(`New version to compare with ${oldSide.name}`, node?.specId);
        if (!newSide) return;
        const changes = detectBreakingChanges(oldSide.document, newSide.document);
        ctx.openBreaking({ oldName: oldSide.name, newName: newSide.name, changes });
      }),
    ),
  ];
}

function parseServersSafe(document: OasDocument): string[] {
  try {
    return parseOpenApi(JSON.stringify(document)).servers;
  } catch {
    return [];
  }
}
