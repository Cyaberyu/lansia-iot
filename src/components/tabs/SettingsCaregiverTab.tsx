import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  Bell,
  BellRing,
  Bot,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  MessageCircle,
  Phone,
  RotateCcw,
  Save,
  Send,
  Timer,
  Usb,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  serialAdapter,
  type SerialAdcInfo,
  type SerialIntervalResult,
} from '../../services/telemetry/serialAdapter';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type { EmergencyContactChannel } from '../../types/telemetry';
import { emergencyAudio } from '../../utils/audioAlarm';
import {
  buildEmergencyMessage,
  copyTextToClipboard,
  EMERGENCY_CHANNEL_OPTIONS,
  isBrowserNotificationSupported,
  launchEmergencyChannel,
  normalizeIndonesianPhone,
  normalizeTelegramHandle,
  sendBrowserEmergencyNotification,
  sendTelegramBotMessage,
} from '../../utils/emergencyContact';
import { computeTiltAngleDeg } from '../../utils/math';
import { formatWibTime } from '../../utils/time';

const INTERVAL_PRESETS_MS = [250, 500, 1000, 2000] as const;
const COUNTDOWN_PRESETS_SEC = [3, 5, 8, 10, 15] as const;

function getCalibBarMeta(level: number): {
  barCls: string;
  badgeCls: string;
  label: string;
} {
  if (level >= 3) {
    return {
      barCls: 'bg-emerald-500',
      badgeCls: 'border-emerald-200 bg-emerald-50 text-emerald-700',
      label: 'Optimal',
    };
  }
  if (level === 2) {
    return {
      barCls: 'bg-sky-500',
      badgeCls: 'border-sky-200 bg-sky-50 text-sky-700',
      label: 'Baik',
    };
  }
  if (level === 1) {
    return {
      barCls: 'bg-amber-500',
      badgeCls: 'border-amber-300 bg-amber-50 text-amber-800',
      label: 'Parsial',
    };
  }
  return {
    barCls: 'bg-rose-500',
    badgeCls: 'border-rose-300 bg-rose-50 text-rose-700',
    label: 'Belum',
  };
}

export function SettingsCaregiverTab() {
  const deviceId = useTelemetryStore((s) => s.deviceId);
  const dataSourceMode = useTelemetryStore((s) => s.dataSourceMode);
  const firebaseRtdbConnected = useTelemetryStore((s) => s.firebaseRtdbConnected);
  const live = useTelemetryStore((s) => s.live);
  const config = useTelemetryStore((s) => s.config);
  const txThreshold = useTelemetryStore(
    (s) => s.commandTransactions.SET_THRESHOLD,
  );
  const sendCommand = useTelemetryStore((s) => s.sendCommand);
  const connectionStatus = useTelemetryStore((s) => s.connectionStatus);
  const caregiver = useTelemetryStore((s) => s.caregiverSettings);
  const lastTelegramBotAlert = useTelemetryStore((s) => s.lastTelegramBotAlert);
  const isAlarmMuted = useTelemetryStore((s) => s.isAlarmMuted);
  const tareInverseQuat = useTelemetryStore((s) => s.tareInverseQuat);

  const updateCaregiverSettings = useTelemetryStore(
    (s) => s.updateCaregiverSettings,
  );
  const setLastTelegramBotAlert = useTelemetryStore(
    (s) => s.setLastTelegramBotAlert,
  );
  const toggleAlarmMuted = useTelemetryStore((s) => s.toggleAlarmMuted);
  const calibrateZeroTare = useTelemetryStore((s) => s.calibrateZeroTare);
  const resetZeroTare = useTelemetryStore((s) => s.resetZeroTare);

  const serialSnap = useSyncExternalStore(
    (listener) => serialAdapter.subscribe(listener),
    () => serialAdapter.getSnapshot(),
  );

  // Local form draft state for caregiver contact & Telegram Bot
  const [elderlyName, setElderlyName] = useState(caregiver.elderlyName);
  const [emergencyPhone, setEmergencyPhone] = useState(
    caregiver.emergencyPhone,
  );
  const [telegramHandle, setTelegramHandle] = useState(
    caregiver.telegramHandle,
  );
  const [preferredChannel, setPreferredChannel] =
    useState<EmergencyContactChannel>(caregiver.preferredChannel);
  const [telegramBotToken, setTelegramBotToken] = useState(
    caregiver.telegramBotToken,
  );
  const [telegramChatId, setTelegramChatId] = useState(
    caregiver.telegramChatId,
  );
  const [autoSendTelegramBot, setAutoSendTelegramBot] = useState(
    caregiver.autoSendTelegramBot,
  );
  const [showBotToken, setShowBotToken] = useState(false);

  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [contactNotice, setContactNotice] = useState<{
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [botBusy, setBotBusy] = useState(false);
  const [botNotice, setBotNotice] = useState<{
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    isBrowserNotificationSupported()
      ? window.Notification.permission
      : 'unsupported',
  );
  const [notifNotice, setNotifNotice] = useState<{
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);

  // USB Serial diagnostic tool state
  const [adcBusy, setAdcBusy] = useState(false);
  const [adcInfo, setAdcInfo] = useState<SerialAdcInfo | null>(null);
  const [adcError, setAdcError] = useState<string | null>(null);

  const [intervalInput, setIntervalInput] = useState('1000');
  const [intervalBusy, setIntervalBusy] = useState(false);
  const [intervalResult, setIntervalResult] =
    useState<SerialIntervalResult | null>(null);
  const [intervalError, setIntervalError] = useState<string | null>(null);

  // Alert countdown & threshold state (sinkron dengan EEPROM ESP32 & App Android)
  const [alertCountdownSec, setAlertCountdownSec] = useState<number>(
    config.countdown_sec,
  );
  const [alertAccG, setAlertAccG] = useState<string>(
    String(config.acc_threshold_g),
  );
  const [alertTiltDeg, setAlertTiltDeg] = useState<string>(
    String(config.tilt_threshold_deg),
  );

  useEffect(() => {
    setAlertCountdownSec(config.countdown_sec);
    setAlertAccG(String(config.acc_threshold_g));
    setAlertTiltDeg(String(config.tilt_threshold_deg));
  }, [config.countdown_sec, config.acc_threshold_g, config.tilt_threshold_deg]);

  const copyTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setElderlyName(caregiver.elderlyName);
    setEmergencyPhone(caregiver.emergencyPhone);
    setTelegramHandle(caregiver.telegramHandle);
    setPreferredChannel(caregiver.preferredChannel);
    setTelegramBotToken(caregiver.telegramBotToken);
    setTelegramChatId(caregiver.telegramChatId);
    setAutoSendTelegramBot(caregiver.autoSendTelegramBot);
  }, [caregiver]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const normalizedPhone = normalizeIndonesianPhone(emergencyPhone);
  const normalizedTg = normalizeTelegramHandle(telegramHandle);

  const draftContact = {
    ...caregiver,
    elderlyName,
    emergencyPhone,
    telegramHandle,
    preferredChannel,
    telegramBotToken,
    telegramChatId,
    autoSendTelegramBot,
  };

  const previewMessage = buildEmergencyMessage({
    deviceId,
    live,
    elderlyName,
  });

  const handleSaveAlertSettings = (e: FormEvent) => {
    e.preventDefault();
    const parsedAcc = Number.parseFloat(alertAccG);
    const parsedTilt = Number.parseFloat(alertTiltDeg);
    const clampedSec = Math.min(30, Math.max(3, Math.round(alertCountdownSec)));
    void sendCommand({
      type: 'SET_THRESHOLD',
      acc_threshold_g: Number.isFinite(parsedAcc)
        ? Math.min(5, Math.max(1.5, parsedAcc))
        : config.acc_threshold_g,
      tilt_threshold_deg: Number.isFinite(parsedTilt)
        ? Math.min(85, Math.max(30, parsedTilt))
        : config.tilt_threshold_deg,
      countdown_sec: clampedSec,
    });
  };

  const handleSaveContacts = (e: FormEvent) => {
    e.preventDefault();
    updateCaregiverSettings({
      elderlyName: elderlyName.trim(),
      emergencyPhone: emergencyPhone.trim(),
      telegramHandle: normalizeTelegramHandle(telegramHandle),
      preferredChannel,
      telegramBotToken: telegramBotToken.trim(),
      telegramChatId: telegramChatId.trim(),
      autoSendTelegramBot,
    });
    setSaveNotice(
      dataSourceMode === 'LIVE_HARDWARE' && firebaseRtdbConnected
        ? 'Kontak darurat tersimpan & disinkronkan ke Firebase (Web ↔ App Android).'
        : 'Kontak tersimpan lokal. Aktifkan mode LIVE · FIREBASE agar otomatis sinkron ke App Android.',
    );
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      setSaveNotice(null);
      saveTimerRef.current = null;
    }, 3500);
  };

  const handleQuickLaunch = async (
    channel: 'whatsapp' | 'telegram' | 'phone',
  ) => {
    const res = await launchEmergencyChannel({
      channel,
      contact: draftContact,
      deviceId,
      live,
    });
    setContactNotice({ tone: res.ok ? 'ok' : 'err', text: res.message });
  };

  const handleCopyPreview = async () => {
    const ok = await copyTextToClipboard(previewMessage);
    if (!ok) {
      setContactNotice({
        tone: 'err',
        text: 'Clipboard tidak tersedia di browser ini.',
      });
      return;
    }
    setCopiedMsg(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedMsg(false);
      copyTimerRef.current = null;
    }, 2000);
  };

  const handleTestTelegramBot = async () => {
    // Persist latest bot inputs immediately so auto-send stays synchronized
    updateCaregiverSettings({
      telegramBotToken: telegramBotToken.trim(),
      telegramChatId: telegramChatId.trim(),
      autoSendTelegramBot,
    });
    setBotBusy(true);
    setBotNotice(null);
    const res = await sendTelegramBotMessage({
      botToken: telegramBotToken,
      chatId: telegramChatId,
      text: `${previewMessage}\n[Uji koneksi dari Web Dashboard LanSia IoT]`,
    });
    setBotBusy(false);
    setLastTelegramBotAlert({
      ts_ms: Date.now(),
      ok: res.ok,
      message: res.message,
    });
    setBotNotice({
      tone: res.ok ? 'ok' : 'err',
      text:
        res.ok && res.latencyMs !== undefined
          ? `${res.message} (${res.latencyMs} ms)`
          : res.message,
    });
  };

  const handleToggleBrowserNotifications = async () => {
    setNotifNotice(null);
    if (!isBrowserNotificationSupported()) {
      setNotifPermission('unsupported');
      setNotifNotice({
        tone: 'err',
        text: 'Browser ini tidak mendukung Notification API.',
      });
      return;
    }

    if (caregiver.browserNotificationsEnabled) {
      updateCaregiverSettings({ browserNotificationsEnabled: false });
      setNotifNotice({
        tone: 'ok',
        text: 'Notifikasi desktop dinonaktifkan.',
      });
      return;
    }

    let permission = window.Notification.permission;
    if (permission === 'default') {
      try {
        permission = await window.Notification.requestPermission();
      } catch {
        permission = 'denied';
      }
    }
    setNotifPermission(permission);

    if (permission === 'granted') {
      updateCaregiverSettings({ browserNotificationsEnabled: true });
      setNotifNotice({
        tone: 'ok',
        text: 'Notifikasi desktop diaktifkan untuk kejadian FALL_ALERT & SOS_MANUAL.',
      });
    } else {
      updateCaregiverSettings({ browserNotificationsEnabled: false });
      setNotifNotice({
        tone: 'err',
        text: 'Izin notifikasi ditolak browser. Aktifkan izin notifikasi pada pengaturan situs browser Anda.',
      });
    }
  };

  const handleTestBrowserNotification = () => {
    setNotifNotice(null);
    if (!isBrowserNotificationSupported()) {
      setNotifNotice({
        tone: 'err',
        text: 'Browser tidak mendukung notifikasi desktop.',
      });
      return;
    }
    if (window.Notification.permission !== 'granted') {
      setNotifNotice({
        tone: 'err',
        text: 'Aktifkan dulu tombol Notifikasi Desktop agar browser memberi izin.',
      });
      return;
    }
    const sent = sendBrowserEmergencyNotification({
      title: `Uji Notifikasi · LanSia IoT (${deviceId})`,
      body: previewMessage,
      tag: 'lansia-iot-test-notif',
    });
    setNotifNotice(
      sent
        ? { tone: 'ok', text: 'Notifikasi uji terkirim ke sistem operasi.' }
        : { tone: 'err', text: 'Gagal menampilkan notifikasi desktop.' },
    );
  };

  const handleTestAudioChime = () => {
    if (isAlarmMuted) {
      emergencyAudio.setMuted(false);
      emergencyAudio.setMode('CANCELLED_CHIME');
      window.setTimeout(() => {
        emergencyAudio.setMuted(true);
      }, 400);
      return;
    }
    emergencyAudio.setMode('CANCELLED_CHIME');
  };

  const handleReadAdc = async () => {
    setAdcBusy(true);
    setAdcError(null);
    try {
      const info = await serialAdapter.requestAdcInfo(3000);
      setAdcInfo(info);
    } catch (err) {
      setAdcError(
        err instanceof Error ? err.message : 'Gagal membaca ADC via Serial.',
      );
    } finally {
      setAdcBusy(false);
    }
  };

  const handleApplyInterval = async (targetMs?: number) => {
    const ms = targetMs ?? Number.parseInt(intervalInput, 10);
    if (!Number.isFinite(ms) || ms < 200 || ms > 10000) {
      setIntervalError('Masukkan interval antara 200 ms hingga 10000 ms.');
      return;
    }
    setIntervalInput(String(ms));
    setIntervalBusy(true);
    setIntervalError(null);
    try {
      const res = await serialAdapter.setUplinkInterval(ms, 3000);
      setIntervalResult(res);
    } catch (err) {
      setIntervalError(
        err instanceof Error
          ? err.message
          : 'Gagal mengatur interval uplink via Serial.',
      );
    } finally {
      setIntervalBusy(false);
    }
  };

  const tiltDeg = live ? computeTiltAngleDeg(live.pitch, live.roll) : null;
  const calibItems = [
    { key: 'SYS', label: 'System Fusion', value: live?.calib_sys ?? 0 },
    { key: 'GYRO', label: 'Gyroscope', value: live?.calib_gyro ?? 0 },
    { key: 'ACCEL', label: 'Accelerometer', value: live?.calib_accel ?? 0 },
    { key: 'MAG', label: 'Magnetometer', value: live?.calib_mag ?? 0 },
  ];
  const isFullyCalibrated =
    live !== null &&
    live.calib_sys >= 2 &&
    live.calib_gyro >= 2 &&
    live.calib_accel >= 2 &&
    live.calib_mag >= 2;

  return (
    <div
      id="tabpanel-settings"
      role="tabpanel"
      aria-labelledby="tab-settings"
      className="space-y-5"
    >
      {/* Page Intro Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Pengaturan Caregiver, Kontak Darurat &amp; Kalibrasi Alat
          </h2>
          <p className="text-xs text-slate-500">
            Atur WhatsApp, Telegram, Bot API otomatis, notifikasi browser, kalibrasi
            BNO055, dan diagnostik USB Serial — setara dengan aplikasi Android LanSia IoT.
          </p>
        </div>
        <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-semibold text-slate-700 tabular-nums">
          Device: {deviceId}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN (7 cols): Kontak Darurat + WhatsApp / Telegram + Telegram Bot API */}
        <div className="lg:col-span-7 space-y-5">
          <form
            onSubmit={handleSaveContacts}
            className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Phone className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Kontak Darurat (WhatsApp, Telegram &amp; Telepon)
                </h3>
              </div>
              <span
                className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                  dataSourceMode === 'LIVE_HARDWARE' && firebaseRtdbConnected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                {dataSourceMode === 'LIVE_HARDWARE' && firebaseRtdbConnected
                  ? 'Sinkron Firebase (Web ↔ App)'
                  : 'Lokal (Mode Simulator)'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="cfg-elderly-name"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Nama Lansia / Panggilan (Opsional)
                </label>
                <input
                  id="cfg-elderly-name"
                  type="text"
                  maxLength={48}
                  value={elderlyName}
                  onChange={(e) => setElderlyName(e.target.value)}
                  placeholder="Contoh: Kakek Budi"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 min-h-[44px]"
                />
              </div>

              <div>
                <label
                  htmlFor="cfg-emergency-phone"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Nomor Telepon / WhatsApp
                </label>
                <input
                  id="cfg-emergency-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={emergencyPhone}
                  onChange={(e) => setEmergencyPhone(e.target.value)}
                  placeholder="081234567890"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums min-h-[44px]"
                />
                <p className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
                  Format WA:{' '}
                  <span className="font-semibold text-slate-700">
                    {normalizedPhone ? `https://wa.me/${normalizedPhone}` : '—'}
                  </span>
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor="cfg-telegram-handle"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Username Telegram (Opsional)
              </label>
              <input
                id="cfg-telegram-handle"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={telegramHandle}
                onChange={(e) => setTelegramHandle(e.target.value)}
                placeholder="@keluarga_lansia (kosongkan jika pakai nomor HP)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 min-h-[44px]"
              />
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                Link Telegram:{' '}
                <span className="font-semibold text-slate-700">
                  {normalizedTg
                    ? `https://t.me/${normalizedTg}`
                    : normalizedPhone
                      ? `https://t.me/+${normalizedPhone}`
                      : 'Telegram Share Link'}
                </span>
              </p>
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                Saluran Default Saat Menekan Tombol &ldquo;Hubungi&rdquo; di Banner Darurat
              </span>
              <div
                role="group"
                aria-label="Pilih saluran kontak default"
                className="grid grid-cols-1 sm:grid-cols-2 gap-2"
              >
                {EMERGENCY_CHANNEL_OPTIONS.map((opt) => {
                  const isSelected = preferredChannel === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setPreferredChannel(opt.id)}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors duration-150 min-h-[44px] ${
                        isSelected
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {isSelected && (
                        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Emergency Message Preview & Direct Test Buttons */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-700">
                  Pratinjau Pesan Laporan Darurat Otomatis
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyPreview()}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 transition-colors duration-150"
                >
                  {copiedMsg ? (
                    <>
                      <Check
                        className="h-3.5 w-3.5 text-emerald-600"
                        aria-hidden="true"
                      />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Salin Pesan</span>
                    </>
                  )}
                </button>
              </div>
              <p className="font-mono text-[11px] leading-relaxed text-slate-700 tabular-nums break-words">
                {previewMessage}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleQuickLaunch('whatsapp')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors duration-150 active:scale-[0.98] min-h-[44px]"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Uji WhatsApp</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleQuickLaunch('telegram')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700 transition-colors duration-150 active:scale-[0.98] min-h-[44px]"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>Uji Telegram</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleQuickLaunch('phone')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors duration-150 active:scale-[0.98] min-h-[44px]"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  <span>Uji Telepon</span>
                </button>
              </div>

              {contactNotice && (
                <div
                  role={contactNotice.tone === 'err' ? 'alert' : 'status'}
                  aria-live="polite"
                  className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${
                    contactNotice.tone === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-300 bg-rose-50 text-rose-800'
                  }`}
                >
                  {contactNotice.tone === 'ok' ? (
                    <CheckCircle2
                      className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertCircle
                      className="h-4 w-4 shrink-0 text-rose-600 mt-0.5"
                      aria-hidden="true"
                    />
                  )}
                  <span>{contactNotice.text}</span>
                </div>
              )}
            </div>

            {/* Telegram Bot API Optional Auto-Alert Section */}
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-sky-700" aria-hidden="true" />
                  <h4 className="text-xs font-bold text-slate-900">
                    Telegram Bot API — Kirim Otomatis Tanpa Klik (Opsional)
                  </h4>
                </div>
                <span className="rounded bg-white border border-sky-200 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-800">
                  api.telegram.org
                </span>
              </div>

              <p className="text-[11px] leading-relaxed text-slate-600">
                Jika diisi, dashboard dapat langsung mengirim notifikasi teks ke grup
                atau chat keluarga begitu status masuk{' '}
                <span className="font-mono font-semibold text-rose-700">
                  FALL_ALERT
                </span>{' '}
                atau{' '}
                <span className="font-mono font-semibold text-rose-700">
                  SOS_MANUAL
                </span>
                . Token hanya disimpan di{' '}
                <span className="font-mono">localStorage</span> browser ini.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="cfg-tg-bot-token"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Bot Token (dari @BotFather)
                  </label>
                  <div className="relative">
                    <input
                      id="cfg-tg-bot-token"
                      type={showBotToken ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      value={telegramBotToken}
                      onChange={(e) => setTelegramBotToken(e.target.value)}
                      placeholder="123456:ABC-DEF..."
                      className="w-full rounded-lg border border-slate-300 bg-white pl-3 pr-10 py-2 font-mono text-xs text-slate-900 min-h-[44px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowBotToken((v) => !v)}
                      aria-label={
                        showBotToken
                          ? 'Sembunyikan Bot Token'
                          : 'Tampilkan Bot Token'
                      }
                      className="absolute inset-y-0 right-1 inline-flex items-center justify-center px-2 text-slate-500 hover:text-slate-900"
                    >
                      {showBotToken ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="cfg-tg-chat-id"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Chat ID Tujuan (User / Grup)
                  </label>
                  <input
                    id="cfg-tg-chat-id"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    placeholder="Contoh: 987654321 atau -100123..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums min-h-[44px]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label
                  htmlFor="cfg-tg-auto-send"
                  className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer min-h-[44px]"
                >
                  <input
                    id="cfg-tg-auto-send"
                    type="checkbox"
                    checked={autoSendTelegramBot}
                    onChange={(e) => setAutoSendTelegramBot(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 accent-sky-600"
                  />
                  <span>Kirim otomatis saat FALL_ALERT / SOS_MANUAL</span>
                </label>

                <button
                  type="button"
                  disabled={botBusy}
                  onClick={() => void handleTestTelegramBot()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-300 bg-white px-3.5 py-2 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-60 transition-colors duration-150 min-h-[44px]"
                >
                  {botBusy ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin text-sky-700"
                        aria-hidden="true"
                      />
                      <span>Mengirim...</span>
                    </>
                  ) : (
                    <>
                      <Bot className="h-4 w-4 text-sky-700" aria-hidden="true" />
                      <span>Uji Kirim Pesan Bot</span>
                    </>
                  )}
                </button>
              </div>

              {botNotice && (
                <div
                  role={botNotice.tone === 'err' ? 'alert' : 'status'}
                  aria-live="polite"
                  className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${
                    botNotice.tone === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-300 bg-rose-50 text-rose-800'
                  }`}
                >
                  {botNotice.tone === 'ok' ? (
                    <CheckCircle2
                      className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertCircle
                      className="h-4 w-4 shrink-0 text-rose-600 mt-0.5"
                      aria-hidden="true"
                    />
                  )}
                  <span>{botNotice.text}</span>
                </div>
              )}

              {lastTelegramBotAlert && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 pt-1 border-t border-sky-200/70">
                  <span className="truncate">
                    Log terakhir: {lastTelegramBotAlert.message}
                  </span>
                  <span className="font-mono tabular-nums shrink-0 text-slate-500">
                    {formatWibTime(lastTelegramBotAlert.ts_ms)}
                  </span>
                </div>
              )}
            </div>

            {/* Primary Save Button */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors duration-150 active:scale-[0.98] min-h-[44px]"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>Simpan Pengaturan Kontak</span>
              </button>

              {saveNotice && (
                <span
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>{saveNotice}</span>
                </span>
              )}
            </div>
          </form>
        </div>

        {/* RIGHT COLUMN (5 cols): Alert Countdown + BNO055 Calibration + Audio/Desktop Notification + USB Serial */}
        <div className="lg:col-span-5 space-y-5">
          {/* Panel 1: Durasi Hitung Mundur Pre-Alarm & Threshold Jatuh (EEPROM ESP32) */}
          <form
            onSubmit={handleSaveAlertSettings}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Timer className="h-4 w-4 text-amber-600" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Durasi Hitung Mundur Alert (Pre-Alarm)
                </h3>
              </div>
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 tabular-nums">
                Aktif: {config.countdown_sec} dtk
              </span>
            </div>

            <p className="text-xs text-slate-600">
              Atur waktu hitung mundur sebelum alarm jatuh penuh berbunyi (3–30 detik).
              Tersimpan permanen di EEPROM CAT24C256 ESP32 dan sinkron ke App Android.
            </p>

            {/* Quick presets */}
            <div className="grid grid-cols-5 gap-1.5">
              {COUNTDOWN_PRESETS_SEC.map((sec) => {
                const selected = alertCountdownSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setAlertCountdownSec(sec)}
                    className={`rounded-lg border px-2 py-2 font-mono text-xs font-bold tabular-nums transition-colors duration-150 min-h-[40px] ${
                      selected
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {sec}s
                  </button>
                );
              })}
            </div>

            {/* Slider 3..30 detik */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="cfg-alert-countdown-range"
                  className="font-semibold text-slate-700"
                >
                  Durasi Pre-Alarm
                </label>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {alertCountdownSec} detik
                </span>
              </div>
              <input
                id="cfg-alert-countdown-range"
                type="range"
                min={3}
                max={30}
                step={1}
                value={alertCountdownSec}
                onChange={(e) =>
                  setAlertCountdownSec(Number.parseInt(e.target.value, 10))
                }
                className="w-full accent-slate-900 cursor-pointer"
              />
              <div className="flex justify-between font-mono text-[10px] text-slate-400">
                <span>3 dtk (Cepat)</span>
                <span>15 dtk (Default)</span>
                <span>30 dtk</span>
              </div>
            </div>

            {/* Optional fine-tune Acc & Tilt */}
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div>
                <label
                  htmlFor="cfg-alert-acc"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  Batas Benturan (g)
                </label>
                <input
                  id="cfg-alert-acc"
                  type="number"
                  step="0.1"
                  min="1.5"
                  max="5.0"
                  value={alertAccG}
                  onChange={(e) => setAlertAccG(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums min-h-[38px]"
                />
              </div>
              <div>
                <label
                  htmlFor="cfg-alert-tilt"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  Batas Miring (°)
                </label>
                <input
                  id="cfg-alert-tilt"
                  type="number"
                  step="1"
                  min="30"
                  max="85"
                  value={alertTiltDeg}
                  onChange={(e) => setAlertTiltDeg(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums min-h-[38px]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={txThreshold.state === 'PENDING'}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors duration-150 min-h-[44px]"
            >
              {txThreshold.state === 'PENDING' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Menyimpan ke ESP32...</span>
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" aria-hidden="true" />
                  <span>Simpan Durasi Alert ke ESP32</span>
                </>
              )}
            </button>

            {txThreshold.state === 'CONFIRMED' && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800"
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  Tersimpan di ESP32 ({txThreshold.latency_ms} ms)
                </span>
                {txThreshold.eeprom_saved && (
                  <span className="font-mono text-[10px] font-bold text-sky-700">
                    EEPROM OK
                  </span>
                )}
              </div>
            )}

            {txThreshold.state === 'TIMEOUT' && (
              <div
                role="alert"
                className="rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800"
              >
                {txThreshold.error_msg ?? 'Timeout mengirim durasi ke ESP32.'}
              </div>
            )}
          </form>

          {/* Panel 2: BNO055 Calibration & Zero/Tare */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Compass className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Kalibrasi Sensor BNO055 &amp; Tare 3D
                </h3>
              </div>
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                  !live
                    ? 'border-slate-200 bg-slate-100 text-slate-600'
                    : isFullyCalibrated
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-amber-300 bg-amber-50 text-amber-800'
                }`}
              >
                {!live
                  ? 'Offline'
                  : isFullyCalibrated
                    ? 'Terkalibrasi'
                    : 'Perlu Kalibrasi'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {calibItems.map((item) => {
                const meta = getCalibBarMeta(item.value);
                const pct = Math.min(100, Math.max(0, (item.value / 3) * 100));
                return (
                  <div
                    key={item.key}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {item.key}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${meta.badgeCls}`}
                      >
                        {item.value}/3 · {meta.label}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full transition-all duration-200 ${meta.barCls}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500">{item.label}</p>
                  </div>
                );
              })}
            </div>

            {/* Live Euler Strip */}
            <div className="grid grid-cols-4 gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center font-mono tabular-nums">
              <div>
                <div className="text-[10px] text-slate-500">Pitch</div>
                <div className="text-xs font-bold text-slate-900">
                  {live ? `${live.pitch.toFixed(1)}°` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Roll</div>
                <div className="text-xs font-bold text-slate-900">
                  {live ? `${live.roll.toFixed(1)}°` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Yaw</div>
                <div className="text-xs font-bold text-slate-900">
                  {live ? `${live.yaw.toFixed(1)}°` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Tilt</div>
                <div className="text-xs font-bold text-slate-900">
                  {tiltDeg !== null ? `${tiltDeg.toFixed(1)}°` : '—'}
                </div>
              </div>
            </div>

            <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600">
              <li>
                <span className="font-semibold text-slate-800">GYRO:</span> Letakkan
                alat diam di permukaan rata selama 2–3 detik.
              </li>
              <li>
                <span className="font-semibold text-slate-800">ACCEL:</span> Miringkan
                alat perlahan ke 6 orientasi berbeda (masing-masing tahan 1 detik).
              </li>
              <li>
                <span className="font-semibold text-slate-800">MAG:</span> Gerakkan
                alat membentuk pola angka <span className="font-mono font-semibold">8</span>{' '}
                di udara hingga nilai mencapai <span className="font-mono">3/3</span>.
              </li>
            </ol>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={!live || connectionStatus === 'OFFLINE'}
                onClick={calibrateZeroTare}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors duration-150 min-h-[44px]"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                <span>Zero / Tare 0°</span>
              </button>
              <button
                type="button"
                disabled={tareInverseQuat === null}
                onClick={resetZeroTare}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition-colors duration-150 min-h-[44px]"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Reset Tare</span>
              </button>
            </div>
          </section>

          {/* Panel 3: Alarm Browser & Desktop Notification */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <BellRing className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Alarm Suara &amp; Notifikasi Browser
                </h3>
              </div>
              <span className="font-mono text-[11px] text-slate-500">
                Web Audio + Notification
              </span>
            </div>

            {/* Audio Siren Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Sirene Darurat Browser
                </div>
                <div className="text-[11px] text-slate-500">
                  Status:{' '}
                  <span
                    className={
                      isAlarmMuted
                        ? 'font-semibold text-amber-700'
                        : 'font-semibold text-emerald-700'
                    }
                  >
                    {isAlarmMuted ? 'Dibisukan (Mute)' : 'Aktif'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTestAudioChime}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 min-h-[44px]"
                >
                  <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Uji Nada</span>
                </button>
                <button
                  type="button"
                  onClick={toggleAlarmMuted}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold min-h-[44px] transition-colors duration-150 ${
                    isAlarmMuted
                      ? 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  {isAlarmMuted ? (
                    <>
                      <VolumeX className="h-4 w-4" aria-hidden="true" />
                      <span>Unmute</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-4 w-4" aria-hidden="true" />
                      <span>Bisukan</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Desktop Notification Row */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Notifikasi Desktop (Popup OS)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Izin browser:{' '}
                    <span className="font-mono font-semibold text-slate-700">
                      {notifPermission}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleTestBrowserNotification}
                    disabled={notifPermission !== 'granted'}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 min-h-[44px]"
                  >
                    <span>Uji</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleBrowserNotifications()}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold min-h-[44px] transition-colors duration-150 ${
                      caregiver.browserNotificationsEnabled
                        ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    <span>
                      {caregiver.browserNotificationsEnabled
                        ? 'Aktif'
                        : 'Aktifkan'}
                    </span>
                  </button>
                </div>
              </div>

              {notifNotice && (
                <div
                  role={notifNotice.tone === 'err' ? 'alert' : 'status'}
                  aria-live="polite"
                  className={`rounded-md border px-2.5 py-1.5 text-xs ${
                    notifNotice.tone === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-300 bg-rose-50 text-rose-800'
                  }`}
                >
                  {notifNotice.text}
                </div>
              )}
            </div>
          </section>

          {/* Panel 4: USB Serial Hardware Diagnostics (READ_ADC & SET_INTERVAL) */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Usb className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Diagnostik Hardware USB Serial
                </h3>
              </div>
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                  serialSnap.isPortOpen
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-slate-200 bg-slate-100 text-slate-600'
                }`}
              >
                {serialSnap.isPortOpen ? 'Port USB Aktif' : 'USB Belum Terhubung'}
              </span>
            </div>

            {!serialSnap.isPortOpen && (
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                Hubungkan ESP32 lewat tombol{' '}
                <span className="font-semibold text-slate-900">
                  Sambungkan ESP32 → Tab USB-C Langsung
                </span>{' '}
                di bilah atas untuk menjalankan perintah{' '}
                <span className="font-mono">READ_ADC</span> dan{' '}
                <span className="font-mono">SET_INTERVAL</span>.
              </p>
            )}

            {/* READ_ADC */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Cpu className="h-3.5 w-3.5 text-slate-700" aria-hidden="true" />
                    <span>Inspeksi ADC Baterai &amp; Ladder Tombol</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    CMD: READ_ADC → ACK: ADC_INFO
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!serialSnap.isPortOpen || adcBusy}
                  onClick={() => void handleReadAdc()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 min-h-[44px]"
                >
                  {adcBusy ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Membaca...</span>
                    </>
                  ) : (
                    <span>Baca ADC</span>
                  )}
                </button>
              </div>

              {adcInfo && (
                <div className="grid grid-cols-3 gap-2 rounded-md border border-emerald-200 bg-white p-2.5 font-mono text-[11px] tabular-nums">
                  <div>
                    <div className="text-slate-500">Batt ADC</div>
                    <div className="font-bold text-slate-900">
                      {adcInfo.batt_adc_mv} mV
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Tegangan</div>
                    <div className="font-bold text-slate-900">
                      {adcInfo.batt_v.toFixed(2)} V ({adcInfo.batt_pct}%)
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Button ADC</div>
                    <div className="font-bold text-slate-900">
                      {adcInfo.btn_adc_mv} mV · {adcInfo.btn_detected}
                    </div>
                  </div>
                </div>
              )}

              {adcError && (
                <div
                  role="alert"
                  className="rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800"
                >
                  {adcError}
                </div>
              )}
            </div>

            {/* SET_INTERVAL */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Timer className="h-3.5 w-3.5 text-slate-700" aria-hidden="true" />
                    <span>Atur Interval Uplink ESP32 (Uji QoS)</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    CMD: SET_INTERVAL (200–10000 ms)
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {INTERVAL_PRESETS_MS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={!serialSnap.isPortOpen || intervalBusy}
                    onClick={() => void handleApplyInterval(preset)}
                    className={`rounded-md border px-2 py-1.5 font-mono text-xs font-semibold tabular-nums min-h-[38px] transition-colors duration-150 disabled:opacity-50 ${
                      Number.parseInt(intervalInput, 10) === preset
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {preset}ms
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="cfg-serial-interval" className="sr-only">
                  Interval uplink dalam milidetik
                </label>
                <input
                  id="cfg-serial-interval"
                  type="number"
                  min={200}
                  max={10000}
                  step={50}
                  value={intervalInput}
                  onChange={(e) => setIntervalInput(e.target.value)}
                  disabled={!serialSnap.isPortOpen}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums disabled:opacity-50 min-h-[44px]"
                />
                <button
                  type="button"
                  disabled={!serialSnap.isPortOpen || intervalBusy}
                  onClick={() => void handleApplyInterval()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 min-h-[44px]"
                >
                  {intervalBusy ? (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <span>Terapkan</span>
                  )}
                </button>
              </div>

              {intervalResult && (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 font-mono text-xs text-emerald-800 tabular-nums"
                >
                  Interval aktif: {intervalResult.ms} ms (ACK {intervalResult.latencyMs} ms)
                </div>
              )}

              {intervalError && (
                <div
                  role="alert"
                  className="rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800"
                >
                  {intervalError}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
