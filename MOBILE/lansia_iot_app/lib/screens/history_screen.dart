import 'package:material_ui/material_ui.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/history_event_model.dart';
import '../models/telemetry_model.dart';
import '../providers/lansia_provider.dart';
import '../theme/app_theme.dart';

enum _HistoryFilter {
  all('Semua'),
  emergency('Jatuh / SOS'),
  offlineSync('Offline Sync EEPROM');

  final String label;
  const _HistoryFilter(this.label);
}

/// Tab 4: Riwayat (Log Kejadian kronologis dari `/devices/{deviceId}/history`).
class HistoryScreen extends StatefulWidget {
  const HistoryScreen({super.key});

  @override
  State<HistoryScreen> createState() => _HistoryScreenState();
}

class _HistoryScreenState extends State<HistoryScreen> {
  _HistoryFilter _selectedFilter = _HistoryFilter.all;

  @override
  Widget build(BuildContext context) {
    final history = context.select<LansiaProvider, List<HistoryEvent>>(
      (p) => p.history,
    );

    final emergencyCount = history.where((e) => e.isEmergencyEvent).length;
    final offlineCount = history.where((e) => e.offlineSync).length;

    final filtered = switch (_selectedFilter) {
      _HistoryFilter.all => history,
      _HistoryFilter.emergency =>
        history.where((e) => e.isEmergencyEvent).toList(),
      _HistoryFilter.offlineSync =>
        history.where((e) => e.offlineSync).toList(),
    };

    return Column(
      children: [
        // Bar filter chip ergonomis
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Row(
            children: [
              _buildChip(
                context,
                filter: _HistoryFilter.all,
                count: history.length,
              ),
              const SizedBox(width: 8),
              _buildChip(
                context,
                filter: _HistoryFilter.emergency,
                count: emergencyCount,
              ),
              const SizedBox(width: 8),
              _buildChip(
                context,
                filter: _HistoryFilter.offlineSync,
                count: offlineCount,
              ),
            ],
          ),
        ),
        Expanded(
          child: filtered.isEmpty
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.history_toggle_off_rounded,
                          size: 48,
                          color: AppColors.textSecondary(context),
                        ),
                        const SizedBox(height: 12),
                        Text(
                          'Belum ada catatan kejadian',
                          style: Theme.of(context)
                              .textTheme
                              .titleMedium
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Log insiden jatuh, SOS, pembatalan, dan hasil flush EEPROM akan muncul otomatis di sini.',
                          textAlign: TextAlign.center,
                          style: Theme.of(context)
                              .textTheme
                              .bodySmall
                              ?.copyWith(
                                color: AppColors.textSecondary(context),
                              ),
                        ),
                      ],
                    ),
                  ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 6, 16, 24),
                  itemCount: filtered.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 10),
                  itemBuilder: (context, index) {
                    final event = filtered[index];
                    return _HistoryEventCard(
                      key: ValueKey(event.id),
                      event: event,
                    );
                  },
                ),
        ),
      ],
    );
  }

  Widget _buildChip(
    BuildContext context, {
    required _HistoryFilter filter,
    required int count,
  }) {
    final selected = _selectedFilter == filter;
    return FilterChip(
      selected: selected,
      label: Text(
        '${filter.label} ($count)',
        style: const TextStyle(
          fontWeight: FontWeight.w600,
          fontFeatures: [FontFeature.tabularFigures()],
        ),
      ),
      onSelected: (_) => setState(() => _selectedFilter = filter),
    );
  }
}

class _HistoryEventCard extends StatelessWidget {
  final HistoryEvent event;

  const _HistoryEventCard({super.key, required this.event});

  @override
  Widget build(BuildContext context) {
    final (Color badgeColor, IconData icon) = switch (event.deviceState) {
      DeviceState.fallAlert => (
          AppColors.emergency(context),
          Icons.warning_amber_rounded,
        ),
      DeviceState.sosManual => (
          AppColors.emergency(context),
          Icons.sos_rounded,
        ),
      DeviceState.preAlarm15s => (
          AppColors.preAlarm(context),
          Icons.timer_rounded,
        ),
      DeviceState.cancelled => (
          AppColors.cancelled(context),
          Icons.cancel_outlined,
        ),
      DeviceState.monitoring => (
          AppColors.safe(context),
          Icons.verified_user_rounded,
        ),
    };

    final timeStr = event.tsMs > 0
        ? DateFormat('dd MMM yyyy, HH:mm:ss')
            .format(DateTime.fromMillisecondsSinceEpoch(event.tsMs))
        : '-';

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(
                    color: badgeColor.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(icon, size: 15, color: badgeColor),
                      const SizedBox(width: 6),
                      Text(
                        event.deviceState.displayLabel,
                        style: TextStyle(
                          color: badgeColor,
                          fontWeight: FontWeight.w800,
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                if (event.offlineSync)
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                    decoration: BoxDecoration(
                      color: AppColors.preAlarm(context).withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(
                        color: AppColors.preAlarm(context).withValues(alpha: 0.4),
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.memory_rounded,
                          size: 13,
                          color: AppColors.preAlarm(context),
                        ),
                        const SizedBox(width: 4),
                        Text(
                          'Offline Sync',
                          style: TextStyle(
                            color: AppColors.preAlarm(context),
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ),
                const Spacer(),
                Text(
                  '#${event.seq}',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Text(
              '$timeStr WIB',
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 12,
              runSpacing: 6,
              children: [
                _EventStat(
                  label: 'Peak Acc',
                  value: '${event.peakAccG.toStringAsFixed(2)} g',
                ),
                _EventStat(
                  label: 'Kemiringan',
                  value: '${event.tiltDeg.toStringAsFixed(1)}°',
                ),
                _EventStat(
                  label: 'Baterai',
                  value: '${event.battPct}%',
                ),
                _EventStat(
                  label: 'RSSI',
                  value: '${event.wifiRssi} dBm',
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _EventStat extends StatelessWidget {
  final String label;
  final String value;

  const _EventStat({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          '$label: ',
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: AppColors.textSecondary(context),
              ),
        ),
        Text(
          value,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontWeight: FontWeight.w700,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
        ),
      ],
    );
  }
}
