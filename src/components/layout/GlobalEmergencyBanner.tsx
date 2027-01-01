import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertOctagon,
  BatteryLow,
  BellRing,
  Bot,
  CheckCircle2,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  Phone,
  RotateCcw,
  Send,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import { emergencyAudio } from '../../utils/audioAlarm';
import {
  buildEmergencyMessage,
  launchEmergencyChannel,
  sendBrowserEmergencyNotification,
  sendTelegramBotMessage,
} from '../../utils/emergencyContact';
import { computeTiltAngleDeg } from '../../utils/math';
import { formatWibDateTime, formatWibTime } from '../../utils/time';

export function GlobalEmergencyBanner() {
  const deviceId = useTelemetryStore((s) => s.deviceId);
  const live = useTelemetryStore((s) => s.live);
  const config = useTelemetryStore((s) => s.config);
  const dataSourceMode = useTelemetryStore((s) => s.dataSourceMode);
  const isAlarmMuted = useTelemetryStore((s) => s.isAlarmMuted);
  const cancelledDismissedAtMs = useTelemetryStore((s) => s.cancelledDismissedAtMs);
  const caregiver = useTelemetryStore((s) => s.caregiverSettings);
  const lastTelegramBotAlert = useTelemetryStore((s) => s.lastTelegramBotAlert);
  const ackTx = useTelemetryStore((s) => s.commandTransactions.ACK_RESET_ALERT);

  const toggleAlarmMuted = useTelemetryStore((s) => s.toggleAlarmMuted);
  const dismissCancelledBanner = useTelemetryStore((s) => s.dismissCancelledBanner);
  const setContactModalOpen = useTelemetryStore((s) => s.setContactModalOpen);
  const setLastTelegramBotAlert = useTelemetryStore(
    (s) => s.setLastTelegramBotAlert,
  );
  const sendCommand = useTelemetryStore((s) => s.sendCommand);
  const simulatePhysicalBack = useTelemetryStore((s) => s.simulatePhysicalBack);

  const [isFullscreenOverlay, setIsFullscreenOverlay] = useState(false);
  const [quickContactNotice, setQuickContactNotice] = useState<string | null>(
    null,
  );
  const prevEmergencyStateRef = useRef<string>('MONITORING');

  const deviceState = live?.device_state ?? 'MONITORING';
  const isPreAlarm = deviceState === 'PRE_ALARM_15S';
  const isFallAlert = deviceState === 'FALL_ALERT';
  const isSos = deviceState === 'SOS_MANUAL';
  const isCancelled = deviceState === 'CANCELLED';
  const isCritical = isFallAlert || isSos;

  const showBanner =
    isPreAlarm ||
    isFallAlert ||
    isSos ||
    (isCancelled && cancelledDismissedAtMs === null);

  // Close fullscreen overlay automatically once emergency resolves
  useEffect(() => {
    if (!isCritical) {
      setIsFullscreenOverlay(false);
    }
  }, [isCritical]);

  // Synchronize Web Audio API emergency tone with device_state & mute flag
  useEffect(() => {
    emergencyAudio.setMuted(isAlarmMuted);
  }, [isAlarmMuted]);

  useEffect(() => {
    if (deviceState === 'PRE_ALARM_15S') {
      emergencyAudio.setMode('PRE_ALARM');
    } else if (deviceState === 'FALL_ALERT' || deviceState === 'SOS_MANUAL') {
      emergencyAudio.setMode('CRITICAL');
    } else if (deviceState === 'CANCELLED' && cancelledDismissedAtMs === null) {
      emergencyAudio.setMode('CANCELLED_CHIME');
    } else {
      emergencyAudio.setMode('OFF');
    }
  }, [deviceState, cancelledDismissedAtMs]);

  useEffect(() => {
    return () => {
      emergencyAudio.setMode('OFF');
    };
  }, []);

  // Auto-dispatch Desktop Notification & optional Telegram Bot message on transition to FALL_ALERT / SOS_MANUAL
  useEffect(() => {
    const prevState = prevEmergencyStateRef.current;
    prevEmergencyStateRef.current = deviceState;

    if (!live) return;
    const enteredCritical =
      (deviceState === 'FALL_ALERT' || deviceState === 'SOS_MANUAL') &&
      prevState !== deviceState;

    if (!enteredCritical) return;

    const msg = buildEmergencyMessage({
      deviceId,
      live,
      elderlyName: caregiver.elderlyName,
    });

    if (caregiver.browserNotificationsEnabled) {
      sendBrowserEmergencyNotification({
        title:
          deviceState === 'SOS_MANUAL'
            ? `SOS DARURAT — ${caregiver.elderlyName || deviceId}`
            : `JATUH TERDETEKSI — ${caregiver.elderlyName || deviceId}`,
        body: msg,
        tag: `lansia-${deviceId}-${deviceState.toLowerCase()}`,
      });
    }

    if (
      caregiver.autoSendTelegramBot &&
      caregiver.telegramBotToken.trim().length > 0 &&
      caregiver.telegramChatId.trim().length > 0
    ) {
      void sendTelegramBotMessage({
        botToken: caregiver.telegramBotToken,
        chatId: caregiver.telegramChatId,
        text: msg,
      }).then((res) => {
        setLastTelegramBotAlert({
          ts_ms: Date.now(),
          ok: res.ok,
          message:
            res.ok && res.latencyMs !== undefined
              ? `Auto-Telegram terkirim (${res.latencyMs} ms)`
              : res.message,
        });
      });
    }
  }, [deviceState, live, deviceId, caregiver, setLastTelegramBotAlert]);

  const countdownRem = live?.countdown_rem_s ?? 0;
  const countdownTotal = Math.max(1, config.countdown_sec);
  const countdownPct = Math.min(
    100,
    Math.max(0, (countdownRem / countdownTotal) * 100),
  );
  const tiltDeg = live ? computeTiltAngleDeg(live.pitch, live.roll) : 0;

  const bannerTheme = isCancelled
    ? 'bg-emerald-600 text-white border-emerald-700'
    : isPreAlarm
      ? 'bg-amber-600 text-white border-amber-700'
      : 'bg-rose-600 text-white border-rose-700';

  const handleAckReset = () => {
    void sendCommand({ type: 'ACK_RESET_ALERT' });
  };

  const handleQuickChannel = async (
    channel: 'whatsapp' | 'telegram' | 'phone',
  ) => {
    const res = await launchEmergencyChannel({
      channel,
      contact: caregiver,
      deviceId,
      live,
    });
    if (!res.ok) {
      setContactModalOpen(true);
    } else {
      setQuickContactNotice(res.message);
      window.setTimeout(() => setQuickContactNotice(null), 4000);
    }
  };

  const handlePrimaryContactClick = () => {
    if (caregiver.preferredChannel === 'ask') {
      setContactModalOpen(true);
      return;
    }
    void handleQuickChannel(caregiver.preferredChannel);
  };

  const showRecentBotBadge =
    isCritical &&
    lastTelegramBotAlert !== null &&
    Date.now() - lastTelegramBotAlert.ts_ms < 120_000;

  return (
    <>
      <AnimatePresence initial={false}>
        {showBanner && live && (
          <motion.div
            key="global-emergency-banner"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
            role="alert"
            aria-live={isCancelled ? 'polite' : 'assertive'}
            className={`border-b shadow-sm transition-colors duration-150 ${bannerTheme}`}
          >
            <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                {/* Left: Event Icon + Headline + Telemetry Evidence */}
                <div className="flex items-start sm:items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/15 border border-white/25">
                    {isCancelled ? (
                      <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                    ) : isPreAlarm ? (
                      <BellRing className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <AlertOctagon className="h-5 w-5" aria-hidden="true" />
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-bold tracking-tight">
                        {isPreAlarm &&
                          'PRA-ALARM JATUH — MENUNGGU KONFIRMASI LANSIA'}
                        {isFallAlert && 'DARURAT: JATUH TERDETEKSI (FALL ALERT)'}
                        {isSos &&
                          'DARURAT: SOS MANUAL DIAKTIFKAN (TOMBOL START)'}
                        {isCancelled &&
                          'AMAN / DIBATALKAN — KONDISI TERKONFIRMASI'}
                      </h2>

                      {isSos && live.batt_pct < 20 && (
                        <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 font-mono text-xs font-bold text-rose-700 tabular-nums">
                          <BatteryLow className="h-3.5 w-3.5" aria-hidden="true" />
                          BATERAI KRITIS {live.batt_pct}% ({live.batt_v.toFixed(2)}V)
                        </span>
                      )}

                      {showRecentBotBadge && lastTelegramBotAlert && (
                        <span className="inline-flex items-center gap-1 rounded bg-black/25 border border-white/25 px-2 py-0.5 font-mono text-[11px] font-semibold text-white tabular-nums">
                          <Bot className="h-3 w-3" aria-hidden="true" />
                          {lastTelegramBotAlert.message}
                        </span>
                      )}
                    </div>

                    <p className="mt-0.5 text-xs sm:text-sm text-white/90 font-mono tabular-nums">
                      {isCancelled ? (
                        <>
                          Alarm dibatalkan via tombol fisik{' '}
                          <strong className="font-bold">BACK</strong> · Waktu:{' '}
                          {formatWibTime(live.ts_ms)}
                        </>
                      ) : (
                        <>
                          Acc: {live.acc_g.toFixed(2)} g · Tilt: {tiltDeg.toFixed(1)}° ·
                          Buzzer: {live.buzzer_on ? 'ON (GPIO 15)' : 'OFF'} ·{' '}
                          {formatWibTime(live.ts_ms)}
                        </>
                      )}
                    </p>
                    {quickContactNotice && (
                      <p className="mt-1 text-xs font-medium text-white">
                        ✓ {quickContactNotice}
                      </p>
                    )}
                  </div>
                </div>

                {/* Right: Live 15s Countdown + WA/Telegram/Call + Mute + Action Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  {isPreAlarm && (
                    <div className="flex items-center gap-3 rounded-lg bg-black/20 border border-white/25 px-3 py-1.5">
                      <div className="text-right">
                        <div className="text-[10px] font-medium uppercase tracking-wider text-white/80">
                          Hitung Mundur
                        </div>
                        <div className="font-mono text-xl font-bold leading-tight tabular-nums">
                          {String(countdownRem).padStart(2, '0')} dtk
                        </div>
                      </div>
                      <div
                        className="h-2 w-24 overflow-hidden rounded-full bg-white/25"
                        role="progressbar"
                        aria-label="Sisa waktu pra-alarm"
                        aria-valuenow={countdownRem}
                        aria-valuemin={0}
                        aria-valuemax={countdownTotal}
                      >
                        <div
                          className="h-full bg-white transition-[width] duration-300 ease-out"
                          style={{ width: `${countdownPct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {!isCancelled && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleQuickChannel('whatsapp')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/35 bg-emerald-700/90 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                      >
                        <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        <span>Kirim WA</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleQuickChannel('telegram')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/35 bg-sky-700/90 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-800 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                      >
                        <Send className="h-4 w-4" aria-hidden="true" />
                        <span>Telegram</span>
                      </button>

                      <button
                        type="button"
                        onClick={handlePrimaryContactClick}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-white/15 px-3 py-2 text-xs font-semibold text-white hover:bg-white/25 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                      >
                        <Phone className="h-4 w-4" aria-hidden="true" />
                        <span>Hubungi</span>
                      </button>

                      <button
                        type="button"
                        onClick={toggleAlarmMuted}
                        aria-pressed={isAlarmMuted}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-white/15 px-3 py-2 text-xs font-semibold text-white hover:bg-white/25 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                      >
                        {isAlarmMuted ? (
                          <>
                            <VolumeX className="h-4 w-4" aria-hidden="true" />
                            <span>Dibisukan</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-4 w-4" aria-hidden="true" />
                            <span>Mute</span>
                          </>
                        )}
                      </button>
                    </>
                  )}

                  {isCritical && (
                    <button
                      type="button"
                      onClick={() => setIsFullscreenOverlay(true)}
                      aria-label="Buka mode layar penuh darurat"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-black/20 px-3 py-2 text-xs font-semibold text-white hover:bg-black/30 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                    >
                      <Maximize2 className="h-4 w-4" aria-hidden="true" />
                      <span>Fokus</span>
                    </button>
                  )}

                  {isPreAlarm && dataSourceMode === 'SIMULATOR' && (
                    <button
                      type="button"
                      onClick={simulatePhysicalBack}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/40 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Simulasi BACK</span>
                    </button>
                  )}

                  {!isCancelled ? (
                    <button
                      type="button"
                      onClick={handleAckReset}
                      disabled={ackTx.state === 'PENDING'}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-100 disabled:opacity-70 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                    >
                      {ackTx.state === 'PENDING' ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>Mengirim ACK...</span>
                        </>
                      ) : (
                        <>
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          <span>Acknowledge / Reset</span>
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={dismissCancelledBanner}
                      aria-label="Tutup banner status dibatalkan"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-white/15 px-3 py-2 text-xs font-semibold text-white hover:bg-white/25 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                      <span>Tutup</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Optional Full-Screen Emergency Focus Overlay (mirrors Flutter EmergencyOverlay) */}
      <AnimatePresence>
        {isFullscreenOverlay && isCritical && live && (
          <motion.div
            key="fullscreen-emergency-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
            role="alertdialog"
            aria-modal="true"
            aria-label="Layar Darurat LanSia IoT"
            className="fixed inset-0 z-50 flex flex-col justify-between bg-rose-700 text-white p-6 sm:p-8 overflow-y-auto"
          >
            {/* Top status pills */}
            <div className="mx-auto flex w-full max-w-xl flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/35 bg-white/15 px-3.5 py-1.5 text-xs font-bold tracking-wide">
                {isAlarmMuted ? (
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                )}
                {isAlarmMuted ? 'SIRENE DIBISUKAN' : 'ALARM DARURAT AKTIF'}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleAlarmMuted}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/35 bg-black/25 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-black/35 min-h-[40px]"
                >
                  {isAlarmMuted ? 'Nyalakan Suara' : 'Bisukan'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsFullscreenOverlay(false)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/35 bg-white/15 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/25 min-h-[40px]"
                >
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Kembali ke Dashboard</span>
                </button>
              </div>
            </div>

            {/* Center incident summary */}
            <div className="mx-auto my-8 w-full max-w-xl text-center space-y-5">
              <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border-2 border-white bg-white/15">
                <AlertOctagon className="h-10 w-10 text-white" aria-hidden="true" />
              </div>

              <div>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                  {isSos ? 'SOS DARURAT!' : 'JATUH TERDETEKSI!'}
                </h1>
                <p className="mt-1.5 text-sm text-white/90">
                  {isSos
                    ? 'Tombol SOS manual ditekan pada perangkat wearable.'
                    : 'Benturan jatuh terdeteksi dan tidak dibatalkan oleh lansia.'}
                  {caregiver.elderlyName ? ` (${caregiver.elderlyName})` : ''}
                </p>
              </div>

              <div className="rounded-xl border border-white/25 bg-rose-900/75 p-4 text-left font-mono text-xs sm:text-sm tabular-nums space-y-2.5">
                <div className="flex items-center justify-between gap-3 border-b border-white/15 pb-2">
                  <span className="text-white/80 font-sans">Waktu Kejadian</span>
                  <span className="font-bold">{formatWibDateTime(live.ts_ms)}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-white/80 font-sans">Puncak Akselerasi</span>
                  <span className="font-bold">{live.acc_g.toFixed(2)} g</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-white/80 font-sans">Sudut Kemiringan</span>
                  <span className="font-bold">{tiltDeg.toFixed(1)}°</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-white/80 font-sans">Baterai Wearable</span>
                  <span className="font-bold">
                    {live.batt_pct}% ({live.batt_v.toFixed(2)} V)
                  </span>
                </div>
              </div>
            </div>

            {/* Bottom big caregiver actions (>= 52px height) */}
            <div className="mx-auto w-full max-w-xl space-y-2.5">
              <button
                type="button"
                onClick={handleAckReset}
                disabled={ackTx.state === 'PENDING'}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3.5 text-sm font-extrabold text-rose-700 hover:bg-slate-100 disabled:opacity-70 transition-colors duration-150 active:scale-[0.98] min-h-[54px]"
              >
                {ackTx.state === 'PENDING' ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                    <span>MENGIRIM ACK KE ALAT...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-5 w-5" aria-hidden="true" />
                    <span>MATIKAN ALARM (ACK_RESET_ALERT)</span>
                  </>
                )}
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleQuickChannel('whatsapp')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/40 bg-emerald-600 px-4 py-3 text-xs font-bold text-white hover:bg-emerald-700 transition-colors duration-150 active:scale-[0.98] min-h-[52px]"
                >
                  <MessageCircle className="h-4.5 w-4.5" aria-hidden="true" />
                  <span>Kirim WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleQuickChannel('telegram')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/40 bg-sky-600 px-4 py-3 text-xs font-bold text-white hover:bg-sky-700 transition-colors duration-150 active:scale-[0.98] min-h-[52px]"
                >
                  <Send className="h-4.5 w-4.5" aria-hidden="true" />
                  <span>Kirim Telegram</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleQuickChannel('phone')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border-2 border-white bg-black/25 px-4 py-3 text-xs font-bold text-white hover:bg-black/35 transition-colors duration-150 active:scale-[0.98] min-h-[52px]"
                >
                  <Phone className="h-4.5 w-4.5" aria-hidden="true" />
                  <span>
                    {caregiver.emergencyPhone
                      ? caregiver.emergencyPhone
                      : 'Telepon'}
                  </span>
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
