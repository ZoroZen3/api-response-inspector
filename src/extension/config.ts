import * as vscode from 'vscode';
import { readFileSync } from 'node:fs';
import type { ExecutorConfig } from '../runner/executor';
import type { HistoryConfig } from '../storage/historyRepository';
import type { RequestSettings } from '../shared/models';

const SECTION = 'apiInspector';

function cfg(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(SECTION);
}

export function defaultRequestSettings(): RequestSettings {
  const c = cfg();
  return {
    timeoutMs: c.get<number>('request.timeoutMs', 30000),
    followRedirects: c.get<boolean>('request.followRedirects', true),
    maxRedirects: c.get<number>('request.maxRedirects', 10),
    verifyTls: true,
  };
}

let caCache: { key: string; pems: string[]; errors: string[] } | null = null;

/** Reads the configured extra CA files (cached until the setting changes). */
export function extraCaCertificates(): { pems: string[]; errors: string[] } {
  const paths = cfg().get<string[]>('tls.extraCaCertificates', []).filter((p) => typeof p === 'string' && p.trim() !== '');
  const key = paths.join('|');
  if (caCache && caCache.key === key) return caCache;
  const pems: string[] = [];
  const errors: string[] = [];
  for (const p of paths) {
    try {
      const text = readFileSync(p, 'utf8');
      if (!text.includes('-----BEGIN CERTIFICATE-----')) errors.push(`${p}: not a PEM certificate file`);
      else pems.push(text);
    } catch (err) {
      errors.push(`${p}: ${(err as Error).message}`);
    }
  }
  caCache = { key, pems, errors };
  return caCache;
}

export function executorConfig(): ExecutorConfig {
  const c = cfg();
  return {
    userAgent: c.get<string>('request.userAgent', 'API-Response-Inspector'),
    maxResponseBytes: Math.max(1, c.get<number>('request.maxResponseSizeMB', 50)) * 1024 * 1024,
    extraCaCertificates: extraCaCertificates().pems,
    slowThresholdMs: c.get<number>('performance.slowResponseThresholdMs', 1000),
    regressionFactor: c.get<number>('performance.regressionFactor', 1.5),
    scriptsEnabled: c.get<boolean>('scripts.enabled', true),
    scriptTimeoutMs: c.get<number>('scripts.timeoutMs', 1000),
  };
}

export function historyConfig(): HistoryConfig {
  const c = cfg();
  return {
    maxEntries: c.get<number>('history.maxEntries', 200),
    saveBodies: c.get<boolean>('history.saveResponseBodies', true),
    maxBodyBytes: c.get<number>('history.maxStoredBodyKB', 1024) * 1024,
  };
}

export function resumeMonitorsOnStartup(): boolean {
  return cfg().get<boolean>('monitors.resumeOnStartup', false);
}
