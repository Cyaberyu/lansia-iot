import { create } from 'zustand';
import {
  clearDeployedMlpModel,
  DEFAULT_MLP_ARTIFACT,
  loadDeployedMlpModel,
  predictWithMlp,
  saveDeployedMlpModel,
  type MlpModelArtifact,
  type MlpTrainingResult,
} from '../ai/mlpClassifier';
import { extractBno055WindowFeatures } from '../ai/featureExtractor';
import {
  createCalibratedStarterDataset,
  type MlpClassLabel,
  type TrainingSample,
} from '../ai/starterDataset';
import {
  getFirebaseConfigStatus,
  isFirebaseConfigured,
} from '../services/firebase/firebaseApp';
import { firebaseAdapter } from '../services/telemetry/firebaseAdapter';
import { serialAdapter } from '../services/telemetry/serialAdapter';
import { simulatorAdapter } from '../services/telemetry/simulatorAdapter';
import type { TelemetryAdapter } from '../services/telemetry/types';
import type {
  ActuatorCommandType,
  AiPrediction,
  AnomalyLog,
  CaregiverContactSettings,
  CommandRequestInput,
  CommandTransaction,
  ConnectionStatus,
  DashboardTabId,
  DataSourceMode,
  DeviceCommand,
  DeviceConfig,
  EepromSyncState,
  EmergencyContactChannel,
  HistoryEntry,
  LiveTelemetry,
  ManualSliderValues,
  PresenceState,
  QosBenchmarkResult,
  QosScenarioId,
  SimulatorAckMode,
  SimulatorPresetId,
  TelemetryBufferSlot,
} from '../types/telemetry';
import {
  invertQuaternion,
  roundTo,
  type Quaternion,
} from '../utils/math';

const MAX_BUFFER_SAMPLES = 60;
const COMMAND_TIMEOUT_MS = 5000;
const CONFIRMED_RESET_MS = 4000;
const QOS_STORAGE_KEY = 'lansia_iot_qos_results_v1';
const DEVICE_ID_STORAGE_KEY = 'lansia_iot_device_id_v1';
const DATA_SOURCE_STORAGE_KEY = 'lansia_iot_data_source_v1';
const WEARABLE_THEME_STORAGE_KEY = 'lansia_iot_wearable_theme_v1';
const CAREGIVER_SETTINGS_STORAGE_KEY = 'lansia_iot_caregiver_settings_v1';

const DEFAULT_CAREGIVER_SETTINGS: CaregiverContactSettings = {
  elderlyName: '',
  emergencyPhone: '',
  telegramHandle: '',
  preferredChannel: 'ask',
  telegramBotToken: '',
  telegramChatId: '',
  autoSendTelegramBot: false,
  browserNotificationsEnabled: false,
};

function loadStoredCaregiverSettings(): CaregiverContactSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_CAREGIVER_SETTINGS };
  try {
    const raw = window.localStorage.getItem(CAREGIVER_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CAREGIVER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<CaregiverContactSettings>;
    const validChannels: EmergencyContactChannel[] = [
      'ask',
      'whatsapp',
      'telegram',
      'phone',
    ];
    const channel =
      typeof parsed.preferredChannel === 'string' &&
      validChannels.includes(parsed.preferredChannel as EmergencyContactChannel)
        ? (parsed.preferredChannel as EmergencyContactChannel)
        : 'ask';
    return {
      elderlyName:
        typeof parsed.elderlyName === 'string' ? parsed.elderlyName : '',
      emergencyPhone:
        typeof parsed.emergencyPhone === 'string' ? parsed.emergencyPhone : '',
      telegramHandle:
        typeof parsed.telegramHandle === 'string' ? parsed.telegramHandle : '',
      preferredChannel: channel,
      telegramBotToken:
        typeof parsed.telegramBotToken === 'string'
          ? parsed.telegramBotToken
          : '',
      telegramChatId:
        typeof parsed.telegramChatId === 'string' ? parsed.telegramChatId : '',
      autoSendTelegramBot: Boolean(parsed.autoSendTelegramBot),
      browserNotificationsEnabled: Boolean(parsed.browserNotificationsEnabled),
    };
  } catch {
    return { ...DEFAULT_CAREGIVER_SETTINGS };
  }
}

function persistCaregiverSettings(settings: CaregiverContactSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      CAREGIVER_SETTINGS_STORAGE_KEY,
      JSON.stringify(settings),
    );
  } catch {
    // Ignore storage quota errors cleanly
  }
}

const DEFAULT_DEVICE_ID =
  (import.meta.env.VITE_DEFAULT_DEVICE_ID as string | undefined) || 'wearable_01';

function sanitizeDeviceId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (/[.#$[\]/\s]/.test(trimmed)) return null;
  return trimmed;
}

function loadStoredDeviceId(): string {
  if (typeof window === 'undefined') return DEFAULT_DEVICE_ID;
  try {
    const stored = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (!stored) return DEFAULT_DEVICE_ID;
    return sanitizeDeviceId(stored) ?? DEFAULT_DEVICE_ID;
  } catch {
    return DEFAULT_DEVICE_ID;
  }
}

function persistDeviceId(deviceId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function loadStoredDataSourceMode(): DataSourceMode {
  if (typeof window === 'undefined') return 'SIMULATOR';
  try {
    const stored = window.localStorage.getItem(DATA_SOURCE_STORAGE_KEY);
    // Only restore LIVE_HARDWARE if Firebase .env is valid; USB Serial always needs a fresh user gesture
    if (stored === 'LIVE_HARDWARE' && isFirebaseConfigured()) {
      return 'LIVE_HARDWARE';
    }
    return 'SIMULATOR';
  } catch {
    return 'SIMULATOR';
  }
}

function persistDataSourceMode(mode: DataSourceMode): void {
  if (typeof window === 'undefined') return;
  if (mode === 'LIVE_SERIAL') return;
  try {
    window.localStorage.setItem(DATA_SOURCE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

const INITIAL_DEVICE_ID = loadStoredDeviceId();
const INITIAL_DATA_SOURCE_MODE = loadStoredDataSourceMode();
const INITIAL_DEPLOYED_MODEL = loadDeployedMlpModel();
const INITIAL_CAREGIVER_SETTINGS = loadStoredCaregiverSettings();
const INITIAL_THEME_ID = (() => {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(WEARABLE_THEME_STORAGE_KEY);
    const n = raw !== null ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n >= 0 && n <= 4 ? n : 0;
  } catch {
    return 0;
  }
})();

function persistWearableTheme(themeId: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WEARABLE_THEME_STORAGE_KEY, String(themeId));
  } catch {
    // Ignore storage errors
  }
}

const DEFAULT_CONFIG: DeviceConfig = {
  device_id: INITIAL_DEVICE_ID,
  device_name: 'LanSia IoT #01',
  acc_threshold_g: 2.5,
  tilt_threshold_deg: 60,
  countdown_sec: 15,
  stale_after_ms: 5000,
  offline_after_ms: 15000,
  active_ai_model_id: INITIAL_DEPLOYED_MODEL.modelId,
  active_ai_model_name: INITIAL_DEPLOYED_MODEL.modelName,
  active_ai_f1_score: roundTo(INITIAL_DEPLOYED_MODEL.metrics.macroF1 / 100, 4),
  updated_at_ms: Date.now(),
};

function loadStoredQosState(): {
  byScenario: Record<QosScenarioId, QosBenchmarkResult | null>;
  history: QosBenchmarkResult[];
} {
  const empty: Record<QosScenarioId, QosBenchmarkResult | null> = {
    A_DEKAT_STABIL: null,
    B_JAUH_TEMBOK: null,
    C_INTERVAL_CEPAT: null,
  };
  if (typeof window === 'undefined') {
    return { byScenario: empty, history: [] };
  }
  try {
    const raw = window.localStorage.getItem(QOS_STORAGE_KEY);
    if (!raw) return { byScenario: empty, history: [] };
    const parsed = JSON.parse(raw) as {
      byScenario?: Partial<Record<QosScenarioId, QosBenchmarkResult | null>>;
      history?: QosBenchmarkResult[];
    };
    return {
      byScenario: {
        A_DEKAT_STABIL: parsed.byScenario?.A_DEKAT_STABIL ?? null,
        B_JAUH_TEMBOK: parsed.byScenario?.B_JAUH_TEMBOK ?? null,
        C_INTERVAL_CEPAT: parsed.byScenario?.C_INTERVAL_CEPAT ?? null,
      },
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 30) : [],
    };
  } catch {
    return { byScenario: empty, history: [] };
  }
}

function persistQosState(
  byScenario: Record<QosScenarioId, QosBenchmarkResult | null>,
  history: QosBenchmarkResult[],
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      QOS_STORAGE_KEY,
      JSON.stringify({ byScenario, history }),
    );
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function createIdleTransaction(type: ActuatorCommandType): CommandTransaction {
  return {
    cmd_id: null,
    type,
    state: 'IDLE',
    issued_ts_ms: null,
    latency_ms: null,
    eeprom_saved: false,
    error_msg: null,
    last_request: null,
  };
}

function createInitialPrediction(
  config: DeviceConfig,
  model: MlpModelArtifact,
): AiPrediction {
  return predictWithMlp(
    {
      peak_acc_g: 1.02,
      max_linear_acc_g: 0.04,
      max_tilt_deg: 4.6,
      delta_pitch_deg: 1.4,
      delta_roll_deg: 0.9,
      post_impact_stillness_s: 0.0,
    },
    model,
    {
      config,
      deviceState: 'MONITORING',
      tsMs: Date.now(),
    },
  );
}

function evaluateLiveMlp(
  live: LiveTelemetry,
  buffer: TelemetryBufferSlot[],
  config: DeviceConfig,
  model: MlpModelArtifact,
): AiPrediction {
  const features = extractBno055WindowFeatures(live, buffer, config);
  return predictWithMlp(features, model, {
    config,
    deviceState: live.device_state,
    tsMs: live.ts_ms,
  });
}

// Module-level timers & active adapter reference (never stored in React state)
let activeAdapter: TelemetryAdapter | null = null;
let heartbeatIntervalId: number | null = null;
const confirmedResetTimers: Partial<Record<ActuatorCommandType, number>> = {};
const initialQos = loadStoredQosState();

export interface TelemetryStoreState {
  // Core identifiers & navigation
  deviceId: string;
  activeTab: DashboardTabId;
  dataSourceMode: DataSourceMode;
  isFirebaseReady: boolean;
  firebaseRtdbConnected: boolean;
  firebaseNotice: string | null;
  isInitialized: boolean;

  // Connection & live telemetry
  connectionStatus: ConnectionStatus;
  lastPacketReceivedAtMs: number | null;
  heartbeatAgeMs: number | null;
  live: LiveTelemetry | null;
  presence: PresenceState;

  // 60-sample sliding buffer (explicit null slots during OFFLINE)
  buffer: TelemetryBufferSlot[];
  historyEntries: HistoryEntry[];

  // Configuration, Web-Side MLP AI Engine, Logs & EEPROM status
  config: DeviceConfig;
  activeThemeId: number;
  activeAiModel: MlpModelArtifact;
  aiPrediction: AiPrediction;
  studioDataset: TrainingSample[];
  lastTrainingResult: MlpTrainingResult | null;
  logs: AnomalyLog[];
  eepromSync: EepromSyncState;

  // QoS Benchmark results across 3 scenarios
  qosResultsByScenario: Record<QosScenarioId, QosBenchmarkResult | null>;
  qosRunHistory: QosBenchmarkResult[];

  // Emergency banner & caregiver contact UI state
  isAlarmMuted: boolean;
  cancelledDismissedAtMs: number | null;
  caregiverSettings: CaregiverContactSettings;
  isContactModalOpen: boolean;
  lastTelegramBotAlert: { ts_ms: number; ok: boolean; message: string } | null;

  // 4-State Downlink command transactions
  commandTransactions: Record<ActuatorCommandType, CommandTransaction>;

  // Simulator controls state
  activePreset: SimulatorPresetId;
  ackMode: SimulatorAckMode;
  manualOverride: boolean;
  manualSliders: ManualSliderValues;
  isSimulatorDrawerOpen: boolean;

  // 3D Digital Twin & Live BNO055 Zero / Tare calibration state
  twinMode: 'TORSO' | 'WEARABLE';
  tareInverseQuat: Quaternion | null;

  // Actions
  initTelemetry: () => void;
  cleanupTelemetry: () => void;
  setActiveTab: (tab: DashboardTabId) => void;
  setDeviceId: (deviceId: string) => boolean;
  setDataSourceMode: (mode: DataSourceMode) => void;
  connectFirebase: (targetDeviceId?: string) => boolean;
  connectSerialStream: (targetDeviceId?: string) => boolean;
  disconnectToSimulator: (notice?: string) => void;
  dismissFirebaseNotice: () => void;
  toggleAlarmMuted: () => void;
  dismissCancelledBanner: () => void;
  updateCaregiverSettings: (patch: Partial<CaregiverContactSettings>) => void;
  setContactModalOpen: (open: boolean) => void;
  setLastTelegramBotAlert: (
    status: { ts_ms: number; ok: boolean; message: string } | null,
  ) => void;
  toggleSimulatorDrawer: (open?: boolean) => void;
  setTwinMode: (mode: 'TORSO' | 'WEARABLE') => void;
  calibrateZeroTare: () => void;
  resetZeroTare: () => void;

  // AI Training Studio & Model Deployment actions
  captureLiveSample: (label: MlpClassLabel) => TrainingSample;
  loadStarterDataset: () => void;
  setStudioDataset: (samples: TrainingSample[]) => void;
  appendStudioDataset: (samples: TrainingSample[]) => void;
  removeStudioSample: (id: string) => void;
  clearStudioDataset: () => void;
  setLastTrainingResult: (result: MlpTrainingResult | null) => void;
  deployAiModel: (artifact: MlpModelArtifact) => void;
  resetAiModelToDefault: () => void;

  // QoS Benchmark actions
  recordQosBenchmarkResult: (result: QosBenchmarkResult) => void;
  clearQosBenchmarks: () => void;

  // Downlink commands (4-state machine)
  sendCommand: (request: CommandRequestInput) => Promise<void>;
  retryCommand: (type: ActuatorCommandType) => Promise<void>;
  resetCommandState: (type: ActuatorCommandType) => void;

  // Simulator actions
  applySimulatorPreset: (preset: SimulatorPresetId) => void;
  updateManualSlider: (
    field: keyof ManualSliderValues,
    value: number,
  ) => void;
  releaseManualSliders: () => void;
  setSimulatorAckMode: (mode: SimulatorAckMode) => void;
  triggerSimulatorReconnect: () => void;
  simulatePhysicalBack: () => void;
  clearLogs: () => void;
}

export const useTelemetryStore = create<TelemetryStoreState>((set, get) => {
  const resetAllCommandTransactions = () => {
    (Object.keys(confirmedResetTimers) as ActuatorCommandType[]).forEach((k) => {
      const timer = confirmedResetTimers[k];
      if (timer !== undefined) {
        window.clearTimeout(timer);
        delete confirmedResetTimers[k];
      }
    });
    return {
      FIND_ME_BUZZER: createIdleTransaction('FIND_ME_BUZZER'),
      ACK_RESET_ALERT: createIdleTransaction('ACK_RESET_ALERT'),
      SET_THRESHOLD: createIdleTransaction('SET_THRESHOLD'),
      SET_THEME: createIdleTransaction('SET_THEME'),
      CALIBRATE_POSTURE: createIdleTransaction('CALIBRATE_POSTURE'),
      SET_TEST_MODE: createIdleTransaction('SET_TEST_MODE'),
      REBOOT_DEVICE: createIdleTransaction('REBOOT_DEVICE'),
    };
  };

  const bindAdapter = (mode: DataSourceMode) => {
    if (activeAdapter) {
      activeAdapter.disconnect();
      activeAdapter = null;
    }

    const idleTransactions = resetAllCommandTransactions();

    if (mode === 'SIMULATOR') {
      const state = get();
      simulatorAdapter.syncThresholds(state.config);
      simulatorAdapter.setAckMode(state.ackMode);
      activeAdapter = simulatorAdapter;

      set({
        live: null,
        buffer: [],
        historyEntries: [],
        lastPacketReceivedAtMs: null,
        heartbeatAgeMs: null,
        connectionStatus: 'OFFLINE',
        firebaseRtdbConnected: false,
        commandTransactions: idleTransactions,
      });

      simulatorAdapter.connect(state.deviceId, {
        onLiveData: (packet) => {
          const now = Date.now();
          set((prev) => {
            const lastSlot = prev.buffer[prev.buffer.length - 1];
            const shouldAppendSlot =
              !lastSlot ||
              lastSlot.sample === null ||
              lastSlot.sample.device_state !== packet.device_state ||
              now - lastSlot.ts_ms >= 850;

            const nextBuffer = shouldAppendSlot
              ? [...prev.buffer, { ts_ms: packet.ts_ms, sample: packet }].slice(
                  -MAX_BUFFER_SAMPLES,
                )
              : [
                  ...prev.buffer.slice(0, -1),
                  { ts_ms: packet.ts_ms, sample: packet },
                ];

            const nextAi = evaluateLiveMlp(
              packet,
              nextBuffer,
              prev.config,
              prev.activeAiModel,
            );

            return {
              live: packet,
              lastPacketReceivedAtMs: now,
              heartbeatAgeMs: 0,
              connectionStatus: 'ONLINE',
              buffer: nextBuffer,
              aiPrediction: nextAi,
              cancelledDismissedAtMs:
                packet.device_state === 'CANCELLED'
                  ? prev.cancelledDismissedAtMs
                  : null,
              manualSliders: prev.manualOverride
                ? prev.manualSliders
                : {
                    pitch: packet.pitch,
                    roll: packet.roll,
                    yaw: packet.yaw,
                    acc_g: packet.acc_g,
                  },
              eepromSync: {
                ...prev.eepromSync,
                pending_count: packet.offline_pending_count,
              },
            };
          });
        },
        onPresenceChange: (presence) => {
          set({ presence });
        },
        onHistoryEntry: (entry) => {
          set((prev) => ({
            historyEntries: [entry, ...prev.historyEntries].slice(0, 120),
          }));
        },
        onAnomalyLog: (log) => {
          set((prev) => {
            const enrichedLog: AnomalyLog = {
              ...log,
              ai_model_version: prev.activeAiModel.modelId,
              ai_inference_ms: prev.aiPrediction.inference_ms,
            };
            return {
              logs: [enrichedLog, ...prev.logs].slice(0, 200),
            };
          });
        },
        onEepromFlushStart: (pendingCount) => {
          set((prev) => ({
            eepromSync: {
              ...prev.eepromSync,
              status: 'SYNCING',
              pending_count: pendingCount,
            },
          }));
        },
        onEepromFlushComplete: (flushedCount) => {
          set((prev) => ({
            eepromSync: {
              ...prev.eepromSync,
              status: 'SYNCED',
              pending_count: 0,
              flushed_total: prev.eepromSync.flushed_total + flushedCount,
              last_sync_ms: Date.now(),
            },
          }));
        },
      });
    } else if (mode === 'LIVE_SERIAL') {
      // LIVE_SERIAL mode backed by SerialAdapter (Web Serial API 115200 baud fallback)
      const state = get();
      activeAdapter = serialAdapter;

      set({
        live: null,
        buffer: [],
        historyEntries: [],
        lastPacketReceivedAtMs: null,
        heartbeatAgeMs: null,
        connectionStatus: 'OFFLINE',
        firebaseRtdbConnected: false,
        firebaseNotice: null,
        commandTransactions: idleTransactions,
        presence: {
          connected: serialAdapter.isPortOpen(),
          last_seen_ms: Date.now(),
          disconnect_reason: serialAdapter.isPortOpen()
            ? 'none'
            : 'serial_port_not_selected',
        },
      });

      serialAdapter.connect(state.deviceId, {
        onLiveData: (packet) => {
          const now = Date.now();
          set((prev) => {
            const prevDeviceState = prev.live?.device_state ?? null;
            const prevAiLabel = prev.aiPrediction.label;

            const lastSlot = prev.buffer[prev.buffer.length - 1];
            const shouldAppendSlot =
              !lastSlot ||
              lastSlot.sample === null ||
              lastSlot.sample.device_state !== packet.device_state ||
              now - lastSlot.ts_ms >= 850;

            const nextBuffer = shouldAppendSlot
              ? [...prev.buffer, { ts_ms: packet.ts_ms, sample: packet }].slice(
                  -MAX_BUFFER_SAMPLES,
                )
              : [
                  ...prev.buffer.slice(0, -1),
                  { ts_ms: packet.ts_ms, sample: packet },
                ];

            const nextAi = evaluateLiveMlp(
              packet,
              nextBuffer,
              prev.config,
              prev.activeAiModel,
            );

            let serialAnomaly: AnomalyLog | null = null;
            if (
              prevDeviceState !== null &&
              prevDeviceState !== packet.device_state &&
              (packet.device_state === 'FALL_ALERT' ||
                packet.device_state === 'SOS_MANUAL' ||
                packet.device_state === 'CANCELLED')
            ) {
              serialAnomaly = {
                log_id: `log_usb_${packet.ts_ms}_${packet.seq}_${packet.device_state.toLowerCase()}`,
                device_id: prev.deviceId,
                ts_ms: packet.ts_ms,
                event_type: packet.device_state,
                ai_label:
                  packet.device_state === 'SOS_MANUAL'
                    ? 'SOS_MANUAL'
                    : packet.device_state === 'CANCELLED'
                      ? 'FALSE_ALARM'
                      : 'FALL',
                ai_confidence:
                  packet.device_state === 'SOS_MANUAL' ? 100 : nextAi.confidence,
                ai_reason: nextAi.reason,
                ai_inference_ms: nextAi.inference_ms,
                ai_model_version: nextAi.model_version,
                peak_acc_g: nextAi.features.peak_acc_g,
                max_linear_acc_g: nextAi.features.max_linear_acc_g,
                max_tilt_deg: nextAi.features.max_tilt_deg,
                delta_pitch_deg: nextAi.features.delta_pitch_deg,
                delta_roll_deg: nextAi.features.delta_roll_deg,
                post_impact_stillness_s:
                  nextAi.features.post_impact_stillness_s,
                batt_pct: packet.batt_pct,
                wifi_rssi: packet.wifi_rssi,
                offline_sync: false,
                acknowledged: packet.device_state === 'CANCELLED',
                acknowledged_at_ms:
                  packet.device_state === 'CANCELLED' ? now : null,
              };
            } else if (
              prevDeviceState !== null &&
              packet.device_state === 'MONITORING' &&
              nextAi.label === 'FALSE_ALARM' &&
              prevAiLabel !== 'FALSE_ALARM' &&
              nextAi.confidence >= 70
            ) {
              serialAnomaly = {
                log_id: `log_usb_${packet.ts_ms}_${packet.seq}_false_alarm`,
                device_id: prev.deviceId,
                ts_ms: packet.ts_ms,
                event_type: 'FALSE_ALARM',
                ai_label: 'FALSE_ALARM',
                ai_confidence: nextAi.confidence,
                ai_reason: nextAi.reason,
                ai_inference_ms: nextAi.inference_ms,
                ai_model_version: nextAi.model_version,
                peak_acc_g: nextAi.features.peak_acc_g,
                max_linear_acc_g: nextAi.features.max_linear_acc_g,
                max_tilt_deg: nextAi.features.max_tilt_deg,
                delta_pitch_deg: nextAi.features.delta_pitch_deg,
                delta_roll_deg: nextAi.features.delta_roll_deg,
                post_impact_stillness_s:
                  nextAi.features.post_impact_stillness_s,
                batt_pct: packet.batt_pct,
                wifi_rssi: packet.wifi_rssi,
                offline_sync: false,
                acknowledged: true,
                acknowledged_at_ms: now,
              };
            }

            const nextLogs =
              serialAnomaly &&
              !prev.logs.some((l) => l.log_id === serialAnomaly!.log_id)
                ? [serialAnomaly, ...prev.logs].slice(0, 200)
                : prev.logs;

            return {
              live: packet,
              lastPacketReceivedAtMs: now,
              heartbeatAgeMs: 0,
              connectionStatus: 'ONLINE',
              buffer: nextBuffer,
              aiPrediction: nextAi,
              logs: nextLogs,
              cancelledDismissedAtMs:
                packet.device_state === 'CANCELLED'
                  ? prev.cancelledDismissedAtMs
                  : null,
              eepromSync: {
                ...prev.eepromSync,
                pending_count: packet.offline_pending_count,
              },
            };
          });
        },
        onPresenceChange: (presence) => {
          set((prev) => ({
            presence,
            connectionStatus: presence.connected
              ? prev.connectionStatus
              : 'OFFLINE',
          }));
        },
        onConnectionError: (message) => {
          set({ firebaseNotice: message });
        },
        onEepromFlushStart: (pendingCount) => {
          set((prev) => ({
            eepromSync: {
              ...prev.eepromSync,
              status: 'SYNCING',
              pending_count: pendingCount,
            },
          }));
        },
        onEepromFlushComplete: (flushedCount) => {
          set((prev) => ({
            eepromSync: {
              ...prev.eepromSync,
              status: 'SYNCED',
              pending_count: 0,
              flushed_total: prev.eepromSync.flushed_total + flushedCount,
              last_sync_ms: Date.now(),
            },
          }));
        },
      });
    } else {
      // LIVE_HARDWARE mode backed by FirebaseAdapter (RTDB + Firestore)
      const configStatus = getFirebaseConfigStatus();
      if (!configStatus.configured) {
        set({
          dataSourceMode: 'SIMULATOR',
          isFirebaseReady: false,
          isSimulatorDrawerOpen: true,
          firebaseNotice: configStatus.reason,
        });
        bindAdapter('SIMULATOR');
        return;
      }

      const state = get();
      activeAdapter = firebaseAdapter;

      set({
        live: null,
        buffer: [],
        historyEntries: [],
        lastPacketReceivedAtMs: null,
        heartbeatAgeMs: null,
        connectionStatus: 'OFFLINE',
        firebaseNotice: null,
        commandTransactions: idleTransactions,
        presence: {
          connected: false,
          last_seen_ms: Date.now(),
          disconnect_reason: 'connecting_firebase',
        },
      });

      firebaseAdapter.connect(state.deviceId, {
        onLiveData: (packet) => {
          const now = Date.now();
          let anomalyToPersist: AnomalyLog | null = null;

          set((prev) => {
            const isInitialSnapshot = prev.live === null;
            const prevDeviceState = prev.live?.device_state ?? null;
            const prevAiLabel = prev.aiPrediction.label;

            // Detect whether initial RTDB snapshot is already stale/offline (historical value left in /live)
            const hasValidEpochTs = packet.ts_ms > 1_600_000_000_000;
            const packetAgeMs = hasValidEpochTs
              ? Math.max(0, now - packet.ts_ms)
              : 0;
            const isHistoricalInitialSnapshot =
              isInitialSnapshot &&
              hasValidEpochTs &&
              packetAgeMs >= prev.config.stale_after_ms;

            const effectiveLastRxMs = isHistoricalInitialSnapshot
              ? packet.ts_ms
              : now;
            const effectiveAgeMs = isHistoricalInitialSnapshot
              ? packetAgeMs
              : 0;
            const effectiveStatus: ConnectionStatus = isHistoricalInitialSnapshot
              ? packetAgeMs >= prev.config.offline_after_ms
                ? 'OFFLINE'
                : 'STALE'
              : 'ONLINE';

            const lastSlot = prev.buffer[prev.buffer.length - 1];
            const shouldAppendSlot =
              !lastSlot ||
              lastSlot.sample === null ||
              lastSlot.sample.device_state !== packet.device_state ||
              now - lastSlot.ts_ms >= 850;

            const nextBuffer = shouldAppendSlot
              ? [...prev.buffer, { ts_ms: packet.ts_ms, sample: packet }].slice(
                  -MAX_BUFFER_SAMPLES,
                )
              : [
                  ...prev.buffer.slice(0, -1),
                  { ts_ms: packet.ts_ms, sample: packet },
                ];

            const nextAi = evaluateLiveMlp(
              packet,
              nextBuffer,
              prev.config,
              prev.activeAiModel,
            );

            // Generate deduplicated anomaly log only for fresh live transitions (never re-log historical snapshots)
            const canEmitLiveAnomaly =
              !isHistoricalInitialSnapshot &&
              (prevDeviceState !== null ||
                packetAgeMs < prev.config.offline_after_ms);

            if (
              canEmitLiveAnomaly &&
              prevDeviceState !== packet.device_state &&
              (packet.device_state === 'FALL_ALERT' ||
                packet.device_state === 'SOS_MANUAL' ||
                packet.device_state === 'CANCELLED')
            ) {
              anomalyToPersist = {
                log_id: `log_${packet.ts_ms}_${packet.seq}_${packet.device_state.toLowerCase()}`,
                device_id: prev.deviceId,
                ts_ms: packet.ts_ms,
                event_type: packet.device_state,
                ai_label:
                  packet.device_state === 'SOS_MANUAL'
                    ? 'SOS_MANUAL'
                    : packet.device_state === 'CANCELLED'
                      ? 'FALSE_ALARM'
                      : 'FALL',
                ai_confidence:
                  packet.device_state === 'SOS_MANUAL'
                    ? 100
                    : nextAi.confidence,
                ai_reason: nextAi.reason,
                ai_inference_ms: nextAi.inference_ms,
                ai_model_version: nextAi.model_version,
                peak_acc_g: nextAi.features.peak_acc_g,
                max_linear_acc_g: nextAi.features.max_linear_acc_g,
                max_tilt_deg: nextAi.features.max_tilt_deg,
                delta_pitch_deg: nextAi.features.delta_pitch_deg,
                delta_roll_deg: nextAi.features.delta_roll_deg,
                post_impact_stillness_s:
                  nextAi.features.post_impact_stillness_s,
                batt_pct: packet.batt_pct,
                wifi_rssi: packet.wifi_rssi,
                offline_sync: false,
                acknowledged: packet.device_state === 'CANCELLED',
                acknowledged_at_ms:
                  packet.device_state === 'CANCELLED' ? now : null,
              };
            } else if (
              canEmitLiveAnomaly &&
              packet.device_state === 'MONITORING' &&
              nextAi.label === 'FALSE_ALARM' &&
              prevAiLabel !== 'FALSE_ALARM' &&
              nextAi.confidence >= 70
            ) {
              anomalyToPersist = {
                log_id: `log_${packet.ts_ms}_${packet.seq}_false_alarm`,
                device_id: prev.deviceId,
                ts_ms: packet.ts_ms,
                event_type: 'FALSE_ALARM',
                ai_label: 'FALSE_ALARM',
                ai_confidence: nextAi.confidence,
                ai_reason: nextAi.reason,
                ai_inference_ms: nextAi.inference_ms,
                ai_model_version: nextAi.model_version,
                peak_acc_g: nextAi.features.peak_acc_g,
                max_linear_acc_g: nextAi.features.max_linear_acc_g,
                max_tilt_deg: nextAi.features.max_tilt_deg,
                delta_pitch_deg: nextAi.features.delta_pitch_deg,
                delta_roll_deg: nextAi.features.delta_roll_deg,
                post_impact_stillness_s:
                  nextAi.features.post_impact_stillness_s,
                batt_pct: packet.batt_pct,
                wifi_rssi: packet.wifi_rssi,
                offline_sync: false,
                acknowledged: true,
                acknowledged_at_ms: now,
              };
            }

            const nextLogs =
              anomalyToPersist &&
              !prev.logs.some((l) => l.log_id === anomalyToPersist!.log_id)
                ? [anomalyToPersist, ...prev.logs].slice(0, 200)
                : prev.logs;

            return {
              live: packet,
              lastPacketReceivedAtMs: effectiveLastRxMs,
              heartbeatAgeMs: effectiveAgeMs,
              connectionStatus: effectiveStatus,
              buffer: nextBuffer,
              aiPrediction: nextAi,
              logs: nextLogs,
              cancelledDismissedAtMs:
                packet.device_state === 'CANCELLED'
                  ? prev.cancelledDismissedAtMs
                  : null,
              eepromSync: {
                ...prev.eepromSync,
                pending_count: packet.offline_pending_count,
              },
            };
          });

          if (anomalyToPersist) {
            void firebaseAdapter
              .saveAnomalyLog(anomalyToPersist)
              .catch(() => undefined);
          }
        },
        onPresenceChange: (presence) => {
          set({ presence });
        },
        onHistoryEntry: (entry) => {
          let historyLogToPersist: AnomalyLog | null = null;

          set((prev) => {
            const exists = prev.historyEntries.some(
              (item) =>
                (entry.id && item.id === entry.id) ||
                (item.seq === entry.seq && item.ts_ms === entry.ts_ms),
            );
            const nextHistory = exists
              ? prev.historyEntries
              : [entry, ...prev.historyEntries]
                  .sort((a, b) => b.ts_ms - a.ts_ms)
                  .slice(0, 120);

            if (entry.offline_sync) {
              const logId = `eeprom_${prev.deviceId}_${entry.ts_ms}_${entry.seq}`;
              if (!prev.logs.some((l) => l.log_id === logId)) {
                historyLogToPersist = {
                  log_id: logId,
                  device_id: prev.deviceId,
                  ts_ms: entry.ts_ms,
                  event_type: 'EEPROM_SYNC',
                  ai_label:
                    entry.device_state === 'FALL_ALERT'
                      ? 'FALL'
                      : entry.device_state === 'SOS_MANUAL'
                        ? 'SOS_MANUAL'
                        : 'NORMAL',
                  ai_confidence: entry.device_state === 'FALL_ALERT' ? 92 : 95,
                  ai_reason: `Rekaman sinkronisasi EEPROM CAT24C256 (acc ${entry.acc_g.toFixed(2)}g, pitch ${entry.pitch.toFixed(1)}°, roll ${entry.roll.toFixed(1)}°)`,
                  ai_inference_ms: prev.aiPrediction.inference_ms,
                  ai_model_version: prev.activeAiModel.modelId,
                  peak_acc_g: entry.acc_g,
                  max_linear_acc_g: entry.linear_acc_g,
                  max_tilt_deg: roundTo(
                    Math.hypot(entry.pitch, entry.roll),
                    1,
                  ),
                  delta_pitch_deg: roundTo(Math.abs(entry.pitch), 1),
                  delta_roll_deg: roundTo(Math.abs(entry.roll), 1),
                  post_impact_stillness_s:
                    entry.device_state === 'FALL_ALERT' ? 2.0 : 0.0,
                  batt_pct: entry.batt_pct,
                  wifi_rssi: entry.wifi_rssi,
                  offline_sync: true,
                  acknowledged: false,
                  acknowledged_at_ms: null,
                };
              }
            } else if (
              entry.device_state === 'FALL_ALERT' ||
              entry.device_state === 'SOS_MANUAL' ||
              entry.device_state === 'CANCELLED'
            ) {
              // Pastikan kejadian penting dari RTDB /history saat browser tutup tetap tampil di Riwayat Web
              const eventType = entry.device_state;
              const logId = `rtdb_${prev.deviceId}_${eventType.toLowerCase()}_${entry.ts_ms}_${entry.seq}`;
              const alreadyLogged = prev.logs.some(
                (l) =>
                  l.log_id === logId ||
                  (l.event_type === eventType &&
                    Math.abs(l.ts_ms - entry.ts_ms) < 8000),
              );
              if (!alreadyLogged) {
                const isSos = eventType === 'SOS_MANUAL';
                const isCancelled = eventType === 'CANCELLED';
                historyLogToPersist = {
                  log_id: logId,
                  device_id: prev.deviceId,
                  ts_ms: entry.ts_ms,
                  event_type: eventType,
                  ai_label: isSos
                    ? 'SOS_MANUAL'
                    : isCancelled
                      ? 'FALSE_ALARM'
                      : 'FALL',
                  ai_confidence: isSos ? 100 : isCancelled ? 90 : 94,
                  ai_reason: isSos
                    ? 'SOS Manual tercatat di RTDB /history dari ESP32'
                    : isCancelled
                      ? 'Pembatalan alarm tombol BACK tercatat di RTDB /history'
                      : `Kejadian jatuh tercatat di RTDB /history (acc ${entry.acc_g.toFixed(2)}g, pitch ${entry.pitch.toFixed(1)}°, roll ${entry.roll.toFixed(1)}°)`,
                  ai_inference_ms: prev.aiPrediction.inference_ms,
                  ai_model_version: prev.activeAiModel.modelId,
                  peak_acc_g: entry.acc_g,
                  max_linear_acc_g: entry.linear_acc_g,
                  max_tilt_deg: roundTo(
                    Math.hypot(entry.pitch, entry.roll),
                    1,
                  ),
                  delta_pitch_deg: roundTo(Math.abs(entry.pitch), 1),
                  delta_roll_deg: roundTo(Math.abs(entry.roll), 1),
                  post_impact_stillness_s:
                    eventType === 'FALL_ALERT' ? 2.0 : 0.0,
                  batt_pct: entry.batt_pct,
                  wifi_rssi: entry.wifi_rssi,
                  offline_sync: false,
                  acknowledged: isCancelled,
                  acknowledged_at_ms: isCancelled ? entry.ts_ms : null,
                };
              }
            }

            const nextLogs = historyLogToPersist
              ? [historyLogToPersist, ...prev.logs]
                  .sort((a, b) => b.ts_ms - a.ts_ms)
                  .slice(0, 200)
              : prev.logs;

            return {
              historyEntries: nextHistory,
              logs: nextLogs,
            };
          });

          if (historyLogToPersist && entry.offline_sync) {
            void firebaseAdapter
              .saveAnomalyLog(historyLogToPersist)
              .catch(() => undefined);
          }
        },
        onConfigUpdate: (remoteConfig) => {
          set((prev) => ({
            config: {
              ...prev.config,
              ...remoteConfig,
            },
          }));
        },
        onSharedRtdbConfig: (sharedCfg) => {
          set((prev) => {
            const nextConfig: DeviceConfig = {
              ...prev.config,
              ...(sharedCfg.acc_threshold_g !== undefined
                ? { acc_threshold_g: sharedCfg.acc_threshold_g }
                : {}),
              ...(sharedCfg.tilt_threshold_deg !== undefined
                ? { tilt_threshold_deg: sharedCfg.tilt_threshold_deg }
                : {}),
              ...(sharedCfg.countdown_sec !== undefined
                ? { countdown_sec: sharedCfg.countdown_sec }
                : {}),
              ...(sharedCfg.updated_at_ms !== undefined
                ? { updated_at_ms: sharedCfg.updated_at_ms }
                : {}),
            };
            const nextTheme =
              sharedCfg.theme !== undefined
                ? sharedCfg.theme
                : prev.activeThemeId;
            if (sharedCfg.theme !== undefined) {
              persistWearableTheme(nextTheme);
            }

            const hasRemoteCaregiverPatch =
              sharedCfg.elderly_name !== undefined ||
              sharedCfg.emergency_phone !== undefined ||
              sharedCfg.telegram_handle !== undefined ||
              sharedCfg.preferred_channel !== undefined;

            const nextCaregiver: CaregiverContactSettings =
              hasRemoteCaregiverPatch
                ? {
                    ...prev.caregiverSettings,
                    ...(sharedCfg.elderly_name !== undefined
                      ? { elderlyName: sharedCfg.elderly_name }
                      : {}),
                    ...(sharedCfg.emergency_phone !== undefined
                      ? { emergencyPhone: sharedCfg.emergency_phone }
                      : {}),
                    ...(sharedCfg.telegram_handle !== undefined
                      ? { telegramHandle: sharedCfg.telegram_handle }
                      : {}),
                    ...(sharedCfg.preferred_channel !== undefined
                      ? { preferredChannel: sharedCfg.preferred_channel }
                      : {}),
                  }
                : prev.caregiverSettings;

            if (hasRemoteCaregiverPatch) {
              persistCaregiverSettings(nextCaregiver);
            }

            return {
              config: nextConfig,
              activeThemeId: nextTheme,
              caregiverSettings: nextCaregiver,
            };
          });
        },
        onAnomalyLogsLoaded: (remoteLogs) => {
          set((prev) => {
            const byId = new Map<string, AnomalyLog>();
            for (const item of remoteLogs) {
              byId.set(item.log_id, item);
            }
            for (const item of prev.logs) {
              if (!byId.has(item.log_id)) {
                byId.set(item.log_id, item);
              }
            }
            const merged = Array.from(byId.values())
              .sort((a, b) => b.ts_ms - a.ts_ms)
              .slice(0, 200);
            return { logs: merged };
          });
        },
        onQosBenchmarksLoaded: (remoteResults) => {
          set((prev) => {
            const nextByScenario = { ...prev.qosResultsByScenario };
            for (const res of remoteResults) {
              const existing = nextByScenario[res.scenario];
              if (!existing || res.created_at_ms > existing.created_at_ms) {
                nextByScenario[res.scenario] = res;
              }
            }
            const byRunId = new Map<string, QosBenchmarkResult>();
            for (const r of [...remoteResults, ...prev.qosRunHistory]) {
              byRunId.set(r.run_id, r);
            }
            const nextHistory = Array.from(byRunId.values())
              .sort((a, b) => b.created_at_ms - a.created_at_ms)
              .slice(0, 30);
            persistQosState(nextByScenario, nextHistory);
            return {
              qosResultsByScenario: nextByScenario,
              qosRunHistory: nextHistory,
            };
          });
        },
        onConnectionError: (message) => {
          set({ firebaseNotice: message });
        },
        onTransportStateChange: (connected) => {
          set({ firebaseRtdbConnected: connected });
        },
        onEepromFlushStart: (pendingCount) => {
          set((prev) => ({
            eepromSync: {
              ...prev.eepromSync,
              status: 'SYNCING',
              pending_count: pendingCount,
            },
          }));
        },
        onEepromFlushComplete: (flushedCount) => {
          set((prev) => ({
            eepromSync: {
              ...prev.eepromSync,
              status: 'SYNCED',
              pending_count: 0,
              flushed_total: prev.eepromSync.flushed_total + flushedCount,
              last_sync_ms: Date.now(),
            },
          }));
        },
      });
    }
  };

  const ensureHeartbeatMonitor = () => {
    if (heartbeatIntervalId !== null) return;
    heartbeatIntervalId = window.setInterval(() => {
      const state = get();
      if (!state.isInitialized) return;

      if (state.lastPacketReceivedAtMs === null) {
        if (state.connectionStatus !== 'OFFLINE') {
          set({ connectionStatus: 'OFFLINE', heartbeatAgeMs: null });
        }
        return;
      }

      const now = Date.now();
      const ageMs = now - state.lastPacketReceivedAtMs;
      let nextStatus: ConnectionStatus = 'ONLINE';

      if (ageMs >= state.config.offline_after_ms) {
        nextStatus = 'OFFLINE';
      } else if (ageMs >= state.config.stale_after_ms) {
        nextStatus = 'STALE';
      }

      if (nextStatus === 'OFFLINE') {
        // Explicitly insert null slot into the 60-sample buffer so ECharts displays honest offline gap
        set((prev) => ({
          connectionStatus: 'OFFLINE',
          heartbeatAgeMs: ageMs,
          buffer: [...prev.buffer, { ts_ms: now, sample: null }].slice(
            -MAX_BUFFER_SAMPLES,
          ),
        }));
      } else if (
        nextStatus !== state.connectionStatus ||
        Math.abs((state.heartbeatAgeMs ?? 0) - ageMs) >= 500
      ) {
        set({
          connectionStatus: nextStatus,
          heartbeatAgeMs: ageMs,
        });
      }
    }, 1000);
  };

  return {
    deviceId: INITIAL_DEVICE_ID,
    activeTab: 'live',
    dataSourceMode: INITIAL_DATA_SOURCE_MODE,
    isFirebaseReady: isFirebaseConfigured(),
    firebaseRtdbConnected: false,
    firebaseNotice: null,
    isInitialized: false,

    connectionStatus: 'OFFLINE',
    lastPacketReceivedAtMs: null,
    heartbeatAgeMs: null,
    live: null,
    presence: {
      connected: false,
      last_seen_ms: Date.now(),
      disconnect_reason: 'initializing',
    },

    buffer: [],
    historyEntries: [],

    config: DEFAULT_CONFIG,
    activeThemeId: INITIAL_THEME_ID,
    activeAiModel: INITIAL_DEPLOYED_MODEL,
    aiPrediction: createInitialPrediction(DEFAULT_CONFIG, INITIAL_DEPLOYED_MODEL),
    studioDataset: createCalibratedStarterDataset(),
    lastTrainingResult: null,
    logs: [],
    eepromSync: {
      status: 'IDLE',
      pending_count: 0,
      flushed_total: 0,
      last_sync_ms: null,
      threshold_saved_ms: null,
    },

    qosResultsByScenario: initialQos.byScenario,
    qosRunHistory: initialQos.history,

    isAlarmMuted: false,
    cancelledDismissedAtMs: null,
    caregiverSettings: INITIAL_CAREGIVER_SETTINGS,
    isContactModalOpen: false,
    lastTelegramBotAlert: null,

    commandTransactions: {
      FIND_ME_BUZZER: createIdleTransaction('FIND_ME_BUZZER'),
      ACK_RESET_ALERT: createIdleTransaction('ACK_RESET_ALERT'),
      SET_THRESHOLD: createIdleTransaction('SET_THRESHOLD'),
      SET_THEME: createIdleTransaction('SET_THEME'),
      CALIBRATE_POSTURE: createIdleTransaction('CALIBRATE_POSTURE'),
      SET_TEST_MODE: createIdleTransaction('SET_TEST_MODE'),
      REBOOT_DEVICE: createIdleTransaction('REBOOT_DEVICE'),
    },

    activePreset: 'NORMAL',
    ackMode: 'NORMAL',
    manualOverride: false,
    manualSliders: {
      pitch: 4.2,
      roll: -1.8,
      yaw: 142.5,
      acc_g: 1.02,
    },
    isSimulatorDrawerOpen: INITIAL_DATA_SOURCE_MODE === 'SIMULATOR',

    twinMode: 'TORSO',
    tareInverseQuat: null,

    initTelemetry: () => {
      if (get().isInitialized) return;
      set({ isInitialized: true });
      bindAdapter(get().dataSourceMode);
      ensureHeartbeatMonitor();
    },

    cleanupTelemetry: () => {
      if (activeAdapter) {
        activeAdapter.disconnect();
        activeAdapter = null;
      }
      if (serialAdapter.isPortOpen()) {
        serialAdapter.disconnect();
      }
      if (heartbeatIntervalId !== null) {
        window.clearInterval(heartbeatIntervalId);
        heartbeatIntervalId = null;
      }
      (Object.keys(confirmedResetTimers) as ActuatorCommandType[]).forEach((k) => {
        const timer = confirmedResetTimers[k];
        if (timer !== undefined) {
          window.clearTimeout(timer);
          delete confirmedResetTimers[k];
        }
      });
      set({ isInitialized: false });
    },

    setActiveTab: (tab) => set({ activeTab: tab }),

    setDeviceId: (rawDeviceId) => {
      const clean = sanitizeDeviceId(rawDeviceId);
      if (!clean) return false;

      const prevState = get();
      persistDeviceId(clean);

      set((prev) => ({
        deviceId: clean,
        config: {
          ...prev.config,
          device_id: clean,
        },
      }));

      if (prevState.isInitialized && clean !== prevState.deviceId) {
        if (prevState.dataSourceMode === 'LIVE_SERIAL') {
          serialAdapter.updateDeviceId(clean);
        } else {
          bindAdapter(prevState.dataSourceMode);
        }
      }
      return true;
    },

    setDataSourceMode: (mode) => {
      if (mode === get().dataSourceMode) return;

      if (mode === 'LIVE_HARDWARE') {
        const configStatus = getFirebaseConfigStatus();
        if (!configStatus.configured) {
          // Graceful fallback to Simulator Mode when .env is missing/incomplete
          set({
            dataSourceMode: 'SIMULATOR',
            isFirebaseReady: false,
            firebaseRtdbConnected: false,
            isSimulatorDrawerOpen: true,
            firebaseNotice: configStatus.reason,
          });
          return;
        }
      }

      if (mode === 'LIVE_SERIAL' && !serialAdapter.isPortOpen()) {
        set({
          firebaseNotice:
            'Port USB ESP32 belum dipilih. Buka menu Sambungkan ESP32 > USB-C Langsung terlebih dahulu.',
        });
        return;
      }

      persistDataSourceMode(mode);
      set({
        dataSourceMode: mode,
        isSimulatorDrawerOpen: mode === 'SIMULATOR',
        firebaseRtdbConnected: false,
        firebaseNotice: null,
      });
      bindAdapter(mode);
    },

    connectFirebase: (targetDeviceId) => {
      if (targetDeviceId !== undefined) {
        const clean = sanitizeDeviceId(targetDeviceId);
        if (!clean) return false;
        persistDeviceId(clean);
        set((prev) => ({
          deviceId: clean,
          config: {
            ...prev.config,
            device_id: clean,
          },
        }));
      }

      const configStatus = getFirebaseConfigStatus();
      if (!configStatus.configured) {
        set({
          dataSourceMode: 'SIMULATOR',
          isFirebaseReady: false,
          firebaseRtdbConnected: false,
          isSimulatorDrawerOpen: true,
          firebaseNotice: configStatus.reason,
        });
        return false;
      }

      persistDataSourceMode('LIVE_HARDWARE');
      set({
        dataSourceMode: 'LIVE_HARDWARE',
        isFirebaseReady: true,
        firebaseRtdbConnected: false,
        isSimulatorDrawerOpen: false,
        firebaseNotice: null,
      });
      bindAdapter('LIVE_HARDWARE');
      return true;
    },

    connectSerialStream: (targetDeviceId) => {
      if (targetDeviceId !== undefined) {
        const clean = sanitizeDeviceId(targetDeviceId);
        if (clean) {
          persistDeviceId(clean);
          set((prev) => ({
            deviceId: clean,
            config: {
              ...prev.config,
              device_id: clean,
            },
          }));
        }
      }

      if (!serialAdapter.isPortOpen()) {
        return false;
      }

      set({
        dataSourceMode: 'LIVE_SERIAL',
        firebaseRtdbConnected: false,
        isSimulatorDrawerOpen: false,
        firebaseNotice: null,
      });
      bindAdapter('LIVE_SERIAL');
      return true;
    },

    disconnectToSimulator: (notice) => {
      const wasMode = get().dataSourceMode;
      persistDataSourceMode('SIMULATOR');
      set({
        dataSourceMode: 'SIMULATOR',
        firebaseRtdbConnected: false,
        isSimulatorDrawerOpen: true,
        firebaseNotice: notice ?? null,
      });
      if (wasMode !== 'SIMULATOR') {
        bindAdapter('SIMULATOR');
      }
    },

    dismissFirebaseNotice: () => set({ firebaseNotice: null }),

    toggleAlarmMuted: () =>
      set((prev) => ({ isAlarmMuted: !prev.isAlarmMuted })),

    dismissCancelledBanner: () =>
      set({ cancelledDismissedAtMs: Date.now() }),

    updateCaregiverSettings: (patch) => {
      const prevState = get();
      const next: CaregiverContactSettings = {
        ...prevState.caregiverSettings,
        ...patch,
      };
      persistCaregiverSettings(next);
      set({ caregiverSettings: next });

      // Mirror non-secret caregiver contact fields to RTDB /devices/{id}/config when Firebase is active
      // (Bot Token, Chat ID & browser flags stay strictly local in localStorage)
      const hasSharedContactChange =
        patch.elderlyName !== undefined ||
        patch.emergencyPhone !== undefined ||
        patch.telegramHandle !== undefined ||
        patch.preferredChannel !== undefined;

      if (
        hasSharedContactChange &&
        prevState.dataSourceMode === 'LIVE_HARDWARE' &&
        activeAdapter?.saveSharedRtdbConfig
      ) {
        void activeAdapter
          .saveSharedRtdbConfig(prevState.deviceId, {
            elderly_name: next.elderlyName,
            emergency_phone: next.emergencyPhone,
            telegram_handle: next.telegramHandle,
            preferred_channel: next.preferredChannel,
          })
          .catch(() => undefined);
      }
    },

    setContactModalOpen: (open) => set({ isContactModalOpen: open }),

    setLastTelegramBotAlert: (status) => set({ lastTelegramBotAlert: status }),

    toggleSimulatorDrawer: (open) =>
      set((prev) => ({
        isSimulatorDrawerOpen:
          typeof open === 'boolean' ? open : !prev.isSimulatorDrawerOpen,
      })),

    setTwinMode: (mode) => set({ twinMode: mode }),

    calibrateZeroTare: () => {
      const currentLive = get().live;
      if (!currentLive) return;
      const inverse = invertQuaternion({
        qw: currentLive.qw,
        qx: currentLive.qx,
        qy: currentLive.qy,
        qz: currentLive.qz,
      });
      set({ tareInverseQuat: inverse });
    },

    resetZeroTare: () => set({ tareInverseQuat: null }),

    captureLiveSample: (label) => {
      const state = get();
      const features =
        state.live !== null
          ? extractBno055WindowFeatures(state.live, state.buffer, state.config)
          : state.aiPrediction.features;

      const sample: TrainingSample = {
        id: `live_${Date.now()}_${Math.floor(Math.random() * 900 + 100)}`,
        label,
        source: 'LIVE_CAPTURE',
        captured_at_ms: Date.now(),
        features: { ...features },
      };

      set((prev) => ({
        studioDataset: [sample, ...prev.studioDataset],
      }));
      return sample;
    },

    loadStarterDataset: () =>
      set({
        studioDataset: createCalibratedStarterDataset(),
      }),

    setStudioDataset: (samples) => set({ studioDataset: samples }),

    appendStudioDataset: (samples) =>
      set((prev) => ({
        studioDataset: [...samples, ...prev.studioDataset],
      })),

    removeStudioSample: (id) =>
      set((prev) => ({
        studioDataset: prev.studioDataset.filter((s) => s.id !== id),
      })),

    clearStudioDataset: () => set({ studioDataset: [] }),

    setLastTrainingResult: (result) => set({ lastTrainingResult: result }),

    deployAiModel: (artifact) => {
      saveDeployedMlpModel(artifact);
      set((prev) => {
        const nextConfig: DeviceConfig = {
          ...prev.config,
          active_ai_model_id: artifact.modelId,
          active_ai_model_name: artifact.modelName,
          active_ai_f1_score: roundTo(artifact.metrics.macroF1 / 100, 4),
          updated_at_ms: Date.now(),
        };

        if (activeAdapter?.saveDeviceConfig) {
          void activeAdapter.saveDeviceConfig(nextConfig).catch(() => undefined);
        }

        const nextPrediction =
          prev.live !== null
            ? evaluateLiveMlp(prev.live, prev.buffer, nextConfig, artifact)
            : createInitialPrediction(nextConfig, artifact);

        return {
          activeAiModel: artifact,
          config: nextConfig,
          aiPrediction: nextPrediction,
        };
      });
    },

    resetAiModelToDefault: () => {
      clearDeployedMlpModel();
      set((prev) => {
        const nextConfig: DeviceConfig = {
          ...prev.config,
          active_ai_model_id: DEFAULT_MLP_ARTIFACT.modelId,
          active_ai_model_name: DEFAULT_MLP_ARTIFACT.modelName,
          active_ai_f1_score: roundTo(
            DEFAULT_MLP_ARTIFACT.metrics.macroF1 / 100,
            4,
          ),
          updated_at_ms: Date.now(),
        };
        if (activeAdapter?.saveDeviceConfig) {
          void activeAdapter.saveDeviceConfig(nextConfig).catch(() => undefined);
        }
        const nextPrediction =
          prev.live !== null
            ? evaluateLiveMlp(
                prev.live,
                prev.buffer,
                nextConfig,
                DEFAULT_MLP_ARTIFACT,
              )
            : createInitialPrediction(nextConfig, DEFAULT_MLP_ARTIFACT);

        return {
          activeAiModel: DEFAULT_MLP_ARTIFACT,
          config: nextConfig,
          aiPrediction: nextPrediction,
        };
      });
    },

    recordQosBenchmarkResult: (result) => {
      if (activeAdapter?.saveQosBenchmark) {
        void activeAdapter.saveQosBenchmark(result).catch(() => undefined);
      }
      set((prev) => {
        const nextByScenario = {
          ...prev.qosResultsByScenario,
          [result.scenario]: result,
        };
        const nextHistory = [result, ...prev.qosRunHistory].slice(0, 30);
        persistQosState(nextByScenario, nextHistory);
        return {
          qosResultsByScenario: nextByScenario,
          qosRunHistory: nextHistory,
        };
      });
    },

    clearQosBenchmarks: () => {
      const empty: Record<QosScenarioId, QosBenchmarkResult | null> = {
        A_DEKAT_STABIL: null,
        B_JAUH_TEMBOK: null,
        C_INTERVAL_CEPAT: null,
      };
      persistQosState(empty, []);
      set({
        qosResultsByScenario: empty,
        qosRunHistory: [],
      });
    },

    sendCommand: async (request) => {
      const state = get();
      const { type } = request;

      if (confirmedResetTimers[type] !== undefined) {
        window.clearTimeout(confirmedResetTimers[type]);
        delete confirmedResetTimers[type];
      }

      const issuedTs = Date.now();
      const cmdId = `cmd_${issuedTs}`;

      const command: DeviceCommand = {
        cmd_id: cmdId,
        type,
        issued_ts_ms: issuedTs,
        issued_by: 'web_dashboard',
        buzzer_target: request.buzzer_target ?? null,
        acc_threshold_g: request.acc_threshold_g ?? null,
        tilt_threshold_deg: request.tilt_threshold_deg ?? null,
        countdown_sec: request.countdown_sec ?? null,
        ...(request.theme !== undefined && request.theme !== null
          ? { theme: Math.max(0, Math.min(4, Math.round(request.theme))) }
          : {}),
        ...(typeof request.test_mode === 'boolean'
          ? { test_mode: request.test_mode }
          : {}),
        ...(typeof request.reset === 'boolean'
          ? { reset: request.reset }
          : {}),
      };

      set((prev) => ({
        commandTransactions: {
          ...prev.commandTransactions,
          [type]: {
            cmd_id: cmdId,
            type,
            state: 'PENDING',
            issued_ts_ms: issuedTs,
            latency_ms: null,
            eeprom_saved: false,
            error_msg: null,
            last_request: request,
          },
        },
      }));

      if (!activeAdapter) {
        set((prev) => ({
          commandTransactions: {
            ...prev.commandTransactions,
            [type]: {
              ...prev.commandTransactions[type],
              state: 'TIMEOUT',
              error_msg:
                state.dataSourceMode === 'LIVE_HARDWARE'
                  ? 'Koneksi Firebase Live Hardware tidak aktif. Pastikan .env sudah terisi.'
                  : state.dataSourceMode === 'LIVE_SERIAL'
                    ? 'Port USB Serial tidak aktif. Sambungkan kembali kabel USB-C ESP32.'
                    : 'Adapter telemetri tidak aktif.',
            },
          },
        }));
        return;
      }

      let timeoutHandle: number | null = null;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = window.setTimeout(() => {
          reject(new Error('Timeout (>5000 ms) — tidak ada ACK dari ESP32'));
        }, COMMAND_TIMEOUT_MS);
      });

      try {
        const ack = await Promise.race([
          activeAdapter.sendCommand(state.deviceId, command, COMMAND_TIMEOUT_MS),
          timeoutPromise,
        ]);

        if (timeoutHandle !== null) window.clearTimeout(timeoutHandle);

        if (ack.status !== 'CONFIRMED' && ack.status !== 'OTA_STARTED') {
          throw new Error(ack.error_msg || `Perintah ditolak (${ack.status})`);
        }

        const ackReceivedAtMs = Date.now();
        const latencyMs = Math.max(1, ackReceivedAtMs - issuedTs);
        let configToPersist: DeviceConfig | null = null;
        let themeToSync: number | null = null;

        set((prev) => {
          let nextConfig = prev.config;
          let nextEeprom = prev.eepromSync;
          let nextThemeId = prev.activeThemeId;

          if (type === 'SET_THRESHOLD') {
            nextConfig = {
              ...prev.config,
              acc_threshold_g:
                request.acc_threshold_g ?? prev.config.acc_threshold_g,
              tilt_threshold_deg:
                request.tilt_threshold_deg ?? prev.config.tilt_threshold_deg,
              countdown_sec: request.countdown_sec ?? prev.config.countdown_sec,
              updated_at_ms: ack.applied_ts_ms,
            };
            configToPersist = nextConfig;
            if (ack.eeprom_saved) {
              nextEeprom = {
                ...prev.eepromSync,
                status: 'SYNCED',
                threshold_saved_ms: ack.applied_ts_ms,
                last_sync_ms: ack.applied_ts_ms,
              };
            }
          } else if (
            type === 'SET_THEME' &&
            typeof request.theme === 'number' &&
            Number.isFinite(request.theme)
          ) {
            nextThemeId = Math.max(0, Math.min(4, Math.round(request.theme)));
            themeToSync = nextThemeId;
            persistWearableTheme(nextThemeId);
          }

          const nextPrediction =
            prev.live !== null
              ? evaluateLiveMlp(
                  prev.live,
                  prev.buffer,
                  nextConfig,
                  prev.activeAiModel,
                )
              : prev.aiPrediction;

          return {
            config: nextConfig,
            activeThemeId: nextThemeId,
            aiPrediction: nextPrediction,
            eepromSync: nextEeprom,
            activePreset:
              type === 'ACK_RESET_ALERT' ? 'NORMAL' : prev.activePreset,
            commandTransactions: {
              ...prev.commandTransactions,
              [type]: {
                cmd_id: cmdId,
                type,
                state: 'CONFIRMED',
                issued_ts_ms: issuedTs,
                latency_ms: latencyMs,
                eeprom_saved: ack.eeprom_saved,
                error_msg: null,
                last_request: request,
              },
            },
          };
        });

        if (configToPersist && activeAdapter?.saveDeviceConfig) {
          void activeAdapter
            .saveDeviceConfig(configToPersist)
            .catch(() => undefined);
        }
        if (themeToSync !== null && activeAdapter?.saveSharedRtdbConfig) {
          void activeAdapter
            .saveSharedRtdbConfig(state.deviceId, { theme: themeToSync })
            .catch(() => undefined);
        }

        confirmedResetTimers[type] = window.setTimeout(() => {
          delete confirmedResetTimers[type];
          set((prev) => {
            if (prev.commandTransactions[type].cmd_id !== cmdId) return prev;
            return {
              commandTransactions: {
                ...prev.commandTransactions,
                [type]: {
                  ...prev.commandTransactions[type],
                  state: 'IDLE',
                },
              },
            };
          });
        }, CONFIRMED_RESET_MS);
      } catch (err) {
        if (timeoutHandle !== null) window.clearTimeout(timeoutHandle);
        const message =
          err instanceof Error
            ? err.message
            : 'Timeout (>5000 ms) — gagal menerima ACK';

        set((prev) => ({
          commandTransactions: {
            ...prev.commandTransactions,
            [type]: {
              ...prev.commandTransactions[type],
              state: 'TIMEOUT',
              latency_ms: null,
              eeprom_saved: false,
              error_msg: message,
            },
          },
        }));
      }
    },

    retryCommand: async (type) => {
      const tx = get().commandTransactions[type];
      if (!tx.last_request) return;
      await get().sendCommand(tx.last_request);
    },

    resetCommandState: (type) => {
      if (confirmedResetTimers[type] !== undefined) {
        window.clearTimeout(confirmedResetTimers[type]);
        delete confirmedResetTimers[type];
      }
      set((prev) => ({
        commandTransactions: {
          ...prev.commandTransactions,
          [type]: createIdleTransaction(type),
        },
      }));
    },

    applySimulatorPreset: (preset) => {
      if (get().dataSourceMode !== 'SIMULATOR') {
        get().setDataSourceMode('SIMULATOR');
      }
      set({
        activePreset: preset,
        manualOverride: false,
        cancelledDismissedAtMs: null,
      });
      simulatorAdapter.applyPreset(preset);
    },

    updateManualSlider: (field, value) => {
      if (get().dataSourceMode !== 'SIMULATOR') return;
      const next = { ...get().manualSliders, [field]: value };
      set({
        manualOverride: true,
        manualSliders: next,
      });
      simulatorAdapter.setManualSliders({ [field]: value });
    },

    releaseManualSliders: () => {
      set({ manualOverride: false });
      simulatorAdapter.releaseManualOverride();
    },

    setSimulatorAckMode: (mode) => {
      set({ ackMode: mode });
      simulatorAdapter.setAckMode(mode);
    },

    triggerSimulatorReconnect: () => {
      simulatorAdapter.triggerImmediateReconnect();
    },

    simulatePhysicalBack: () => {
      simulatorAdapter.simulatePhysicalBackButton();
    },

    clearLogs: () => set({ logs: [] }),
  };
});
