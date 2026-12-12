import * as vscode from 'vscode';
import { GLOBALS_ENVIRONMENT_ID } from '../../shared/models';
import { isSensitiveName } from '../../shared/redaction';
import { safe } from '../ui';
import { pickEnvironment } from '../pickers';
import { saveContentToFile } from '../panels/base';
import type { EnvNode } from '../views/environmentsTree';
import type { CommandContext } from './context';

const VARIABLE_NAME = /^[^{}\s]+$/;

export function registerEnvironmentCommands(ctx: CommandContext): vscode.Disposable[] {
  const { services } = ctx;
  const envs = services.environments;

  const requireEnv = (envId: string) => {
    const env = envs.get(envId);
    if (!env) throw new Error('Environment not found.');
    return env;
  };

  /** Resolves the target environment from a tree node or a quick pick. */
  const targetEnv = async (node: EnvNode | undefined, title: string, allowGlobals: boolean): Promise<string | undefined> => {
    if (node) return node.envId;
    type Pick = vscode.QuickPickItem & { id: string };
    const items: Pick[] = envs.list().map((e) => ({ label: e.name, description: e.baseUrl || undefined, id: e.id }));
    if (allowGlobals) items.push({ label: 'Globals', description: 'always available', id: GLOBALS_ENVIRONMENT_ID });
    if (items.length === 0) {
      void vscode.window.showInformationMessage('Create an environment first.');
      return undefined;
    }
    return (await vscode.window.showQuickPick(items, { title }))?.id;
  };

  const askValue = (title: string, secret: boolean, value?: string) =>
    vscode.window.showInputBox({
      title,
      password: secret,
      ignoreFocusOut: true,
      ...(value !== undefined && !secret ? { value } : {}),
      prompt: secret ? 'Stored in VS Code secure storage. The value is never written to disk in plain text or exported.' : undefined,
    });

  return [
    vscode.commands.registerCommand(
      'apiInspector.env.create',
      safe('Create environment', async () => {
        type Pick = vscode.QuickPickItem & { custom?: boolean };
        const preset = await vscode.window.showQuickPick<Pick>(
          [
            { label: 'Development' },
            { label: 'Testing' },
            { label: 'Staging' },
            { label: 'Production' },
            { label: '$(edit) Custom name…', custom: true },
          ],
          { title: 'Create environment' },
        );
        if (!preset) return;
        const name = preset.custom
          ? await vscode.window.showInputBox({ title: 'Environment name', validateInput: (v) => (v.trim() ? undefined : 'Enter a name') })
          : preset.label;
        if (!name) return;
        const baseUrl = await vscode.window.showInputBox({
          title: `Base URL for ${name}`,
          prompt: 'Optional, e.g. https://api.example.com. Requests with relative URLs ("/users") and {{baseUrl}} use it.',
          validateInput: validateBaseUrl,
        });
        if (baseUrl === undefined) return;
        const env = await envs.create(name, baseUrl);
        if (envs.getState().activeEnvironmentId !== env.id) {
          const choice = await vscode.window.showInformationMessage(`Created environment "${env.name}".`, 'Activate');
          if (choice) await envs.setActive(env.id);
        }
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.switch',
      safe('Switch environment', async () => {
        if (envs.list().length === 0) {
          const choice = await vscode.window.showInformationMessage('There are no environments yet.', 'Create Environment');
          if (choice) await vscode.commands.executeCommand('apiInspector.env.create');
          return;
        }
        const picked = await pickEnvironment(services, 'Switch environment', true);
        if (picked === undefined) return;
        await envs.setActive(picked === null ? null : picked.id);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.activate',
      safe('Activate environment', async (node?: EnvNode) => {
        if (!node) await vscode.commands.executeCommand('apiInspector.env.switch');
        else await envs.setActive(node.envId);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.rename',
      safe('Rename environment', async (node?: EnvNode) => {
        const envId = await targetEnv(node, 'Rename environment', false);
        if (!envId || envId === GLOBALS_ENVIRONMENT_ID) return;
        const env = requireEnv(envId);
        const name = await vscode.window.showInputBox({ title: 'Rename environment', value: env.name, validateInput: (v) => (v.trim() ? undefined : 'Enter a name') });
        if (name) await envs.rename(envId, name);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.duplicate',
      safe('Duplicate environment', async (node?: EnvNode) => {
        const envId = await targetEnv(node, 'Duplicate environment', false);
        if (!envId || envId === GLOBALS_ENVIRONMENT_ID) return;
        await envs.duplicate(envId);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.delete',
      safe('Delete environment', async (node?: EnvNode) => {
        const envId = await targetEnv(node, 'Delete environment', false);
        if (!envId || envId === GLOBALS_ENVIRONMENT_ID) return;
        const env = requireEnv(envId);
        const ok = await vscode.window.showWarningMessage(
          `Delete environment "${env.name}"?`,
          { modal: true, detail: `${env.variables.length} variable(s) and their stored secrets will be deleted.` },
          'Delete',
        );
        if (ok === 'Delete') await envs.delete(envId);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.setBaseUrl',
      safe('Set base URL', async (node?: EnvNode) => {
        const envId = await targetEnv(node, 'Set base URL', false);
        if (!envId || envId === GLOBALS_ENVIRONMENT_ID) return;
        const env = requireEnv(envId);
        const baseUrl = await vscode.window.showInputBox({ title: `Base URL for ${env.name}`, value: env.baseUrl, validateInput: validateBaseUrl });
        if (baseUrl !== undefined) await envs.setBaseUrl(envId, baseUrl);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.addVariable',
      safe('Add variable', async (node?: EnvNode) => {
        const envId = await targetEnv(node, 'Add variable to', true);
        if (!envId) return;
        const env = requireEnv(envId);
        const key = await vscode.window.showInputBox({
          title: `New variable in ${env.name}`,
          prompt: 'Variable name, used as {{name}}',
          validateInput: (v) => {
            if (!VARIABLE_NAME.test(v)) return 'Use a name without spaces or braces';
            if (env.variables.some((x) => x.key === v)) return 'A variable with this name already exists';
            return undefined;
          },
        });
        if (!key) return;
        type Pick = vscode.QuickPickItem & { secret: boolean };
        const suggested = isSensitiveName(key);
        const kind = await vscode.window.showQuickPick<Pick>(
          [
            { label: '$(lock) Secret', description: suggested ? 'recommended for this name' : undefined, detail: 'Kept in VS Code secure storage, masked in the UI, never exported', secret: true },
            { label: '$(symbol-variable) Plain', detail: 'Stored in the extension data folder and included in exports', secret: false },
          ].sort((a, b) => Number(b.secret === suggested) - Number(a.secret === suggested)),
          { title: `Type of ${key}` },
        );
        if (!kind) return;
        const value = await askValue(`Value of ${key}`, kind.secret);
        if (value === undefined) return;
        await envs.addVariable(envId, key, value, kind.secret);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.editVariable',
      safe('Edit variable', async (node?: EnvNode) => {
        if (!node || node.kind === 'environment') return;
        const env = requireEnv(node.envId);
        if (node.kind === 'baseUrl') {
          const baseUrl = await vscode.window.showInputBox({ title: `Base URL for ${env.name}`, value: env.baseUrl, validateInput: validateBaseUrl });
          if (baseUrl !== undefined) await envs.setBaseUrl(env.id, baseUrl);
          return;
        }
        const variable = env.variables.find((v) => v.id === node.varId);
        if (!variable) return;
        const action = await vscode.window.showQuickPick(['Edit value', 'Rename'], { title: `${variable.key} (${env.name})` });
        if (action === 'Rename') {
          const key = await vscode.window.showInputBox({
            title: 'Rename variable',
            value: variable.key,
            validateInput: (v) => (VARIABLE_NAME.test(v) ? (env.variables.some((x) => x.key === v && x.id !== variable.id) ? 'Name already used' : undefined) : 'Use a name without spaces or braces'),
          });
          if (key) await envs.renameVariable(env.id, variable.id, key);
        } else if (action === 'Edit value') {
          const value = await askValue(`Value of ${variable.key}${variable.secret ? ' (leave empty to keep the current value)' : ''}`, variable.secret, variable.value);
          if (value === undefined || (variable.secret && value === '')) return;
          await envs.setVariableValue(env.id, variable.id, value);
        }
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.toggleVariable',
      safe('Toggle variable', async (node?: EnvNode) => {
        if (node?.kind === 'variable') await envs.toggleVariable(node.envId, node.varId);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.toggleSecret',
      safe('Toggle secret', async (node?: EnvNode) => {
        if (node?.kind !== 'variable') return;
        const variable = requireEnv(node.envId).variables.find((v) => v.id === node.varId);
        if (!variable) return;
        if (variable.secret) {
          const ok = await vscode.window.showWarningMessage(
            `Make "${variable.key}" a plain variable?`,
            { modal: true, detail: 'Its value will be moved out of secure storage into the extension data folder and will be included when you export environments.' },
            'Make Plain',
          );
          if (ok !== 'Make Plain') return;
        }
        await envs.setVariableSecret(node.envId, node.varId, !variable.secret);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.deleteVariable',
      safe('Delete variable', async (node?: EnvNode) => {
        if (node?.kind !== 'variable') return;
        const variable = requireEnv(node.envId).variables.find((v) => v.id === node.varId);
        if (!variable) return;
        const ok = await vscode.window.showWarningMessage(`Delete variable "${variable.key}"?`, { modal: true }, 'Delete');
        if (ok === 'Delete') await envs.deleteVariable(node.envId, node.varId);
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.import',
      safe('Import environments', async () => {
        const uris = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Environments (JSON)': ['json'] }, openLabel: 'Import' });
        if (!uris?.[0]) return;
        const text = Buffer.from(await vscode.workspace.fs.readFile(uris[0])).toString('utf8');
        const { imported, warnings } = await envs.importEnvironments(text);
        for (const w of warnings) services.logger.warn(w);
        void vscode.window.showInformationMessage(
          `Imported ${imported.length} environment(s): ${imported.join(', ')}.${warnings.length ? ` ${warnings.join(' ')}` : ''}`,
        );
      }),
    ),
    vscode.commands.registerCommand(
      'apiInspector.env.export',
      safe('Export environments', async () => {
        const list = envs.list();
        type Pick = vscode.QuickPickItem & { id: string };
        const items: Pick[] = [...list.map((e) => ({ label: e.name, id: e.id, picked: true })), { label: 'Globals', id: GLOBALS_ENVIRONMENT_ID, picked: true }];
        const picked = await vscode.window.showQuickPick(items, { title: 'Export environments', canPickMany: true, placeHolder: 'Secret values are never exported' });
        if (!picked || picked.length === 0) return;
        const ids = picked.map((p) => p.id);
        const { file, secretsOmitted } = envs.exportEnvironments(
          ids.filter((id) => id !== GLOBALS_ENVIRONMENT_ID),
          ids.includes(GLOBALS_ENVIRONMENT_ID),
        );
        const uri = await saveContentToFile(JSON.stringify(file, null, 2), 'environments.json', 'utf8');
        if (uri) {
          void vscode.window.showInformationMessage(
            secretsOmitted.length > 0
              ? `Exported environments. ${secretsOmitted.length} secret value(s) were left out: ${secretsOmitted.slice(0, 5).join(', ')}${secretsOmitted.length > 5 ? '…' : ''}`
              : 'Exported environments.',
          );
        }
      }),
    ),
  ];
}

function validateBaseUrl(value: string): string | undefined {
  const v = value.trim();
  if (v === '' || v.includes('{{')) return undefined;
  try {
    const url = new URL(v);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Use an http:// or https:// URL';
    if (url.username || url.password) return 'Do not put credentials in the base URL; use auth settings or secret variables';
    return undefined;
  } catch {
    return 'Enter a full URL such as https://api.example.com';
  }
}
