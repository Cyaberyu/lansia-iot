import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/foundation.dart';
import 'package:vibration/vibration.dart';

/// Mengelola suara sirene lokal (`assets/sounds/alarm_siren.wav`) dan
/// pola getar darurat saat `FALL_ALERT` atau `SOS_MANUAL` aktif.
/// Seluruh panggilan platform channel dilindungi timeout singkat agar tidak
/// pernah menghambat pengiriman `ACK_RESET_ALERT`.
class AlarmService {
  static const Duration _channelTimeout = Duration(milliseconds: 800);

  AudioPlayer? _player;
  Timer? _vibrationTimer;
  bool _isPlaying = false;
  bool _isDisposed = false;

  bool get isPlaying => _isPlaying;

  Future<void> startEmergencyAlarm() async {
    if (_isDisposed || _isPlaying) return;
    _isPlaying = true;

    try {
      final player = _player ??= AudioPlayer();
      await player
          .setAudioContext(
            AudioContext(
              android: const AudioContextAndroid(
                isSpeakerphoneOn: false,
                stayAwake: true,
                contentType: AndroidContentType.sonification,
                usageType: AndroidUsageType.alarm,
                audioFocus: AndroidAudioFocus.gainTransient,
              ),
            ),
          )
          .timeout(_channelTimeout);
      await player.setReleaseMode(ReleaseMode.loop).timeout(_channelTimeout);
      await player.setVolume(1.0).timeout(_channelTimeout);
      await player
          .play(AssetSource('sounds/alarm_siren.wav'))
          .timeout(_channelTimeout);
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[AlarmService] Gagal memutar sirene audio: $e');
      }
    }

    await _startVibrationPattern();
  }

  Future<void> _startVibrationPattern() async {
    _vibrationTimer?.cancel();
    _vibrationTimer = null;

    try {
      final hasVibrator =
          await Vibration.hasVibrator().timeout(_channelTimeout);
      if (!hasVibrator || _isDisposed || !_isPlaying) return;

      Future<void> pulse() async {
        if (_isDisposed || !_isPlaying) return;
        try {
          await Vibration.vibrate(pattern: [0, 500, 250, 500, 250, 700])
              .timeout(_channelTimeout);
        } catch (e) {
          if (kDebugMode) {
            debugPrint('[AlarmService] Gagal getar: $e');
          }
        }
      }

      await pulse();
      _vibrationTimer = Timer.periodic(
        const Duration(milliseconds: 2600),
        (_) => unawaited(pulse()),
      );
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[AlarmService] Vibrator tidak tersedia: $e');
      }
    }
  }

  Future<void> stopEmergencyAlarm() async {
    _isPlaying = false;
    _vibrationTimer?.cancel();
    _vibrationTimer = null;

    final tasks = <Future<void>>[];
    final player = _player;
    if (player != null) {
      tasks.add(() async {
        try {
          await player.stop().timeout(_channelTimeout);
        } catch (e) {
          if (kDebugMode) {
            debugPrint('[AlarmService] Gagal menghentikan audio: $e');
          }
        }
      }());
    }

    tasks.add(() async {
      try {
        await Vibration.cancel().timeout(_channelTimeout);
      } catch (e) {
        if (kDebugMode) {
          debugPrint('[AlarmService] Gagal menghentikan getaran: $e');
        }
      }
    }());

    await Future.wait(tasks);
  }

  Future<void> dispose() async {
    if (_isDisposed) return;
    _isDisposed = true;
    await stopEmergencyAlarm();
    final player = _player;
    _player = null;
    if (player != null) {
      try {
        await player.dispose().timeout(_channelTimeout);
      } catch (_) {}
    }
  }
}
