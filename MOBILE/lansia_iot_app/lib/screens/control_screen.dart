import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../models/command_model.dart';
import '../providers/lansia_provider.dart';
import '../theme/app_theme.dart';

/// Menu 2: Wearable Control (ACK Reset Alarm, Find-Me Buzzer, Hubungi Lansia
/// Telepon/WA/Telegram, dan 5 Tema Layar ST7789 `SET_THEME 0..4`).
class ControlScreen extends StatelessWidget {
  final VoidCallback onBack;
  final VoidCallback onContactNow;

  const ControlScreen({
    super.key,
    required this.onBack,
    required this.onContactNow,
  });

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final live = provider.live;
    final safeCol = AppColors.safe(context);
    final errCol = AppColors.emergency(context);

    final ackBusy =
        provider.feedbackFor(CommandType.ackResetAlert)?.inProgress ?? false;
    final buzzerBusy =
        provider.feedbackFor(CommandType.findMeBuzzer)?.inProgress ?? false;
    final themeBusy =
        provider.feedbackFor(CommandType.setTheme)?.inProgress ?? false;
    final testModeBusy =
        provider.feedbackFor(CommandType.setTestMode)?.inProgress ?? false;
    final rebootBusy =
        provider.feedbackFor(CommandType.rebootDevice)?.inProgress ?? false;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
      children: [
        // Sub-screen Header
        Row(
          children: [
            _CtrlBackButton(onTap: onBack),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Wearable Control',
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                  ),
                  Text(
                    'Buzzer Find-Me · Reset Alarm · Tema ST7789',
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

        // Quick Actuator & Emergency Actions Card
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Kontrol Perangkat & Darurat',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: ackBusy
                        ? null
                        : () async {
                            final ack = await context
                                .read<LansiaProvider>()
                                .sendAckResetAlert();
                            if (!context.mounted) return;
                            _snack(
                              context,
                              ack.status.isSuccess
                                  ? 'ACK_RESET_ALERT terkonfirmasi ESP32.'
                                  : 'Alarm lokal dimatikan (${ack.status.wireValue}).',
                              ok: ack.status.isSuccess,
                            );
                          },
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 52),
                      backgroundColor: live.deviceState.isAlertActive
                          ? errCol
                          : AppColors.textPrimary(context),
                      foregroundColor: Colors.white,
                    ),
                    icon: const Icon(Icons.notifications_off_rounded),
                    label: Text(
                      ackBusy
                          ? 'Mengirim ACK...'
                          : 'MATIKAN ALARM (ACK_RESET_ALERT)',
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: buzzerBusy
                            ? null
                            : () async {
                                final target = !live.buzzerOn;
                                final ack = await context
                                    .read<LansiaProvider>()
                                    .sendFindMeBuzzer(target: target);
                                if (!context.mounted) return;
                                _snack(
                                  context,
                                  ack.status.isSuccess
                                      ? (target
                                          ? 'Buzzer Find-Me dinyalakan!'
                                          : 'Buzzer perangkat dimatikan.')
                                      : 'Gagal ubah buzzer (${ack.status.wireValue}).',
                                  ok: ack.status.isSuccess,
                                );
                              },
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 50),
                        ),
                        icon: Icon(
                          live.buzzerOn
                              ? Icons.volume_off_rounded
                              : Icons.campaign_rounded,
                        ),
                        label: Text(
                          live.buzzerOn ? 'Stop Buzzer' : 'Bunyikan Alat',
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: onContactNow,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 50),
                          backgroundColor: safeCol,
                        ),
                        icon: const Icon(Icons.call_rounded),
                        label: const Text('Hubungi Lansia'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Text(
                  'Kontak aktif: ${provider.emergencyPhone}'
                  '${provider.telegramHandle.isNotEmpty ? ' · ${provider.telegramHandle}' : ''}'
                  ' (${provider.contactChannel.displayLabel})',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                ),
                const Divider(height: 22),
                // Mode Uji / Maintenance & Restart Wearable (Firmware v1.1.0)
                SwitchListTile.adaptive(
                  contentPadding: EdgeInsets.zero,
                  title: const Text(
                    'Mode Uji / Maintenance (ESP32)',
                    style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    live.testMode
                        ? 'AKTIF — deteksi jatuh lokal ditahan sementara saat pengujian.'
                        : 'Nonaktif — deteksi jatuh aktif penuh.',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: live.testMode
                              ? AppColors.preAlarm(context)
                              : AppColors.textSecondary(context),
                        ),
                  ),
                  value: live.testMode,
                  onChanged: testModeBusy
                      ? null
                      : (next) async {
                          final ack = await context
                              .read<LansiaProvider>()
                              .sendSetTestMode(next);
                          if (!context.mounted) return;
                          _snack(
                            context,
                            ack.status.isSuccess
                                ? (next
                                    ? 'Mode Uji (Maintenance) diaktifkan di ESP32.'
                                    : 'Mode Uji dimatikan — deteksi jatuh aktif.')
                                : 'Gagal ubah Mode Uji (${ack.status.wireValue}).',
                            ok: ack.status.isSuccess,
                          );
                        },
                ),
                const SizedBox(height: 8),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: rebootBusy
                        ? null
                        : () => _confirmReboot(context, provider),
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(double.infinity, 48),
                      foregroundColor: errCol,
                      side: BorderSide(color: errCol.withValues(alpha: 0.6)),
                    ),
                    icon: const Icon(Icons.power_settings_new_rounded),
                    label: Text(
                      rebootBusy
                          ? 'Mengirim Perintah Restart...'
                          : 'RESTART WEARABLE ESP32',
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 5 ST7789 Theme Swatches (`SET_THEME` 0..4)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.palette_rounded, size: 20, color: safeCol),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Tema Layar ST7789 (SET_THEME)',
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                      ),
                    ),
                    if (themeBusy)
                      const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                  ],
                ),
                const SizedBox(height: 12),
                ...kWearableThemes.map((opt) {
                  final selected = provider.activeThemeId == opt.id;
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(14),
                      onTap: themeBusy
                          ? null
                          : () async {
                              final ack = await context
                                  .read<LansiaProvider>()
                                  .sendSetTheme(opt.id);
                              if (!context.mounted) return;
                              _snack(
                                context,
                                ack.status.isSuccess
                                    ? 'Tema "${opt.name}" diterapkan ke ST7789.'
                                    : 'Gagal ganti tema (${ack.status.wireValue}).',
                                ok: ack.status.isSuccess,
                              );
                            },
                      child: Container(
                        constraints: const BoxConstraints(minHeight: 64),
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: selected
                              ? safeCol.withValues(alpha: 0.10)
                              : Colors.transparent,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(
                            color: selected ? safeCol : AppColors.border(context),
                            width: selected ? 1.8 : 1,
                          ),
                        ),
                        child: Row(
                          children: [
                            // Mini ST7789 preview swatch
                            Container(
                              width: 54,
                              height: 44,
                              padding: const EdgeInsets.all(5),
                              decoration: BoxDecoration(
                                color: opt.bg,
                                borderRadius: BorderRadius.circular(10),
                                border: Border.all(
                                  color: Colors.grey.withValues(alpha: 0.35),
                                ),
                              ),
                              child: Column(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  Row(
                                    mainAxisAlignment:
                                        MainAxisAlignment.spaceBetween,
                                    children: [
                                      Icon(opt.icon, size: 12, color: opt.accent),
                                      Container(
                                        width: 14,
                                        height: 4,
                                        decoration: BoxDecoration(
                                          color: opt.text,
                                          borderRadius: BorderRadius.circular(2),
                                        ),
                                      ),
                                    ],
                                  ),
                                  Container(
                                    height: 14,
                                    decoration: BoxDecoration(
                                      color: opt.card,
                                      borderRadius: BorderRadius.circular(4),
                                    ),
                                    alignment: Alignment.center,
                                    child: Container(
                                      width: 24,
                                      height: 4,
                                      decoration: BoxDecoration(
                                        color: opt.accent,
                                        borderRadius: BorderRadius.circular(2),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '${opt.id} — ${opt.name}',
                                    style: Theme.of(context)
                                        .textTheme
                                        .bodyMedium
                                        ?.copyWith(fontWeight: FontWeight.w800),
                                  ),
                                  Text(
                                    opt.subtitle,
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
                            Icon(
                              selected
                                  ? Icons.radio_button_checked_rounded
                                  : Icons.radio_button_off_rounded,
                              color: selected
                                  ? safeCol
                                  : AppColors.textSecondary(context),
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                }),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _confirmReboot(
    BuildContext context,
    LansiaProvider provider,
  ) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dlgCtx) => AlertDialog(
        title: const Text('Restart Wearable ESP32?'),
        content: Text(
          'Perangkat ${provider.deviceId} akan dimulai ulang (reboot) dan kembali online dalam ~5 detik.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dlgCtx, false),
            child: const Text('Batal'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dlgCtx, true),
            child: const Text('Restart Sekarang'),
          ),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) return;

    final ack = await context.read<LansiaProvider>().sendRebootDevice();
    if (!context.mounted) return;
    _snack(
      context,
      ack.status.isSuccess
          ? 'Perintah restart diterima ESP32!'
          : 'Gagal restart (${ack.status.wireValue}).',
      ok: ack.status.isSuccess,
    );
  }

  void _snack(BuildContext context, String msg, {required bool ok}) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(msg),
          backgroundColor:
              ok ? AppColors.safe(context) : AppColors.emergency(context),
        ),
      );
  }
}

class _CtrlBackButton extends StatelessWidget {
  final VoidCallback onTap;

  const _CtrlBackButton({required this.onTap});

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
