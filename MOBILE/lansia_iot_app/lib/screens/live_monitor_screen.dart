import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../models/command_model.dart';
import '../models/telemetry_model.dart';
import '../providers/lansia_provider.dart';
import '../services/simulator_service.dart';
import '../theme/app_theme.dart';
import '../widgets/hardware_status_grid.dart';
import '../widgets/posture_3d_widget.dart';
import 'chart_screen.dart';
import 'history_screen.dart';

enum MonitorSubTab { posture, chart, history }

/// Layar Live Monitor yang dibuka lewat tombol Hero `START MONITORING`.
/// Berisi 3 sub-tab (`Postur 3D`, `Grafik 30s`, `Riwayat`) + panel uji
/// `Simulasi Aktivitas` bawaan di dalam aplikasi khusus saat Mode Simulator aktif.
class LiveMonitorScreen extends StatefulWidget {
  final MonitorSubTab initialTab;
  final VoidCallback onBack;
  final VoidCallback onContactNow;

  const LiveMonitorScreen({
    super.key,
    this.initialTab = MonitorSubTab.posture,
    required this.onBack,
    required this.onContactNow,
  });

  @override
  State<LiveMonitorScreen> createState() => _LiveMonitorScreenState();
}

class _LiveMonitorScreenState extends State<LiveMonitorScreen> {
  late MonitorSubTab _subTab;
  bool _simPanelExpanded = true;

  @override
  void initState() {
    super.initState();
    _subTab = widget.initialTab;
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final live = provider.live;
    final safeCol = AppColors.safe(context);
    final warnCol = AppColors.preAlarm(context);
    final errCol = AppColors.emergency(context);

    final statusColor = switch (live.deviceState) {
      DeviceState.fallAlert || DeviceState.sosManual => errCol,
      DeviceState.preAlarm15s => warnCol,
      DeviceState.cancelled => AppColors.cancelled(context),
      DeviceState.monitoring => safeCol,
    };

    return Column(
      children: [
        // Sub-screen back bar + relative time + status pill
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Row(
            children: [
              _BackSquareButton(onTap: widget.onBack),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Live Monitor',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w800,
                          ),
                    ),
                    Text(
                      'Update: ${provider.lastUpdatedRelativeLabel}',
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                            color: AppColors.textSecondary(context),
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                    ),
                  ],
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: statusColor.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Text(
                  live.deviceState.displayLabel,
                  style: TextStyle(
                    color: statusColor,
                    fontSize: 11.5,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
            ],
          ),
        ),

        // Segmented Sub-Tab Switcher (`Postur 3D | Grafik 30s | Riwayat`)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 2, 16, 10),
          child: Container(
            padding: const EdgeInsets.all(4),
            decoration: BoxDecoration(
              color: AppColors.surfaceAlt(context),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: AppColors.border(context)),
            ),
            child: Row(
              children: [
                _SubTabPill(
                  label: 'Postur 3D',
                  selected: _subTab == MonitorSubTab.posture,
                  onTap: () => setState(() => _subTab = MonitorSubTab.posture),
                ),
                _SubTabPill(
                  label: 'Grafik 30s',
                  selected: _subTab == MonitorSubTab.chart,
                  onTap: () => setState(() => _subTab = MonitorSubTab.chart),
                ),
                _SubTabPill(
                  label: 'Riwayat',
                  selected: _subTab == MonitorSubTab.history,
                  onTap: () => setState(() => _subTab = MonitorSubTab.history),
                ),
              ],
            ),
          ),
        ),

        // Built-in Simulator Activity Card (KHUSUS Mode Simulator, otomatis hilang di LIVE/USB)
        if (provider.useSimulator && _subTab != MonitorSubTab.history)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: _InAppSimulatorCard(
              active: provider.simulatorActivity,
              expanded: _simPanelExpanded,
              onToggleExpand: () =>
                  setState(() => _simPanelExpanded = !_simPanelExpanded),
              onSelectActivity: (act) =>
                  context.read<LansiaProvider>().setSimulatorActivity(act),
            ),
          ),

        // Body per Sub-Tab — IndexedStack menjaga WebView 3D tetap aktif tanpa reload
        Expanded(
          child: IndexedStack(
            index: _subTab.index,
            children: [
              _PostureMonitorBody(onContactNow: widget.onContactNow),
              const ChartScreen(),
              const HistoryScreen(),
            ],
          ),
        ),
      ],
    );
  }
}

class _PostureMonitorBody extends StatelessWidget {
  final VoidCallback onContactNow;

  const _PostureMonitorBody({required this.onContactNow});

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final live = provider.live;
    final safeCol = AppColors.safe(context);
    final warnCol = AppColors.preAlarm(context);
    final errCol = AppColors.emergency(context);

    final (Color color, IconData icon, String desc) = switch (live.deviceState) {
      DeviceState.fallAlert => (
          errCol,
          Icons.warning_amber_rounded,
          'DARURAT! Jatuh terkonfirmasi pada perangkat wearable.',
        ),
      DeviceState.sosManual => (
          errCol,
          Icons.sos_rounded,
          'DARURAT! Tombol SOS manual ditekan oleh lansia.',
        ),
      DeviceState.preAlarm15s => (
          warnCol,
          Icons.timer_rounded,
          'Potensi jatuh terdeteksi! Hitung mundur berjalan sebelum alarm penuh.',
        ),
      DeviceState.cancelled => (
          AppColors.cancelled(context),
          Icons.cancel_outlined,
          'Peringatan dibatalkan langsung oleh lansia pada alat.',
        ),
      DeviceState.monitoring => (
          safeCol,
          Icons.verified_user_rounded,
          'Aktivitas normal. Sensor BNO055 memantau secara aktif.',
        ),
    };

    final ackBusy =
        provider.feedbackFor(CommandType.ackResetAlert)?.inProgress ?? false;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      children: [
        // Status Ringkas + Hitung Mundur
        Card(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(18),
            side: BorderSide(
              color: live.deviceState.isAlertActive
                  ? color
                  : AppColors.border(context),
              width: live.deviceState.isAlertActive ? 1.8 : 1,
            ),
          ),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        color: color.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Icon(icon, color: color, size: 24),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            live.deviceState.displayLabel,
                            style: Theme.of(context)
                                .textTheme
                                .titleMedium
                                ?.copyWith(
                                  color: color,
                                  fontWeight: FontWeight.w900,
                                ),
                          ),
                          Text(
                            desc,
                            style:
                                Theme.of(context).textTheme.bodySmall?.copyWith(
                                      color: AppColors.textSecondary(context),
                                    ),
                          ),
                        ],
                      ),
                    ),
                    if (live.deviceState == DeviceState.preAlarm15s)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: warnCol,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text(
                          '${live.countdownRemS}s',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 22,
                            fontWeight: FontWeight.w900,
                            fontFeatures: [FontFeature.tabularFigures()],
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    _MiniMetricChip(label: 'Acc ${live.accG.toStringAsFixed(2)} g'),
                    _MiniMetricChip(
                      label: 'Lin ${live.linearAccG.toStringAsFixed(2)} g',
                    ),
                    _MiniMetricChip(label: 'Seq #${live.seq}'),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),

        // 1 Instance Tunggal Three.js Web 3D Digital Twin (Offline WebView + 2D Switch)
        Posture3DCard(
          telemetry: live,
          tiltThresholdDeg: provider.thresholds.tiltThresholdDeg,
          accThresholdG: provider.thresholds.accThresholdG,
          countdownSec: provider.thresholds.countdownSec,
          connectionStatus: provider.connectionStatus,
        ),
        const SizedBox(height: 12),

        // Aksi Cepat langsung dari Live Monitor (ACK & Hubungi Lansia Tel/WA/TG)
        Row(
          children: [
            Expanded(
              child: FilledButton.icon(
                onPressed: ackBusy
                    ? null
                    : () async {
                        final ack = await context
                            .read<LansiaProvider>()
                            .sendAckResetAlert();
                        if (!context.mounted) return;
                        ScaffoldMessenger.of(context)
                          ..hideCurrentSnackBar()
                          ..showSnackBar(
                            SnackBar(
                              content: Text(
                                ack.status.isSuccess
                                    ? 'ACK_RESET_ALERT terkonfirmasi ESP32.'
                                    : 'ACK status: ${ack.status.wireValue}',
                              ),
                              backgroundColor: ack.status.isSuccess
                                  ? AppColors.safe(context)
                                  : AppColors.preAlarm(context),
                            ),
                          );
                      },
                style: FilledButton.styleFrom(
                  minimumSize: const Size(0, 50),
                  backgroundColor: live.deviceState.isAlertActive
                      ? errCol
                      : AppColors.textPrimary(context),
                  foregroundColor: Colors.white,
                ),
                icon: const Icon(Icons.notifications_off_rounded, size: 20),
                label: Text(ackBusy ? 'Mengirim...' : 'ACK Alarm'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: FilledButton.icon(
                onPressed: onContactNow,
                style: FilledButton.styleFrom(
                  minimumSize: const Size(0, 50),
                  backgroundColor: safeCol,
                  foregroundColor: Colors.white,
                ),
                icon: const Icon(Icons.call_rounded, size: 20),
                label: const Text('Hubungi Lansia'),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),

        // Hardware Grid 2x2 (Baterai, Wi-Fi RSSI, BNO055 S/G/A/M, EEPROM Offline)
        HardwareStatusGrid(telemetry: live),
      ],
    );
  }
}

class _InAppSimulatorCard extends StatelessWidget {
  final SimulatorActivity active;
  final bool expanded;
  final VoidCallback onToggleExpand;
  final ValueChanged<SimulatorActivity> onSelectActivity;

  const _InAppSimulatorCard({
    required this.active,
    required this.expanded,
    required this.onToggleExpand,
    required this.onSelectActivity,
  });

  @override
  Widget build(BuildContext context) {
    final warnCol = AppColors.preAlarm(context);
    final errCol = AppColors.emergency(context);
    final safeCol = AppColors.safe(context);

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: warnCol.withValues(alpha: 0.09),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: warnCol.withValues(alpha: 0.42)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.science_rounded, size: 18, color: warnCol),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  'Simulasi Aktivitas · ${active.displayLabel}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: warnCol,
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              TextButton(
                onPressed: onToggleExpand,
                style: TextButton.styleFrom(
                  minimumSize: const Size(48, 36),
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  foregroundColor: warnCol,
                ),
                child: Text(
                  expanded ? 'Tutup' : 'Buka',
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          if (expanded) ...[
            const SizedBox(height: 8),
            GridView.count(
              crossAxisCount: 4,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              crossAxisSpacing: 6,
              mainAxisSpacing: 6,
              childAspectRatio: 1.55,
              children: SimulatorActivity.values.map((act) {
                final isSelected = active == act;
                final Color? solidBg = switch (act) {
                  SimulatorActivity.fallFront => warnCol,
                  SimulatorActivity.fallSide => const Color(0xFFB45309),
                  SimulatorActivity.sos => errCol,
                  _ => null,
                };
                final bg = solidBg ??
                    (isSelected
                        ? safeCol.withValues(alpha: 0.16)
                        : AppColors.surface(context));
                final fg = solidBg != null
                    ? Colors.white
                    : (isSelected ? safeCol : AppColors.textPrimary(context));

                return Material(
                  color: bg,
                  borderRadius: BorderRadius.circular(10),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(10),
                    onTap: () => onSelectActivity(act),
                    child: Container(
                      alignment: Alignment.center,
                      padding: const EdgeInsets.symmetric(horizontal: 4),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(
                          color: isSelected
                              ? (solidBg != null
                                  ? AppColors.textPrimary(context)
                                  : safeCol)
                              : (solidBg ?? AppColors.border(context)),
                          width: isSelected ? 1.8 : 1,
                        ),
                      ),
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          act.shortLabel,
                          style: TextStyle(
                            color: fg,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ),
                  ),
                );
              }).toList(),
            ),
          ],
        ],
      ),
    );
  }
}

class _SubTabPill extends StatelessWidget {
  final String label;
  final bool selected;
  final VoidCallback onTap;

  const _SubTabPill({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final safeCol = AppColors.safe(context);
    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 40),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: selected ? safeCol : Colors.transparent,
            borderRadius: BorderRadius.circular(10),
          ),
          child: Text(
            label,
            style: TextStyle(
              color: selected ? Colors.white : AppColors.textSecondary(context),
              fontSize: 12.5,
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
      ),
    );
  }
}

class _MiniMetricChip extends StatelessWidget {
  final String label;

  const _MiniMetricChip({required this.label});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt(context),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 11.5,
          fontWeight: FontWeight.w700,
          color: AppColors.textPrimary(context),
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );
  }
}

class _BackSquareButton extends StatelessWidget {
  final VoidCallback onTap;

  const _BackSquareButton({required this.onTap});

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
