/// Jenis perintah downlink sesuai `FIREBASE_SCHEMA.json` & `types.h`.
enum CommandType {
  findMeBuzzer('FIND_ME_BUZZER'),
  ackResetAlert('ACK_RESET_ALERT'),
  setThreshold('SET_THRESHOLD'),
  setTheme('SET_THEME'),
  otaUpdate('OTA_UPDATE'),
  ping('PING'),
  calibratePosture('CALIBRATE_POSTURE'),
  setTestMode('SET_TEST_MODE'),
  rebootDevice('REBOOT_DEVICE');

  final String wireValue;
  const CommandType(this.wireValue);

  static CommandType fromWire(Object? raw) {
    final s = raw?.toString().trim().toUpperCase() ?? '';
    return switch (s) {
      'FIND_ME_BUZZER' => CommandType.findMeBuzzer,
      'ACK_RESET_ALERT' => CommandType.ackResetAlert,
      'SET_THRESHOLD' => CommandType.setThreshold,
      'SET_THEME' => CommandType.setTheme,
      'OTA_UPDATE' => CommandType.otaUpdate,
      'CALIBRATE_POSTURE' => CommandType.calibratePosture,
      'SET_TEST_MODE' => CommandType.setTestMode,
      'REBOOT_DEVICE' => CommandType.rebootDevice,
      _ => CommandType.ping,
    };
  }
}

/// Status ACK dari ESP32 sesuai `AckStatus` di `types.h` & `FIREBASE_SCHEMA.json`.
enum AckStatus {
  confirmed('CONFIRMED'),
  otaStarted('OTA_STARTED'),
  rejected('REJECTED'),
  error('ERROR'),
  timeout('TIMEOUT');

  final String wireValue;
  const AckStatus(this.wireValue);

  bool get isSuccess =>
      this == AckStatus.confirmed || this == AckStatus.otaStarted;

  static AckStatus fromWire(Object? raw) {
    final s = raw?.toString().trim().toUpperCase() ?? '';
    return switch (s) {
      'CONFIRMED' => AckStatus.confirmed,
      'OTA_STARTED' => AckStatus.otaStarted,
      'REJECTED' => AckStatus.rejected,
      'TIMEOUT' => AckStatus.timeout,
      _ => AckStatus.error,
    };
  }
}

/// Konfigurasi threshold deteksi jatuh (tersimpan di EEPROM CAT24C256).
class ThresholdConfig {
  final double accThresholdG;
  final double tiltThresholdDeg;
  final int countdownSec;

  const ThresholdConfig({
    this.accThresholdG = 2.5,
    this.tiltThresholdDeg = 60.0,
    this.countdownSec = 15,
  });

  ThresholdConfig copyWith({
    double? accThresholdG,
    double? tiltThresholdDeg,
    int? countdownSec,
  }) {
    return ThresholdConfig(
      accThresholdG: accThresholdG ?? this.accThresholdG,
      tiltThresholdDeg: tiltThresholdDeg ?? this.tiltThresholdDeg,
      countdownSec: countdownSec ?? this.countdownSec,
    );
  }
}

/// Payload downlink `/devices/{deviceId}/commands/{cmd_id}`.
/// 100% sinkron dengan `parseDownlinkCommandJson()` di `types.h`.
class DeviceCommand {
  final String cmdId;
  final CommandType type;
  final int issuedTsMs;
  final String issuedBy;
  final bool? buzzerTarget;
  final double? accThresholdG;
  final double? tiltThresholdDeg;
  final int? countdownSec;
  final int? theme;
  final String? otaUrl;
  final bool? testMode;
  final bool? resetCalibration;

  const DeviceCommand({
    required this.cmdId,
    required this.type,
    required this.issuedTsMs,
    this.issuedBy = 'android_caregiver_app',
    this.buzzerTarget,
    this.accThresholdG,
    this.tiltThresholdDeg,
    this.countdownSec,
    this.theme,
    this.otaUrl,
    this.testMode,
    this.resetCalibration,
  });

  Map<String, Object?> toJson() {
    final map = <String, Object?>{
      'cmd_id': cmdId,
      'type': type.wireValue,
      'issued_ts_ms': issuedTsMs,
      'issued_by': issuedBy,
      'buzzer_target': buzzerTarget,
      'acc_threshold_g': accThresholdG,
      'tilt_threshold_deg': tiltThresholdDeg,
      'countdown_sec': countdownSec,
    };
    if (theme != null) {
      map['theme'] = theme;
    }
    if (otaUrl != null && otaUrl!.isNotEmpty) {
      map['ota_url'] = otaUrl;
    }
    if (testMode != null) {
      map['test_mode'] = testMode;
    }
    if (resetCalibration != null) {
      map['reset'] = resetCalibration;
    }
    return map;
  }
}

/// Payload uplink ACK `/devices/{deviceId}/ack/{cmd_id}`.
class CommandAck {
  final String cmdId;
  final CommandType type;
  final AckStatus status;
  final int appliedTsMs;
  final bool eepromSaved;
  final String errorMsg;

  const CommandAck({
    required this.cmdId,
    required this.type,
    required this.status,
    required this.appliedTsMs,
    required this.eepromSaved,
    required this.errorMsg,
  });

  factory CommandAck.timeout(DeviceCommand cmd) => CommandAck(
        cmdId: cmd.cmdId,
        type: cmd.type,
        status: AckStatus.timeout,
        appliedTsMs: DateTime.now().millisecondsSinceEpoch,
        eepromSaved: false,
        errorMsg: 'TIMEOUT — ESP32 tidak merespons dalam 8 detik.',
      );

  factory CommandAck.fromMap(Object? raw, {required DeviceCommand fallbackCmd}) {
    final map = raw is Map ? raw : const <Object?, Object?>{};
    final appliedRaw = map['applied_ts_ms'];
    final applied = appliedRaw is num
        ? appliedRaw.round()
        : int.tryParse(appliedRaw?.toString() ?? '') ??
            DateTime.now().millisecondsSinceEpoch;
    final savedRaw = map['eeprom_saved'];
    final eepromSaved = savedRaw is bool
        ? savedRaw
        : savedRaw?.toString().toLowerCase() == 'true';

    return CommandAck(
      cmdId: (map['cmd_id']?.toString().isNotEmpty ?? false)
          ? map['cmd_id'].toString()
          : fallbackCmd.cmdId,
      type: map['type'] != null
          ? CommandType.fromWire(map['type'])
          : fallbackCmd.type,
      status: AckStatus.fromWire(map['status']),
      appliedTsMs: applied,
      eepromSaved: eepromSaved,
      errorMsg: map['error_msg']?.toString() ?? '',
    );
  }
}

/// Ringkasan status transaksi downlink terakhir di UI.
class CommandFeedback {
  final CommandType type;
  final bool inProgress;
  final CommandAck? ack;
  final int? latencyMs;

  const CommandFeedback({
    required this.type,
    required this.inProgress,
    this.ack,
    this.latencyMs,
  });
}
