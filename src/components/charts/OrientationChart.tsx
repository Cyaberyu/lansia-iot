import { useMemo } from 'react';
import type { TelemetryBufferSlot } from '../../types/telemetry';
import { computeTiltAngleDeg } from '../../utils/math';
import { formatWibTime } from '../../utils/time';
import {
  ECHART_MONO_FONT,
  ECHART_TOOLTIP_BASE,
  EChartBox,
  type TelemetryChartOption,
} from './EChartBox';

interface OrientationChartProps {
  buffer: TelemetryBufferSlot[];
  tiltThresholdDeg: number;
  isInitialized: boolean;
}

export function OrientationChart({
  buffer,
  tiltThresholdDeg,
  isInitialized,
}: OrientationChartProps) {
  const option = useMemo<TelemetryChartOption>(() => {
    const xLabels = buffer.map((slot) =>
      formatWibTime(slot.ts_ms).replace(' WIB', ''),
    );

    const pitchSeries = buffer.map((slot) =>
      slot.sample !== null ? slot.sample.pitch : null,
    );
    const rollSeries = buffer.map((slot) =>
      slot.sample !== null ? slot.sample.roll : null,
    );
    const yawSeries = buffer.map((slot) =>
      slot.sample !== null ? slot.sample.yaw : null,
    );

    return {
      grid: {
        top: 36,
        right: 52,
        bottom: 26,
        left: 46,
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
          const tilt = computeTiltAngleDeg(s.pitch, s.roll);
          return [
            `<div style="font-weight:700;margin-bottom:2px">#${s.seq} · ${timeStr}</div>`,
            `<div>Pitch : <strong>${s.pitch.toFixed(1)}°</strong></div>`,
            `<div>Roll  : <strong>${s.roll.toFixed(1)}°</strong></div>`,
            `<div>Yaw   : <strong>${s.yaw.toFixed(1)}°</strong></div>`,
            `<div style="margin-top:2px;border-top:1px solid #e2e8f0;padding-top:2px">Tilt Total: <strong>${tilt.toFixed(1)}°</strong> (batas ±${tiltThresholdDeg}°)</div>`,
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
      yAxis: [
        {
          type: 'value',
          min: -90,
          max: 90,
          interval: 30,
          axisLabel: {
            color: '#64748b',
            fontSize: 10,
            fontFamily: ECHART_MONO_FONT,
            formatter: (v: number) => `${v}°`,
          },
          splitLine: {
            lineStyle: {
              color: '#e2e8f0',
              type: 'dashed',
            },
          },
        },
        {
          type: 'value',
          min: 0,
          max: 360,
          interval: 120,
          position: 'right',
          axisLabel: {
            color: '#94a3b8',
            fontSize: 9,
            fontFamily: ECHART_MONO_FONT,
            formatter: (v: number) => `${v}°`,
          },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'Pitch (°)',
          type: 'line',
          yAxisIndex: 0,
          connectNulls: false,
          showSymbol: false,
          lineStyle: { width: 2, color: '#0f172a' },
          itemStyle: { color: '#0f172a' },
          data: pitchSeries,
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            lineStyle: {
              color: '#d97706',
              type: 'dashed',
              width: 1.4,
            },
            label: {
              position: 'insideEndTop',
              color: '#b45309',
              fontFamily: ECHART_MONO_FONT,
              fontSize: 10,
              fontWeight: 'bold',
            },
            data: [
              {
                yAxis: tiltThresholdDeg,
                label: { formatter: `+${tiltThresholdDeg}°` },
              },
              {
                yAxis: -tiltThresholdDeg,
                label: {
                  position: 'insideEndBottom',
                  formatter: `-${tiltThresholdDeg}°`,
                },
              },
            ],
          },
        },
        {
          name: 'Roll (°)',
          type: 'line',
          yAxisIndex: 0,
          connectNulls: false,
          showSymbol: false,
          lineStyle: { width: 1.8, color: '#0284c7' },
          itemStyle: { color: '#0284c7' },
          data: rollSeries,
        },
        {
          name: 'Yaw (0–360°)',
          type: 'line',
          yAxisIndex: 1,
          connectNulls: false,
          showSymbol: false,
          lineStyle: { width: 1.3, type: 'dotted', color: '#64748b' },
          itemStyle: { color: '#64748b' },
          data: yawSeries,
        },
      ],
    };
  }, [buffer, tiltThresholdDeg]);

  return (
    <EChartBox
      option={option}
      heightClass="h-56"
      loading={!isInitialized && buffer.length === 0}
      empty={isInitialized && buffer.length === 0}
      emptyMessage="Menunggu stream orientasi Pitch, Roll, Yaw BNO055..."
      ariaLabel={`Grafik orientasi Pitch, Roll, dan Yaw dengan batas kemiringan ±${tiltThresholdDeg} derajat`}
    />
  );
}
