import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../providers/lansia_provider.dart';
import '../services/simulator_service.dart';
import '../theme/app_theme.dart';

/// Menu 4: Training AI — Perekam & Pelabel Dataset IMU BNO055 nyata
/// (siap salin CSV/JSON untuk Edge Impulse / Google Colab) + klasifikasi
/// aktivitas real-time berbasis fitur IMU.
class TrainingAiScreen extends StatefulWidget {
  final VoidCallback onBack;

  const TrainingAiScreen({super.key, required this.onBack});

  @override
  State<TrainingAiScreen> createState() => _TrainingAiScreenState();
}

class _TrainingAiScreenState extends State<TrainingAiScreen> {
  static const List<String> _labels = [
    'Normal',
    'Duduk',
    'Berbaring',
    'Sempoyongan',
    'Jatuh Depan',
    'Jatuh Samping',
  ];

  String _selectedLabel = 'Normal';

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final cls = provider.liveClassification;
    final samples = provider.trainingSamples;
    final recording = provider.isRecordingSample;
    final frames = provider.recordingFrameCount;
    final safeCol = AppColors.safe(context);
    final warnCol = AppColors.preAlarm(context);
    final errCol = AppColors.emergency(context);

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
      children: [
        // Sub-screen Header
        Row(
          children: [
            _AiBackButton(onTap: widget.onBack),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Training AI',
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                  ),
                  Text(
                    'Dataset Collector BNO055 · Edge Impulse / TFLite',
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

        // 1. Live Feature-Based Activity Classifier
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        'Klasifikasi Aktivitas Live',
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: safeCol.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Text(
                        'IMU Classifier',
                        style: TextStyle(
                          color: safeCol,
                          fontSize: 11,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  'Prediksi utama: ${cls.topLabel}',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                        fontWeight: FontWeight.w600,
                      ),
                ),
                const SizedBox(height: 12),
                _ProbBar(
                  label: 'Berdiri / Jalan Normal',
                  pct: cls.normalPct,
                  color: safeCol,
                ),
                const SizedBox(height: 8),
                _ProbBar(
                  label: 'Duduk / Berbaring Tenang',
                  pct: cls.restPct,
                  color: const Color(0xFF0284C7),
                ),
                const SizedBox(height: 8),
                _ProbBar(
                  label: 'Condong / Sempoyongan',
                  pct: cls.warningPct,
                  color: warnCol,
                ),
                const SizedBox(height: 8),
                _ProbBar(
                  label: 'Jatuh / Benturan',
                  pct: cls.fallPct,
                  color: errCol,
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 2. Real IMU Dataset Recorder Card
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.fiber_manual_record_rounded,
                        size: 18, color: recording ? errCol : safeCol),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        'Rekam Dataset IMU BNO055',
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                      ),
                    ),
                    Text(
                      recording
                          ? '$frames/${LansiaProvider.recordingTargetFrames} frame'
                          : '${LansiaProvider.recordingTargetFrames} frame',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                        color: recording
                            ? errCol
                            : AppColors.textSecondary(context),
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: _labels.map((lbl) {
                    final sel = _selectedLabel == lbl;
                    return ChoiceChip(
                      selected: sel,
                      label: Text(lbl),
                      onSelected: recording
                          ? null
                          : (_) => setState(() => _selectedLabel = lbl),
                    );
                  }).toList(),
                ),
                if (recording) ...[
                  const SizedBox(height: 12),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(6),
                    child: LinearProgressIndicator(
                      value: frames / LansiaProvider.recordingTargetFrames,
                      minHeight: 8,
                      color: errCol,
                      backgroundColor: errCol.withValues(alpha: 0.16),
                    ),
                  ),
                ],
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () {
                      final p = context.read<LansiaProvider>();
                      if (recording) {
                        p.cancelRecordingSample();
                      } else {
                        p.startRecordingSample(_selectedLabel);
                      }
                    },
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 50),
                      backgroundColor: recording ? errCol : safeCol,
                    ),
                    icon: Icon(
                      recording ? Icons.stop_rounded : Icons.sensors_rounded,
                    ),
                    label: Text(
                      recording
                          ? 'BATALKAN REKAMAN ($frames/${LansiaProvider.recordingTargetFrames})'
                          : 'REKAM SAMPEL (LABEL: ${_selectedLabel.toUpperCase()})',
                    ),
                  ),
                ),

                // Strip uji cepat gerakan saat Mode Simulator aktif
                if (provider.useSimulator) ...[
                  const SizedBox(height: 12),
                  Text(
                    'Uji cepat gerakan saat merekam (Mode Simulator):',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: AppColors.textSecondary(context),
                          fontWeight: FontWeight.w700,
                        ),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      SimulatorActivity.walking,
                      SimulatorActivity.sitting,
                      SimulatorActivity.lying,
                      SimulatorActivity.nearFall,
                      SimulatorActivity.fallFront,
                    ].map((act) {
                      return ActionChip(
                        label: Text(act.shortLabel),
                        onPressed: () => context
                            .read<LansiaProvider>()
                            .setSimulatorActivity(act),
                      );
                    }).toList(),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 3. Saved Dataset List + Real CSV/JSON Clipboard Export
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        'Dataset Tersimpan (${samples.length})',
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  'Setiap sampel menyimpan 10 frame lengkap (Edge Impulse / Colab) sekaligus bisa diekspor langsung ke format 6-fitur Web AI Training Studio.',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                      ),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: samples.isEmpty
                        ? null
                        : () => _copyExport(
                              context,
                              title: 'CSV 6-Fitur Web AI Studio',
                              data: provider.exportDatasetWebAiCsv(),
                            ),
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 48),
                      backgroundColor: safeCol,
                    ),
                    icon: const Icon(Icons.hub_rounded, size: 18),
                    label: const Text('Salin CSV Format Web AI Studio (6-Fitur)'),
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: samples.isEmpty
                            ? null
                            : () => _copyExport(
                                  context,
                                  title: 'CSV (Edge Impulse)',
                                  data: provider.exportDatasetCsv(),
                                ),
                        icon: const Icon(Icons.table_chart_rounded, size: 18),
                        label: const Text('CSV Raw'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: samples.isEmpty
                            ? null
                            : () => _copyExport(
                                  context,
                                  title: 'JSON Dataset',
                                  data: provider.exportDatasetJson(),
                                ),
                        icon: const Icon(Icons.data_object_rounded, size: 18),
                        label: const Text('JSON Raw'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                if (samples.isEmpty)
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: AppColors.surfaceAlt(context),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Text(
                      'Belum ada sampel terekam. Pilih label lalu tekan REKAM SAMPEL di atas.',
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                            color: AppColors.textSecondary(context),
                          ),
                    ),
                  )
                else
                  ListView.separated(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    itemCount: samples.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 8),
                    itemBuilder: (context, idx) {
                      final ds = samples[idx];
                      final isFall = ds.label.toLowerCase().contains('jatuh');
                      final col = isFall ? errCol : safeCol;
                      return Container(
                        key: ValueKey(ds.id),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: AppColors.border(context)),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 8,
                                          vertical: 3,
                                        ),
                                        decoration: BoxDecoration(
                                          color: col.withValues(alpha: 0.14),
                                          borderRadius: BorderRadius.circular(12),
                                        ),
                                        child: Text(
                                          ds.label,
                                          style: TextStyle(
                                            color: col,
                                            fontSize: 11.5,
                                            fontWeight: FontWeight.w800,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      Text(
                                        '${ds.frames.length} frame',
                                        style: Theme.of(context)
                                            .textTheme
                                            .bodySmall
                                            ?.copyWith(
                                              color: AppColors.textSecondary(
                                                context,
                                              ),
                                              fontFeatures: const [
                                                FontFeature.tabularFigures(),
                                              ],
                                            ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    'Peak ${ds.peakAccG.toStringAsFixed(2)} g · Max Miring ${ds.maxTiltDeg.toStringAsFixed(1)}°',
                                    style: Theme.of(context)
                                        .textTheme
                                        .bodySmall
                                        ?.copyWith(
                                          fontFeatures: const [
                                            FontFeature.tabularFigures(),
                                          ],
                                        ),
                                  ),
                                ],
                              ),
                            ),
                            IconButton(
                              tooltip: 'Hapus sampel',
                              onPressed: () => context
                                  .read<LansiaProvider>()
                                  .deleteTrainingSample(ds.id),
                              icon: const Icon(Icons.delete_outline_rounded),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _copyExport(
    BuildContext context, {
    required String title,
    required String data,
  }) async {
    await Clipboard.setData(ClipboardData(text: data));
    if (!context.mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text('$title berhasil disalin ke Clipboard (${data.length} karakter).'),
          backgroundColor: AppColors.safe(context),
        ),
      );
  }
}

class _ProbBar extends StatelessWidget {
  final String label;
  final int pct;
  final Color color;

  const _ProbBar({
    required this.label,
    required this.pct,
    required this.color,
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
                    ?.copyWith(fontWeight: FontWeight.w700),
              ),
            ),
            Text(
              '$pct%',
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    fontWeight: FontWeight.w900,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
            ),
          ],
        ),
        const SizedBox(height: 4),
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: LinearProgressIndicator(
            value: (pct / 100.0).clamp(0.0, 1.0),
            minHeight: 7,
            color: color,
            backgroundColor: color.withValues(alpha: 0.16),
          ),
        ),
      ],
    );
  }
}

class _AiBackButton extends StatelessWidget {
  final VoidCallback onTap;

  const _AiBackButton({required this.onTap});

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
