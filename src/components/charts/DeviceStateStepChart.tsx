import { useMemo } from 'react';
import type { DeviceState, TelemetryBufferSlot } from '../../types/telemetry';
import { formatWibTime } from '../../utils/time';
import {
  ECHART_MONO_FONT,
  ECHART_TOOLTIP_BASE,
  EChartBox,
  type TelemetryChartOption,
} from './EChartBox';

interface DeviceStateStepChartProps {
  buffer: TelemetryBufferSlot[];
  isInitialized: boolean;
}

const STATE_TO_LEVEL: Record<DeviceState, number> = {
  MONITORING: 0,
  CANCELLED: 1,
  PRE_ALARM_15S: 2,
  FALL_ALERT: 3,
  SOS_MANUAL: 4,
};

const LEVEL_TO_LABEL: Record<number, string> = {
  0: 'MONITORING',
  1: 'CANCELLED',
  2: 'PRE_ALARM',
  3: 'FALL_ALERT',
  4: 'SOS_MANUAL',
};

export function DeviceStateStepChart({
  buffer,
  isInitialized,
}: DeviceStateStepChartProps) {
  const option = useMemo<TelemetryChartOption>(() => {
    const xLabels = buffer.map((slot) =>
      formatWibTime(slot.ts_ms).replace(' WIB', ''),
    );

    const stepData = buffer.map((slot) =>
      slot.sample !== null ? STATE_TO_LEVEL[slot.sample.device_state] : null,
    );

    const hasAlertInWindow = buffer.some(
      (slot) =>
        slot.sample?.device_state === 'FALL_ALERT' ||
        slot.sample?.device_state === 'SOS_MANUAL',
    );
    const hasPreAlarmInWindow = buffer.some(
      (slot) => slot.sample?.device_state === 'PRE_ALARM_15S',
    );

    const lineColor = hasAlertInWindow
      ? '#e11d48'
      : hasPreAlarmInWindow
        ? '#d97706'
        : '#059669';

    return {
      grid: {
        top: 16,
        right: 24,
        bottom: 24,
        left: 96,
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
            `<div>device_state : <strong>${s.device_state}</strong></div>`,
            `<div>buzzer_on    : <strong>${s.buzzer_on ? 'ON' : 'OFF'}</strong></div>`,
            `<div>last_button  : <strong>${s.last_button}</strong></div>`,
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
        max: 4,
        interval: 1,
        axisLabel: {
          color: '#475569',
          fontSize: 10,
          fontFamily: ECHART_MONO_FONT,
          formatter: (val: number) => LEVEL_TO_LABEL[val] ?? '',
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
          name: 'device_state',
          type: 'line',
          step: 'end',
          connectNulls: false,
          showSymbol: true,
          symbolSize: 5,
          lineStyle: {
            width: 2.2,
            color: lineColor,
          },
          itemStyle: {
            color: lineColor,
          },
          areaStyle: {
            color: hasAlertInWindow
              ? 'rgba(225, 29, 72, 0.08)'
              : hasPreAlarmInWindow
                ? 'rgba(217, 119, 6, 0.08)'
                : 'rgba(5, 150, 105, 0.07)',
          },
          data: stepData,
        },
      ],
    };
  }, [buffer]);

  return (
    <EChartBox
      option={option}
      heightClass="h-40"
      loading={!isInitialized && buffer.length === 0}
      empty={isInitialized && buffer.length === 0}
      emptyMessage="Menunggu transisi status perangkat (device_state)..."
      ariaLabel="Step chart transisi device_state perangkat LanSia IoT"
    />
  );
}
