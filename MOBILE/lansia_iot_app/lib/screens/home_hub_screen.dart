import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../models/telemetry_model.dart';
import '../providers/lansia_provider.dart';
import '../theme/app_theme.dart';
import '../widgets/wearable_hero_painter.dart';

/// Destinasi layar dari Companion Home Hub.
enum HubRoute {
  home,
  monitor,
  calibration,
  control,
  firmware,
  trainingAi,
  settings,
}

/// Halaman Awal Companion Hub (layout bergaya TEL-U BOT dengan palet LanSia IoT
/// krem hangat `#FAF6EA` & hijau zamrud `#0F9D58`).
class HomeHubScreen extends StatelessWidget {
  final ValueChanged<HubRoute> onNavigate;

  const HomeHubScreen({super.key, required this.onNavigate});

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final live = provider.live;
    final online = provider.connectionStatus == ConnectionStatus.online;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final safeCol = AppColors.safe(context);
    final warnCol = AppColors.preAlarm(context);
    final errCol = AppColors.emergency(context);

    final statusColor = switch (live.deviceState) {
      DeviceState.fallAlert || DeviceState.sosManual => errCol,
      DeviceState.preAlarm15s => warnCol,
      DeviceState.cancelled => AppColors.cancelled(context),
      DeviceState.monitoring => safeCol,
    };

    final battColor = !online
        ? AppColors.textSecondary(context)
        : live.battPct > 40
            ? safeCol
            : live.battPct >= 20
                ? warnCol
                : errCol;

    final activeThemeOption = kWearableThemes[provider.activeThemeId.clamp(0, 4)];
    final isPreAlarm =
        online && live.deviceState == DeviceState.preAlarm15s;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 24),
      children: [
        // Banner peringatan Mode Uji / baterai rendah / offline
        if (online && live.testMode)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: _AlertStrip(
              icon: Icons.build_circle_rounded,
              color: warnCol,
              text:
                  'MODE UJI AKTIF — deteksi jatuh lokal di ESP32 sedang ditahan sementara untuk pengujian/maintenance.',
            ),
          ),
        if (provider.isLowBattery)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: _AlertStrip(
              icon: Icons.battery_alert_rounded,
              color: errCol,
              text:
                  'Baterai wearable rendah (${live.battPct}% · ${live.battV.toStringAsFixed(2)} V). Segera isi daya.',
            ),
          )
        else if (!online && !provider.useSimulator)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: _AlertStrip(
              icon: Icons.wifi_off_rounded,
              color: warnCol,
              text:
                  'Menunggu koneksi ${provider.deviceId}. Ketuk CONNECT di kanan atas untuk beralih ke USB-OTG atau Simulator.',
            ),
          ),

        // =====================================================================
        // HERO SHOWCASE CARD (Battery Gauge + Isometric Wearable + START MONITORING)
        // =====================================================================
        Container(
          constraints: const BoxConstraints(minHeight: 224),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(24),
            border: Border.all(
              color: isPreAlarm ? warnCol : AppColors.border(context),
              width: isPreAlarm ? 1.8 : 1,
            ),
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: isPreAlarm
                  ? (isDark
                      ? [const Color(0xFF231C12), const Color(0xFF31220F)]
                      : [const Color(0xFFFFFBEB), const Color(0xFFFEF3C7)])
                  : (isDark
                      ? [const Color(0xFF161B26), const Color(0xFF12231E)]
                      : [
                          const Color(0xFFFFFFFF),
                          const Color(0xFFF8F4E6),
                          const Color(0xFFE5F5EC),
                        ]),
            ),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: isDark ? 0.25 : 0.05),
                blurRadius: 18,
                offset: const Offset(0, 6),
              ),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(23),
            child: Stack(
              children: [
                // Isometric 60fps wearable illustration on right side
                Positioned(
                  right: -4,
                  top: 6,
                  bottom: 24,
                  width: 190,
                  child: IgnorePointer(
                    child: CustomPaint(
                      painter: WearableHeroPainter(
                        themeOption: activeThemeOption,
                        deviceState: live.deviceState,
                        online: online,
                      ),
                    ),
                  ),
                ),

                Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Floating Battery Pill (top-left, persis Screenshot 1)
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 12,
                              vertical: 8,
                            ),
                            decoration: BoxDecoration(
                              color: AppColors.surface(context)
                                  .withValues(alpha: 0.92),
                              borderRadius: BorderRadius.circular(18),
                              border: Border.all(color: AppColors.border(context)),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                CircularBatteryGauge(
                                  batteryPct: live.battPct,
                                  connected: online,
                                  color: battColor,
                                ),
                                const SizedBox(width: 10),
                                Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      'BATTERY',
                                      style: TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w800,
                                        letterSpacing: 0.7,
                                        color: AppColors.textSecondary(context),
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      online
                                          ? '${live.battV.toStringAsFixed(2)} V · ${provider.deviceId}'
                                          : 'connect wearable',
                                      style: Theme.of(context)
                                          .textTheme
                                          .bodySmall
                                          ?.copyWith(
                                            fontWeight: FontWeight.w800,
                                            fontFeatures: const [
                                              FontFeature.tabularFigures(),
                                            ],
                                          ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                          const Spacer(),
                          // Countdown cepat bila PRE_ALARM aktif di Home Hub
                          if (isPreAlarm)
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 12,
                                vertical: 6,
                              ),
                              decoration: BoxDecoration(
                                color: warnCol,
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: Column(
                                children: [
                                  Text(
                                    '${live.countdownRemS}s',
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 20,
                                      fontWeight: FontWeight.w900,
                                      height: 1.0,
                                      fontFeatures: [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                                  ),
                                  const Text(
                                    'PRE-ALARM',
                                    style: TextStyle(
                                      color: Colors.white,
                                      fontSize: 9.5,
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),

                      SizedBox(height: isPreAlarm ? 44 : 74),

                      // Pre-Alarm quick ACK button directly on Home Hub
                      if (isPreAlarm) ...[
                        SizedBox(
                          width: double.infinity,
                          child: FilledButton.icon(
                            onPressed: () =>
                                context.read<LansiaProvider>().sendAckResetAlert(),
                            style: FilledButton.styleFrom(
                              minimumSize: const Size(double.infinity, 48),
                              backgroundColor: errCol,
                            ),
                            icon: const Icon(Icons.notifications_off_rounded),
                            label: const Text('BATALKAN PRE-ALARM (ACK)'),
                          ),
                        ),
                        const SizedBox(height: 10),
                      ],

                      // Bottom CTA Pill (`START MONITORING`) + Status Badge
                      Row(
                        children: [
                          Expanded(
                            child: Semantics(
                              button: true,
                              label: 'Mulai pemantauan live 3D, grafik, dan riwayat',
                              child: FilledButton(
                                onPressed: () => onNavigate(HubRoute.monitor),
                                style: FilledButton.styleFrom(
                                  minimumSize: const Size(0, 52),
                                  padding: const EdgeInsets.fromLTRB(8, 8, 18, 8),
                                  backgroundColor: statusColor,
                                  foregroundColor: Colors.white,
                                  shape: const StadiumBorder(),
                                  elevation: 3,
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Container(
                                      width: 34,
                                      height: 34,
                                      decoration: BoxDecoration(
                                        color: Colors.white.withValues(alpha: 0.22),
                                        shape: BoxShape.circle,
                                      ),
                                      child: const Icon(
                                        Icons.monitor_heart_rounded,
                                        size: 20,
                                        color: Colors.white,
                                      ),
                                    ),
                                    const SizedBox(width: 10),
                                    const Flexible(
                                      child: Text(
                                        'START MONITORING',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontSize: 13,
                                          fontWeight: FontWeight.w900,
                                          letterSpacing: 0.4,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 11,
                              vertical: 8,
                            ),
                            decoration: BoxDecoration(
                              color: AppColors.surface(context)
                                  .withValues(alpha: 0.94),
                              borderRadius: BorderRadius.circular(20),
                              border: Border.all(color: statusColor, width: 1.4),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Container(
                                  width: 8,
                                  height: 8,
                                  decoration: BoxDecoration(
                                    color: statusColor,
                                    shape: BoxShape.circle,
                                  ),
                                ),
                                const SizedBox(width: 6),
                                Text(
                                  live.deviceState == DeviceState.monitoring
                                      ? 'AMAN'
                                      : live.deviceState.displayLabel,
                                  style: TextStyle(
                                    color: statusColor,
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w900,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),

        const SizedBox(height: 16),

        // =====================================================================
        // 2x2 MENU GRID (CALIBRATION · CONTROL · FIRMWARE · TRAINING AI)
        // =====================================================================
        Row(
          children: [
            Expanded(
              child: _HubMenuCard(
                iconKind: HubIconKind.calibration,
                title: 'CALIBRATION',
                subtitle: 'IMU · BNO055 · threshold',
                onTap: () => onNavigate(HubRoute.calibration),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _HubMenuCard(
                iconKind: HubIconKind.control,
                title: 'CONTROL',
                subtitle: 'buzzer · ACK · ST7789',
                onTap: () => onNavigate(HubRoute.control),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
              child: _HubMenuCard(
                iconKind: HubIconKind.firmware,
                title: 'FIRMWARE',
                subtitle: online
                    ? 'update OTA · v${live.fwVersion}'
                    : 'update wearable OTA',
                onTap: () => onNavigate(HubRoute.firmware),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _HubMenuCard(
                iconKind: HubIconKind.trainingAi,
                title: 'TRAINING AI',
                subtitle:
                    'dataset IMU · ${provider.trainingSamples.length} sampel',
                onTap: () => onNavigate(HubRoute.trainingAi),
              ),
            ),
          ],
        ),

        const SizedBox(height: 14),

        // =====================================================================
        // FULL-WIDTH BOTTOM SETTINGS CARD (Persis Screenshot 1!)
        // =====================================================================
        Material(
          color: AppColors.surface(context),
          borderRadius: BorderRadius.circular(20),
          child: InkWell(
            borderRadius: BorderRadius.circular(20),
            onTap: () => onNavigate(HubRoute.settings),
            child: Container(
              constraints: const BoxConstraints(minHeight: 76),
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: AppColors.border(context)),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: isDark ? 0.2 : 0.04),
                    blurRadius: 12,
                    offset: const Offset(0, 4),
                  ),
                ],
              ),
              child: Row(
                children: [
                  const HubMenuIcon(kind: HubIconKind.settings, size: 32),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'SETTINGS',
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w900,
                            letterSpacing: 0.4,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'Device ID, WA/Telegram, USB Wi-Fi, PING, tema app',
                          style:
                              Theme.of(context).textTheme.bodySmall?.copyWith(
                                    color: AppColors.textSecondary(context),
                                  ),
                        ),
                      ],
                    ),
                  ),
                  Icon(
                    Icons.chevron_right_rounded,
                    color: AppColors.textSecondary(context),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _HubMenuCard extends StatelessWidget {
  final HubIconKind iconKind;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  const _HubMenuCard({
    required this.iconKind,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Material(
      color: AppColors.surface(context),
      borderRadius: BorderRadius.circular(22),
      child: InkWell(
        borderRadius: BorderRadius.circular(22),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 152),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 18),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: AppColors.border(context)),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: isDark ? 0.22 : 0.045),
                blurRadius: 14,
                offset: const Offset(0, 5),
              ),
            ],
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              HubMenuIcon(kind: iconKind, size: 46),
              const SizedBox(height: 14),
              Text(
                title,
                textAlign: TextAlign.center,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w900,
                  letterSpacing: 0.4,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                subtitle,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: AppColors.textSecondary(context),
                      fontSize: 11.5,
                    ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _AlertStrip extends StatelessWidget {
  final IconData icon;
  final Color color;
  final String text;

  const _AlertStrip({
    required this.icon,
    required this.color,
    required this.text,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: color.withValues(alpha: 0.45)),
      ),
      child: Row(
        children: [
          Icon(icon, color: color, size: 20),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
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
