import type {
  AnomalyLog,
  CalibrationLevel,
  CommandAck,
  DeviceCommand,
  DeviceConfig,
  DeviceState,
  HardwareButton,
  LiveTelemetry,
  ManualSliderValues,
  SimulatorAckMode,
  SimulatorPresetId,
} from '../../types/telemetry';
import {
  clamp,
  computeTiltAngleDeg,
  eulerToQuaternion,
  roundTo,
} from '../../utils/math';
import type {
  SimulatorControlApi,
  TelemetryAdapter,
  TelemetryAdapterCallbacks,
} from './types';

const DEFAULT_SLIDERS: ManualSliderValues = {
  pitch: 4.2,
  roll: -1.8,
  yaw: 142.5,
  acc_g: 1.02,
};

/**
 * 100% browser-local TelemetryAdapter implementing LanSia IoT Simulator Mode.
 * Zero network calls, zero Firebase quota usage.
 */
export class SimulatorAdapter implements TelemetryAdapter, SimulatorControlApi {
  public readonly mode = 'SIMULATOR' as const;

  private deviceId = 'wearable_01';
  private callbacks: TelemetryAdapterCallbacks | null = null;
  private isConnected = false;

  private tickTimerId: number | null = null;
  private scheduledTimers: Set<number> = new Set();

  private bootTsMs = Date.now();
  private seq = 1000;
  private tickIndex = 0;

  private activePreset: SimulatorPresetId = 'NORMAL';
  private ackMode: SimulatorAckMode = 'NORMAL';
  private manualOverride = false;
  private sliders: ManualSliderValues = { ...DEFAULT_SLIDERS };

  // Simulated hardware state
  private deviceState: DeviceState = 'MONITORING';
  private buzzerOn = false;
  private countdownRemS = 0;
  private lastButton: HardwareButton = 'NONE';
  private battPct = 84;
  private battV = 4.02;
  private wifiRssi = -61;
  private offlinePendingCount = 0;
  private isSimulatingOffline = false;

  private calibSys: CalibrationLevel = 3;
  private calibGyro: CalibrationLevel = 3;
  private calibAccel: CalibrationLevel = 3;
  private calibMag: CalibrationLevel = 3;

  // Dynamic thresholds mirrored in simulated EEPROM CAT24C256
  private accThresholdG = 2.5;
  private tiltThresholdDeg = 60;
  private countdownSec = 15;
  private activeThemeId = 0;
  private testMode = false;
  private postureCalibrated = true;

  private lastSliderEmitMs = 0;

  public connect(deviceId: string, callbacks: TelemetryAdapterCallbacks): void {
    this.disconnect();
    this.deviceId = deviceId;
    this.callbacks = callbacks;
    this.isConnected = true;
    this.bootTsMs = Date.now() - 480_000;

    const now = Date.now();
    this.callbacks.onPresenceChange({
      connected: true,
      last_seen_ms: now,
      disconnect_reason: 'none',
    });

    // Emit initial packet right away so dashboard immediately shows live data
    this.emitCurrentTick(false);

    // 1 Hz periodic stream matching ESP32 firmware (/live 1000 ms)
    this.tickTimerId = window.setInterval(() => {
      this.onPeriodicTick();
    }, 1000);
  }

  public disconnect(): void {
    this.isConnected = false;
    if (this.tickTimerId !== null) {
      window.clearInterval(this.tickTimerId);
      this.tickTimerId = null;
    }
    this.clearScheduledTimers();
    this.isSimulatingOffline = false;
    this.callbacks = null;
  }

  public syncThresholds(
    config: Pick<DeviceConfig, 'acc_threshold_g' | 'tilt_threshold_deg' | 'countdown_sec'>,
  ): void {
    this.accThresholdG = config.acc_threshold_g;
    this.tiltThresholdDeg = config.tilt_threshold_deg;
    this.countdownSec = config.countdown_sec;
  }

  public setAckMode(mode: SimulatorAckMode): void {
    this.ackMode = mode;
  }

  public setManualSliders(values: Partial<ManualSliderValues>): void {
    this.manualOverride = true;
    this.sliders = {
      pitch: clamp(values.pitch ?? this.sliders.pitch, -90, 90),
      roll: clamp(values.roll ?? this.sliders.roll, -90, 90),
      yaw: clamp(values.yaw ?? this.sliders.yaw, 0, 360),
      acc_g: clamp(values.acc_g ?? this.sliders.acc_g, 0.5, 5.0),
    };

    if (!this.isConnected || this.isSimulatingOffline) return;

    const now = Date.now();
    if (now - this.lastSliderEmitMs >= 60) {
      this.lastSliderEmitMs = now;
      this.emitCurrentTick(true);
    }
  }

  public releaseManualOverride(): void {
    this.manualOverride = false;
    if (this.isConnected && !this.isSimulatingOffline) {
      this.emitCurrentTick(false);
    }
  }

  public simulatePhysicalBackButton(): void {
    if (!this.isConnected || this.isSimulatingOffline) return;
    if (
      this.deviceState !== 'PRE_ALARM_15S' &&
      this.deviceState !== 'FALL_ALERT' &&
      this.deviceState !== 'SOS_MANUAL'
    ) {
      return;
    }

    this.clearScheduledTimers();
    this.lastButton = 'BACK';
    this.deviceState = 'CANCELLED';
    this.buzzerOn = false;
    this.countdownRemS = 0;
    this.sliders = { pitch: 11.4, roll: -2.6, yaw: this.sliders.yaw, acc_g: 1.04 };
    this.manualOverride = false;

    const packet = this.buildLivePacket();
    this.emitPacket(packet);
    this.emitAnomalyLog({
      event_type: 'CANCELLED',
      ai_label: 'FALSE_ALARM',
      ai_confidence: 91.2,
      ai_reason: 'Alarm dibatalkan manual oleh lansia melalui tombol fisik BACK',
      peak_acc_g: 3.34,
      max_linear_acc_g: 2.34,
      max_tilt_deg: 76.2,
      delta_pitch_deg: 70.4,
      delta_roll_deg: 14.8,
      post_impact_stillness_s: 1.2,
      offline_sync: false,
      acknowledged: true,
      acknowledged_at_ms: Date.now(),
    });
  }

  public applyPreset(preset: SimulatorPresetId): void {
    this.clearScheduledTimers();
    this.activePreset = preset;
    this.manualOverride = false;

    if (this.isSimulatingOffline && preset !== 'OFFLINE_EEPROM_SYNC') {
      this.isSimulatingOffline = false;
      this.offlinePendingCount = 0;
      this.callbacks?.onPresenceChange({
        connected: true,
        last_seen_ms: Date.now(),
        disconnect_reason: 'none',
      });
    }

    switch (preset) {
      case 'NORMAL':
        this.runPresetNormal();
        break;
      case 'FAST_SIT':
        this.runPresetFastSit();
        break;
      case 'FULL_FALL':
        this.runPresetFullFall();
        break;
      case 'FALL_CANCELLED':
        this.runPresetFallCancelled();
        break;
      case 'SOS_LOW_BATT':
        this.runPresetSosLowBatt();
        break;
      case 'OFFLINE_EEPROM_SYNC':
        this.runPresetOfflineEepromSync();
        break;
    }
  }

  public triggerImmediateReconnect(): void {
    if (!this.isConnected || !this.isSimulatingOffline) return;
    this.clearScheduledTimers();
    this.executeReconnectAndFlushEeprom();
  }

  public sendCommand(
    _deviceId: string,
    command: DeviceCommand,
    timeoutMs = 5000,
  ): Promise<CommandAck> {
    return new Promise((resolve, reject) => {
      if (!this.isConnected) {
        reject(new Error('Simulator sedang tidak aktif.'));
        return;
      }

      if (this.isSimulatingOffline) {
        const timer = this.schedule(() => {
          reject(new Error('Perangkat offline — ACK tidak diterima (>5000 ms)'));
        }, timeoutMs + 250);
        void timer;
        return;
      }

      if (this.ackMode === 'TIMEOUT') {
        // Intentionally exceed timeoutMs to test 4-state TIMEOUT + Retry UX
        this.schedule(() => {
          reject(new Error('Simulasi Timeout (>5000 ms) — ESP32 tidak merespons ACK'));
        }, timeoutMs + 400);
        return;
      }

      const latencyMs = 165 + Math.floor(Math.random() * 35); // ~180 ms realistic RTDB roundtrip
      this.schedule(() => {
        const appliedTs = Date.now();
        let eepromSaved = false;

        if (command.type === 'FIND_ME_BUZZER') {
          this.buzzerOn = command.buzzer_target ?? !this.buzzerOn;
          this.emitCurrentTick(false);
        } else if (command.type === 'ACK_RESET_ALERT') {
          this.clearScheduledTimers();
          this.deviceState = 'MONITORING';
          this.buzzerOn = false;
          this.countdownRemS = 0;
          this.lastButton = 'OK';
          this.activePreset = 'NORMAL';
          this.manualOverride = false;
          this.sliders = { ...DEFAULT_SLIDERS };
          this.emitCurrentTick(false);
        } else if (command.type === 'SET_THRESHOLD') {
          if (command.acc_threshold_g !== null) {
            this.accThresholdG = command.acc_threshold_g;
          }
          if (command.tilt_threshold_deg !== null) {
            this.tiltThresholdDeg = command.tilt_threshold_deg;
          }
          if (command.countdown_sec !== null) {
            this.countdownSec = command.countdown_sec;
          }
          eepromSaved = true;
        } else if (command.type === 'SET_THEME') {
          if (typeof command.theme === 'number' && command.theme >= 0 && command.theme <= 4) {
            this.activeThemeId = Math.round(command.theme);
          } else {
            resolve({
              cmd_id: command.cmd_id,
              type: command.type,
              status: 'REJECTED',
              applied_ts_ms: appliedTs,
              eeprom_saved: false,
              error_msg: 'theme harus bernilai 0..4',
            });
            return;
          }
        } else if (command.type === 'CALIBRATE_POSTURE') {
          this.postureCalibrated = !Boolean(command.reset);
          if (!command.reset) {
            this.sliders = { ...this.sliders, pitch: 0.4, roll: -0.2 };
          }
          this.emitCurrentTick(false);
        } else if (command.type === 'SET_TEST_MODE') {
          this.testMode =
            typeof command.test_mode === 'boolean'
              ? command.test_mode
              : !this.testMode;
          this.emitCurrentTick(false);
        } else if (command.type === 'REBOOT_DEVICE') {
          this.testMode = false;
          this.bootTsMs = Date.now();
          this.emitCurrentTick(false);
        }
        void this.activeThemeId;

        resolve({
          cmd_id: command.cmd_id,
          type: command.type,
          status: 'CONFIRMED',
          applied_ts_ms: appliedTs,
          eeprom_saved: eepromSaved,
          error_msg: '',
        });
      }, latencyMs);
    });
  }

  private runPresetNormal(): void {
    this.deviceState = 'MONITORING';
    this.buzzerOn = false;
    this.countdownRemS = 0;
    this.lastButton = 'NONE';
    this.battPct = 84;
    this.battV = 4.02;
    this.wifiRssi = -61;
    this.calibSys = 3;
    this.calibGyro = 3;
    this.calibAccel = 3;
    this.calibMag = 3;
    this.offlinePendingCount = 0;
    this.sliders = { ...DEFAULT_SLIDERS };

    this.emitCurrentTick(false);
  }

  private runPresetFastSit(): void {
    this.deviceState = 'MONITORING';
    this.buzzerOn = false;
    this.countdownRemS = 0;
    this.lastButton = 'NONE';
    this.battPct = 82;
    this.battV = 3.99;
    this.wifiRssi = -63;

    // Momentary spike > 2.6 g with moderate forward pitch (< 45 deg)
    const spikeAcc = roundTo(Math.max(2.78, this.accThresholdG + 0.28), 2);
    const spikePacket = this.buildLivePacket({
      acc_g: spikeAcc,
      linear_acc_g: roundTo(spikeAcc - 1.0, 2),
      pitch: 34.5,
      roll: 8.2,
      yaw: 146.0,
    });
    this.emitPacket(spikePacket);

    // Quick recovery to seated upright (< 45 deg) — AI rejects false alarm
    this.schedule(() => {
      if (!this.isConnected || this.activePreset !== 'FAST_SIT') return;
      this.sliders = { pitch: 12.8, roll: 2.4, yaw: 147.2, acc_g: 1.04 };
      const recoveryPacket = this.buildLivePacket({
        acc_g: 1.04,
        linear_acc_g: 0.06,
        pitch: 12.8,
        roll: 2.4,
        yaw: 147.2,
      });
      this.emitPacket(recoveryPacket);

      this.emitAnomalyLog({
        event_type: 'FALSE_ALARM',
        ai_label: 'FALSE_ALARM',
        ai_confidence: 92.4,
        ai_reason: `Peak ${spikeAcc.toFixed(2)}g sesaat, postur kembali tegak (12.8° < 45°) — ditolak anti-false alarm`,
        peak_acc_g: spikeAcc,
        max_linear_acc_g: roundTo(spikeAcc - 1.0, 2),
        max_tilt_deg: 35.4,
        delta_pitch_deg: 30.3,
        delta_roll_deg: 10.0,
        post_impact_stillness_s: 0.4,
        offline_sync: false,
        acknowledged: true,
        acknowledged_at_ms: Date.now(),
      });
    }, 1500);
  }

  private runPresetFullFall(): void {
    const impactAcc = roundTo(Math.max(3.48, this.accThresholdG + 0.98), 2);
    const fallPitch = roundTo(Math.max(78.6, this.tiltThresholdDeg + 18.6), 1);
    const fallRoll = 16.4;

    this.deviceState = 'PRE_ALARM_15S';
    this.buzzerOn = true;
    this.countdownRemS = this.countdownSec;
    this.lastButton = 'NONE';
    this.battPct = 81;
    this.battV = 3.98;
    this.wifiRssi = -64;
    this.sliders = { pitch: fallPitch, roll: fallRoll, yaw: 158.0, acc_g: impactAcc };

    const impactPacket = this.buildLivePacket({
      acc_g: impactAcc,
      linear_acc_g: roundTo(impactAcc - 1.0, 2),
      pitch: fallPitch,
      roll: fallRoll,
      yaw: 158.0,
      countdown_rem_s: this.countdownRemS,
    });
    this.emitPacket(impactPacket);

    // Post-impact stillness during countdown; transitions to FALL_ALERT at 0s
    this.schedule(() => {
      if (!this.isConnected || this.activePreset !== 'FULL_FALL') return;
      this.sliders = { pitch: fallPitch + 0.6, roll: fallRoll + 0.8, yaw: 159.2, acc_g: 1.01 };
    }, 1100);
  }

  private runPresetFallCancelled(): void {
    const impactAcc = 3.36;
    const fallPitch = 76.5;
    const fallRoll = 14.2;

    this.deviceState = 'PRE_ALARM_15S';
    this.buzzerOn = true;
    this.countdownRemS = this.countdownSec;
    this.lastButton = 'NONE';
    this.battPct = 83;
    this.battV = 4.0;
    this.wifiRssi = -62;
    this.sliders = { pitch: fallPitch, roll: fallRoll, yaw: 151.4, acc_g: impactAcc };

    const impactPacket = this.buildLivePacket({
      acc_g: impactAcc,
      linear_acc_g: roundTo(impactAcc - 1.0, 2),
      pitch: fallPitch,
      roll: fallRoll,
      yaw: 151.4,
      countdown_rem_s: this.countdownRemS,
    });
    this.emitPacket(impactPacket);

    this.schedule(() => {
      if (!this.isConnected || this.activePreset !== 'FALL_CANCELLED') return;
      this.sliders = { pitch: fallPitch, roll: fallRoll, yaw: 151.8, acc_g: 1.02 };
    }, 1000);

    // After 4 seconds of visible countdown, simulate physical BACK button press
    this.schedule(() => {
      if (!this.isConnected || this.activePreset !== 'FALL_CANCELLED') return;
      this.simulatePhysicalBackButton();
    }, 4200);
  }

  private runPresetSosLowBatt(): void {
    this.deviceState = 'SOS_MANUAL';
    this.buzzerOn = true;
    this.countdownRemS = 0;
    this.lastButton = 'START';
    this.battPct = 12;
    this.battV = 3.46;
    this.wifiRssi = -69;
    this.sliders = { pitch: 16.5, roll: -4.2, yaw: 138.0, acc_g: 1.08 };

    const packet = this.buildLivePacket();
    this.emitPacket(packet);

    this.emitAnomalyLog({
      event_type: 'SOS_MANUAL',
      ai_label: 'SOS_MANUAL',
      ai_confidence: 100.0,
      ai_reason: 'Tombol fisik START (SOS Manual) ditekan lansia · Baterai kritis 12% (3.46 V)',
      peak_acc_g: 1.08,
      max_linear_acc_g: 0.08,
      max_tilt_deg: computeTiltAngleDeg(16.5, -4.2),
      delta_pitch_deg: 12.1,
      delta_roll_deg: 3.4,
      post_impact_stillness_s: 0.0,
      offline_sync: false,
      acknowledged: false,
      acknowledged_at_ms: null,
    });
  }

  private runPresetOfflineEepromSync(): void {
    this.isSimulatingOffline = true;
    this.offlinePendingCount = 3;
    this.deviceState = 'MONITORING';
    this.buzzerOn = false;
    this.countdownRemS = 0;

    // Drop RTDB presence; stop emitting /live packets so heartbeat naturally crosses:
    // 0-5s Online -> 5-15s Stale -> >15s Offline (with null gaps in 60-sample buffer)
    this.callbacks?.onPresenceChange({
      connected: false,
      last_seen_ms: Date.now(),
      disconnect_reason: 'wifi_lost',
    });

    // After 21 seconds (~6 seconds in OFFLINE with clear null gaps), auto-reconnect & flush 3 EEPROM records
    this.schedule(() => {
      if (!this.isConnected || !this.isSimulatingOffline) return;
      this.executeReconnectAndFlushEeprom();
    }, 21_000);
  }

  private executeReconnectAndFlushEeprom(): void {
    this.isSimulatingOffline = false;
    this.wifiRssi = -65;
    this.offlinePendingCount = 3;

    this.callbacks?.onPresenceChange({
      connected: true,
      last_seen_ms: Date.now(),
      disconnect_reason: 'none',
    });
    this.callbacks?.onEepromFlushStart?.(3);

    // Immediately emit fresh live packet after reconnect
    this.emitCurrentTick(false);

    const bufferedRecords: Array<{
      offsetMs: number;
      acc: number;
      pitch: number;
      roll: number;
      reason: string;
      label: AnomalyLog['ai_label'];
      confidence: number;
    }> = [
      {
        offsetMs: 14_000,
        acc: 2.68,
        pitch: 42.1,
        roll: 11.4,
        reason: 'Rekaman EEPROM CAT24C256 #1 (saat offline): Guncangan 2.68g + Tilt 43.4°',
        label: 'FALSE_ALARM',
        confidence: 83.5,
      },
      {
        offsetMs: 9_000,
        acc: 3.24,
        pitch: 74.8,
        roll: 15.2,
        reason: 'Rekaman EEPROM CAT24C256 #2 (saat offline): Indikasi jatuh 3.24g + Tilt 75.2°',
        label: 'FALL',
        confidence: 91.8,
      },
      {
        offsetMs: 4_000,
        acc: 1.06,
        pitch: 14.2,
        roll: -3.1,
        reason: 'Rekaman EEPROM CAT24C256 #3 (saat offline): Pemulihan postur & sinkronisasi koneksi',
        label: 'NORMAL',
        confidence: 96.1,
      },
    ];

    // Flush 1 packet every 220ms (matching FIRMWARE_SYNC.md 150-200ms watchdog-safe flush)
    bufferedRecords.forEach((rec, index) => {
      this.schedule(() => {
        if (!this.isConnected) return;
        const eventTs = Date.now() - rec.offsetMs;
        this.offlinePendingCount = Math.max(0, 3 - (index + 1));

        this.callbacks?.onHistoryEntry?.({
          id: `eeprom_${eventTs}_${index + 1}`,
          seq: ++this.seq,
          ts_ms: eventTs,
          device_state: rec.label === 'FALL' ? 'FALL_ALERT' : 'MONITORING',
          acc_g: rec.acc,
          linear_acc_g: roundTo(Math.max(0, rec.acc - 1.0), 2),
          pitch: rec.pitch,
          roll: rec.roll,
          yaw: 144.0 + index * 2,
          batt_pct: this.battPct,
          wifi_rssi: this.wifiRssi,
          offline_sync: true,
        });

        this.emitAnomalyLog({
          ts_ms: eventTs,
          event_type: 'EEPROM_SYNC',
          ai_label: rec.label,
          ai_confidence: rec.confidence,
          ai_reason: rec.reason,
          peak_acc_g: rec.acc,
          max_linear_acc_g: roundTo(Math.max(0, rec.acc - 1.0), 2),
          max_tilt_deg: computeTiltAngleDeg(rec.pitch, rec.roll),
          delta_pitch_deg: roundTo(Math.abs(rec.pitch - 4.2), 1),
          delta_roll_deg: roundTo(Math.abs(rec.roll + 1.8), 1),
          post_impact_stillness_s: rec.label === 'FALL' ? 2.1 : 0.3,
          offline_sync: true,
          acknowledged: false,
          acknowledged_at_ms: null,
        });

        // Push updated live packet showing offline_pending_count decrementing to 0
        this.emitCurrentTick(false);

        if (index === bufferedRecords.length - 1) {
          this.activePreset = 'NORMAL';
          this.callbacks?.onEepromFlushComplete?.(bufferedRecords.length);
        }
      }, (index + 1) * 260);
    });
  }

  private onPeriodicTick(): void {
    if (!this.isConnected || this.isSimulatingOffline) return;

    this.tickIndex += 1;

    // Handle active 15-second pre-alarm countdown
    if (this.deviceState === 'PRE_ALARM_15S' && this.countdownRemS > 0) {
      this.countdownRemS -= 1;

      if (this.countdownRemS === 0) {
        this.deviceState = 'FALL_ALERT';
        this.buzzerOn = true;
        this.emitAnomalyLog({
          event_type: 'FALL_ALERT',
          ai_label: 'FALL',
          ai_confidence: 95.4,
          ai_reason: `Peak ${roundTo(Math.max(3.48, this.accThresholdG + 0.98), 2)}g + Tilt ${roundTo(computeTiltAngleDeg(this.sliders.pitch, this.sliders.roll), 1)}° + Diam ${this.countdownSec}s (Countdown habis)`,
          peak_acc_g: roundTo(Math.max(3.48, this.accThresholdG + 0.98), 2),
          max_linear_acc_g: roundTo(Math.max(2.48, this.accThresholdG - 0.02), 2),
          max_tilt_deg: computeTiltAngleDeg(this.sliders.pitch, this.sliders.roll),
          delta_pitch_deg: 74.4,
          delta_roll_deg: 18.2,
          post_impact_stillness_s: 3.1,
          offline_sync: false,
          acknowledged: false,
          acknowledged_at_ms: null,
        });
      }
    }

    // Subtle realistic sensor micro-variation when not under manual slider override
    if (!this.manualOverride) {
      const phase = this.tickIndex * 0.55;
      if (this.deviceState === 'MONITORING' || this.deviceState === 'CANCELLED') {
        const pitchWave = 4.2 + Math.sin(phase) * 3.4;
        const rollWave = -1.8 + Math.cos(phase * 0.8) * 2.6;
        const yawWave = (142.5 + this.tickIndex * 0.9) % 360;
        const accWave = 1.03 + Math.abs(Math.sin(phase * 1.3)) * 0.16;

        this.sliders = {
          pitch: roundTo(pitchWave, 1),
          roll: roundTo(rollWave, 1),
          yaw: roundTo(yawWave, 1),
          acc_g: roundTo(accWave, 2),
        };
      } else if (this.deviceState === 'SOS_MANUAL') {
        this.sliders = {
          pitch: roundTo(16.5 + Math.sin(phase) * 2.2, 1),
          roll: roundTo(-4.2 + Math.cos(phase) * 1.8, 1),
          yaw: roundTo((138.0 + Math.sin(phase * 0.4) * 3 + 360) % 360, 1),
          acc_g: roundTo(1.05 + Math.abs(Math.sin(phase)) * 0.09, 2),
        };
      } else {
        // Post-fall stillness with tiny sensor noise
        this.sliders = {
          pitch: roundTo(clamp(this.sliders.pitch + (Math.random() - 0.5) * 0.6, -90, 90), 1),
          roll: roundTo(clamp(this.sliders.roll + (Math.random() - 0.5) * 0.6, -90, 90), 1),
          yaw: roundTo(this.sliders.yaw, 1),
          acc_g: roundTo(1.01 + Math.random() * 0.04, 2),
        };
      }

      // Minor RSSI fluctuation (-59 to -67 dBm unless SOS low-batt preset)
      const baseRssi = this.activePreset === 'SOS_LOW_BATT' ? -69 : -61;
      this.wifiRssi = baseRssi + Math.round(Math.sin(this.tickIndex * 0.7) * 2);
    }

    this.emitCurrentTick(false);
  }

  private emitCurrentTick(fromManualSlider: boolean): void {
    const packet = this.buildLivePacket();
    if (fromManualSlider) {
      // Keep seq monotonically increasing even on manual slider emissions
      this.emitPacket(packet);
      return;
    }
    this.emitPacket(packet);
  }

  private buildLivePacket(overrides?: Partial<LiveTelemetry>): LiveTelemetry {
    const now = Date.now();
    const pitch = roundTo(overrides?.pitch ?? this.sliders.pitch, 1);
    const roll = roundTo(overrides?.roll ?? this.sliders.roll, 1);
    const yaw = roundTo(overrides?.yaw ?? this.sliders.yaw, 1);
    const accG = roundTo(overrides?.acc_g ?? this.sliders.acc_g, 2);
    const linearAccG = roundTo(
      overrides?.linear_acc_g ?? Math.max(0.02, Math.abs(accG - 1.0)),
      2,
    );
    const quat = eulerToQuaternion(pitch, roll, yaw);

    return {
      seq: ++this.seq,
      ts_ms: now,
      uptime_ms: now - this.bootTsMs,
      device_state: overrides?.device_state ?? this.deviceState,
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
      calib_sys: this.calibSys,
      calib_gyro: this.calibGyro,
      calib_accel: this.calibAccel,
      calib_mag: this.calibMag,
      batt_pct: this.battPct,
      batt_v: this.battV,
      wifi_rssi: this.wifiRssi,
      buzzer_on: overrides?.buzzer_on ?? this.buzzerOn,
      countdown_rem_s: overrides?.countdown_rem_s ?? this.countdownRemS,
      last_button: overrides?.last_button ?? this.lastButton,
      offline_pending_count: this.offlinePendingCount,
      fw_version: '1.1.0-sim',
      ip_addr: '192.168.1.42',
      test_mode: this.testMode,
      posture_calibrated: this.postureCalibrated,
      ...overrides,
    };
  }

  private emitPacket(packet: LiveTelemetry): void {
    if (!this.callbacks) return;
    this.callbacks.onLiveData(packet);
    this.callbacks.onPresenceChange({
      connected: true,
      last_seen_ms: packet.ts_ms,
      disconnect_reason: 'none',
    });
  }

  private emitAnomalyLog(
    partial: Omit<
      AnomalyLog,
      | 'log_id'
      | 'device_id'
      | 'ts_ms'
      | 'ai_inference_ms'
      | 'ai_model_version'
      | 'batt_pct'
      | 'wifi_rssi'
    > & { ts_ms?: number },
  ): void {
    if (!this.callbacks?.onAnomalyLog) return;
    const ts = partial.ts_ms ?? Date.now();
    const log: AnomalyLog = {
      log_id: `log_${ts}_${Math.floor(Math.random() * 1000)}`,
      device_id: this.deviceId,
      ts_ms: ts,
      event_type: partial.event_type,
      ai_label: partial.ai_label,
      ai_confidence: partial.ai_confidence,
      ai_reason: partial.ai_reason,
      ai_inference_ms: roundTo(1.2 + Math.random() * 0.9, 1),
      ai_model_version: 'sim-heuristic-phase1',
      peak_acc_g: partial.peak_acc_g,
      max_linear_acc_g: partial.max_linear_acc_g,
      max_tilt_deg: partial.max_tilt_deg,
      delta_pitch_deg: partial.delta_pitch_deg,
      delta_roll_deg: partial.delta_roll_deg,
      post_impact_stillness_s: partial.post_impact_stillness_s,
      batt_pct: this.battPct,
      wifi_rssi: this.wifiRssi,
      offline_sync: partial.offline_sync,
      acknowledged: partial.acknowledged,
      acknowledged_at_ms: partial.acknowledged_at_ms,
    };
    this.callbacks.onAnomalyLog(log);
  }

  private schedule(fn: () => void, delayMs: number): number {
    const id = window.setTimeout(() => {
      this.scheduledTimers.delete(id);
      fn();
    }, delayMs);
    this.scheduledTimers.add(id);
    return id;
  }

  private clearScheduledTimers(): void {
    this.scheduledTimers.forEach((id) => window.clearTimeout(id));
    this.scheduledTimers.clear();
  }
}

export const simulatorAdapter = new SimulatorAdapter();
