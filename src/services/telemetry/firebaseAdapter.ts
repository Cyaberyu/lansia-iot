import {
  get,
  goOffline,
  goOnline,
  limitToLast,
  onChildAdded,
  onDisconnect,
  onValue,
  orderByChild,
  query as rtdbQuery,
  ref,
  serverTimestamp,
  set,
  update,
  type Database,
  type DatabaseReference,
  type DataSnapshot,
} from 'firebase/database';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query as fsQuery,
  setDoc,
  where,
  type DocumentData,
} from 'firebase/firestore';
import type {
  AckStatus,
  AiLabel,
  AnomalyEventType,
  AnomalyLog,
  CalibrationLevel,
  CommandAck,
  CommandType,
  ConnectionStatus,
  DeviceCommand,
  DeviceConfig,
  DeviceState,
  EmergencyContactChannel,
  HardwareButton,
  HistoryEntry,
  LiveTelemetry,
  PresenceState,
  QosBenchmarkResult,
  QosScenarioId,
} from '../../types/telemetry';
import { clamp, eulerToQuaternion, roundTo } from '../../utils/math';
import {
  getFirebaseConfigStatus,
  getFirebaseServices,
} from '../firebase/firebaseApp';
import type {
  SharedRtdbConfigSnapshot,
  TelemetryAdapter,
  TelemetryAdapterCallbacks,
} from './types';

export interface ScannedRtdbDevice {
  device_id: string;
  connected: boolean;
  status: ConnectionStatus;
  last_seen_ms: number | null;
  batt_pct: number | null;
  wifi_rssi: number | null;
  device_state: DeviceState | null;
}

export interface DeviceScanResult {
  devices: ScannedRtdbDevice[];
  partialFallback: boolean;
  notice: string | null;
}

const HISTORY_LIMIT_LAST = 60;
const ANOMALY_LOGS_MAX_LIMIT = 100;
const QOS_BENCHMARKS_MAX_LIMIT = 30;
const DEFAULT_ACK_TIMEOUT_MS = 5000;
const ANOMALY_DEDUP_WINDOW_MS = 10_000;
const MAX_DEDUP_CACHE_SIZE = 300;

const VALID_DEVICE_STATES = new Set<DeviceState>([
  'MONITORING',
  'PRE_ALARM_15S',
  'FALL_ALERT',
  'SOS_MANUAL',
  'CANCELLED',
]);

const VALID_BUTTONS = new Set<HardwareButton>([
  'NONE',
  'UP',
  'DOWN',
  'BACK',
  'OK',
  'START',
]);

const VALID_COMMAND_TYPES = new Set<CommandType>([
  'FIND_ME_BUZZER',
  'ACK_RESET_ALERT',
  'SET_THRESHOLD',
  'SET_THEME',
  'PING',
  'OTA_UPDATE',
  'CALIBRATE_POSTURE',
  'SET_TEST_MODE',
  'REBOOT_DEVICE',
]);

const VALID_ACK_STATUSES = new Set<AckStatus>([
  'CONFIRMED',
  'OTA_STARTED',
  'REJECTED',
  'ERROR',
]);

const VALID_AI_LABELS = new Set<AiLabel>([
  'NORMAL',
  'FALSE_ALARM',
  'FALL',
  'SOS_MANUAL',
]);

const VALID_EVENT_TYPES = new Set<AnomalyEventType>([
  'FALL_ALERT',
  'SOS_MANUAL',
  'FALSE_ALARM',
  'CANCELLED',
  'EEPROM_SYNC',
]);

const VALID_CONTACT_CHANNELS = new Set<EmergencyContactChannel>([
  'ask',
  'whatsapp',
  'telegram',
  'phone',
]);

const VALID_QOS_SCENARIOS = new Set<QosScenarioId>([
  'A_DEKAT_STABIL',
  'B_JAUH_TEMBOK',
  'C_INTERVAL_CEPAT',
]);

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asCalibrationLevel(value: unknown): CalibrationLevel {
  const n = Math.round(asFiniteNumber(value, 0));
  if (n <= 0) return 0;
  if (n === 1) return 1;
  if (n === 2) return 2;
  return 3;
}

function asDeviceState(value: unknown): DeviceState {
  return typeof value === 'string' &&
    VALID_DEVICE_STATES.has(value as DeviceState)
    ? (value as DeviceState)
    : 'MONITORING';
}

function asHardwareButton(value: unknown): HardwareButton {
  return typeof value === 'string' && VALID_BUTTONS.has(value as HardwareButton)
    ? (value as HardwareButton)
    : 'NONE';
}

function asAiLabel(value: unknown): AiLabel {
  return typeof value === 'string' && VALID_AI_LABELS.has(value as AiLabel)
    ? (value as AiLabel)
    : 'NORMAL';
}

function asEventType(value: unknown): AnomalyEventType {
  return typeof value === 'string' &&
    VALID_EVENT_TYPES.has(value as AnomalyEventType)
    ? (value as AnomalyEventType)
    : 'FALL_ALERT';
}

function asQosScenario(value: unknown): QosScenarioId {
  return typeof value === 'string' &&
    VALID_QOS_SCENARIOS.has(value as QosScenarioId)
    ? (value as QosScenarioId)
    : 'A_DEKAT_STABIL';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function generateSessionId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `web_${Date.now()}_${randomPart}`;
}

function parseLiveTelemetry(raw: unknown): LiveTelemetry | null {
  if (!isRecord(raw)) return null;

  const pitch = roundTo(asFiniteNumber(raw.pitch, 0), 1);
  const roll = roundTo(asFiniteNumber(raw.roll, 0), 1);
  const yaw = roundTo(asFiniteNumber(raw.yaw, 0), 1);
  const accG = roundTo(asFiniteNumber(raw.acc_g, 1.0), 2);
  const linearAccG = roundTo(
    asFiniteNumber(raw.linear_acc_g, Math.max(0, Math.abs(accG - 1.0))),
    2,
  );

  const hasQuaternion =
    typeof raw.qw === 'number' &&
    typeof raw.qx === 'number' &&
    typeof raw.qy === 'number' &&
    typeof raw.qz === 'number' &&
    Number.isFinite(raw.qw) &&
    Number.isFinite(raw.qx) &&
    Number.isFinite(raw.qy) &&
    Number.isFinite(raw.qz);

  const quat = hasQuaternion
    ? {
        qw: raw.qw as number,
        qx: raw.qx as number,
        qy: raw.qy as number,
        qz: raw.qz as number,
      }
    : eulerToQuaternion(pitch, roll, yaw);

  const tsMs = asFiniteNumber(raw.ts_ms, Date.now());
  const fwVersion =
    typeof raw.fw_version === 'string' && raw.fw_version.trim().length > 0
      ? raw.fw_version.trim()
      : undefined;
  const ipAddr =
    typeof raw.ip_addr === 'string' && raw.ip_addr.trim().length > 0
      ? raw.ip_addr.trim()
      : undefined;

  return {
    seq: Math.max(0, Math.round(asFiniteNumber(raw.seq, 0))),
    ts_ms: tsMs > 0 ? tsMs : Date.now(),
    uptime_ms: Math.max(0, Math.round(asFiniteNumber(raw.uptime_ms, 0))),
    device_state: asDeviceState(raw.device_state),
    sensor_type: 'BNO055',
    acc_g: accG,
    linear_acc_g: linearAccG,
    pitch,
    roll,
    yaw,
    qw: quat.qw,
    qx: quat.qx,
    qy: quat.qy,
    qz: quat.qz,
    calib_sys: asCalibrationLevel(raw.calib_sys),
    calib_gyro: asCalibrationLevel(raw.calib_gyro),
    calib_accel: asCalibrationLevel(raw.calib_accel),
    calib_mag: asCalibrationLevel(raw.calib_mag),
    batt_pct: clamp(Math.round(asFiniteNumber(raw.batt_pct, 0)), 0, 100),
    batt_v: roundTo(asFiniteNumber(raw.batt_v, 0), 2),
    wifi_rssi: Math.round(asFiniteNumber(raw.wifi_rssi, -99)),
    buzzer_on: asBoolean(raw.buzzer_on, false),
    countdown_rem_s: Math.max(
      0,
      Math.round(asFiniteNumber(raw.countdown_rem_s, 0)),
    ),
    last_button: asHardwareButton(raw.last_button),
    offline_pending_count: Math.max(
      0,
      Math.round(asFiniteNumber(raw.offline_pending_count, 0)),
    ),
    ...(fwVersion !== undefined ? { fw_version: fwVersion } : {}),
    ...(ipAddr !== undefined ? { ip_addr: ipAddr } : {}),
    ...(typeof raw.test_mode === 'boolean' ? { test_mode: raw.test_mode } : {}),
    ...(typeof raw.posture_calibrated === 'boolean'
      ? { posture_calibrated: raw.posture_calibrated }
      : {}),
  };
}

function parsePresence(raw: unknown): PresenceState {
  if (!isRecord(raw)) {
    return {
      connected: false,
      last_seen_ms: Date.now(),
      disconnect_reason: 'no_presence_data',
    };
  }
  const rawLastSeen = asFiniteNumber(raw.last_seen_ms, 0);
  return {
    connected: asBoolean(raw.connected, false),
    last_seen_ms: rawLastSeen > 0 ? rawLastSeen : Date.now(),
    disconnect_reason: asString(raw.disconnect_reason, 'none'),
  };
}

function parseHistoryEntry(
  id: string | null,
  raw: unknown,
): HistoryEntry | null {
  if (!isRecord(raw)) return null;
  const accG = roundTo(asFiniteNumber(raw.acc_g, 1.0), 2);
  return {
    ...(id ? { id } : {}),
    seq: Math.max(0, Math.round(asFiniteNumber(raw.seq, 0))),
    ts_ms: asFiniteNumber(raw.ts_ms, Date.now()),
    device_state: asDeviceState(raw.device_state),
    acc_g: accG,
    linear_acc_g: roundTo(
      asFiniteNumber(raw.linear_acc_g, Math.max(0, Math.abs(accG - 1.0))),
      2,
    ),
    pitch: roundTo(asFiniteNumber(raw.pitch, 0), 1),
    roll: roundTo(asFiniteNumber(raw.roll, 0), 1),
    yaw: roundTo(asFiniteNumber(raw.yaw, 0), 1),
    batt_pct: clamp(Math.round(asFiniteNumber(raw.batt_pct, 0)), 0, 100),
    wifi_rssi: Math.round(asFiniteNumber(raw.wifi_rssi, -99)),
    offline_sync: asBoolean(raw.offline_sync, false),
  };
}

function parseCommandAck(
  expectedCmdId: string,
  expectedType: CommandType,
  raw: unknown,
): CommandAck | null {
  if (!isRecord(raw)) return null;
  const status = raw.status;
  if (typeof status !== 'string' || !VALID_ACK_STATUSES.has(status as AckStatus)) {
    return null;
  }
  const cmdId = asString(raw.cmd_id, expectedCmdId);
  if (cmdId !== expectedCmdId) return null;

  const rawType = raw.type;
  const type: CommandType =
    typeof rawType === 'string' &&
    VALID_COMMAND_TYPES.has(rawType as CommandType)
      ? (rawType as CommandType)
      : expectedType;

  return {
    cmd_id: cmdId,
    type,
    status: status as AckStatus,
    applied_ts_ms: asFiniteNumber(raw.applied_ts_ms, Date.now()),
    eeprom_saved: asBoolean(raw.eeprom_saved, false),
    error_msg: asString(raw.error_msg, ''),
  };
}

function parseDeviceConfig(
  deviceId: string,
  data: DocumentData,
): DeviceConfig {
  return {
    device_id: asString(data.device_id, deviceId),
    device_name: asString(data.device_name, `LanSia IoT (${deviceId})`),
    acc_threshold_g: roundTo(
      clamp(asFiniteNumber(data.acc_threshold_g, 2.5), 1.2, 6.0),
      2,
    ),
    tilt_threshold_deg: roundTo(
      clamp(asFiniteNumber(data.tilt_threshold_deg, 60), 30, 85),
      1,
    ),
    countdown_sec: clamp(
      Math.round(asFiniteNumber(data.countdown_sec, 15)),
      5,
      60,
    ),
    stale_after_ms: Math.max(
      1000,
      Math.round(asFiniteNumber(data.stale_after_ms, 5000)),
    ),
    offline_after_ms: Math.max(
      3000,
      Math.round(asFiniteNumber(data.offline_after_ms, 15000)),
    ),
    active_ai_model_id: asString(data.active_ai_model_id, 'default-mlp-v1'),
    active_ai_model_name: asString(
      data.active_ai_model_name,
      'Default BNO055 MLP v1',
    ),
    active_ai_f1_score: roundTo(
      clamp(asFiniteNumber(data.active_ai_f1_score, 0.94), 0, 1),
      4,
    ),
    updated_at_ms: asFiniteNumber(data.updated_at_ms, Date.now()),
  };
}

function parseAnomalyLog(docId: string, data: DocumentData): AnomalyLog {
  return {
    log_id: asString(data.log_id, docId),
    device_id: asString(data.device_id, 'wearable_01'),
    ts_ms: asFiniteNumber(data.ts_ms, Date.now()),
    event_type: asEventType(data.event_type),
    ai_label: asAiLabel(data.ai_label),
    ai_confidence: roundTo(
      clamp(asFiniteNumber(data.ai_confidence, 0), 0, 100),
      1,
    ),
    ai_reason: asString(data.ai_reason, ''),
    ai_inference_ms: roundTo(asFiniteNumber(data.ai_inference_ms, 0), 2),
    ai_model_version: asString(data.ai_model_version, 'unknown'),
    peak_acc_g: roundTo(asFiniteNumber(data.peak_acc_g, 1.0), 2),
    max_linear_acc_g: roundTo(asFiniteNumber(data.max_linear_acc_g, 0), 2),
    max_tilt_deg: roundTo(asFiniteNumber(data.max_tilt_deg, 0), 1),
    delta_pitch_deg: roundTo(asFiniteNumber(data.delta_pitch_deg, 0), 1),
    delta_roll_deg: roundTo(asFiniteNumber(data.delta_roll_deg, 0), 1),
    post_impact_stillness_s: roundTo(
      asFiniteNumber(data.post_impact_stillness_s, 0),
      1,
    ),
    batt_pct: clamp(Math.round(asFiniteNumber(data.batt_pct, 0)), 0, 100),
    wifi_rssi: Math.round(asFiniteNumber(data.wifi_rssi, -99)),
    offline_sync: asBoolean(data.offline_sync, false),
    acknowledged: asBoolean(data.acknowledged, false),
    acknowledged_at_ms:
      typeof data.acknowledged_at_ms === 'number' &&
      Number.isFinite(data.acknowledged_at_ms)
        ? data.acknowledged_at_ms
        : null,
  };
}

function parseQosBenchmark(
  docId: string,
  data: DocumentData,
): QosBenchmarkResult {
  return {
    run_id: asString(data.run_id, docId),
    device_id: asString(data.device_id, 'wearable_01'),
    scenario: asQosScenario(data.scenario),
    sample_count: clamp(Math.round(asFiniteNumber(data.sample_count, 30)), 1, 200),
    avg_delay_ms: roundTo(asFiniteNumber(data.avg_delay_ms, 0), 2),
    jitter_ms: roundTo(asFiniteNumber(data.jitter_ms, 0), 2),
    packet_loss_pct: roundTo(asFiniteNumber(data.packet_loss_pct, 0), 2),
    throughput_bps: roundTo(asFiniteNumber(data.throughput_bps, 0), 1),
    created_at_ms: asFiniteNumber(data.created_at_ms, Date.now()),
  };
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = String((err as { code?: unknown }).code ?? '').toLowerCase();
  const msg = err.message.toLowerCase();
  return (
    code.includes('permission') ||
    msg.includes('permission_denied') ||
    msg.includes('permission denied')
  );
}

function parseScannedDeviceEntry(
  deviceId: string,
  raw: unknown,
): ScannedRtdbDevice {
  const root = isRecord(raw) ? raw : {};
  const presenceRaw = isRecord(root.presence) ? root.presence : null;
  const liveRaw = isRecord(root.live) ? root.live : null;

  const presenceConnected =
    presenceRaw && typeof presenceRaw.connected === 'boolean'
      ? presenceRaw.connected
      : null;

  const presenceTs =
    presenceRaw &&
    typeof presenceRaw.last_seen_ms === 'number' &&
    Number.isFinite(presenceRaw.last_seen_ms) &&
    presenceRaw.last_seen_ms > 0
      ? presenceRaw.last_seen_ms
      : null;

  const liveTs =
    liveRaw &&
    typeof liveRaw.ts_ms === 'number' &&
    Number.isFinite(liveRaw.ts_ms) &&
    liveRaw.ts_ms > 0
      ? liveRaw.ts_ms
      : null;

  const lastSeenMs =
    presenceTs !== null && liveTs !== null
      ? Math.max(presenceTs, liveTs)
      : (presenceTs ?? liveTs);

  let status: ConnectionStatus = 'OFFLINE';
  if (presenceConnected === false) {
    status = 'OFFLINE';
  } else if (lastSeenMs !== null && lastSeenMs > 1_600_000_000_000) {
    const ageMs = Math.max(0, Date.now() - lastSeenMs);
    if (ageMs < 5000) {
      status = 'ONLINE';
    } else if (ageMs < 15000) {
      status = 'STALE';
    } else {
      status = 'OFFLINE';
    }
  } else if (presenceConnected === true) {
    status = 'ONLINE';
  }

  return {
    device_id: deviceId,
    connected: status === 'ONLINE' || status === 'STALE',
    status,
    last_seen_ms: lastSeenMs,
    batt_pct:
      liveRaw &&
      typeof liveRaw.batt_pct === 'number' &&
      Number.isFinite(liveRaw.batt_pct)
        ? clamp(Math.round(liveRaw.batt_pct), 0, 100)
        : null,
    wifi_rssi:
      liveRaw &&
      typeof liveRaw.wifi_rssi === 'number' &&
      Number.isFinite(liveRaw.wifi_rssi)
        ? Math.round(liveRaw.wifi_rssi)
        : null,
    device_state:
      liveRaw &&
      typeof liveRaw.device_state === 'string' &&
      VALID_DEVICE_STATES.has(liveRaw.device_state as DeviceState)
        ? (liveRaw.device_state as DeviceState)
        : null,
  };
}

function sortScannedDevices(devices: ScannedRtdbDevice[]): ScannedRtdbDevice[] {
  const rank: Record<ConnectionStatus, number> = {
    ONLINE: 0,
    STALE: 1,
    OFFLINE: 2,
  };
  return [...devices].sort((a, b) => {
    const diff = rank[a.status] - rank[b.status];
    return diff !== 0 ? diff : a.device_id.localeCompare(b.device_id);
  });
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function isMissingIndexError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: unknown }).code;
  return (
    code === 'failed-precondition' ||
    err.message.toLowerCase().includes('requires an index')
  );
}

/**
 * Production TelemetryAdapter backed by Firebase RTDB (live telemetry, presence,
 * web client onDisconnect, bounded history, command/ACK) and Cloud Firestore
 * (device_configs, deduplicated ai_anomaly_logs, qos_benchmarks).
 *
 * Guarantees complete listener detachment and RTDB goOffline() on disconnect()
 * so Simulator Mode consumes 0 Firebase quota and 0 active connections.
 */
export class FirebaseAdapter implements TelemetryAdapter {
  public readonly mode = 'LIVE_HARDWARE' as const;

  private isConnected = false;
  private connectGeneration = 0;
  private deviceId = 'wearable_01';
  private sessionId: string | null = null;
  private callbacks: TelemetryAdapterCallbacks | null = null;

  private activeRtdb: Database | null = null;
  private activeWebClientRef: DatabaseReference | null = null;

  private unsubscribers: Array<() => void> = [];
  private pendingAckCleanups: Set<() => void> = new Set();

  private seenHistoryKeys: Set<string> = new Set();
  private prevOfflinePendingCount = 0;

  // Deduplication caches for Firestore ai_anomaly_logs writes
  private persistedLogIds: Set<string> = new Set();
  private recentAnomalySignatures: Map<string, number> = new Map();

  public getSessionId(): string | null {
    return this.sessionId;
  }

  public getActiveListenerCount(): number {
    return this.unsubscribers.length + this.pendingAckCleanups.size;
  }

  public connect(deviceId: string, callbacks: TelemetryAdapterCallbacks): void {
    this.disconnect();

    const services = getFirebaseServices();
    if (!services) {
      callbacks.onPresenceChange({
        connected: false,
        last_seen_ms: Date.now(),
        disconnect_reason: 'firebase_not_configured',
      });
      callbacks.onConnectionError?.(
        'Konfigurasi Firebase di .env belum lengkap. Tidak dapat menyambungkan Live Hardware.',
      );
      return;
    }

    const generation = ++this.connectGeneration;
    this.deviceId = deviceId;
    this.callbacks = callbacks;
    this.isConnected = true;
    this.activeRtdb = services.rtdb;
    this.sessionId = generateSessionId();
    this.seenHistoryKeys.clear();
    this.prevOfflinePendingCount = 0;

    // Ensure RTDB socket is active if previously put offline during Simulator Mode
    goOnline(services.rtdb);

    const { rtdb } = services;
    const sessionId = this.sessionId;

    // 1. Register web client presence + onDisconnect() on /web_clients/{sessionId}
    const webClientRef = ref(rtdb, `web_clients/${sessionId}`);
    this.activeWebClientRef = webClientRef;
    const connectedRef = ref(rtdb, '.info/connected');

    const unsubConnected = onValue(
      connectedRef,
      (snap: DataSnapshot) => {
        if (!this.isConnected || generation !== this.connectGeneration) return;
        const connected = snap.val() === true;
        this.callbacks?.onTransportStateChange?.(connected);
        if (!connected) return;

        void onDisconnect(webClientRef)
          .set({
            session_id: sessionId,
            device_id: deviceId,
            connected: false,
            last_seen_ms: serverTimestamp(),
            disconnect_reason: 'unexpected_disconnect',
          })
          .then(() => {
            if (!this.isConnected || generation !== this.connectGeneration) {
              return;
            }
            return set(webClientRef, {
              session_id: sessionId,
              device_id: deviceId,
              connected: true,
              connected_at_ms: Date.now(),
              last_seen_ms: serverTimestamp(),
              disconnect_reason: 'none',
            });
          })
          .catch((err) => {
            if (!this.isConnected || generation !== this.connectGeneration) {
              return;
            }
            this.callbacks?.onConnectionError?.(
              err instanceof Error
                ? `Gagal mendaftarkan presence web_clients: ${err.message}`
                : 'Gagal mendaftarkan presence web_clients.',
            );
          });
      },
      (err) => {
        if (!this.isConnected || generation !== this.connectGeneration) return;
        this.callbacks?.onConnectionError?.(
          `Koneksi RTDB (.info/connected) bermasalah: ${err.message}`,
        );
      },
    );
    this.unsubscribers.push(unsubConnected);

    // 2. Subscribe /devices/{deviceId}/live
    const liveRef = ref(rtdb, `devices/${deviceId}/live`);
    const unsubLive = onValue(
      liveRef,
      (snap: DataSnapshot) => {
        if (!this.isConnected || generation !== this.connectGeneration) return;
        if (!snap.exists()) return;

        const packet = parseLiveTelemetry(snap.val());
        if (!packet) return;

        // Detect CAT24C256 EEPROM flush progress transitions from ESP32
        if (
          this.prevOfflinePendingCount === 0 &&
          packet.offline_pending_count > 0
        ) {
          this.callbacks?.onEepromFlushStart?.(packet.offline_pending_count);
        } else if (
          this.prevOfflinePendingCount > 0 &&
          packet.offline_pending_count === 0
        ) {
          this.callbacks?.onEepromFlushComplete?.(this.prevOfflinePendingCount);
        }
        this.prevOfflinePendingCount = packet.offline_pending_count;

        this.callbacks?.onLiveData(packet);
      },
      (err) => {
        if (!this.isConnected || generation !== this.connectGeneration) return;
        this.callbacks?.onConnectionError?.(
          `Gagal membaca stream /devices/${deviceId}/live: ${err.message}`,
        );
      },
    );
    this.unsubscribers.push(unsubLive);

    // 3. Subscribe /devices/{deviceId}/presence
    const presenceRef = ref(rtdb, `devices/${deviceId}/presence`);
    const unsubPresence = onValue(
      presenceRef,
      (snap: DataSnapshot) => {
        if (!this.isConnected || generation !== this.connectGeneration) return;
        this.callbacks?.onPresenceChange(parsePresence(snap.val()));
      },
      (err) => {
        if (!this.isConnected || generation !== this.connectGeneration) return;
        this.callbacks?.onConnectionError?.(
          `Gagal membaca /devices/${deviceId}/presence: ${err.message}`,
        );
      },
    );
    this.unsubscribers.push(unsubPresence);

    // 4. Subscribe /devices/{deviceId}/history — strictly bounded via limitToLast(60)
    const historyRef = rtdbQuery(
      ref(rtdb, `devices/${deviceId}/history`),
      orderByChild('ts_ms'),
      limitToLast(HISTORY_LIMIT_LAST),
    );
    const unsubHistory = onChildAdded(
      historyRef,
      (snap: DataSnapshot) => {
        if (!this.isConnected || generation !== this.connectGeneration) return;
        const key = snap.key;
        if (key && this.seenHistoryKeys.has(key)) return;
        if (key) {
          this.seenHistoryKeys.add(key);
          if (this.seenHistoryKeys.size > 240) {
            const firstKey = this.seenHistoryKeys.values().next().value;
            if (typeof firstKey === 'string') {
              this.seenHistoryKeys.delete(firstKey);
            }
          }
        }

        const entry = parseHistoryEntry(key, snap.val());
        if (entry) {
          this.callbacks?.onHistoryEntry?.(entry);
        }
      },
      (err) => {
        if (!this.isConnected || generation !== this.connectGeneration) return;
        this.callbacks?.onConnectionError?.(
          `Gagal membaca /devices/${deviceId}/history: ${err.message}`,
        );
      },
    );
    this.unsubscribers.push(unsubHistory);

    // 4b. Subscribe /devices/{deviceId}/config (RTDB shared sync Android <-> Web)
    const sharedConfigRef = ref(rtdb, `devices/${deviceId}/config`);
    const unsubSharedConfig = onValue(
      sharedConfigRef,
      (snap: DataSnapshot) => {
        if (!this.isConnected || generation !== this.connectGeneration) return;
        const raw = snap.val();
        if (!isRecord(raw)) return;
        const parsed: SharedRtdbConfigSnapshot = {};
        if (typeof raw.acc_threshold_g === 'number' && Number.isFinite(raw.acc_threshold_g)) {
          parsed.acc_threshold_g = roundTo(clamp(raw.acc_threshold_g, 1.2, 6.0), 2);
        }
        if (typeof raw.tilt_threshold_deg === 'number' && Number.isFinite(raw.tilt_threshold_deg)) {
          parsed.tilt_threshold_deg = roundTo(clamp(raw.tilt_threshold_deg, 30, 85), 1);
        }
        if (typeof raw.countdown_sec === 'number' && Number.isFinite(raw.countdown_sec)) {
          parsed.countdown_sec = clamp(Math.round(raw.countdown_sec), 3, 60);
        }
        if (typeof raw.theme === 'number' && Number.isFinite(raw.theme)) {
          parsed.theme = clamp(Math.round(raw.theme), 0, 4);
        }
        if (typeof raw.elderly_name === 'string') {
          parsed.elderly_name = raw.elderly_name.trim().slice(0, 48);
        }
        if (typeof raw.emergency_phone === 'string') {
          parsed.emergency_phone = raw.emergency_phone.trim().slice(0, 32);
        }
        if (typeof raw.telegram_handle === 'string') {
          parsed.telegram_handle = raw.telegram_handle
            .trim()
            .replace(/^@+/, '')
            .replace(/\s+/g, '')
            .slice(0, 48);
        }
        if (
          typeof raw.preferred_channel === 'string' &&
          VALID_CONTACT_CHANNELS.has(raw.preferred_channel as EmergencyContactChannel)
        ) {
          parsed.preferred_channel = raw.preferred_channel as EmergencyContactChannel;
        }
        if (typeof raw.updated_at_ms === 'number' && Number.isFinite(raw.updated_at_ms)) {
          parsed.updated_at_ms = Math.round(raw.updated_at_ms);
        }
        if (Object.keys(parsed).length > 0) {
          this.callbacks?.onSharedRtdbConfig?.(parsed);
        }
      },
      () => {
        // Non-fatal if /config is restricted or not yet created
      },
    );
    this.unsubscribers.push(unsubSharedConfig);

    // 5. Hydrate Firestore metadata, anomaly logs (limit 100), and QoS results
    void this.hydrateFirestoreState(deviceId, generation);
  }

  public disconnect(): void {
    const disconnectGeneration = ++this.connectGeneration;
    this.isConnected = false;
    const prevCallbacks = this.callbacks;
    this.callbacks = null;
    prevCallbacks?.onTransportStateChange?.(false);

    // Detach every active RTDB listener cleanly
    for (const unsub of this.unsubscribers) {
      try {
        unsub();
      } catch {
        // Ignore cleanup errors during teardown
      }
    }
    this.unsubscribers = [];

    // Cancel any in-flight /ack/{cmdId} listeners and timeout timers
    for (const cleanup of this.pendingAckCleanups) {
      try {
        cleanup();
      } catch {
        // Ignore cleanup errors during teardown
      }
    }
    this.pendingAckCleanups.clear();

    // Mark web client offline, cancel onDisconnect, then close RTDB socket (0 quota)
    const rtdb = this.activeRtdb;
    const webClientRef = this.activeWebClientRef;
    const prevSessionId = this.sessionId;
    const prevDeviceId = this.deviceId;

    this.activeRtdb = null;
    this.activeWebClientRef = null;
    this.sessionId = null;
    this.seenHistoryKeys.clear();
    this.prevOfflinePendingCount = 0;

    if (rtdb) {
      if (webClientRef && prevSessionId) {
        const bestEffortPresenceClose = onDisconnect(webClientRef)
          .cancel()
          .catch(() => undefined)
          .then(() =>
            set(webClientRef, {
              session_id: prevSessionId,
              device_id: prevDeviceId,
              connected: false,
              last_seen_ms: Date.now(),
              disconnect_reason: 'client_disconnected',
            }).catch(() => undefined),
          );

        // Bound cleanup wait so goOffline() always runs even when network is down
        let fallbackTimerId: number | null = null;
        const timeoutRace = new Promise<void>((resolve) => {
          fallbackTimerId = window.setTimeout(resolve, 1200);
        });

        void Promise.race([bestEffortPresenceClose, timeoutRace]).finally(
          () => {
            if (fallbackTimerId !== null) {
              window.clearTimeout(fallbackTimerId);
            }
            // Only goOffline if no newer connect() session has started
            if (this.connectGeneration === disconnectGeneration) {
              goOffline(rtdb);
            }
          },
        );
      } else {
        goOffline(rtdb);
      }
    }
  }

  /**
   * Scans RTDB `/devices` keys and derives Online/Stale/Offline status for each
   * registered wearable. If RTDB rules restrict root `/devices` reads, falls back
   * cleanly to probing individual device IDs permitted under `/devices/$deviceId`.
   */
  public async scanDevices(
    fallbackDeviceIds: string[] = [],
  ): Promise<DeviceScanResult> {
    const services = getFirebaseServices();
    if (!services) {
      const cfg = getFirebaseConfigStatus();
      throw new Error(
        cfg.reason ?? 'Konfigurasi Firebase di .env belum lengkap.',
      );
    }

    const { rtdb } = services;
    const shouldTemporarilyGoOnline = !this.isConnected;
    if (shouldTemporarilyGoOnline) {
      goOnline(rtdb);
    }

    try {
      try {
        const snap = await withTimeout(
          get(ref(rtdb, 'devices')),
          7000,
          'Timeout (>7s) saat memindai daftar perangkat di Firebase RTDB /devices.',
        );

        if (!snap.exists()) {
          return {
            devices: [],
            partialFallback: false,
            notice: 'Belum ada key perangkat yang tersimpan di RTDB /devices.',
          };
        }

        const raw = snap.val();
        if (!isRecord(raw)) {
          return {
            devices: [],
            partialFallback: false,
            notice: 'Format node RTDB /devices tidak dikenali.',
          };
        }

        const devices = Object.entries(raw).map(([key, value]) =>
          parseScannedDeviceEntry(key, value),
        );
        return {
          devices: sortScannedDevices(devices),
          partialFallback: false,
          notice: null,
        };
      } catch (err) {
        if (!isPermissionDeniedError(err)) {
          throw err;
        }

        // Graceful fallback when database.rules.json only allows /devices/$deviceId/.read
        const candidates = Array.from(
          new Set(
            [...fallbackDeviceIds, this.deviceId, 'wearable_01', 'wearable_02']
              .map((id) => id.trim())
              .filter((id) => id.length > 0 && !/[.#$[\]/]/.test(id)),
          ),
        );

        const probed = await Promise.all(
          candidates.map(async (candidateId) => {
            try {
              const [presenceSnap, liveSnap] = await withTimeout(
                Promise.all([
                  get(ref(rtdb, `devices/${candidateId}/presence`)),
                  get(ref(rtdb, `devices/${candidateId}/live`)),
                ]),
                6000,
                `Timeout memeriksa /devices/${candidateId}`,
              );
              if (!presenceSnap.exists() && !liveSnap.exists()) {
                return null;
              }
              return parseScannedDeviceEntry(candidateId, {
                presence: presenceSnap.exists() ? presenceSnap.val() : null,
                live: liveSnap.exists() ? liveSnap.val() : null,
              });
            } catch {
              return null;
            }
          }),
        );

        const found = probed.filter(
          (item): item is ScannedRtdbDevice => item !== null,
        );

        return {
          devices: sortScannedDevices(found),
          partialFallback: true,
          notice:
            'Aturan RTDB membatasi pembacaan root /devices — menampilkan hasil pemeriksaan langsung pada Device ID terkait.',
        };
      }
    } finally {
      if (shouldTemporarilyGoOnline && !this.isConnected) {
        goOffline(rtdb);
      }
    }
  }

  /**
   * Sends a dedicated lightweight `PING` command (zero actuator/EEPROM side effects)
   * to measure round-trip ACK latency in ms.
   */
  public async pingDevice(
    deviceId: string,
    timeoutMs = DEFAULT_ACK_TIMEOUT_MS,
  ): Promise<{ latencyMs: number; ack: CommandAck }> {
    const issuedTs = Date.now();
    const command: DeviceCommand = {
      cmd_id: `ping_${issuedTs}`,
      type: 'PING',
      issued_ts_ms: issuedTs,
      issued_by: 'web_connection_ping',
      buzzer_target: null,
      acc_threshold_g: null,
      tilt_threshold_deg: null,
      countdown_sec: null,
    };

    const startedAt = performance.now();
    const ack = await this.sendCommand(deviceId, command, timeoutMs);
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    return { latencyMs, ack };
  }

  /**
   * Sends a Cloud OTA `OTA_UPDATE` command to `/devices/{deviceId}/commands/{cmd_id}`
   * and monitors `/devices/{deviceId}/ack/{cmd_id}` across both intermediate
   * `OTA_STARTED` and terminal `CONFIRMED` / `REJECTED` / `ERROR` / `TIMEOUT` states.
   */
  public startOtaUpdate(
    deviceId: string,
    otaUrl: string,
    handlers: {
      onAck: (ack: CommandAck, latencyMs: number) => void;
      onTimeout: (message: string) => void;
      onError: (message: string) => void;
      onFollowUpElapsed?: (message: string) => void;
    },
    initialTimeoutMs = 10_000,
    followUpTimeoutMs = 90_000,
  ): { cmdId: string; cancel: () => void } {
    const services = getFirebaseServices();
    if (!services || !this.isConnected) {
      handlers.onError(
        'FirebaseAdapter tidak aktif. Sambungkan Firebase Cloud (Tab A) terlebih dahulu.',
      );
      return { cmdId: '', cancel: () => undefined };
    }

    const issuedTs = Date.now();
    const cmdId = `cmd_ota_${issuedTs}`;
    const { rtdb } = services;
    const cmdRef = ref(rtdb, `devices/${deviceId}/commands/${cmdId}`);
    const ackRef = ref(rtdb, `devices/${deviceId}/ack/${cmdId}`);

    const payload: DeviceCommand = {
      cmd_id: cmdId,
      type: 'OTA_UPDATE',
      issued_ts_ms: issuedTs,
      issued_by: 'web_dashboard_ota',
      buzzer_target: null,
      acc_threshold_g: null,
      tilt_threshold_deg: null,
      countdown_sec: null,
      ota_url: otaUrl,
    };

    const startedAt = performance.now();
    let disposed = false;
    let receivedOtaStarted = false;
    let initialTimerId: number | null = null;
    let followUpTimerId: number | null = null;
    let unsubAck: (() => void) | null = null;

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      if (initialTimerId !== null) {
        window.clearTimeout(initialTimerId);
        initialTimerId = null;
      }
      if (followUpTimerId !== null) {
        window.clearTimeout(followUpTimerId);
        followUpTimerId = null;
      }
      if (unsubAck !== null) {
        try {
          unsubAck();
        } catch {
          // Ignore listener cleanup errors
        }
        unsubAck = null;
      }
      this.pendingAckCleanups.delete(abortOnDisconnect);
    };

    const abortOnDisconnect = () => {
      if (disposed) return;
      cleanup();
      handlers.onError('Koneksi Firebase ditutup sebelum proses OTA selesai.');
    };

    this.pendingAckCleanups.add(abortOnDisconnect);

    unsubAck = onValue(
      ackRef,
      (snap: DataSnapshot) => {
        if (disposed || !snap.exists()) return;
        const ack = parseCommandAck(cmdId, 'OTA_UPDATE', snap.val());
        if (!ack) return;

        const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));

        if (ack.status === 'OTA_STARTED') {
          if (!receivedOtaStarted) {
            receivedOtaStarted = true;
            if (initialTimerId !== null) {
              window.clearTimeout(initialTimerId);
              initialTimerId = null;
            }
            // Keep watching for follow-up CONFIRMED/ERROR while ESP32 downloads & flashes
            followUpTimerId = window.setTimeout(() => {
              if (disposed) return;
              cleanup();
              handlers.onFollowUpElapsed?.(
                `Pantauan ACK lanjutan selesai (${Math.round(followUpTimeoutMs / 1000)} dtk). Jika ESP32 langsung restart setelah flash, cek Versi Firmware terbaru di atas.`,
              );
            }, followUpTimeoutMs);
          }
          handlers.onAck(ack, latencyMs);
          return;
        }

        // Terminal ACK status: CONFIRMED, REJECTED, or ERROR
        cleanup();
        handlers.onAck(ack, latencyMs);
      },
      (err) => {
        if (disposed) return;
        cleanup();
        handlers.onError(
          `Gagal memantau /ack/${cmdId}: ${err.message}`,
        );
      },
    );

    initialTimerId = window.setTimeout(() => {
      if (disposed || receivedOtaStarted) return;
      cleanup();
      handlers.onTimeout(
        `Timeout (>${Math.round(initialTimeoutMs / 1000)}s) — ESP32 belum mengirim ACK OTA_STARTED / CONFIRMED.`,
      );
    }, initialTimeoutMs);

    void set(cmdRef, payload).catch((err) => {
      if (disposed) return;
      cleanup();
      handlers.onError(
        err instanceof Error
          ? `Gagal menulis perintah OTA_UPDATE ke RTDB: ${err.message}`
          : 'Gagal menulis perintah OTA_UPDATE ke RTDB.',
      );
    });

    return { cmdId, cancel: cleanup };
  }

  public sendCommand(
    deviceId: string,
    command: DeviceCommand,
    timeoutMs = DEFAULT_ACK_TIMEOUT_MS,
  ): Promise<CommandAck> {
    const services = getFirebaseServices();
    if (!services || !this.isConnected) {
      return Promise.reject(
        new Error(
          'FirebaseAdapter tidak aktif. Pastikan mode LIVE HARDWARE terhubung dan .env valid.',
        ),
      );
    }

    const { rtdb } = services;
    const cmdRef = ref(rtdb, `devices/${deviceId}/commands/${command.cmd_id}`);
    const ackRef = ref(rtdb, `devices/${deviceId}/ack/${command.cmd_id}`);

    const payload: DeviceCommand = {
      cmd_id: command.cmd_id,
      type: command.type,
      issued_ts_ms: command.issued_ts_ms,
      issued_by: command.issued_by || 'web_dashboard',
      buzzer_target: command.buzzer_target ?? null,
      acc_threshold_g: command.acc_threshold_g ?? null,
      tilt_threshold_deg: command.tilt_threshold_deg ?? null,
      countdown_sec: command.countdown_sec ?? null,
      ...(command.theme !== undefined && command.theme !== null
        ? { theme: clamp(Math.round(command.theme), 0, 4) }
        : {}),
      ...(command.ota_url !== undefined ? { ota_url: command.ota_url } : {}),
      ...(typeof command.test_mode === 'boolean'
        ? { test_mode: command.test_mode }
        : {}),
      ...(typeof command.reset === 'boolean' ? { reset: command.reset } : {}),
    };

    return new Promise<CommandAck>((resolve, reject) => {
      let settled = false;
      let timerId: number | null = null;
      let unsubAck: (() => void) | null = null;

      const cleanup = () => {
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
        if (unsubAck !== null) {
          try {
            unsubAck();
          } catch {
            // Ignore detach error
          }
          unsubAck = null;
        }
        this.pendingAckCleanups.delete(abortPending);
      };

      const settleResolve = (ack: CommandAck) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(ack);
      };

      const settleReject = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const abortPending = () => {
        settleReject(
          new Error('Koneksi Firebase ditutup sebelum ACK diterima.'),
        );
      };

      this.pendingAckCleanups.add(abortPending);

      // Attach ACK listener BEFORE writing command so fast ESP32 responses are never missed
      unsubAck = onValue(
        ackRef,
        (snap: DataSnapshot) => {
          if (!snap.exists()) return;
          const ack = parseCommandAck(command.cmd_id, command.type, snap.val());
          if (ack) {
            settleResolve(ack);
          }
        },
        (err) => {
          settleReject(
            new Error(`Gagal memantau /ack/${command.cmd_id}: ${err.message}`),
          );
        },
      );

      timerId = window.setTimeout(() => {
        settleReject(
          new Error(
            `Timeout (>${timeoutMs} ms) — ESP32 tidak mengirim ACK untuk ${command.type}`,
          ),
        );
      }, timeoutMs);

      void set(cmdRef, payload).catch((err) => {
        settleReject(
          err instanceof Error
            ? new Error(`Gagal menulis perintah ke RTDB: ${err.message}`)
            : new Error('Gagal menulis perintah ke RTDB.'),
        );
      });
    });
  }

  public async fetchDeviceConfig(
    deviceId: string,
  ): Promise<DeviceConfig | null> {
    const services = getFirebaseServices();
    if (!services) return null;

    const snap = await getDoc(doc(services.firestore, 'device_configs', deviceId));
    if (!snap.exists()) return null;
    return parseDeviceConfig(deviceId, snap.data());
  }

  public async saveDeviceConfig(config: DeviceConfig): Promise<void> {
    const services = getFirebaseServices();
    if (!services) return;

    // Strictly enforce firestore.rules constraints for device_configs/{deviceId}
    const sanitized: DeviceConfig = {
      device_id: config.device_id,
      device_name: config.device_name || `LanSia IoT (${config.device_id})`,
      acc_threshold_g: roundTo(clamp(config.acc_threshold_g, 1.2, 6.0), 2),
      tilt_threshold_deg: roundTo(clamp(config.tilt_threshold_deg, 30, 85), 1),
      countdown_sec: clamp(Math.round(config.countdown_sec), 5, 60),
      stale_after_ms: Math.max(1000, Math.round(config.stale_after_ms)),
      offline_after_ms: Math.max(3000, Math.round(config.offline_after_ms)),
      active_ai_model_id: config.active_ai_model_id,
      active_ai_model_name: config.active_ai_model_name,
      active_ai_f1_score: roundTo(clamp(config.active_ai_f1_score, 0, 1), 4),
      updated_at_ms: Number.isFinite(config.updated_at_ms)
        ? Math.round(config.updated_at_ms)
        : Date.now(),
    };

    // Mirror threshold ke RTDB /devices/{deviceId}/config agar langsung tersinkron dengan Android (izinkan 3..60s)
    void this.saveSharedRtdbConfig(sanitized.device_id, {
      acc_threshold_g: sanitized.acc_threshold_g,
      tilt_threshold_deg: sanitized.tilt_threshold_deg,
      countdown_sec: clamp(Math.round(config.countdown_sec), 3, 60),
    }).catch(() => undefined);

    await setDoc(
      doc(services.firestore, 'device_configs', sanitized.device_id),
      sanitized,
      { merge: true },
    );
  }

  public async saveSharedRtdbConfig(
    deviceId: string,
    patch: Omit<SharedRtdbConfigSnapshot, 'updated_at_ms'>,
  ): Promise<void> {
    const services = getFirebaseServices();
    if (!services) return;
    const payload: Record<string, unknown> = {
      updated_at_ms: Date.now(),
      updated_by: 'web_dashboard',
    };
    if (patch.acc_threshold_g !== undefined) {
      payload.acc_threshold_g = roundTo(clamp(patch.acc_threshold_g, 1.2, 6.0), 2);
    }
    if (patch.tilt_threshold_deg !== undefined) {
      payload.tilt_threshold_deg = roundTo(clamp(patch.tilt_threshold_deg, 30, 85), 1);
    }
    if (patch.countdown_sec !== undefined) {
      payload.countdown_sec = clamp(Math.round(patch.countdown_sec), 3, 60);
    }
    if (patch.theme !== undefined) {
      payload.theme = clamp(Math.round(patch.theme), 0, 4);
    }
    if (patch.elderly_name !== undefined) {
      payload.elderly_name = patch.elderly_name.trim().slice(0, 48);
    }
    if (patch.emergency_phone !== undefined) {
      payload.emergency_phone = patch.emergency_phone.trim().slice(0, 32);
    }
    if (patch.telegram_handle !== undefined) {
      payload.telegram_handle = patch.telegram_handle
        .trim()
        .replace(/^@+/, '')
        .replace(/\s+/g, '')
        .slice(0, 48);
    }
    if (
      patch.preferred_channel !== undefined &&
      VALID_CONTACT_CHANNELS.has(patch.preferred_channel)
    ) {
      payload.preferred_channel = patch.preferred_channel;
    }
    await update(ref(services.rtdb, `devices/${deviceId}/config`), payload);
  }

  public async fetchAnomalyLogs(
    deviceId: string,
    limitCount = ANOMALY_LOGS_MAX_LIMIT,
  ): Promise<AnomalyLog[]> {
    const services = getFirebaseServices();
    if (!services) return [];

    const safeLimit = clamp(Math.round(limitCount), 1, ANOMALY_LOGS_MAX_LIMIT);
    const logsCol = collection(services.firestore, 'ai_anomaly_logs');

    let logs: AnomalyLog[] = [];
    try {
      const q = fsQuery(
        logsCol,
        where('device_id', '==', deviceId),
        orderBy('ts_ms', 'desc'),
        limit(safeLimit),
      );
      const snap = await getDocs(q);
      logs = snap.docs.map((d) => parseAnomalyLog(d.id, d.data()));
    } catch (err) {
      if (!isMissingIndexError(err)) throw err;
      // Fallback without composite index while still strictly respecting limit(100)
      const fallbackQ = fsQuery(
        logsCol,
        orderBy('ts_ms', 'desc'),
        limit(safeLimit),
      );
      const snap = await getDocs(fallbackQ);
      logs = snap.docs
        .map((d) => parseAnomalyLog(d.id, d.data()))
        .filter((item) => item.device_id === deviceId);
    }

    for (const log of logs) {
      this.rememberPersistedLogId(log.log_id);
    }
    return logs;
  }

  public async saveAnomalyLog(log: AnomalyLog): Promise<void> {
    const services = getFirebaseServices();
    if (!services) return;

    // 1. Exact log_id deduplication
    if (this.persistedLogIds.has(log.log_id)) {
      return;
    }

    // 2. Semantic time-window deduplication so 1 Hz live ticks don't spam Firestore
    const now = Date.now();
    const signature = log.offline_sync
      ? `${log.device_id}:eeprom:${log.event_type}:${Math.round(log.ts_ms / 1000)}`
      : `${log.device_id}:${log.event_type}:${log.ai_label}`;
    const lastWrittenAt = this.recentAnomalySignatures.get(signature);
    if (
      lastWrittenAt !== undefined &&
      now - lastWrittenAt < ANOMALY_DEDUP_WINDOW_MS
    ) {
      return;
    }

    this.rememberPersistedLogId(log.log_id);
    this.recentAnomalySignatures.set(signature, now);
    if (this.recentAnomalySignatures.size > MAX_DEDUP_CACHE_SIZE) {
      const oldestKey = this.recentAnomalySignatures.keys().next().value;
      if (typeof oldestKey === 'string') {
        this.recentAnomalySignatures.delete(oldestKey);
      }
    }

    // Strictly conform to firestore.rules (20 keys <= 25, ai_confidence in [0, 100])
    const sanitized: AnomalyLog = {
      log_id: log.log_id,
      device_id: log.device_id,
      ts_ms: Math.round(asFiniteNumber(log.ts_ms, now)),
      event_type: log.event_type,
      ai_label: log.ai_label,
      ai_confidence: roundTo(clamp(log.ai_confidence, 0, 100), 1),
      ai_reason: log.ai_reason.slice(0, 280),
      ai_inference_ms: roundTo(Math.max(0, log.ai_inference_ms), 2),
      ai_model_version: log.ai_model_version,
      peak_acc_g: roundTo(log.peak_acc_g, 2),
      max_linear_acc_g: roundTo(log.max_linear_acc_g, 2),
      max_tilt_deg: roundTo(log.max_tilt_deg, 1),
      delta_pitch_deg: roundTo(log.delta_pitch_deg, 1),
      delta_roll_deg: roundTo(log.delta_roll_deg, 1),
      post_impact_stillness_s: roundTo(
        Math.max(0, log.post_impact_stillness_s),
        1,
      ),
      batt_pct: clamp(Math.round(log.batt_pct), 0, 100),
      wifi_rssi: Math.round(log.wifi_rssi),
      offline_sync: Boolean(log.offline_sync),
      acknowledged: Boolean(log.acknowledged),
      acknowledged_at_ms:
        typeof log.acknowledged_at_ms === 'number' &&
        Number.isFinite(log.acknowledged_at_ms)
          ? Math.round(log.acknowledged_at_ms)
          : null,
    };

    try {
      await setDoc(
        doc(services.firestore, 'ai_anomaly_logs', sanitized.log_id),
        sanitized,
        { merge: true },
      );
    } catch (err) {
      // Allow retry later if write failed due to transient network error
      this.persistedLogIds.delete(log.log_id);
      this.recentAnomalySignatures.delete(signature);
      throw err;
    }
  }

  public async fetchQosBenchmarks(
    deviceId: string,
    limitCount = QOS_BENCHMARKS_MAX_LIMIT,
  ): Promise<QosBenchmarkResult[]> {
    const services = getFirebaseServices();
    if (!services) return [];

    const safeLimit = clamp(
      Math.round(limitCount),
      1,
      QOS_BENCHMARKS_MAX_LIMIT,
    );
    const qosCol = collection(services.firestore, 'qos_benchmarks');

    try {
      const q = fsQuery(
        qosCol,
        where('device_id', '==', deviceId),
        orderBy('created_at_ms', 'desc'),
        limit(safeLimit),
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => parseQosBenchmark(d.id, d.data()));
    } catch (err) {
      if (!isMissingIndexError(err)) throw err;
      const fallbackQ = fsQuery(
        qosCol,
        orderBy('created_at_ms', 'desc'),
        limit(safeLimit),
      );
      const snap = await getDocs(fallbackQ);
      return snap.docs
        .map((d) => parseQosBenchmark(d.id, d.data()))
        .filter((item) => item.device_id === deviceId);
    }
  }

  public async saveQosBenchmark(result: QosBenchmarkResult): Promise<void> {
    const services = getFirebaseServices();
    if (!services) return;

    // Strictly conform to firestore.rules (allow create only, sample_count int 1..200)
    const sanitized: QosBenchmarkResult = {
      run_id: result.run_id,
      device_id: result.device_id,
      scenario: result.scenario,
      sample_count: clamp(Math.round(result.sample_count), 1, 200),
      avg_delay_ms: roundTo(Math.max(0, result.avg_delay_ms), 2),
      jitter_ms: roundTo(Math.max(0, result.jitter_ms), 2),
      packet_loss_pct: roundTo(clamp(result.packet_loss_pct, 0, 100), 2),
      throughput_bps: roundTo(Math.max(0, result.throughput_bps), 1),
      created_at_ms: Math.round(asFiniteNumber(result.created_at_ms, Date.now())),
    };

    await setDoc(
      doc(services.firestore, 'qos_benchmarks', sanitized.run_id),
      sanitized,
    );
  }

  private async hydrateFirestoreState(
    deviceId: string,
    generation: number,
  ): Promise<void> {
    const [configRes, logsRes, qosRes] = await Promise.allSettled([
      this.fetchDeviceConfig(deviceId),
      this.fetchAnomalyLogs(deviceId, ANOMALY_LOGS_MAX_LIMIT),
      this.fetchQosBenchmarks(deviceId, QOS_BENCHMARKS_MAX_LIMIT),
    ]);

    if (!this.isConnected || generation !== this.connectGeneration) return;

    if (configRes.status === 'fulfilled' && configRes.value) {
      this.callbacks?.onConfigUpdate?.(configRes.value);
    }
    if (logsRes.status === 'fulfilled') {
      this.callbacks?.onAnomalyLogsLoaded?.(logsRes.value);
    }
    if (qosRes.status === 'fulfilled' && qosRes.value.length > 0) {
      this.callbacks?.onQosBenchmarksLoaded?.(qosRes.value);
    }
  }

  private rememberPersistedLogId(logId: string): void {
    this.persistedLogIds.add(logId);
    if (this.persistedLogIds.size > MAX_DEDUP_CACHE_SIZE) {
      const oldest = this.persistedLogIds.values().next().value;
      if (typeof oldest === 'string') {
        this.persistedLogIds.delete(oldest);
      }
    }
  }
}

export const firebaseAdapter = new FirebaseAdapter();
