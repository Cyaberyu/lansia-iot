import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../models/command_model.dart';
import '../providers/lansia_provider.dart';
import '../services/contact_service.dart';
import '../theme/app_theme.dart';

/// Menu 5: Settings (Device ID, Kontak Darurat Telepon/WA/Telegram,
/// Setup Wi-Fi ESP32 via USB-OTG `SET_WIFI`, Diagnostik PING, Log Riwayat, & Tema App).
class SettingsScreen extends StatefulWidget {
  final VoidCallback onBack;
  final VoidCallback onOpenHistory;

  const SettingsScreen({
    super.key,
    required this.onBack,
    required this.onOpenHistory,
  });

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final _deviceIdCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _telegramCtrl = TextEditingController();
  final _wifiSsidCtrl = TextEditingController();
  final _wifiPassCtrl = TextEditingController();

  EmergencyContactChannel _channel = EmergencyContactChannel.ask;
  bool _sendingWifi = false;
  bool _obscurePass = true;
  String _lastSyncedPhone = '';
  String _lastSyncedTelegram = '';
  EmergencyContactChannel _lastSyncedChannel = EmergencyContactChannel.ask;
  int _countdownSec = 15;
  int _lastSyncedCountdown = 15;

  @override
  void initState() {
    super.initState();
    final p = context.read<LansiaProvider>();
    _deviceIdCtrl.text = p.deviceId;
    _phoneCtrl.text = p.emergencyPhone;
    _telegramCtrl.text = p.telegramHandle;
    _channel = p.contactChannel;
    _lastSyncedPhone = p.emergencyPhone;
    _lastSyncedTelegram = p.telegramHandle;
    _lastSyncedChannel = p.contactChannel;
    _countdownSec = p.thresholds.countdownSec.clamp(3, 30);
    _lastSyncedCountdown = _countdownSec;
  }

  @override
  void dispose() {
    _deviceIdCtrl.dispose();
    _phoneCtrl.dispose();
    _telegramCtrl.dispose();
    _wifiSsidCtrl.dispose();
    _wifiPassCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    if (provider.emergencyPhone != _lastSyncedPhone) {
      _lastSyncedPhone = provider.emergencyPhone;
      if (_phoneCtrl.text != provider.emergencyPhone) {
        _phoneCtrl.text = provider.emergencyPhone;
      }
    }
    if (provider.telegramHandle != _lastSyncedTelegram) {
      _lastSyncedTelegram = provider.telegramHandle;
      if (_telegramCtrl.text != provider.telegramHandle) {
        _telegramCtrl.text = provider.telegramHandle;
      }
    }
    if (provider.contactChannel != _lastSyncedChannel) {
      _lastSyncedChannel = provider.contactChannel;
      _channel = provider.contactChannel;
    }
    if (provider.thresholds.countdownSec != _lastSyncedCountdown) {
      _lastSyncedCountdown = provider.thresholds.countdownSec;
      _countdownSec = provider.thresholds.countdownSec.clamp(3, 30);
    }
    final safeCol = AppColors.safe(context);
    final threshBusy =
        provider.feedbackFor(CommandType.setThreshold)?.inProgress ?? false;
    final pingFb = provider.feedbackFor(CommandType.ping);
    final pingBusy = pingFb?.inProgress ?? false;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
      children: [
        // Sub-screen Header
        Row(
          children: [
            _SetBackButton(onTap: widget.onBack),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Settings',
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                  ),
                  Text(
                    'Perangkat · Kontak WA/Telegram · USB Wi-Fi · PING',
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

        // 1. Identitas Wearable & Kontak Darurat (Telepon / WhatsApp / Telegram)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Identitas & Kontak Darurat',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _deviceIdCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Device ID (Firebase RTDB)',
                    hintText: 'wearable_01',
                    prefixIcon: Icon(Icons.watch_rounded),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _phoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Nomor Telepon / WhatsApp',
                    hintText: '081234567890',
                    prefixIcon: Icon(Icons.phone_rounded),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _telegramCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Username Telegram (Opsional)',
                    hintText: '@keluarga_lansia',
                    prefixIcon: Icon(Icons.send_rounded),
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  'Metode Kontak Darurat',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: EmergencyContactChannel.values.map((ch) {
                    return ChoiceChip(
                      selected: _channel == ch,
                      label: Text(
                        switch (ch) {
                          EmergencyContactChannel.ask => 'Pilih Saat Diklik',
                          EmergencyContactChannel.whatsapp => 'WhatsApp',
                          EmergencyContactChannel.telegram => 'Telegram',
                          EmergencyContactChannel.phone => 'Telepon',
                        },
                      ),
                      onSelected: (_) => setState(() => _channel = ch),
                    );
                  }).toList(),
                ),
                const SizedBox(height: 14),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () async {
                      await context.read<LansiaProvider>().saveAppSettings(
                            deviceId: _deviceIdCtrl.text,
                            emergencyPhone: _phoneCtrl.text,
                            telegramHandle: _telegramCtrl.text,
                            contactChannel: _channel,
                          );
                      if (!context.mounted) return;
                      _snack(
                        context,
                        'Identitas wearable & kontak darurat tersimpan.',
                        ok: true,
                      );
                    },
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 50),
                      backgroundColor: safeCol,
                    ),
                    icon: const Icon(Icons.check_rounded),
                    label: const Text('SIMPAN PENGATURAN'),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 1b. Durasi Hitung Mundur Pre-Alarm (3–30 dtk -> EEPROM ESP32)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.timer_rounded,
                        size: 20, color: AppColors.preAlarm(context)),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Durasi Alert Pre-Alarm',
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                      ),
                    ),
                    Text(
                      '$_countdownSec dtk',
                      style: TextStyle(
                        fontWeight: FontWeight.w900,
                        color: safeCol,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  'Atur durasi hitung mundur sebelum alarm jatuh penuh berbunyi (3–30 detik). Tersimpan permanen di EEPROM ESP32.',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                        height: 1.35,
                      ),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [3, 5, 8, 10, 15].map((sec) {
                    return ChoiceChip(
                      selected: _countdownSec == sec,
                      label: Text('$sec dtk'),
                      onSelected: (_) => setState(() => _countdownSec = sec),
                    );
                  }).toList(),
                ),
                Slider(
                  value: _countdownSec.clamp(3, 30).toDouble(),
                  min: 3,
                  max: 30,
                  divisions: 27,
                  label: '$_countdownSec dtk',
                  onChanged: (v) => setState(() => _countdownSec = v.round()),
                ),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: threshBusy
                        ? null
                        : () async {
                            final cur = context.read<LansiaProvider>().thresholds;
                            final ack = await context
                                .read<LansiaProvider>()
                                .sendSetThreshold(
                                  cur.copyWith(countdownSec: _countdownSec),
                                );
                            if (!context.mounted) return;
                            _snack(
                              context,
                              ack.status.isSuccess
                                  ? 'Durasi alert $_countdownSec detik tersimpan di ESP32!'
                                  : 'Gagal ubah durasi (${ack.status.wireValue}).',
                              ok: ack.status.isSuccess,
                            );
                          },
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 48),
                      backgroundColor: safeCol,
                    ),
                    icon: const Icon(Icons.save_rounded),
                    label: Text(
                      threshBusy
                          ? 'Menyimpan ke ESP32...'
                          : 'SIMPAN DURASI ($_countdownSec DETIK)',
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 2. Setup Wi-Fi ESP32 via USB-OTG (`SET_WIFI` -> `serial_bridge.cpp`)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.usb_rounded,
                        size: 20, color: Color(0xFF0284C7)),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Setup Wi-Fi Alat via USB-OTG',
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: (provider.isUsbConnected
                                ? safeCol
                                : AppColors.textSecondary(context))
                            .withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        provider.isUsbConnected ? 'USB Aktif' : 'Belum Colok',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w800,
                          color: provider.isUsbConnected
                              ? safeCol
                              : AppColors.textSecondary(context),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  'Kirim nama Wi-Fi / Hotspot HP langsung ke memori NVS ESP32 lewat kabel USB-OTG (`SET_WIFI`), tanpa mengetik password lewat 5 tombol fisik.',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                        height: 1.35,
                      ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _wifiSsidCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Nama Wi-Fi / Hotspot (SSID)',
                    prefixIcon: Icon(Icons.wifi_rounded),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _wifiPassCtrl,
                  obscureText: _obscurePass,
                  decoration: InputDecoration(
                    labelText: 'Password Wi-Fi',
                    prefixIcon: const Icon(Icons.lock_outline_rounded),
                    suffixIcon: IconButton(
                      tooltip: 'Tampilkan password',
                      onPressed: () =>
                          setState(() => _obscurePass = !_obscurePass),
                      icon: Icon(
                        _obscurePass
                            ? Icons.visibility_rounded
                            : Icons.visibility_off_rounded,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: (!provider.isUsbConnected || _sendingWifi)
                        ? null
                        : () => _sendWifiOverUsb(context),
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(double.infinity, 48),
                      backgroundColor: const Color(0xFF0284C7),
                    ),
                    icon: const Icon(Icons.send_to_mobile_rounded),
                    label: Text(
                      _sendingWifi
                          ? 'Mengirim SET_WIFI ke ESP32...'
                          : (provider.isUsbConnected
                              ? 'KIRIM WI-FI KE ESP32 (USB)'
                              : 'HUBUNGKAN USB-OTG DULU (TOMBOL KANAN ATAS)'),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 3. Diagnostik PING & Riwayat Log
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Diagnostik & Riwayat',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: pingBusy
                            ? null
                            : () async {
                                final ack = await context
                                    .read<LansiaProvider>()
                                    .sendPing();
                                if (!context.mounted) return;
                                final ms = context
                                        .read<LansiaProvider>()
                                        .feedbackFor(CommandType.ping)
                                        ?.latencyMs ??
                                    0;
                                _snack(
                                  context,
                                  ack.status.isSuccess
                                      ? 'ESP32 merespons PING (${ms}ms)!'
                                      : 'PING gagal: ${ack.status.wireValue}',
                                  ok: ack.status.isSuccess,
                                );
                              },
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 50),
                          foregroundColor: safeCol,
                          side: BorderSide(color: safeCol, width: 1.4),
                        ),
                        icon: const Icon(Icons.network_ping_rounded),
                        label: Text(pingBusy ? 'Ping...' : 'Uji PING'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: widget.onOpenHistory,
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 50),
                        ),
                        icon: const Icon(Icons.history_rounded),
                        label: const Text('Log Riwayat'),
                      ),
                    ),
                  ],
                ),
                if (pingFb != null && !pingFb.inProgress && pingFb.ack != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(
                      pingFb.ack!.status.isSuccess
                          ? '✓ PING CONFIRMED (${pingFb.latencyMs ?? 0} ms)'
                          : '✕ PING ${pingFb.ack!.status.wireValue}',
                      style: TextStyle(
                        color: pingFb.ack!.status.isSuccess
                            ? safeCol
                            : AppColors.emergency(context),
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 4. Suara Sirene & Tema Tampilan Aplikasi
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Alarm & Tampilan Aplikasi',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: 6),
                SwitchListTile.adaptive(
                  contentPadding: EdgeInsets.zero,
                  title: const Text(
                    'Bisukan Sirene Darurat (Mute)',
                    style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    provider.alarmMuted
                        ? 'Sirene HP dibisukan (overlay merah darurat tetap muncul).'
                        : 'Sirene & getar aktif otomatis saat status FALL_ALERT / SOS.',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: AppColors.textSecondary(context),
                        ),
                  ),
                  value: provider.alarmMuted,
                  onChanged: (v) =>
                      context.read<LansiaProvider>().setAlarmMuted(v),
                ),
                const Divider(height: 20),
                Text(
                  'Tema Tampilan',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: AppColors.textSecondary(context),
                        fontWeight: FontWeight.w700,
                      ),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    (ThemeMode.system, 'Ikuti Sistem'),
                    (ThemeMode.light, 'Krem Terang'),
                    (ThemeMode.dark, 'Mode Gelap'),
                  ].map((entry) {
                    return ChoiceChip(
                      selected: provider.appThemeMode == entry.$1,
                      label: Text(entry.$2),
                      onSelected: (_) => context
                          .read<LansiaProvider>()
                          .setAppThemeMode(entry.$1),
                    );
                  }).toList(),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _sendWifiOverUsb(BuildContext context) async {
    setState(() => _sendingWifi = true);
    final err = await context.read<LansiaProvider>().sendUsbWifiProvisioning(
          ssid: _wifiSsidCtrl.text,
          password: _wifiPassCtrl.text,
          deviceId: _deviceIdCtrl.text,
        );
    if (!context.mounted) return;
    setState(() => _sendingWifi = false);
    _snack(
      context,
      err ?? 'WIFI_SAVED! ESP32 menyimpan Wi-Fi ke NVS & mulai menyambung.',
      ok: err == null,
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

class _SetBackButton extends StatelessWidget {
  final VoidCallback onTap;

  const _SetBackButton({required this.onTap});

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
