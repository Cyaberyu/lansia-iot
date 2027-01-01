import { Suspense, lazy, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  BrainCircuit,
  Compass,
  Cpu,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type { AiLabel, DeviceState } from '../../types/telemetry';
import { computeTiltAngleDeg } from '../../utils/math';
import { formatWibTime } from '../../utils/time';
import { AccTimeSeriesChart } from '../charts/AccTimeSeriesChart';
import { DeviceStateStepChart } from '../charts/DeviceStateStepChart';
import { KpiSparkline } from '../charts/KpiSparkline';
import { OrientationChart } from '../charts/OrientationChart';
import { ActuatorControlPanel } from '../downlink/ActuatorControlPanel';
import { SimulatorControlPanel } from '../simulator/SimulatorControlPanel';

const DigitalTwinViewport = lazy(() =>
  import('../three/DigitalTwinViewport').then((mod) => ({
    default: mod.DigitalTwinViewport,
  })),
);

const STATE_BADGE: Record<DeviceState, { label: string; cls: string }> = {
  MONITORING: {
    label: 'MONITORING',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  PRE_ALARM_15S: {
    label: 'PRE_ALARM_15S',
    cls: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  FALL_ALERT: {
    label: 'FALL_ALERT',
    cls: 'bg-rose-50 text-rose-700 border-rose-300',
  },
  SOS_MANUAL: {
    label: 'SOS_MANUAL',
    cls: 'bg-rose-50 text-rose-700 border-rose-300',
  },
  CANCELLED: {
    label: 'CANCELLED',
    cls: 'bg-sky-50 text-sky-700 border-sky-200',
  },
};

const AI_LABEL_STYLE: Record<AiLabel, { badge: string; bar: string }> = {
  NORMAL: {
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    bar: 'bg-emerald-600',
  },
  FALSE_ALARM: {
    badge: 'bg-amber-50 text-amber-800 border-amber-300',
    bar: 'bg-amber-500',
  },
  FALL: {
    badge: 'bg-rose-50 text-rose-700 border-rose-300',
    bar: 'bg-rose-600',
  },
  SOS_MANUAL: {
    badge: 'bg-rose-50 text-rose-700 border-rose-300',
    bar: 'bg-rose-700',
  },
};

export function LiveMonitorTab() {
  const live = useTelemetryStore((s) => s.live);
  const config = useTelemetryStore((s) => s.config);
  const activeAiModel = useTelemetryStore((s) => s.activeAiModel);
  const isInitialized = useTelemetryStore((s) => s.isInitialized);
  const buffer = useTelemetryStore((s) => s.buffer);
  const aiPrediction = useTelemetryStore((s) => s.aiPrediction);
  const dataSourceMode = useTelemetryStore((s) => s.dataSourceMode);
  const isSimulatorDrawerOpen = useTelemetryStore(
    (s) => s.isSimulatorDrawerOpen,
  );
  const setActiveTab = useTelemetryStore((s) => s.setActiveTab);

  const tiltDeg = live ? computeTiltAngleDeg(live.pitch, live.roll) : null;
  const accOverThreshold =
    live !== null && live.acc_g >= config.acc_threshold_g;
  const tiltOverThreshold =
    tiltDeg !== null && tiltDeg >= config.tilt_threshold_deg;

  const validSamples = buffer.filter((s) => s.sample !== null).length;
  const nullSamples = buffer.length - validSamples;

  const sparkWindow = useMemo(() => buffer.slice(-24), [buffer]);
  const accSpark = useMemo(
    () => sparkWindow.map((s) => (s.sample ? s.sample.acc_g : null)),
    [sparkWindow],
  );
  const linAccSpark = useMemo(
    () => sparkWindow.map((s) => (s.sample ? s.sample.linear_acc_g : null)),
    [sparkWindow],
  );
  const tiltSpark = useMemo(
    () =>
      sparkWindow.map((s) =>
        s.sample ? computeTiltAngleDeg(s.sample.pitch, s.sample.roll) : null,
      ),
    [sparkWindow],
  );

  const stateBadge = live
    ? STATE_BADGE[live.device_state]
    : {
        label: 'MENUNGGU',
        cls: 'bg-slate-100 text-slate-600 border-slate-200',
      };

  const probabilityBars: Array<{ label: AiLabel; pct: number }> =
    aiPrediction.label === 'SOS_MANUAL'
      ? [
          { label: 'SOS_MANUAL', pct: 100 },
          { label: 'NORMAL', pct: 0 },
          { label: 'FALSE_ALARM', pct: 0 },
          { label: 'FALL', pct: 0 },
        ]
      : [
          { label: 'NORMAL', pct: aiPrediction.probabilities.NORMAL },
          { label: 'FALSE_ALARM', pct: aiPrediction.probabilities.FALSE_ALARM },
          { label: 'FALL', pct: aiPrediction.probabilities.FALL },
        ];

  return (
    <div
      id="tabpanel-live"
      role="tabpanel"
      aria-labelledby="tab-live"
      className="space-y-4"
    >
      {/* Page Heading Row */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            Live Monitor Telemetri BNO055
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Pemantauan sensor 9-DoF, inferensi MLP real-time di browser, dan kontrol aktuator ESP32-WROOM-32D.
          </p>
        </div>
        <div className="font-mono text-xs text-slate-500 tabular-nums">
          Seq:{' '}
          <strong className="text-slate-800">{live ? `#${live.seq}` : '—'}</strong>{' '}
          · Terakhir:{' '}
          <strong className="text-slate-800">
            {live ? formatWibTime(live.ts_ms) : '--:--:-- WIB'}
          </strong>
        </div>
      </div>

      {/* Row 1: 5 KPI Telemetry Cards with Sparklines & Tabular Numbers (DESIGN.md §4.4) */}
      <section
        aria-label="Ringkasan KPI Sensor Real-Time"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3"
      >
        {/* KPI 1: Resultant Acc */}
        <article
          className={`rounded-xl border bg-white p-4 flex flex-col justify-between ${
            accOverThreshold ? 'border-rose-300 bg-rose-50/30' : 'border-slate-200'
          }`}
        >
          <div>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium">Resultant Acc</span>
              <Activity className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-1.5">
                <span
                  className={`font-mono text-2xl font-bold tabular-nums ${
                    accOverThreshold ? 'text-rose-700' : 'text-slate-900'
                  }`}
                >
                  {live ? live.acc_g.toFixed(2) : '—'}
                </span>
                <span className="font-mono text-xs font-medium text-slate-500">
                  g
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                batas {config.acc_threshold_g.toFixed(1)}g
              </span>
            </div>
          </div>
          <KpiSparkline
            values={accSpark}
            min={0.5}
            max={4.5}
            threshold={config.acc_threshold_g}
            strokeColor={accOverThreshold ? '#be123c' : '#0f172a'}
            ariaLabel="Sparkline Resultant Acceleration 24 sampel terakhir"
          />
        </article>

        {/* KPI 2: Linear Acc */}
        <article className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium">Linear Acc (Bebas Gravitasi)</span>
              <Activity className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {live ? live.linear_acc_g.toFixed(2) : '—'}
                </span>
                <span className="font-mono text-xs font-medium text-slate-500">
                  g
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-500">
                {live?.sensor_type ?? 'BNO055'}
              </span>
            </div>
          </div>
          <KpiSparkline
            values={linAccSpark}
            min={0}
            max={3.5}
            strokeColor="#0284c7"
            ariaLabel="Sparkline Linear Acceleration 24 sampel terakhir"
          />
        </article>

        {/* KPI 3: Orientation Pitch / Roll / Yaw */}
        <article
          className={`rounded-xl border bg-white p-4 flex flex-col justify-between ${
            tiltOverThreshold ? 'border-amber-300 bg-amber-50/30' : 'border-slate-200'
          }`}
        >
          <div>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium">Orientasi &amp; Kemiringan</span>
              <Compass className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-1.5">
              <span
                className={`font-mono text-2xl font-bold tabular-nums ${
                  tiltOverThreshold ? 'text-amber-700' : 'text-slate-900'
                }`}
              >
                {tiltDeg !== null ? `${tiltDeg.toFixed(1)}°` : '—'}
              </span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                ±{config.tilt_threshold_deg}°
              </span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-slate-600 tabular-nums">
              P:{live ? live.pitch.toFixed(1) : '—'}° · R:
              {live ? live.roll.toFixed(1) : '—'}° · Y:
              {live ? live.yaw.toFixed(0) : '—'}°
            </p>
          </div>
          <KpiSparkline
            values={tiltSpark}
            min={0}
            max={90}
            threshold={config.tilt_threshold_deg}
            thresholdColor="#d97706"
            strokeColor={tiltOverThreshold ? '#b45309' : '#334155'}
            ariaLabel="Sparkline sudut kemiringan tubuh 24 sampel terakhir"
          />
        </article>

        {/* KPI 4: Device State */}
        <article className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium">Status Perangkat</span>
              <ShieldCheck className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <div className="mt-2">
              <span
                className={`inline-flex items-center rounded-md border px-2 py-1 font-mono text-xs font-bold ${stateBadge.cls}`}
              >
                {stateBadge.label}
              </span>
            </div>
          </div>
          <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between font-mono text-[11px] text-slate-600 tabular-nums">
            <span>
              Buzzer:{' '}
              <strong
                className={
                  live?.buzzer_on ? 'text-rose-700' : 'text-emerald-700'
                }
              >
                {live?.buzzer_on ? 'ON' : 'OFF'}
              </strong>
            </span>
            <span>Btn: {live?.last_button ?? 'NONE'}</span>
          </div>
        </article>

        {/* KPI 5: Calibration & 60-Sample Sliding Buffer */}
        <article className="rounded-xl border border-slate-200 bg-white p-4 sm:col-span-2 lg:col-span-1 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium">Kalibrasi BNO055 (0–3)</span>
              <Cpu className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <div className="mt-2 grid grid-cols-4 gap-1 font-mono text-xs tabular-nums">
              {[
                { k: 'Sys', v: live?.calib_sys ?? 0 },
                { k: 'Gyr', v: live?.calib_gyro ?? 0 },
                { k: 'Acc', v: live?.calib_accel ?? 0 },
                { k: 'Mag', v: live?.calib_mag ?? 0 },
              ].map((c) => (
                <div
                  key={c.k}
                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-center"
                >
                  <div className="text-[10px] text-slate-500">{c.k}</div>
                  <div
                    className={`font-bold ${
                      c.v === 3
                        ? 'text-emerald-700'
                        : c.v >= 1
                          ? 'text-amber-700'
                          : 'text-rose-700'
                    }`}
                  >
                    {c.v}/3
                  </div>
                </div>
              ))}
            </div>
          </div>
          <p className="mt-2 font-mono text-[11px] text-slate-500 tabular-nums">
            Buffer: {buffer.length}/60 ({validSamples} aktif, {nullSamples} gap)
          </p>
        </article>
      </section>

      {/* Row 2: 12-Column Split (Left 7 cols: 3D Slot + Web-Side MLP AI Output | Right 5 cols: Simulator + Actuator 4-State) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left 7 Columns */}
        <div className="xl:col-span-7 space-y-4">
          {/* 3D Motion Digital Twin — Hybrid Mode (Postur Lansia <-> Unit Wearable) */}
          <Suspense
            fallback={
              <section
                aria-label="Memuat 3D Motion Digital Twin"
                className="rounded-xl border border-slate-200 bg-white overflow-hidden"
              >
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <div className="h-4 w-48 rounded bg-slate-200 animate-pulse" />
                  <div className="h-6 w-28 rounded bg-slate-100 animate-pulse" />
                </div>
                <div className="h-[380px] sm:h-[420px] bg-slate-50 flex items-center justify-center">
                  <span className="font-mono text-xs text-slate-500">
                    Memuat Viewport 3D BNO055...
                  </span>
                </div>
              </section>
            }
          >
            <DigitalTwinViewport />
          </Suspense>

          {/* Real-Time Web-Side MLP AI Output Panel */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <BrainCircuit className="h-4 w-4 text-slate-800" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Output AI Deteksi Jatuh (MLP 6→12 ReLU→3 Softmax)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('ai-studio')}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors duration-150 active:scale-[0.97]"
              >
                <span>AI Training Studio</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-medium text-slate-500">
                  Kelas Prediksi
                </div>
                <div className="mt-1.5">
                  <span
                    className={`inline-flex rounded-md border px-2 py-0.5 font-mono text-xs font-bold ${AI_LABEL_STYLE[aiPrediction.label].badge}`}
                  >
                    {aiPrediction.label}
                  </span>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-medium text-slate-500">
                  Confidence
                </div>
                <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {aiPrediction.confidence.toFixed(1)}%
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-medium text-slate-500">
                  Latensi Inferensi
                </div>
                <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                  {aiPrediction.inference_ms.toFixed(2)} ms
                </div>
                <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                  {formatWibTime(aiPrediction.ts_ms)}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-medium text-slate-500">
                  Model Aktif
                </div>
                <div
                  className="mt-1 font-mono text-xs font-bold text-slate-900 truncate"
                  title={activeAiModel.modelName}
                >
                  {aiPrediction.model_version}
                </div>
                <div className="font-mono text-[10px] text-emerald-700 tabular-nums">
                  F1: {activeAiModel.metrics.macroF1.toFixed(1)}%
                </div>
              </div>
            </div>

            {/* Horizontal Bar Distribution of AI Classes */}
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div className="flex items-center justify-between text-[11px] text-slate-500 mb-2">
                <span className="font-semibold text-slate-700">
                  Distribusi Probabilitas Kelas (Softmax)
                </span>
                <span className="font-mono tabular-nums">
                  Ambang Acc ≥ {aiPrediction.threshold_used.toFixed(1)}g · Tilt ≥{' '}
                  {config.tilt_threshold_deg}°
                </span>
              </div>
              <div className="space-y-1.5">
                {probabilityBars.map((item) => (
                  <div
                    key={item.label}
                    className="grid grid-cols-12 items-center gap-2 text-xs"
                  >
                    <span className="col-span-4 sm:col-span-3 font-mono text-[11px] font-semibold text-slate-700">
                      {item.label}
                    </span>
                    <div className="col-span-6 sm:col-span-7 h-2 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-150 ${AI_LABEL_STYLE[item.label].bar}`}
                        style={{ width: `${Math.min(100, Math.max(0, item.pct))}%` }}
                      />
                    </div>
                    <span className="col-span-2 text-right font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                      {item.pct.toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Feature Breakdown & Reason */}
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              <span className="font-semibold text-slate-900">
                Feature Breakdown:{' '}
              </span>
              <span className="font-mono tabular-nums">{aiPrediction.reason}</span>
            </div>
          </section>
        </div>

        {/* Right 5 Columns: Simulator Drawer + Actuator 4-State Panel */}
        <div className="xl:col-span-5 space-y-4">
          <AnimatePresence initial={false}>
            {dataSourceMode === 'SIMULATOR' && isSimulatorDrawerOpen && (
              <motion.div
                key="simulator-panel"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              >
                <SimulatorControlPanel />
              </motion.div>
            )}
          </AnimatePresence>

          <ActuatorControlPanel />
        </div>
      </div>

      {/* Row 3: Apache ECharts Time-Series & Step Chart (Sliding Window 60 Samples) */}
      <section
        aria-label="Grafik Time-Series BNO055 dan Step Chart Status"
        className="space-y-4"
      >
        {/* 2 Side-by-Side Time-Series Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <article className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Resultant &amp; Linear Acceleration (g)
                </h2>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                markLine: {config.acc_threshold_g.toFixed(1)} g · connectNulls: false
              </span>
            </div>

            <AccTimeSeriesChart
              buffer={buffer}
              accThresholdG={config.acc_threshold_g}
              isInitialized={isInitialized}
            />
          </article>

          <article className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Compass className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Orientasi Pitch, Roll &amp; Yaw (°)
                </h2>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                markLine: ±{config.tilt_threshold_deg}° · connectNulls: false
              </span>
            </div>

            <OrientationChart
              buffer={buffer}
              tiltThresholdDeg={config.tilt_threshold_deg}
              isInitialized={isInitialized}
            />
          </article>
        </div>

        {/* Full-Width Step Chart device_state + Compact 60-Slot Buffer Strip */}
        <article className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900">
                Transisi Status Perangkat (device_state Step Chart)
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500 tabular-nums">
              <span>step: &apos;end&apos;</span>
              <span className="inline-flex items-center gap-1">
                <span
                  className="h-2 w-2 rounded-xs bg-emerald-500"
                  aria-hidden="true"
                />
                Valid ({validSamples})
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className="h-2 w-2 rounded-xs border border-dashed border-rose-400 bg-rose-50"
                  aria-hidden="true"
                />
                Gap null ({nullSamples})
              </span>
            </div>
          </div>

          <DeviceStateStepChart
            buffer={buffer}
            isInitialized={isInitialized}
          />

          {/* Compact 60-Slot Buffer Strip underneath for slot-by-slot gap inspection */}
          <div className="mt-3 pt-2.5 border-t border-slate-100">
            <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1.5">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                Indeks Sliding Window 60 Slot (1 Hz)
              </span>
              <span className="font-mono tabular-nums">
                {buffer.length}/60 slot terisi
              </span>
            </div>
            <div
              className="grid grid-cols-30 sm:grid-cols-60 gap-0.5"
              aria-label={`Buffer telemetri berisi ${validSamples} sampel aktif dan ${nullSamples} slot kosong`}
            >
              {Array.from({ length: 60 }, (_, idx) => {
                const slot = buffer[idx];
                if (!slot) {
                  return (
                    <span
                      key={idx}
                      className="h-3 rounded-[1px] bg-slate-100"
                    />
                  );
                }
                if (slot.sample === null) {
                  return (
                    <span
                      key={idx}
                      className="h-3 rounded-[1px] bg-rose-50 border border-dashed border-rose-400"
                      title={`Slot #${idx + 1}: NULL GAP (Offline · ${formatWibTime(slot.ts_ms)})`}
                    />
                  );
                }
                const s = slot.sample;
                const barColor =
                  s.device_state === 'FALL_ALERT' ||
                  s.device_state === 'SOS_MANUAL'
                    ? 'bg-rose-500'
                    : s.device_state === 'PRE_ALARM_15S' ||
                        s.acc_g >= config.acc_threshold_g
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';
                return (
                  <span
                    key={idx}
                    className={`h-3 rounded-[1px] ${barColor}`}
                    title={`#${s.seq} · ${s.device_state} · ${s.acc_g.toFixed(2)}g · ${formatWibTime(s.ts_ms)}`}
                  />
                );
              })}
            </div>
          </div>
        </article>
      </section>
    </div>
  );
}
