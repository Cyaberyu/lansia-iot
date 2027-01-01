import 'dart:math' as math;

import 'telemetry_model.dart';

/// Kontrak RTDB `/devices/{deviceId}/history/{pushId}`.
/// Sinkron dengan `FIREBASE_SCHEMA.json` & `serializeHistoryJson()` di `types.h`.
class HistoryEvent {
  final String id;
  final int seq;
  final int tsMs;
  final DeviceState deviceState;
  final double accG;
  final double linearAccG;
  final double pitch;
  final double roll;
  final double yaw;
  final int battPct;
  final int wifiRssi;
  final bool offlineSync;

  const HistoryEvent({
    required this.id,
    required this.seq,
    required this.tsMs,
    required this.deviceState,
    required this.accG,
    required this.linearAccG,
    required this.pitch,
    required this.roll,
    required this.yaw,
    required this.battPct,
    required this.wifiRssi,
    required this.offlineSync,
  });

  /// Alias puncak akselerasi (mendukung pembacaan `peak_acc_g` maupun `acc_g`).
  double get peakAccG => accG;

  /// Sudut kemiringan gabungan (derajat).
  double get tiltDeg => math.sqrt((pitch * pitch) + (roll * roll));

  bool get isEmergencyEvent =>
      deviceState == DeviceState.fallAlert ||
      deviceState == DeviceState.sosManual;

  factory HistoryEvent.fromMap(String id, Object? raw) {
    final map = raw is Map ? raw : const <Object?, Object?>{};
    final accVal = _parseDouble(map['peak_acc_g'] ?? map['acc_g'], fallback: 1.0);
    return HistoryEvent(
      id: id,
      seq: _parseInt(map['seq']),
      tsMs: _parseInt(map['ts_ms']),
      deviceState: DeviceState.fromWire(map['device_state']),
      accG: accVal,
      linearAccG: _parseDouble(map['linear_acc_g']),
      pitch: _parseDouble(map['pitch']),
      roll: _parseDouble(map['roll']),
      yaw: _parseDouble(map['yaw']),
      battPct: _parseInt(map['batt_pct']).clamp(0, 100),
      wifiRssi: _parseInt(map['wifi_rssi'], fallback: -99),
      offlineSync: _parseBool(map['offline_sync']),
    );
  }
}

int _parseInt(Object? v, {int fallback = 0}) {
  if (v is int) return v;
  if (v is num) return v.round();
  if (v is String) return int.tryParse(v) ?? double.tryParse(v)?.round() ?? fallback;
  return fallback;
}

double _parseDouble(Object? v, {double fallback = 0.0}) {
  if (v is double) return v;
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v) ?? fallback;
  return fallback;
}

bool _parseBool(Object? v) {
  if (v is bool) return v;
  if (v is num) return v != 0;
  if (v is String) return v.toLowerCase() == 'true' || v == '1';
  return false;
}
