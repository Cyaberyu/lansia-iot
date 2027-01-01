import { useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  Battery,
  BatteryLow,
  Cable,
  Cpu,
  Database,
  Radio,
  SlidersHorizontal,
  Usb,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { serialAdapter } from '../../services/telemetry/serialAdapter';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type { CalibrationLevel, ConnectionStatus } from '../../types/telemetry';
import { formatElapsedSeconds, formatWibTime } from '../../utils/time';
import { LanSiaLogo } from '../common/LanSiaLogo';
import {
  ConnectEspModal,
  type ConnectEspTabId,
} from '../connection/ConnectEspModal';

const CONNECTION_META: Record<
  ConnectionStatus,
  { label: string; dot: string; badge: string }
> = {
  ONLINE: {
    label: 'Online',
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  STALE: {
    label: 'Stale',
    dot: 'bg-amber-500',
    badge: 'bg-amber-50 text-amber-700 border-amber-300',
  },
  OFFLINE: {
    label: 'Offline',
    dot: 'bg-rose-500',
    badge: 'bg-rose-50 text-rose-700 border-rose-300',
  },
};

function CalibrationBar({
  label,
  level,
}: {
  label: string;
  level: CalibrationLevel;
}) {
  const activeColor =
    level === 3
      ? 'bg-emerald-500'
      : level >= 1
        ? 'bg-amber-500'
        : 'bg-rose-500';

  return (
    <div
      className="flex flex-col items-center gap-0.5"
      title={`Kalibrasi ${label}: ${level}/3`}
    >
      <div className="flex items-end gap-[2px] h-3" aria-hidden="true">
        {[1, 2, 3].map((step) => (
          <span
            key={step}
            className={`w-1 rounded-[1px] transition-colors duration-150 ${
              step === 1 ? 'h-1.5' : step === 2 ? 'h-2.5' : 'h-3'
            } ${level >= step ? activeColor : 'bg-slate-200'}`}
          />
        ))}
      </div>
      <span className="font-mono text-[10px] leading-none text-slate-500 tabular-nums">
        {label}
        {level}
      </span>
    </div>
  );
}

export function GlobalTopBar() {
  const deviceId = useTelemetryStore((s) => s.deviceId);
  const connectionStatus = useTelemetryStore((s) => s.connectionStatus);
  const heartbeatAgeMs = useTelemetryStore((s) => s.heartbeatAgeMs);
  const live = useTelemetryStore((s) => s.live);
  const eepromSync = useTelemetryStore((s) => s.eepromSync);
  const dataSourceMode = useTelemetryStore((s) => s.dataSourceMode);
  const isFirebaseReady = useTelemetryStore((s) => s.isFirebaseReady);
  const firebaseNotice = useTelemetryStore((s) => s.firebaseNotice);
  const isSimulatorDrawerOpen = useTelemetryStore((s) => s.isSimulatorDrawerOpen);
  const setDataSourceMode = useTelemetryStore((s) => s.setDataSourceMode);
  const dismissFirebaseNotice = useTelemetryStore((s) => s.dismissFirebaseNotice);
  const toggleSimulatorDrawer = useTelemetryStore((s) => s.toggleSimulatorDrawer);

  const serialSnap = useSyncExternalStore(
    serialAdapter.subscribe,
    serialAdapter.getSnapshot,
    serialAdapter.getSnapshot,
  );

  const [isConnectModalOpen, setIsConnectModalOpen] = useState(false);
  const [connectModalTab, setConnectModalTab] =
    useState<ConnectEspTabId>('firebase');

  const openConnectModal = (tab: ConnectEspTabId) => {
    setConnectModalTab(tab);
    setIsConnectModalOpen(true);
  };

  const handleSelectSerialMode = () => {
    if (serialAdapter.isPortOpen()) {
      setDataSourceMode('LIVE_SERIAL');
    } else {
      openConnectModal('usb');
    }
  };

  const conn = CONNECTION_META[connectionStatus];
  const isOffline = connectionStatus === 'OFFLINE';
  const battPct = live?.batt_pct ?? null;
  const battV = live?.batt_v ?? null;
  const isLowBattery = battPct !== null && battPct < 20;
  const rssi = live?.wifi_rssi ?? null;
  const hasValidRssi = !isOffline && rssi !== null && rssi < 0;

  const rssiBadgeClass = !hasValidRssi
    ? 'bg-slate-100 text-slate-500 border-slate-200'
    : rssi >= -67
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : rssi >= -80
        ? 'bg-amber-50 text-amber-700 border-amber-300'
        : 'bg-rose-50 text-rose-700 border-rose-300';

  const eepromBadge = (() => {
    if (eepromSync.status === 'SYNCING' || eepromSync.pending_count > 0) {
      return {
        text: `EEPROM: Syncing (${eepromSync.pending_count})`,
        cls: 'bg-amber-50 text-amber-700 border-amber-300',
      };
    }
    if (eepromSync.flushed_total > 0) {
      return {
        text: `EEPROM: Synced (+${eepromSync.flushed_total})`,
        cls: 'bg-sky-50 text-sky-700 border-sky-200',
      };
    }
    if (eepromSync.threshold_saved_ms !== null) {
      return {
        text: 'EEPROM: Config OK',
        cls: 'bg-sky-50 text-sky-700 border-sky-200',
      };
    }
    return {
      text: 'EEPROM: CAT24C256',
      cls: 'bg-slate-100 text-slate-600 border-slate-200',
    };
  })();

  // Semantic styling for the 3-source switch buttons
  const firebaseButtonCls =
    dataSourceMode === 'LIVE_HARDWARE'
      ? connectionStatus === 'ONLINE'
        ? 'bg-emerald-600 text-white shadow-xs'
        : 'bg-rose-600 text-white shadow-xs'
      : 'text-slate-600 hover:text-slate-900';

  const serialButtonCls =
    dataSourceMode === 'LIVE_SERIAL'
      ? connectionStatus === 'ONLINE'
        ? 'bg-emerald-600 text-white shadow-xs'
        : 'bg-sky-600 text-white shadow-xs'
      : 'text-slate-600 hover:text-slate-900';

  const simulatorButtonCls =
    dataSourceMode === 'SIMULATOR'
      ? 'bg-amber-500 text-slate-950 shadow-xs'
      : 'text-slate-600 hover:text-slate-900';

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <a
          href="#main-content"
          className="visually-hidden fixed top-2 left-2 z-50 rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white shadow-md"
        >
          Lewati ke konten utama
        </a>

        {/* Primary Top Bar */}
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2.5">
          {/* Brand, Device ID & Optional Live Firmware Version */}
          <div className="flex items-center gap-2.5 min-w-0">
            <LanSiaLogo className="h-9 w-9 shrink-0 shadow-xs" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-base font-bold tracking-tight text-slate-900">
                  LanSia IoT
                </span>
                <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                  {deviceId}
                </span>
                {live?.fw_version && (
                  <span
                    className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700 tabular-nums"
                    title="Versi firmware ESP32 aktif"
                  >
                    {live.fw_version.startsWith('v')
                      ? live.fw_version
                      : `v${live.fw_version}`}
                  </span>
                )}
                {live?.test_mode && (
                  <span
                    className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800"
                    title="Mode Uji (Maintenance) aktif pada ESP32 — alarm jatuh lokal ditahan"
                  >
                    MODE UJI
                  </span>
                )}
                {live?.posture_calibrated && (
                  <span
                    className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700"
                    title="Kalibrasi postur 1-klik (q_tare NVS) aktif di ESP32"
                  >
                    Tare HW
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                {live
                  ? `Update: ${formatWibTime(live.ts_ms)} · ${formatElapsedSeconds(heartbeatAgeMs)}`
                  : 'Menunggu paket telemetri BNO055...'}
              </p>
            </div>
          </div>

          {/* Hardware Telemetry Indicators Strip + Mode Switch + Connect Trigger */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Connection Status Badge */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold ${conn.badge}`}
              aria-label={`Status perangkat ${conn.label}`}
            >
              <span
                className={`h-2 w-2 rounded-full ${conn.dot}`}
                aria-hidden="true"
              />
              <span>{conn.label}</span>
              <span className="font-mono text-[11px] font-medium opacity-80 tabular-nums">
                {connectionStatus === 'ONLINE'
                  ? '<5s'
                  : connectionStatus === 'STALE'
                    ? '5–15s'
                    : '>15s'}
              </span>
            </div>

            {/* Wi-Fi RSSI */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium ${rssiBadgeClass}`}
              title={
                hasValidRssi
                  ? 'Kekuatan sinyal Wi-Fi ESP32 (dBm)'
                  : 'Wi-Fi ESP32 tidak aktif atau perangkat offline'
              }
            >
              {hasValidRssi ? (
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="font-mono tabular-nums">
                {hasValidRssi ? `${rssi} dBm` : '— dBm'}
              </span>
            </div>

            {/* LiPo Battery (% & V + red alert <20%) */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium ${
                isLowBattery
                  ? 'bg-rose-50 text-rose-700 border-rose-300 font-semibold'
                  : battPct !== null
                    ? 'bg-white text-slate-700 border-slate-200'
                    : 'bg-slate-100 text-slate-500 border-slate-200'
              }`}
              title="Monitoring baterai LiPo ADC GPIO 35"
            >
              {isLowBattery ? (
                <BatteryLow
                  className="h-3.5 w-3.5 text-rose-600"
                  aria-hidden="true"
                />
              ) : (
                <Battery
                  className="h-3.5 w-3.5 text-emerald-600"
                  aria-hidden="true"
                />
              )}
              <span className="font-mono tabular-nums">
                {battPct !== null && battV !== null
                  ? `${battPct}% · ${battV.toFixed(2)}V`
                  : '—% · —V'}
              </span>
              {isLowBattery && (
                <span className="rounded bg-rose-600 px-1 py-0.5 text-[10px] font-bold tracking-wide text-white">
                  LOW &lt;20%
                </span>
              )}
            </div>

            {/* EEPROM CAT24C256 Sync Badge */}
            <div
              className={`hidden 2xl:inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium ${eepromBadge.cls}`}
              title="Status sinkronisasi memori offline EEPROM CAT24C256"
            >
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="font-mono text-[11px] tabular-nums">
                {eepromBadge.text}
              </span>
            </div>

            {/* BNO055 4-Bar Calibration Indicator (Sys/G/A/M: 0-3) */}
            <div
              className="hidden xl:inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1"
              aria-label={
                live
                  ? `Kalibrasi BNO055 Sys ${live.calib_sys}, Gyro ${live.calib_gyro}, Accel ${live.calib_accel}, Mag ${live.calib_mag}`
                  : 'Kalibrasi BNO055 belum tersedia'
              }
            >
              <Cpu className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
              <div className="flex items-center gap-1.5">
                <CalibrationBar label="S" level={live?.calib_sys ?? 0} />
                <CalibrationBar label="G" level={live?.calib_gyro ?? 0} />
                <CalibrationBar label="A" level={live?.calib_accel ?? 0} />
                <CalibrationBar label="M" level={live?.calib_mag ?? 0} />
              </div>
            </div>

            {/* 3-Source Mode Switch + Connect Trigger grouped together so they wrap cleanly as a unit */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5"
                role="group"
                aria-label="Sumber data telemetri"
              >
                <button
                  type="button"
                  onClick={() => setDataSourceMode('LIVE_HARDWARE')}
                  aria-pressed={dataSourceMode === 'LIVE_HARDWARE'}
                  title={
                    isFirebaseReady
                      ? 'Sambungkan ke Firebase RTDB & Firestore untuk ESP32 asli'
                      : 'Konfigurasi .env Firebase belum diisi — klik untuk lihat petunjuk fallback'
                  }
                  className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors duration-150 active:scale-[0.97] min-h-[34px] ${firebaseButtonCls}`}
                >
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>LIVE · FIREBASE</span>
                </button>

                <button
                  type="button"
                  onClick={handleSelectSerialMode}
                  aria-pressed={dataSourceMode === 'LIVE_SERIAL'}
                  title={
                    serialSnap.isPortOpen
                      ? 'Aktifkan stream JSON langsung dari port USB-C ESP32'
                      : 'Pilih port USB-C ESP32 (Web Serial 115200 baud)'
                  }
                  className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors duration-150 active:scale-[0.97] min-h-[34px] ${serialButtonCls}`}
                >
                  <Usb className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>LIVE · USB SERIAL</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDataSourceMode('SIMULATOR')}
                  aria-pressed={dataSourceMode === 'SIMULATOR'}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors duration-150 active:scale-[0.97] min-h-[34px] ${simulatorButtonCls}`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>SIMULATOR</span>
                </button>
              </div>

              {/* Connection Manager Trigger Button */}
              <button
                type="button"
                onClick={() =>
                  openConnectModal(
                    dataSourceMode === 'LIVE_SERIAL' ? 'usb' : 'firebase',
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
              >
                <Cable className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sambungkan ESP32</span>
              </button>
            </div>
          </div>
        </div>

        {/* Mode Banner Strip: SIMULATOR (Amber) | LIVE · FIREBASE (Emerald/Rose) | LIVE · USB SERIAL (Sky/Emerald) */}
        {dataSourceMode === 'SIMULATOR' ? (
          <div className="border-t border-amber-300 bg-amber-50 px-4 sm:px-6 py-1.5">
            <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-900">
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 border border-amber-400 px-2 py-0.5 font-mono text-[11px] font-bold tracking-wide text-amber-950">
                  <AlertTriangle
                    className="h-3 w-3 text-amber-700"
                    aria-hidden="true"
                  />
                  SIMULATOR · SIMULATION ACTIVE
                </span>
                <span className="text-amber-800">
                  Stream BNO055 berjalan lokal di browser (0 panggilan jaringan · 0 kuota Firebase).
                </span>
              </div>

              <button
                type="button"
                onClick={() => toggleSimulatorDrawer()}
                aria-expanded={isSimulatorDrawerOpen}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100/70 transition-colors duration-150 active:scale-[0.97] min-h-[28px]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {isSimulatorDrawerOpen
                    ? 'Sembunyikan Panel Simulator'
                    : 'Buka Panel Simulator'}
                </span>
              </button>
            </div>
          </div>
        ) : dataSourceMode === 'LIVE_SERIAL' ? (
          <div
            className={`border-t px-4 sm:px-6 py-1.5 ${
              connectionStatus === 'ONLINE'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-sky-200 bg-sky-50 text-sky-900'
            }`}
          >
            <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    connectionStatus === 'ONLINE'
                      ? 'border-emerald-300 bg-white text-emerald-800'
                      : 'border-sky-300 bg-white text-sky-800'
                  }`}
                >
                  <Usb className="h-3 w-3" aria-hidden="true" />
                  LIVE · USB SERIAL
                </span>
                <span className="font-mono tabular-nums">
                  {connectionStatus === 'ONLINE'
                    ? `${serialSnap.portSummary?.label ?? 'USB Serial'} (${serialSnap.baudRate} baud) · Stream langsung aktif tanpa Wi-Fi.`
                    : `Port USB (${serialSnap.baudRate} baud) terbuka — menunggu baris JSON LiveTelemetry dari ESP32.`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => openConnectModal('usb')}
                className="rounded-md border border-sky-300 bg-white px-2.5 py-1 text-xs font-semibold text-sky-800 hover:bg-sky-100 transition-colors duration-150 active:scale-[0.97]"
              >
                Kelola USB &amp; Log
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`border-t px-4 sm:px-6 py-1.5 ${
              connectionStatus === 'ONLINE'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-300 bg-rose-50 text-rose-900'
            }`}
          >
            <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    connectionStatus === 'ONLINE'
                      ? 'border-emerald-300 bg-white text-emerald-800'
                      : 'border-rose-300 bg-white text-rose-800'
                  }`}
                >
                  LIVE · FIREBASE
                </span>
                <span>
                  {connectionStatus === 'ONLINE'
                    ? `Terhubung ke Firebase RTDB (/devices/${deviceId}) & Firestore · Simulator dihentikan bersih.`
                    : `Firebase RTDB (/devices/${deviceId}) aktif — menunggu paket /live dari ESP32.`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => openConnectModal('firebase')}
                className={`rounded-md border bg-white px-2.5 py-1 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] ${
                  connectionStatus === 'ONLINE'
                    ? 'border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                    : 'border-rose-300 text-rose-800 hover:bg-rose-100'
                }`}
              >
                Diagnostik &amp; OTA
              </button>
            </div>
          </div>
        )}

        {/* Graceful Fallback / Connection Notice */}
        {firebaseNotice && (
          <div
            role="status"
            aria-live="polite"
            className="border-t border-slate-200 bg-slate-100 px-4 sm:px-6 py-1.5"
          >
            <div className="mx-auto max-w-[1440px] flex items-center justify-between gap-3 text-xs text-slate-700">
              <span className="flex items-center gap-2">
                <AlertTriangle
                  className="h-3.5 w-3.5 shrink-0 text-amber-600"
                  aria-hidden="true"
                />
                <span>
                  {firebaseNotice}
                  {!isFirebaseReady && (
                    <>
                      {' '}
                      Salin{' '}
                      <code className="font-mono font-semibold text-slate-900">
                        .env.example
                      </code>{' '}
                      menjadi{' '}
                      <code className="font-mono font-semibold text-slate-900">
                        .env
                      </code>{' '}
                      untuk mengaktifkan mode Live Firebase.
                    </>
                  )}
                </span>
              </span>
              <button
                type="button"
                onClick={dismissFirebaseNotice}
                aria-label="Tutup pemberitahuan koneksi"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-200"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </header>

      <ConnectEspModal
        isOpen={isConnectModalOpen}
        initialTab={connectModalTab}
        onClose={() => setIsConnectModalOpen(false)}
      />
    </>
  );
}
