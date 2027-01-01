import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_database/firebase_database.dart';
import 'package:flutter/foundation.dart';

import '../models/command_model.dart';
import '../models/history_event_model.dart';
import '../models/telemetry_model.dart';

/// Konfigurasi bersama Android ↔ Web yang disinkronkan lewat RTDB
/// `/devices/{deviceId}/config` (non-breaking terhadap firmware ESP32).
class SharedRtdbConfig {
  final double? accThresholdG;
  final double? tiltThresholdDeg;
  final int? countdownSec;
  final int? theme;
  final String? elderlyName;
  final String? emergencyPhone;
  final String? telegramHandle;
  final String? preferredChannel;
  final int updatedAtMs;

  const SharedRtdbConfig({
    this.accThresholdG,
    this.tiltThresholdDeg,
    this.countdownSec,
    this.theme,
    this.elderlyName,
    this.emergencyPhone,
    this.telegramHandle,
    this.preferredChannel,
    this.updatedAtMs = 0,
  });

  factory SharedRtdbConfig.fromMap(Map<Object?, Object?> map) {
    double? toDouble(Object? v) => v is num ? v.toDouble() : double.tryParse('$v');
    int? toInt(Object? v) => v is num ? v.round() : int.tryParse('$v');
    String? toStr(Object? v) => v is String ? v.trim() : null;
    return SharedRtdbConfig(
      accThresholdG: toDouble(map['acc_threshold_g']),
      tiltThresholdDeg: toDouble(map['tilt_threshold_deg']),
      countdownSec: toInt(map['countdown_sec']),
      theme: toInt(map['theme']),
      elderlyName: toStr(map['elderly_name']),
      emergencyPhone: toStr(map['emergency_phone']),
      telegramHandle: toStr(map['telegram_handle']),
      preferredChannel: toStr(map['preferred_channel']),
      updatedAtMs: toInt(map['updated_at_ms']) ?? 0,
    );
  }
}

/// Layanan pembacaan & perintah dua arah Firebase Realtime Database (`firebase_database`).
/// 100% mengikuti kontrak `/devices/{deviceId}/(live|presence|history|commands|ack)`
/// dari `FIREBASE_SCHEMA.json` & `firebase_sync.cpp` — BUKAN Cloud Firestore.
class FirebaseTelemetryService {
  static const Duration ackTimeout = Duration(seconds: 8);

  final Set<StreamSubscription<DatabaseEvent>> _activeAckSubs = {};

  bool get isFirebaseReady => Firebase.apps.isNotEmpty;

  FirebaseDatabase get _db {
    final app = Firebase.app();
    final url = app.options.databaseURL;
    if (url != null && url.isNotEmpty) {
      return FirebaseDatabase.instanceFor(app: app, databaseURL: url);
    }
    return FirebaseDatabase.instance;
  }

  DatabaseReference _deviceRef(String deviceId) => _db.ref('devices/$deviceId');

  Stream<LiveTelemetry?> watchLive(String deviceId) {
    if (!isFirebaseReady) return const Stream.empty();
    return _deviceRef(deviceId).child('live').onValue.map((event) {
      final raw = event.snapshot.value;
      if (raw is! Map) return null;
      return LiveTelemetry.fromMap(raw);
    });
  }

  Stream<PresenceState?> watchPresence(String deviceId) {
    if (!isFirebaseReady) return const Stream.empty();
    return _deviceRef(deviceId).child('presence').onValue.map((event) {
      final raw = event.snapshot.value;
      if (raw is! Map) return null;
      return PresenceState.fromMap(raw);
    });
  }

  Stream<List<HistoryEvent>> watchHistory(String deviceId, {int limit = 100}) {
    if (!isFirebaseReady) return const Stream.empty();
    return _deviceRef(deviceId)
        .child('history')
        .limitToLast(limit)
        .onValue
        .map((event) {
      final raw = event.snapshot.value;
      if (raw is! Map) return const <HistoryEvent>[];

      final list = <HistoryEvent>[];
      raw.forEach((key, value) {
        if (value is Map) {
          list.add(HistoryEvent.fromMap(key.toString(), value));
        }
      });
      list.sort((a, b) => b.tsMs.compareTo(a.tsMs));
      return list;
    });
  }

  /// Memantau konfigurasi bersama `/devices/{deviceId}/config` di RTDB agar
  /// perubahan threshold / tema dari Web langsung tersinkron ke Android.
  Stream<SharedRtdbConfig?> watchSharedConfig(String deviceId) {
    if (!isFirebaseReady) return const Stream.empty();
    return _deviceRef(deviceId).child('config').onValue.map((event) {
      final raw = event.snapshot.value;
      if (raw is! Map) return null;
      return SharedRtdbConfig.fromMap(raw);
    });
  }

  /// Menulis mirror konfigurasi terkonfirmasi ke `/devices/{deviceId}/config`
  /// agar Web Dashboard langsung melihat perubahan dari Android.
  Future<void> writeSharedConfig(
    String deviceId, {
    ThresholdConfig? thresholds,
    int? theme,
    String? elderlyName,
    String? emergencyPhone,
    String? telegramHandle,
    String? preferredChannel,
  }) async {
    if (!isFirebaseReady) return;
    final patch = <String, Object?>{
      'updated_at_ms': DateTime.now().millisecondsSinceEpoch,
      'updated_by': 'android_caregiver',
    };
    if (thresholds != null) {
      patch['acc_threshold_g'] = thresholds.accThresholdG;
      patch['tilt_threshold_deg'] = thresholds.tiltThresholdDeg;
      patch['countdown_sec'] = thresholds.countdownSec;
    }
    if (theme != null) {
      patch['theme'] = theme.clamp(0, 4);
    }
    if (elderlyName != null) {
      patch['elderly_name'] = elderlyName.trim();
    }
    if (emergencyPhone != null) {
      patch['emergency_phone'] = emergencyPhone.trim();
    }
    if (telegramHandle != null) {
      patch['telegram_handle'] =
          telegramHandle.trim().replaceFirst(RegExp(r'^@+'), '');
    }
    if (preferredChannel != null) {
      patch['preferred_channel'] = preferredChannel.trim().toLowerCase();
    }
    try {
      await _deviceRef(deviceId).child('config').update(patch);
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[FirebaseTelemetryService] Gagal sync config RTDB: $e');
      }
    }
  }

  /// Mengirim command ke `/devices/{deviceId}/commands/{cmd_id}` lalu menunggu
  /// respons ACK di `/devices/{deviceId}/ack/{cmd_id}` maksimal 8 detik.
  Future<CommandAck> sendCommandWithAck(
    String deviceId,
    DeviceCommand command,
  ) async {
    if (!isFirebaseReady) {
      return CommandAck(
        cmdId: command.cmdId,
        type: command.type,
        status: AckStatus.error,
        appliedTsMs: DateTime.now().millisecondsSinceEpoch,
        eepromSaved: false,
        errorMsg: 'Firebase belum terkonfigurasi di perangkat ini.',
      );
    }

    final ackRef = _deviceRef(deviceId).child('ack/${command.cmdId}');
    final cmdRef = _deviceRef(deviceId).child('commands/${command.cmdId}');

    final completer = Completer<CommandAck>();
    StreamSubscription<DatabaseEvent>? ackSub;
    Timer? timeoutTimer;

    void finish(CommandAck result) {
      if (!completer.isCompleted) {
        completer.complete(result);
      }
      timeoutTimer?.cancel();
      timeoutTimer = null;
      if (ackSub != null) {
        _activeAckSubs.remove(ackSub);
        unawaited(ackSub!.cancel());
        ackSub = null;
      }
    }

    try {
      // Pasang listener ACK terlebih dahulu sebelum menulis command agar tidak race.
      ackSub = ackRef.onValue.listen(
        (event) {
          final val = event.snapshot.value;
          if (val == null || val is! Map) return;
          finish(CommandAck.fromMap(val, fallbackCmd: command));
        },
        onError: (Object err) {
          if (kDebugMode) {
            debugPrint('[FirebaseTelemetryService] ACK stream error: $err');
          }
          finish(
            CommandAck(
              cmdId: command.cmdId,
              type: command.type,
              status: AckStatus.error,
              appliedTsMs: DateTime.now().millisecondsSinceEpoch,
              eepromSaved: false,
              errorMsg: 'Gagal membaca ACK RTDB: $err',
            ),
          );
        },
      );
      _activeAckSubs.add(ackSub!);

      timeoutTimer = Timer(ackTimeout, () {
        finish(CommandAck.timeout(command));
      });

      await cmdRef.set(command.toJson());
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[FirebaseTelemetryService] Gagal mengirim command: $e');
      }
      finish(
        CommandAck(
          cmdId: command.cmdId,
          type: command.type,
          status: AckStatus.error,
          appliedTsMs: DateTime.now().millisecondsSinceEpoch,
          eepromSaved: false,
          errorMsg: 'Gagal menulis command ke RTDB: $e',
        ),
      );
    }

    return completer.future;
  }

  Future<void> dispose() async {
    final subs = List<StreamSubscription<DatabaseEvent>>.from(_activeAckSubs);
    _activeAckSubs.clear();
    for (final sub in subs) {
      await sub.cancel();
    }
  }
}
