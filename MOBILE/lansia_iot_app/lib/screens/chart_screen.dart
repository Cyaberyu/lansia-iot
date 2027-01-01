import 'dart:math' as math;

import 'package:fl_chart/fl_chart.dart';
import 'package:material_ui/material_ui.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../providers/lansia_provider.dart';
import '../theme/app_theme.dart';

/// Tab 2: Grafik (Sensor Live — jendela 30 detik `fl_chart` + orientasi 3 sumbu).
class ChartScreen extends StatelessWidget {
  const ChartScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final live = provider.live;
    final points = provider.chartPoints;
    final thresholdG = provider.thresholds.accThresholdG;

    final nowMs = points.isNotEmpty
        ? points.last.tsMs
        : DateTime.now().millisecondsSinceEpoch;

    final accSpots = <FlSpot>[];
    final linearSpots = <FlSpot>[];
    double maxYData = math.max(3.6, thresholdG + 0.8);
    double peakWindowAcc = live.accG;

    for (final p in points) {
      final relSec = ((p.tsMs - nowMs) / 1000.0).clamp(-30.0, 0.0);
      accSpots.add(FlSpot(relSec, p.accG));
      linearSpots.add(FlSpot(relSec, p.linearAccG));
      if (p.accG > peakWindowAcc) peakWindowAcc = p.accG;
      if (p.accG + 0.5 > maxYData) maxYData = p.accG + 0.5;
    }

    final accColor = AppColors.textPrimary(context);
    final linColor = AppColors.safe(context);
    final threshColor = AppColors.emergency(context);

    final formattedTs = live.tsMs > 0
        ? DateFormat('dd MMM yyyy, HH:mm:ss')
            .format(DateTime.fromMillisecondsSinceEpoch(live.tsMs))
        : '-';

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.show_chart_rounded, size: 20, color: linColor),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Akselerasi Live (30 Detik)',
                        style:
                            Theme.of(context).textTheme.titleMedium?.copyWith(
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
                        color: (peakWindowAcc >= thresholdG
                                ? threshColor
                                : linColor)
                            .withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text(
                        'Peak ${peakWindowAcc.toStringAsFixed(2)} g',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: peakWindowAcc >= thresholdG
                              ? threshColor
                              : linColor,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 14,
                  runSpacing: 6,
                  children: [
                    _LegendItem(
                      color: accColor,
                      label: 'acc_g (${live.accG.toStringAsFixed(2)} g)',
                    ),
                    _LegendItem(
                      color: linColor,
                      label:
                          'linear_acc_g (${live.linearAccG.toStringAsFixed(2)} g)',
                    ),
                    _LegendItem(
                      color: threshColor,
                      label: 'Batas (${thresholdG.toStringAsFixed(1)} g)',
                      dashed: true,
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                SizedBox(
                  height: 230,
                  child: accSpots.isEmpty
                      ? Center(
                          child: Text(
                            'Menunggu aliran data sensor...',
                            style: Theme.of(context)
                                .textTheme
                                .bodyMedium
                                ?.copyWith(
                                  color: AppColors.textSecondary(context),
                                ),
                          ),
                        )
                      : LineChart(
                          LineChartData(
                            minX: -30,
                            maxX: 0,
                            minY: 0,
                            maxY: maxYData.ceilToDouble(),
                            clipData: const FlClipData.all(),
                            gridData: FlGridData(
                              show: true,
                              horizontalInterval: 1,
                              verticalInterval: 10,
                              getDrawingHorizontalLine: (_) => FlLine(
                                color: AppColors.border(context),
                                strokeWidth: 1,
                              ),
                              getDrawingVerticalLine: (_) => FlLine(
                                color: AppColors.border(context)
                                    .withValues(alpha: 0.6),
                                strokeWidth: 1,
                              ),
                            ),
                            borderData: FlBorderData(
                              show: true,
                              border: Border.all(
                                color: AppColors.border(context),
                              ),
                            ),
                            titlesData: FlTitlesData(
                              topTitles: const AxisTitles(
                                sideTitles: SideTitles(showTitles: false),
                              ),
                              rightTitles: const AxisTitles(
                                sideTitles: SideTitles(showTitles: false),
                              ),
                              leftTitles: AxisTitles(
                                sideTitles: SideTitles(
                                  showTitles: true,
                                  reservedSize: 38,
                                  interval: 1,
                                  getTitlesWidget: (val, _) => Text(
                                    '${val.toStringAsFixed(0)}g',
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: AppColors.textSecondary(context),
                                      fontFeatures: const [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                              bottomTitles: AxisTitles(
                                sideTitles: SideTitles(
                                  showTitles: true,
                                  reservedSize: 26,
                                  interval: 10,
                                  getTitlesWidget: (val, _) => Padding(
                                    padding: const EdgeInsets.only(top: 6),
                                    child: Text(
                                      val == 0 ? 'Kini' : '${val.toInt()}s',
                                      style: TextStyle(
                                        fontSize: 11,
                                        color: AppColors.textSecondary(context),
                                        fontFeatures: const [
                                          FontFeature.tabularFigures(),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                            extraLinesData: ExtraLinesData(
                              horizontalLines: [
                                HorizontalLine(
                                  y: thresholdG,
                                  color: threshColor,
                                  strokeWidth: 1.8,
                                  dashArray: const [6, 4],
                                  label: HorizontalLineLabel(
                                    show: true,
                                    alignment: Alignment.topRight,
                                    style: TextStyle(
                                      color: threshColor,
                                      fontSize: 11,
                                      fontWeight: FontWeight.w700,
                                    ),
                                    labelResolver: (_) =>
                                        'Threshold ${thresholdG.toStringAsFixed(1)}g',
                                  ),
                                ),
                              ],
                            ),
                            lineBarsData: [
                              LineChartBarData(
                                spots: accSpots,
                                isCurved: true,
                                curveSmoothness: 0.2,
                                color: accColor,
                                barWidth: 2.6,
                                isStrokeCapRound: true,
                                dotData: const FlDotData(show: false),
                                belowBarData: BarAreaData(
                                  show: true,
                                  color: accColor.withValues(alpha: 0.08),
                                ),
                              ),
                              LineChartBarData(
                                spots: linearSpots,
                                isCurved: true,
                                curveSmoothness: 0.2,
                                color: linColor,
                                barWidth: 2.2,
                                isStrokeCapRound: true,
                                dotData: const FlDotData(show: false),
                                belowBarData: BarAreaData(
                                  show: true,
                                  color: linColor.withValues(alpha: 0.08),
                                ),
                              ),
                            ],
                          ),
                          duration: Duration.zero,
                        ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        // Kartu Orientasi Pitch, Roll, Yaw
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Orientasi 3 Sumbu (BNO055)',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: _AxisTile(
                        axis: 'PITCH',
                        subtitle: 'Depan/Blk',
                        value: live.pitch,
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: _AxisTile(
                        axis: 'ROLL',
                        subtitle: 'Kiri/Kanan',
                        value: live.roll,
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: _AxisTile(
                        axis: 'YAW',
                        subtitle: 'Arah Kompas',
                        value: live.yaw,
                        signed: false,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        // Kartu Metrik Paket & Timestamp
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Metrik Paket Telemetri',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: 12),
                _MetaRow(label: 'Sequence (seq)', value: '#${live.seq}'),
                const Divider(height: 18),
                _MetaRow(label: 'Timestamp (WIB)', value: formattedTs),
                const Divider(height: 18),
                _MetaRow(
                  label: 'Uptime ESP32',
                  value: _formatUptime(live.uptimeMs),
                ),
                const Divider(height: 18),
                _MetaRow(
                  label: 'Sensor & Tombol Terakhir',
                  value: '${live.sensorType} · ${live.lastButton}',
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  String _formatUptime(int uptimeMs) {
    final totalSec = (uptimeMs / 1000).floor();
    final hours = totalSec ~/ 3600;
    final mins = (totalSec % 3600) ~/ 60;
    final secs = totalSec % 60;
    if (hours > 0) return '${hours}j ${mins}m ${secs}d';
    if (mins > 0) return '${mins}m ${secs}d';
    return '${secs}d';
  }
}

class _LegendItem extends StatelessWidget {
  final Color color;
  final String label;
  final bool dashed;

  const _LegendItem({
    required this.color,
    required this.label,
    this.dashed = false,
  });

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 14,
          height: dashed ? 2 : 4,
          decoration: BoxDecoration(
            color: color,
            borderRadius: BorderRadius.circular(2),
          ),
        ),
        const SizedBox(width: 6),
        Text(
          label,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontWeight: FontWeight.w600,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
        ),
      ],
    );
  }
}

class _AxisTile extends StatelessWidget {
  final String axis;
  final String subtitle;
  final double value;
  final bool signed;

  const _AxisTile({
    required this.axis,
    required this.subtitle,
    required this.value,
    this.signed = true,
  });

  @override
  Widget build(BuildContext context) {
    final prefix = signed && value > 0 ? '+' : '';
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt(context).withValues(alpha: 0.65),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.border(context)),
      ),
      child: Column(
        children: [
          Text(
            axis,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: AppColors.textSecondary(context),
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.6,
                ),
          ),
          const SizedBox(height: 6),
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              '$prefix${value.toStringAsFixed(1)}°',
              style: Theme.of(context).textTheme.titleLarge?.copyWith(
                    fontWeight: FontWeight.w800,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
            ),
          ),
          const SizedBox(height: 2),
          Text(
            subtitle,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: AppColors.textSecondary(context),
                  fontSize: 11,
                ),
          ),
        ],
      ),
    );
  }
}

class _MetaRow extends StatelessWidget {
  final String label;
  final String value;

  const _MetaRow({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Flexible(
          child: Text(
            label,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: AppColors.textSecondary(context),
                ),
          ),
        ),
        const SizedBox(width: 12),
        Text(
          value,
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                fontWeight: FontWeight.w700,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
        ),
      ],
    );
  }
}
