import 'package:flutter_test/flutter_test.dart';
import 'package:lansia_iot_app/main.dart';
import 'package:lansia_iot_app/models/command_model.dart';
import 'package:lansia_iot_app/models/history_event_model.dart';
import 'package:lansia_iot_app/models/telemetry_model.dart';
import 'package:lansia_iot_app/models/training_sample_model.dart';
import 'package:lansia_iot_app/providers/lansia_provider.dart';
import 'package:lansia_iot_app/services/contact_service.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  test('LiveTelemetry.fromMap parses exact FIREBASE_SCHEMA.json contract', () {
    final map = <String, Object?>{
      'seq': 42,
      'ts_ms': 1735689600000,
      'uptime_ms': 120000,
      'device_state': 'PRE_ALARM_15S',
      'sensor_type': 'BNO055',
      'acc_g': 3.45,
      'linear_acc_g': 2.41,
      'pitch': 72.5,
      'roll': 14.2,
      'yaw': 185.0,
      'qw': 0.9123,
      'qx': 0.1234,
      'qy': 0.2345,
      'qz': 0.3100,
      'calib_sys': 3,
      'calib_gyro': 3,
      'calib_accel': 2,
      'calib_mag': 3,
      'batt_pct': 88,
      'batt_v': 4.05,
      'wifi_rssi': -62,
      'buzzer_on': true,
      'countdown_rem_s': 12,
      'last_button': 'START',
      'offline_pending_count': 2,
      'fw_version': '1.2.0',
      'ip_addr': '192.168.1.42',
    };

    final live = LiveTelemetry.fromMap(map);
    expect(live.seq, 42);
    expect(live.deviceState, DeviceState.preAlarm15s);
    expect(live.accG, 3.45);
    expect(live.linearAccG, 2.41);
    expect(live.countdownRemS, 12);
    expect(live.offlinePendingCount, 2);
    expect(live.fwVersion, '1.2.0');
    expect(live.hasValidLocalIp, isTrue);
  });

  test('HistoryEvent & DeviceCommand/Ack adhere to RTDB wire keys', () {
    final ev = HistoryEvent.fromMap('push_01', {
      'seq': 101,
      'ts_ms': 1735689600000,
      'device_state': 'FALL_ALERT',
      'acc_g': 3.6,
      'linear_acc_g': 2.5,
      'pitch': 75.0,
      'roll': 15.0,
      'yaw': 120.0,
      'batt_pct': 82,
      'wifi_rssi': -68,
      'offline_sync': true,
    });
    expect(ev.isEmergencyEvent, isTrue);
    expect(ev.offlineSync, isTrue);
    expect(ev.peakAccG, 3.6);

    final cmd = DeviceCommand(
      cmdId: 'cmd_123',
      type: CommandType.setTheme,
      issuedTsMs: 1735689600000,
      theme: 3,
    );
    final json = cmd.toJson();
    expect(json['type'], 'SET_THEME');
    expect(json['theme'], 3);

    final ack = CommandAck.fromMap(
      {
        'cmd_id': 'cmd_123',
        'type': 'SET_THEME',
        'status': 'CONFIRMED',
        'applied_ts_ms': 1735689600500,
        'eeprom_saved': false,
        'error_msg': '',
      },
      fallbackCmd: cmd,
    );
    expect(ack.status, AckStatus.confirmed);
    expect(ack.status.isSuccess, isTrue);
  });

  test('TrainingSample CSV export & Indonesian WA phone normalization work', () {
    final sample = TrainingSample.fromFrames(
      id: 'ds_1',
      label: 'Duduk',
      createdAtMs: 1735689600000,
      frames: const [
        ImuFrame(
          tsMs: 1735689600000,
          accG: 1.02,
          linearAccG: 0.04,
          pitch: 18.0,
          roll: 2.0,
          yaw: 100.0,
          qw: 0.99,
          qx: 0.1,
          qy: 0.0,
          qz: 0.0,
        ),
      ],
    );
    final csv = TrainingSample.encodeListCsv([sample]);
    expect(csv, contains('sample_id,label,timestamp_ms,acc_g'));
    expect(csv, contains('ds_1,Duduk,1735689600000,1.02'));

    final fallSample = TrainingSample.fromFrames(
      id: 'ds_fall',
      label: 'Jatuh Depan',
      createdAtMs: 1735689610000,
      frames: const [
        ImuFrame(
          tsMs: 1735689610000,
          accG: 3.42,
          linearAccG: 2.40,
          pitch: 74.0,
          roll: 12.0,
          yaw: 120.0,
          qw: 0.78,
          qx: 0.61,
          qy: 0.11,
          qz: 0.08,
        ),
        ImuFrame(
          tsMs: 1735689611000,
          accG: 1.01,
          linearAccG: 0.05,
          pitch: 76.0,
          roll: 13.0,
          yaw: 120.0,
          qw: 0.77,
          qx: 0.62,
          qy: 0.11,
          qz: 0.08,
        ),
      ],
    );
    final webCsv = TrainingSample.encodeListWebAiStudioCsv([sample, fallSample]);
    expect(
      webCsv,
      contains('id,label,peak_acc_g,max_linear_acc_g,max_tilt_deg,delta_pitch_deg,delta_roll_deg,post_impact_stillness_s'),
    );
    expect(webCsv, contains('ds_1,NORMAL,'));
    expect(webCsv, contains('ds_fall,FALL,3.42,2.4,'));

    expect(ContactService.normalizeIndonesianPhone('0812-3456-7890'), '6281234567890');
    expect(ContactService.normalizeIndonesianPhone('+62 812 3456 7890'), '6281234567890');
  });

  test('Stale initial Firebase /live FALL_ALERT stays OFFLINE without false emergency overlay', () async {
    final provider = LansiaProvider(firebaseAvailable: true);
    final twoHoursAgoMs = DateTime.now().millisecondsSinceEpoch - (2 * 60 * 60 * 1000);
    final staleFall = LiveTelemetry.fromMap({
      'seq': 99,
      'ts_ms': twoHoursAgoMs,
      'device_state': 'FALL_ALERT',
      'acc_g': 3.6,
      'linear_acc_g': 2.5,
      'pitch': 78.0,
      'roll': 15.0,
      'yaw': 140.0,
      'batt_pct': 80,
      'batt_v': 3.98,
      'wifi_rssi': -65,
    });

    provider.handleLiveUpdateForTest(staleFall);
    expect(provider.connectionStatus, ConnectionStatus.offline);
    expect(provider.showEmergencyOverlay, isFalse);

    // Paket baru (fresh) harus langsung ONLINE & memunculkan overlay darurat
    final freshFall = LiveTelemetry.fromMap({
      'seq': 100,
      'ts_ms': DateTime.now().millisecondsSinceEpoch,
      'device_state': 'FALL_ALERT',
      'acc_g': 3.7,
      'linear_acc_g': 2.6,
      'pitch': 80.0,
      'roll': 12.0,
      'yaw': 140.0,
      'batt_pct': 79,
      'batt_v': 3.97,
      'wifi_rssi': -64,
    });
    await provider.setAlarmMuted(true);
    expect(provider.alarmMuted, isTrue);
    provider.handleLiveUpdateForTest(freshFall);
    expect(provider.connectionStatus, ConnectionStatus.online);
    expect(provider.showEmergencyOverlay, isTrue);
    provider.dispose();
  });

  testWidgets('Companion Hub navigates all 5 menus, Monitor activities, and SOS -> ACK',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1080, 2280);
    tester.view.devicePixelRatio = 2.5;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const LansiaCaregiverApp(firebaseAvailable: false),
    );
    await tester.pump(const Duration(milliseconds: 200));

    // 1. Verifikasi Home Hub bergaya Companion UI (Hero + 5 menu)
    expect(find.text('LANSIA IOT'), findsOneWidget);
    expect(find.text('START MONITORING'), findsOneWidget);
    expect(find.text('CALIBRATION'), findsOneWidget);
    expect(find.text('CONTROL'), findsOneWidget);
    expect(find.text('FIRMWARE'), findsOneWidget);
    expect(find.text('TRAINING AI'), findsOneWidget);
    expect(find.text('SETTINGS'), findsOneWidget);

    // 2. Buka FIRMWARE dan kembali
    await tester.tap(find.text('FIRMWARE'));
    await tester.pumpAndSettle();
    expect(find.text('Firmware Update'), findsOneWidget);
    expect(find.text('INSTALL TO WEARABLE'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.arrow_back_rounded));
    await tester.pumpAndSettle();

    // 3. Buka TRAINING AI dan kembali
    await tester.tap(find.text('TRAINING AI'));
    await tester.pumpAndSettle();
    expect(find.text('Training AI'), findsOneWidget);
    expect(find.text('Klasifikasi Aktivitas Live'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.arrow_back_rounded));
    await tester.pumpAndSettle();

    // 4. Buka START MONITORING -> uji simulasi Duduk & SOS -> EmergencyOverlay -> ACK
    await tester.tap(find.text('START MONITORING'));
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.text('Live Monitor'), findsOneWidget);
    expect(find.text('Duduk'), findsOneWidget);
    expect(find.text('SOS'), findsOneWidget);

    // Uji tombol aktivitas Duduk di dalam Live Monitor
    await tester.tap(find.text('Duduk'));
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.textContaining('Duduk Santai'), findsOneWidget);

    // Picu SOS -> EmergencyOverlay layar penuh -> Matikan Alarm (ACK)
    await tester.tap(find.text('SOS'));
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.text('SOS DARURAT!'), findsOneWidget);
    expect(find.text('MATIKAN ALARM (ACK)'), findsOneWidget);

    await tester.tap(find.text('MATIKAN ALARM (ACK)'));
    await tester.pump(const Duration(milliseconds: 450));
    expect(find.text('SOS DARURAT!'), findsNothing);
    expect(find.text('AMAN'), findsAtLeastNWidgets(1));

    // Lepas pohon widget & selesaikan timer timeout 800ms platform channel
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 2));
  });
}
