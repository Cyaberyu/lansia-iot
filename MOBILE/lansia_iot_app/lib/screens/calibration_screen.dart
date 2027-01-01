import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../models/command_model.dart';
import '../providers/lansia_provider.dart';
import '../theme/app_theme.dart';

/// Menu 1: Calibration (Status kalibrasi BNO055 S/G/A/M + Slider Threshold EEPROM CAT24C256).
class CalibrationScreen extends StatefulWidget {
  final VoidCallback onBack;

  const CalibrationScreen({super.key, required this.onBack});

  @override
  State<CalibrationScreen> createState() => _CalibrationScreenState();
}

class _CalibrationScreenState extends State<CalibrationScreen> {
  double _accThreshold = 2.5;
  double _tiltThreshold = 60.0;
  int _countdownSec = 15;
  bool _dirty = false;

  @override
  void initState() {
    super.initState();
    final cfg = context.read<LansiaProvider>().thresholds;
    _accThreshold = cfg.accThresholdG;
    _tiltThreshold = cfg.tiltThresholdDeg;
    _countdownSec = cfg.countdownSec;
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final live = provider.live;
    if (!_dirty) {
      _accThreshold = provider.thresholds.accThresholdG;
      _tiltThreshold = provider.thresholds.tiltThresholdDeg;
      _countdownSec = provider.thresholds.countdownSec;
    }

    final threshFb = provider.feedbackFor(CommandType.setThreshold);
    final calibFb = provider.feedbackFor(CommandType.calibratePosture);
    final calibBusy = calibFb?.inProgress ?? false;
    final safeCol = AppColors.safe(context);

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
      children: [
        // Sub-screen Header
        Row(
          children: [
            _CalBackButton(onTap: widget.onBack),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Calibration',
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                  ),
                  Text(
                    'BNO055 IMU · Threshold EEPROM CAT24C256',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: AppColors.textSecondary(context),
                        ),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 16),

        // BNO055 Sensor Calibration Health Card
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.explore_rounded, color: safeCol, size: 20),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Status Kalibrasi BNO055',
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                      ),
                    ),
                    Text(
                      '${live.calibSys}/${live.calibGyro}/${live.calibAccel}/${live.calibMag}',
                      style: TextStyle(
                        color: safeCol,
                        fontWeight: FontWeight.w900,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(child: _CalibGaugeTile(label: 'SYS', value: live.calibSys)),
                    const SizedBox(width: 8),
                    Expanded(child: _CalibGaugeTile(label: 'GYRO', value: live.calibGyro)),
                    const SizedBox(width: 8),
                    Expanded(child: _CalibGaugeTile(label: 'ACCEL', value: live.calibAccel)),
                    const SizedBox(width: 8),
                    Expanded(child: _CalibGaugeTile(label: 'MAG', value: live.calibMag)),
                  ],
                ),
                const SizedBox(height: 12),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                  decoration: BoxDecoration(
                    color: AppColors.surfaceAlt(context),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    'Sudut Aktif · Pitch ${live.pitch >= 0 ? '+' : ''}${live.pitch.toStringAsFixed(1)}°  ·  Roll ${live.roll >= 0 ? '+' : ''}${live.roll.toStringAsFixed(1)}°  ·  Yaw ${live.yaw.toStringAsFixed(0)}°',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontWeight: FontWeight.w700,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                  ),
                ),
                const SizedBox(height: 12),
                // Kalibrasi 1-Klik Postur Berdiri ESP32 (NVS q_tare)
                Row(
                  children: [
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: calibBusy
                            ? null
                            : () => _triggerPostureCalib(context, reset: false),
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 48),
                          backgroundColor: safeCol,
                        ),
                        icon: calibBusy
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              )
                            : const Icon(Icons.accessibility_new_rounded),
                        label: Text(
                          live.postureCalibrated
                              ? 'Kalibrasi Ulang'
                              : 'Kalibrasi Berdiri',
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    OutlinedButton.icon(
                      onPressed: calibBusy
                          ? null
                          : () => _triggerPostureCalib(context, reset: true),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 48),
                      ),
                      icon: const Icon(Icons.restart_alt_rounded, size: 18),
                      label: const Text('Reset'),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  live.postureCalibrated
                      ? '✓ Tare postur berdiri aktif di NVS ESP32 — posisi pinggang tegak terbaca ≈ 0°.'
                      : 'Pasang alat tegak di pinggang lalu tekan "Kalibrasi Berdiri" agar avatar 3D langsung tegak 0° dan tersimpan di NVS ESP32.',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: live.postureCalibrated
                            ? safeCol
                            : AppColors.textSecondary(context),
                        fontWeight: live.postureCalibrated
                            ? FontWeight.w700
                            : FontWeight.normal,
                        height: 1.35,
                      ),
                ),
                if (calibFb != null && !calibFb.inProgress && calibFb.ack != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: _AckBanner(feedback: calibFb),
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // Threshold EEPROM Card (`SET_THRESHOLD`)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.tune_rounded, color: safeCol, size: 20),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Threshold Deteksi Jatuh (EEPROM)',
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                _SliderField(
                  label: 'Batas Benturan (acc_threshold_g)',
                  valueText: '${_accThreshold.toStringAsFixed(1)} g',
                  value: _accThreshold.clamp(1.5, 5.0),
                  min: 1.5,
                  max: 5.0,
                  divisions: 35,
                  onChanged: (v) => setState(() {
                    _accThreshold = double.parse(v.toStringAsFixed(1));
                    _dirty = true;
                  }),
                ),
                const SizedBox(height: 8),
                _SliderField(
                  label: 'Batas Kemiringan (tilt_threshold_deg)',
                  valueText: '${_tiltThreshold.toStringAsFixed(0)}°',
                  value: _tiltThreshold.clamp(30.0, 85.0),
                  min: 30,
                  max: 85,
                  divisions: 55,
                  onChanged: (v) => setState(() {
                    _tiltThreshold = v.roundToDouble();
                    _dirty = true;
                  }),
                ),
                const SizedBox(height: 8),
                _SliderField(
                  label: 'Hitung Mundur Pre-Alarm (countdown_sec)',
                  valueText: '$_countdownSec dtk',
                  value: _countdownSec.clamp(3, 30).toDouble(),
                  min: 3,
                  max: 30,
                  divisions: 27,
                  onChanged: (v) => setState(() {
                    _countdownSec = v.round();
                    _dirty = true;
                  }),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [3, 5, 8, 10, 15].map((sec) {
                    return ChoiceChip(
                      selected: _countdownSec == sec,
                      label: Text('$sec dtk'),
                      onSelected: (_) => setState(() {
                        _countdownSec = sec;
                        _dirty = true;
                      }),
                    );
                  }).toList(),
                ),
                const SizedBox(height: 14),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: (threshFb?.inProgress ?? false)
                        ? null
                        : () => _saveThreshold(context),
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 52),
                      backgroundColor: safeCol,
                    ),
                    icon: (threshFb?.inProgress ?? false)
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.save_rounded),
                    label: Text(
                      (threshFb?.inProgress ?? false)
                          ? 'Menyimpan ke EEPROM ESP32...'
                          : 'SIMPAN KE EEPROM (SET_THRESHOLD)',
                    ),
                  ),
                ),
                if (threshFb != null && !threshFb.inProgress && threshFb.ack != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: _AckBanner(feedback: threshFb),
                  ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _triggerPostureCalib(
    BuildContext context, {
    required bool reset,
  }) async {
    final ack = await context
        .read<LansiaProvider>()
        .sendCalibratePosture(reset: reset);
    if (!context.mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(
            ack.status.isSuccess
                ? (reset
                    ? 'Kalibrasi postur ESP32 direset.'
                    : 'Kalibrasi berdiri 1-klik tersimpan ke NVS ESP32!')
                : 'Gagal kalibrasi: ${ack.errorMsg.isNotEmpty ? ack.errorMsg : ack.status.wireValue}',
          ),
          backgroundColor: ack.status.isSuccess
              ? AppColors.safe(context)
              : AppColors.emergency(context),
        ),
      );
  }

  Future<void> _saveThreshold(BuildContext context) async {
    final ack = await context.read<LansiaProvider>().sendSetThreshold(
          ThresholdConfig(
            accThresholdG: _accThreshold,
            tiltThresholdDeg: _tiltThreshold,
            countdownSec: _countdownSec,
          ),
        );
    if (!context.mounted) return;
    setState(() => _dirty = false);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(
            ack.status.isSuccess
                ? (ack.eepromSaved
                    ? 'Threshold tersimpan ke EEPROM CAT24C256!'
                    : 'Threshold diterapkan di RAM ESP32.')
                : 'Gagal simpan threshold: ${ack.errorMsg.isNotEmpty ? ack.errorMsg : ack.status.wireValue}',
          ),
          backgroundColor: ack.status.isSuccess
              ? AppColors.safe(context)
              : AppColors.emergency(context),
        ),
      );
  }
}

class _CalibGaugeTile extends StatelessWidget {
  final String label;
  final int value;

  const _CalibGaugeTile({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    final color = value >= 3
        ? AppColors.safe(context)
        : value >= 2
            ? AppColors.preAlarm(context)
            : AppColors.emergency(context);

    return Container(
      padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 6),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt(context),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        children: [
          Text(
            label,
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              color: AppColors.textSecondary(context),
            ),
          ),
          const SizedBox(height: 4),
          Text(
            '$value/3',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w900,
              color: color,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
          const SizedBox(height: 6),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: (value / 3.0).clamp(0.0, 1.0),
              minHeight: 5,
              color: color,
              backgroundColor: color.withValues(alpha: 0.16),
            ),
          ),
        ],
      ),
    );
  }
}

class _SliderField extends StatelessWidget {
  final String label;
  final String valueText;
  final double value;
  final double min;
  final double max;
  final int divisions;
  final ValueChanged<double> onChanged;

  const _SliderField({
    required this.label,
    required this.valueText,
    required this.value,
    required this.min,
    required this.max,
    required this.divisions,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Flexible(
              child: Text(
                label,
                style: Theme.of(context)
                    .textTheme
                    .bodySmall
                    ?.copyWith(fontWeight: FontWeight.w600),
              ),
            ),
            Text(
              valueText,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: AppColors.safe(context),
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
            ),
          ],
        ),
        Slider(
          value: value.clamp(min, max),
          min: min,
          max: max,
          divisions: divisions,
          onChanged: onChanged,
        ),
      ],
    );
  }
}

class _AckBanner extends StatelessWidget {
  final CommandFeedback feedback;

  const _AckBanner({required this.feedback});

  @override
  Widget build(BuildContext context) {
    final ack = feedback.ack!;
    final ok = ack.status.isSuccess;
    final color = ok ? AppColors.safe(context) : AppColors.emergency(context);
    final latency =
        feedback.latencyMs != null ? ' · ${feedback.latencyMs}ms' : '';
    final msg = ok
        ? (ack.eepromSaved
            ? 'Tersimpan di EEPROM CAT24C256 (eeprom_saved: true$latency)'
            : 'CONFIRMED$latency')
        : (ack.errorMsg.isNotEmpty ? ack.errorMsg : ack.status.wireValue);

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.4)),
      ),
      child: Row(
        children: [
          Icon(
            ok ? Icons.check_circle_rounded : Icons.error_outline_rounded,
            size: 18,
            color: color,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              msg,
              style: TextStyle(
                color: color,
                fontSize: 12,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _CalBackButton extends StatelessWidget {
  final VoidCallback onTap;

  const _CalBackButton({required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: 'Kembali ke beranda',
      child: Material(
        color: AppColors.surface(context),
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppColors.border(context)),
            ),
            child: const Icon(Icons.arrow_back_rounded, size: 22),
          ),
        ),
      ),
    );
  }
}
