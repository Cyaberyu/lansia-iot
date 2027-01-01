import { useMemo } from 'react';
import type { QosBenchmarkResult, QosScenarioId } from '../../types/telemetry';
import {
  ECHART_MONO_FONT,
  ECHART_TOOLTIP_BASE,
  EChartBox,
  type TelemetryChartOption,
} from './EChartBox';

interface QosComparisonBarChartProps {
  resultsByScenario: Record<QosScenarioId, QosBenchmarkResult | null>;
}

const SCENARIO_ORDER: ReadonlyArray<{ id: QosScenarioId; shortLabel: string }> = [
  { id: 'A_DEKAT_STABIL', shortLabel: 'Skenario A\n(Dekat/Stabil)' },
  { id: 'B_JAUH_TEMBOK', shortLabel: 'Skenario B\n(Jauh/Tembok)' },
  { id: 'C_INTERVAL_CEPAT', shortLabel: 'Skenario C\n(Interval Cepat)' },
];

export function QosComparisonBarChart({
  resultsByScenario,
}: QosComparisonBarChartProps) {
  const hasAnyResult = Object.values(resultsByScenario).some((r) => r !== null);

  const latencyOption = useMemo<TelemetryChartOption>(() => {
    const categories = SCENARIO_ORDER.map((s) => s.shortLabel);
    const delays = SCENARIO_ORDER.map(
      (s) => resultsByScenario[s.id]?.avg_delay_ms ?? 0,
    );
    const jitters = SCENARIO_ORDER.map(
      (s) => resultsByScenario[s.id]?.jitter_ms ?? 0,
    );

    return {
      grid: { top: 32, right: 20, bottom: 36, left: 48 },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 12,
        itemHeight: 8,
        textStyle: {
          color: '#475569',
          fontSize: 11,
          fontFamily: ECHART_MONO_FONT,
        },
      },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: 'axis',
      },
      xAxis: {
        type: 'category',
        data: categories,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { show: false },
        axisLabel: {
          color: '#475569',
          fontSize: 10,
          fontFamily: ECHART_MONO_FONT,
          interval: 0,
        },
      },
      yAxis: {
        type: 'value',
        axisLabel: {
          color: '#64748b',
          fontSize: 10,
          fontFamily: ECHART_MONO_FONT,
          formatter: (v: number) => `${v}ms`,
        },
        splitLine: {
          lineStyle: { color: '#e2e8f0', type: 'dashed' },
        },
      },
      series: [
        {
          name: 'Avg Delay (ms)',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { color: '#0f172a', borderRadius: [4, 4, 0, 0] },
          data: delays,
        },
        {
          name: 'Jitter (ms)',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { color: '#d97706', borderRadius: [4, 4, 0, 0] },
          data: jitters,
        },
      ],
    };
  }, [resultsByScenario]);

  const throughputLossOption = useMemo<TelemetryChartOption>(() => {
    const categories = SCENARIO_ORDER.map((s) => s.shortLabel);
    const throughputs = SCENARIO_ORDER.map(
      (s) => resultsByScenario[s.id]?.throughput_bps ?? 0,
    );
    const losses = SCENARIO_ORDER.map(
      (s) => resultsByScenario[s.id]?.packet_loss_pct ?? 0,
    );

    return {
      grid: { top: 32, right: 48, bottom: 36, left: 58 },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 12,
        itemHeight: 8,
        textStyle: {
          color: '#475569',
          fontSize: 11,
          fontFamily: ECHART_MONO_FONT,
        },
      },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: 'axis',
      },
      xAxis: {
        type: 'category',
        data: categories,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { show: false },
        axisLabel: {
          color: '#475569',
          fontSize: 10,
          fontFamily: ECHART_MONO_FONT,
          interval: 0,
        },
      },
      yAxis: [
        {
          type: 'value',
          axisLabel: {
            color: '#059669',
            fontSize: 10,
            fontFamily: ECHART_MONO_FONT,
            formatter: (v: number) =>
              v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`,
          },
          splitLine: {
            lineStyle: { color: '#e2e8f0', type: 'dashed' },
          },
        },
        {
          type: 'value',
          min: 0,
          max: (val: { max: number }) => Math.max(15, Math.ceil(val.max + 5)),
          position: 'right',
          axisLabel: {
            color: '#e11d48',
            fontSize: 10,
            fontFamily: ECHART_MONO_FONT,
            formatter: (v: number) => `${v}%`,
          },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'Throughput (bps)',
          type: 'bar',
          yAxisIndex: 0,
          barMaxWidth: 28,
          itemStyle: { color: '#059669', borderRadius: [4, 4, 0, 0] },
          data: throughputs,
        },
        {
          name: 'Packet Loss (%)',
          type: 'bar',
          yAxisIndex: 1,
          barMaxWidth: 28,
          itemStyle: { color: '#e11d48', borderRadius: [4, 4, 0, 0] },
          data: losses,
        },
      ],
    };
  }, [resultsByScenario]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
        <div className="text-xs font-semibold text-slate-800 mb-2">
          Perbandingan Delay &amp; Jitter (ms)
        </div>
        <EChartBox
          option={latencyOption}
          heightClass="h-56"
          empty={!hasAnyResult}
          emptyMessage="Jalankan minimal 1 skenario uji 30 sampel untuk membandingkan Delay & Jitter."
          ariaLabel="Bar chart perbandingan Delay rata-rata dan Jitter antar 3 skenario QoS"
        />
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
        <div className="text-xs font-semibold text-slate-800 mb-2">
          Perbandingan Throughput (bps) &amp; Packet Loss (%)
        </div>
        <EChartBox
          option={throughputLossOption}
          heightClass="h-56"
          empty={!hasAnyResult}
          emptyMessage="Jalankan minimal 1 skenario uji 30 sampel untuk membandingkan Throughput & Packet Loss."
          ariaLabel="Bar chart perbandingan Throughput dan Packet Loss antar 3 skenario QoS"
        />
      </div>
    </div>
  );
}
