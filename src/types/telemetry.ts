/**
 * Shared TypeScript Telemetry Contracts — LanSia IoT
 * 100% aligned with FIREBASE_SCHEMA.json (v1.0.0) & FIRMWARE_SYNC.md
 * Flat snake_case keys shared across ESP32 firmware, Web Dashboard, and Mobile App.
 */

export type DeviceState =
  | 'MONITORING'
  | 'PRE_ALARM_15S'
  | 'FALL_ALERT'
  | 'SOS_MANUAL'
  | 'CANCELLED';

export type HardwareButton = 'NONE' | 'UP' | 'DOWN' | 'BACK' | 'OK' | 'START';

export type ActuatorCommandType =
  | 'FIND_ME_BUZZER'
  | 'ACK_RESET_ALERT'
  | 'SET_THRESHOLD'
  | 'SET_THEME'
  | 'CALIBRATE_POSTURE'
  | 'SET_TEST_MODE'
  | 'REBOOT_DEVICE';

export type CommandType = ActuatorCommandType | 'PING' | 'OTA_UPDATE';

export type AckStatus = 'CONFIRMED' | 'OTA_STARTED' | 'REJECTED' | 'ERROR';

export type AiLabel = 'NORMAL' | 'FALSE_ALARM' | 'FALL' | 'SOS_MANUAL';

export type AnomalyEventType =
  | 'FALL_ALERT'
  | 'SOS_MANUAL'
  | 'FALSE_ALARM'
  | 'CANCELLED'
  | 'EEPROM_SYNC';

export type CalibrationLevel = 0 | 1 | 2 | 3;

export type ConnectionStatus = 'ONLINE' | 'STALE' | 'OFFLINE';

export type DataSourceMode = 'SIMULATOR' | 'LIVE_HARDWARE' | 'LIVE_SERIAL';

export type CommandTxState = 'IDLE' | 'PENDING' | 'CONFIRMED' | 'TIMEOUT';

export type QosScenarioId =
  | 'A_DEKAT_STABIL'
  | 'B_JAUH_TEMBOK'
  | 'C_INTERVAL_CEPAT';

export type DashboardTabId = 'live' | 'ai-studio' | 'history' | 'qos' | 'settings';

export type EmergencyContactChannel = 'ask' | 'whatsapp' | 'telegram' | 'phone';

export interface CaregiverContactSettings {
  elderlyName: string;
  emergencyPhone: string;
  telegramHandle: string;
  preferredChannel: EmergencyContactChannel;
  telegramBotToken: string;
  telegramChatId: string;
  autoSendTelegramBot: boolean;
  browserNotificationsEnabled: boolean;
}

export type SimulatorPresetId =
  | 'NORMAL'
  | 'FAST_SIT'
  | 'FULL_FALL'
  | 'FALL_CANCELLED'
  | 'SOS_LOW_BATT'
  | 'OFFLINE_EEPROM_SYNC';

export type SimulatorAckMode = 'NORMAL' | 'TIMEOUT';

/** RTDB: /devices/{deviceId}/presence */
export interface PresenceState {
  connected: boolean;
  last_seen_ms: number;
  disconnect_reason: string;
}

/** RTDB: /devices/{deviceId}/live */
export interface LiveTelemetry {
  seq: number;
  ts_ms: number;
  uptime_ms: number;
  device_state: DeviceState;
  sensor_type: 'BNO055';
  acc_g: number;
  linear_acc_g: number;
  pitch: number;
  roll: number;
  yaw: number;
  qw: number;
  qx: number;
  qy: number;
  qz: number;
  calib_sys: CalibrationLevel;
  calib_gyro: CalibrationLevel;
  calib_accel: CalibrationLevel;
  calib_mag: CalibrationLevel;
  batt_pct: number;
  batt_v: number;
  wifi_rssi: number;
  buzzer_on: boolean;
  countdown_rem_s: number;
  last_button: HardwareButton;
  offline_pending_count: number;
  fw_version?: string;
  ip_addr?: string;
  test_mode?: boolean;
  posture_calibrated?: boolean;
}

/** RTDB: /devices/{deviceId}/history/{pushId} */
export interface HistoryEntry {
  id?: string;
  seq: number;
  ts_ms: number;
  device_state: DeviceState;
  acc_g: number;
  linear_acc_g: number;
  pitch: number;
  roll: number;
  yaw: number;
  batt_pct: number;
  wifi_rssi: number;
  offline_sync: boolean;
}

/** RTDB: /devices/{deviceId}/commands/{cmd_id} */
export interface DeviceCommand {
  cmd_id: string;
  type: CommandType;
  issued_ts_ms: number;
  issued_by: string;
  buzzer_target: boolean | null;
  acc_threshold_g: number | null;
  tilt_threshold_deg: number | null;
  countdown_sec: number | null;
  theme?: number | null;
  ota_url?: string | null;
  test_mode?: boolean | null;
  reset?: boolean | null;
}

/** RTDB: /devices/{deviceId}/ack/{cmd_id} */
export interface CommandAck {
  cmd_id: string;
  type: CommandType;
  status: AckStatus;
  applied_ts_ms: number;
  eeprom_saved: boolean;
  error_msg: string;
}

/** Firestore: device_configs/{deviceId} */
export interface DeviceConfig {
  device_id: string;
  device_name: string;
  acc_threshold_g: number;
  tilt_threshold_deg: number;
  countdown_sec: number;
  stale_after_ms: number;
  offline_after_ms: number;
  active_ai_model_id: string;
  active_ai_model_name: string;
  active_ai_f1_score: number;
  updated_at_ms: number;
}

/** 6-feature window extracted from BNO055 stream */
export interface AiFeatureVector {
  peak_acc_g: number;
  max_linear_acc_g: number;
  max_tilt_deg: number;
  delta_pitch_deg: number;
  delta_roll_deg: number;
  post_impact_stillness_s: number;
}

/** Real-time web-side AI classification output */
export interface AiPrediction {
  label: AiLabel;
  confidence: number;
  probabilities: Record<AiLabel, number>;
  threshold_used: number;
  reason: string;
  inference_ms: number;
  model_version: string;
  ts_ms: number;
  features: AiFeatureVector;
}

/** Firestore: ai_anomaly_logs/{log_id} */
export interface AnomalyLog {
  log_id: string;
  device_id: string;
  ts_ms: number;
  event_type: AnomalyEventType;
  ai_label: AiLabel;
  ai_confidence: number;
  ai_reason: string;
  ai_inference_ms: number;
  ai_model_version: string;
  peak_acc_g: number;
  max_linear_acc_g: number;
  max_tilt_deg: number;
  delta_pitch_deg: number;
  delta_roll_deg: number;
  post_impact_stillness_s: number;
  batt_pct: number;
  wifi_rssi: number;
  offline_sync: boolean;
  acknowledged: boolean;
  acknowledged_at_ms: number | null;
}

/** Firestore: qos_benchmarks/{run_id} */
export interface QosBenchmarkResult {
  run_id: string;
  device_id: string;
  scenario: QosScenarioId;
  sample_count: number;
  avg_delay_ms: number;
  jitter_ms: number;
  packet_loss_pct: number;
  throughput_bps: number;
  created_at_ms: number;
}

/** Sliding 60-sample window slot; sample === null represents an offline/dropped gap */
export interface TelemetryBufferSlot {
  ts_ms: number;
  sample: LiveTelemetry | null;
}

/** Command input parameters before stamping cmd_id & issued_ts_ms */
export interface CommandRequestInput {
  type: ActuatorCommandType;
  buzzer_target?: boolean | null;
  acc_threshold_g?: number | null;
  tilt_threshold_deg?: number | null;
  countdown_sec?: number | null;
  theme?: number | null;
  test_mode?: boolean | null;
  reset?: boolean | null;
}

/** 4-state downlink transaction tracker per actuator command type */
export interface CommandTransaction {
  cmd_id: string | null;
  type: ActuatorCommandType;
  state: CommandTxState;
  issued_ts_ms: number | null;
  latency_ms: number | null;
  eeprom_saved: boolean;
  error_msg: string | null;
  last_request: CommandRequestInput | null;
}

export interface ManualSliderValues {
  pitch: number;
  roll: number;
  yaw: number;
  acc_g: number;
}

export interface EepromSyncState {
  status: 'IDLE' | 'SYNCING' | 'SYNCED';
  pending_count: number;
  flushed_total: number;
  last_sync_ms: number | null;
  threshold_saved_ms: number | null;
}
