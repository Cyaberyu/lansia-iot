import 'dart:async';
import 'dart:math' as math;

import '../models/command_model.dart';
import '../models/history_event_model.dart';
import '../models/telemetry_model.dart';

/// Preset aktivitas & skenario fisik untuk pengujian di Mode Simulator Lokal.
enum SimulatorActivity {
  walking('Jalan', 'Jalan Normal', 4.0, -1.0, 2.8, 4.5, 1.05, 0.13, 0.11, 0.10),
  standing('Berdiri', 'Berdiri Diam', 2.0, 0.0, 0.8, 0.8, 1.00, 0.02, 0.02, 0.02),
  sitting('Duduk', 'Duduk Santai', 18.0, 2.0, 1.2, 1.0, 1.00, 0.03, 0.03, 0.02),
  lying('Rebah', 'Berbaring Tenang', 72.0, 8.0, 0.7, 0.9, 1.00, 0.02, 0.02, 0.02),
  nearFall('Oleng', 'Sempoyongan', 36.0, -26.0, 9.2, 10.5, 1.48, 0.40, 0.54, 0.34),
  fallFront('Jatuh Dpn', 'Jatuh Depan', 78.0, 10.0, 1.0, 1.0, 1.01, 0.03, 0.03, 0.02),
  fallSide('Jatuh Smp', 'Jatuh Samping', 14.0, 79.0, 1.0, 1.0, 1.01, 0.03, 0.03, 0.02),
  sos('SOS', 'SOS Manual', 10.0, -3.0, 1.5, 1.3, 1.04, 0.05, 0.06, 0.05);

  final String shortLabel;
  final String displayLabel;
  final double basePitch;
  final double baseRoll;
  final double swayPitch;
  final double swayRoll;
  final double accBase;
  final double accAmp;
  final double linBase;
  final double linAmp;

  const SimulatorActivity(
    this.shortLabel,
    this.displayLabel,
    this.basePitch,
    this.baseRoll,
    this.swayPitch,
    this.swayRoll,
    this.accBase,
    this.accAmp,
    this.linBase,
    this.linAmp,
  );

  bool get isEmergencyScenario =>
      this == SimulatorActivity.fallFront ||
      this == SimulatorActivity.fallSide ||
      this == SimulatorActivity.sos;
}

/// Mode Simulator Lokal yang mengemulasi perilaku ESP32-WROOM-32D + BNO055 + EEPROM
/// secara 100% sinkron dengan kontrak `FIREBASE_SCHEMA.json` & `types.h`.
class SimulatorService {
  final _liveController = StreamController<LiveTelemetry>.broadcast();
  final _presenceController = StreamController<PresenceState>.broadcast();
  final _historyController = StreamController<List<HistoryEvent>>.broadcast();

  final math.Random _rng = math.Random();
  Timer? _tickTimer;
  Timer? _countdownTimer;

  bool _running = false;
  bool _disposed = false;

  int _seq = 1040;
  int _uptimeMs = 480000;
  double _phase = 0.0;
  SimulatorActivity _activity = SimulatorActivity.walking;
  DeviceState _state = DeviceState.monitoring;
  bool _buzzerOn = false;
  int _countdownRemS = 0;
  String _lastButton = 'NONE';
  int _offlinePendingCount = 1;
  int _activeTheme = 0;
  String _fwVersion = '1.1.0-sim';
  final String _ipAddr = '192.168.1.42';
  bool _testMode = false;
  bool _postureCalibrated = true;

  double _battPctDouble = 84.0;
  double _spikeAccG = 0.0;
  double _spikeLinearG = 0.0;
  double _targetPitch = 4.0;
  double _targetRoll = -1.0;
  double _yaw = 142.0;

  ThresholdConfig _thresholds = const ThresholdConfig();
  late List<HistoryEvent> _history;

  SimulatorService() {
    final now = DateTime.now().millisecondsSinceEpoch;
    _history = [
      HistoryEvent(
        id: 'sim_hist_1',
        seq: 1038,
        tsMs: now - const Duration(minutes: 14).inMilliseconds,
        deviceState: DeviceState.cancelled,
        accG: 2.68,
        linearAccG: 1.72,
        pitch: 52.4,
        roll: 16.8,
        yaw: 138.0,
        battPct: 86,
        wifiRssi: -63,
        offlineSync: false,
      ),
      HistoryEvent(
        id: 'sim_hist_2',
        seq: 1012,
        tsMs: now - const Duration(hours: 1, minutes: 22).inMilliseconds,
        deviceState: DeviceState.fallAlert,
        accG: 3.42,
        linearAccG: 2.41,
        pitch: 78.6,
        roll: 14.2,
        yaw: 148.1,
        battPct: 88,
        wifiRssi: -71,
        offlineSync: true,
      ),
      HistoryEvent(
        id: 'sim_hist_3',
        seq: 985,
        tsMs: now - const Duration(hours: 3, minutes: 5).inMilliseconds,
        deviceState: DeviceState.sosManual,
        accG: 1.12,
        linearAccG: 0.16,
        pitch: 11.2,
        roll: -4.5,
        yaw: 96.4,
        battPct: 91,
        wifiRssi: -60,
        offlineSync: false,
      ),
      HistoryEvent(
        id: 'sim_hist_4',
        seq: 940,
        tsMs: now - const Duration(hours: 5, minutes: 40).inMilliseconds,
        deviceState: DeviceState.monitoring,
        accG: 1.05,
        linearAccG: 0.09,
        pitch: 3.8,
        roll: -1.4,
        yaw: 112.0,
        battPct: 95,
        wifiRssi: -68,
        offlineSync: true,
      ),
    ];
  }

  Stream<LiveTelemetry> get liveStream => _liveController.stream;
  Stream<PresenceState> get presenceStream => _presenceController.stream;
  Stream<List<HistoryEvent>> get historyStream => _historyController.stream;
  int get activeTheme => _activeTheme;
  ThresholdConfig get thresholds => _thresholds;
  SimulatorActivity get activity => _activity;

  void start({ThresholdConfig? initialThresholds, int? initialTheme}) {
    if (_disposed) return;
    if (initialThresholds != null) _thresholds = initialThresholds;
    if (initialTheme != null) _activeTheme = initialTheme.clamp(0, 4);

    if (_running) {
      _emitSnapshot();
      _emitHistory();
      return;
    }

    _running = true;
    _emitSnapshot();
    _emitHistory();

    _tickTimer = Timer.periodic(
      const Duration(milliseconds: 500),
      (_) => _onTick(),
    );
  }

  void stop() {
    _running = false;
    _tickTimer?.cancel();
    _tickTimer = null;
    _countdownTimer?.cancel();
    _countdownTimer = null;
  }

  /// Pilih skenario aktivitas/postur langsung dari dalam aplikasi Simulator.
  void setActivity(SimulatorActivity next) {
    if (_disposed) return;
    _activity = next;

    if (next == SimulatorActivity.fallFront) {
      triggerSimulatedFall(targetPitch: 78.0, targetRoll: 10.0, impactG: 3.48);
      return;
    }
    if (next == SimulatorActivity.fallSide) {
      triggerSimulatedFall(targetPitch: 14.0, targetRoll: 79.0, impactG: 3.32);
      return;
    }
    if (next == SimulatorActivity.sos) {
      triggerSimulatedSos();
      return;
    }

    _countdownTimer?.cancel();
    _state = DeviceState.monitoring;
    _countdownRemS = 0;
    _buzzerOn = false;
    _lastButton = 'NONE';
    _targetPitch = next.basePitch;
    _targetRoll = next.baseRoll;

    if (next == SimulatorActivity.nearFall) {
      _spikeAccG = math.min(_thresholds.accThresholdG - 0.42, 1.98);
      _spikeLinearG = 0.94;
    } else {
      _spikeAccG = 0.0;
      _spikeLinearG = 0.0;
    }
    _emitSnapshot();
  }

  /// Simulasi Jatuh (`PRE_ALARM_15S` -> hitung mundur -> `FALL_ALERT`).
  void triggerSimulatedFall({
    double targetPitch = 76.0,
    double targetRoll = 18.0,
    double impactG = 3.42,
  }) {
    if (_disposed) return;
    _countdownTimer?.cancel();
    if (_activity != SimulatorActivity.fallSide) {
      _activity = SimulatorActivity.fallFront;
    }

    _state = DeviceState.preAlarm15s;
    _countdownRemS = _thresholds.countdownSec.clamp(3, 30);
    _buzzerOn = true;
    _lastButton = 'NONE';
    _spikeAccG = math.max(_thresholds.accThresholdG + 0.92, impactG);
    _spikeLinearG = (_spikeAccG - 1.0).clamp(1.2, 4.5);
    _targetPitch = targetPitch;
    _targetRoll = targetRoll;

    _emitSnapshot();

    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (_disposed || _state != DeviceState.preAlarm15s) {
        timer.cancel();
        return;
      }

      if (_countdownRemS > 1) {
        _countdownRemS--;
        _emitSnapshot();
      } else {
        _countdownRemS = 0;
        _state = DeviceState.fallAlert;
        _buzzerOn = true;
        timer.cancel();
        _appendHistory(
          state: DeviceState.fallAlert,
          accG: math.max(_thresholds.accThresholdG + 0.92, impactG),
          linearAccG: double.parse((impactG - 1.0).toStringAsFixed(2)),
          pitch: targetPitch,
          roll: targetRoll,
          offlineSync: false,
        );
        _emitSnapshot();
      }
    });
  }

  /// Simulasi SOS Manual (langsung `SOS_MANUAL`).
  void triggerSimulatedSos() {
    if (_disposed) return;
    _countdownTimer?.cancel();
    _activity = SimulatorActivity.sos;

    _state = DeviceState.sosManual;
    _countdownRemS = 0;
    _buzzerOn = true;
    _lastButton = 'START';
    _spikeAccG = 1.24;
    _spikeLinearG = 0.28;
    _targetPitch = 14.0;
    _targetRoll = -6.0;

    _appendHistory(
      state: DeviceState.sosManual,
      accG: 1.24,
      linearAccG: 0.28,
      pitch: 14.0,
      roll: -6.0,
      offlineSync: false,
    );
    _emitSnapshot();
  }

  /// Simulasikan eksekusi downlink command + respons ACK dari ESP32.
  Future<CommandAck> sendCommand(DeviceCommand cmd) async {
    await Future<void>.delayed(Duration(milliseconds: 160 + _rng.nextInt(120)));

    final now = DateTime.now().millisecondsSinceEpoch;
    switch (cmd.type) {
      case CommandType.findMeBuzzer:
        _buzzerOn = cmd.buzzerTarget ?? !_buzzerOn;
        _emitSnapshot();
        return CommandAck(
          cmdId: cmd.cmdId,
          type: cmd.type,
          status: AckStatus.confirmed,
          appliedTsMs: now,
          eepromSaved: false,
          errorMsg: '',
        );

      case CommandType.ackResetAlert:
        _countdownTimer?.cancel();
        final wasEmergency = _state.isAlertActive;
        _state = DeviceState.monitoring;
        _activity = SimulatorActivity.walking;
        _countdownRemS = 0;
        _buzzerOn = false;
        _lastButton = 'OK';
        _targetPitch = SimulatorActivity.walking.basePitch;
        _targetRoll = SimulatorActivity.walking.baseRoll;
        if (wasEmergency && _offlinePendingCount > 0) {
          _offlinePendingCount = 0;
        }
        _emitSnapshot();
        return CommandAck(
          cmdId: cmd.cmdId,
          type: cmd.type,
          status: AckStatus.confirmed,
          appliedTsMs: now,
          eepromSaved: false,
          errorMsg: '',
        );

      case CommandType.setThreshold:
        _thresholds = _thresholds.copyWith(
          accThresholdG: cmd.accThresholdG,
          tiltThresholdDeg: cmd.tiltThresholdDeg,
          countdownSec: cmd.countdownSec,
        );
        return CommandAck(
          cmdId: cmd.cmdId,
          type: cmd.type,
          status: AckStatus.confirmed,
          appliedTsMs: now,
          eepromSaved: true,
          errorMsg: '',
        );

      case CommandType.setTheme:
        final themeId = cmd.theme ?? -1;
        if (themeId < 0 || themeId > 4) {
          return CommandAck(
            cmdId: cmd.cmdId,
            type: cmd.type,
            status: AckStatus.rejected,
            appliedTsMs: now,
            eepromSaved: false,
            errorMsg: 'theme harus bernilai 0..4',
          );
        }
        _activeTheme = themeId;
        return CommandAck(
          cmdId: cmd.cmdId,
          type: cmd.type,
          status: AckStatus.confirmed,
          appliedTsMs: now,
          eepromSaved: false,
          errorMsg: '',
        );

      case CommandType.otaUpdate:
        final url = cmd.otaUrl ?? '';
        if (!url.startsWith('https://') && !url.startsWith('http://')) {
          return CommandAck(
            cmdId: cmd.cmdId,
            type: cmd.type,
            status: AckStatus.rejected,
            appliedTsMs: now,
            eepromSaved: false,
            errorMsg: 'URL OTA harus diawali https://',
          );
        }
        _fwVersion = '1.3.0-ota';
        _emitSnapshot();
        return CommandAck(
          cmdId: cmd.cmdId,
          type: cmd.type,
          status: AckStatus.otaStarted,
          appliedTsMs: now,
          eepromSaved: false,
          errorMsg: '',
        );

      case CommandType.ping:
        return CommandAck(
          cmdId: cmd.cmdId,
          type: cmd.type,
          status: AckStatus.confirmed,
          appliedTsMs: now,
          eepromSaved: false,
          errorMsg: '',
        );

      case CommandType.calibratePosture:
        final isReset = cmd.resetCalibration ?? false;
        _postureCalibrated = !isReset;
        if (!isReset) {
          _targetPitch = 0.0;
          _targetRoll = 0.0;
        }
        _emitSnapshot();
        return CommandAck(
          cmdId: cmd.cmdId,
          type: cmd.type,
          status: AckStatus.confirmed,
          appliedTsMs: now,
          eepromSaved: false,
          errorMsg: '',
        );

      case CommandType.setTestMode:
        _testMode = cmd.testMode ?? !_testMode;
        _emitSnapshot();
        return CommandAck(
          cmdId: cmd.cmdId,
          type: cmd.type,
          status: AckStatus.confirmed,
          appliedTsMs: now,
          eepromSaved: false,
          errorMsg: '',
        );

      case CommandType.rebootDevice:
        _testMode = false;
        _uptimeMs = 0;
        _emitSnapshot();
        return CommandAck(
          cmdId: cmd.cmdId,
          type: cmd.type,
          status: AckStatus.confirmed,
          appliedTsMs: now,
          eepromSaved: false,
          errorMsg: '',
        );
    }
  }

  void _onTick() {
    if (_disposed || !_running) return;
    _seq++;
    _uptimeMs += 500;
    _phase += 0.35;

    if (_spikeAccG > 0.0) {
      _spikeAccG = math.max(0.0, _spikeAccG - 0.55);
      _spikeLinearG = math.max(0.0, _spikeLinearG - 0.48);
    }

    _battPctDouble = (_battPctDouble - 0.002).clamp(18.0, 100.0);
    final yawStep = _activity == SimulatorActivity.walking ? 1.8 : 0.6;
    _yaw = (_yaw + math.sin(_phase * 0.4) * yawStep) % 360.0;
    if (_yaw < 0) _yaw += 360.0;

    _emitSnapshot();
  }

  void _emitSnapshot() {
    if (_disposed) return;
    final now = DateTime.now().millisecondsSinceEpoch;
    final act = _activity;
    final swayPitch = _targetPitch + math.sin(_phase) * act.swayPitch;
    final swayRoll = _targetRoll + math.cos(_phase * 0.9) * act.swayRoll;

    final baseAcc =
        act.accBase + math.sin(_phase * 1.5) * act.accAmp + (_rng.nextDouble() - 0.5) * 0.04;
    final accG = double.parse(
      math.max(0.82, math.max(baseAcc, _spikeAccG)).toStringAsFixed(2),
    );
    final baseLin = act.linBase + (math.sin(_phase * 1.7).abs() * act.linAmp);
    final linearAccG =
        double.parse(math.max(baseLin, _spikeLinearG).toStringAsFixed(2));

    final battPct = _battPctDouble.round();
    final battV =
        double.parse((3.30 + (battPct / 100.0) * 0.88).toStringAsFixed(2));
    final rssi = -60 + (_rng.nextInt(7) - 3);

    // Unit Quaternion (ZYX) sinkron dengan pitch, roll, yaw
    final pRad = swayPitch * math.pi / 360.0;
    final rRad = swayRoll * math.pi / 360.0;
    final yRad = _yaw * math.pi / 360.0;
    final cp = math.cos(pRad), sp = math.sin(pRad);
    final cr = math.cos(rRad), sr = math.sin(rRad);
    final cy = math.cos(yRad), sy = math.sin(yRad);

    final qw = double.parse((cr * cp * cy + sr * sp * sy).toStringAsFixed(4));
    final qx = double.parse((sr * cp * cy - cr * sp * sy).toStringAsFixed(4));
    final qy = double.parse((cr * sp * cy + sr * cp * sy).toStringAsFixed(4));
    final qz = double.parse((cr * cp * sy - sr * sp * cy).toStringAsFixed(4));

    final telemetry = LiveTelemetry(
      seq: _seq,
      tsMs: now,
      uptimeMs: _uptimeMs,
      deviceState: _state,
      sensorType: 'BNO055',
      accG: accG,
      linearAccG: linearAccG,
      pitch: double.parse(swayPitch.toStringAsFixed(1)),
      roll: double.parse(swayRoll.toStringAsFixed(1)),
      yaw: double.parse(_yaw.toStringAsFixed(1)),
      qw: qw,
      qx: qx,
      qy: qy,
      qz: qz,
      calibSys: 3,
      calibGyro: 3,
      calibAccel: 2,
      calibMag: 3,
      battPct: battPct,
      battV: battV,
      wifiRssi: rssi,
      buzzerOn: _buzzerOn,
      countdownRemS: _countdownRemS,
      lastButton: _lastButton,
      offlinePendingCount: _offlinePendingCount,
      fwVersion: _fwVersion,
      ipAddr: _ipAddr,
      testMode: _testMode,
      postureCalibrated: _postureCalibrated,
    );

    if (!_liveController.isClosed) {
      _liveController.add(telemetry);
    }
    if (!_presenceController.isClosed) {
      _presenceController.add(
        PresenceState(
          connected: true,
          lastSeenMs: now,
          disconnectReason: 'none',
        ),
      );
    }
  }

  void _appendHistory({
    required DeviceState state,
    required double accG,
    required double linearAccG,
    required double pitch,
    required double roll,
    required bool offlineSync,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    _history = [
      HistoryEvent(
        id: 'sim_hist_$now',
        seq: _seq,
        tsMs: now,
        deviceState: state,
        accG: accG,
        linearAccG: linearAccG,
        pitch: pitch,
        roll: roll,
        yaw: double.parse(_yaw.toStringAsFixed(1)),
        battPct: _battPctDouble.round(),
        wifiRssi: -61,
        offlineSync: offlineSync,
      ),
      ..._history,
    ];
    _emitHistory();
  }

  void _emitHistory() {
    if (_disposed || _historyController.isClosed) return;
    _historyController.add(List<HistoryEvent>.unmodifiable(_history));
  }

  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    stop();
    await _liveController.close();
    await _presenceController.close();
    await _historyController.close();
  }
}
