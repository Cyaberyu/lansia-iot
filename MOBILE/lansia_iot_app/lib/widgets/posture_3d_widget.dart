import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../models/telemetry_model.dart';
import '../theme/app_theme.dart';
import 'posture_2d_widget.dart';

enum _PostureViewMode {
  torso3d('Lansia 3D'),
  wearable3d('Alat 3D'),
  classic2d('2D');

  final String label;
  const _PostureViewMode(this.label);

  bool get is3D => this != _PostureViewMode.classic2d;
  String get twinWireMode =>
      this == _PostureViewMode.wearable3d ? 'WEARABLE' : 'TORSO';
}

/// Kartu Indikator Postur 3D Digital Twin yang menggunakan **100% aset Three.js
/// asli dari Web Dashboard** (`ElderlyTorsoModel` karakter Kakek jaket tweed +
/// tongkat 4 bola tenis & `WearableUnitModel` casing ESP32 ST7789 + 5 tombol)
/// secara **100% offline** lewat `assets/3d/digital_twin.html` di `WebViewWidget`,
/// dengan fallback 3D native `CustomPainter` (saat lingkungan tanpa WebView) dan
/// tombol switch cepat ke tampilan `2D`.
class Posture3DCard extends StatefulWidget {
  final LiveTelemetry telemetry;
  final double tiltThresholdDeg;
  final double accThresholdG;
  final int countdownSec;
  final ConnectionStatus connectionStatus;

  const Posture3DCard({
    super.key,
    required this.telemetry,
    required this.tiltThresholdDeg,
    required this.accThresholdG,
    required this.countdownSec,
    required this.connectionStatus,
  });

  @override
  State<Posture3DCard> createState() => _Posture3DCardState();
}

class _Posture3DCardState extends State<Posture3DCard> {
  static const double _defaultCamYaw = -0.52;
  static const double _defaultCamPitch = 0.36;

  _PostureViewMode _mode = _PostureViewMode.torso3d;
  bool _tareActive = false;

  // WebView offline Three.js controller (aktif di Android runtime)
  WebViewController? _webController;
  bool _webReady = false;
  bool _webFailed = false;
  bool _lastDark = false;

  // Fallback native 3D camera state (untuk widget test / perangkat tanpa WebView)
  double _camYaw = _defaultCamYaw;
  double _camPitch = _defaultCamPitch;

  bool get _canUseWebView =>
      !_webFailed && WebViewPlatform.instance != null;

  @override
  void initState() {
    super.initState();
    _initWebViewIfSupported();
  }

  void _initWebViewIfSupported() {
    if (WebViewPlatform.instance == null) return;
    try {
      final controller = WebViewController()
        ..setJavaScriptMode(JavaScriptMode.unrestricted)
        ..setBackgroundColor(const Color(0xFFF3EEE0))
        ..setNavigationDelegate(
          NavigationDelegate(
            onPageFinished: (_) {
              if (!mounted) return;
              _webReady = true;
              _pushStateToWebView();
            },
            onWebResourceError: (err) {
              if (kDebugMode) {
                debugPrint('[Posture3DCard] WebView error: ${err.description}');
              }
              if (mounted) {
                setState(() => _webFailed = true);
              }
            },
          ),
        );
      _webController = controller;
      unawaited(controller.loadFlutterAsset('assets/3d/digital_twin.html'));
    } catch (e) {
      if (kDebugMode) {
        debugPrint('[Posture3DCard] Fallback ke 3D native: $e');
      }
      _webFailed = true;
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final isDark = Theme.of(context).brightness == Brightness.dark;
    if (isDark != _lastDark) {
      _lastDark = isDark;
      _webController?.setBackgroundColor(
        isDark ? const Color(0xFF0E131D) : const Color(0xFFF3EEE0),
      );
      if (_webReady) {
        _pushStateToWebView();
      }
    }
  }

  @override
  void didUpdateWidget(covariant Posture3DCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_webReady && _mode.is3D) {
      _pushStateToWebView();
    }
  }

  void _pushStateToWebView() {
    final controller = _webController;
    if (controller == null || !_webReady || !_mode.is3D) return;

    final live = widget.telemetry;
    final payload = <String, Object?>{
      'twinMode': _mode.twinWireMode,
      'isDark': _lastDark,
      'connectionStatus': widget.connectionStatus.label,
      'acc_threshold_g': widget.accThresholdG,
      'tilt_threshold_deg': widget.tiltThresholdDeg,
      'countdown_sec': widget.countdownSec,
      'live': {
        'seq': live.seq,
        'ts_ms': live.tsMs,
        'uptime_ms': live.uptimeMs,
        'device_state': live.deviceState.wireValue,
        'sensor_type': live.sensorType,
        'acc_g': live.accG,
        'linear_acc_g': live.linearAccG,
        'pitch': live.pitch,
        'roll': live.roll,
        'yaw': live.yaw,
        'qw': live.qw,
        'qx': live.qx,
        'qy': live.qy,
        'qz': live.qz,
        'calib_sys': live.calibSys,
        'calib_gyro': live.calibGyro,
        'calib_accel': live.calibAccel,
        'calib_mag': live.calibMag,
        'batt_pct': live.battPct,
        'batt_v': live.battV,
        'wifi_rssi': live.wifiRssi,
        'buzzer_on': live.buzzerOn,
        'countdown_rem_s': live.countdownRemS,
        'last_button': live.lastButton,
        'offline_pending_count': live.offlinePendingCount,
        'fw_version': live.fwVersion,
        'ip_addr': live.ipAddr,
      },
    };

    final encoded = jsonEncode(payload);
    unawaited(
      controller
          .runJavaScript(
            'if (window.updateTwinState) window.updateTwinState($encoded);',
          )
          .catchError((_) {}),
    );
  }

  void _selectMode(_PostureViewMode next) {
    if (_mode == next) return;
    setState(() => _mode = next);
    if (next.is3D && _webReady) {
      _pushStateToWebView();
    }
  }

  void _resetCamera() {
    if (_canUseWebView && _webReady) {
      unawaited(
        _webController!
            .runJavaScript(
              'if (window.resetTwinCamera) window.resetTwinCamera();',
            )
            .catchError((_) {}),
      );
    } else {
      setState(() {
        _camYaw = _defaultCamYaw;
        _camPitch = _defaultCamPitch;
      });
    }
  }

  void _toggleTare() {
    final nextTare = !_tareActive;
    setState(() => _tareActive = nextTare);
    if (_canUseWebView && _webReady) {
      final js = nextTare
          ? 'if (window.calibrateTwinTare) window.calibrateTwinTare();'
          : 'if (window.resetTwinTare) window.resetTwinTare();';
      unawaited(_webController!.runJavaScript(js).catchError((_) {}));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_mode == _PostureViewMode.classic2d) {
      return Posture2DWidget(
        pitch: widget.telemetry.pitch,
        roll: widget.telemetry.roll,
        tiltThresholdDeg: widget.tiltThresholdDeg,
        deviceState: widget.telemetry.deviceState,
        modeToggle: _ModeSwitchBar(
          selected: _mode,
          onSelect: _selectMode,
        ),
      );
    }

    final live = widget.telemetry;
    final tiltDeg = live.tiltDeg;
    final isCritical =
        live.deviceState.isEmergency || tiltDeg >= widget.tiltThresholdDeg;
    final isWarning = !isCritical &&
        (live.deviceState == DeviceState.preAlarm15s ||
            tiltDeg >= (widget.tiltThresholdDeg * 0.65));

    final accentColor = isCritical
        ? AppColors.emergency(context)
        : isWarning
            ? AppColors.preAlarm(context)
            : AppColors.safe(context);

    final postureLabel = isCritical
        ? 'Kemiringan Kritis'
        : isWarning
            ? 'Postur Condong'
            : 'Postur Stabil';

    final isDark = Theme.of(context).brightness == Brightness.dark;
    final titleText = _mode == _PostureViewMode.wearable3d
        ? 'Digital Twin 3D — Unit Wearable'
        : 'Digital Twin 3D — Postur Lansia';

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.view_in_ar_rounded, size: 20, color: accentColor),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    titleText,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  _ModeSwitchBar(selected: _mode, onSelect: _selectMode),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                    decoration: BoxDecoration(
                      color: accentColor.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Text(
                      '${tiltDeg.toStringAsFixed(1)}° · $postureLabel',
                      style: TextStyle(
                        color: accentColor,
                        fontWeight: FontWeight.w800,
                        fontSize: 11,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            // Viewport 3D (Three.js Asli Web Offline WebView atau Fallback Native)
            Semantics(
              label:
                  '$titleText, kemiringan ${tiltDeg.toStringAsFixed(1)} derajat, status $postureLabel',
              child: Container(
                height: 265,
                width: double.infinity,
                decoration: BoxDecoration(
                  color: isDark
                      ? const Color(0xFF0E131D)
                      : const Color(0xFFF3EEE0),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: isCritical
                        ? accentColor.withValues(alpha: 0.7)
                        : AppColors.border(context),
                    width: isCritical ? 1.5 : 1,
                  ),
                ),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(13),
                  child: Stack(
                    children: [
                      if (_canUseWebView && _webController != null)
                        Positioned.fill(
                          child: WebViewWidget(
                            controller: _webController!,
                            gestureRecognizers: <Factory<
                                OneSequenceGestureRecognizer>>{
                              Factory<OneSequenceGestureRecognizer>(
                                EagerGestureRecognizer.new,
                              ),
                            },
                          ),
                        )
                      else
                        Positioned.fill(
                          child: GestureDetector(
                            onPanUpdate: (details) {
                              setState(() {
                                _camYaw += details.delta.dx * 0.012;
                                _camPitch =
                                    (_camPitch + details.delta.dy * 0.010)
                                        .clamp(0.12, 1.15);
                              });
                            },
                            onDoubleTap: _resetCamera,
                            child: CustomPaint(
                              painter: _FallbackPosture3DPainter(
                                pitchDeg: live.pitch,
                                rollDeg: live.roll,
                                yawDeg: live.yaw,
                                camYaw: _camYaw,
                                camPitch: _camPitch,
                                accentColor: accentColor,
                                isDark: isDark,
                                isCritical: isCritical,
                              ),
                            ),
                          ),
                        ),
                      // Loading halus sebelum WebView Three.js siap
                      if (_canUseWebView && !_webReady)
                        Positioned.fill(
                          child: ColoredBox(
                            color: isDark
                                ? const Color(0xFF0E131D)
                                : const Color(0xFFF3EEE0),
                            child: const Center(
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  SizedBox(
                                    width: 24,
                                    height: 24,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2.5,
                                    ),
                                  ),
                                  SizedBox(height: 8),
                                  Text(
                                    'Memuat Aset 3D Web (Offline)...',
                                    style: TextStyle(fontSize: 12),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      // Label sumber aset + kontrol Tare & Reset Kamera
                      Positioned(
                        left: 8,
                        bottom: 8,
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 5,
                          ),
                          decoration: BoxDecoration(
                            color: AppColors.surface(context)
                                .withValues(alpha: 0.86),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Text(
                            _canUseWebView
                                ? 'Three.js Web · Offline'
                                : '3D Native · Geser untuk putar',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: AppColors.textSecondary(context),
                            ),
                          ),
                        ),
                      ),
                      Positioned(
                        right: 8,
                        bottom: 8,
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            _HudMiniButton(
                              icon: _tareActive
                                  ? Icons.undo_rounded
                                  : Icons.gps_fixed_rounded,
                              label: _tareActive ? 'Reset Tare' : 'Tare 0°',
                              active: _tareActive,
                              onTap: _toggleTare,
                            ),
                            const SizedBox(width: 6),
                            _HudMiniButton(
                              icon: Icons.restart_alt_rounded,
                              label: 'Reset',
                              onTap: _resetCamera,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: _MiniAngleBox(
                    label: 'Pitch',
                    value:
                        '${live.pitch >= 0 ? '+' : ''}${live.pitch.toStringAsFixed(1)}°',
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _MiniAngleBox(
                    label: 'Roll',
                    value:
                        '${live.roll >= 0 ? '+' : ''}${live.roll.toStringAsFixed(1)}°',
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _MiniAngleBox(
                    label: 'Yaw',
                    value: '${live.yaw.toStringAsFixed(0)}°',
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _MiniAngleBox(
                    label: 'Batas',
                    value: '≥${widget.tiltThresholdDeg.toStringAsFixed(0)}°',
                    highlightColor: AppColors.emergency(context),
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

class _ModeSwitchBar extends StatelessWidget {
  final _PostureViewMode selected;
  final ValueChanged<_PostureViewMode> onSelect;

  const _ModeSwitchBar({required this.selected, required this.onSelect});

  @override
  Widget build(BuildContext context) {
    final activeBg = AppColors.safe(context);
    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt(context),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border(context)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: _PostureViewMode.values.map((m) {
          final isSel = selected == m;
          return InkWell(
            borderRadius: BorderRadius.circular(8),
            onTap: () => onSelect(m),
            child: Container(
              constraints: const BoxConstraints(minHeight: 30),
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
              decoration: BoxDecoration(
                color: isSel ? activeBg : Colors.transparent,
                borderRadius: BorderRadius.circular(8),
              ),
              child: Text(
                m.label,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w800,
                  color:
                      isSel ? Colors.white : AppColors.textSecondary(context),
                ),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }
}

class _HudMiniButton extends StatelessWidget {
  final IconData icon;
  final String label;
  final bool active;
  final VoidCallback onTap;

  const _HudMiniButton({
    required this.icon,
    required this.label,
    required this.onTap,
    this.active = false,
  });

  @override
  Widget build(BuildContext context) {
    final activeColor = AppColors.safe(context);
    return Material(
      color: active
          ? activeColor
          : AppColors.surface(context).withValues(alpha: 0.90),
      borderRadius: BorderRadius.circular(9),
      child: InkWell(
        borderRadius: BorderRadius.circular(9),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                icon,
                size: 14,
                color: active ? Colors.white : AppColors.textPrimary(context),
              ),
              const SizedBox(width: 4),
              Text(
                label,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: active ? Colors.white : AppColors.textPrimary(context),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MiniAngleBox extends StatelessWidget {
  final String label;
  final String value;
  final Color? highlightColor;

  const _MiniAngleBox({
    required this.label,
    required this.value,
    this.highlightColor,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt(context).withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        children: [
          Text(
            label,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: AppColors.textSecondary(context),
                  fontWeight: FontWeight.w600,
                ),
          ),
          const SizedBox(height: 2),
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              value,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: highlightColor ?? AppColors.textPrimary(context),
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
            ),
          ),
        ],
      ),
    );
  }
}

// =============================================================================
// Fallback 3D Native Renderer (digunakan di unit/widget test atau jika WebView
// tidak tersedia di perangkat)
// =============================================================================

class _Vec3 {
  final double x;
  final double y;
  final double z;

  const _Vec3(this.x, this.y, this.z);

  _Vec3 operator +(_Vec3 o) => _Vec3(x + o.x, y + o.y, z + o.z);
  _Vec3 operator -(_Vec3 o) => _Vec3(x - o.x, y - o.y, z - o.z);

  _Vec3 cross(_Vec3 o) => _Vec3(
        y * o.z - z * o.y,
        z * o.x - x * o.z,
        x * o.y - y * o.x,
      );

  double dot(_Vec3 o) => x * o.x + y * o.y + z * o.z;

  _Vec3 normalized() {
    final len = math.sqrt(x * x + y * y + z * z);
    if (len < 1e-6) return const _Vec3(0, 1, 0);
    return _Vec3(x / len, y / len, z / len);
  }

  _Vec3 rotateX(double rad) {
    final c = math.cos(rad);
    final s = math.sin(rad);
    return _Vec3(x, y * c - z * s, y * s + z * c);
  }

  _Vec3 rotateY(double rad) {
    final c = math.cos(rad);
    final s = math.sin(rad);
    return _Vec3(x * c + z * s, y, -x * s + z * c);
  }

  _Vec3 rotateZ(double rad) {
    final c = math.cos(rad);
    final s = math.sin(rad);
    return _Vec3(x * c - y * s, x * s + y * c, z);
  }
}

class _ProjectedFace {
  final List<Offset> points;
  final double depth;
  final Color fill;
  final Color stroke;

  const _ProjectedFace({
    required this.points,
    required this.depth,
    required this.fill,
    required this.stroke,
  });
}

class _FallbackPosture3DPainter extends CustomPainter {
  final double pitchDeg;
  final double rollDeg;
  final double yawDeg;
  final double camYaw;
  final double camPitch;
  final Color accentColor;
  final bool isDark;
  final bool isCritical;

  static const _Vec3 _lightDir = _Vec3(0.42, 0.78, 0.46);

  _FallbackPosture3DPainter({
    required this.pitchDeg,
    required this.rollDeg,
    required this.yawDeg,
    required this.camYaw,
    required this.camPitch,
    required this.accentColor,
    required this.isDark,
    required this.isCritical,
  });

  _Vec3 _toCamera(_Vec3 world) {
    final shifted = _Vec3(world.x, world.y - 0.72, world.z);
    final rY = shifted.rotateY(camYaw);
    final rX = rY.rotateX(camPitch);
    return _Vec3(rX.x, rX.y, rX.z + 4.3);
  }

  Offset _project(_Vec3 cam, Size size) {
    final fov = size.height * 1.48;
    final z = math.max(0.6, cam.z);
    return Offset(
      (size.width / 2) + (cam.x / z) * fov,
      (size.height * 0.56) - (cam.y / z) * fov,
    );
  }

  _Vec3 _bodyToWorld(_Vec3 local) {
    final pRad = pitchDeg.clamp(-90.0, 90.0) * math.pi / 180.0;
    final rRad = rollDeg.clamp(-90.0, 90.0) * math.pi / 180.0;
    final yRad = yawDeg * math.pi / 180.0;
    return local.rotateY(yRad).rotateX(pRad).rotateZ(-rRad);
  }

  @override
  void paint(Canvas canvas, Size size) {
    final gridPaint = Paint()
      ..color = isCritical
          ? accentColor.withValues(alpha: 0.28)
          : (isDark
              ? const Color(0xFF334155).withValues(alpha: 0.55)
              : const Color(0xFFBDB39E).withValues(alpha: 0.55))
      ..strokeWidth = 1.0;

    for (int i = -4; i <= 4; i++) {
      final t = (i / 4) * 1.4;
      canvas.drawLine(
        _project(_toCamera(_Vec3(t, 0, -1.4)), size),
        _project(_toCamera(_Vec3(t, 0, 1.4)), size),
        gridPaint,
      );
      canvas.drawLine(
        _project(_toCamera(_Vec3(-1.4, 0, t)), size),
        _project(_toCamera(_Vec3(1.4, 0, t)), size),
        gridPaint,
      );
    }

    final faces = <_ProjectedFace>[];
    const jacketColor = Color(0xFF38322C);
    const trouserColor = Color(0xFF5A4F45);
    _addBox(faces, size, const _Vec3(-0.14, 0.32, 0), 0.14, 0.62, 0.16, trouserColor);
    _addBox(faces, size, const _Vec3(0.14, 0.32, 0), 0.14, 0.62, 0.16, trouserColor);
    _addBox(faces, size, const _Vec3(0, 0.94, 0), 0.46, 0.62, 0.24, jacketColor);
    _addBox(faces, size, const _Vec3(0, 0.86, 0.15), 0.16, 0.20, 0.07, accentColor);
    faces.sort((a, b) => b.depth.compareTo(a.depth));

    for (final f in faces) {
      final path = Path()..addPolygon(f.points, true);
      canvas.drawPath(path, Paint()..color = f.fill);
      canvas.drawPath(
        path,
        Paint()
          ..color = f.stroke
          ..style = PaintingStyle.stroke
          ..strokeWidth = 0.9,
      );
    }

    final headCam = _toCamera(_bodyToWorld(const _Vec3(0, 1.46, 0)));
    final center = _project(headCam, size);
    final radius = (size.height * 0.22) / math.max(1.0, headCam.z);
    canvas.drawCircle(center, radius, Paint()..color = const Color(0xFFE8B898));
  }

  void _addBox(
    List<_ProjectedFace> out,
    Size size,
    _Vec3 center,
    double w,
    double h,
    double d,
    Color baseColor,
  ) {
    final hw = w / 2, hh = h / 2, hd = d / 2;
    final lv = [
      _Vec3(center.x - hw, center.y - hh, center.z - hd),
      _Vec3(center.x + hw, center.y - hh, center.z - hd),
      _Vec3(center.x + hw, center.y + hh, center.z - hd),
      _Vec3(center.x - hw, center.y + hh, center.z - hd),
      _Vec3(center.x - hw, center.y - hh, center.z + hd),
      _Vec3(center.x + hw, center.y - hh, center.z + hd),
      _Vec3(center.x + hw, center.y + hh, center.z + hd),
      _Vec3(center.x - hw, center.y + hh, center.z + hd),
    ];
    final wv = lv.map(_bodyToWorld).toList();
    final cv = wv.map(_toCamera).toList();
    final pv = cv.map((v) => _project(v, size)).toList();
    final light = _lightDir.normalized();

    const indices = [
      [4, 5, 6, 7],
      [1, 0, 3, 2],
      [0, 4, 7, 3],
      [5, 1, 2, 6],
      [3, 7, 6, 2],
      [0, 1, 5, 4],
    ];
    for (final q in indices) {
      final n = (wv[q[1]] - wv[q[0]]).cross(wv[q[2]] - wv[q[0]]).normalized();
      final sh = (0.62 + n.dot(light).clamp(-1.0, 1.0) * 0.34).clamp(0.42, 1.0);
      final fill = sh >= 0.78
          ? Color.lerp(baseColor, Colors.white, (sh - 0.78) * 1.1)!
          : Color.lerp(baseColor, Colors.black, (0.78 - sh) * 1.15)!;
      final avgZ =
          (cv[q[0]].z + cv[q[1]].z + cv[q[2]].z + cv[q[3]].z) / 4.0;
      out.add(
        _ProjectedFace(
          points: [pv[q[0]], pv[q[1]], pv[q[2]], pv[q[3]]],
          depth: avgZ,
          fill: fill,
          stroke: Colors.black.withValues(alpha: isDark ? 0.35 : 0.16),
        ),
      );
    }
  }

  @override
  bool shouldRepaint(covariant _FallbackPosture3DPainter old) {
    return old.pitchDeg != pitchDeg ||
        old.rollDeg != rollDeg ||
        old.yawDeg != yawDeg ||
        old.camYaw != camYaw ||
        old.camPitch != camPitch ||
        old.accentColor != accentColor ||
        old.isDark != isDark ||
        old.isCritical != isCritical;
  }
}
