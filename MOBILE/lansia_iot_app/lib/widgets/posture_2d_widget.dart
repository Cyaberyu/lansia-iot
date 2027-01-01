import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../models/telemetry_model.dart';
import '../theme/app_theme.dart';

/// Indikator Postur 2D Interaktif berbasis `CustomPainter` yang bereaksi
/// real-time terhadap sudut `pitch` dan `roll` dari sensor BNO055.
class Posture2DWidget extends StatelessWidget {
  final double pitch;
  final double roll;
  final double tiltThresholdDeg;
  final DeviceState deviceState;
  final Widget? modeToggle;

  const Posture2DWidget({
    super.key,
    required this.pitch,
    required this.roll,
    required this.tiltThresholdDeg,
    required this.deviceState,
    this.modeToggle,
  });

  @override
  Widget build(BuildContext context) {
    final tiltDeg = math.sqrt((pitch * pitch) + (roll * roll));
    final isCritical =
        deviceState.isEmergency || tiltDeg >= tiltThresholdDeg;
    final isWarning = !isCritical &&
        (deviceState == DeviceState.preAlarm15s ||
            tiltDeg >= (tiltThresholdDeg * 0.65));

    final accentColor = isCritical
        ? AppColors.emergency(context)
        : isWarning
            ? AppColors.preAlarm(context)
            : AppColors.safe(context);

    final postureLabel = isCritical
        ? 'Kemiringan Kritis / Terbaring'
        : isWarning
            ? 'Postur Condong / Waspada'
            : 'Postur Tegak & Stabil';

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.accessibility_new_rounded,
                    size: 20, color: accentColor),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Indikator Postur 2D (BNO055)',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                  ),
                ),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: accentColor.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Text(
                    '${tiltDeg.toStringAsFixed(1)}°',
                    style: TextStyle(
                      color: accentColor,
                      fontWeight: FontWeight.w700,
                      fontSize: 13,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ],
            ),
            if (modeToggle != null) ...[
              const SizedBox(height: 10),
              modeToggle!,
            ],
            const SizedBox(height: 14),
            Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                Semantics(
                  label:
                      'Visualisasi postur tubuh 2D, kemiringan ${tiltDeg.toStringAsFixed(1)} derajat, status $postureLabel',
                  child: Container(
                    width: 124,
                    height: 124,
                    decoration: BoxDecoration(
                      color: AppColors.surfaceAlt(context).withValues(alpha: 0.65),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: AppColors.border(context)),
                    ),
                    child: CustomPaint(
                      painter: _PosturePainter(
                        pitchDeg: pitch,
                        rollDeg: roll,
                        thresholdDeg: tiltThresholdDeg,
                        accentColor: accentColor,
                        guideColor: AppColors.textSecondary(context)
                            .withValues(alpha: 0.35),
                        surfaceColor: AppColors.surface(context),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        postureLabel,
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                              fontWeight: FontWeight.w700,
                              color: accentColor,
                            ),
                      ),
                      const SizedBox(height: 10),
                      _AngleRow(label: 'Pitch (Depan/Blk)', value: pitch),
                      const SizedBox(height: 6),
                      _AngleRow(label: 'Roll (Kiri/Kanan)', value: roll),
                      const SizedBox(height: 6),
                      _AngleRow(
                        label: 'Batas Jatuh',
                        value: tiltThresholdDeg,
                        isThreshold: true,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _AngleRow extends StatelessWidget {
  final String label;
  final double value;
  final bool isThreshold;

  const _AngleRow({
    required this.label,
    required this.value,
    this.isThreshold = false,
  });

  @override
  Widget build(BuildContext context) {
    final formatted = isThreshold
        ? '≥ ${value.toStringAsFixed(0)}°'
        : '${value >= 0 ? '+' : ''}${value.toStringAsFixed(1)}°';
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Flexible(
          child: Text(
            label,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: AppColors.textSecondary(context),
                ),
          ),
        ),
        const SizedBox(width: 8),
        Text(
          formatted,
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                fontWeight: FontWeight.w700,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
        ),
      ],
    );
  }
}

class _PosturePainter extends CustomPainter {
  final double pitchDeg;
  final double rollDeg;
  final double thresholdDeg;
  final Color accentColor;
  final Color guideColor;
  final Color surfaceColor;

  _PosturePainter({
    required this.pitchDeg,
    required this.rollDeg,
    required this.thresholdDeg,
    required this.accentColor,
    required this.guideColor,
    required this.surfaceColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height * 0.72);
    final radius = size.width * 0.38;

    // Busur sudut referensi & garis horizon lantai.
    final guidePaint = Paint()
      ..color = guideColor
      ..strokeWidth = 1.4
      ..style = PaintingStyle.stroke;

    canvas.drawArc(
      Rect.fromCircle(center: center, radius: radius),
      math.pi,
      math.pi,
      false,
      guidePaint,
    );

    canvas.drawLine(
      Offset(14, center.dy),
      Offset(size.width - 14, center.dy),
      guidePaint,
    );

    // Garis vertikal netral 0°.
    canvas.drawLine(
      Offset(center.dx, center.dy - radius - 8),
      Offset(center.dx, center.dy),
      guidePaint..strokeWidth = 1.0,
    );

    // Zona batas kemiringan kiri & kanan sesuai threshold EEPROM.
    final threshRad = thresholdDeg.clamp(25, 85) * math.pi / 180.0;
    final threshPaint = Paint()
      ..color = const Color(0xFFDC2626).withValues(alpha: 0.45)
      ..strokeWidth = 1.3;
    for (final sign in [-1.0, 1.0]) {
      final dx = math.sin(sign * threshRad) * radius;
      final dy = -math.cos(sign * threshRad) * radius;
      canvas.drawLine(center, center + Offset(dx, dy), threshPaint);
    }

    // Sudut tampilan 2D dominan (kombinasi pitch & roll dengan tanda dominan).
    final signedAngleDeg = (rollDeg.abs() >= pitchDeg.abs() ? rollDeg : pitchDeg)
        .clamp(-90.0, 90.0);
    final angleRad = signedAngleDeg * math.pi / 180.0;

    // Gambar siluet tubuh lansia yang berputar di titik tumpu bawah.
    canvas.save();
    canvas.translate(center.dx, center.dy);
    canvas.rotate(angleRad);

    final bodyPaint = Paint()
      ..color = accentColor
      ..strokeWidth = 5.0
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;

    final fillPaint = Paint()
      ..color = accentColor
      ..style = PaintingStyle.fill;

    // Kaki
    canvas.drawLine(const Offset(-7, -2), const Offset(-2, -22), bodyPaint..strokeWidth = 4.2);
    canvas.drawLine(const Offset(7, -2), const Offset(2, -22), bodyPaint);

    // Badan / torso
    canvas.drawLine(const Offset(0, -22), const Offset(0, -45), bodyPaint..strokeWidth = 6.0);

    // Lengan keseimbangan (sedikit terangkat saat condong)
    final armLift = (signedAngleDeg.abs() / 90.0) * 10.0;
    canvas.drawLine(
      const Offset(0, -40),
      Offset(-14, -30 - armLift),
      bodyPaint..strokeWidth = 3.6,
    );
    canvas.drawLine(
      const Offset(0, -40),
      Offset(14, -30 - armLift),
      bodyPaint,
    );

    // Kepala
    canvas.drawCircle(const Offset(0, -56), 8.5, fillPaint);
    canvas.drawCircle(
      const Offset(0, -56),
      8.5,
      Paint()
        ..color = surfaceColor
        ..strokeWidth = 1.5
        ..style = PaintingStyle.stroke,
    );

    canvas.restore();

    // Titik poros lantai
    canvas.drawCircle(center, 3.5, Paint()..color = accentColor);
  }

  @override
  bool shouldRepaint(covariant _PosturePainter oldDelegate) {
    return oldDelegate.pitchDeg != pitchDeg ||
        oldDelegate.rollDeg != rollDeg ||
        oldDelegate.thresholdDeg != thresholdDeg ||
        oldDelegate.accentColor != accentColor;
  }
}
