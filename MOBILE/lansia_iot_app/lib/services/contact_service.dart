import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../models/telemetry_model.dart';
import '../theme/app_theme.dart';

/// Preferensi saluran komunikasi darurat caregiver.
enum EmergencyContactChannel {
  ask('ask', 'Pilih Saat Diklik (Tel / WA / TG)'),
  whatsapp('whatsapp', 'Langsung WhatsApp (wa.me)'),
  telegram('telegram', 'Langsung Telegram (t.me)'),
  phone('phone', 'Langsung Telepon Seluler (tel:)');

  final String wireValue;
  final String displayLabel;

  const EmergencyContactChannel(this.wireValue, this.displayLabel);

  static EmergencyContactChannel fromWire(String? raw) {
    return switch (raw?.trim().toLowerCase()) {
      'whatsapp' => EmergencyContactChannel.whatsapp,
      'telegram' => EmergencyContactChannel.telegram,
      'phone' => EmergencyContactChannel.phone,
      _ => EmergencyContactChannel.ask,
    };
  }
}

/// Utilitas panggilan & pesan darurat lintas saluran (Telepon, WhatsApp, Telegram)
/// lengkap dengan normalisasi nomor Indonesia (`08... -> 628...`) dan fallback aman.
class ContactService {
  const ContactService._();

  static String normalizeIndonesianPhone(String raw) {
    final digits = raw.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) return '';
    if (digits.startsWith('0')) return '62${digits.substring(1)}';
    return digits;
  }

  static String buildEmergencyMessage({
    required String deviceId,
    required LiveTelemetry live,
  }) {
    final timeStr = live.tsMs > 0
        ? DateFormat('HH:mm:ss')
            .format(DateTime.fromMillisecondsSinceEpoch(live.tsMs))
        : DateFormat('HH:mm:ss').format(DateTime.now());
    return '[LanSia IoT] Status ${live.deviceState.displayLabel} pada $deviceId ($timeStr WIB) — '
        'Acc ${live.accG.toStringAsFixed(2)}g, Miring ${live.tiltDeg.toStringAsFixed(1)}°, '
        'Baterai ${live.battPct}%. Mohon segera cek kondisi lansia.';
  }

  static Future<void> contactNow(
    BuildContext context, {
    required EmergencyContactChannel preferredChannel,
    required String emergencyPhone,
    required String telegramHandle,
    required String deviceId,
    required LiveTelemetry live,
  }) async {
    if (preferredChannel == EmergencyContactChannel.ask) {
      await showContactChannelSheet(
        context,
        emergencyPhone: emergencyPhone,
        telegramHandle: telegramHandle,
        deviceId: deviceId,
        live: live,
      );
      return;
    }

    await launchChannel(
      context,
      channel: preferredChannel,
      emergencyPhone: emergencyPhone,
      telegramHandle: telegramHandle,
      deviceId: deviceId,
      live: live,
    );
  }

  static Future<void> showContactChannelSheet(
    BuildContext context, {
    required String emergencyPhone,
    required String telegramHandle,
    required String deviceId,
    required LiveTelemetry live,
  }) async {
    await showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      backgroundColor: AppColors.surface(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheetCtx) {
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Hubungi Lansia / Keluarga',
                  style: Theme.of(sheetCtx).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                ),
                const SizedBox(height: 4),
                Text(
                  'Pilih saluran komunikasi tercepat. WA & Telegram membuka chat tujuan (lalu ketuk ikon telepon di kanan atas).',
                  style: Theme.of(sheetCtx).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(sheetCtx),
                      ),
                ),
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () {
                      Navigator.pop(sheetCtx);
                      launchChannel(
                        context,
                        channel: EmergencyContactChannel.phone,
                        emergencyPhone: emergencyPhone,
                        telegramHandle: telegramHandle,
                        deviceId: deviceId,
                        live: live,
                      );
                    },
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 52),
                      backgroundColor: AppColors.safe(sheetCtx),
                    ),
                    icon: const Icon(Icons.call_rounded),
                    label: Text(
                      emergencyPhone.isNotEmpty
                          ? 'Telepon Seluler ($emergencyPhone)'
                          : 'Telepon Seluler Langsung',
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () {
                      Navigator.pop(sheetCtx);
                      launchChannel(
                        context,
                        channel: EmergencyContactChannel.whatsapp,
                        emergencyPhone: emergencyPhone,
                        telegramHandle: telegramHandle,
                        deviceId: deviceId,
                        live: live,
                      );
                    },
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 52),
                      backgroundColor: const Color(0xFF16A34A),
                    ),
                    icon: const Icon(Icons.chat_rounded),
                    label: const Text('WhatsApp (Chat + Pesan Darurat)'),
                  ),
                ),
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () {
                      Navigator.pop(sheetCtx);
                      launchChannel(
                        context,
                        channel: EmergencyContactChannel.telegram,
                        emergencyPhone: emergencyPhone,
                        telegramHandle: telegramHandle,
                        deviceId: deviceId,
                        live: live,
                      );
                    },
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 52),
                      backgroundColor: const Color(0xFF0284C7),
                    ),
                    icon: const Icon(Icons.send_rounded),
                    label: Text(
                      telegramHandle.isNotEmpty
                          ? 'Telegram ($telegramHandle)'
                          : 'Telegram (Chat / Call)',
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  static Future<void> launchChannel(
    BuildContext context, {
    required EmergencyContactChannel channel,
    required String emergencyPhone,
    required String telegramHandle,
    required String deviceId,
    required LiveTelemetry live,
  }) async {
    final cleanPhone = emergencyPhone.trim();
    final waNum = normalizeIndonesianPhone(cleanPhone);

    if (channel == EmergencyContactChannel.whatsapp) {
      if (waNum.isEmpty) {
        _showSnack(context, 'Nomor WhatsApp belum diatur di Settings.', isError: true);
        return;
      }
      final msg = buildEmergencyMessage(deviceId: deviceId, live: live);
      final waUri = Uri.https('wa.me', '/$waNum', {'text': msg});
      final ok = await launchUrl(waUri, mode: LaunchMode.externalApplication);
      if (!context.mounted) return;
      if (!ok) {
        // Fallback otomatis ke telepon biasa bila WA tidak terpasang.
        await _launchDialer(context, cleanPhone);
      }
      return;
    }

    if (channel == EmergencyContactChannel.telegram) {
      final cleanTg = telegramHandle.trim().replaceFirst(RegExp(r'^@'), '');
      final target = cleanTg.isNotEmpty
          ? cleanTg
          : (waNum.isNotEmpty ? '+$waNum' : '');
      if (target.isEmpty) {
        _showSnack(
          context,
          'Username Telegram atau nomor telepon belum diatur di Settings.',
          isError: true,
        );
        return;
      }
      final tgUri = Uri.https('t.me', '/$target');
      final ok = await launchUrl(tgUri, mode: LaunchMode.externalApplication);
      if (!context.mounted) return;
      if (!ok && cleanPhone.isNotEmpty) {
        await _launchDialer(context, cleanPhone);
      } else if (!ok) {
        _showSnack(context, 'Gagal membuka aplikasi Telegram.', isError: true);
      }
      return;
    }

    await _launchDialer(context, cleanPhone);
  }

  static Future<void> _launchDialer(BuildContext context, String phone) async {
    if (phone.isEmpty) {
      _showSnack(
        context,
        'Nomor telepon darurat belum diisi. Atur di menu Settings.',
        isError: true,
      );
      return;
    }
    final uri = Uri(scheme: 'tel', path: phone);
    final launched = await launchUrl(uri);
    if (!context.mounted) return;
    if (!launched) {
      _showSnack(
        context,
        'Gagal membuka aplikasi telepon untuk $phone.',
        isError: true,
      );
    }
  }

  static void _showSnack(BuildContext context, String text, {bool isError = false}) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(text),
          backgroundColor:
              isError ? AppColors.preAlarm(context) : AppColors.safe(context),
        ),
      );
  }
}
