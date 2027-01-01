import 'dart:convert';
import 'dart:math' as math;

import 'telemetry_model.dart';

/// Satu frame bacaan IMU BNO055 untuk dataset Training AI (Edge Impulse / TFLite).
class ImuFrame {
  final int tsMs;
  final double accG;
  final double linearAccG;
  final double pitch;
  final double roll;
  final double yaw;
  final double qw;
  final double qx;
  final double qy;
  final double qz;

  const ImuFrame({
    required this.tsMs,
    required this.accG,
    required this.linearAccG,
    required this.pitch,
    required this.roll,
    required this.yaw,
    required this.qw,
    required this.qx,
    required this.qy,
    required this.qz,
  });

  factory ImuFrame.fromTelemetry(LiveTelemetry t) => ImuFrame(
        tsMs: t.tsMs,
        accG: t.accG,
        linearAccG: t.linearAccG,
        pitch: t.pitch,
        roll: t.roll,
        yaw: t.yaw,
        qw: t.qw,
        qx: t.qx,
        qy: t.qy,
        qz: t.qz,
      );

  factory ImuFrame.fromJson(Map<String, dynamic> map) => ImuFrame(
        tsMs: (map['ts_ms'] as num?)?.round() ?? 0,
        accG: (map['acc_g'] as num?)?.toDouble() ?? 1.0,
        linearAccG: (map['linear_acc_g'] as num?)?.toDouble() ?? 0.0,
        pitch: (map['pitch'] as num?)?.toDouble() ?? 0.0,
        roll: (map['roll'] as num?)?.toDouble() ?? 0.0,
        yaw: (map['yaw'] as num?)?.toDouble() ?? 0.0,
        qw: (map['qw'] as num?)?.toDouble() ?? 1.0,
        qx: (map['qx'] as num?)?.toDouble() ?? 0.0,
        qy: (map['qy'] as num?)?.toDouble() ?? 0.0,
        qz: (map['qz'] as num?)?.toDouble() ?? 0.0,
      );

  Map<String, Object> toJson() => {
        'ts_ms': tsMs,
        'acc_g': accG,
        'linear_acc_g': linearAccG,
        'pitch': pitch,
        'roll': roll,
        'yaw': yaw,
        'qw': qw,
        'qx': qx,
        'qy': qy,
        'qz': qz,
      };

  double get tiltDeg => math.sqrt((pitch * pitch) + (roll * roll));
}

/// Satu sesi rekaman dataset berlabel dari BNO055 yang siap diekspor ke CSV/JSON.
class TrainingSample {
  final String id;
  final String label;
  final int createdAtMs;
  final List<ImuFrame> frames;
  final double peakAccG;
  final double maxTiltDeg;

  const TrainingSample({
    required this.id,
    required this.label,
    required this.createdAtMs,
    required this.frames,
    required this.peakAccG,
    required this.maxTiltDeg,
  });

  factory TrainingSample.fromFrames({
    required String id,
    required String label,
    required int createdAtMs,
    required List<ImuFrame> frames,
  }) {
    double peakAcc = 0.0;
    double maxTilt = 0.0;
    for (final f in frames) {
      if (f.accG > peakAcc) peakAcc = f.accG;
      if (f.tiltDeg > maxTilt) maxTilt = f.tiltDeg;
    }
    return TrainingSample(
      id: id,
      label: label,
      createdAtMs: createdAtMs,
      frames: List<ImuFrame>.unmodifiable(frames),
      peakAccG: double.parse(peakAcc.toStringAsFixed(2)),
      maxTiltDeg: double.parse(maxTilt.toStringAsFixed(1)),
    );
  }

  factory TrainingSample.fromJson(Map<String, dynamic> map) {
    final rawFrames = map['frames'];
    final frames = <ImuFrame>[];
    if (rawFrames is List) {
      for (final item in rawFrames) {
        if (item is Map) {
          frames.add(ImuFrame.fromJson(Map<String, dynamic>.from(item)));
        }
      }
    }
    return TrainingSample(
      id: map['id']?.toString() ?? 'ds_${DateTime.now().millisecondsSinceEpoch}',
      label: map['label']?.toString() ?? 'Normal',
      createdAtMs: (map['created_at_ms'] as num?)?.round() ?? 0,
      frames: List<ImuFrame>.unmodifiable(frames),
      peakAccG: (map['peak_acc_g'] as num?)?.toDouble() ?? 1.0,
      maxTiltDeg: (map['max_tilt_deg'] as num?)?.toDouble() ?? 0.0,
    );
  }

  Map<String, Object> toJson() => {
        'id': id,
        'label': label,
        'created_at_ms': createdAtMs,
        'frame_count': frames.length,
        'peak_acc_g': peakAccG,
        'max_tilt_deg': maxTiltDeg,
        'frames': frames.map((f) => f.toJson()).toList(),
      };

  static String encodeListJson(List<TrainingSample> samples, String deviceId) {
    return const JsonEncoder.withIndent('  ').convert({
      'format': 'lansia_iot_imu_dataset_v1',
      'device_id': deviceId,
      'exported_at_ms': DateTime.now().millisecondsSinceEpoch,
      'sample_count': samples.length,
      'samples': samples.map((s) => s.toJson()).toList(),
    });
  }

  /// Memetakan label aktivitas Indonesia di Android ke 3 kelas baku Web AI Studio
  /// (`NORMAL`, `FALSE_ALARM`, `FALL`) di `src/ai/starterDataset.ts`.
  String get webAiStudioLabel {
    final lower = label.toLowerCase();
    if (lower.contains('jatuh') || lower == 'fall') return 'FALL';
    if (lower.contains('sempoyongan') || lower.contains('false')) {
      return 'FALSE_ALARM';
    }
    return 'NORMAL';
  }

  /// Mengekstrak 6 fitur jendela BNO055 yang 100% cocok dengan `AI_FEATURE_KEYS`
  /// pada Web AI Training Studio (`parseDatasetFromCsv`).
  Map<String, double> extractWebAiFeatures() {
    if (frames.isEmpty) {
      return const {
        'peak_acc_g': 1.0,
        'max_linear_acc_g': 0.0,
        'max_tilt_deg': 0.0,
        'delta_pitch_deg': 0.0,
        'delta_roll_deg': 0.0,
        'post_impact_stillness_s': 0.0,
      };
    }

    double peakAcc = 0.0;
    double maxLinAcc = 0.0;
    double maxTilt = 0.0;
    double minPitch = frames.first.pitch;
    double maxPitch = frames.first.pitch;
    double minRoll = frames.first.roll;
    double maxRoll = frames.first.roll;
    int peakIdx = 0;

    for (var i = 0; i < frames.length; i++) {
      final f = frames[i];
      if (f.accG > peakAcc) {
        peakAcc = f.accG;
        peakIdx = i;
      }
      if (f.linearAccG > maxLinAcc) maxLinAcc = f.linearAccG;
      if (f.tiltDeg > maxTilt) maxTilt = f.tiltDeg;
      if (f.pitch < minPitch) minPitch = f.pitch;
      if (f.pitch > maxPitch) maxPitch = f.pitch;
      if (f.roll < minRoll) minRoll = f.roll;
      if (f.roll > maxRoll) maxRoll = f.roll;
    }

    // Hitung durasi diam pasca benturan berdasarkan frame tenang setelah peak.
    int stillFrames = 0;
    for (var i = peakIdx + 1; i < frames.length; i++) {
      if (frames[i].linearAccG < 0.25) {
        stillFrames++;
      }
    }
    double stillnessSec = 0.0;
    if (stillFrames > 0) {
      if (frames.length > 1) {
        final totalDtMs = (frames.last.tsMs - frames.first.tsMs).abs();
        final avgStepSec = totalDtMs > 0
            ? (totalDtMs / (frames.length - 1)) / 1000.0
            : 1.0;
        stillnessSec = (stillFrames * avgStepSec).clamp(0.0, 30.0);
      } else {
        stillnessSec = stillFrames.toDouble();
      }
    }

    return {
      'peak_acc_g': double.parse(peakAcc.clamp(0.0, 12.0).toStringAsFixed(2)),
      'max_linear_acc_g':
          double.parse(maxLinAcc.clamp(0.0, 12.0).toStringAsFixed(2)),
      'max_tilt_deg':
          double.parse(maxTilt.clamp(0.0, 180.0).toStringAsFixed(1)),
      'delta_pitch_deg': double.parse(
        (maxPitch - minPitch).abs().clamp(0.0, 180.0).toStringAsFixed(1),
      ),
      'delta_roll_deg': double.parse(
        (maxRoll - minRoll).abs().clamp(0.0, 180.0).toStringAsFixed(1),
      ),
      'post_impact_stillness_s':
          double.parse(stillnessSec.toStringAsFixed(1)),
    };
  }

  /// Format CSV 6-fitur yang langsung bisa diimpor di Web AI Training Studio
  /// (`src/ai/starterDataset.ts` -> `parseDatasetFromCsv`).
  static String encodeListWebAiStudioCsv(List<TrainingSample> samples) {
    final buf = StringBuffer()
      ..writeln(
        'id,label,peak_acc_g,max_linear_acc_g,max_tilt_deg,delta_pitch_deg,delta_roll_deg,post_impact_stillness_s,source,captured_at_ms',
      );
    for (final s in samples) {
      final f = s.extractWebAiFeatures();
      buf.writeln(
        '${s.id},${s.webAiStudioLabel},${f['peak_acc_g']},${f['max_linear_acc_g']},${f['max_tilt_deg']},${f['delta_pitch_deg']},${f['delta_roll_deg']},${f['post_impact_stillness_s']},ANDROID_CAPTURE,${s.createdAtMs}',
      );
    }
    return buf.toString();
  }

  /// Format CSV standar siap impor ke Edge Impulse / Google Colab.
  static String encodeListCsv(List<TrainingSample> samples) {
    final buf = StringBuffer()
      ..writeln(
        'sample_id,label,timestamp_ms,acc_g,linear_acc_g,pitch,roll,yaw,qw,qx,qy,qz',
      );
    for (final s in samples) {
      final safeLabel = s.label.replaceAll(',', '_');
      for (final f in s.frames) {
        buf.writeln(
          '${s.id},$safeLabel,${f.tsMs},${f.accG},${f.linearAccG},${f.pitch},${f.roll},${f.yaw},${f.qw},${f.qx},${f.qy},${f.qz}',
        );
      }
    }
    return buf.toString();
  }
}

/// Hasil klasifikasi aktivitas real-time berbasis fitur IMU BNO055
/// (transparan sebagai Rule/Feature Classifier sebelum model TFLite dipasang).
class ActivityClassification {
  final int normalPct;
  final int restPct;
  final int warningPct;
  final int fallPct;
  final String topLabel;

  const ActivityClassification({
    required this.normalPct,
    required this.restPct,
    required this.warningPct,
    required this.fallPct,
    required this.topLabel,
  });

  factory ActivityClassification.fromTelemetry(
    LiveTelemetry live, {
    required double accThresholdG,
    required double tiltThresholdDeg,
  }) {
    final tilt = live.tiltDeg;
    int fallP;
    int warnP;
    int restP;
    int normP;
    String top;

    if (live.deviceState == DeviceState.fallAlert ||
        live.deviceState == DeviceState.preAlarm15s ||
        live.accG >= accThresholdG) {
      fallP = 91;
      warnP = 6;
      restP = 2;
      normP = 1;
      top = 'Jatuh / Benturan';
    } else if (live.linearAccG >= 0.42 && tilt >= 24.0) {
      fallP = 14;
      warnP = 74;
      restP = 4;
      normP = 8;
      top = 'Condong / Sempoyongan';
    } else if (tilt >= 48.0 && live.linearAccG < 0.25) {
      fallP = 4;
      warnP = 7;
      restP = 86;
      normP = 3;
      top = 'Berbaring Tenang';
    } else if (tilt >= 14.0 && tilt < 48.0 && live.linearAccG < 0.16) {
      fallP = 1;
      warnP = 4;
      restP = 84;
      normP = 11;
      top = 'Duduk Santai';
    } else {
      warnP = (tilt * 0.5).round().clamp(1, 22);
      restP = live.linearAccG < 0.05 ? 14 : 6;
      fallP = (live.linearAccG * 6.0).round().clamp(1, 10);
      normP = (100 - warnP - restP - fallP).clamp(50, 96);
      top = 'Berdiri / Jalan Normal';
    }

    return ActivityClassification(
      normalPct: normP,
      restPct: restP,
      warningPct: warnP,
      fallPct: fallP,
      topLabel: top,
    );
  }
}
