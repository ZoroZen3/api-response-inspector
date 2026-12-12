// Status bar item showing the active environment; click to switch.

import * as vscode from 'vscode';
import type { EnvironmentService } from '../environments/environmentService';

export class EnvironmentStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly subscription: { dispose(): void };

  constructor(private readonly environments: EnvironmentService) {
    this.item = vscode.window.createStatusBarItem('apiInspector.environment', vscode.StatusBarAlignment.Left, 50);
    this.item.name = 'API Inspector Environment';
    this.item.command = 'apiInspector.env.switch';
    this.subscription = environments.onDidChange(() => this.update());
    this.update();
    this.item.show();
  }

  private update(): void {
    const active = this.environments.getActive();
    const isProduction = active ? /prod/i.test(active.name) : false;
    this.item.text = `$(server-environment) ${active ? active.name : 'No Environment'}`;
    this.item.tooltip = active
      ? `API Inspector environment: ${active.name}${active.baseUrl ? `\nBase URL: ${active.baseUrl}` : ''}\nClick to switch`
      : 'API Inspector: no environment is active. Click to choose one.';
    // Make production visually distinct to avoid sending test traffic there by accident.
    this.item.backgroundColor = isProduction ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  }

  dispose(): void {
    this.subscription.dispose();
    this.item.dispose();
  }
}
