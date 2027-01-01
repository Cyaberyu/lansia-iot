import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import '../models/command_model.dart';
import '../models/telemetry_model.dart';

/// Metadata perangkat USB-OTG ESP32 yang terdeteksi oleh Android USB Host.
class UsbDeviceInfo {
  final int deviceId;
  final int vendorId;
  final int productId;
  final String deviceName;
  final String productName;
  final String manufacturerName;

  const UsbDeviceInfo({
    required this.deviceId,
    required this.vendorId,
    required this.productId,
    required this.deviceName,
    required this.productName,
    required this.manufacturerName,
  });

  factory UsbDeviceInfo.fromMap(Map<Object?, Object?> map) {
    return UsbDeviceInfo(
      deviceId: (map['deviceId'] as num?)?.toInt() ?? -1,
      vendorId: (map['vendorId'] as num?)?.toInt() ?? 0,
      productId: (map['productId'] as num?)?.toInt() ?? 0,
      deviceName: map['deviceName']?.toString() ?? '',
      productName: map['productName']?.toString() ?? 'ESP32 USB-UART',
      manufacturerName: map['manufacturerName']?.toString() ?? 'USB Serial',
    );
  }

  String get chipHint {
    return switch (vendorId) {
      0x10C4 => 'CP210x (Silicon Labs)',
      0x1A86 => 'CH340/CH341 (WCH)',
      0x0403 => 'FT232 (FTDI)',
      0x303A => 'ESP32 Native USB-CDC',
      _ => manufacturerName,
    };
  }
}

/// Bridge USB-OTG Serial (115200 baud) yang 100% kompatibel dengan `serial_bridge.cpp`.
/// Mendukung stream 1-baris JSON `LiveTelemetry`, `DeviceCommand -> CommandAck`,
/// dan provisioning Wi-Fi (`SET_WIFI -> {"ack":"WIFI_SAVED"}`).
class UsbSerialService {
  static const MethodChannel _method = MethodChannel('com.lansia.iot/usb_serial');
  static const EventChannel _events =
      EventChannel('com.lansia.iot/usb_serial_lines');

  final _liveController = StreamController<LiveTelemetry>.broadcast();
  final _presenceController = StreamController<PresenceState>.broadcast();
  final _detachController = StreamController<void>.broadcast();

  StreamSubscription<dynamic>? _eventSub;
  final Map<String, Completer<CommandAck>> _pendingAcks = {};
  Completer<bool>? _pendingWifiAck;

  bool _connected = false;
  bool _disposed = false;
  String? _connectedProductName;

  Stream<LiveTelemetry> get liveStream => _liveController.stream;
  Stream<PresenceState> get presenceStream => _presenceController.stream;
  Stream<void> get onDetached => _detachController.stream;
  bool get isConnected => _connected;
  String? get connectedProductName => _connectedProductName;

  Future<List<UsbDeviceInfo>> listDevices() async {
    try {
      final raw = await _method.invokeMethod<List<dynamic>>('listDevices');
      if (raw == null) return const [];
      return raw
          .whereType<Map<Object?, Object?>>()
          .map(UsbDeviceInfo.fromMap)
          .toList();
    } on MissingPluginException {
      return const [];
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[UsbSerialService] listDevices error: $e');
      }
      return const [];
    }
  }

  Future<String?> connect({int deviceId = -1, int baudRate = 115200}) async {
    if (_disposed) return 'Service sudah ditutup.';
    try {
      final res = await _method.invokeMapMethod<String, dynamic>(
        'connect',
        {'deviceId': deviceId, 'baudRate': baudRate},
      );
      _connected = true;
      _connectedProductName = res?['productName']?.toString() ?? 'ESP32 USB-OTG';
      _startListeningLines();
      // Pastikan serial stream aktif di firmware `serial_bridge.cpp`.
      unawaited(_writeLineSafe(jsonEncode({'cmd': 'SERIAL_STREAM', 'enabled': true})));
      return null;
    } on PlatformException catch (e) {
      _connected = false;
      return e.message ?? 'Gagal membuka koneksi USB-OTG (${e.code}).';
    } on MissingPluginException {
      _connected = false;
      return 'USB-OTG Serial hanya tersedia pada perangkat Android fisik.';
    } catch (e) {
      _connected = false;
      return 'Gagal koneksi USB-OTG: $e';
    }
  }

  Future<void> disconnect() async {
    _connected = false;
    _connectedProductName = null;
    await _eventSub?.cancel();
    _eventSub = null;
    _failPendingCompleters();
    try {
      await _method.invokeMethod<bool>('disconnect');
    } catch (_) {}
  }

  /// Kirim perintah downlink standar (`FIND_ME_BUZZER`, `ACK_RESET_ALERT`,
  /// `SET_THRESHOLD`, `SET_THEME`, `PING`, `OTA_UPDATE`) via USB Serial.
  Future<CommandAck> sendCommand(
    DeviceCommand command, {
    Duration timeout = const Duration(seconds: 8),
  }) async {
    if (!_connected) {
      return CommandAck(
        cmdId: command.cmdId,
        type: command.type,
        status: AckStatus.error,
        appliedTsMs: DateTime.now().millisecondsSinceEpoch,
        eepromSaved: false,
        errorMsg: 'USB-OTG belum terhubung ke ESP32.',
      );
    }

    final completer = Completer<CommandAck>();
    _pendingAcks[command.cmdId] = completer;

    final wrote = await _writeLineSafe(jsonEncode(command.toJson()));
    if (!wrote) {
      _pendingAcks.remove(command.cmdId);
      return CommandAck(
        cmdId: command.cmdId,
        type: command.type,
        status: AckStatus.error,
        appliedTsMs: DateTime.now().millisecondsSinceEpoch,
        eepromSaved: false,
        errorMsg: 'Gagal menulis perintah ke port USB.',
      );
    }

    try {
      return await completer.future.timeout(timeout);
    } on TimeoutException {
      _pendingAcks.remove(command.cmdId);
      return CommandAck.timeout(command);
    }
  }

  /// Kirim kredensial Wi-Fi & Device ID langsung ke NVS ESP32 via USB (`SET_WIFI`).
  /// Sinkron 100% dengan `SerialBridge::handleSetWifi()` di `serial_bridge.cpp`.
  Future<String?> sendSetWifi({
    required String ssid,
    required String password,
    required String deviceId,
  }) async {
    if (!_connected) {
      return 'Hubungkan ESP32 lewat kabel USB-OTG terlebih dahulu.';
    }
    final cleanSsid = ssid.trim();
    if (cleanSsid.isEmpty) {
      return 'Nama Wi-Fi (SSID) tidak boleh kosong.';
    }

    final completer = Completer<bool>();
    _pendingWifiAck = completer;

    final payload = jsonEncode({
      'cmd': 'SET_WIFI',
      'ssid': cleanSsid,
      'pass': password,
      'device_id': deviceId.trim().isEmpty ? 'wearable_01' : deviceId.trim(),
    });

    final okWrite = await _writeLineSafe(payload);
    if (!okWrite) {
      _pendingWifiAck = null;
      return 'Gagal mengirim kredensial Wi-Fi lewat USB.';
    }

    try {
      final saved = await completer.future.timeout(const Duration(seconds: 6));
      return saved ? null : 'ESP32 menolak kredensial Wi-Fi.';
    } on TimeoutException {
      _pendingWifiAck = null;
      return 'TIMEOUT — ESP32 tidak membalas WIFI_SAVED dalam 6 detik.';
    }
  }

  void _startListeningLines() {
    _eventSub?.cancel();
    _eventSub = _events.receiveBroadcastStream().listen(
      (dynamic event) {
        if (_disposed || event is! Map) return;
        final type = event['type']?.toString();
        if (type == 'detached') {
          _connected = false;
          _connectedProductName = null;
          _failPendingCompleters();
          if (!_presenceController.isClosed) {
            _presenceController.add(
              PresenceState(
                connected: false,
                lastSeenMs: DateTime.now().millisecondsSinceEpoch,
                disconnectReason: 'usb_detached',
              ),
            );
          }
          if (!_detachController.isClosed) {
            _detachController.add(null);
          }
          return;
        }

        if (type == 'line') {
          final line = event['data']?.toString() ?? '';
          _handleJsonLine(line);
        }
      },
      onError: (Object err) {
        if (kDebugMode) {
          debugPrint('[UsbSerialService] stream error: $err');
        }
      },
    );
  }

  void _handleJsonLine(String line) {
    if (!line.startsWith('{')) return;
    try {
      final decoded = jsonDecode(line);
      if (decoded is! Map<String, dynamic>) return;

      // 1. Cek ACK khusus serial (`WIFI_SAVED` / `WIFI_ERROR`)
      final serialAck = decoded['ack']?.toString();
      if (serialAck != null) {
        if (serialAck == 'WIFI_SAVED' && _pendingWifiAck != null && !_pendingWifiAck!.isCompleted) {
          _pendingWifiAck!.complete(true);
          _pendingWifiAck = null;
        } else if (serialAck == 'WIFI_ERROR' &&
            _pendingWifiAck != null &&
            !_pendingWifiAck!.isCompleted) {
          _pendingWifiAck!.complete(false);
          _pendingWifiAck = null;
        }
        return;
      }

      // 2. Cek ACK DownlinkCommand (`cmd_id` + `status`)
      if (decoded.containsKey('cmd_id') && decoded.containsKey('status')) {
        final cmdId = decoded['cmd_id']?.toString() ?? '';
        final pending = _pendingAcks.remove(cmdId);
        if (pending != null && !pending.isCompleted) {
          pending.complete(
            CommandAck.fromMap(
              decoded,
              fallbackCmd: DeviceCommand(
                cmdId: cmdId,
                type: CommandType.fromWire(decoded['type']),
                issuedTsMs: DateTime.now().millisecondsSinceEpoch,
              ),
            ),
          );
        }
        return;
      }

      // 3. Paket LiveTelemetry standar (identik dengan `/devices/{id}/live`)
      if (decoded.containsKey('acc_g') || decoded.containsKey('device_state')) {
        final live = LiveTelemetry.fromMap(decoded);
        if (!_liveController.isClosed) {
          _liveController.add(live);
        }
        if (!_presenceController.isClosed) {
          _presenceController.add(
            PresenceState(
              connected: true,
              lastSeenMs: DateTime.now().millisecondsSinceEpoch,
              disconnectReason: 'none',
            ),
          );
        }
      }
    } catch (_) {
      // Abaikan log teks boot / baris parsial non-JSON.
    }
  }

  Future<bool> _writeLineSafe(String line) async {
    try {
      await _method.invokeMethod<int>('writeLine', {'line': line});
      return true;
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[UsbSerialService] writeLine error: $e');
      }
      return false;
    }
  }

  void _failPendingCompleters() {
    for (final entry in _pendingAcks.entries) {
      if (!entry.value.isCompleted) {
        entry.value.complete(
          CommandAck(
            cmdId: entry.key,
            type: CommandType.ping,
            status: AckStatus.error,
            appliedTsMs: DateTime.now().millisecondsSinceEpoch,
            eepromSaved: false,
            errorMsg: 'Koneksi USB-OTG terputus.',
          ),
        );
      }
    }
    _pendingAcks.clear();
    if (_pendingWifiAck != null && !_pendingWifiAck!.isCompleted) {
      _pendingWifiAck!.complete(false);
    }
    _pendingWifiAck = null;
  }

  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    await disconnect();
    await _liveController.close();
    await _presenceController.close();
    await _detachController.close();
  }
}
