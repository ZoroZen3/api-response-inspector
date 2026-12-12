// Small UI helpers shared by tree views and commands.

import * as vscode from 'vscode';
import type { HttpMethod } from '../shared/models';
import { statusClass } from '../shared/format';

const METHOD_COLORS: Record<HttpMethod, string> = {
  GET: 'charts.green',
  POST: 'charts.yellow',
  PUT: 'charts.blue',
  PATCH: 'charts.purple',
  DELETE: 'charts.red',
  HEAD: 'descriptionForeground',
  OPTIONS: 'descriptionForeground',
};

export function methodIcon(method: string): vscode.ThemeIcon {
  const color = METHOD_COLORS[method as HttpMethod] ?? 'descriptionForeground';
  return new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor(color));
}

export function statusIcon(status: number | undefined, error?: boolean): vscode.ThemeIcon {
  if (error || status === undefined) return new vscode.ThemeIcon('error', new vscode.ThemeColor('errorForeground'));
  switch (statusClass(status)) {
    case 'success':
      return new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'));
    case 'redirect':
    case 'info':
      return new vscode.ThemeIcon('arrow-right', new vscode.ThemeColor('charts.blue'));
    case 'client-error':
      return new vscode.ThemeIcon('warning', new vscode.ThemeColor('charts.orange'));
    default:
      return new vscode.ThemeIcon('error', new vscode.ThemeColor('testing.iconFailed'));
  }
}

export async function showError(prefix: string, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await vscode.window.showErrorMessage(`${prefix}: ${message}`);
}

/** Wraps a command handler so that thrown errors become notifications. */
export function safe<A extends unknown[]>(label: string, fn: (...args: A) => unknown): (...args: A) => Promise<void> {
  return async (...args: A) => {
    try {
      await fn(...args);
    } catch (err) {
      await showError(label, err);
    }
  };
}

export function shortUrl(url: string, max = 60): string {
  const stripped = url.replace(/^https?:\/\//, '');
  return stripped.length > max ? `${stripped.slice(0, max - 1)}…` : stripped;
}

export function relativeTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
