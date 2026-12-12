// Small charts: request timing waterfall and latency sparkline.
// Single-series charts use one theme hue; text always uses text colors.

import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Timings } from '../../shared/models';
import { formatDuration } from '../../shared/format';
import { buildSparkline, buildWaterfall, nearestIndex } from '../lib/charts';

export function TimingWaterfall({ timings }: { timings: Timings }) {
  const w = buildWaterfall(timings);
  const pct = (v: number) => `${w.total > 0 ? (v / w.total) * 100 : 0}%`;
  return (
    <div className="flex flex-col gap-1.5" role="table" aria-label="Request timing phases">
      {w.phases.map((p) => (
        <div key={p.name} role="row" className="grid grid-cols-[9.5rem_1fr_5.5rem] items-center gap-3">
          <span role="rowheader" title={p.description}>
            {p.label}
          </span>
          <div role="cell" className="relative h-[10px]" aria-hidden={p.duration === null}>
            {p.duration !== null && p.start !== null ? (
              <div
                className="absolute top-0 h-full min-w-[2px] rounded-[3px] bg-chart"
                style={{ left: pct(p.start), width: pct(p.duration) }}
                title={`${p.label}: ${formatDuration(p.duration)} (starts at ${formatDuration(p.start)})`}
              />
            ) : (
              <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-grid" />
            )}
          </div>
          <span role="cell" className="text-right tabular-nums">
            {p.duration !== null ? formatDuration(p.duration) : <span className="text-muted">not measured</span>}
          </span>
        </div>
      ))}
      {w.unattributed > 0 && (
        <div role="row" className="grid grid-cols-[9.5rem_1fr_5.5rem] items-center gap-3">
          <span role="rowheader" className="text-muted" title="Part of the total that the measured phases do not cover, such as writing the request, redirects or unmeasured phases.">
            Not attributed
          </span>
          <div role="cell" className="relative h-[10px]">
            <div className="absolute top-0 h-full rounded-[3px] bg-muted opacity-35" style={{ left: pct(w.total - w.unattributed), width: pct(w.unattributed) }} />
          </div>
          <span role="cell" className="text-right text-muted tabular-nums">
            {formatDuration(w.unattributed)}
          </span>
        </div>
      )}
      <div role="row" className="grid grid-cols-[9.5rem_1fr_5.5rem] items-center gap-3 border-t border-border pt-1.5 font-semibold">
        <span role="rowheader">Total</span>
        <span role="cell" />
        <span role="cell" className="text-right tabular-nums">
          {formatDuration(timings.total)}
        </span>
      </div>
    </div>
  );
}

export interface SparklineProps {
  values: Array<number | null>;
  /** Text for each point in the tooltip (e.g. time and status). */
  describe: (index: number) => string;
  /** Marks points as failed (drawn as a cross at the top edge, never colour alone). */
  failed?: (index: number) => boolean;
  threshold?: { value: number; label: string };
  height?: number;
  label: string;
}

export function Sparkline({ values, describe, failed, threshold, height = 56, label }: SparklineProps) {
  const width = 320;
  const pad = 6;
  const s = buildSparkline(values, width, height, pad, threshold?.value ?? 0);
  const [active, setActive] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const last = s.points[s.points.length - 1];

  const onPointer = (e: PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || values.length === 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * width;
    const all = values.map((_, index) => ({ x: s.xOf(index), y: 0, value: 0, index }));
    setActive(nearestIndex(all, x));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (values.length === 0) return;
    if (e.key === 'ArrowRight') setActive((a) => Math.min(values.length - 1, (a ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? values.length) - 1));
    else if (e.key === 'Escape') setActive(null);
    else return;
    e.preventDefault();
  };

  if (values.length === 0) return <div className="text-muted">No data yet.</div>;
  const activeValue = active !== null ? values[active] : null;
  const tooltipLeft = active !== null ? (s.xOf(active) / width) * 100 : 0;
  return (
    <div className="relative">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="block h-auto w-full overflow-visible focus:outline-1 focus:outline-focus"
        style={{ height }}
        role="img"
        aria-label={label}
        tabIndex={0}
        onPointerMove={onPointer}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        <line x1={pad} x2={width - pad} y1={height - pad} y2={height - pad} stroke="var(--color-grid)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {threshold && (
          <line x1={pad} x2={width - pad} y1={s.yOf(threshold.value)} y2={s.yOf(threshold.value)} stroke="var(--color-warning)" strokeWidth={1} vectorEffect="non-scaling-stroke" opacity={0.7} />
        )}
        {s.area && <path d={s.area} fill="var(--color-chart)" opacity={0.1} />}
        <path d={s.line} fill="none" stroke="var(--color-chart)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {active !== null && <line x1={s.xOf(active)} x2={s.xOf(active)} y1={pad} y2={height - pad} stroke="var(--color-muted)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      </svg>
      {/* Dots and failure marks are HTML so they keep their shape when the SVG stretches. */}
      {failed &&
        values.map((_, i) =>
          failed(i) ? (
            <span
              key={i}
              aria-hidden
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-[11px] leading-none font-bold text-failed"
              style={{ left: `${(s.xOf(i) / width) * 100}%`, top: pad }}
            >
              ✕
            </span>
          ) : null,
        )}
      {last && <Dot x={(last.x / width) * 100} y={last.y} />}
      {active !== null && activeValue !== null && activeValue !== undefined && <Dot x={tooltipLeft} y={s.yOf(activeValue)} />}
      {threshold && (
        <span className="absolute right-0 -translate-y-full text-[0.75em] text-muted" style={{ top: s.yOf(threshold.value) }}>
          {threshold.label}
        </span>
      )}
      {active !== null && (
        <div
          role="status"
          className="pointer-events-none absolute -top-1 z-10 -translate-y-full rounded-[2px] border border-border bg-raised px-2 py-1 text-[0.85em] whitespace-nowrap shadow"
          style={{ left: `${tooltipLeft}%`, transform: `translate(${tooltipLeft > 60 ? '-100%' : tooltipLeft < 20 ? '0' : '-50%'}, -100%)` }}
        >
          <div className="font-semibold tabular-nums">{activeValue !== null && activeValue !== undefined ? formatDuration(activeValue) : 'no response'}</div>
          <div className="text-muted">{describe(active)}</div>
        </div>
      )}
    </div>
  );
}

function Dot({ x, y }: { x: number; y: number }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg bg-chart"
      style={{ left: `${x}%`, top: y }}
    />
  );
}
