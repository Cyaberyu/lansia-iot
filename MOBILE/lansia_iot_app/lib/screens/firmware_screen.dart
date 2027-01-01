import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../models/command_model.dart';
import '../models/telemetry_model.dart';
import '../providers/lansia_provider.dart';
import '../theme/app_theme.dart';
import '../widgets/wearable_hero_painter.dart';

/// Menu 3: Firmware Update — bergaya TEL-U BOT (Banner Grid + Wearable +
/// 3 kartu info nyata `VERSI / MODE / IP ALAT` + Panduan/URL + `INSTALL TO WEARABLE`).
class FirmwareScreen extends StatefulWidget {
  final VoidCallback onBack;

  const FirmwareScreen({super.key, required this.onBack});

  @override
  State<FirmwareScreen> createState() => _FirmwareScreenState();
}

class _FirmwareScreenState extends State<FirmwareScreen> {
  final _otaUrlCtrl = TextEditingController();
  bool _localOtaMode = false;

  @override
  void dispose() {
    _otaUrlCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final live = provider.live;
    final online = provider.connectionStatus == ConnectionStatus.online;
    final safeCol = AppColors.safe(context);
    final errCol = AppColors.emergency(context);
    final otaFb = provider.feedbackFor(CommandType.otaUpdate);
    final otaBusy = otaFb?.inProgress ?? false;
    final activeTheme = kWearableThemes[provider.activeThemeId.clamp(0, 4)];

    final bannerGrad = online
        ? const [Color(0xFF10B981), Color(0xFF0F9D58), Color(0xFF0B5D3B)]
        : const [Color(0xFFEF4444), Color(0xFFDC2626), Color(0xFF991B1B)];

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
      children: [
        // Back Button + Title (Exact Screenshot 2)
        Row(
          children: [
            _FwBackButton(onTap: widget.onBack),
            const SizedBox(width: 12),
            Text(
              'Firmware Update',
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
            ),
          ],
        ),
        const SizedBox(height: 16),

        // Grid-Textured Gradient Hero Banner + Wearable + Dashed Version Track
        Container(
          constraints: const BoxConstraints(minHeight: 204),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(24),
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: bannerGrad,
            ),
            boxShadow: [
              BoxShadow(
                color: bannerGrad.first.withValues(alpha: 0.28),
                blurRadius: 18,
                offset: const Offset(0, 8),
              ),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(24),
            child: Stack(
              children: [
                // Subtle architectural grid lines
                Positioned.fill(
                  child: CustomPaint(painter: _BannerGridPainter()),
                ),
                // Floating isometric wearable right side
                Positioned(
                  right: -4,
                  top: 4,
                  bottom: 42,
                  width: 174,
                  child: IgnorePointer(
                    child: CustomPaint(
                      painter: WearableHeroPainter(
                        themeOption: activeTheme,
                        deviceState: live.deviceState,
                        online: online,
                      ),
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'WEARABLE ESP32',
                        style: TextStyle(
                          color: Colors.white70,
                          fontSize: 11,
                          fontWeight: FontWeight.w800,
                          letterSpacing: 1.0,
                        ),
                      ),
                      const SizedBox(height: 4),
                      SizedBox(
                        width: 190,
                        child: Text(
                          online
                              ? '${provider.deviceId}\nSiap Update'
                              : 'Connect a\nwearable',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 21,
                            fontWeight: FontWeight.w900,
                            height: 1.15,
                          ),
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        online
                            ? 'Wi-Fi ${live.wifiRssi} dBm · ${live.hasValidLocalIp ? live.ipAddr : 'IP -'}'
                            : 'Hubungkan via Wi-Fi / Firebase dulu',
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                      const SizedBox(height: 36),
                      // Horizontal dashed version bar (v1.2.0 - - - - OTA)
                      Row(
                        children: [
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 12,
                              vertical: 7,
                            ),
                            decoration: BoxDecoration(
                              color: Colors.white.withValues(alpha: 0.22),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Text(
                              online ? 'v${live.fwVersion}' : '—',
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 12,
                                fontWeight: FontWeight.w900,
                                fontFeatures: [FontFeature.tabularFigures()],
                              ),
                            ),
                          ),
                          Expanded(
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 10),
                              child: CustomPaint(
                                size: const Size(double.infinity, 2),
                                painter: _DashedLinePainter(),
                              ),
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 14,
                              vertical: 7,
                            ),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Text(
                              _localOtaMode ? 'LOCAL OTA' : 'CLOUD OTA',
                              style: TextStyle(
                                color: online ? safeCol : errCol,
                                fontSize: 11.5,
                                fontWeight: FontWeight.w900,
                              ),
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
        const SizedBox(height: 14),

        // 3 Real-Data Info Cards (`VERSI` · `MODE` · `IP ALAT`)
        Row(
          children: [
            Expanded(
              child: _FwStatCard(
                label: 'VERSI',
                value: online ? live.fwVersion : '—',
                accentColor: safeCol,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: InkWell(
                borderRadius: BorderRadius.circular(16),
                onTap: () => setState(() => _localOtaMode = !_localOtaMode),
                child: _FwStatCard(
                  label: 'MODE ⇄',
                  value: _localOtaMode ? 'Local OTA' : 'Cloud OTA',
                ),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _FwStatCard(
                label: 'IP ALAT',
                value: live.hasValidLocalIp ? live.ipAddr : 'Offline',
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),

        // OTA Configuration & Guide Card
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _localOtaMode
                      ? 'LOCAL WEB OTA (SATU WI-FI)'
                      : 'CLOUD HTTPS OTA (VIA FIREBASE)',
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.6,
                    color: AppColors.textSecondary(context),
                  ),
                ),
                const SizedBox(height: 10),
                if (!_localOtaMode) ...[
                  Text(
                    'Tempel tautan HTTPS file firmware `.bin` (misalnya dari GitHub Releases / Firebase Storage). ESP32 akan membalas `OTA_STARTED`, mengunduh firmware via `HTTPUpdate`, lalu restart otomatis.',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: AppColors.textSecondary(context),
                          height: 1.4,
                        ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _otaUrlCtrl,
                    keyboardType: TextInputType.url,
                    decoration: const InputDecoration(
                      labelText: 'Cloud OTA URL (https://.../firmware.bin)',
                      hintText: 'https://github.com/.../firmware.bin',
                      prefixIcon: Icon(Icons.link_rounded),
                    ),
                  ),
                ] else ...[
                  Text(
                    '1. Pastikan HP dan ESP32 berada di jaringan Wi-Fi yang sama.\n'
                    '2. Pada layar ST7789 alat, buka Menu Setting → Update Firmware (OTA Lokal).\n'
                    '3. Tekan tombol di bawah untuk membuka halaman unggah `http://${live.hasValidLocalIp ? live.ipAddr : '192.168.x.x'}/update` di browser HP.',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: AppColors.textSecondary(context),
                          height: 1.45,
                        ),
                  ),
                ],
                if (otaFb != null && !otaFb.inProgress && otaFb.ack != null) ...[
                  const SizedBox(height: 12),
                  _OtaAckBanner(feedback: otaFb),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),

        // Full-Width Bottom CTA (`INSTALL TO WEARABLE`)
        SizedBox(
          width: double.infinity,
          child: FilledButton.icon(
            onPressed: otaBusy
                ? null
                : () => _localOtaMode
                    ? _openLocalOta(context, live)
                    : _confirmCloudOta(context, provider),
            style: FilledButton.styleFrom(
              minimumSize: const Size(double.infinity, 54),
              backgroundColor: online ? safeCol : errCol,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
              ),
            ),
            icon: otaBusy
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                      strokeWidth: 2.2,
                      color: Colors.white,
                    ),
                  )
                : Icon(
                    _localOtaMode
                        ? Icons.open_in_browser_rounded
                        : Icons.system_update_rounded,
                  ),
            label: Text(
              otaBusy
                  ? 'MENGIRIM PERINTAH OTA...'
                  : (_localOtaMode
                      ? 'BUKA LOCAL OTA (${live.hasValidLocalIp ? live.ipAddr : 'IP'})'
                      : 'INSTALL TO WEARABLE'),
              style: const TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w900,
                letterSpacing: 0.4,
              ),
            ),
          ),
        ),
        const SizedBox(height: 10),
        Text(
          'Ketuk kartu MODE di atas untuk beralih cepat antara Cloud HTTPS OTA dan Local Web OTA.',
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: AppColors.textSecondary(context),
              ),
        ),
      ],
    );
  }

  Future<void> _openLocalOta(BuildContext context, LiveTelemetry live) async {
    if (!live.hasValidLocalIp) {
      _snack(
        context,
        'Alamat IP ESP32 belum tersedia. Pastikan alat tersambung ke Wi-Fi.',
        ok: false,
      );
      return;
    }
    final uri = Uri.parse('http://${live.ipAddr}/update');
    final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!context.mounted) return;
    if (!ok) {
      _snack(context, 'Gagal membuka browser untuk $uri', ok: false);
    }
  }

  Future<void> _confirmCloudOta(
    BuildContext context,
    LansiaProvider provider,
  ) async {
    final url = _otaUrlCtrl.text.trim();
    if (!url.startsWith('https://')) {
      _snack(
        context,
        'URL Cloud OTA harus diawali https:// menuju file .bin',
        ok: false,
      );
      return;
    }

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dlgCtx) => AlertDialog(
        title: const Text('Konfirmasi Install Firmware OTA'),
        content: Text(
          'Kirim perintah OTA_UPDATE ke ${provider.deviceId}?\n\n'
          'URL:\n$url\n\n'
          'Wearable akan mengunduh binary lalu restart otomatis (~30 detik).',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dlgCtx, false),
            child: const Text('Batal'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dlgCtx, true),
            child: const Text('Install Sekarang'),
          ),
        ],
      ),
    );

    if (confirmed != true || !context.mounted) return;

    final ack = await context.read<LansiaProvider>().sendCloudOtaUpdate(url);
    if (!context.mounted) return;
    _snack(
      context,
      ack.status.isSuccess
          ? 'Perintah Cloud OTA diterima ESP32 (${ack.status.wireValue})!'
          : 'Cloud OTA gagal: ${ack.errorMsg.isNotEmpty ? ack.errorMsg : ack.status.wireValue}',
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

class _FwStatCard extends StatelessWidget {
  final String label;
  final String value;
  final Color? accentColor;

  const _FwStatCard({
    required this.label,
    required this.value,
    this.accentColor,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      constraints: const BoxConstraints(minHeight: 68),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.border(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.5,
              color: AppColors.textSecondary(context),
            ),
          ),
          const SizedBox(height: 4),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              value,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w900,
                    color: accentColor ?? AppColors.textPrimary(context),
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
            ),
          ),
        ],
      ),
    );
  }
}

class _OtaAckBanner extends StatelessWidget {
  final CommandFeedback feedback;

  const _OtaAckBanner({required this.feedback});

  @override
  Widget build(BuildContext context) {
    final ack = feedback.ack!;
    final ok = ack.status.isSuccess;
    final color = ok ? AppColors.safe(context) : AppColors.emergency(context);
    final ms = feedback.latencyMs != null ? ' (${feedback.latencyMs}ms)' : '';

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.4)),
      ),
      child: Text(
        ok
            ? 'ACK ${ack.status.wireValue}$ms — Proses OTA dimulai di perangkat.'
            : 'Gagal: ${ack.errorMsg.isNotEmpty ? ack.errorMsg : ack.status.wireValue}',
        style: TextStyle(
          color: color,
          fontSize: 12,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}

class _BannerGridPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = Colors.white.withValues(alpha: 0.09)
      ..strokeWidth = 1;
    const step = 22.0;
    for (double x = step; x < size.width; x += step) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), paint);
    }
    for (double y = step; y < size.height; y += step) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), paint);
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _DashedLinePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = Colors.white.withValues(alpha: 0.65)
      ..strokeWidth = 2
      ..strokeCap = StrokeCap.round;
    const dash = 6.0;
    const gap = 5.0;
    double x = 0;
    while (x < size.width) {
      final end = (x + dash).clamp(0.0, size.width);
      canvas.drawLine(Offset(x, 1), Offset(end, 1), paint);
      x += dash + gap;
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _FwBackButton extends StatelessWidget {
  final VoidCallback onTap;

  const _FwBackButton({required this.onTap});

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
