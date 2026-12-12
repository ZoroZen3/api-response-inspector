// Geometry for the small charts (timing waterfall and sparklines).
// Only measured values are drawn; unmeasured phases are reported as such.

import type { Timings } from '../../shared/models';

export type PhaseName = 'dns' | 'tcp' | 'tls' | 'ttfb' | 'download';

export interface PhaseSegment {
  name: PhaseName;
  label: string;
  description: string;
  /** null when the phase was not measured. */
  start: number | null;
  duration: number | null;
}

const PHASES: Array<{ name: PhaseName; label: string; description: string }> = [
  { name: 'dns', label: 'DNS lookup', description: 'Resolving the host name' },
  { name: 'tcp', label: 'TCP connect', description: 'Opening the connection' },
  { name: 'tls', label: 'TLS handshake', description: 'Negotiating encryption' },
  { name: 'ttfb', label: 'Waiting (TTFB)', description: 'From sending the request to the first response byte' },
  { name: 'download', label: 'Download', description: 'Receiving the response body' },
];

export interface Waterfall {
  phases: PhaseSegment[];
  total: number;
  /** Total time not covered by measured phases (e.g. writing the request, redirects). */
  unattributed: number;
}

export function buildWaterfall(timings: Timings): Waterfall {
  let cursor = 0;
  let measured = 0;
  const phases = PHASES.map((p) => {
    const d = timings[p.name];
    if (d === null || !Number.isFinite(d)) return { ...p, start: null, duration: null };
    const seg = { ...p, start: cursor, duration: d };
    cursor += d;
    measured += d;
    return seg;
  });
  const unattributed = Math.max(0, timings.total - measured);
  return { phases, total: Math.max(timings.total, measured), unattributed: unattributed < 0.5 ? 0 : unattributed };
}

export interface SparkPoint {
  x: number;
  y: number;
  value: number;
  index: number;
}

export interface Sparkline {
  points: SparkPoint[];
  line: string;
  area: string;
  max: number;
  /** y coordinate of a value, for reference lines. */
  yOf: (value: number) => number;
  /** x coordinate of an index (including gaps). */
  xOf: (index: number) => number;
}

/**
 * Evenly spaced points with a zero baseline so magnitudes read honestly.
 * `null` values (e.g. failed checks without a duration) break the line.
 */
export function buildSparkline(values: ReadonlyArray<number | null>, width: number, height: number, pad = 4, minMax = 0): Sparkline {
  const numeric = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const max = Math.max(minMax, ...numeric, 1);
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const yOf = (v: number) => pad + innerH - (Math.max(0, v) / max) * innerH;
  const xOf = (index: number) => (values.length === 1 ? pad + innerW / 2 : pad + (index / (values.length - 1)) * innerW);
  const points: SparkPoint[] = [];
  let line = '';
  let gap = true;
  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) {
      gap = true;
      return;
    }
    const p = { x: xOf(index), y: yOf(value), value, index };
    points.push(p);
    line += `${line ? ' ' : ''}${gap ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    gap = false;
  });
  const base = (pad + innerH).toFixed(1);
  const continuous = points.length > 1 && points.length === values.length;
  const area = continuous ? `${line} L${points[points.length - 1]!.x.toFixed(1)},${base} L${points[0]!.x.toFixed(1)},${base} Z` : '';
  return { points, line, area, max, yOf, xOf };
}

/** Index of the point closest to an x coordinate. */
export function nearestIndex(points: readonly SparkPoint[], x: number): number {
  let best = -1;
  let bestDist = Infinity;
  for (const p of points) {
    const d = Math.abs(p.x - x);
    if (d < bestDist) {
      bestDist = d;
      best = p.index;
    }
  }
  return best;
}
