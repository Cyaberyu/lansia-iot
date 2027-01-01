import { invertQuaternion, type Quaternion } from '../three/math';
import type { ConnectionStatus, LiveTelemetry } from '../telemetry';

export type TwinMode = 'TORSO' | 'WEARABLE';

export interface MobileTwinState {
  live: LiveTelemetry | null;
  config: {
    acc_threshold_g: number;
    tilt_threshold_deg: number;
    countdown_sec: number;
  };
  connectionStatus: ConnectionStatus;
  tareInverseQuat: Quaternion | null;
  twinMode: TwinMode;
  isDark: boolean;
  transparent: boolean;
  hideGrid: boolean;
  autoRotate: boolean;
}

const currentState: MobileTwinState = {
  live: {
    seq: 1,
    ts_ms: Date.now(),
    uptime_ms: 1000,
    device_state: 'MONITORING',
    sensor_type: 'BNO055',
    acc_g: 1.0,
    linear_acc_g: 0.04,
    pitch: 4.0,
    roll: -2.0,
    yaw: 20.0,
    qw: 0.9848,
    qx: -0.0172,
    qy: 0.0343,
    qz: 0.1704,
    calib_sys: 3,
    calib_gyro: 3,
    calib_accel: 2,
    calib_mag: 3,
    batt_pct: 84,
    batt_v: 4.02,
    wifi_rssi: -61,
    buzzer_on: false,
    countdown_rem_s: 0,
    last_button: 'NONE',
    offline_pending_count: 0,
    fw_version: '1.0.0',
    ip_addr: '192.168.1.42',
  },
  config: {
    acc_threshold_g: 2.5,
    tilt_threshold_deg: 60,
    countdown_sec: 15,
  },
  connectionStatus: 'ONLINE',
  tareInverseQuat: null,
  twinMode: 'TORSO',
  isDark: false,
  transparent: false,
  hideGrid: false,
  autoRotate: false,
};

type Listener = () => void;
const listeners = new Set<Listener>();

function emitChange() {
  listeners.forEach((fn) => fn());
}

export function subscribeMobileTwin(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function applyExternalUpdate(payload: Partial<MobileTwinState> & {
  acc_threshold_g?: number;
  tilt_threshold_deg?: number;
  countdown_sec?: number;
}) {
  if (payload.live !== undefined) {
    currentState.live = payload.live;
  }
  if (payload.connectionStatus) {
    currentState.connectionStatus = payload.connectionStatus;
  }
  if (payload.acc_threshold_g !== undefined) {
    currentState.config.acc_threshold_g = payload.acc_threshold_g;
  }
  if (payload.tilt_threshold_deg !== undefined) {
    currentState.config.tilt_threshold_deg = payload.tilt_threshold_deg;
  }
  if (payload.countdown_sec !== undefined) {
    currentState.config.countdown_sec = payload.countdown_sec;
  }
  let uiChanged = false;
  if (payload.twinMode && payload.twinMode !== currentState.twinMode) {
    currentState.twinMode = payload.twinMode;
    uiChanged = true;
  }
  if (payload.isDark !== undefined && payload.isDark !== currentState.isDark) {
    currentState.isDark = payload.isDark;
    uiChanged = true;
  }
  if (payload.transparent !== undefined && payload.transparent !== currentState.transparent) {
    currentState.transparent = payload.transparent;
    uiChanged = true;
  }
  if (payload.hideGrid !== undefined && payload.hideGrid !== currentState.hideGrid) {
    currentState.hideGrid = payload.hideGrid;
    uiChanged = true;
  }
  if (payload.autoRotate !== undefined && payload.autoRotate !== currentState.autoRotate) {
    currentState.autoRotate = payload.autoRotate;
    uiChanged = true;
  }
  if (uiChanged) {
    emitChange();
  }
}

export function calibrateMobileTare(): boolean {
  const live = currentState.live;
  if (!live) return false;
  currentState.tareInverseQuat = invertQuaternion({
    qw: live.qw,
    qx: live.qx,
    qy: live.qy,
    qz: live.qz,
  });
  emitChange();
  return true;
}

export function resetMobileTare() {
  currentState.tareInverseQuat = null;
  emitChange();
}

export const useTelemetryStore = {
  getState: (): MobileTwinState => currentState,
};
