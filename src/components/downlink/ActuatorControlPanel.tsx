import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Bell,
  BellOff,
  CheckCircle2,
  Compass,
  Database,
  Loader2,
  MessageCircle,
  Palette,
  Phone,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings2,
  Sliders,
  Wrench,
} from 'lucide-react';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type {
  ActuatorCommandType,
  CommandTransaction,
  CommandTxState,
} from '../../types/telemetry';
import {
  launchEmergencyChannel,
  normalizeIndonesianPhone,
  normalizeTelegramHandle,
} from '../../utils/emergencyContact';
import { formatWibTime } from '../../utils/time';

const TX_STATE_CHIP: Record<CommandTxState, { text: string; cls: string }> = {
  IDLE: {
    text: 'IDLE',
    cls: 'border-slate-200 bg-white text-slate-500',
  },
  PENDING: {
    text: 'PENDING',
    cls: 'border-amber-300 bg-amber-50 text-amber-800',
  },
  CONFIRMED: {
    text: 'CONFIRMED',
    cls: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
  TIMEOUT: {
    text: 'TIMEOUT',
    cls: 'border-rose-300 bg-rose-50 text-rose-700',
  },
};

function StatePill({ state }: { state: CommandTxState }) {
  const meta = TX_STATE_CHIP[state];
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${meta.cls}`}
    >
      {meta.text}
    </span>
  );
}

function TransactionStatusBadge({
  tx,
  onRetry,
}: {
  tx: CommandTransaction;
  onRetry: (type: ActuatorCommandType) => void;
}) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (tx.state !== 'PENDING' || tx.issued_ts_ms === null) {
      setElapsedMs(0);
      return;
    }
    const update = () =>
      setElapsedMs(Date.now() - (tx.issued_ts_ms ?? Date.now()));
    update();
    const id = window.setInterval(update, 100);
    return () => window.clearInterval(id);
  }, [tx.state, tx.issued_ts_ms]);

  if (tx.state === 'IDLE') return null;

  if (tx.state === 'PENDING') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mt-2 flex items-center justify-between rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Menunggu ACK ESP32...
        </span>
        <span className="font-mono font-semibold tabular-nums">
          {(elapsedMs / 1000).toFixed(1)}s / 5.0s
        </span>
      </div>
    );
  }

  if (tx.state === 'CONFIRMED') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <CheckCircle2
            className="h-3.5 w-3.5 text-emerald-600"
            aria-hidden="true"
          />
          Terkonfirmasi (ACK ·{' '}
          <span className="font-mono tabular-nums">{tx.latency_ms} ms</span>)
        </span>
        {tx.eeprom_saved && (
          <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-700">
            <Database className="h-3 w-3" aria-hidden="true" />
            Tersimpan di EEPROM CAT24C256
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800"
    >
      <span className="inline-flex items-center gap-1.5 font-semibold">
        <AlertCircle
          className="h-3.5 w-3.5 text-rose-600 shrink-0"
          aria-hidden="true"
        />
        <span>{tx.error_msg ?? 'Timeout (>5s)'}</span>
      </span>
      <button
        type="button"
        onClick={() => onRetry(tx.type)}
        className="inline-flex items-center gap-1 rounded border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors duration-150 active:scale-[0.97] min-h-[30px]"
      >
        <RefreshCw className="h-3 w-3" aria-hidden="true" />
        Coba Lagi
      </button>
    </div>
  );
}

const WEARABLE_THEMES: ReadonlyArray<{
  id: number;
  name: string;
  bg: string;
  accent: string;
}> = [
  { id: 0, name: 'Terang', bg: '#FAF6EA', accent: '#0F9D58' },
  { id: 1, name: 'Gelap', bg: '#0B0E14', accent: '#10B981' },
  { id: 2, name: 'Halloween', bg: '#1A1025', accent: '#F97316' },
  { id: 3, name: 'Salju', bg: '#0F2942', accent: '#BAE6FD' },
  { id: 4, name: 'Tahun Baru', bg: '#0B132B', accent: '#EAB308' },
];

export function ActuatorControlPanel() {
  const deviceId = useTelemetryStore((s) => s.deviceId);
  const live = useTelemetryStore((s) => s.live);
  const config = useTelemetryStore((s) => s.config);
  const activeThemeId = useTelemetryStore((s) => s.activeThemeId);
  const caregiver = useTelemetryStore((s) => s.caregiverSettings);
  const eepromSync = useTelemetryStore((s) => s.eepromSync);
  const txBuzzer = useTelemetryStore(
    (s) => s.commandTransactions.FIND_ME_BUZZER,
  );
  const txReset = useTelemetryStore(
    (s) => s.commandTransactions.ACK_RESET_ALERT,
  );
  const txThreshold = useTelemetryStore(
    (s) => s.commandTransactions.SET_THRESHOLD,
  );
  const txTheme = useTelemetryStore((s) => s.commandTransactions.SET_THEME);
  const txCalib = useTelemetryStore(
    (s) => s.commandTransactions.CALIBRATE_POSTURE,
  );
  const txTestMode = useTelemetryStore(
    (s) => s.commandTransactions.SET_TEST_MODE,
  );
  const txReboot = useTelemetryStore((s) => s.commandTransactions.REBOOT_DEVICE);
  const sendCommand = useTelemetryStore((s) => s.sendCommand);
  const retryCommand = useTelemetryStore((s) => s.retryCommand);
  const setActiveTab = useTelemetryStore((s) => s.setActiveTab);
  const setContactModalOpen = useTelemetryStore((s) => s.setContactModalOpen);

  const [rebootArmed, setRebootArmed] = useState(false);

  const [quickContactNotice, setQuickContactNotice] = useState<{
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [accThreshold, setAccThreshold] = useState(
    String(config.acc_threshold_g),
  );
  const [tiltThreshold, setTiltThreshold] = useState(
    String(config.tilt_threshold_deg),
  );
  const [countdownSec, setCountdownSec] = useState(
    String(config.countdown_sec),
  );

  useEffect(() => {
    setAccThreshold(String(config.acc_threshold_g));
    setTiltThreshold(String(config.tilt_threshold_deg));
    setCountdownSec(String(config.countdown_sec));
  }, [config.acc_threshold_g, config.tilt_threshold_deg, config.countdown_sec]);

  const buzzerOn = live?.buzzer_on ?? false;
  const hasActiveAlert =
    live?.device_state === 'PRE_ALARM_15S' ||
    live?.device_state === 'FALL_ALERT' ||
    live?.device_state === 'SOS_MANUAL';

  const handleToggleBuzzer = () => {
    void sendCommand({
      type: 'FIND_ME_BUZZER',
      buzzer_target: !buzzerOn,
    });
  };

  const handleAckReset = () => {
    void sendCommand({
      type: 'ACK_RESET_ALERT',
    });
  };

  const handleSaveThreshold = (e: FormEvent) => {
    e.preventDefault();
    const parsedAcc = Number.parseFloat(accThreshold);
    const parsedTilt = Number.parseFloat(tiltThreshold);
    const parsedCountdown = Number.parseInt(countdownSec, 10);

    if (
      !Number.isFinite(parsedAcc) ||
      !Number.isFinite(parsedTilt) ||
      !Number.isFinite(parsedCountdown)
    ) {
      return;
    }

    void sendCommand({
      type: 'SET_THRESHOLD',
      acc_threshold_g: Math.min(5, Math.max(1.5, parsedAcc)),
      tilt_threshold_deg: Math.min(85, Math.max(30, parsedTilt)),
      countdown_sec: Math.min(30, Math.max(3, parsedCountdown)),
    });
  };

  const handleQuickContact = async (
    channel: 'whatsapp' | 'telegram' | 'phone',
  ) => {
    const res = await launchEmergencyChannel({
      channel,
      contact: caregiver,
      deviceId,
      live,
    });
    setQuickContactNotice({
      tone: res.ok ? 'ok' : 'err',
      text: res.message,
    });
  };

  const waNum = normalizeIndonesianPhone(caregiver.emergencyPhone);
  const tgHandle = normalizeTelegramHandle(caregiver.telegramHandle);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-slate-700" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900">
            Kontrol Aktuator &amp; Dynamic Threshold
          </h2>
        </div>
        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600">
          Downlink 4-State
        </span>
      </div>

      {/* Action 1: Find-Me / Test Buzzer */}
      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Find-Me / Test Buzzer (GPIO 15)
              </span>
              <StatePill state={txBuzzer.state} />
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
              Status aktual:{' '}
              <span
                className={
                  buzzerOn
                    ? 'font-semibold text-rose-700'
                    : 'font-semibold text-emerald-700'
                }
              >
                {buzzerOn ? 'ON' : 'OFF'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleToggleBuzzer}
            disabled={txBuzzer.state === 'PENDING'}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] disabled:opacity-60 min-h-[44px] ${
              buzzerOn
                ? 'border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            {txBuzzer.state === 'PENDING' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Mengirim...</span>
              </>
            ) : buzzerOn ? (
              <>
                <BellOff className="h-4 w-4" aria-hidden="true" />
                <span>Matikan Buzzer</span>
              </>
            ) : (
              <>
                <Bell className="h-4 w-4" aria-hidden="true" />
                <span>Bunyikan Find-Me</span>
              </>
            )}
          </button>
        </div>

        <TransactionStatusBadge
          tx={txBuzzer}
          onRetry={(type) => void retryCommand(type)}
        />
      </div>

      {/* Action 2: Acknowledge / Reset Alert */}
      <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Acknowledge / Reset Alert
              </span>
              <StatePill state={txReset.state} />
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
              LCD ST7789:{' '}
              <span className="font-semibold text-slate-700">
                {live?.device_state ?? 'MONITORING'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleAckReset}
            disabled={txReset.state === 'PENDING'}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] disabled:opacity-60 min-h-[44px] ${
              hasActiveAlert
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
            }`}
          >
            {txReset.state === 'PENDING' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Mengirim...</span>
              </>
            ) : (
              <>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Reset ke Monitoring</span>
              </>
            )}
          </button>
        </div>

        <TransactionStatusBadge
          tx={txReset}
          onRetry={(type) => void retryCommand(type)}
        />
      </div>

      {/* Action 3: Dynamic Threshold Form (EEPROM CAT24C256) */}
      <form
        onSubmit={handleSaveThreshold}
        className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-900">
              Dynamic Threshold
            </span>
            <StatePill state={txThreshold.state} />
          </div>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            Aktif: {config.acc_threshold_g}g · {config.tilt_threshold_deg}° ·{' '}
            {config.countdown_sec}s
          </span>
        </div>

        {eepromSync.threshold_saved_ms !== null && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-800">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Database className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
              Tersimpan di EEPROM CAT24C256
            </span>
            <span className="font-mono tabular-nums text-sky-700">
              {formatWibTime(eepromSync.threshold_saved_ms)}
            </span>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label
              htmlFor="input-acc-threshold"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Acc (g)
            </label>
            <input
              id="input-acc-threshold"
              type="number"
              step="0.1"
              min="1.5"
              max="5.0"
              required
              value={accThreshold}
              onChange={(e) => setAccThreshold(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums min-h-[38px]"
            />
          </div>

          <div>
            <label
              htmlFor="input-tilt-threshold"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Tilt (°)
            </label>
            <input
              id="input-tilt-threshold"
              type="number"
              step="1"
              min="30"
              max="85"
              required
              value={tiltThreshold}
              onChange={(e) => setTiltThreshold(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums min-h-[38px]"
            />
          </div>

          <div>
            <label
              htmlFor="input-countdown-sec"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Countdown (3–30s)
            </label>
            <input
              id="input-countdown-sec"
              type="number"
              step="1"
              min="3"
              max="30"
              required
              value={countdownSec}
              onChange={(e) => setCountdownSec(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums min-h-[38px]"
            />
          </div>
        </div>

        {/* Preset cepat durasi Pre-Alarm (3s / 5s / 10s / 15s) */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-medium text-slate-500">
            Cepat:
          </span>
          {[3, 5, 10, 15].map((sec) => {
            const active = Number.parseInt(countdownSec, 10) === sec;
            return (
              <button
                key={sec}
                type="button"
                onClick={() => setCountdownSec(String(sec))}
                className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums transition-colors duration-150 ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {sec} dtk
              </button>
            );
          })}
        </div>

        <button
          type="submit"
          disabled={txThreshold.state === 'PENDING'}
          className="mt-2.5 w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
        >
          {txThreshold.state === 'PENDING' ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Mengirim...</span>
            </>
          ) : (
            <>
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>Simpan Threshold ke EEPROM</span>
            </>
          )}
        </button>

        <TransactionStatusBadge
          tx={txThreshold}
          onRetry={(type) => void retryCommand(type)}
        />
      </form>

      {/* Action 4: Tema Layar ST7789 (SET_THEME 0..4 — Sinkron dengan Firmware & Android) */}
      <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            <Palette className="h-3.5 w-3.5 text-slate-700" aria-hidden="true" />
            <span className="text-xs font-semibold text-slate-900">
              Tema Layar ST7789 (SET_THEME)
            </span>
            <StatePill state={txTheme.state} />
          </div>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            Aktif: #{activeThemeId}{' '}
            {WEARABLE_THEMES[activeThemeId]?.name ?? 'Terang'}
          </span>
        </div>

        <div
          className="grid grid-cols-5 gap-1.5"
          role="group"
          aria-label="Pilih tema layar wearable ST7789"
        >
          {WEARABLE_THEMES.map((theme) => {
            const isSelected = activeThemeId === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                disabled={txTheme.state === 'PENDING'}
                aria-pressed={isSelected}
                onClick={() =>
                  void sendCommand({
                    type: 'SET_THEME',
                    theme: theme.id,
                  })
                }
                className={`flex flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-[10px] font-semibold transition-colors duration-150 active:scale-[0.97] disabled:opacity-60 min-h-[54px] ${
                  isSelected
                    ? 'border-slate-900 bg-white text-slate-900 ring-1 ring-slate-900'
                    : 'border-slate-200 bg-white/80 text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <span
                  className="flex h-5 w-8 items-center justify-center rounded border border-slate-300/80"
                  style={{ backgroundColor: theme.bg }}
                  aria-hidden="true"
                >
                  <span
                    className="h-2 w-4 rounded-xs"
                    style={{ backgroundColor: theme.accent }}
                  />
                </span>
                <span className="truncate max-w-full">{theme.name}</span>
              </button>
            );
          })}
        </div>

        <TransactionStatusBadge
          tx={txTheme}
          onRetry={(type) => void retryCommand(type)}
        />
      </div>

      {/* Action 4b: Kontrol Hardware v1.1.0 (Kalibrasi 1-Klik, Mode Uji & Restart ESP32) */}
      <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Compass className="h-3.5 w-3.5 text-slate-700" aria-hidden="true" />
            <span className="text-xs font-semibold text-slate-900">
              Kalibrasi Postur, Mode Uji &amp; Restart ESP32
            </span>
          </div>
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
              live?.posture_calibrated
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-white text-slate-500'
            }`}
          >
            {live?.posture_calibrated ? 'Tare NVS Aktif' : 'Belum Tare'}
          </span>
        </div>

        {/* 1-Click BNO055 Standing Calibration + Reset */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={txCalib.state === 'PENDING'}
            onClick={() =>
              void sendCommand({ type: 'CALIBRATE_POSTURE', reset: false })
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors duration-150 active:scale-[0.97] min-h-[42px]"
          >
            {txCalib.state === 'PENDING' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>Kalibrasi Berdiri</span>
          </button>
          <button
            type="button"
            disabled={txCalib.state === 'PENDING'}
            onClick={() =>
              void sendCommand({ type: 'CALIBRATE_POSTURE', reset: true })
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 transition-colors duration-150 active:scale-[0.97] min-h-[42px]"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Reset Tare</span>
          </button>
        </div>

        <TransactionStatusBadge
          tx={txCalib}
          onRetry={(type) => void retryCommand(type)}
        />

        {/* Mode Uji / Maintenance + Restart ESP32 */}
        <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-200/80">
          <button
            type="button"
            disabled={txTestMode.state === 'PENDING'}
            onClick={() =>
              void sendCommand({
                type: 'SET_TEST_MODE',
                test_mode: !(live?.test_mode ?? false),
              })
            }
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] disabled:opacity-60 min-h-[42px] ${
              live?.test_mode
                ? 'border border-amber-400 bg-amber-100 text-amber-900 hover:bg-amber-200'
                : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
            }`}
          >
            <Wrench className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{live?.test_mode ? 'Mode Uji: ON' : 'Mode Uji: OFF'}</span>
          </button>

          <button
            type="button"
            disabled={txReboot.state === 'PENDING'}
            onClick={() => {
              if (!rebootArmed) {
                setRebootArmed(true);
                window.setTimeout(() => setRebootArmed(false), 4500);
                return;
              }
              setRebootArmed(false);
              void sendCommand({ type: 'REBOOT_DEVICE' });
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] disabled:opacity-60 min-h-[42px] ${
              rebootArmed
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
            }`}
          >
            <Power className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{rebootArmed ? 'Klik Lagi: Yakin?' : 'Restart ESP32'}</span>
          </button>
        </div>

        <TransactionStatusBadge
          tx={txTestMode}
          onRetry={(type) => void retryCommand(type)}
        />
        <TransactionStatusBadge
          tx={txReboot}
          onRetry={(type) => void retryCommand(type)}
        />
      </div>

      {/* Action 5: Kontak Darurat Cepat (WhatsApp / Telegram / Telepon) */}
      <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <Phone className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
            <span className="text-xs font-semibold text-slate-900">
              Kontak Darurat Keluarga
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setContactModalOpen(true)}
              className="text-[11px] font-semibold text-sky-700 hover:underline underline-offset-2"
            >
              Pratinjau Pesan
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900"
            >
              <Settings2 className="h-3 w-3" aria-hidden="true" />
              <span>Atur</span>
            </button>
          </div>
        </div>

        <div className="mb-2 font-mono text-[11px] text-slate-500 tabular-nums truncate">
          {waNum ? `WA: +${waNum}` : 'Nomor WA belum diatur'}
          {tgHandle ? ` · TG: @${tgHandle}` : ''}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => void handleQuickContact('whatsapp')}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>WhatsApp</span>
          </button>
          <button
            type="button"
            onClick={() => void handleQuickContact('telegram')}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-sky-600 px-2 py-2 text-xs font-semibold text-white hover:bg-sky-700 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
          >
            <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Telegram</span>
          </button>
          <button
            type="button"
            onClick={() => void handleQuickContact('phone')}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
          >
            <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Telepon</span>
          </button>
        </div>

        {quickContactNotice && (
          <div
            role={quickContactNotice.tone === 'err' ? 'alert' : 'status'}
            aria-live="polite"
            className={`mt-2 rounded-md border px-2.5 py-1.5 text-[11px] ${
              quickContactNotice.tone === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-300 bg-rose-50 text-rose-800'
            }`}
          >
            {quickContactNotice.text}
          </div>
        )}
      </div>
    </section>
  );
}
