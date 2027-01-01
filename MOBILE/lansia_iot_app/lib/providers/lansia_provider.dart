import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/command_model.dart';
import '../models/history_event_model.dart';
import '../models/telemetry_model.dart';
import '../models/training_sample_model.dart';
import '../services/alarm_service.dart';
import '../services/contact_service.dart';
import '../services/firebase_telemetry_service.dart';
import '../services/simulator_service.dart';
import '../services/usb_serial_service.dart';

/// Mode sumber data aktif aplikasi.
enum AppConnectionMode {
  simulator('SIMULATOR', 'Mode Simulator Lokal'),
  firebaseLive('LIVE', 'Live Firebase RTDB'),
  usbSerial('USB-OTG', 'USB-OTG Serial 115200');

  final String pillLabel;
  final String fullLabel;

  const AppConnectionMode(this.pillLabel, this.fullLabel);
}

/// State management utama berbasis `provider` (`ChangeNotifier`) yang
/// menyatukan Live Firebase RTDB, USB-OTG Serial (`serial_bridge.cpp`),
/// Mode Simulator Lokal (8 preset aktivitas), dataset Training AI, kontak
/// Telepon/WA/Telegram, dan Full-Screen Emergency Overlay + sirene.
class LansiaProvider extends ChangeNotifier {
  static const String _prefDeviceId = 'lansia_device_id';
  static const String _prefEmergencyPhone = 'lansia_emergency_phone';
  static const String _prefTelegramHandle = 'lansia_telegram_handle';
  static const String _prefContactChannel = 'lansia_contact_channel';
  static const String _prefActiveTheme = 'lansia_active_theme';
  static const String _prefAppThemeMode = 'lansia_app_theme_mode';
  static const String _prefAccThreshold = 'lansia_acc_threshold_g';
  static const String _prefTiltThreshold = 'lansia_tilt_threshold_deg';
  static const String _prefCountdownSec = 'lansia_countdown_sec';
  static const String _prefUseSimulator = 'lansia_use_simulator';
  static const String _prefAlarmMuted = 'lansia_alarm_muted';
  static const String _prefTrainingSamples = 'lansia_training_samples_v1';

  static const int _staleAfterMs = 5000;
  static const int _offlineAfterMs = 15000;
  static const int _chartWindowMs = 30000;
  static const int _minValidEpochMs = 1700000000000; // Nov 2023+ (NTP valid)
  static const int recordingTargetFrames = 10;

  final FirebaseTelemetryService _firebaseService;
  final SimulatorService _simulatorService;
  final UsbSerialService _usbService;
  final AlarmService _alarmService;
  final bool firebaseAvailable;
  final String? firebaseInitError;

  StreamSubscription<LiveTelemetry?>? _liveSub;
  StreamSubscription<PresenceState?>? _presenceSub;
  StreamSubscription<List<HistoryEvent>>? _historySub;
  StreamSubscription<SharedRtdbConfig?>? _configSub;
  StreamSubscription<void>? _usbDetachSub;
  Timer? _connectionWatchTimer;

  bool _isDisposed = false;
  bool _initialized = false;
  AppConnectionMode _connectionMode = AppConnectionMode.simulator;
  bool _hasReceivedLiveData = false;
  bool _awaitingFirstLivePacket = true;
  bool _alarmMuted = false;

  String _deviceId = 'wearable_01';
  String _emergencyPhone = '081234567890';
  String _telegramHandle = '';
  EmergencyContactChannel _contactChannel = EmergencyContactChannel.ask;
  int _activeThemeId = 0;
  ThemeMode _appThemeMode = ThemeMode.system;
  ThresholdConfig _thresholds = const ThresholdConfig();

  LiveTelemetry _live = LiveTelemetry.empty();
  PresenceState _presence = PresenceState.initial();
  List<HistoryEvent> _history = const [];
  final List<TelemetryChartPoint> _chartPoints = [];

  int _lastPacketLocalMs = 0;
  final List<int> _rxTimestamps = [];
  final List<int> _txTimestamps = [];
  double _rxHz = 0.0;
  double _txHz = 0.0;

  ConnectionStatus _connectionStatus = ConnectionStatus.offline;
  String _lastRelativeLabel = 'Menunggu data...';
  bool _overlayDismissedForCurrentIncident = false;
  bool _suppressedStaleEmergency = false;
  int _lastEmergencySeq = -1;
  String? _streamError;

  // Training AI — Real IMU Dataset Collector state
  bool _isRecordingSample = false;
  String _recordingLabel = 'Normal';
  final List<ImuFrame> _recordingBuffer = [];
  List<TrainingSample> _trainingSamples = [];

  final Map<CommandType, CommandFeedback> _commandFeedbacks = {};

  LansiaProvider({
    required this.firebaseAvailable,
    this.firebaseInitError,
    FirebaseTelemetryService? firebaseService,
    SimulatorService? simulatorService,
    UsbSerialService? usbService,
    AlarmService? alarmService,
  })  : _firebaseService = firebaseService ?? FirebaseTelemetryService(),
        _simulatorService = simulatorService ?? SimulatorService(),
        _usbService = usbService ?? UsbSerialService(),
        _alarmService = alarmService ?? AlarmService() {
    _connectionMode = firebaseAvailable
        ? AppConnectionMode.firebaseLive
        : AppConnectionMode.simulator;
  }

  // Getters
  bool get initialized => _initialized;
  AppConnectionMode get connectionMode => _connectionMode;
  bool get useSimulator => _connectionMode == AppConnectionMode.simulator;
  bool get isUsbConnected =>
      _connectionMode == AppConnectionMode.usbSerial && _usbService.isConnected;
  String? get usbDeviceName => _usbService.connectedProductName;
  SimulatorActivity get simulatorActivity => _simulatorService.activity;

  String get deviceId => _deviceId;
  String get emergencyPhone => _emergencyPhone;
  String get telegramHandle => _telegramHandle;
  EmergencyContactChannel get contactChannel => _contactChannel;
  int get activeThemeId => _activeThemeId;
  ThemeMode get appThemeMode => _appThemeMode;
  ThresholdConfig get thresholds => _thresholds;

  LiveTelemetry get live => _live;
  PresenceState get presence => _presence;
  List<HistoryEvent> get history => _history;
  List<TelemetryChartPoint> get chartPoints =>
      List<TelemetryChartPoint>.unmodifiable(_chartPoints);
  ConnectionStatus get connectionStatus => _connectionStatus;
  bool get hasReceivedLiveData => _hasReceivedLiveData;
  String get lastUpdatedRelativeLabel => _lastRelativeLabel;
  double get rxHz => _rxHz;
  double get txHz => _txHz;
  String? get streamError => _streamError;
  bool get isAlarmPlaying => _alarmService.isPlaying;
  bool get alarmMuted => _alarmMuted;

  bool get isRecordingSample => _isRecordingSample;
  String get recordingLabel => _recordingLabel;
  int get recordingFrameCount => _recordingBuffer.length;
  List<TrainingSample> get trainingSamples =>
      List<TrainingSample>.unmodifiable(_trainingSamples);

  ActivityClassification get liveClassification =>
      ActivityClassification.fromTelemetry(
        _live,
        accThresholdG: _thresholds.accThresholdG,
        tiltThresholdDeg: _thresholds.tiltThresholdDeg,
      );

  bool get showEmergencyOverlay =>
      _live.deviceState.isEmergency &&
      !_overlayDismissedForCurrentIncident &&
      !_suppressedStaleEmergency;

  bool get isLowBattery =>
      _hasReceivedLiveData && _live.battPct > 0 && _live.battPct < 20;

  CommandFeedback? feedbackFor(CommandType type) => _commandFeedbacks[type];

  /// Inisialisasi preferensi persisten lalu mulai stream data.
  Future<void> initialize() async {
    if (_initialized || _isDisposed) return;

    try {
      final prefs = await SharedPreferences.getInstance();
      _deviceId = prefs.getString(_prefDeviceId)?.trim().isNotEmpty == true
          ? prefs.getString(_prefDeviceId)!.trim()
          : 'wearable_01';
      _emergencyPhone =
          prefs.getString(_prefEmergencyPhone)?.trim().isNotEmpty == true
              ? prefs.getString(_prefEmergencyPhone)!.trim()
              : '081234567890';
      _telegramHandle = prefs.getString(_prefTelegramHandle)?.trim() ?? '';
      _contactChannel =
          EmergencyContactChannel.fromWire(prefs.getString(_prefContactChannel));
      _activeThemeId = (prefs.getInt(_prefActiveTheme) ?? 0).clamp(0, 4);
      _appThemeMode = _decodeThemeMode(prefs.getString(_prefAppThemeMode));
      _alarmMuted = prefs.getBool(_prefAlarmMuted) ?? false;
      _thresholds = ThresholdConfig(
        accThresholdG:
            (prefs.getDouble(_prefAccThreshold) ?? 2.5).clamp(1.5, 5.0),
        tiltThresholdDeg:
            (prefs.getDouble(_prefTiltThreshold) ?? 60.0).clamp(30.0, 85.0),
        countdownSec: (prefs.getInt(_prefCountdownSec) ?? 15).clamp(3, 30),
      );
      if (firebaseAvailable) {
        final savedSim = prefs.getBool(_prefUseSimulator) ?? false;
        _connectionMode = savedSim
            ? AppConnectionMode.simulator
            : AppConnectionMode.firebaseLive;
      } else {
        _connectionMode = AppConnectionMode.simulator;
      }

      final rawSamples = prefs.getString(_prefTrainingSamples);
      if (rawSamples != null && rawSamples.isNotEmpty) {
        final decoded = jsonDecode(rawSamples);
        if (decoded is List) {
          _trainingSamples = decoded
              .whereType<Map>()
              .map((m) => TrainingSample.fromJson(Map<String, dynamic>.from(m)))
              .toList();
        }
      }
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[LansiaProvider] Gagal baca SharedPreferences: $e');
      }
    }

    _initialized = true;
    _bindActiveDataSource();
    _connectionWatchTimer = Timer.periodic(
      const Duration(seconds: 1),
      (_) => _refreshConnectionStatus(),
    );
    _safeNotify();
  }

  /// Beralih antara Mode Simulator Lokal dan Live Firebase RTDB.
  Future<String?> setSimulatorMode(bool enabled) async {
    return setConnectionMode(
      enabled ? AppConnectionMode.simulator : AppConnectionMode.firebaseLive,
    );
  }

  /// Beralih mode koneksi utama (`simulator` / `firebaseLive`).
  Future<String?> setConnectionMode(AppConnectionMode nextMode) async {
    if (nextMode == AppConnectionMode.firebaseLive && !firebaseAvailable) {
      final detail = firebaseInitError != null && firebaseInitError!.isNotEmpty
          ? ' ($firebaseInitError)'
          : '';
      return 'Firebase belum terkonfigurasi (google-services.json belum dipasang).$detail';
    }
    if (nextMode == AppConnectionMode.usbSerial) {
      return connectUsbDevice();
    }
    if (_connectionMode == nextMode) return null;

    if (_connectionMode == AppConnectionMode.usbSerial) {
      await _usbService.disconnect();
    }

    _connectionMode = nextMode;
    _resetTransientTelemetryState(
      initialStatus: nextMode == AppConnectionMode.simulator
          ? ConnectionStatus.online
          : ConnectionStatus.offline,
    );
    await _alarmService.stopEmergencyAlarm();

    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(
        _prefUseSimulator,
        nextMode == AppConnectionMode.simulator,
      );
    } catch (_) {}

    _bindActiveDataSource();
    _safeNotify();
    return null;
  }

  /// Daftar perangkat USB-OTG ESP32 yang tercolok ke HP Android.
  Future<List<UsbDeviceInfo>> listUsbDevices() => _usbService.listDevices();

  /// Hubungkan ESP32 lewat kabel USB-OTG Serial (`115200 baud`).
  Future<String?> connectUsbDevice({int deviceId = -1}) async {
    final err = await _usbService.connect(deviceId: deviceId, baudRate: 115200);
    if (err != null) return err;

    _connectionMode = AppConnectionMode.usbSerial;
    _resetTransientTelemetryState(initialStatus: ConnectionStatus.stale);
    await _alarmService.stopEmergencyAlarm();
    _bindActiveDataSource();
    _safeNotify();
    return null;
  }

  /// Kirim kredensial Wi-Fi ke ESP32 via kabel USB-OTG (`SET_WIFI` -> `WIFI_SAVED`).
  Future<String?> sendUsbWifiProvisioning({
    required String ssid,
    required String password,
    required String deviceId,
  }) async {
    _recordTx();
    final err = await _usbService.sendSetWifi(
      ssid: ssid,
      password: password,
      deviceId: deviceId,
    );
    if (err == null) {
      await saveAppSettings(
        deviceId: deviceId,
        emergencyPhone: _emergencyPhone,
        telegramHandle: _telegramHandle,
        contactChannel: _contactChannel,
      );
    }
    return err;
  }

  /// Perbarui Device ID, nomor darurat, Telegram, dan saluran kontak persisten.
  Future<void> saveAppSettings({
    required String deviceId,
    required String emergencyPhone,
    String? telegramHandle,
    EmergencyContactChannel? contactChannel,
  }) async {
    final cleanId = deviceId.trim().isEmpty ? 'wearable_01' : deviceId.trim();
    final cleanPhone = emergencyPhone.trim();
    final cleanTg = (telegramHandle ?? _telegramHandle).trim();
    final nextChannel = contactChannel ?? _contactChannel;
    final deviceChanged = cleanId != _deviceId;

    _deviceId = cleanId;
    _emergencyPhone = cleanPhone;
    _telegramHandle = cleanTg;
    _contactChannel = nextChannel;

    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_prefDeviceId, _deviceId);
      await prefs.setString(_prefEmergencyPhone, _emergencyPhone);
      await prefs.setString(_prefTelegramHandle, _telegramHandle);
      await prefs.setString(_prefContactChannel, _contactChannel.wireValue);
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[LansiaProvider] Gagal simpan pengaturan: $e');
      }
    }

    if (deviceChanged && _connectionMode == AppConnectionMode.firebaseLive) {
      _resetTransientTelemetryState(initialStatus: ConnectionStatus.offline);
      _bindActiveDataSource();
    }

    if (firebaseAvailable && _connectionMode == AppConnectionMode.firebaseLive) {
      unawaited(
        _firebaseService.writeSharedConfig(
          _deviceId,
          emergencyPhone: _emergencyPhone,
          telegramHandle: _telegramHandle,
          preferredChannel: _contactChannel.wireValue,
        ),
      );
    }
    _safeNotify();
  }

  /// Ubah tema aplikasi (Sistem / Terang Krem / Gelap) secara persisten.
  Future<void> setAppThemeMode(ThemeMode mode) async {
    if (_appThemeMode == mode) return;
    _appThemeMode = mode;
    _safeNotify();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_prefAppThemeMode, _encodeThemeMode(mode));
    } catch (_) {}
  }

  /// Bisukan / nyalakan suara sirene darurat HP secara persisten.
  Future<void> setAlarmMuted(bool muted) async {
    if (_alarmMuted == muted) return;
    _alarmMuted = muted;
    if (muted) {
      unawaited(_alarmService.stopEmergencyAlarm());
    } else if (showEmergencyOverlay) {
      unawaited(_alarmService.startEmergencyAlarm());
    }
    _safeNotify();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_prefAlarmMuted, muted);
    } catch (_) {}
  }

  Future<void> toggleAlarmMuted() => setAlarmMuted(!_alarmMuted);

  /// Kontrol aktivitas bawaan di Mode Simulator Lokal.
  void setSimulatorActivity(SimulatorActivity activity) {
    if (!useSimulator) return;
    if (activity.isEmergencyScenario) {
      _overlayDismissedForCurrentIncident = false;
    }
    _simulatorService.setActivity(activity);
    _safeNotify();
  }

  void simulateFall() => setSimulatorActivity(SimulatorActivity.fallFront);

  void simulateSos() => setSimulatorActivity(SimulatorActivity.sos);

  // =========================================================================
  // Training AI — Real IMU Dataset Collector (BNO055 -> CSV/JSON)
  // =========================================================================

  void startRecordingSample(String label) {
    if (_isRecordingSample) return;
    _recordingLabel = label;
    _recordingBuffer.clear();
    _isRecordingSample = true;
    // Langsung ambil frame awal jika data telemetri sudah tersedia.
    if (_hasReceivedLiveData) {
      _recordingBuffer.add(ImuFrame.fromTelemetry(_live));
    }
    _safeNotify();
  }

  void cancelRecordingSample() {
    if (!_isRecordingSample) return;
    _isRecordingSample = false;
    _recordingBuffer.clear();
    _safeNotify();
  }

  Future<void> deleteTrainingSample(String id) async {
    _trainingSamples = _trainingSamples.where((s) => s.id != id).toList();
    _safeNotify();
    await _persistTrainingSamples();
  }

  String exportDatasetCsv() => TrainingSample.encodeListCsv(_trainingSamples);

  String exportDatasetWebAiCsv() =>
      TrainingSample.encodeListWebAiStudioCsv(_trainingSamples);

  String exportDatasetJson() =>
      TrainingSample.encodeListJson(_trainingSamples, _deviceId);

  // =========================================================================
  // Downlink Commands (Firebase RTDB / USB-OTG / Simulator)
  // =========================================================================

  Future<CommandAck> sendFindMeBuzzer({bool? target}) {
    final desired = target ?? !_live.buzzerOn;
    return _dispatchCommand(
      DeviceCommand(
        cmdId: _newCmdId('cmd'),
        type: CommandType.findMeBuzzer,
        issuedTsMs: DateTime.now().millisecondsSinceEpoch,
        buzzerTarget: desired,
      ),
    );
  }

  Future<CommandAck> sendAckResetAlert() async {
    _overlayDismissedForCurrentIncident = true;
    unawaited(_alarmService.stopEmergencyAlarm());
    _safeNotify();

    return _dispatchCommand(
      DeviceCommand(
        cmdId: _newCmdId('cmd'),
        type: CommandType.ackResetAlert,
        issuedTsMs: DateTime.now().millisecondsSinceEpoch,
      ),
    );
  }

  Future<CommandAck> sendSetThreshold(ThresholdConfig next) async {
    final clamped = ThresholdConfig(
      accThresholdG:
          double.parse(next.accThresholdG.clamp(1.5, 5.0).toStringAsFixed(1)),
      tiltThresholdDeg: double.parse(
        next.tiltThresholdDeg.clamp(30.0, 85.0).toStringAsFixed(0),
      ),
      countdownSec: next.countdownSec.clamp(3, 30),
    );

    final ack = await _dispatchCommand(
      DeviceCommand(
        cmdId: _newCmdId('cmd'),
        type: CommandType.setThreshold,
        issuedTsMs: DateTime.now().millisecondsSinceEpoch,
        accThresholdG: clamped.accThresholdG,
        tiltThresholdDeg: clamped.tiltThresholdDeg,
        countdownSec: clamped.countdownSec,
      ),
    );

    if (ack.status.isSuccess) {
      _thresholds = clamped;
      if (_connectionMode == AppConnectionMode.firebaseLive) {
        unawaited(
          _firebaseService.writeSharedConfig(_deviceId, thresholds: clamped),
        );
      }
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setDouble(_prefAccThreshold, clamped.accThresholdG);
        await prefs.setDouble(_prefTiltThreshold, clamped.tiltThresholdDeg);
        await prefs.setInt(_prefCountdownSec, clamped.countdownSec);
      } catch (_) {}
      _safeNotify();
    }
    return ack;
  }

  Future<CommandAck> sendSetTheme(int themeId) async {
    final safeId = themeId.clamp(0, 4);
    final ack = await _dispatchCommand(
      DeviceCommand(
        cmdId: _newCmdId('cmd'),
        type: CommandType.setTheme,
        issuedTsMs: DateTime.now().millisecondsSinceEpoch,
        theme: safeId,
      ),
    );

    if (ack.status.isSuccess) {
      _activeThemeId = safeId;
      if (_connectionMode == AppConnectionMode.firebaseLive) {
        unawaited(
          _firebaseService.writeSharedConfig(_deviceId, theme: safeId),
        );
      }
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setInt(_prefActiveTheme, safeId);
      } catch (_) {}
      _safeNotify();
    }
    return ack;
  }

  Future<CommandAck> sendCloudOtaUpdate(String otaUrl) {
    return _dispatchCommand(
      DeviceCommand(
        cmdId: _newCmdId('cmd_ota'),
        type: CommandType.otaUpdate,
        issuedTsMs: DateTime.now().millisecondsSinceEpoch,
        issuedBy: 'android_caregiver_ota',
        otaUrl: otaUrl.trim(),
      ),
    );
  }

  Future<CommandAck> sendPing() {
    return _dispatchCommand(
      DeviceCommand(
        cmdId: _newCmdId('ping'),
        type: CommandType.ping,
        issuedTsMs: DateTime.now().millisecondsSinceEpoch,
        issuedBy: 'android_connection_ping',
      ),
    );
  }

  /// Kalibrasi postur berdiri 1-klik (`q_tare` + offset BNO055 ke NVS ESP32)
  /// atau reset kalibrasi (`reset: true`).
  Future<CommandAck> sendCalibratePosture({bool reset = false}) {
    return _dispatchCommand(
      DeviceCommand(
        cmdId: _newCmdId('cal'),
        type: CommandType.calibratePosture,
        issuedTsMs: DateTime.now().millisecondsSinceEpoch,
        issuedBy: 'android_caregiver_calib',
        resetCalibration: reset,
      ),
    );
  }

  /// Aktifkan/matikan Mode Uji (Maintenance) pada ESP32.
  Future<CommandAck> sendSetTestMode(bool enabled) {
    return _dispatchCommand(
      DeviceCommand(
        cmdId: _newCmdId('test'),
        type: CommandType.setTestMode,
        issuedTsMs: DateTime.now().millisecondsSinceEpoch,
        issuedBy: 'android_caregiver_testmode',
        testMode: enabled,
      ),
    );
  }

  /// Restart wearable ESP32 dari jarak jauh (solusi saat tombol reset tertutup casing).
  Future<CommandAck> sendRebootDevice() {
    return _dispatchCommand(
      DeviceCommand(
        cmdId: _newCmdId('reboot'),
        type: CommandType.rebootDevice,
        issuedTsMs: DateTime.now().millisecondsSinceEpoch,
        issuedBy: 'android_caregiver_reboot',
      ),
    );
  }

  Future<CommandAck> _dispatchCommand(DeviceCommand command) async {
    _recordTx();
    final startedMs = DateTime.now().millisecondsSinceEpoch;
    _commandFeedbacks[command.type] = CommandFeedback(
      type: command.type,
      inProgress: true,
    );
    _safeNotify();

    final CommandAck ack;
    switch (_connectionMode) {
      case AppConnectionMode.simulator:
        ack = await _simulatorService.sendCommand(command);
      case AppConnectionMode.usbSerial:
        ack = await _usbService.sendCommand(command);
      case AppConnectionMode.firebaseLive:
        ack = await _firebaseService.sendCommandWithAck(_deviceId, command);
    }

    final latency = DateTime.now().millisecondsSinceEpoch - startedMs;
    _commandFeedbacks[command.type] = CommandFeedback(
      type: command.type,
      inProgress: false,
      ack: ack,
      latencyMs: latency,
    );
    _safeNotify();
    return ack;
  }

  void _bindActiveDataSource() {
    _cancelSubscriptions();

    switch (_connectionMode) {
      case AppConnectionMode.simulator:
        _simulatorService.start(
          initialThresholds: _thresholds,
          initialTheme: _activeThemeId,
        );
        _liveSub = _simulatorService.liveStream.listen(_handleLiveUpdate);
        _presenceSub =
            _simulatorService.presenceStream.listen(_handlePresenceUpdate);
        _historySub =
            _simulatorService.historyStream.listen(_handleHistoryUpdate);
        return;

      case AppConnectionMode.usbSerial:
        _simulatorService.stop();
        _liveSub = _usbService.liveStream.listen(_handleLiveUpdate);
        _presenceSub = _usbService.presenceStream.listen(_handlePresenceUpdate);
        _usbDetachSub = _usbService.onDetached.listen((_) {
          _streamError = 'Kabel USB-OTG dicabut dari perangkat.';
          _connectionStatus = ConnectionStatus.offline;
          _safeNotify();
        });
        return;

      case AppConnectionMode.firebaseLive:
        _simulatorService.stop();
        _liveSub = _firebaseService.watchLive(_deviceId).listen(
          _handleLiveUpdate,
          onError: (Object err) {
            _streamError = 'Koneksi RTDB /live bermasalah: $err';
            _safeNotify();
          },
        );
        _presenceSub = _firebaseService.watchPresence(_deviceId).listen(
          _handlePresenceUpdate,
          onError: (Object err) {
            if (kDebugMode) {
              debugPrint('[LansiaProvider] presence error: $err');
            }
          },
        );
        _historySub = _firebaseService.watchHistory(_deviceId).listen(
          _handleHistoryUpdate,
          onError: (Object err) {
            if (kDebugMode) {
              debugPrint('[LansiaProvider] history error: $err');
            }
          },
        );
        _configSub = _firebaseService.watchSharedConfig(_deviceId).listen(
          _handleSharedConfigUpdate,
          onError: (Object err) {
            if (kDebugMode) {
              debugPrint('[LansiaProvider] shared config error: $err');
            }
          },
        );
    }
  }

  @visibleForTesting
  void handleLiveUpdateForTest(LiveTelemetry? next) => _handleLiveUpdate(next);

  void _handleLiveUpdate(LiveTelemetry? next) {
    if (_isDisposed) return;
    if (next == null) {
      _hasReceivedLiveData = false;
      _awaitingFirstLivePacket = true;
      _suppressedStaleEmergency = false;
      _lastPacketLocalMs = 0;
      _live = LiveTelemetry.empty();
      _refreshConnectionStatus(notify: false);
      _safeNotify();
      return;
    }

    final prevState = _live.deviceState;
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    final isInitialFirebaseSnap =
        _connectionMode == AppConnectionMode.firebaseLive &&
            _awaitingFirstLivePacket;
    _awaitingFirstLivePacket = false;

    final hasValidEpochTs =
        next.tsMs >= _minValidEpochMs && next.tsMs <= nowMs + 60000;
    final initialAgeMs =
        hasValidEpochTs ? (nowMs - next.tsMs).clamp(0, 86400000) : 0;
    final isHistoricalStaleSnapshot = isInitialFirebaseSnap &&
        hasValidEpochTs &&
        initialAgeMs >= _offlineAfterMs;

    _live = next;
    _hasReceivedLiveData = true;
    _streamError = null;

    if (isHistoricalStaleSnapshot) {
      // Snapshot lama dari sesi ESP32 sebelumnya — tandai OFFLINE & jangan
      // bunyikan sirene/overlay palsu untuk insiden historis.
      _lastPacketLocalMs = next.tsMs;
      if (next.deviceState.isEmergency) {
        _suppressedStaleEmergency = true;
        _lastEmergencySeq = next.seq;
      }
      _refreshConnectionStatus(notify: false);
      _safeNotify();
      return;
    }

    _suppressedStaleEmergency = false;
    _lastPacketLocalMs = nowMs;
    _rxTimestamps.add(nowMs);

    // Rekam titik grafik 30 detik terakhir.
    _chartPoints.add(
      TelemetryChartPoint(
        tsMs: nowMs,
        accG: next.accG,
        linearAccG: next.linearAccG,
      ),
    );
    final cutoff = nowMs - _chartWindowMs;
    while (_chartPoints.isNotEmpty && _chartPoints.first.tsMs < cutoff) {
      _chartPoints.removeAt(0);
    }

    // Rekam dataset IMU Training AI bila sedang aktif.
    if (_isRecordingSample) {
      _recordingBuffer.add(ImuFrame.fromTelemetry(next));
      if (_recordingBuffer.length >= recordingTargetFrames) {
        final sample = TrainingSample.fromFrames(
          id: 'ds_$nowMs',
          label: _recordingLabel,
          createdAtMs: nowMs,
          frames: List<ImuFrame>.from(_recordingBuffer),
        );
        _trainingSamples = [sample, ..._trainingSamples];
        _isRecordingSample = false;
        _recordingBuffer.clear();
        unawaited(_persistTrainingSamples());
      }
    }

    // Deteksi transisi darurat untuk Emergency Overlay & sirene.
    if (next.deviceState.isEmergency) {
      final isNewEmergency =
          !prevState.isEmergency || next.seq != _lastEmergencySeq;
      if (!prevState.isEmergency) {
        _overlayDismissedForCurrentIncident = false;
      }
      if (isNewEmergency && !_overlayDismissedForCurrentIncident) {
        _lastEmergencySeq = next.seq;
        if (!_alarmMuted) {
          unawaited(_alarmService.startEmergencyAlarm());
        }
      }
    } else {
      _overlayDismissedForCurrentIncident = false;
      if (_alarmService.isPlaying) {
        unawaited(_alarmService.stopEmergencyAlarm());
      }
    }

    _refreshConnectionStatus(notify: false);
    _safeNotify();
  }

  void _handleSharedConfigUpdate(SharedRtdbConfig? cfg) {
    if (_isDisposed || cfg == null) return;
    bool changed = false;

    final nextAcc = cfg.accThresholdG != null
        ? double.parse(cfg.accThresholdG!.clamp(1.5, 5.0).toStringAsFixed(1))
        : _thresholds.accThresholdG;
    final nextTilt = cfg.tiltThresholdDeg != null
        ? double.parse(cfg.tiltThresholdDeg!.clamp(30.0, 85.0).toStringAsFixed(0))
        : _thresholds.tiltThresholdDeg;
    final nextCd = cfg.countdownSec != null
        ? cfg.countdownSec!.clamp(3, 30)
        : _thresholds.countdownSec;

    if (nextAcc != _thresholds.accThresholdG ||
        nextTilt != _thresholds.tiltThresholdDeg ||
        nextCd != _thresholds.countdownSec) {
      _thresholds = ThresholdConfig(
        accThresholdG: nextAcc,
        tiltThresholdDeg: nextTilt,
        countdownSec: nextCd,
      );
      changed = true;
    }

    if (cfg.theme != null) {
      final safeTheme = cfg.theme!.clamp(0, 4);
      if (safeTheme != _activeThemeId) {
        _activeThemeId = safeTheme;
        changed = true;
      }
    }

    if (cfg.emergencyPhone != null && cfg.emergencyPhone != _emergencyPhone) {
      _emergencyPhone = cfg.emergencyPhone!;
      changed = true;
    }

    if (cfg.telegramHandle != null && cfg.telegramHandle != _telegramHandle) {
      _telegramHandle = cfg.telegramHandle!;
      changed = true;
    }

    if (cfg.preferredChannel != null) {
      final parsedChannel =
          EmergencyContactChannel.fromWire(cfg.preferredChannel);
      if (parsedChannel != _contactChannel) {
        _contactChannel = parsedChannel;
        changed = true;
      }
    }

    if (changed) {
      unawaited(_persistSyncedConfig());
      _safeNotify();
    }
  }

  Future<void> _persistSyncedConfig() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setDouble(_prefAccThreshold, _thresholds.accThresholdG);
      await prefs.setDouble(_prefTiltThreshold, _thresholds.tiltThresholdDeg);
      await prefs.setInt(_prefCountdownSec, _thresholds.countdownSec);
      await prefs.setInt(_prefActiveTheme, _activeThemeId);
      await prefs.setString(_prefEmergencyPhone, _emergencyPhone);
      await prefs.setString(_prefTelegramHandle, _telegramHandle);
      await prefs.setString(_prefContactChannel, _contactChannel.wireValue);
    } catch (_) {}
  }

  void _handlePresenceUpdate(PresenceState? next) {
    if (_isDisposed) return;
    _presence = next ?? PresenceState.initial();
    _refreshConnectionStatus(notify: false);
    _safeNotify();
  }

  void _handleHistoryUpdate(List<HistoryEvent> events) {
    if (_isDisposed) return;
    _history = events;
    _safeNotify();
  }

  void _refreshConnectionStatus({bool notify = true}) {
    if (_isDisposed) return;
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    _updateRates(nowMs);

    ConnectionStatus nextStatus;
    int refMs = _lastPacketLocalMs;

    if (_connectionMode == AppConnectionMode.simulator) {
      nextStatus = ConnectionStatus.online;
    } else if (_connectionMode == AppConnectionMode.usbSerial) {
      if (!_usbService.isConnected) {
        nextStatus = ConnectionStatus.offline;
      } else if (refMs == 0) {
        nextStatus = ConnectionStatus.stale;
      } else {
        final ageMs = (nowMs - refMs).clamp(0, 86400000);
        nextStatus = ageMs <= _staleAfterMs
            ? ConnectionStatus.online
            : (ageMs <= _offlineAfterMs
                ? ConnectionStatus.stale
                : ConnectionStatus.offline);
      }
    } else if (!_hasReceivedLiveData && !_presence.connected) {
      nextStatus = ConnectionStatus.offline;
      refMs = _presence.lastSeenMs;
    } else {
      if (refMs == 0 && _presence.lastSeenMs > 0) {
        refMs = _presence.lastSeenMs;
      }
      final ageMs =
          refMs > 0 ? (nowMs - refMs).clamp(0, 86400000) : _offlineAfterMs + 1;
      if (!_presence.connected && !_hasReceivedLiveData) {
        nextStatus = ConnectionStatus.offline;
      } else if (ageMs <= _staleAfterMs) {
        nextStatus = ConnectionStatus.online;
      } else if (ageMs <= _offlineAfterMs) {
        nextStatus = ConnectionStatus.stale;
      } else {
        nextStatus = ConnectionStatus.offline;
      }
    }

    final nextRelative = _computeRelativeLabel(nowMs, refMs);
    final changed =
        nextStatus != _connectionStatus || nextRelative != _lastRelativeLabel;
    _connectionStatus = nextStatus;
    _lastRelativeLabel = nextRelative;

    if (changed && notify) {
      _safeNotify();
    }
  }

  void _recordTx() {
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    _txTimestamps.add(nowMs);
    _updateRates(nowMs);
  }

  void _updateRates(int nowMs) {
    final winStart = nowMs - 2000;
    while (_rxTimestamps.isNotEmpty && _rxTimestamps.first < winStart) {
      _rxTimestamps.removeAt(0);
    }
    while (_txTimestamps.isNotEmpty && _txTimestamps.first < winStart) {
      _txTimestamps.removeAt(0);
    }
    _rxHz = _rxTimestamps.length / 2.0;
    _txHz = _txTimestamps.length / 2.0;
  }

  String _computeRelativeLabel(int nowMs, int refMs) {
    if (!_hasReceivedLiveData && refMs <= 0) return 'Menunggu data...';
    final diffSec = ((nowMs - refMs) / 1000).floor();
    if (diffSec < 3) return 'Baru saja';
    if (diffSec < 60) return '$diffSec dtk lalu';
    final mins = diffSec ~/ 60;
    if (mins < 60) return '$mins mnt lalu';
    final hours = mins ~/ 60;
    return '$hours jam lalu';
  }

  void _resetTransientTelemetryState({required ConnectionStatus initialStatus}) {
    _hasReceivedLiveData = false;
    _awaitingFirstLivePacket = true;
    _lastPacketLocalMs = 0;
    _rxTimestamps.clear();
    _txTimestamps.clear();
    _rxHz = 0.0;
    _txHz = 0.0;
    _lastRelativeLabel = 'Menunggu data...';
    _connectionStatus = initialStatus;
    _live = LiveTelemetry.empty();
    _presence = PresenceState.initial();
    _history = const [];
    _chartPoints.clear();
    _streamError = null;
    _overlayDismissedForCurrentIncident = false;
    _suppressedStaleEmergency = false;
    _isRecordingSample = false;
    _recordingBuffer.clear();
  }

  Future<void> _persistTrainingSamples() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final trimmed = _trainingSamples.take(40).toList();
      final encoded = jsonEncode(trimmed.map((s) => s.toJson()).toList());
      await prefs.setString(_prefTrainingSamples, encoded);
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[LansiaProvider] Gagal simpan dataset AI: $e');
      }
    }
  }

  static ThemeMode _decodeThemeMode(String? raw) {
    return switch (raw) {
      'light' => ThemeMode.light,
      'dark' => ThemeMode.dark,
      _ => ThemeMode.system,
    };
  }

  static String _encodeThemeMode(ThemeMode mode) {
    return switch (mode) {
      ThemeMode.light => 'light',
      ThemeMode.dark => 'dark',
      ThemeMode.system => 'system',
    };
  }

  String _newCmdId(String prefix) =>
      '${prefix}_${DateTime.now().millisecondsSinceEpoch}';

  void _cancelSubscriptions() {
    _liveSub?.cancel();
    _liveSub = null;
    _presenceSub?.cancel();
    _presenceSub = null;
    _historySub?.cancel();
    _historySub = null;
    _configSub?.cancel();
    _configSub = null;
    _usbDetachSub?.cancel();
    _usbDetachSub = null;
  }

  void _safeNotify() {
    if (!_isDisposed) {
      notifyListeners();
    }
  }

  @override
  void dispose() {
    _isDisposed = true;
    _connectionWatchTimer?.cancel();
    _connectionWatchTimer = null;
    _cancelSubscriptions();
    unawaited(_simulatorService.dispose());
    unawaited(_firebaseService.dispose());
    unawaited(_usbService.dispose());
    unawaited(_alarmService.dispose());
    super.dispose();
  }
}
