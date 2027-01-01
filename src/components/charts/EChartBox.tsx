import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, type BarSeriesOption, type LineSeriesOption } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
  type GridComponentOption,
  type LegendComponentOption,
  type MarkLineComponentOption,
  type MarkPointComponentOption,
  type TooltipComponentOption,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { ComposeOption } from 'echarts/core';

echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  CanvasRenderer,
]);

export type TelemetryChartOption = ComposeOption<
  | LineSeriesOption
  | BarSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
  | MarkLineComponentOption
  | MarkPointComponentOption
>;

export const ECHART_MONO_FONT =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

export const ECHART_TOOLTIP_BASE: TooltipComponentOption = {
  backgroundColor: 'rgba(255, 255, 255, 0.97)',
  borderColor: '#cbd5e1',
  borderWidth: 1,
  padding: [8, 10],
  textStyle: {
    color: '#0f172a',
    fontSize: 11,
    fontFamily: ECHART_MONO_FONT,
  },
  extraCssText:
    'font-variant-numeric: tabular-nums; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08); border-radius: 8px;',
};

export interface EChartBoxProps {
  option: TelemetryChartOption;
  heightClass?: string;
  ariaLabel: string;
  loading?: boolean;
  empty?: boolean;
  emptyMessage?: string;
}

/**
 * Reusable Apache ECharts wrapper adhering to DESIGN.md §4.2:
 * - ResizeObserver-driven responsive resizing
 * - Guaranteed chart.dispose() cleanup on unmount
 * - Tabular monospace numeric rendering + accessible loading skeleton & empty state
 */
export function EChartBox({
  option,
  heightClass = 'h-52',
  ariaLabel,
  loading = false,
  empty = false,
  emptyMessage = 'Belum ada data telemetri untuk ditampilkan.',
}: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || loading || empty) {
      if (instanceRef.current) {
        instanceRef.current.dispose();
        instanceRef.current = null;
      }
      return;
    }

    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    instanceRef.current = chart;

    const observer = new ResizeObserver(() => {
      if (instanceRef.current && !instanceRef.current.isDisposed()) {
        instanceRef.current.resize();
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      if (instanceRef.current && !instanceRef.current.isDisposed()) {
        instanceRef.current.dispose();
      }
      instanceRef.current = null;
    };
  }, [loading, empty]);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart || chart.isDisposed() || loading || empty) return;

    chart.setOption(
      {
        animation: true,
        animationDuration: 220,
        animationDurationUpdate: 140,
        animationEasingUpdate: 'cubicOut',
        ...option,
      },
      { notMerge: true, lazyUpdate: true },
    );
  }, [option, loading, empty]);

  if (loading) {
    return (
      <div
        role="status"
        aria-label={`Memuat grafik: ${ariaLabel}`}
        className={`${heightClass} w-full rounded-lg border border-slate-100 bg-slate-50 p-3 flex flex-col justify-between animate-pulse`}
      >
        <div className="h-2.5 w-28 rounded bg-slate-200" />
        <div className="space-y-2">
          <div className="h-2 w-full rounded bg-slate-200/70" />
          <div className="h-2 w-5/6 rounded bg-slate-200/70" />
          <div className="h-2 w-4/6 rounded bg-slate-200/70" />
        </div>
        <div className="h-2 w-full rounded bg-slate-200" />
      </div>
    );
  }

  if (empty) {
    return (
      <div
        role="img"
        aria-label={ariaLabel}
        className={`${heightClass} w-full rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 flex items-center justify-center text-center`}
      >
        <p className="text-xs text-slate-500 max-w-sm">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <figure className="w-full m-0">
      <div
        ref={containerRef}
        role="img"
        aria-label={ariaLabel}
        className={`${heightClass} w-full tabular-nums select-none`}
      />
    </figure>
  );
}
