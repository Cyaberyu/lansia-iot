import 'package:material_ui/material_ui.dart';

import '../models/telemetry_model.dart';
import '../theme/app_theme.dart';

/// Grid 4 kartu ringkasan hardware wearable (Baterai, Wi-Fi RSSI, Kalibrasi BNO055,
/// dan Antrean Memori EEPROM CAT24C256).
class HardwareStatusGrid extends StatelessWidget {
  final LiveTelemetry telemetry;

  const HardwareStatusGrid({super.key, required this.telemetry});

  @override
  Widget build(BuildContext context) {
    final battColor = telemetry.battPct > 40
        ? AppColors.safe(context)
        : telemetry.battPct >= 20
            ? AppColors.preAlarm(context)
            : AppColors.emergency(context);

    final wifiColor = telemetry.wifiRssi >= -67
        ? AppColors.safe(context)
        : telemetry.wifiRssi >= -78
            ? AppColors.preAlarm(context)
            : AppColors.emergency(context);

    final eepromColor = telemetry.offlinePendingCount == 0
        ? AppColors.safe(context)
        : AppColors.preAlarm(context);

    return Column(
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: _HardwareCard(
                icon: _batteryIcon(telemetry.battPct),
                iconColor: battColor,
                title: 'Baterai',
                valueText: '${telemetry.battPct}%',
                valueColor: battColor,
                subtitle: '${telemetry.battV.toStringAsFixed(2)} V · LiPo 1S',
                bottomWidget: ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(
                    value: (telemetry.battPct / 100.0).clamp(0.0, 1.0),
                    minHeight: 6,
                    backgroundColor: battColor.withValues(alpha: 0.16),
                    valueColor: AlwaysStoppedAnimation<Color>(battColor),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _HardwareCard(
                icon: Icons.wifi_rounded,
                iconColor: wifiColor,
                title: 'Sinyal Wi-Fi',
                valueText: '${telemetry.wifiRssi} dBm',
                valueColor: wifiColor,
                subtitle: telemetry.rssiQualityLabel,
                bottomWidget: Text(
                  telemetry.hasValidLocalIp ? telemetry.ipAddr : 'IP belum siap',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: _HardwareCard(
                icon: Icons.sensors_rounded,
                iconColor: AppColors.textPrimary(context),
                title: 'Kalibrasi BNO055',
                valueText:
                    '${telemetry.calibSys}/${telemetry.calibGyro}/${telemetry.calibAccel}/${telemetry.calibMag}',
                valueColor: AppColors.textPrimary(context),
                subtitle: 'Skala 0–3 (S/G/A/M)',
                bottomWidget: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    _CalibChip(label: 'S', level: telemetry.calibSys),
                    _CalibChip(label: 'G', level: telemetry.calibGyro),
                    _CalibChip(label: 'A', level: telemetry.calibAccel),
                    _CalibChip(label: 'M', level: telemetry.calibMag),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _HardwareCard(
                icon: Icons.memory_rounded,
                iconColor: eepromColor,
                title: 'EEPROM Offline',
                valueText: '${telemetry.offlinePendingCount}',
                valueColor: eepromColor,
                subtitle: telemetry.offlinePendingCount == 0
                    ? 'Semua log tersinkron'
                    : 'Antrean tunggu sync',
                bottomWidget: Text(
                  'CAT24C256 · Buzzer ${telemetry.buzzerOn ? "ON" : "OFF"}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                      ),
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }

  IconData _batteryIcon(int pct) {
    if (pct >= 85) return Icons.battery_full_rounded;
    if (pct >= 60) return Icons.battery_5_bar_rounded;
    if (pct >= 35) return Icons.battery_3_bar_rounded;
    if (pct >= 15) return Icons.battery_2_bar_rounded;
    return Icons.battery_alert_rounded;
  }
}

class _HardwareCard extends StatelessWidget {
  final IconData icon;
  final Color iconColor;
  final String title;
  final String valueText;
  final Color valueColor;
  final String subtitle;
  final Widget bottomWidget;

  const _HardwareCard({
    required this.icon,
    required this.iconColor,
    required this.title,
    required this.valueText,
    required this.valueColor,
    required this.subtitle,
    required this.bottomWidget,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(icon, size: 18, color: iconColor),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                          color: AppColors.textSecondary(context),
                          fontWeight: FontWeight.w600,
                        ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(
                valueText,
                style: Theme.of(context).textTheme.titleLarge?.copyWith(
                      color: valueColor,
                      fontWeight: FontWeight.w800,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
              ),
            ),
            const SizedBox(height: 4),
            Text(
              subtitle,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: AppColors.textSecondary(context),
                  ),
            ),
            const SizedBox(height: 10),
            bottomWidget,
          ],
        ),
      ),
    );
  }
}

class _CalibChip extends StatelessWidget {
  final String label;
  final int level;

  const _CalibChip({required this.label, required this.level});

  @override
  Widget build(BuildContext context) {
    final color = level >= 3
        ? AppColors.safe(context)
        : level >= 2
            ? AppColors.preAlarm(context)
            : AppColors.emergency(context);

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        '$label:$level',
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: color,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );
  }
}
