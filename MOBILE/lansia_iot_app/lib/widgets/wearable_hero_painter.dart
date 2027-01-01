import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../models/telemetry_model.dart';
import '../theme/app_theme.dart';

/// Emblem 2-tone LanSia IoT (perisai + detak jantung).
class LansiaBrandLogoPainter extends CustomPainter {
  final Color inkColor;
  final Color accentColor;

  const LansiaBrandLogoPainter({
    required this.inkColor,
    required this.accentColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;

    final shield = Path()
      ..moveTo(w * 0.50, h * 0.06)
      ..lineTo(w * 0.14, h * 0.22)
      ..lineTo(w * 0.14, h * 0.48)
      ..quadraticBezierTo(w * 0.14, h * 0.78, w * 0.50, h * 0.94)
      ..quadraticBezierTo(w * 0.86, h * 0.78, w * 0.86, h * 0.48)
      ..lineTo(w * 0.86, h * 0.22)
      ..close();

    canvas.drawPath(
      shield,
      Paint()
        ..color = inkColor
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.4
        ..strokeJoin = StrokeJoin.round,
    );

    final pulse = Path()
      ..moveTo(w * 0.24, h * 0.53)
      ..lineTo(w * 0.37, h * 0.53)
      ..lineTo(w * 0.45, h * 0.35)
      ..lineTo(w * 0.55, h * 0.68)
      ..lineTo(w * 0.63, h * 0.53)
      ..lineTo(w * 0.76, h * 0.53);

    canvas.drawPath(
      pulse,
      Paint()
        ..color = accentColor
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.5
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(covariant LansiaBrandLogoPainter old) =>
      old.inkColor != inkColor || old.accentColor != accentColor;
}

/// Gauge baterai melingkar (persis pill kiri-atas pada Hero Card TEL-U BOT).
class CircularBatteryGauge extends StatelessWidget {
  final int batteryPct;
  final bool connected;
  final Color color;

  const CircularBatteryGauge({
    super.key,
    required this.batteryPct,
    required this.connected,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 46,
      height: 46,
      child: Stack(
        alignment: Alignment.center,
        children: [
          CustomPaint(
            size: const Size(46, 46),
            painter: _BatteryRingPainter(
              progress: connected ? (batteryPct / 100.0).clamp(0.0, 1.0) : 0.0,
              activeColor: color,
              trackColor: AppColors.textSecondary(context).withValues(alpha: 0.22),
            ),
          ),
          Text(
            connected ? '$batteryPct%' : '—',
            style: TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w900,
              color: AppColors.textPrimary(context),
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _BatteryRingPainter extends CustomPainter {
  final double progress;
  final Color activeColor;
  final Color trackColor;

  const _BatteryRingPainter({
    required this.progress,
    required this.activeColor,
    required this.trackColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = (size.width / 2) - 4;
    const stroke = 4.5;

    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..color = trackColor
        ..style = PaintingStyle.stroke
        ..strokeWidth = stroke,
    );

    if (progress > 0) {
      canvas.drawArc(
        Rect.fromCircle(center: center, radius: radius),
        -math.pi / 2,
        math.pi * 2 * progress,
        false,
        Paint()
          ..color = activeColor
          ..style = PaintingStyle.stroke
          ..strokeWidth = stroke
          ..strokeCap = StrokeCap.round,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _BatteryRingPainter old) =>
      old.progress != progress || old.activeColor != activeColor;
}

/// Ilustrasi 3D-isometrik vektor super ringan (60fps instan, 0ms loading)
/// untuk unit ESP32-WROOM-32D + layar ST7789 + 5 tombol fisik di Home Hero & Firmware Banner.
class WearableHeroPainter extends CustomPainter {
  final WearableThemeOption themeOption;
  final DeviceState deviceState;
  final bool online;

  const WearableHeroPainter({
    required this.themeOption,
    required this.deviceState,
    required this.online,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;

    canvas.save();
    canvas.translate(w * 0.54, h * 0.50);
    canvas.rotate(-0.14);

    final bodyW = math.min(w * 0.56, h * 0.60);
    final bodyH = bodyW * 1.24;

    // Soft drop shadow
    canvas.drawOval(
      Rect.fromCenter(
        center: Offset(0, bodyH * 0.58),
        width: bodyW * 1.15,
        height: bodyH * 0.18,
      ),
      Paint()..color = Colors.black.withValues(alpha: 0.14),
    );

    // Waist strap wings
    final strapRect = RRect.fromRectAndRadius(
      Rect.fromCenter(center: Offset.zero, width: bodyW * 1.38, height: bodyH * 0.34),
      const Radius.circular(10),
    );
    canvas.drawRRect(strapRect, Paint()..color = const Color(0xFF334155));

    // Side extruded depth (3D bevel)
    final depthRect = RRect.fromRectAndRadius(
      Rect.fromCenter(
        center: Offset(6, 7),
        width: bodyW,
        height: bodyH,
      ),
      const Radius.circular(18),
    );
    canvas.drawRRect(depthRect, Paint()..color = const Color(0xFF0F172A));

    // Main matte enclosure
    final mainRect = RRect.fromRectAndRadius(
      Rect.fromCenter(center: Offset.zero, width: bodyW, height: bodyH),
      const Radius.circular(18),
    );
    canvas.drawRRect(mainRect, Paint()..color = const Color(0xFF1E293B));
    canvas.drawRRect(
      mainRect,
      Paint()
        ..color = Colors.white.withValues(alpha: 0.14)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.4,
    );

    // ST7789 LCD Screen (reacts live to selected theme & emergency state)
    final Color screenBg = !online
        ? const Color(0xFF334155)
        : deviceState.isEmergency
            ? const Color(0xFFDC2626)
            : deviceState == DeviceState.preAlarm15s
                ? const Color(0xFFD97706)
                : themeOption.bg;

    final Color screenAccent = !online
        ? const Color(0xFF94A3B8)
        : (deviceState.isAlertActive ? Colors.white : themeOption.accent);

    final screenRect = RRect.fromRectAndRadius(
      Rect.fromCenter(
        center: Offset(0, -bodyH * 0.14),
        width: bodyW * 0.78,
        height: bodyH * 0.50,
      ),
      const Radius.circular(9),
    );
    canvas.drawRRect(screenRect, Paint()..color = screenBg);

    // Status pill inside ST7789 screen
    final pillRect = RRect.fromRectAndRadius(
      Rect.fromCenter(
        center: Offset(0, -bodyH * 0.06),
        width: bodyW * 0.56,
        height: bodyH * 0.12,
      ),
      const Radius.circular(5),
    );
    canvas.drawRRect(pillRect, Paint()..color = screenAccent);

    // Subtle UI bars on ST7789
    final barColor = deviceState.isAlertActive
        ? Colors.white.withValues(alpha: 0.85)
        : themeOption.text.withValues(alpha: 0.55);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromCenter(
          center: Offset(0, -bodyH * 0.24),
          width: bodyW * 0.42,
          height: bodyH * 0.07,
        ),
        const Radius.circular(4),
      ),
      Paint()..color = barColor,
    );

    // 5 Physical Hardware Buttons (D-Pad left + SOS red right)
    final btnY = bodyH * 0.27;
    final btnPaint = Paint()..color = const Color(0xFF475569);
    canvas.drawCircle(Offset(-bodyW * 0.22, btnY - 7), 4.2, btnPaint);
    canvas.drawCircle(Offset(-bodyW * 0.22, btnY + 7), 4.2, btnPaint);
    canvas.drawCircle(Offset(-bodyW * 0.31, btnY), 4.2, btnPaint);
    canvas.drawCircle(Offset(-bodyW * 0.13, btnY), 4.2, btnPaint);

    // Center OK button
    canvas.drawCircle(
      Offset(0, btnY),
      5.2,
      Paint()..color = const Color(0xFF0F9D58),
    );

    // Physical red SOS button
    canvas.drawCircle(
      Offset(bodyW * 0.24, btnY),
      7.2,
      Paint()..color = const Color(0xFFDC2626),
    );
    canvas.drawCircle(
      Offset(bodyW * 0.24, btnY),
      7.2,
      Paint()
        ..color = Colors.white.withValues(alpha: 0.4)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.2,
    );

    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant WearableHeroPainter old) =>
      old.themeOption.id != themeOption.id ||
      old.deviceState != deviceState ||
      old.online != online;
}

/// Tipe ikon 2-tone bergaya TEL-U BOT untuk 5 menu utama Home Hub.
enum HubIconKind { calibration, control, firmware, trainingAi, settings }

class HubMenuIcon extends StatelessWidget {
  final HubIconKind kind;
  final double size;

  const HubMenuIcon({super.key, required this.kind, this.size = 44});

  @override
  Widget build(BuildContext context) {
    return CustomPaint(
      size: Size(size, size),
      painter: _HubMenuIconPainter(
        kind: kind,
        ink: AppColors.textPrimary(context),
        accent: AppColors.safe(context),
      ),
    );
  }
}

class _HubMenuIconPainter extends CustomPainter {
  final HubIconKind kind;
  final Color ink;
  final Color accent;

  const _HubMenuIconPainter({
    required this.kind,
    required this.ink,
    required this.accent,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;
    final stroke = Paint()
      ..color = ink
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.6
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    final accentStroke = Paint()
      ..color = accent
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.8
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    final accentFill = Paint()..color = accent;

    switch (kind) {
      case HubIconKind.calibration:
        // Level bubble sensor (persis ikon Calibration TEL-U BOT)
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(w * 0.12, h * 0.33, w * 0.76, h * 0.34),
            Radius.circular(h * 0.17),
          ),
          stroke,
        );
        canvas.drawLine(Offset(w * 0.35, h * 0.33), Offset(w * 0.35, h * 0.67), stroke);
        canvas.drawLine(Offset(w * 0.65, h * 0.33), Offset(w * 0.65, h * 0.67), stroke);
        canvas.drawCircle(Offset(w * 0.50, h * 0.50), w * 0.095, accentFill);

      case HubIconKind.control:
        // Wearable ST7789 + tombol fisik
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(w * 0.22, h * 0.14, w * 0.56, h * 0.72),
            Radius.circular(w * 0.14),
          ),
          stroke,
        );
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(w * 0.32, h * 0.24, w * 0.36, h * 0.25),
            const Radius.circular(4),
          ),
          Paint()..color = accent.withValues(alpha: 0.16),
        );
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(w * 0.32, h * 0.24, w * 0.36, h * 0.25),
            const Radius.circular(4),
          ),
          accentStroke,
        );
        canvas.drawCircle(Offset(w * 0.38, h * 0.66), 2.8, Paint()..color = ink);
        canvas.drawCircle(Offset(w * 0.50, h * 0.66), 3.3, accentFill);
        canvas.drawCircle(Offset(w * 0.62, h * 0.66), 2.8, Paint()..color = ink);

      case HubIconKind.firmware:
        // Chip MCU + panah upload (persis ikon Firmware TEL-U BOT)
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(w * 0.25, h * 0.25, w * 0.50, h * 0.50),
            const Radius.circular(6),
          ),
          stroke,
        );
        for (final pos in [0.37, 0.50, 0.63]) {
          canvas.drawLine(Offset(w * pos, h * 0.12), Offset(w * pos, h * 0.25), stroke);
          canvas.drawLine(Offset(w * pos, h * 0.75), Offset(w * pos, h * 0.88), stroke);
          canvas.drawLine(Offset(w * 0.12, h * pos), Offset(w * 0.25, h * pos), stroke);
          canvas.drawLine(Offset(w * 0.75, h * pos), Offset(w * 0.88, h * pos), stroke);
        }
        canvas.drawLine(Offset(w * 0.50, h * 0.62), Offset(w * 0.50, h * 0.38), accentStroke);
        canvas.drawLine(Offset(w * 0.50, h * 0.38), Offset(w * 0.40, h * 0.48), accentStroke);
        canvas.drawLine(Offset(w * 0.50, h * 0.38), Offset(w * 0.60, h * 0.48), accentStroke);

      case HubIconKind.trainingAi:
        // Node jaringan neural / dataset AI
        canvas.drawLine(Offset(w * 0.31, h * 0.34), Offset(w * 0.46, h * 0.47), stroke);
        canvas.drawLine(Offset(w * 0.31, h * 0.66), Offset(w * 0.46, h * 0.53), stroke);
        canvas.drawLine(Offset(w * 0.56, h * 0.50), Offset(w * 0.67, h * 0.50), stroke);
        canvas.drawCircle(Offset(w * 0.24, h * 0.29), w * 0.085, stroke);
        canvas.drawCircle(Offset(w * 0.24, h * 0.71), w * 0.085, stroke);
        canvas.drawCircle(Offset(w * 0.50, h * 0.50), w * 0.075, accentFill);
        canvas.drawCircle(
          Offset(w * 0.76, h * 0.50),
          w * 0.10,
          Paint()..color = accent.withValues(alpha: 0.18),
        );
        canvas.drawCircle(Offset(w * 0.76, h * 0.50), w * 0.10, accentStroke);

      case HubIconKind.settings:
        // 3 slider horizontal (persis ikon Settings TEL-U BOT)
        for (final (double y, double x) in [
          (0.28, 0.38),
          (0.50, 0.66),
          (0.72, 0.44),
        ]) {
          canvas.drawLine(Offset(w * 0.14, h * y), Offset(w * 0.86, h * y), stroke);
          canvas.drawCircle(Offset(w * x, h * y), w * 0.095, accentFill);
          canvas.drawCircle(Offset(w * x, h * y), w * 0.095, stroke..strokeWidth = 2.0);
          stroke.strokeWidth = 2.6;
        }
    }
  }

  @override
  bool shouldRepaint(covariant _HubMenuIconPainter old) =>
      old.kind != kind || old.ink != ink || old.accent != accent;
}
