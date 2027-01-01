import 'dart:math' as math;

/// Status perangkat sesuai `FIREBASE_SCHEMA.json` & `types.h`.
enum DeviceState {
  monitoring('MONITORING', 'AMAN'),
  preAlarm15s('PRE_ALARM_15S', 'PRE-ALARM'),
  fallAlert('FALL_ALERT', 'JATUH TERDETEKSI'),
  sosManual('SOS_MANUAL', 'SOS DARURAT'),
  cancelled('CANCELLED', 'DIBATALKAN');

  final String wireValue;
  final String displayLabel;

  const DeviceState(this.wireValue, this.displayLabel);

  bool get isEmergency =>
      this == DeviceState.fallAlert || this == DeviceState.sosManual;

  bool get isAlertActive =>
      isEmergency || this == DeviceState.preAlarm15s;

  static DeviceState fromWire(Object? raw) {
    final text = raw?.toString().trim().toUpperCase() ?? '';
    return switch (text) {
      'PRE_ALARM_15S' => DeviceState.preAlarm15s,
      'FALL_ALERT' => DeviceState.fallAlert,
      'SOS_MANUAL' => DeviceState.sosManual,
      'CANCELLED' => DeviceState.cancelled,
      _ => DeviceState.monitoring,
    };
  }
}

/// Status konektivitas sesuai `FIRMWARE_SYNC.md` (Stale > 5s, Offline > 15s).
enum ConnectionStatus {
  online('ONLINE'),
  stale('STALE'),
  offline('OFFLINE');

  final String label;
  const ConnectionStatus(this.label);
}

/// Kontrak RTDB `/devices/{deviceId}/presence`.
class PresenceState {
  final bool connected;
  final int lastSeenMs;
  final String disconnectReason;

  const PresenceState({
    required this.connected,
    required this.lastSeenMs,
    required this.disconnectReason,
  });

  factory PresenceState.initial() => const PresenceState(
        connected: false,
        lastSeenMs: 0,
        disconnectReason: 'none',
      );

  factory PresenceState.fromMap(Object? raw) {
    final map = raw is Map ? raw : const <Object?, Object?>{};
    return PresenceState(
      connected: _toBool(map['connected']),
      lastSeenMs: _toInt(map['last_seen_ms']),
      disconnectReason: (map['disconnect_reason']?.toString().isNotEmpty ?? false)
          ? map['disconnect_reason'].toString()
          : 'none',
    );
  }
}

/// Kontrak RTDB `/devices/{deviceId}/live` — 100% flat snake_case sinkron
/// dengan `FIREBASE_SCHEMA.json`, `FIRMWARE_SYNC.md`, `telemetry.ts`, dan `types.h`.
class LiveTelemetry {
  final int seq;
  final int tsMs;
  final int uptimeMs;
  final DeviceState deviceState;
  final String sensorType;
  final double accG;
  final double linearAccG;
  final double pitch;
  final double roll;
  final double yaw;
  final double qw;
  final double qx;
  final double qy;
  final double qz;
  final int calibSys;
  final int calibGyro;
  final int calibAccel;
  final int calibMag;
  final int battPct;
  final double battV;
  final int wifiRssi;
  final bool buzzerOn;
  final int countdownRemS;
  final String lastButton;
  final int offlinePendingCount;
  final String fwVersion;
  final String ipAddr;
  final bool testMode;
  final bool postureCalibrated;

  const LiveTelemetry({
    required this.seq,
    required this.tsMs,
    required this.uptimeMs,
    required this.deviceState,
    required this.sensorType,
    required this.accG,
    required this.linearAccG,
    required this.pitch,
    required this.roll,
    required this.yaw,
    required this.qw,
    required this.qx,
    required this.qy,
    required this.qz,
    required this.calibSys,
    required this.calibGyro,
    required this.calibAccel,
    required this.calibMag,
    required this.battPct,
    required this.battV,
    required this.wifiRssi,
    required this.buzzerOn,
    required this.countdownRemS,
    required this.lastButton,
    required this.offlinePendingCount,
    required this.fwVersion,
    required this.ipAddr,
    this.testMode = false,
    this.postureCalibrated = false,
  });

  factory LiveTelemetry.empty() => const LiveTelemetry(
        seq: 0,
        tsMs: 0,
        uptimeMs: 0,
        deviceState: DeviceState.monitoring,
        sensorType: 'BNO055',
        accG: 1.00,
        linearAccG: 0.00,
        pitch: 0.0,
        roll: 0.0,
        yaw: 0.0,
        qw: 1.0,
        qx: 0.0,
        qy: 0.0,
        qz: 0.0,
        calibSys: 0,
        calibGyro: 0,
        calibAccel: 0,
        calibMag: 0,
        battPct: 0,
        battV: 0.0,
        wifiRssi: -99,
        buzzerOn: false,
        countdownRemS: 0,
        lastButton: 'NONE',
        offlinePendingCount: 0,
        fwVersion: '1.1.0',
        ipAddr: '0.0.0.0',
        testMode: false,
        postureCalibrated: false,
      );

  factory LiveTelemetry.fromMap(Object? raw) {
    final map = raw is Map ? raw : const <Object?, Object?>{};
    final rawTs = _toInt(map['ts_ms']);
    return LiveTelemetry(
      seq: _toInt(map['seq']),
      tsMs: rawTs > 0 ? rawTs : DateTime.now().millisecondsSinceEpoch,
      uptimeMs: _toInt(map['uptime_ms']),
      deviceState: DeviceState.fromWire(map['device_state']),
      sensorType: (map['sensor_type']?.toString().isNotEmpty ?? false)
          ? map['sensor_type'].toString()
          : 'BNO055',
      accG: _toDouble(map['acc_g'], fallback: 1.0),
      linearAccG: _toDouble(map['linear_acc_g']),
      pitch: _toDouble(map['pitch']),
      roll: _toDouble(map['roll']),
      yaw: _toDouble(map['yaw']),
      qw: _toDouble(map['qw'], fallback: 1.0),
      qx: _toDouble(map['qx']),
      qy: _toDouble(map['qy']),
      qz: _toDouble(map['qz']),
      calibSys: _toInt(map['calib_sys']).clamp(0, 3),
      calibGyro: _toInt(map['calib_gyro']).clamp(0, 3),
      calibAccel: _toInt(map['calib_accel']).clamp(0, 3),
      calibMag: _toInt(map['calib_mag']).clamp(0, 3),
      battPct: _toInt(map['batt_pct']).clamp(0, 100),
      battV: _toDouble(map['batt_v']),
      wifiRssi: _toInt(map['wifi_rssi'], fallback: -99),
      buzzerOn: _toBool(map['buzzer_on']),
      countdownRemS: _toInt(map['countdown_rem_s']).clamp(0, 60),
      lastButton: (map['last_button']?.toString().isNotEmpty ?? false)
          ? map['last_button'].toString()
          : 'NONE',
      offlinePendingCount: _toInt(map['offline_pending_count']).clamp(0, 9999),
      fwVersion: (map['fw_version']?.toString().trim().isNotEmpty ?? false)
          ? map['fw_version'].toString().trim()
          : '-',
      ipAddr: (map['ip_addr']?.toString().trim().isNotEmpty ?? false)
          ? map['ip_addr'].toString().trim()
          : '0.0.0.0',
      testMode: _toBool(map['test_mode']),
      postureCalibrated: _toBool(map['posture_calibrated']),
    );
  }

  /// Sudut kemiringan gabungan (derajat) dari pitch dan roll.
  double get tiltDeg => math.sqrt((pitch * pitch) + (roll * roll));

  /// Kategori kualitas sinyal Wi-Fi dari RSSI (dBm).
  String get rssiQualityLabel {
    if (wifiRssi >= -55) return 'Sangat Kuat';
    if (wifiRssi >= -67) return 'Baik';
    if (wifiRssi >= -78) return 'Cukup';
    if (wifiRssi > -95) return 'Lemah';
    return 'Terputus';
  }

  bool get hasValidLocalIp =>
      ipAddr.isNotEmpty && ipAddr != '0.0.0.0' && ipAddr != '-';
}

/// Titik data 30 detik terakhir untuk grafik `fl_chart`.
class TelemetryChartPoint {
  final int tsMs;
  final double accG;
  final double linearAccG;

  const TelemetryChartPoint({
    required this.tsMs,
    required this.accG,
    required this.linearAccG,
  });
}

int _toInt(Object? v, {int fallback = 0}) {
  if (v is int) return v;
  if (v is num) return v.round();
  if (v is String) return int.tryParse(v) ?? double.tryParse(v)?.round() ?? fallback;
  return fallback;
}

double _toDouble(Object? v, {double fallback = 0.0}) {
  if (v is double) return v;
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v) ?? fallback;
  return fallback;
}

bool _toBool(Object? v) {
  if (v is bool) return v;
  if (v is num) return v != 0;
  if (v is String) return v.toLowerCase() == 'true' || v == '1';
  return false;
}
