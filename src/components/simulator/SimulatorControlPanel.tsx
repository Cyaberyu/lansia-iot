import {
  Activity,
  AlertOctagon,
  BatteryLow,
  CheckCircle2,
  Clock,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  UserCheck,
  WifiOff,
  Zap,
} from 'lucide-react';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type {
  ManualSliderValues,
  SimulatorPresetId,
} from '../../types/telemetry';
import { computeTiltAngleDeg, eulerToQuaternion } from '../../utils/math';

interface PresetDefinition {
  id: SimulatorPresetId;
  title: string;
  spec: string;
  icon: typeof Activity;
  tone: 'neutral' | 'amber' | 'rose' | 'emerald' | 'sky';
}

const PRESETS: PresetDefinition[] = [
  {
    id: 'NORMAL',
    title: '1. Aktivitas Normal',
    spec: '1.0–1.3 g · Tilt < 20° · MONITORING',
    icon: Activity,
    tone: 'emerald',
  },
  {
    id: 'FAST_SIT',
    title: '2. Duduk Cepat / Anti-False Alarm',
    spec: 'Lonjakan > 2.6 g · Kembali < 45°',
    icon: ShieldAlert,
    tone: 'amber',
  },
  {
    id: 'FULL_FALL',
    title: '3. Jatuh Penuh + Countdown 15s',
    spec: '> 3.2 g · Tilt > 75° → FALL_ALERT',
    icon: AlertOctagon,
    tone: 'rose',
  },
  {
    id: 'FALL_CANCELLED',
    title: '4. Jatuh + Dibatalkan Tombol BACK',
    spec: 'Pre-Alarm → Tombol BACK → CANCELLED',
    icon: UserCheck,
    tone: 'emerald',
  },
  {
    id: 'SOS_LOW_BATT',
    title: '5. SOS Manual + Low Battery (<15%)',
    spec: 'SOS_MANUAL · Baterai 12% (3.46V)',
    icon: BatteryLow,
    tone: 'rose',
  },
  {
    id: 'OFFLINE_EEPROM_SYNC',
    title: '6. Offline + Flush Sync EEPROM',
    spec: 'Online→Stale→Offline + 3 Log Sync',
    icon: WifiOff,
    tone: 'sky',
  },
];

const SLIDER_CONFIG: Array<{
  key: keyof ManualSliderValues;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
}> = [
  { key: 'pitch', label: 'Pitch', min: -90, max: 90, step: 0.5, unit: '°' },
  { key: 'roll', label: 'Roll', min: -90, max: 90, step: 0.5, unit: '°' },
  { key: 'yaw', label: 'Yaw', min: 0, max: 360, step: 1, unit: '°' },
  { key: 'acc_g', label: 'Acc Total', min: 0.5, max: 5.0, step: 0.05, unit: ' g' },
];

export function SimulatorControlPanel() {
  const activePreset = useTelemetryStore((s) => s.activePreset);
  const ackMode = useTelemetryStore((s) => s.ackMode);
  const manualOverride = useTelemetryStore((s) => s.manualOverride);
  const manualSliders = useTelemetryStore((s) => s.manualSliders);
  const connectionStatus = useTelemetryStore((s) => s.connectionStatus);
  const heartbeatAgeMs = useTelemetryStore((s) => s.heartbeatAgeMs);
  const presence = useTelemetryStore((s) => s.presence);
  const buffer = useTelemetryStore((s) => s.buffer);

  const applySimulatorPreset = useTelemetryStore((s) => s.applySimulatorPreset);
  const updateManualSlider = useTelemetryStore((s) => s.updateManualSlider);
  const releaseManualSliders = useTelemetryStore((s) => s.releaseManualSliders);
  const setSimulatorAckMode = useTelemetryStore((s) => s.setSimulatorAckMode);
  const triggerSimulatorReconnect = useTelemetryStore(
    (s) => s.triggerSimulatorReconnect,
  );

  const quat = eulerToQuaternion(
    manualSliders.pitch,
    manualSliders.roll,
    manualSliders.yaw,
  );
  const tiltDeg = computeTiltAngleDeg(manualSliders.pitch, manualSliders.roll);
  const nullGapCount = buffer.filter((slot) => slot.sample === null).length;
  const isOfflineSequenceActive =
    activePreset === 'OFFLINE_EEPROM_SYNC' && !presence.connected;

  return (
    <aside
      aria-label="Panel Kontrol Simulator Mode"
      className="rounded-xl border border-amber-300 bg-white p-4 shadow-xs"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-amber-200">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-amber-100 text-amber-800">
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Simulator Control Panel
            </h2>
            <p className="text-[11px] text-slate-500">
              Uji penuh skenario BNO055, AI &amp; Downlink tanpa hardware
            </p>
          </div>
        </div>

        <span className="rounded bg-amber-50 border border-amber-300 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-800">
          LOKAL
        </span>
      </div>

      {/* Section 1: 6 One-Click Scenario Presets */}
      <div className="mt-3">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-semibold text-slate-700">
            Preset Skenario (1-Klik)
          </h3>
          <span className="font-mono text-[11px] text-slate-500">
            Aktif: <strong className="text-slate-800">{activePreset}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {PRESETS.map((preset) => {
            const Icon = preset.icon;
            const isSelected = activePreset === preset.id;

            const activeClasses =
              preset.tone === 'rose'
                ? 'border-rose-400 bg-rose-50 text-rose-950 ring-1 ring-rose-300'
                : preset.tone === 'amber'
                  ? 'border-amber-400 bg-amber-50 text-amber-950 ring-1 ring-amber-300'
                  : preset.tone === 'sky'
                    ? 'border-sky-400 bg-sky-50 text-sky-950 ring-1 ring-sky-300'
                    : 'border-emerald-400 bg-emerald-50 text-emerald-950 ring-1 ring-emerald-300';

            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applySimulatorPreset(preset.id)}
                aria-pressed={isSelected}
                className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors duration-150 active:scale-[0.98] min-h-[44px] ${
                  isSelected
                    ? activeClasses
                    : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:bg-slate-100'
                }`}
              >
                <Icon
                  className={`h-4 w-4 mt-0.5 shrink-0 ${
                    isSelected ? 'opacity-100' : 'text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold leading-snug">
                    {preset.title}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-slate-500 leading-tight">
                    {preset.spec}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Live Offline Progression Helper for Preset 6 */}
        {isOfflineSequenceActive && (
          <div className="mt-2.5 rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-[11px] tabular-nums">
                Status: <strong>{connectionStatus}</strong> (
                {Math.floor((heartbeatAgeMs ?? 0) / 1000)}s) · Gap{' '}
                <code>null</code>: <strong>{nullGapCount}</strong> slot
              </div>
              <button
                type="button"
                onClick={triggerSimulatorReconnect}
                className="inline-flex items-center gap-1 rounded-md bg-sky-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-800 transition-colors duration-150 active:scale-[0.97]"
              >
                <Zap className="h-3 w-3" aria-hidden="true" />
                Reconnect &amp; Flush 3 Log Sekarang
              </button>
            </div>
            <p className="mt-1 text-[11px] text-sky-800">
              Otomatis reconnect + flush 3 log EEPROM (<code>offline_sync: true</code>) pada detik ke-21 setelah melewati Online → Stale → Offline.
            </p>
          </div>
        )}
      </div>

      {/* Section 2: 4 Real-Time Manual Sliders + Euler -> Quaternion Readout */}
      <div className="mt-4 pt-3 border-t border-slate-100">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold text-slate-700">
              Slider Manual BNO055 (Real-Time)
            </h3>
            {manualOverride && (
              <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                OVERRIDE
              </span>
            )}
          </div>
          {manualOverride && (
            <button
              type="button"
              onClick={releaseManualSliders}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Otomatis
            </button>
          )}
        </div>

        <div className="space-y-2.5">
          {SLIDER_CONFIG.map((cfg) => {
            const val = manualSliders[cfg.key];
            const id = `sim-slider-${cfg.key}`;
            return (
              <div key={cfg.key}>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label
                    htmlFor={id}
                    className="font-medium text-slate-700"
                  >
                    {cfg.label}
                  </label>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {cfg.key === 'acc_g' ? val.toFixed(2) : val.toFixed(1)}
                    {cfg.unit}
                  </span>
                </div>
                <input
                  id={id}
                  type="range"
                  min={cfg.min}
                  max={cfg.max}
                  step={cfg.step}
                  value={val}
                  onChange={(e) =>
                    updateManualSlider(cfg.key, Number.parseFloat(e.target.value))
                  }
                  className="telemetry-slider"
                />
              </div>
            );
          })}
        </div>

        {/* Live Euler -> Quaternion Conversion Output */}
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
            <span>Konversi Otomatis Euler → Quaternion</span>
            <span className="font-mono font-medium text-slate-700 tabular-nums">
              Tilt: {tiltDeg.toFixed(1)}°
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5 font-mono text-[11px] tabular-nums">
            <div className="rounded bg-white border border-slate-200 px-1.5 py-1 text-center">
              <span className="text-slate-400">qw </span>
              <span className="font-semibold text-slate-900">{quat.qw.toFixed(4)}</span>
            </div>
            <div className="rounded bg-white border border-slate-200 px-1.5 py-1 text-center">
              <span className="text-slate-400">qx </span>
              <span className="font-semibold text-slate-900">{quat.qx.toFixed(4)}</span>
            </div>
            <div className="rounded bg-white border border-slate-200 px-1.5 py-1 text-center">
              <span className="text-slate-400">qy </span>
              <span className="font-semibold text-slate-900">{quat.qy.toFixed(4)}</span>
            </div>
            <div className="rounded bg-white border border-slate-200 px-1.5 py-1 text-center">
              <span className="text-slate-400">qz </span>
              <span className="font-semibold text-slate-900">{quat.qz.toFixed(4)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Section 3: Downlink ACK Latency / Timeout Toggle */}
      <div className="mt-4 pt-3 border-t border-slate-100">
        <div className="text-xs font-semibold text-slate-700 mb-2">
          Simulasi Respon ACK Downlink
        </div>
        <div
          className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-100 p-1"
          role="group"
          aria-label="Mode simulasi respon ACK"
        >
          <button
            type="button"
            onClick={() => setSimulatorAckMode('NORMAL')}
            aria-pressed={ackMode === 'NORMAL'}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] min-h-[40px] ${
              ackMode === 'NORMAL'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>ACK Normal (~180ms)</span>
          </button>
          <button
            type="button"
            onClick={() => setSimulatorAckMode('TIMEOUT')}
            aria-pressed={ackMode === 'TIMEOUT'}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] min-h-[40px] ${
              ackMode === 'TIMEOUT'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Simulasi Timeout (&gt;5s)</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
