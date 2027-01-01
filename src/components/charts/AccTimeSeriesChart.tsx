import { useMemo } from 'react';
import type { TelemetryBufferSlot } from '../../types/telemetry';
import { formatWibTime } from '../../utils/time';
import {
  ECHART_MONO_FONT,
  ECHART_TOOLTIP_BASE,
  EChartBox,
  type TelemetryChartOption,
} from './EChartBox';

interface AccTimeSeriesChartProps {
  buffer: TelemetryBufferSlot[];
  accThresholdG: number;
  isInitialized: boolean;
}

export function AccTimeSeriesChart({
  buffer,
  accThresholdG,
  isInitialized,
}: AccTimeSeriesChartProps) {
  const option = useMemo<TelemetryChartOption>(() => {
    const xLabels = buffer.map((slot) =>
      formatWibTime(slot.ts_ms).replace(' WIB', ''),
    );

    const accSeries = buffer.map((slot) =>
      slot.sample !== null ? slot.sample.acc_g : null,
    );
    const linearSeries = buffer.map((slot) =>
      slot.sample !== null ? slot.sample.linear_acc_g : null,
    );

    // Build anomaly markPoint markers for threshold crossings or emergency states
    const anomalyPoints: Array<{
      name: string;
      coord: [number, number];
      value: string;
      itemStyle: { color: string };
    }> = [];

    buffer.forEach((slot, idx) => {
      const s = slot.sample;
      if (!s) return;
      const isEmergencyState =
        s.device_state === 'FALL_ALERT' ||
        s.device_state === 'SOS_MANUAL' ||
        s.device_state === 'PRE_ALARM_15S';
      const isSpike = s.acc_g >= accThresholdG;

      if (isSpike || isEmergencyState) {
        const prev = idx > 0 ? buffer[idx - 1]?.sample : null;
        // Mark peak/onset transitions so consecutive 15s countdown frames don't clutter the curve
        const prevWasSameEmergency =
          prev !== null &&
          prev !== undefined &&
          prev.device_state === s.device_state &&
          !isSpike;

        if (!prevWasSameEmergency) {
          anomalyPoints.push({
            name: s.device_state,
            coord: [idx, s.acc_g],
            value: `${s.acc_g.toFixed(2)}g`,
            itemStyle: {
              color:
                s.device_state === 'FALL_ALERT' || s.device_state === 'SOS_MANUAL'
                  ? '#e11d48'
                  : '#d97706',
            },
          });
        }
      }
    });

    const maxObserved = buffer.reduce(
      (acc, slot) => Math.max(acc, slot.sample?.acc_g ?? 0),
      accThresholdG + 0.6,
    );
    const yMax = Math.max(4.0, Math.ceil((maxObserved + 0.4) * 2) / 2);

    return {
      grid: {
        top: 36,
        right: 54,
        bottom: 26,
        left: 44,
      },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 12,
        itemHeight: 6,
        itemGap: 18,
        textStyle: {
          color: '#475569',
          fontSize: 11,
          fontFamily: ECHART_MONO_FONT,
        },
      },
      tooltip: {
        ...ECHART_TOOLTIP_BASE,
        trigger: 'axis',
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [];
          const first = list[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? 0;
          const slot = buffer[idx];
          if (!slot) return '';
          const timeStr = formatWibTime(slot.ts_ms);
          if (slot.sample === null) {
            return `<div style="font-weight:700;color:#be123c">${timeStr}</div><div style="color:#be123c">DATA NULL — PERANGKAT OFFLINE (GAP)</div>`;
          }
          const s = slot.sample;
          return [
            `<div style="font-weight:700;margin-bottom:2px">#${s.seq} · ${timeStr}</div>`,
            `<div>acc_g        : <strong>${s.acc_g.toFixed(2)} g</strong></div>`,
            `<div>linear_acc_g : <strong>${s.linear_acc_g.toFixed(2)} g</strong></div>`,
            `<div>state        : <strong>${s.device_state}</strong></div>`,
          ].join('');
        },
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: xLabels,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { show: false },
        axisLabel: {
          color: '#64748b',
          fontSize: 10,
          fontFamily: ECHART_MONO_FONT,
          hideOverlap: true,
        },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: yMax,
        axisLabel: {
          color: '#64748b',
          fontSize: 10,
          fontFamily: ECHART_MONO_FONT,
          formatter: (v: number) => `${v.toFixed(1)}g`,
        },
        splitLine: {
          lineStyle: {
            color: '#e2e8f0',
            type: 'dashed',
          },
        },
      },
      series: [
        {
          name: 'acc_g (Resultant)',
          type: 'line',
          connectNulls: false,
          showSymbol: false,
          symbolSize: 5,
          smooth: false,
          lineStyle: {
            width: 2,
            color: '#0f172a',
          },
          itemStyle: {
            color: '#0f172a',
          },
          areaStyle: {
            color: 'rgba(15, 23, 42, 0.05)',
          },
          data: accSeries,
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            lineStyle: {
              color: '#e11d48',
              type: 'dashed',
              width: 1.5,
            },
            label: {
              position: 'end',
              formatter: `${accThresholdG.toFixed(1)} g`,
              color: '#be123c',
              fontFamily: ECHART_MONO_FONT,
              fontSize: 10,
              fontWeight: 'bold',
            },
            data: [{ yAxis: accThresholdG }],
          },
          markPoint: {
            symbol: 'circle',
            symbolSize: 10,
            label: {
              show: true,
              position: 'top',
              distance: 4,
              fontFamily: ECHART_MONO_FONT,
              fontSize: 10,
              fontWeight: 'bold',
              color: '#be123c',
              formatter: (p: { value?: unknown }) => String(p.value ?? ''),
            },
            data: anomalyPoints,
          },
        },
        {
          name: 'linear_acc_g',
          type: 'line',
          connectNulls: false,
          showSymbol: false,
          smooth: false,
          lineStyle: {
            width: 1.5,
            type: 'dotted',
            color: '#0284c7',
          },
          itemStyle: {
            color: '#0284c7',
          },
          data: linearSeries,
        },
      ],
    };
  }, [buffer, accThresholdG]);

  return (
    <EChartBox
      option={option}
      heightClass="h-56"
      loading={!isInitialized && buffer.length === 0}
      empty={isInitialized && buffer.length === 0}
      emptyMessage="Menunggu stream akselerasi BNO055 (acc_g)..."
      ariaLabel={`Grafik time-series akselerasi BNO055 dengan garis ambang ${accThresholdG.toFixed(1)} g dan celah jujur saat offline`}
    />
  );
}
