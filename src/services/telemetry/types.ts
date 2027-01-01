import type {
  AnomalyLog,
  CommandAck,
  DataSourceMode,
  DeviceCommand,
  DeviceConfig,
  EmergencyContactChannel,
  HistoryEntry,
  LiveTelemetry,
  ManualSliderValues,
  PresenceState,
  QosBenchmarkResult,
  SimulatorAckMode,
  SimulatorPresetId,
} from '../../types/telemetry';

export interface SharedRtdbConfigSnapshot {
  acc_threshold_g?: number;
  tilt_threshold_deg?: number;
  countdown_sec?: number;
  theme?: number;
  elderly_name?: string;
  emergency_phone?: string;
  telegram_handle?: string;
  preferred_channel?: EmergencyContactChannel;
  updated_at_ms?: number;
}

export interface TelemetryAdapterCallbacks {
  onLiveData: (data: LiveTelemetry) => void;
  onPresenceChange: (presence: PresenceState) => void;
  onHistoryEntry?: (entry: HistoryEntry) => void;
  onAnomalyLog?: (log: AnomalyLog) => void;
  onAnomalyLogsLoaded?: (logs: AnomalyLog[]) => void;
  onQosBenchmarksLoaded?: (results: QosBenchmarkResult[]) => void;
  onConfigUpdate?: (config: DeviceConfig) => void;
  onSharedRtdbConfig?: (config: SharedRtdbConfigSnapshot) => void;
  onConnectionError?: (message: string) => void;
  onTransportStateChange?: (connected: boolean) => void;
  onEepromFlushStart?: (pendingCount: number) => void;
  onEepromFlushComplete?: (flushedCount: number) => void;
}

/**
 * Abstract data source interface shared by SimulatorAdapter,
 * FirebaseAdapter (Wi-Fi Cloud), and SerialAdapter (USB-C Web Serial).
 * UI components never talk to Firebase or raw serial streams directly.
 */
export interface TelemetryAdapter {
  readonly mode: DataSourceMode;
  connect(deviceId: string, callbacks: TelemetryAdapterCallbacks): void;
  disconnect(): void;
  sendCommand(
    deviceId: string,
    command: DeviceCommand,
    timeoutMs?: number,
  ): Promise<CommandAck>;
  fetchDeviceConfig?(deviceId: string): Promise<DeviceConfig | null>;
  saveDeviceConfig?(config: DeviceConfig): Promise<void>;
  saveSharedRtdbConfig?(
    deviceId: string,
    patch: Omit<SharedRtdbConfigSnapshot, 'updated_at_ms'>,
  ): Promise<void>;
  fetchAnomalyLogs?(deviceId: string, limitCount?: number): Promise<AnomalyLog[]>;
  saveAnomalyLog?(log: AnomalyLog): Promise<void>;
  fetchQosBenchmarks?(
    deviceId: string,
    limitCount?: number,
  ): Promise<QosBenchmarkResult[]>;
  saveQosBenchmark?(result: QosBenchmarkResult): Promise<void>;
}

/** Optional simulator-only control methods exposed by SimulatorAdapter */
export interface SimulatorControlApi {
  applyPreset(preset: SimulatorPresetId): void;
  setManualSliders(values: Partial<ManualSliderValues>): void;
  releaseManualOverride(): void;
  setAckMode(mode: SimulatorAckMode): void;
  triggerImmediateReconnect(): void;
  simulatePhysicalBackButton(): void;
  syncThresholds(config: Pick<DeviceConfig, 'acc_threshold_g' | 'tilt_threshold_deg' | 'countdown_sec'>): void;
}
