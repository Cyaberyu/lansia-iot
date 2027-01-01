import { useMemo } from 'react';
import type { EpochHistoryPoint } from '../../ai/mlpClassifier';
import {
  ECHART_MONO_FONT,
  ECHART_TOOLTIP_BASE,
  EChartBox,
  type TelemetryChartOption,
} from './EChartBox';

interface TrainingHistoryChartProps {
  history: EpochHistoryPoint[];
}

export function TrainingHistoryChart({ history }: TrainingHistoryChartProps) {
  const option = useMemo<TelemetryChartOption>(() => {
    const epochs = history.map((h) => `Ep ${h.epoch}`);
    const trainLoss = history.map((h) => h.trainLoss);
    const valLoss = history.map((h) => h.valLoss);
    const trainAcc = history.map((h) => h.trainAcc);
    const valAcc = history.map((h) => h.valAcc);

    return {
      grid: {
        top: 48,
        right: 54,
        bottom: 26,
        left: 50,
      },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 12,
        itemHeight: 6,
        itemGap: 16,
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
        boundaryGap: false,
        data: epochs,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { show: false },
        axisLabel: {
          color: '#64748b',
          fontSize: 10,
          fontFamily: ECHART_MONO_FONT,
          hideOverlap: true,
        },
      },
      yAxis: [
        {
          type: 'value',
          name: 'Loss',
          nameGap: 12,
          nameTextStyle: {
            color: '#64748b',
            fontSize: 10,
            fontFamily: ECHART_MONO_FONT,
            align: 'right',
          },
          axisLabel: {
            color: '#64748b',
            fontSize: 10,
            fontFamily: ECHART_MONO_FONT,
            formatter: (v: number) => v.toFixed(2),
          },
          splitLine: {
            lineStyle: { color: '#e2e8f0', type: 'dashed' },
          },
        },
        {
          type: 'value',
          name: 'Acc (%)',
          nameGap: 12,
          min: 0,
          max: 100,
          position: 'right',
          nameTextStyle: {
            color: '#059669',
            fontSize: 10,
            fontFamily: ECHART_MONO_FONT,
            align: 'left',
          },
          axisLabel: {
            color: '#059669',
            fontSize: 10,
            fontFamily: ECHART_MONO_FONT,
            formatter: (v: number) => `${v}%`,
          },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'Train Loss',
          type: 'line',
          yAxisIndex: 0,
          showSymbol: false,
          lineStyle: { width: 1.8, color: '#e11d48' },
          itemStyle: { color: '#e11d48' },
          data: trainLoss,
        },
        {
          name: 'Val Loss',
          type: 'line',
          yAxisIndex: 0,
          showSymbol: false,
          lineStyle: { width: 1.6, type: 'dashed', color: '#f59e0b' },
          itemStyle: { color: '#f59e0b' },
          data: valLoss,
        },
        {
          name: 'Train Acc (%)',
          type: 'line',
          yAxisIndex: 1,
          showSymbol: false,
          lineStyle: { width: 1.8, color: '#059669' },
          itemStyle: { color: '#059669' },
          data: trainAcc,
        },
        {
          name: 'Val Acc (%)',
          type: 'line',
          yAxisIndex: 1,
          showSymbol: false,
          lineStyle: { width: 2, color: '#0284c7' },
          itemStyle: { color: '#0284c7' },
          data: valAcc,
        },
      ],
    };
  }, [history]);

  return (
    <EChartBox
      option={option}
      heightClass="h-60"
      empty={history.length === 0}
      emptyMessage="Klik 'Latih Model MLP Sekarang' untuk melihat kurva konvergensi Cross-Entropy Loss & Accuracy per Epoch."
      ariaLabel="Grafik kurva pelatihan Loss dan Accuracy MLP per Epoch"
    />
  );
}
