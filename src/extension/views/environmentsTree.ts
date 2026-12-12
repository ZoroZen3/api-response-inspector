import * as vscode from 'vscode';
import type { EnvironmentService } from '../../environments/environmentService';
import { GLOBALS_ENVIRONMENT_ID } from '../../shared/models';
import { MASK } from '../../shared/redaction';

export type EnvNode =
  | { kind: 'environment'; envId: string }
  | { kind: 'baseUrl'; envId: string }
  | { kind: 'variable'; envId: string; varId: string };

export class EnvironmentsTreeProvider implements vscode.TreeDataProvider<EnvNode> {
  private readonly emitter = new vscode.EventEmitter<EnvNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly service: EnvironmentService) {
    service.onDidChange(() => this.emitter.fire(undefined));
  }

  getTreeItem(node: EnvNode): vscode.TreeItem {
    const state = this.service.getState();
    const env = node.envId === GLOBALS_ENVIRONMENT_ID ? state.globals : state.environments.find((e) => e.id === node.envId);
    if (!env) return new vscode.TreeItem('(missing)');
    if (node.kind === 'environment') {
      const isGlobals = env.id === GLOBALS_ENVIRONMENT_ID;
      const active = state.activeEnvironmentId === env.id;
      const item = new vscode.TreeItem(env.name, active ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      item.id = `env:${env.id}`;
      item.iconPath = isGlobals
        ? new vscode.ThemeIcon('globe')
        : active
          ? new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'))
          : new vscode.ThemeIcon('server-environment');
      item.description = isGlobals ? 'always available' : active ? 'active' : `${env.variables.length} variable${env.variables.length === 1 ? '' : 's'}`;
      item.contextValue = isGlobals ? 'environment.globals' : active ? 'environment.active' : 'environment';
      item.tooltip = isGlobals ? 'Global variables apply to every environment (lowest precedence).' : env.baseUrl ? `Base URL: ${env.baseUrl}` : env.name;
      return item;
    }
    if (node.kind === 'baseUrl') {
      const item = new vscode.TreeItem('baseUrl', vscode.TreeItemCollapsibleState.None);
      item.id = `base:${env.id}`;
      item.iconPath = new vscode.ThemeIcon('link');
      item.description = env.baseUrl || '(not set)';
      item.contextValue = 'baseUrl';
      item.tooltip = 'Used for relative URLs ("/users") and as {{baseUrl}}.';
      item.command = { command: 'apiInspector.env.editVariable', title: 'Edit', arguments: [node] };
      return item;
    }
    const v = env.variables.find((x) => x.id === node.varId);
    if (!v) return new vscode.TreeItem('(missing)');
    const item = new vscode.TreeItem(v.key || '(unnamed)', vscode.TreeItemCollapsibleState.None);
    item.id = `var:${env.id}:${v.id}`;
    item.iconPath = new vscode.ThemeIcon(v.secret ? 'lock' : 'symbol-variable', v.enabled ? undefined : new vscode.ThemeColor('disabledForeground'));
    const shown = v.secret ? MASK : v.value.length > 60 ? `${v.value.slice(0, 59)}…` : v.value;
    item.description = `${shown}${v.enabled ? '' : ' (disabled)'}`;
    item.contextValue = v.secret ? 'variable.secret' : 'variable';
    item.tooltip = v.secret ? `${v.key}: stored in VS Code secure storage` : `${v.key} = ${v.value.slice(0, 500)}`;
    item.command = { command: 'apiInspector.env.editVariable', title: 'Edit', arguments: [node] };
    return item;
  }

  getChildren(node?: EnvNode): EnvNode[] {
    const state = this.service.getState();
    if (!node) {
      return [
        ...state.environments.map((e) => ({ kind: 'environment' as const, envId: e.id })),
        { kind: 'environment' as const, envId: GLOBALS_ENVIRONMENT_ID },
      ];
    }
    if (node.kind !== 'environment') return [];
    const env = node.envId === GLOBALS_ENVIRONMENT_ID ? state.globals : state.environments.find((e) => e.id === node.envId);
    if (!env) return [];
    const children: EnvNode[] = [];
    if (env.id !== GLOBALS_ENVIRONMENT_ID) children.push({ kind: 'baseUrl', envId: env.id });
    for (const v of env.variables) children.push({ kind: 'variable', envId: env.id, varId: v.id });
    return children;
  }
}
