import type {
  AckStatus,
  CalibrationLevel,
  CommandAck,
  CommandType,
  DeviceCommand,
  DeviceState,
  HardwareButton,
  LiveTelemetry,
} from '../../types/telemetry';
import { clamp, eulerToQuaternion, roundTo } from '../../utils/math';
import type { TelemetryAdapter, TelemetryAdapterCallbacks } from './types';

export const DEFAULT_SERIAL_BAUD_RATE = 115200;
const DEFAULT_ACK_TIMEOUT_MS = 5000;
const DEFAULT_WIFI_ACK_TIMEOUT_MS = 6000;
const MAX_SERIAL_LOG_LINES = 20;
const MAX_LINE_BUFFER_CHARS = 8192;

export interface SerialPortSummary {
  label: string;
  vendorIdHex: string | null;
  productIdHex: string | null;
  baudRate: number;
}

export interface SerialLogEntry {
  id: string;
  ts_ms: number;
  direction: 'RX' | 'TX' | 'SYS';
  text: string;
}

export interface SerialAdapterSnapshot {
  supported: boolean;
  isPortOpen: boolean;
  isStreaming: boolean;
  authorizedPortsCount: number;
  deviceId: string;
  baudRate: number;
  portSummary: SerialPortSummary | null;
  packetsReceived: number;
  lastPacketAtMs: number | null;
  lastError: string | null;
  logs: SerialLogEntry[];
}

export interface WifiProvisionInput {
  ssid: string;
  pass: string;
  device_id: string;
}

export interface WifiProvisionResult {
  ack: string;
  latencyMs: number;
}

export interface SerialAdcInfo {
  batt_adc_mv: number;
  batt_v: number;
  batt_pct: number;
  btn_adc_mv: number;
  btn_detected: HardwareButton;
  latencyMs: number;
}

export interface SerialIntervalResult {
  ms: number;
  latencyMs: number;
}

interface PendingCommandWaiter {
  cmdId: string;
  type: CommandType;
  resolve: (ack: CommandAck) => void;
  reject: (err: Error) => void;
  timerId: number;
}

interface PendingWifiWaiter {
  startedAtMs: number;
  resolve: (result: WifiProvisionResult) => void;
  reject: (err: Error) => void;
  timerId: number;
}

interface PendingAdcWaiter {
  startedAtMs: number;
  resolve: (result: SerialAdcInfo) => void;
  reject: (err: Error) => void;
  timerId: number;
}

interface PendingIntervalWaiter {
  startedAtMs: number;
  resolve: (result: SerialIntervalResult) => void;
  reject: (err: Error) => void;
  timerId: number;
}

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

const USB_VENDOR_LABELS: Record<number, string> = {
  0x10c4: 'Silicon Labs CP210x',
  0x1a86: 'WCH CH340/CH9102',
  0x0403: 'FTDI FT232',
  0x303a: 'Espressif ESP32 USB',
  0x2341: 'Arduino USB Serial',
};

export function isWebSerialSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serial' in navigator &&
    Boolean(navigator.serial)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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

function formatHexId(id: number | undefined): string | null {
  if (typeof id !== 'number' || !Number.isFinite(id)) return null;
  return `0x${id.toString(16).toUpperCase().padStart(4, '0')}`;
}

function describePort(port: SerialPort, baudRate: number): SerialPortSummary {
  const info = typeof port.getInfo === 'function' ? port.getInfo() : {};
  const vendorIdHex = formatHexId(info.usbVendorId);
  const productIdHex = formatHexId(info.usbProductId);
  const chipName =
    info.usbVendorId !== undefined
      ? USB_VENDOR_LABELS[info.usbVendorId]
      : undefined;

  const label = chipName
    ? `${chipName} (${vendorIdHex}:${productIdHex ?? '----'})`
    : vendorIdHex && productIdHex
      ? `ESP32 USB Serial (${vendorIdHex}:${productIdHex})`
      : 'ESP32 USB Serial Port';

  return {
    label,
    vendorIdHex,
    productIdHex,
    baudRate,
  };
}

function parseSerialLiveTelemetry(
  raw: Record<string, unknown>,
  fallbackSeq: number,
  bootApproxMs: number,
): LiveTelemetry | null {
  // Distinguish telemetry objects from command/ACK envelopes
  if ('cmd' in raw || 'ack' in raw) return null;

  const hasCoreField =
    typeof raw.acc_g === 'number' ||
    typeof raw.pitch === 'number' ||
    typeof raw.roll === 'number' ||
    typeof raw.device_state === 'string';

  if (!hasCoreField) return null;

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

  const now = Date.now();
  const rawTs = asFiniteNumber(raw.ts_ms, 0);
  // When Wi-Fi/NTP is unavailable during USB fallback demo, ESP32 may emit 0 or millis(); normalize to browser UTC epoch
  const tsMs = rawTs > 1_600_000_000_000 ? rawTs : now;
  const seq =
    typeof raw.seq === 'number' && Number.isFinite(raw.seq) && raw.seq >= 0
      ? Math.round(raw.seq)
      : fallbackSeq;
  const fwVersion =
    typeof raw.fw_version === 'string' && raw.fw_version.trim().length > 0
      ? raw.fw_version.trim()
      : undefined;
  const ipAddr =
    typeof raw.ip_addr === 'string' && raw.ip_addr.trim().length > 0
      ? raw.ip_addr.trim()
      : undefined;

  return {
    seq,
    ts_ms: tsMs,
    uptime_ms: Math.max(
      0,
      Math.round(asFiniteNumber(raw.uptime_ms, Math.max(0, now - bootApproxMs))),
    ),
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
    batt_pct: clamp(Math.round(asFiniteNumber(raw.batt_pct, 100)), 0, 100),
    batt_v: roundTo(asFiniteNumber(raw.batt_v, 4.1), 2),
    wifi_rssi: Math.round(asFiniteNumber(raw.wifi_rssi, 0)),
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

function parseSerialCommandAck(
  raw: Record<string, unknown>,
  expectedCmdId: string,
  expectedType: CommandType,
): CommandAck | null {
  const statusCandidate =
    typeof raw.status === 'string'
      ? raw.status
      : typeof raw.ack === 'string' &&
          VALID_ACK_STATUSES.has(raw.ack as AckStatus)
        ? raw.ack
        : raw.ack === 'CMD_CONFIRMED' || raw.ack === 'OK'
          ? 'CONFIRMED'
          : null;

  if (
    !statusCandidate ||
    !VALID_ACK_STATUSES.has(statusCandidate as AckStatus)
  ) {
    return null;
  }

  const rawCmdId = typeof raw.cmd_id === 'string' ? raw.cmd_id : null;
  const rawType =
    typeof raw.type === 'string' &&
    VALID_COMMAND_TYPES.has(raw.type as CommandType)
      ? (raw.type as CommandType)
      : null;

  if (rawCmdId !== null && rawCmdId !== expectedCmdId) {
    return null;
  }
  if (rawCmdId === null && rawType !== expectedType) {
    return null;
  }

  return {
    cmd_id: rawCmdId ?? expectedCmdId,
    type: rawType ?? expectedType,
    status: statusCandidate as AckStatus,
    applied_ts_ms: asFiniteNumber(raw.applied_ts_ms, Date.now()),
    eeprom_saved: asBoolean(raw.eeprom_saved, expectedType === 'SET_THRESHOLD'),
    error_msg: asString(raw.error_msg, asString(raw.error, '')),
  };
}

/**
 * Web Serial API TelemetryAdapter for direct USB-C ESP32 communication (115200 baud).
 * Supports:
 * 1. Wi-Fi provisioning over Serial (`SET_WIFI` -> `WIFI_SAVED`) while keeping a mini log.
 * 2. Direct `LiveTelemetry` NDJSON streaming matching `FIREBASE_SCHEMA.json` (offline Wi-Fi demo fallback).
 * 3. Bidirectional 1-line JSON downlink commands (`FIND_ME_BUZZER`, `ACK_RESET_ALERT`, `SET_THRESHOLD`).
 * 4. Clean `reader.cancel()` and `port.close()` teardown when switching modes or disconnecting.
 */
export class SerialAdapter implements TelemetryAdapter {
  public readonly mode = 'LIVE_SERIAL' as const;

  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private readLoopPromise: Promise<void> | null = null;
  private closingPromise: Promise<void> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  private portGeneration = 0;
  private baudRate = DEFAULT_SERIAL_BAUD_RATE;
  private portSummary: SerialPortSummary | null = null;
  private authorizedPortsCount = 0;
  private isStreaming = false;
  private callbacks: TelemetryAdapterCallbacks | null = null;
  private deviceId = 'wearable_01';

  private fallbackSeq = 0;
  private bootApproxMs = Date.now();
  private packetsReceived = 0;
  private lastPacketAtMs: number | null = null;
  private prevOfflinePendingCount = 0;
  private lastError: string | null = null;
  private logs: SerialLogEntry[] = [];
  private logSeq = 0;

  private pendingCommands: Map<string, PendingCommandWaiter> = new Map();
  private pendingWifiWaiter: PendingWifiWaiter | null = null;
  private pendingAdcWaiter: PendingAdcWaiter | null = null;
  private pendingIntervalWaiter: PendingIntervalWaiter | null = null;
  private disconnectEventHandler: (() => void) | null = null;

  private stateListeners: Set<() => void> = new Set();
  private cachedSnapshot: SerialAdapterSnapshot;

  constructor() {
    this.cachedSnapshot = this.buildSnapshot();
  }

  public isPortOpen(): boolean {
    return this.port !== null;
  }

  public getSnapshot = (): SerialAdapterSnapshot => {
    return this.cachedSnapshot;
  };

  public subscribe = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  };

  public clearLogs(): void {
    this.logs = [];
    this.notifyState();
  }

  public updateDeviceId(deviceId: string): void {
    this.deviceId = deviceId;
    this.notifyState();
  }

  /**
   * Silently checks previously granted Web Serial ports (`navigator.serial.getPorts()`)
   * without triggering an OS permission dialog.
   */
  public async refreshAuthorizedPorts(): Promise<number> {
    if (!isWebSerialSupported() || !navigator.serial) {
      this.authorizedPortsCount = 0;
      this.notifyState();
      return 0;
    }
    try {
      const ports = await navigator.serial.getPorts();
      this.authorizedPortsCount = ports.length;
      this.notifyState();
      return ports.length;
    } catch {
      return this.authorizedPortsCount;
    }
  }

  /**
   * Reopens the most recently authorized ESP32 USB port without showing the OS picker
   * (useful for 1-click recovery after accidental browser refresh during a demo).
   */
  public async reconnectLastAuthorizedPort(
    baudRate = DEFAULT_SERIAL_BAUD_RATE,
  ): Promise<SerialPortSummary> {
    if (!isWebSerialSupported() || !navigator.serial) {
      throw new Error(
        'Browser ini tidak mendukung Web Serial API. Gunakan Google Chrome atau Microsoft Edge versi desktop.',
      );
    }

    const ports = await navigator.serial.getPorts();
    this.authorizedPortsCount = ports.length;
    const targetPort = ports[ports.length - 1];
    if (!targetPort) {
      this.notifyState();
      throw new Error(
        'Belum ada port USB yang diizinkan sebelumnya. Klik "Pilih Port USB ESP32".',
      );
    }

    return this.openPortInternal(targetPort, baudRate);
  }

  public async requestAndOpenPort(
    baudRate = DEFAULT_SERIAL_BAUD_RATE,
  ): Promise<SerialPortSummary> {
    if (!isWebSerialSupported() || !navigator.serial) {
      const msg =
        'Browser ini tidak mendukung Web Serial API. Gunakan Google Chrome atau Microsoft Edge versi desktop.';
      this.lastError = msg;
      this.notifyState();
      throw new Error(msg);
    }

    // Request port immediately inside user gesture before any async teardown
    let selectedPort: SerialPort;
    try {
      selectedPort = await navigator.serial.requestPort();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        throw new Error('Pemilihan port USB dibatalkan oleh pengguna.');
      }
      const message =
        err instanceof Error
          ? `Gagal memilih port USB: ${err.message}`
          : 'Gagal memilih port USB ESP32.';
      this.lastError = message;
      this.notifyState();
      throw new Error(message);
    }

    const summary = await this.openPortInternal(selectedPort, baudRate);
    void this.refreshAuthorizedPorts();
    return summary;
  }

  private async openPortInternal(
    selectedPort: SerialPort,
    baudRate: number,
  ): Promise<SerialPortSummary> {
    // Wait for any prior close operation to finish
    if (this.closingPromise) {
      await this.closingPromise;
    }

    // If the user picked the exact same already-open port, reuse it cleanly
    if (this.port === selectedPort && this.portSummary) {
      this.lastError = null;
      this.appendLog('SYS', `Port sudah terbuka (${this.portSummary.label}).`);
      this.notifyState();
      return this.portSummary;
    }

    // Close previous port cleanly before opening the newly selected port
    if (this.port) {
      await this.closePortInternal('Mengganti port USB...');
    }

    try {
      await selectedPort.open({ baudRate });
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const friendly =
        rawMessage.toLowerCase().includes('already open')
          ? 'Port USB sedang digunakan aplikasi lain (mis. Arduino Serial Monitor). Tutup aplikasi tersebut lalu coba lagi.'
          : `Gagal membuka port pada ${baudRate} baud: ${rawMessage}`;
      this.lastError = friendly;
      this.appendLog('SYS', `ERR: ${friendly}`);
      this.notifyState();
      throw new Error(friendly);
    }

    const generation = ++this.portGeneration;
    this.port = selectedPort;
    this.baudRate = baudRate;
    this.portSummary = describePort(selectedPort, baudRate);
    this.packetsReceived = 0;
    this.lastPacketAtMs = null;
    this.prevOfflinePendingCount = 0;
    this.bootApproxMs = Date.now();
    this.lastError = null;

    const handlePhysicalDisconnect = () => {
      if (this.portGeneration !== generation) return;
      this.appendLog('SYS', 'Kabel USB ESP32 terputus secara fisik.');
      this.lastError = 'Kabel USB ESP32 terputus.';
      const activeCallbacks = this.callbacks;
      void this.closePortInternal('usb_disconnected').finally(() => {
        activeCallbacks?.onPresenceChange({
          connected: false,
          last_seen_ms: Date.now(),
          disconnect_reason: 'usb_disconnected',
        });
        activeCallbacks?.onTransportStateChange?.(false);
        activeCallbacks?.onConnectionError?.(
          'Koneksi USB Serial terputus. Sambungkan kembali kabel USB-C ESP32.',
        );
      });
    };

    this.disconnectEventHandler = handlePhysicalDisconnect;
    selectedPort.addEventListener('disconnect', handlePhysicalDisconnect);

    this.appendLog(
      'SYS',
      `Terhubung ke ${this.portSummary.label} @ ${baudRate} baud.`,
    );
    this.startReadLoop(selectedPort, generation);
    this.notifyState();

    if (this.isStreaming) {
      this.callbacks?.onTransportStateChange?.(true);
      this.callbacks?.onPresenceChange({
        connected: true,
        last_seen_ms: Date.now(),
        disconnect_reason: 'none',
      });
    }

    return this.portSummary;
  }

  public connect(deviceId: string, callbacks: TelemetryAdapterCallbacks): void {
    this.deviceId = deviceId;
    this.callbacks = callbacks;
    this.isStreaming = true;
    this.prevOfflinePendingCount = 0;

    if (!this.port) {
      callbacks.onTransportStateChange?.(false);
      callbacks.onPresenceChange({
        connected: false,
        last_seen_ms: Date.now(),
        disconnect_reason: 'serial_port_not_selected',
      });
      callbacks.onConnectionError?.(
        'Belum ada port USB ESP32 yang dibuka. Buka menu Sambungkan ESP32 > USB-C Langsung.',
      );
      this.notifyState();
      return;
    }

    this.lastError = null;
    this.appendLog(
      'SYS',
      `Stream USB langsung aktif untuk device ${deviceId} (menunggu baris JSON LiveTelemetry).`,
    );
    callbacks.onTransportStateChange?.(true);
    callbacks.onPresenceChange({
      connected: true,
      last_seen_ms: Date.now(),
      disconnect_reason: 'none',
    });
    this.notifyState();
  }

  public disconnect(): void {
    this.isStreaming = false;
    const prevCallbacks = this.callbacks;
    this.callbacks = null;
    prevCallbacks?.onTransportStateChange?.(false);

    // Cleanly cancel reader and close the serial port when switching modes or unmounting
    void this.closePortInternal('Mode sumber data diubah / port ditutup.');
  }

  public async closePort(): Promise<void> {
    this.isStreaming = false;
    const prevCallbacks = this.callbacks;
    this.callbacks = null;
    prevCallbacks?.onTransportStateChange?.(false);
    await this.closePortInternal('Port USB diputus oleh pengguna.');
  }

  public async sendWifiConfig(
    input: WifiProvisionInput,
    timeoutMs = DEFAULT_WIFI_ACK_TIMEOUT_MS,
  ): Promise<WifiProvisionResult> {
    if (!this.port || !this.port.writable) {
      throw new Error(
        'Port USB ESP32 belum terhubung. Klik "Pilih Port USB ESP32" terlebih dahulu.',
      );
    }

    const ssid = input.ssid.trim();
    const deviceId = input.device_id.trim();
    if (!ssid) {
      throw new Error('Wi-Fi SSID tidak boleh kosong.');
    }
    if (!deviceId) {
      throw new Error('Device ID tidak boleh kosong.');
    }

    // Cancel any stale Wi-Fi provisioning waiter
    if (this.pendingWifiWaiter) {
      window.clearTimeout(this.pendingWifiWaiter.timerId);
      this.pendingWifiWaiter.reject(
        new Error('Permintaan konfigurasi Wi-Fi sebelumnya digantikan.'),
      );
      this.pendingWifiWaiter = null;
    }

    const payload = {
      cmd: 'SET_WIFI',
      ssid,
      pass: input.pass,
      device_id: deviceId,
    };

    const maskedForLog = JSON.stringify({
      cmd: 'SET_WIFI',
      ssid,
      pass: input.pass ? '***' : '',
      device_id: deviceId,
    });

    const startedAtMs = Date.now();
    let waiterTimerId: number | null = null;

    const ackPromise = new Promise<WifiProvisionResult>((resolve, reject) => {
      const timerId = window.setTimeout(() => {
        if (this.pendingWifiWaiter?.timerId === timerId) {
          this.pendingWifiWaiter = null;
        }
        reject(
          new Error(
            `Timeout (>${timeoutMs} ms) — belum menerima {"ack":"WIFI_SAVED"} dari ESP32.`,
          ),
        );
      }, timeoutMs);

      waiterTimerId = timerId;
      this.pendingWifiWaiter = {
        startedAtMs,
        resolve,
        reject,
        timerId,
      };
    });

    try {
      await this.writeJsonLine(payload, maskedForLog);
    } catch (err) {
      if (waiterTimerId !== null) {
        this.clearPendingWifiWaiter(waiterTimerId);
      }
      throw err;
    }

    return ackPromise;
  }

  public sendCommand(
    _deviceId: string,
    command: DeviceCommand,
    timeoutMs = DEFAULT_ACK_TIMEOUT_MS,
  ): Promise<CommandAck> {
    if (!this.port || !this.port.writable || !this.isStreaming) {
      return Promise.reject(
        new Error(
          'SerialAdapter tidak aktif. Pastikan port USB ESP32 terhubung dan mode Stream USB aktif.',
        ),
      );
    }

    const payload: DeviceCommand = {
      cmd_id: command.cmd_id,
      type: command.type,
      issued_ts_ms: command.issued_ts_ms,
      issued_by: command.issued_by || 'web_dashboard_serial',
      buzzer_target: command.buzzer_target ?? null,
      acc_threshold_g: command.acc_threshold_g ?? null,
      tilt_threshold_deg: command.tilt_threshold_deg ?? null,
      countdown_sec: command.countdown_sec ?? null,
      ...(command.theme !== undefined && command.theme !== null
        ? { theme: Math.max(0, Math.min(4, Math.round(command.theme))) }
        : {}),
      ...(command.ota_url !== undefined ? { ota_url: command.ota_url } : {}),
      ...(typeof command.test_mode === 'boolean'
        ? { test_mode: command.test_mode }
        : {}),
      ...(typeof command.reset === 'boolean' ? { reset: command.reset } : {}),
    };

    return new Promise<CommandAck>((resolve, reject) => {
      const timerId = window.setTimeout(() => {
        this.pendingCommands.delete(command.cmd_id);
        reject(
          new Error(
            `Timeout (>${timeoutMs} ms) — ESP32 tidak mengirim ACK serial untuk ${command.type}`,
          ),
        );
      }, timeoutMs);

      this.pendingCommands.set(command.cmd_id, {
        cmdId: command.cmd_id,
        type: command.type,
        resolve,
        reject,
        timerId,
      });

      void this.writeJsonLine(payload).catch((err) => {
        const waiter = this.pendingCommands.get(command.cmd_id);
        if (waiter) {
          window.clearTimeout(waiter.timerId);
          this.pendingCommands.delete(command.cmd_id);
          reject(
            err instanceof Error
              ? err
              : new Error('Gagal menulis command JSON ke port USB Serial.'),
          );
        }
      });
    });
  }

  private clearPendingWifiWaiter(timerId: number): void {
    window.clearTimeout(timerId);
    if (this.pendingWifiWaiter && this.pendingWifiWaiter.timerId === timerId) {
      this.pendingWifiWaiter = null;
    }
  }

  private clearPendingAdcWaiter(timerId: number): void {
    window.clearTimeout(timerId);
    if (this.pendingAdcWaiter && this.pendingAdcWaiter.timerId === timerId) {
      this.pendingAdcWaiter = null;
    }
  }

  private clearPendingIntervalWaiter(timerId: number): void {
    window.clearTimeout(timerId);
    if (
      this.pendingIntervalWaiter &&
      this.pendingIntervalWaiter.timerId === timerId
    ) {
      this.pendingIntervalWaiter = null;
    }
  }

  /**
   * Sends `{"cmd":"READ_ADC"}` over USB Serial (matches `serial_bridge.cpp`)
   * to inspect raw LiPo ADC mV (GPIO 35) and 5-way button ladder mV (GPIO 34).
   */
  public async requestAdcInfo(timeoutMs = 3000): Promise<SerialAdcInfo> {
    if (!this.port || !this.port.writable) {
      throw new Error(
        'Port USB ESP32 belum terhubung. Buka Sambungkan ESP32 > USB-C Langsung terlebih dahulu.',
      );
    }

    if (this.pendingAdcWaiter) {
      window.clearTimeout(this.pendingAdcWaiter.timerId);
      this.pendingAdcWaiter.reject(
        new Error('Permintaan READ_ADC sebelumnya digantikan.'),
      );
      this.pendingAdcWaiter = null;
    }

    const startedAtMs = Date.now();
    let waiterTimerId: number | null = null;

    const promise = new Promise<SerialAdcInfo>((resolve, reject) => {
      const timerId = window.setTimeout(() => {
        if (this.pendingAdcWaiter?.timerId === timerId) {
          this.pendingAdcWaiter = null;
        }
        reject(
          new Error(
            `Timeout (>${timeoutMs} ms) — ESP32 tidak membalas {"ack":"ADC_INFO"}.`,
          ),
        );
      }, timeoutMs);

      waiterTimerId = timerId;
      this.pendingAdcWaiter = { startedAtMs, resolve, reject, timerId };
    });

    try {
      await this.writeJsonLine({ cmd: 'READ_ADC' });
    } catch (err) {
      if (waiterTimerId !== null) {
        this.clearPendingAdcWaiter(waiterTimerId);
      }
      throw err;
    }

    return promise;
  }

  /**
   * Sends `{"cmd":"SET_INTERVAL","ms":...}` (200..5000 ms) over USB Serial
   * to tune ESP32 live uplink rate (e.g. 250-500 ms for QoS Scenario C).
   */
  public async setUplinkInterval(
    ms: number,
    timeoutMs = 3000,
  ): Promise<SerialIntervalResult> {
    if (!this.port || !this.port.writable) {
      throw new Error(
        'Port USB ESP32 belum terhubung. Buka Sambungkan ESP32 > USB-C Langsung terlebih dahulu.',
      );
    }

    const clampedMs = clamp(Math.round(ms), 200, 5000);

    if (this.pendingIntervalWaiter) {
      window.clearTimeout(this.pendingIntervalWaiter.timerId);
      this.pendingIntervalWaiter.reject(
        new Error('Permintaan SET_INTERVAL sebelumnya digantikan.'),
      );
      this.pendingIntervalWaiter = null;
    }

    const startedAtMs = Date.now();
    let waiterTimerId: number | null = null;

    const promise = new Promise<SerialIntervalResult>((resolve, reject) => {
      const timerId = window.setTimeout(() => {
        if (this.pendingIntervalWaiter?.timerId === timerId) {
          this.pendingIntervalWaiter = null;
        }
        reject(
          new Error(
            `Timeout (>${timeoutMs} ms) — ESP32 tidak membalas {"ack":"INTERVAL_UPDATED"}.`,
          ),
        );
      }, timeoutMs);

      waiterTimerId = timerId;
      this.pendingIntervalWaiter = { startedAtMs, resolve, reject, timerId };
    });

    try {
      await this.writeJsonLine({ cmd: 'SET_INTERVAL', ms: clampedMs });
    } catch (err) {
      if (waiterTimerId !== null) {
        this.clearPendingIntervalWaiter(waiterTimerId);
      }
      throw err;
    }

    return promise;
  }

  private writeJsonLine(
    payload: unknown,
    customLogText?: string,
  ): Promise<void> {
    const serialized = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(`${serialized}\n`);
    const logLine = customLogText ?? serialized;

    const runWrite = async () => {
      const currentPort = this.port;
      if (!currentPort || !currentPort.writable) {
        throw new Error('Port USB tidak memiliki stream writable yang aktif.');
      }

      const writer = currentPort.writable.getWriter();
      try {
        await writer.write(bytes);
        this.appendLog('TX', logLine);
        this.notifyState();
      } finally {
        try {
          writer.releaseLock();
        } catch {
          // Ignore releaseLock errors if port disconnected mid-write
        }
      }
    };

    const next = this.writeQueue.then(runWrite, runWrite);
    this.writeQueue = next.catch(() => undefined);
    return next;
  }

  private startReadLoop(port: SerialPort, generation: number): void {
    const run = async () => {
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let lineBuffer = '';

      while (this.port === port && this.portGeneration === generation) {
        if (!port.readable) break;

        let reader: ReadableStreamDefaultReader<Uint8Array>;
        try {
          reader = port.readable.getReader();
        } catch {
          break;
        }
        this.reader = reader;

        try {
          while (this.port === port && this.portGeneration === generation) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;

            lineBuffer += decoder.decode(value, { stream: true });
            if (lineBuffer.length > MAX_LINE_BUFFER_CHARS) {
              lineBuffer = lineBuffer.slice(-MAX_LINE_BUFFER_CHARS);
            }

            let newlineIdx = lineBuffer.indexOf('\n');
            while (newlineIdx !== -1) {
              const rawLine = lineBuffer.slice(0, newlineIdx).replace(/\r$/, '').trim();
              lineBuffer = lineBuffer.slice(newlineIdx + 1);
              if (rawLine.length > 0) {
                this.handleIncomingLine(rawLine, generation);
              }
              newlineIdx = lineBuffer.indexOf('\n');
            }
          }
        } catch (err) {
          if (this.port === port && this.portGeneration === generation) {
            const msg = err instanceof Error ? err.message : String(err);
            this.lastError = `Stream baca serial terhenti: ${msg}`;
            this.appendLog('SYS', `ERR: ${msg}`);
            this.notifyState();
          }
        } finally {
          try {
            reader.releaseLock();
          } catch {
            // Ignore releaseLock cleanup errors
          }
          if (this.reader === reader) {
            this.reader = null;
          }
        }

        // Flush remaining decoder bytes once reader exits
        const tail = decoder.decode().trim();
        if (tail.length > 0 && this.portGeneration === generation) {
          this.handleIncomingLine(tail, generation);
        }
        break;
      }
    };

    this.readLoopPromise = run();
  }

  private handleIncomingLine(line: string, generation: number): void {
    if (this.portGeneration !== generation) return;

    this.appendLog('RX', line);

    const trimmed = line.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
      this.notifyState();
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      this.notifyState();
      return;
    }

    if (!isRecord(parsed)) {
      this.notifyState();
      return;
    }

    // 1. Check Wi-Fi / ADC / Interval serial ACKs
    if (typeof parsed.ack === 'string') {
      const ackVal = parsed.ack.toUpperCase();

      if (this.pendingAdcWaiter && ackVal === 'ADC_INFO') {
        const waiter = this.pendingAdcWaiter;
        this.pendingAdcWaiter = null;
        window.clearTimeout(waiter.timerId);
        waiter.resolve({
          batt_adc_mv: Math.round(asFiniteNumber(parsed.batt_adc_mv, 0)),
          batt_v: roundTo(asFiniteNumber(parsed.batt_v, 0), 2),
          batt_pct: clamp(Math.round(asFiniteNumber(parsed.batt_pct, 0)), 0, 100),
          btn_adc_mv: Math.round(asFiniteNumber(parsed.btn_adc_mv, 0)),
          btn_detected: asHardwareButton(parsed.btn_detected),
          latencyMs: Math.max(1, Date.now() - waiter.startedAtMs),
        });
        this.notifyState();
        return;
      }

      if (this.pendingIntervalWaiter && ackVal === 'INTERVAL_UPDATED') {
        const waiter = this.pendingIntervalWaiter;
        this.pendingIntervalWaiter = null;
        window.clearTimeout(waiter.timerId);
        waiter.resolve({
          ms: clamp(Math.round(asFiniteNumber(parsed.ms, 1000)), 200, 5000),
          latencyMs: Math.max(1, Date.now() - waiter.startedAtMs),
        });
        this.notifyState();
        return;
      }

      if (this.pendingWifiWaiter) {
        if (ackVal === 'WIFI_SAVED') {
          const waiter = this.pendingWifiWaiter;
          this.pendingWifiWaiter = null;
          window.clearTimeout(waiter.timerId);
          waiter.resolve({
            ack: parsed.ack,
            latencyMs: Math.max(1, Date.now() - waiter.startedAtMs),
          });
          this.notifyState();
          return;
        }
        if (ackVal === 'WIFI_ERROR' || ackVal === 'ERROR') {
          const waiter = this.pendingWifiWaiter;
          this.pendingWifiWaiter = null;
          window.clearTimeout(waiter.timerId);
          const errMsg = asString(
            parsed.error_msg,
            asString(parsed.error, 'ESP32 gagal menyimpan konfigurasi Wi-Fi.'),
          );
          waiter.reject(new Error(errMsg));
          this.notifyState();
          return;
        }
      }
    }

    // 2. Check Downlink Command ACK matching pending command transaction
    if (this.pendingCommands.size > 0) {
      for (const [cmdId, waiter] of this.pendingCommands.entries()) {
        const ack = parseSerialCommandAck(parsed, cmdId, waiter.type);
        if (ack) {
          window.clearTimeout(waiter.timerId);
          this.pendingCommands.delete(cmdId);
          waiter.resolve(ack);
          this.notifyState();
          return;
        }
      }
    }

    // 3. Parse LiveTelemetry packet matching FIREBASE_SCHEMA.json
    const packet = parseSerialLiveTelemetry(
      parsed,
      ++this.fallbackSeq,
      this.bootApproxMs,
    );
    if (packet) {
      this.packetsReceived += 1;
      this.lastPacketAtMs = Date.now();

      if (this.isStreaming && this.callbacks) {
        if (
          this.prevOfflinePendingCount === 0 &&
          packet.offline_pending_count > 0
        ) {
          this.callbacks.onEepromFlushStart?.(packet.offline_pending_count);
        } else if (
          this.prevOfflinePendingCount > 0 &&
          packet.offline_pending_count === 0
        ) {
          this.callbacks.onEepromFlushComplete?.(this.prevOfflinePendingCount);
        }
        this.prevOfflinePendingCount = packet.offline_pending_count;

        this.callbacks.onLiveData(packet);
        this.callbacks.onPresenceChange({
          connected: true,
          last_seen_ms: Date.now(),
          disconnect_reason: 'none',
        });
      }
    }

    this.notifyState();
  }

  private closePortInternal(reason: string): Promise<void> {
    const portToClose = this.port;
    const readerToCancel = this.reader;
    const loopPromise = this.readLoopPromise;
    const disconnectHandler = this.disconnectEventHandler;

    this.portGeneration += 1;
    this.port = null;
    this.reader = null;
    this.readLoopPromise = null;
    this.portSummary = null;
    this.disconnectEventHandler = null;
    this.prevOfflinePendingCount = 0;

    // Reject all in-flight command & Wi-Fi waiters immediately
    for (const waiter of this.pendingCommands.values()) {
      window.clearTimeout(waiter.timerId);
      waiter.reject(new Error(`Port USB ditutup sebelum ACK diterima (${reason}).`));
    }
    this.pendingCommands.clear();

    if (this.pendingWifiWaiter) {
      window.clearTimeout(this.pendingWifiWaiter.timerId);
      this.pendingWifiWaiter.reject(
        new Error(`Port USB ditutup sebelum konfirmasi Wi-Fi diterima (${reason}).`),
      );
      this.pendingWifiWaiter = null;
    }

    if (this.pendingAdcWaiter) {
      window.clearTimeout(this.pendingAdcWaiter.timerId);
      this.pendingAdcWaiter.reject(
        new Error(`Port USB ditutup sebelum ADC_INFO diterima (${reason}).`),
      );
      this.pendingAdcWaiter = null;
    }

    if (this.pendingIntervalWaiter) {
      window.clearTimeout(this.pendingIntervalWaiter.timerId);
      this.pendingIntervalWaiter.reject(
        new Error(`Port USB ditutup sebelum INTERVAL_UPDATED diterima (${reason}).`),
      );
      this.pendingIntervalWaiter = null;
    }

    if (!portToClose) {
      this.notifyState();
      return this.closingPromise ?? Promise.resolve();
    }

    if (disconnectHandler) {
      portToClose.removeEventListener('disconnect', disconnectHandler);
    }

    this.appendLog('SYS', `Menutup port USB: ${reason}`);
    this.notifyState();

    const teardown = (async () => {
      // 1. Cancel active reader so port.readable unlocks cleanly
      if (readerToCancel) {
        try {
          await readerToCancel.cancel();
        } catch {
          // Ignore cancel error if port already disconnected
        }
      }

      // 2. Wait for read loop's finally block to call reader.releaseLock()
      if (loopPromise) {
        await Promise.race([
          loopPromise.catch(() => undefined),
          new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
        ]);
      }

      // 3. Ensure any pending write finishes and releases writable lock
      await Promise.race([
        this.writeQueue.catch(() => undefined),
        new Promise<void>((resolve) => window.setTimeout(resolve, 800)),
      ]);

      // 4. Close the Web Serial port
      try {
        await portToClose.close();
      } catch {
        // Ignore close error if USB cable was physically pulled
      }
    })();

    this.closingPromise = teardown.finally(() => {
      if (this.closingPromise === teardown) {
        this.closingPromise = null;
      }
      this.notifyState();
    });

    return this.closingPromise;
  }

  private appendLog(direction: SerialLogEntry['direction'], text: string): void {
    const clipped = text.length > 180 ? `${text.slice(0, 177)}...` : text;
    const entry: SerialLogEntry = {
      id: `ser_${Date.now()}_${++this.logSeq}`,
      ts_ms: Date.now(),
      direction,
      text: clipped,
    };
    this.logs = [...this.logs, entry].slice(-MAX_SERIAL_LOG_LINES);
  }

  private buildSnapshot(): SerialAdapterSnapshot {
    return {
      supported: isWebSerialSupported(),
      isPortOpen: this.port !== null,
      isStreaming: this.isStreaming && this.port !== null,
      authorizedPortsCount: this.authorizedPortsCount,
      deviceId: this.deviceId,
      baudRate: this.baudRate,
      portSummary: this.portSummary,
      packetsReceived: this.packetsReceived,
      lastPacketAtMs: this.lastPacketAtMs,
      lastError: this.lastError,
      logs: this.logs,
    };
  }

  private notifyState(): void {
    this.cachedSnapshot = this.buildSnapshot();
    this.stateListeners.forEach((listener) => {
      try {
        listener();
      } catch {
        // Isolate subscriber exceptions
      }
    });
  }
}

export const serialAdapter = new SerialAdapter();
