// Response-time statistics and warnings. Only measured values are used:
// phases reported as null are never estimated.

import type { ApiResponse, PerformanceReport, PerformanceWarning, TimingSample } from '../shared/models';
import { formatBytes, formatDuration } from '../shared/format';

export interface PerformanceConfig {
  slowThresholdMs: number;
  regressionFactor: number;
  /** Number of recent samples used as the comparison baseline. */
  window?: number;
}

export function computeStats(values: readonly number[]): PerformanceReport['stats'] {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!;
  const sum = sorted.reduce((s, v) => s + v, 0);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
  return {
    count: sorted.length,
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
    median,
    p95: pick(0.95),
    mean: sum / sorted.length,
  };
}

/**
 * Analyses a response against configured thresholds and the recent history
 * of the same request. `previous` must not include the current response.
 */
export function analyzePerformance(response: ApiResponse, previous: readonly TimingSample[], config: PerformanceConfig): PerformanceReport {
  const warnings: PerformanceWarning[] = [];
  const t = response.timings;
  const window = config.window ?? 20;
  const recent = previous.filter((s) => s.status > 0 && s.status < 500).slice(-window);

  if (t.total > config.slowThresholdMs) {
    warnings.push({
      level: 'warning',
      message: `Slow response: ${formatDuration(t.total)} (threshold ${formatDuration(config.slowThresholdMs)}).`,
    });
  }
  const baseline = computeStats(recent.map((s) => s.total));
  if (baseline && baseline.count >= 3 && t.total > baseline.median * config.regressionFactor && t.total - baseline.median > 50) {
    warnings.push({
      level: 'warning',
      message: `${(t.total / baseline.median).toFixed(1)}× slower than the median of the last ${baseline.count} responses (${formatDuration(baseline.median)}).`,
    });
  }
  if (t.ttfb !== null && t.ttfb > 200 && t.ttfb > t.total * 0.8) {
    warnings.push({
      level: 'info',
      message: `Most of the time (${formatDuration(t.ttfb)}) was spent waiting for the first byte, which points to server-side processing time.`,
    });
  }
  if (t.dns !== null && t.dns > 150) {
    warnings.push({ level: 'info', message: `Slow DNS lookup: ${formatDuration(t.dns)}.` });
  }
  if (t.tls !== null && t.tls > 400) {
    warnings.push({ level: 'info', message: `Slow TLS handshake: ${formatDuration(t.tls)}.` });
  }
  if (response.body.size > 1024 * 1024) {
    warnings.push({ level: 'info', message: `Large response body (${formatBytes(response.body.size)}). Consider pagination or field filtering.` });
  }
  const textual = ['json', 'html', 'xml', 'text'].includes(response.body.kind);
  if (textual && response.body.size > 10 * 1024 && response.body.encodedSize === null) {
    warnings.push({ level: 'info', message: 'The response is not compressed. gzip or br would reduce transfer size.' });
  }

  const samples: TimingSample[] = [...previous.slice(-window), { timestamp: response.timestamp, total: t.total, status: response.status }];
  return { warnings, samples, stats: computeStats(samples.map((s) => s.total)) };
}
