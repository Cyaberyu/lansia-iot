import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Cable,
  Check,
  CheckCircle2,
  Circle,
  Cloud,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  PowerOff,
  Radar,
  RefreshCw,
  Send,
  Terminal,
  Trash2,
  Unplug,
  Upload,
  Usb,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { getFirebaseConfigStatus } from '../../services/firebase/firebaseApp';
import {
  firebaseAdapter,
  type ScannedRtdbDevice,
} from '../../services/telemetry/firebaseAdapter';
import {
  DEFAULT_SERIAL_BAUD_RATE,
  serialAdapter,
} from '../../services/telemetry/serialAdapter';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type { ConnectionStatus } from '../../types/telemetry';
import { formatElapsedSeconds, formatWibTime } from '../../utils/time';

export type ConnectEspTabId = 'firebase' | 'usb' | 'ota';

export interface ConnectEspModalProps {
  isOpen: boolean;
  initialTab?: ConnectEspTabId;
  onClose: () => void;
}

type DiagnosticStageStatus = 'PASS' | 'WARN' | 'PENDING' | 'FAIL' | 'IDLE';

type AsyncOpState =
  | { kind: 'IDLE' }
  | { kind: 'PENDING'; startedAtMs: number }
  | { kind: 'SUCCESS'; message: string; latencyMs?: number }
  | { kind: 'ERROR'; message: string };

type CloudOtaState =
  | { kind: 'IDLE' }
  | { kind: 'PENDING'; cmdId: string; startedAtMs: number }
  | {
      kind: 'OTA_STARTED';
      cmdId: string;
      latencyMs: number;
      message: string;
      baselineFwVersion: string | null;
      baselineUptimeMs: number | null;
    }
  | { kind: 'CONFIRMED'; cmdId: string; latencyMs: number; message: string }
  | { kind: 'FOLLOW_UP_DONE'; cmdId: string; message: string }
  | { kind: 'TIMEOUT'; cmdId: string; message: string }
  | { kind: 'ERROR'; cmdId: string; message: string };

const OTA_INITIAL_TIMEOUT_MS = 10_000;

function sanitizeLocalIpHost(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  // Accept valid IPv4 addresses or safe mDNS (.local) hostnames without protocol/path injection
  const isIpv4 =
    /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(
      trimmed,
    );
  const isMdnsHost = /^[a-zA-Z0-9-]{1,63}\.local$/.test(trimmed);
  if (isIpv4 || isMdnsHost) return trimmed;
  return null;
}

function validateHttpsOtaUrl(raw: string): {
  validUrl: string | null;
  error: string | null;
  binWarning: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      validUrl: null,
      error: 'URL file firmware (.bin) wajib diisi.',
      binWarning: null,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      validUrl: null,
      error: 'Format URL tidak valid. Gunakan alamat lengkap diawali https://',
      binWarning: null,
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      validUrl: null,
      error: 'Cloud OTA mewajibkan URL berprotokol HTTPS (https://...).',
      binWarning: null,
    };
  }

  let decodedPath = parsed.pathname;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    // Keep raw pathname if percent-encoding is partial
  }

  const binWarning = decodedPath.toLowerCase().endsWith('.bin')
    ? null
    : 'URL tidak berakhiran .bin — pastikan tautan mengarah langsung ke berkas binary firmware ESP32.';

  return {
    validUrl: parsed.toString(),
    error: null,
    binWarning,
  };
}

const DEVICE_STATUS_BADGE: Record<
  ConnectionStatus,
  { label: string; dot: string; cls: string }
> = {
  ONLINE: {
    label: 'Online',
    dot: 'bg-emerald-500',
    cls: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
  STALE: {
    label: 'Stale',
    dot: 'bg-amber-500',
    cls: 'border-amber-300 bg-amber-50 text-amber-700',
  },
  OFFLINE: {
    label: 'Offline',
    dot: 'bg-rose-500',
    cls: 'border-rose-300 bg-rose-50 text-rose-700',
  },
};

function DiagnosticRow({
  stepNumber,
  title,
  status,
  badgeText,
  detail,
}: {
  stepNumber: number;
  title: string;
  status: DiagnosticStageStatus;
  badgeText: string;
  detail: string;
}) {
  const icon = (() => {
    switch (status) {
      case 'PASS':
        return (
          <CheckCircle2
            className="h-4 w-4 shrink-0 text-emerald-600"
            aria-hidden="true"
          />
        );
      case 'WARN':
        return (
          <AlertTriangle
            className="h-4 w-4 shrink-0 text-amber-600"
            aria-hidden="true"
          />
        );
      case 'PENDING':
        return (
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin text-amber-600"
            aria-hidden="true"
          />
        );
      case 'FAIL':
        return (
          <AlertCircle
            className="h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
        );
      case 'IDLE':
        return (
          <Circle
            className="h-4 w-4 shrink-0 text-slate-400"
            aria-hidden="true"
          />
        );
    }
  })();

  const badgeCls = (() => {
    switch (status) {
      case 'PASS':
        return 'border-emerald-200 bg-emerald-50 text-emerald-700';
      case 'WARN':
      case 'PENDING':
        return 'border-amber-300 bg-amber-50 text-amber-800';
      case 'FAIL':
        return 'border-rose-300 bg-rose-50 text-rose-700';
      case 'IDLE':
        return 'border-slate-200 bg-white text-slate-600';
    }
  })();

  return (
    <li className="flex items-start justify-between gap-3 px-3 py-2.5">
      <div className="flex items-start gap-2.5 min-w-0">
        <span className="mt-0.5">{icon}</span>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900">
            <span className="font-mono tabular-nums text-slate-500 mr-1.5">
              {stepNumber}.
            </span>
            {title}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-600 font-mono tabular-nums break-words">
            {detail}
          </p>
        </div>
      </div>
      <span
        className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${badgeCls}`}
      >
        {badgeText}
      </span>
    </li>
  );
}

export function ConnectEspModal({
  isOpen,
  initialTab = 'firebase',
  onClose,
}: ConnectEspModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const firebaseTabRef = useRef<HTMLButtonElement | null>(null);
  const usbTabRef = useRef<HTMLButtonElement | null>(null);
  const otaTabRef = useRef<HTMLButtonElement | null>(null);
  const otaCancelRef = useRef<(() => void) | null>(null);
  const ipCopyTimerRef = useRef<number | null>(null);
  const titleId = useId();
  const firebaseTabId = useId();
  const usbTabId = useId();
  const otaTabId = useId();
  const firebasePanelId = useId();
  const usbPanelId = useId();
  const otaPanelId = useId();
  const deviceIdInputId = useId();
  const wifiSsidInputId = useId();
  const wifiPassInputId = useId();
  const wifiDeviceIdInputId = useId();
  const wifiPassWarnId = useId();
  const otaUrlInputId = useId();

  const deviceId = useTelemetryStore((s) => s.deviceId);
  const dataSourceMode = useTelemetryStore((s) => s.dataSourceMode);
  const isFirebaseReady = useTelemetryStore((s) => s.isFirebaseReady);
  const firebaseRtdbConnected = useTelemetryStore(
    (s) => s.firebaseRtdbConnected,
  );
  const connectionStatus = useTelemetryStore((s) => s.connectionStatus);
  const heartbeatAgeMs = useTelemetryStore((s) => s.heartbeatAgeMs);
  const presence = useTelemetryStore((s) => s.presence);
  const live = useTelemetryStore((s) => s.live);
  const setDeviceId = useTelemetryStore((s) => s.setDeviceId);
  const connectFirebase = useTelemetryStore((s) => s.connectFirebase);
  const connectSerialStream = useTelemetryStore((s) => s.connectSerialStream);
  const disconnectToSimulator = useTelemetryStore(
    (s) => s.disconnectToSimulator,
  );

  const serialSnap = useSyncExternalStore(
    serialAdapter.subscribe,
    serialAdapter.getSnapshot,
    serialAdapter.getSnapshot,
  );

  const [activeTab, setActiveTab] = useState<ConnectEspTabId>(initialTab);

  // Tab A — Firebase Cloud state
  const [draftDeviceId, setDraftDeviceId] = useState(deviceId);
  const [deviceIdError, setDeviceIdError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);
  const [scannedDevices, setScannedDevices] = useState<ScannedRtdbDevice[]>([]);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [pingState, setPingState] = useState<AsyncOpState>({ kind: 'IDLE' });
  const [pingElapsedMs, setPingElapsedMs] = useState(0);
  const [disconnectFeedback, setDisconnectFeedback] = useState<string | null>(
    null,
  );

  // Tab B — USB-C Web Serial state
  const [portBusy, setPortBusy] = useState(false);
  const [portFeedback, setPortFeedback] = useState<string | null>(null);
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPass, setWifiPass] = useState('');
  const [showWifiPass, setShowWifiPass] = useState(false);
  const [wifiDeviceId, setWifiDeviceId] = useState(deviceId);
  const [wifiProvState, setWifiProvState] = useState<AsyncOpState>({
    kind: 'IDLE',
  });

  // Tab C — Firmware & Jaringan (OTA) state
  const [otaUrlInput, setOtaUrlInput] = useState('');
  const [otaUrlError, setOtaUrlError] = useState<string | null>(null);
  const [otaState, setOtaState] = useState<CloudOtaState>({ kind: 'IDLE' });
  const [otaElapsedMs, setOtaElapsedMs] = useState(0);
  const [copiedIp, setCopiedIp] = useState(false);

  // Sync active tab, refresh authorized Web Serial ports, and clear transient banners on modal open
  useEffect(() => {
    if (!isOpen) return;
    const currentDeviceId = useTelemetryStore.getState().deviceId;
    setActiveTab(initialTab);
    setDraftDeviceId(currentDeviceId);
    setWifiDeviceId(currentDeviceId);
    setDeviceIdError(null);
    setDisconnectFeedback(null);
    setPortFeedback(null);
    void serialAdapter.refreshAuthorizedPorts();
  }, [isOpen, initialTab]);

  // Synchronize native <dialog> showModal() / close() with React `isOpen` prop
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  // Native `close` event + mandatory light-dismiss fallback where `closedBy` is unsupported (Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    let cleanupBackdropFallback: (() => void) | null = null;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };

      let pressedOutside = false;
      const handlePointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const handlePointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) {
          dialog.close();
        }
        pressedOutside = false;
      };

      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
      cleanupBackdropFallback = () => {
        dialog.removeEventListener('pointerdown', handlePointerDown);
        dialog.removeEventListener('pointerup', handlePointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupBackdropFallback?.();
    };
  }, [onClose]);

  // Live ms elapsed timer while ping is pending
  useEffect(() => {
    if (pingState.kind !== 'PENDING') {
      setPingElapsedMs(0);
      return;
    }
    const update = () =>
      setPingElapsedMs(Math.max(0, Date.now() - pingState.startedAtMs));
    update();
    const id = window.setInterval(update, 100);
    return () => window.clearInterval(id);
  }, [pingState]);

  // Live ms elapsed timer while Cloud OTA initial ACK is pending
  useEffect(() => {
    if (otaState.kind !== 'PENDING') {
      setOtaElapsedMs(0);
      return;
    }
    const update = () =>
      setOtaElapsedMs(Math.max(0, Date.now() - otaState.startedAtMs));
    update();
    const id = window.setInterval(update, 100);
    return () => window.clearInterval(id);
  }, [otaState]);

  // Auto-detect ESP32 reboot / new firmware version after OTA_STARTED (in case board reboots before writing CONFIRMED)
  useEffect(() => {
    if (otaState.kind !== 'OTA_STARTED' || !live) return;

    const fwChanged =
      Boolean(live.fw_version) &&
      live.fw_version !== otaState.baselineFwVersion;
    const uptimeReset =
      otaState.baselineUptimeMs !== null &&
      otaState.baselineUptimeMs > 15_000 &&
      live.uptime_ms > 0 &&
      live.uptime_ms < otaState.baselineUptimeMs - 10_000;

    if (fwChanged || uptimeReset) {
      otaCancelRef.current?.();
      otaCancelRef.current = null;
      setOtaState({
        kind: 'CONFIRMED',
        cmdId: otaState.cmdId,
        latencyMs: otaState.latencyMs,
        message: fwChanged
          ? `ESP32 kembali online dengan firmware baru (${live.fw_version}).`
          : `ESP32 terdeteksi selesai restart setelah OTA (${live.fw_version ? `firmware ${live.fw_version}` : 'online kembali'}).`,
      });
    }
  }, [otaState, live]);

  // Tear down any in-flight Cloud OTA ACK listener on unmount
  useEffect(() => {
    return () => {
      otaCancelRef.current?.();
      otaCancelRef.current = null;
      if (ipCopyTimerRef.current !== null) {
        window.clearTimeout(ipCopyTimerRef.current);
      }
    };
  }, []);

  const firebaseCfg = getFirebaseConfigStatus();
  const isFirebaseActive = dataSourceMode === 'LIVE_HARDWARE';
  const isSerialActive = dataSourceMode === 'LIVE_SERIAL';

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const order: ConnectEspTabId[] = ['firebase', 'usb', 'ota'];
    const currentIdx = order.indexOf(activeTab);
    let nextIdx: number | null = null;

    if (e.key === 'ArrowRight') {
      nextIdx = (currentIdx + 1) % order.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (currentIdx - 1 + order.length) % order.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = order.length - 1;
    }

    if (nextIdx === null) return;
    e.preventDefault();
    const nextTab = order[nextIdx] ?? 'firebase';
    setActiveTab(nextTab);

    if (nextTab === 'firebase') {
      firebaseTabRef.current?.focus();
    } else if (nextTab === 'usb') {
      usbTabRef.current?.focus();
    } else {
      otaTabRef.current?.focus();
    }
  };

  // --- Tab A Handlers ---
  const validateDraftDeviceId = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setDeviceIdError('Device ID tidak boleh kosong (contoh: wearable_01).');
      return null;
    }
    if (/[.#$[\]/\s]/.test(trimmed)) {
      setDeviceIdError(
        'Device ID tidak boleh mengandung spasi atau karakter . # $ [ ] /',
      );
      return null;
    }
    setDeviceIdError(null);
    return trimmed;
  };

  const handleConnectFirebaseSubmit = (e: FormEvent) => {
    e.preventDefault();
    setDisconnectFeedback(null);
    setPingState({ kind: 'IDLE' });

    const validId = validateDraftDeviceId(draftDeviceId);
    if (!validId) return;

    const ok = connectFirebase(validId);
    if (!ok) {
      setScanError(
        firebaseCfg.reason ??
          'Konfigurasi Firebase di .env belum lengkap. Tidak dapat menyambungkan.',
      );
    } else {
      setScanError(null);
    }
  };

  const handleScanDevices = async () => {
    setIsScanning(true);
    setScanError(null);
    setScanNotice(null);
    setDisconnectFeedback(null);

    try {
      const result = await firebaseAdapter.scanDevices([
        draftDeviceId,
        deviceId,
      ]);
      setScannedDevices(result.devices);
      setScanNotice(result.notice);
      setHasScanned(true);
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Gagal memindai daftar perangkat di RTDB /devices.',
      );
    } finally {
      setIsScanning(false);
    }
  };

  const handleSelectScannedDevice = (targetId: string) => {
    setDraftDeviceId(targetId);
    setWifiDeviceId(targetId);
    setDeviceIdError(null);
    setDisconnectFeedback(null);

    if (isFirebaseActive) {
      connectFirebase(targetId);
    } else {
      setDeviceId(targetId);
    }
  };

  const handleTestPing = async () => {
    if (!isFirebaseActive) return;
    setDisconnectFeedback(null);
    setPingState({ kind: 'PENDING', startedAtMs: Date.now() });

    try {
      const { latencyMs, ack } = await firebaseAdapter.pingDevice(
        deviceId,
        5000,
      );
      if (ack.status !== 'CONFIRMED') {
        setPingState({
          kind: 'ERROR',
          message: ack.error_msg || `ESP32 menolak ping (${ack.status})`,
        });
        return;
      }
      setPingState({
        kind: 'SUCCESS',
        latencyMs,
        message: `ACK diterima dari ${deviceId} (${ack.cmd_id})`,
      });
    } catch (err) {
      setPingState({
        kind: 'ERROR',
        message:
          err instanceof Error
            ? err.message
            : 'Timeout (>5000 ms) — tidak ada balasan ACK dari ESP32.',
      });
    }
  };

  const handleDisconnectFirebase = () => {
    setPingState({ kind: 'IDLE' });
    disconnectToSimulator();
    setDisconnectFeedback(
      'Koneksi Firebase diputus bersih (listener dilepas & socket offline). Dashboard beralih ke mode SIMULATOR.',
    );
  };

  // --- Tab B Handlers ---
  const handleSelectUsbPort = async () => {
    setPortBusy(true);
    setPortFeedback(null);
    setWifiProvState({ kind: 'IDLE' });

    try {
      const summary = await serialAdapter.requestAndOpenPort(
        DEFAULT_SERIAL_BAUD_RATE,
      );
      setPortFeedback(
        `Port terbuka: ${summary.label} pada ${summary.baudRate} baud.`,
      );
    } catch (err) {
      setPortFeedback(
        err instanceof Error ? err.message : 'Gagal membuka port USB ESP32.',
      );
    } finally {
      setPortBusy(false);
    }
  };

  const handleReconnectAuthorizedPort = async () => {
    setPortBusy(true);
    setPortFeedback(null);
    setWifiProvState({ kind: 'IDLE' });

    try {
      const summary = await serialAdapter.reconnectLastAuthorizedPort(
        DEFAULT_SERIAL_BAUD_RATE,
      );
      setPortFeedback(
        `Tersambung ulang ke port sebelumnya: ${summary.label} pada ${summary.baudRate} baud.`,
      );
    } catch (err) {
      setPortFeedback(
        err instanceof Error
          ? err.message
          : 'Gagal menyambung ulang port USB sebelumnya.',
      );
    } finally {
      setPortBusy(false);
    }
  };

  const handleCloseUsbPort = async () => {
    setPortBusy(true);
    setWifiProvState({ kind: 'IDLE' });
    try {
      if (isSerialActive) {
        disconnectToSimulator();
      } else {
        await serialAdapter.closePort();
      }
      setPortFeedback('Port USB ESP32 ditutup bersih (reader.cancel & port.close).');
    } finally {
      setPortBusy(false);
    }
  };

  const handleSendWifiConfig = async (e: FormEvent) => {
    e.preventDefault();
    const cleanSsid = wifiSsid.trim();
    const cleanDevId = wifiDeviceId.trim();

    if (!cleanSsid) {
      setWifiProvState({
        kind: 'ERROR',
        message: 'Wi-Fi SSID wajib diisi sebelum mengirim ke ESP32.',
      });
      return;
    }
    if (!cleanDevId || /[.#$[\]/\s]/.test(cleanDevId)) {
      setWifiProvState({
        kind: 'ERROR',
        message:
          'Device ID tidak valid (tanpa spasi atau karakter . # $ [ ] /).',
      });
      return;
    }

    setWifiProvState({ kind: 'PENDING', startedAtMs: Date.now() });

    try {
      const res = await serialAdapter.sendWifiConfig(
        {
          ssid: cleanSsid,
          pass: wifiPass,
          device_id: cleanDevId,
        },
        6000,
      );
      setDeviceId(cleanDevId);
      setDraftDeviceId(cleanDevId);
      setWifiProvState({
        kind: 'SUCCESS',
        latencyMs: res.latencyMs,
        message: `Konfigurasi tersimpan di ESP32 (${res.ack}) · Device ID disinkronkan ke ${cleanDevId}.`,
      });
    } catch (err) {
      setWifiProvState({
        kind: 'ERROR',
        message:
          err instanceof Error
            ? err.message
            : 'Gagal mengirim konfigurasi Wi-Fi melalui Serial.',
      });
    }
  };

  const handleActivateUsbStream = async () => {
    setPortFeedback(null);
    if (!serialAdapter.isPortOpen()) {
      setPortBusy(true);
      try {
        await serialAdapter.requestAndOpenPort(DEFAULT_SERIAL_BAUD_RATE);
      } catch (err) {
        setPortFeedback(
          err instanceof Error ? err.message : 'Gagal memilih port USB ESP32.',
        );
        setPortBusy(false);
        return;
      }
      setPortBusy(false);
    }

    const ok = connectSerialStream(wifiDeviceId.trim() || deviceId);
    if (ok) {
      setPortFeedback(
        'Mode LIVE · USB SERIAL aktif. Parsing JSON LiveTelemetry langsung ke dashboard.',
      );
    }
  };

  // --- Tab C Handlers (Firmware & Jaringan / OTA) ---
  const sanitizedIpAddr = sanitizeLocalIpHost(live?.ip_addr);
  const localOtaUrl = sanitizedIpAddr ? `http://${sanitizedIpAddr}/update` : null;
  const otaUrlCheck = otaUrlInput.trim()
    ? validateHttpsOtaUrl(otaUrlInput)
    : { validUrl: null, error: null, binWarning: null };

  const handleCopyLocalIp = async () => {
    if (!sanitizedIpAddr || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(sanitizedIpAddr);
      setCopiedIp(true);
      if (ipCopyTimerRef.current !== null) {
        window.clearTimeout(ipCopyTimerRef.current);
      }
      ipCopyTimerRef.current = window.setTimeout(() => {
        setCopiedIp(false);
        ipCopyTimerRef.current = null;
      }, 2000);
    } catch {
      // Ignore clipboard permission denials
    }
  };

  const triggerCloudOtaUpdate = (urlRaw: string) => {
    if (!isFirebaseActive) {
      setOtaState({
        kind: 'ERROR',
        cmdId: '',
        message:
          'Mode Firebase Cloud belum aktif. Sambungkan ESP32 lewat Tab Firebase Cloud terlebih dahulu.',
      });
      return;
    }

    const validation = validateHttpsOtaUrl(urlRaw);
    if (!validation.validUrl || validation.error) {
      setOtaUrlError(validation.error ?? 'URL file .bin HTTPS tidak valid.');
      return;
    }

    setOtaUrlError(null);
    otaCancelRef.current?.();
    otaCancelRef.current = null;

    const startedAtMs = Date.now();
    const currentLive = useTelemetryStore.getState().live;
    const baselineFwVersion = currentLive?.fw_version ?? null;
    const baselineUptimeMs = currentLive?.uptime_ms ?? null;

    const handle = firebaseAdapter.startOtaUpdate(
      deviceId,
      validation.validUrl,
      {
        onAck: (ack, latencyMs) => {
          if (ack.status === 'OTA_STARTED') {
            setOtaState({
              kind: 'OTA_STARTED',
              cmdId: ack.cmd_id,
              latencyMs,
              message: `ESP32 memulai unduhan & flashing firmware (${ack.cmd_id}). Memantau status CONFIRMED / restart...`,
              baselineFwVersion,
              baselineUptimeMs,
            });
            return;
          }
          if (ack.status === 'CONFIRMED') {
            otaCancelRef.current = null;
            setOtaState({
              kind: 'CONFIRMED',
              cmdId: ack.cmd_id,
              latencyMs,
              message: `Perintah OTA terkonfirmasi pada ${deviceId} (${ack.cmd_id}). Perangkat akan restart dengan firmware baru.`,
            });
            return;
          }
          otaCancelRef.current = null;
          setOtaState({
            kind: 'ERROR',
            cmdId: ack.cmd_id,
            message:
              ack.error_msg ||
              `Perintah OTA_UPDATE ditolak ESP32 (${ack.status}).`,
          });
        },
        onTimeout: (message) => {
          otaCancelRef.current = null;
          setOtaState({
            kind: 'TIMEOUT',
            cmdId: handle.cmdId,
            message,
          });
        },
        onError: (message) => {
          otaCancelRef.current = null;
          setOtaState({
            kind: 'ERROR',
            cmdId: handle.cmdId,
            message,
          });
        },
        onFollowUpElapsed: (message) => {
          otaCancelRef.current = null;
          setOtaState({
            kind: 'FOLLOW_UP_DONE',
            cmdId: handle.cmdId,
            message,
          });
        },
      },
      OTA_INITIAL_TIMEOUT_MS,
    );

    if (handle.cmdId) {
      otaCancelRef.current = handle.cancel;
      setOtaState({
        kind: 'PENDING',
        cmdId: handle.cmdId,
        startedAtMs,
      });
    }
  };

  const handleSubmitCloudOta = (e: FormEvent) => {
    e.preventDefault();
    triggerCloudOtaUpdate(otaUrlInput);
  };

  const handleCancelCloudOta = () => {
    otaCancelRef.current?.();
    otaCancelRef.current = null;
    setOtaState({ kind: 'IDLE' });
  };

  // --- Derived 3-Stage Diagnostic Checklist (Tab A) ---
  const stage1: {
    status: DiagnosticStageStatus;
    badge: string;
    detail: string;
  } = (() => {
    if (!isFirebaseReady) {
      return {
        status: 'FAIL',
        badge: 'ENV BELUM SIAP',
        detail:
          firebaseCfg.reason ??
          'Lengkapi VITE_FIREBASE_* di file .env terlebih dahulu.',
      };
    }
    if (!isFirebaseActive) {
      return {
        status: 'IDLE',
        badge: 'SIAP',
        detail: `Project ${firebaseCfg.projectId ?? 'Firebase'} terkonfigurasi · Klik "Sambungkan Firebase" untuk membuka koneksi RTDB.`,
      };
    }
    if (firebaseRtdbConnected) {
      return {
        status: 'PASS',
        badge: 'TERHUBUNG',
        detail: `RTDB .info/connected = true · Project ${firebaseCfg.projectId ?? 'Firebase'}`,
      };
    }
    return {
      status: 'PENDING',
      badge: 'MENGHUBUNGKAN',
      detail: 'Membuka socket WebSocket Firebase RTDB (.info/connected)...',
    };
  })();

  const stage2: {
    status: DiagnosticStageStatus;
    badge: string;
    detail: string;
  } = (() => {
    if (!isFirebaseActive) {
      return {
        status: 'IDLE',
        badge: 'MENUNGGU',
        detail: `Node /devices/${draftDeviceId.trim() || deviceId}/presence belum dipantau.`,
      };
    }
    if (presence.connected && connectionStatus !== 'OFFLINE') {
      return {
        status: connectionStatus === 'STALE' ? 'WARN' : 'PASS',
        badge: connectionStatus === 'STALE' ? 'STALE' : 'ONLINE',
        detail: `presence.connected = true · Last seen ${formatWibTime(presence.last_seen_ms)}`,
      };
    }
    if (presence.connected) {
      return {
        status: 'WARN',
        badge: 'HEARTBEAT LAMA',
        detail: `presence.connected = true, namun paket terakhir melewati batas offline (${formatWibTime(presence.last_seen_ms)}).`,
      };
    }
    return {
      status: 'FAIL',
      badge: 'OFFLINE',
      detail: `ESP32 offline (${presence.disconnect_reason}) · Terakhir: ${formatWibTime(presence.last_seen_ms)}`,
    };
  })();

  const stage3: {
    status: DiagnosticStageStatus;
    badge: string;
    detail: string;
  } = (() => {
    if (!isFirebaseActive) {
      return {
        status: 'IDLE',
        badge: 'MENUNGGU',
        detail: `Stream /devices/${draftDeviceId.trim() || deviceId}/live belum aktif.`,
      };
    }
    if (live && connectionStatus === 'ONLINE') {
      return {
        status: 'PASS',
        badge: 'AKTIF',
        detail: `Seq #${live.seq} · Acc ${live.acc_g.toFixed(2)}g · Pitch ${live.pitch.toFixed(1)}° · ${formatWibTime(live.ts_ms)} (${formatElapsedSeconds(heartbeatAgeMs)})`,
      };
    }
    if (live && connectionStatus === 'STALE') {
      return {
        status: 'WARN',
        badge: 'TERTUNDA',
        detail: `Paket terakhir Seq #${live.seq} tertunda ${formatElapsedSeconds(heartbeatAgeMs)} (batas stale 5s).`,
      };
    }
    if (live) {
      return {
        status: 'FAIL',
        badge: 'TERPUTUS',
        detail: `Snapshot lama Seq #${live.seq} (${formatWibTime(live.ts_ms)}) — tidak ada paket BNO055 baru >15s.`,
      };
    }
    return {
      status: 'PENDING',
      badge: 'MENUNGGU PAKET',
      detail: `Belum ada data masuk pada /devices/${deviceId}/live.`,
    };
  })();

  const recentSerialLogs = serialSnap.logs.slice(-5);

  const activeSourcePill = (() => {
    if (dataSourceMode === 'SIMULATOR') {
      return {
        label: 'SIMULATOR',
        cls: 'border-amber-300 bg-amber-50 text-amber-800',
      };
    }
    if (dataSourceMode === 'LIVE_SERIAL') {
      return {
        label: 'LIVE · USB SERIAL',
        cls:
          connectionStatus === 'ONLINE'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-sky-200 bg-sky-50 text-sky-700',
      };
    }
    return {
      label: 'LIVE · FIREBASE',
      cls:
        connectionStatus === 'ONLINE'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
          : 'border-rose-300 bg-rose-50 text-rose-700',
    };
  })();

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      className="esp-modal w-[calc(100vw-1.5rem)] max-w-2xl max-h-[calc(100dvh-2rem)] rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl overflow-hidden"
    >
      {/* Modal Header */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Cable className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                id={titleId}
                className="text-base font-bold tracking-tight text-slate-900"
              >
                Sambungkan ESP32
              </h1>
              <span
                className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${activeSourcePill.cls}`}
              >
                {activeSourcePill.label}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Connection Manager · Firebase RTDB, USB-C Web Serial &amp; OTA
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Tutup modal Sambungkan ESP32"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors duration-150 active:scale-[0.97]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Method Tabs */}
      <div className="border-b border-slate-200 bg-slate-50/80 px-5 pt-3 shrink-0">
        <div
          role="tablist"
          aria-label="Metode koneksi dan OTA ESP32"
          className="grid grid-cols-3 gap-1.5"
        >
          <button
            ref={firebaseTabRef}
            id={firebaseTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === 'firebase'}
            aria-controls={firebasePanelId}
            tabIndex={activeTab === 'firebase' ? 0 : -1}
            onClick={() => setActiveTab('firebase')}
            onKeyDown={handleTabKeyDown}
            className={`inline-flex items-center justify-center gap-1.5 rounded-t-lg border border-b-0 px-2 sm:px-3 py-2.5 text-[11px] sm:text-xs font-semibold transition-colors duration-150 min-h-[44px] ${
              activeTab === 'firebase'
                ? 'border-slate-200 bg-white text-slate-900 -mb-px'
                : 'border-transparent bg-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Cloud className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Firebase Cloud (Wi-Fi)</span>
          </button>

          <button
            ref={usbTabRef}
            id={usbTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === 'usb'}
            aria-controls={usbPanelId}
            tabIndex={activeTab === 'usb' ? 0 : -1}
            onClick={() => setActiveTab('usb')}
            onKeyDown={handleTabKeyDown}
            className={`inline-flex items-center justify-center gap-1.5 rounded-t-lg border border-b-0 px-2 sm:px-3 py-2.5 text-[11px] sm:text-xs font-semibold transition-colors duration-150 min-h-[44px] ${
              activeTab === 'usb'
                ? 'border-slate-200 bg-white text-slate-900 -mb-px'
                : 'border-transparent bg-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Usb className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">USB-C Langsung</span>
          </button>

          <button
            ref={otaTabRef}
            id={otaTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === 'ota'}
            aria-controls={otaPanelId}
            tabIndex={activeTab === 'ota' ? 0 : -1}
            onClick={() => setActiveTab('ota')}
            onKeyDown={handleTabKeyDown}
            className={`inline-flex items-center justify-center gap-1.5 rounded-t-lg border border-b-0 px-2 sm:px-3 py-2.5 text-[11px] sm:text-xs font-semibold transition-colors duration-150 min-h-[44px] ${
              activeTab === 'ota'
                ? 'border-slate-200 bg-white text-slate-900 -mb-px'
                : 'border-transparent bg-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Firmware &amp; Jaringan (OTA)</span>
          </button>
        </div>
      </div>

      {/* Scrollable Tab Panels */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {/* ================= TAB A: FIREBASE CLOUD (WI-FI) ================= */}
        <div
          id={firebasePanelId}
          role="tabpanel"
          aria-labelledby={firebaseTabId}
          hidden={activeTab !== 'firebase'}
          className="space-y-4"
        >
          {/* Section 1: Device ID + Scan Device */}
          <form
            onSubmit={handleConnectFirebaseSubmit}
            className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-end gap-2.5">
              <div className="flex-1 min-w-[200px]">
                <label
                  htmlFor={deviceIdInputId}
                  className="block text-xs font-semibold text-slate-800 mb-1"
                >
                  Device ID Aktif{' '}
                  <span className="font-normal text-slate-500">
                    (tersimpan di browser)
                  </span>
                </label>
                <input
                  id={deviceIdInputId}
                  name="device_id"
                  type="text"
                  required
                  value={draftDeviceId}
                  onChange={(e) => {
                    setDraftDeviceId(e.target.value);
                    if (deviceIdError) setDeviceIdError(null);
                  }}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="done"
                  aria-invalid={deviceIdError ? 'true' : undefined}
                  aria-describedby={
                    deviceIdError ? `${deviceIdInputId}-err` : undefined
                  }
                  placeholder="wearable_01"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums min-h-[44px]"
                />
              </div>

              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                <Wifi className="h-4 w-4" aria-hidden="true" />
                <span>
                  {isFirebaseActive
                    ? draftDeviceId.trim() !== deviceId
                      ? 'Terapkan & Sambung Ulang'
                      : 'Sambung Ulang'
                    : 'Sambungkan Firebase'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void handleScanDevices()}
                disabled={isScanning || !isFirebaseReady}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                {isScanning ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Radar className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{isScanning ? 'Memindai...' : 'Scan Device'}</span>
              </button>
            </div>

            {deviceIdError && (
              <p
                id={`${deviceIdInputId}-err`}
                role="alert"
                className="text-xs font-medium text-rose-700"
              >
                {deviceIdError}
              </p>
            )}

            {/* Scan Results List */}
            {scanError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                <AlertCircle
                  className="h-4 w-4 shrink-0 text-rose-600 mt-0.5"
                  aria-hidden="true"
                />
                <span>{scanError}</span>
              </div>
            )}

            {scanNotice && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-start gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900"
              >
                <AlertTriangle
                  className="h-4 w-4 shrink-0 text-sky-700 mt-0.5"
                  aria-hidden="true"
                />
                <span>{scanNotice}</span>
              </div>
            )}

            {isScanning && (
              <div
                className="space-y-1.5 pt-1"
                aria-label="Memuat daftar perangkat RTDB"
              >
                <div className="h-11 rounded-md bg-slate-200/70 animate-pulse" />
                <div className="h-11 rounded-md bg-slate-200/50 animate-pulse" />
              </div>
            )}

            {!isScanning && hasScanned && scannedDevices.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                  <span>Perangkat ditemukan di RTDB /devices</span>
                  <span className="font-mono tabular-nums">
                    {scannedDevices.length} unit
                  </span>
                </div>
                <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white overflow-hidden">
                  {scannedDevices.map((dev) => {
                    const st = DEVICE_STATUS_BADGE[dev.status];
                    const isSelected = dev.device_id === draftDeviceId.trim();
                    return (
                      <li
                        key={dev.device_id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-900">
                              {dev.device_id}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${st.cls}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${st.dot}`}
                                aria-hidden="true"
                              />
                              {st.label}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                            {dev.last_seen_ms
                              ? `Terakhir: ${formatWibTime(dev.last_seen_ms)}`
                              : 'Belum ada timestamp'}
                            {dev.batt_pct !== null
                              ? ` · Batt ${dev.batt_pct}%`
                              : ''}
                            {dev.wifi_rssi !== null
                              ? ` · ${dev.wifi_rssi} dBm`
                              : ''}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleSelectScannedDevice(dev.device_id)}
                          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] min-h-[36px] ${
                            isSelected
                              ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          {isSelected ? 'Terpilih' : 'Pilih'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {!isScanning && hasScanned && scannedDevices.length === 0 && !scanError && (
              <p className="text-xs text-slate-500">
                Tidak ada perangkat aktif ditemukan pada path RTDB tersebut.
              </p>
            )}
          </form>

          {/* Section 2: Real-Time 3-Stage Diagnostic Checklist */}
          <section
            aria-label="Checklist diagnostik koneksi Firebase ESP32"
            className="rounded-lg border border-slate-200 bg-white overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-xs font-semibold text-slate-900">
                  Diagnostik Real-Time (3 Tahap)
                </h2>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                Target: {deviceId}
              </span>
            </div>

            <ol className="divide-y divide-slate-200">
              <DiagnosticRow
                stepNumber={1}
                title="Koneksi Firebase"
                status={stage1.status}
                badgeText={stage1.badge}
                detail={stage1.detail}
              />
              <DiagnosticRow
                stepNumber={2}
                title="Presence / Heartbeat ESP32"
                status={stage2.status}
                badgeText={stage2.badge}
                detail={stage2.detail}
              />
              <DiagnosticRow
                stepNumber={3}
                title="Paket BNO055 Masuk"
                status={stage3.status}
                badgeText={stage3.badge}
                detail={stage3.detail}
              />
            </ol>
          </section>

          {/* Section 3: Test Ping ESP32 & Putuskan */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => void handleTestPing()}
                disabled={!isFirebaseActive || pingState.kind === 'PENDING'}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                {pingState.kind === 'PENDING' ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span className="font-mono tabular-nums">
                      Ping... ({(pingElapsedMs / 1000).toFixed(1)}s)
                    </span>
                  </>
                ) : (
                  <>
                    <Activity className="h-4 w-4" aria-hidden="true" />
                    <span>Test Ping ESP32</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDisconnectFirebase}
                disabled={!isFirebaseActive}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                <PowerOff className="h-4 w-4" aria-hidden="true" />
                <span>Putuskan</span>
              </button>
            </div>

            {!isFirebaseActive && !disconnectFeedback && (
              <p className="text-[11px] text-slate-500">
                Aktifkan koneksi Firebase terlebih dahulu untuk menjalankan{' '}
                <span className="font-semibold text-slate-700">
                  Test Ping ESP32
                </span>{' '}
                (mengukur latensi ACK downlink dalam ms).
              </p>
            )}

            {pingState.kind === 'SUCCESS' && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckCircle2
                    className="h-4 w-4 text-emerald-600"
                    aria-hidden="true"
                  />
                  {pingState.message}
                </span>
                <span className="rounded border border-emerald-300 bg-white px-2 py-0.5 font-mono text-xs font-bold text-emerald-800 tabular-nums">
                  {pingState.latencyMs} ms
                </span>
              </div>
            )}

            {pingState.kind === 'ERROR' && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                <AlertCircle
                  className="h-4 w-4 shrink-0 text-rose-600 mt-0.5"
                  aria-hidden="true"
                />
                <span>{pingState.message}</span>
              </div>
            )}

            {disconnectFeedback && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
              >
                {disconnectFeedback}
              </div>
            )}
          </div>
        </div>

        {/* ================= TAB B: USB-C LANGSUNG (WEB SERIAL) ================= */}
        <div
          id={usbPanelId}
          role="tabpanel"
          aria-labelledby={usbTabId}
          hidden={activeTab !== 'usb'}
          className="space-y-4"
        >
          {/* Friendly unsupported browser banner */}
          {!serialSnap.supported && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950"
            >
              <AlertTriangle
                className="h-4 w-4 shrink-0 text-amber-700 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-semibold">
                  Browser ini belum mendukung Web Serial API
                </p>
                <p className="text-amber-900 leading-relaxed">
                  Koneksi USB-C langsung memerlukan browser desktop{' '}
                  <span className="font-semibold">Google Chrome</span> atau{' '}
                  <span className="font-semibold">Microsoft Edge</span> (v89+)
                  pada koneksi HTTPS atau <code className="font-mono">localhost</code>.
                  Untuk browser lain (Firefox/Safari/Mobile), gunakan tab{' '}
                  <span className="font-semibold">Firebase Cloud (Wi-Fi)</span>.
                </p>
              </div>
            </div>
          )}

          {/* Section 1: USB Port Selection (115200 baud) */}
          <section className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-900">
                    Port USB Serial ESP32
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                      serialSnap.isPortOpen
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        serialSnap.isPortOpen ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                      aria-hidden="true"
                    />
                    {serialSnap.isPortOpen
                      ? `${serialSnap.baudRate} baud`
                      : 'TERPUTUS'}
                  </span>
                </div>
                <p className="mt-0.5 font-mono text-[11px] text-slate-600 tabular-nums">
                  {serialSnap.isPortOpen && serialSnap.portSummary
                    ? `${serialSnap.portSummary.label} · ${serialSnap.packetsReceived} paket terbaca`
                    : 'Baudrate 115200 · Pastikan Arduino Serial Monitor sudah ditutup'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!serialSnap.isPortOpen && serialSnap.authorizedPortsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleReconnectAuthorizedPort()}
                    disabled={!serialSnap.supported || portBusy}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sambung Ulang Port</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleSelectUsbPort()}
                  disabled={!serialSnap.supported || portBusy}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                >
                  {portBusy ? (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Usb className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {serialSnap.isPortOpen
                      ? 'Ganti Port USB'
                      : 'Pilih Port USB ESP32'}
                  </span>
                </button>

                {serialSnap.isPortOpen && (
                  <button
                    type="button"
                    onClick={() => void handleCloseUsbPort()}
                    disabled={portBusy}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                  >
                    <Unplug className="h-4 w-4" aria-hidden="true" />
                    <span>Putuskan USB</span>
                  </button>
                )}
              </div>
            </div>

            {(portFeedback || serialSnap.lastError) && (
              <div
                role="status"
                aria-live="polite"
                className={`rounded-md border px-3 py-2 text-xs ${
                  serialSnap.lastError && !serialSnap.isPortOpen
                    ? 'border-rose-300 bg-rose-50 text-rose-800'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                {portFeedback ?? serialSnap.lastError}
              </div>
            )}
          </section>

          {/* Section 2: Wi-Fi Provisioning Form via Serial */}
          <form
            onSubmit={(e) => void handleSendWifiConfig(e)}
            className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Wifi className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-xs font-semibold text-slate-900">
                  Wi-Fi Provisioning ke ESP32
                </h2>
              </div>
              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-600">
                CMD: SET_WIFI
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor={wifiSsidInputId}
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Wi-Fi SSID <span aria-hidden="true" className="text-rose-600">*</span>
                </label>
                <input
                  id={wifiSsidInputId}
                  name="wifi_ssid"
                  type="text"
                  required
                  value={wifiSsid}
                  onChange={(e) => setWifiSsid(e.target.value)}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  placeholder="Nama Hotspot / Lab"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 min-h-[44px]"
                />
              </div>

              <div>
                <label
                  htmlFor={wifiPassInputId}
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Password Wi-Fi
                </label>
                <div className="relative">
                  <input
                    id={wifiPassInputId}
                    name="wifi_pass"
                    type={showWifiPass ? 'text' : 'password'}
                    value={wifiPass}
                    onChange={(e) => setWifiPass(e.target.value)}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="next"
                    placeholder="Kosongkan jika open"
                    className="w-full rounded-lg border border-slate-300 bg-white pl-3 pr-10 py-2 text-sm text-slate-900 min-h-[44px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowWifiPass((prev) => !prev)}
                    aria-pressed={showWifiPass}
                    aria-label={
                      showWifiPass
                        ? 'Sembunyikan password Wi-Fi'
                        : 'Tampilkan password Wi-Fi'
                    }
                    aria-describedby={wifiPassWarnId}
                    className="absolute inset-y-0 right-1 my-auto inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                  >
                    {showWifiPass ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                  <span id={wifiPassWarnId} className="visually-hidden">
                    Menampilkan password Wi-Fi dalam teks biasa di layar.
                  </span>
                </div>
              </div>

              <div>
                <label
                  htmlFor={wifiDeviceIdInputId}
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Device ID <span aria-hidden="true" className="text-rose-600">*</span>
                </label>
                <input
                  id={wifiDeviceIdInputId}
                  name="wifi_device_id"
                  type="text"
                  required
                  value={wifiDeviceId}
                  onChange={(e) => setWifiDeviceId(e.target.value)}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="done"
                  placeholder="wearable_01"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums min-h-[44px]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-[11px] text-slate-500">
                Format: {'{"cmd":"SET_WIFI",...}'} → menunggu{' '}
                {'{"ack":"WIFI_SAVED"}'}
              </p>

              <button
                type="submit"
                disabled={
                  !serialSnap.isPortOpen || wifiProvState.kind === 'PENDING'
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                {wifiProvState.kind === 'PENDING' ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Menunggu WIFI_SAVED...</span>
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>Kirim Konfigurasi ke ESP32</span>
                  </>
                )}
              </button>
            </div>

            {wifiProvState.kind === 'SUCCESS' && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckCircle2
                    className="h-4 w-4 shrink-0 text-emerald-600"
                    aria-hidden="true"
                  />
                  {wifiProvState.message}
                </span>
                {wifiProvState.latencyMs !== undefined && (
                  <span className="font-mono font-bold tabular-nums">
                    {wifiProvState.latencyMs} ms
                  </span>
                )}
              </div>
            )}

            {wifiProvState.kind === 'ERROR' && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                <AlertCircle
                  className="h-4 w-4 shrink-0 text-rose-600 mt-0.5"
                  aria-hidden="true"
                />
                <span>{wifiProvState.message}</span>
              </div>
            )}

            {/* Mini Serial Log (Last 5 lines) */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                  <Terminal className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  Log Serial Mini (5 baris terakhir)
                </span>
                {recentSerialLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => serialAdapter.clearLogs()}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    Bersihkan
                  </button>
                )}
              </div>
              <div
                className="p-2.5 font-mono text-[11px] leading-relaxed tabular-nums min-h-[96px] space-y-1"
                aria-live="polite"
              >
                {recentSerialLogs.length === 0 ? (
                  <p className="text-slate-400">
                    Belum ada baris serial masuk/keluar. Pilih port USB ESP32 untuk mulai memantau.
                  </p>
                ) : (
                  recentSerialLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-baseline gap-2 text-slate-800 break-all"
                    >
                      <span className="shrink-0 text-[10px] text-slate-400">
                        {formatWibTime(entry.ts_ms).replace(' WIB', '')}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1 py-0.5 text-[10px] font-bold ${
                          entry.direction === 'TX'
                            ? 'bg-sky-100 text-sky-800'
                            : entry.direction === 'RX'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {entry.direction}
                      </span>
                      <span className="text-slate-700">{entry.text}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </form>

          {/* Section 3: Fallback Direct USB Telemetry Stream */}
          <section className="rounded-lg border border-sky-200 bg-sky-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold text-sky-950">
                    Mode Fallback Demo — Stream USB Langsung
                  </h2>
                  {isSerialActive && (
                    <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700">
                      AKTIF
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-sky-900/80 leading-relaxed">
                  Membaca baris JSON <code className="font-mono font-semibold">LiveTelemetry</code>{' '}
                  (kontrak <code className="font-mono">FIREBASE_SCHEMA.json</code>) langsung dari USB
                  ke dashboard serta mengirim perintah downlink tanpa membutuhkan Wi-Fi atau Firebase.
                </p>
              </div>

              {isSerialActive ? (
                <button
                  type="button"
                  onClick={() => void handleCloseUsbPort()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                >
                  <PowerOff className="h-4 w-4" aria-hidden="true" />
                  <span>Hentikan Stream USB</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleActivateUsbStream()}
                  disabled={!serialSnap.supported || portBusy}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                >
                  <Usb className="h-4 w-4" aria-hidden="true" />
                  <span>Gunakan Stream USB Langsung</span>
                </button>
              )}
            </div>
          </section>
        </div>

        {/* ================= TAB C: FIRMWARE & JARINGAN (OTA) ================= */}
        <div
          id={otaPanelId}
          role="tabpanel"
          aria-labelledby={otaTabId}
          hidden={activeTab !== 'ota'}
          className="space-y-4"
        >
          {/* Live Telemetry Info Strip: fw_version, ip_addr, Wi-Fi/RSSI */}
          <section
            aria-label="Informasi live firmware dan jaringan perangkat"
            className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
          >
            {/* Versi Firmware */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-1.5 text-[11px] font-medium text-slate-500">
                <span>Versi Firmware</span>
                <Cpu className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums truncate">
                {live?.fw_version ?? '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 font-mono">
                {live?.fw_version
                  ? `Key: fw_version · ${deviceId}`
                  : dataSourceMode === 'SIMULATOR'
                    ? 'Simulator Mode (opsional)'
                    : 'Menunggu field fw_version'}
              </div>
            </div>

            {/* Alamat IP Lokal */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-1.5 text-[11px] font-medium text-slate-500">
                <span>Alamat IP Lokal</span>
                <Globe className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              </div>
              <div className="mt-1 flex items-center justify-between gap-1.5">
                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums truncate">
                  {live?.ip_addr ?? '—'}
                </span>
                {sanitizedIpAddr && (
                  <button
                    type="button"
                    onClick={() => void handleCopyLocalIp()}
                    aria-label="Salin alamat IP lokal ESP32"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors duration-150"
                  >
                    {copiedIp ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 font-mono">
                {sanitizedIpAddr
                  ? 'Siap untuk OTA Lokal'
                  : live?.ip_addr
                    ? 'Format IP tidak valid'
                    : 'Menunggu field ip_addr'}
              </div>
            </div>

            {/* Status Wi-Fi / RSSI */}
            {(() => {
              const hasLiveWifi =
                live !== null &&
                connectionStatus !== 'OFFLINE' &&
                live.wifi_rssi !== 0;
              const rssiVal = hasLiveWifi ? live.wifi_rssi : null;
              const signalMeta = (() => {
                if (rssiVal === null) {
                  return {
                    label:
                      dataSourceMode === 'LIVE_SERIAL'
                        ? 'USB Serial (Tanpa Wi-Fi)'
                        : connectionStatus === 'OFFLINE'
                          ? 'Offline'
                          : 'Tidak ada RSSI',
                    cls: 'text-slate-600',
                    dot: 'bg-slate-400',
                  };
                }
                if (rssiVal >= -67) {
                  return {
                    label: 'Terhubung · Sinyal Kuat',
                    cls: 'text-emerald-700',
                    dot: 'bg-emerald-500',
                  };
                }
                if (rssiVal >= -80) {
                  return {
                    label: 'Terhubung · Sinyal Sedang',
                    cls: 'text-amber-700',
                    dot: 'bg-amber-500',
                  };
                }
                return {
                  label: 'Terhubung · Sinyal Lemah',
                  cls: 'text-rose-700',
                  dot: 'bg-rose-500',
                };
              })();

              return (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex items-center justify-between gap-1.5 text-[11px] font-medium text-slate-500">
                    <span>Status Wi-Fi / RSSI</span>
                    {rssiVal !== null ? (
                      <Wifi className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <WifiOff className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    )}
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {rssiVal !== null ? `${rssiVal} dBm` : '— dBm'}
                  </div>
                  <div
                    className={`mt-0.5 flex items-center gap-1.5 text-[11px] font-medium ${signalMeta.cls}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${signalMeta.dot}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{signalMeta.label}</span>
                  </div>
                </div>
              );
            })()}
          </section>

          {/* Opsi 1 — OTA Lokal (Satu Wi-Fi) */}
          <section className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-xs font-semibold text-slate-900">
                  Opsi 1 — OTA Lokal (Satu Wi-Fi)
                </h2>
              </div>
              <span className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-700">
                LAN HTTP /update
              </span>
            </div>

            <div className="rounded-md border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-700 space-y-1.5">
              <p className="leading-relaxed">
                <span className="font-semibold text-slate-900">Petunjuk singkat:</span>{' '}
                Aktifkan{' '}
                <span className="font-semibold text-slate-900">
                  Menu Setting → Update Firmware
                </span>{' '}
                di layar alat ESP32 terlebih dahulu (pastikan laptop/HP di jaringan Wi-Fi
                yang sama), lalu unggah berkas{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] font-semibold text-slate-900">
                  firmware.bin
                </code>{' '}
                dari folder{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800">
                  .pio/build/esp32dev/
                </code>
                .
              </p>
              <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                Endpoint:{' '}
                <span className="font-semibold text-slate-800">
                  {localOtaUrl ?? 'http://<ip_addr>/update'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {localOtaUrl ? (
                <a
                  href={localOtaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  <span>Buka Halaman Upload .bin ESP32</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white opacity-50 cursor-not-allowed min-h-[44px]"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  <span>Buka Halaman Upload .bin ESP32</span>
                </button>
              )}

              {!localOtaUrl && (
                <span className="text-[11px] text-slate-500">
                  Menunggu alamat <code className="font-mono">ip_addr</code> live dari ESP32.
                </span>
              )}
            </div>
          </section>

          {/* Opsi 2 — Cloud OTA (Jarak Jauh via Firebase) */}
          <form
            onSubmit={handleSubmitCloudOta}
            className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Cloud className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-xs font-semibold text-slate-900">
                  Opsi 2 — Cloud OTA (Jarak Jauh via Firebase)
                </h2>
              </div>
              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                CMD: OTA_UPDATE
              </span>
            </div>

            <div>
              <label
                htmlFor={otaUrlInputId}
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                URL File Firmware <code className="font-mono">.bin</code> (HTTPS){' '}
                <span aria-hidden="true" className="text-rose-600">
                  *
                </span>
              </label>
              <input
                id={otaUrlInputId}
                name="ota_url"
                type="url"
                required
                value={otaUrlInput}
                onChange={(e) => {
                  setOtaUrlInput(e.target.value);
                  if (otaUrlError) setOtaUrlError(null);
                }}
                onBlur={() => {
                  if (!otaUrlInput.trim()) {
                    setOtaUrlError(null);
                    return;
                  }
                  const res = validateHttpsOtaUrl(otaUrlInput);
                  setOtaUrlError(res.error);
                }}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                aria-invalid={otaUrlError ? 'true' : undefined}
                aria-describedby={
                  otaUrlError ? `${otaUrlInputId}-err` : `${otaUrlInputId}-help`
                }
                placeholder="https://firebasestorage.googleapis.com/.../firmware.bin"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs sm:text-sm text-slate-900 min-h-[44px]"
              />
              <p
                id={`${otaUrlInputId}-help`}
                className="mt-1 font-mono text-[11px] text-slate-500"
              >
                Path RTDB: /devices/{deviceId}/commands → ACK /devices/{deviceId}/ack
              </p>
              {otaUrlError && (
                <p
                  id={`${otaUrlInputId}-err`}
                  role="alert"
                  className="mt-1 text-xs font-medium text-rose-700"
                >
                  {otaUrlError}
                </p>
              )}
              {!otaUrlError && otaUrlCheck.binWarning && (
                <p className="mt-1 text-[11px] text-amber-700">
                  {otaUrlCheck.binWarning}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="submit"
                disabled={
                  !isFirebaseActive ||
                  otaState.kind === 'PENDING' ||
                  otaState.kind === 'OTA_STARTED'
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                {otaState.kind === 'PENDING' ||
                otaState.kind === 'OTA_STARTED' ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span className="font-mono tabular-nums">
                      {otaState.kind === 'OTA_STARTED'
                        ? 'OTA Berjalan...'
                        : `Mengirim... (${(otaElapsedMs / 1000).toFixed(1)}s)`}
                    </span>
                  </>
                ) : (
                  <>
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    <span>Kirim Perintah Update OTA</span>
                  </>
                )}
              </button>

              {(otaState.kind === 'PENDING' ||
                otaState.kind === 'OTA_STARTED') && (
                <button
                  type="button"
                  onClick={handleCancelCloudOta}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors duration-150 min-h-[40px]"
                >
                  Hentikan Pantauan
                </button>
              )}

              {!isFirebaseActive && (
                <button
                  type="button"
                  onClick={() => setActiveTab('firebase')}
                  className="text-xs font-semibold text-sky-700 hover:text-sky-900 underline underline-offset-2"
                >
                  Aktifkan Firebase Cloud dulu →
                </button>
              )}
            </div>

            {/* Cloud OTA ACK Status Monitor (PENDING / OTA_STARTED / CONFIRMED / TIMEOUT / ERROR) */}
            {otaState.kind === 'PENDING' && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin shrink-0"
                    aria-hidden="true"
                  />
                  Menunggu ACK <code className="font-mono font-semibold">OTA_STARTED</code> /{' '}
                  <code className="font-mono font-semibold">CONFIRMED</code>...
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {(otaElapsedMs / 1000).toFixed(1)}s /{' '}
                  {(OTA_INITIAL_TIMEOUT_MS / 1000).toFixed(1)}s
                </span>
              </div>
            )}

            {otaState.kind === 'OTA_STARTED' && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900"
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin shrink-0 text-sky-700"
                    aria-hidden="true"
                  />
                  <span>{otaState.message}</span>
                </span>
                <span className="rounded border border-sky-300 bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-sky-800 tabular-nums">
                  OTA_STARTED · {otaState.latencyMs} ms
                </span>
              </div>
            )}

            {otaState.kind === 'CONFIRMED' && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckCircle2
                    className="h-4 w-4 shrink-0 text-emerald-600"
                    aria-hidden="true"
                  />
                  <span>{otaState.message}</span>
                </span>
                <span className="rounded border border-emerald-300 bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800 tabular-nums">
                  CONFIRMED · {otaState.latencyMs} ms
                </span>
              </div>
            )}

            {otaState.kind === 'FOLLOW_UP_DONE' && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-start gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900"
              >
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-sky-700 mt-0.5"
                  aria-hidden="true"
                />
                <span>{otaState.message}</span>
              </div>
            )}

            {(otaState.kind === 'TIMEOUT' || otaState.kind === 'ERROR') && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                <div className="flex items-start gap-1.5 min-w-0">
                  <AlertCircle
                    className="h-4 w-4 shrink-0 text-rose-600 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <span className="inline-block mr-1.5 rounded border border-rose-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-700">
                      {otaState.kind}
                    </span>
                    <span className="font-medium">{otaState.message}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => triggerCloudOtaUpdate(otaUrlInput)}
                  disabled={!isFirebaseActive}
                  className="inline-flex items-center gap-1 rounded border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[32px]"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Coba Lagi
                </button>
              </div>
            )}
          </form>
        </div>
      </div>
    </dialog>
  );
}
