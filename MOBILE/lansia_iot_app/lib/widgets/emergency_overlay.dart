import 'package:material_ui/material_ui.dart';
import 'package:intl/intl.dart';

import '../models/telemetry_model.dart';

/// Overlay Darurat Layar Penuh saat status perangkat berubah menjadi
/// `FALL_ALERT` atau `SOS_MANUAL`.
/// Memiliki target sentuh minimal tinggi `56dp` untuk tindakan cepat caregiver.
class EmergencyOverlay extends StatefulWidget {
  final LiveTelemetry telemetry;
  final bool ackInProgress;
  final bool alarmMuted;
  final String emergencyPhone;
  final VoidCallback onAcknowledge;
  final VoidCallback onCallNow;
  final VoidCallback onToggleMute;

  const EmergencyOverlay({
    super.key,
    required this.telemetry,
    required this.ackInProgress,
    required this.alarmMuted,
    required this.emergencyPhone,
    required this.onAcknowledge,
    required this.onCallNow,
    required this.onToggleMute,
  });

  @override
  State<EmergencyOverlay> createState() => _EmergencyOverlayState();
}

class _EmergencyOverlayState extends State<EmergencyOverlay>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulseController;

  @override
  void initState() {
    super.initState();
    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 900),
    )..repeat(reverse: true);
  }

  @override
  void dispose() {
    _pulseController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final disableMotion = MediaQuery.disableAnimationsOf(context);
    final isSos = widget.telemetry.deviceState == DeviceState.sosManual;
    final title = isSos ? 'SOS DARURAT!' : 'JATUH TERDETEKSI!';
    final subtitle = isSos
        ? 'Tombol SOS manual ditekan pada perangkat wearable.'
        : 'Benturan jatuh terdeteksi dan tidak dibatalkan oleh lansia.';

    final eventTime = widget.telemetry.tsMs > 0
        ? DateFormat('dd MMM yyyy, HH:mm:ss')
            .format(DateTime.fromMillisecondsSinceEpoch(widget.telemetry.tsMs))
        : '-';

    return Material(
      color: const Color(0xFFB91C1C),
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 20),
          child: Column(
            children: [
              // Header badge darurat + tombol cepat Mute / Unmute Sirene
              Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.center,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.16),
                      borderRadius: BorderRadius.circular(24),
                      border: Border.all(
                        color: Colors.white.withValues(alpha: 0.35),
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          widget.alarmMuted
                              ? Icons.volume_off_rounded
                              : Icons.volume_up_rounded,
                          color: Colors.white,
                          size: 18,
                        ),
                        const SizedBox(width: 8),
                        Text(
                          widget.alarmMuted
                              ? 'SIRENE DIBISUKAN'
                              : 'ALARM SIRENE & GETAR AKTIF',
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w800,
                            fontSize: 12,
                            letterSpacing: 0.6,
                          ),
                        ),
                      ],
                    ),
                  ),
                  TextButton.icon(
                    onPressed: widget.onToggleMute,
                    style: TextButton.styleFrom(
                      minimumSize: const Size(48, 38),
                      backgroundColor: Colors.black.withValues(alpha: 0.24),
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 6,
                      ),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(24),
                        side: BorderSide(
                          color: Colors.white.withValues(alpha: 0.35),
                        ),
                      ),
                    ),
                    icon: Icon(
                      widget.alarmMuted
                          ? Icons.volume_up_rounded
                          : Icons.volume_off_rounded,
                      size: 16,
                    ),
                    label: Text(
                      widget.alarmMuted ? 'Nyalakan' : 'Bisukan',
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ],
              ),
              const Spacer(),
              // Ikon berdenyut
              AnimatedBuilder(
                animation: _pulseController,
                builder: (context, child) {
                  final scale = disableMotion
                      ? 1.0
                      : 0.94 + (_pulseController.value * 0.12);
                  return Transform.scale(scale: scale, child: child);
                },
                child: Container(
                  width: 108,
                  height: 108,
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.18),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white, width: 3),
                  ),
                  child: Icon(
                    isSos
                        ? Icons.sos_rounded
                        : Icons.warning_amber_rounded,
                    color: Colors.white,
                    size: 58,
                  ),
                ),
              ),
              const SizedBox(height: 22),
              Text(
                title,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 30,
                  fontWeight: FontWeight.w900,
                  letterSpacing: 0.4,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                subtitle,
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: Colors.white.withValues(alpha: 0.92),
                  fontSize: 15,
                  height: 1.4,
                ),
              ),
              const SizedBox(height: 24),
              // Ringkasan data insiden
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: const Color(0xFF7F1D1D).withValues(alpha: 0.72),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(
                    color: Colors.white.withValues(alpha: 0.25),
                  ),
                ),
                child: Column(
                  children: [
                    _EmergencyMetricRow(
                      label: 'Waktu Kejadian (WIB)',
                      value: eventTime,
                    ),
                    const Divider(color: Colors.white24, height: 18),
                    _EmergencyMetricRow(
                      label: 'Puncak Akselerasi',
                      value: '${widget.telemetry.accG.toStringAsFixed(2)} g',
                    ),
                    const SizedBox(height: 8),
                    _EmergencyMetricRow(
                      label: 'Sudut Kemiringan',
                      value: '${widget.telemetry.tiltDeg.toStringAsFixed(1)}°',
                    ),
                    const SizedBox(height: 8),
                    _EmergencyMetricRow(
                      label: 'Baterai Wearable',
                      value: '${widget.telemetry.battPct}%',
                    ),
                  ],
                ),
              ),
              const Spacer(),
              // Tombol besar ≥ 56dp (60dp) di thumb zone bawah
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: widget.ackInProgress ? null : widget.onAcknowledge,
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(double.infinity, 60),
                    backgroundColor: Colors.white,
                    foregroundColor: const Color(0xFFB91C1C),
                    disabledBackgroundColor: Colors.white70,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(16),
                    ),
                  ),
                  icon: widget.ackInProgress
                      ? const SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(
                            strokeWidth: 2.5,
                            color: Color(0xFFB91C1C),
                          ),
                        )
                      : const Icon(Icons.notifications_off_rounded, size: 26),
                  label: Text(
                    widget.ackInProgress
                        ? 'MENGIRIM ACK KE ALAT...'
                        : 'MATIKAN ALARM (ACK)',
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w900,
                      letterSpacing: 0.3,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: widget.onCallNow,
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(double.infinity, 58),
                    foregroundColor: Colors.white,
                    backgroundColor: Colors.black.withValues(alpha: 0.22),
                    side: const BorderSide(color: Colors.white, width: 2),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(16),
                    ),
                  ),
                  icon: const Icon(Icons.call_rounded, size: 24),
                  label: Text(
                    widget.emergencyPhone.isNotEmpty
                        ? 'HUBUNGI SEKARANG (${widget.emergencyPhone})'
                        : 'HUBUNGI SEKARANG',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _EmergencyMetricRow extends StatelessWidget {
  final String label;
  final String value;

  const _EmergencyMetricRow({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Flexible(
          child: Text(
            label,
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.85),
              fontSize: 13,
            ),
          ),
        ),
        const SizedBox(width: 12),
        Text(
          value,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 14,
            fontWeight: FontWeight.w800,
            fontFeatures: [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}
