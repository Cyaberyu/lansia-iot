import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../models/telemetry_model.dart';
import '../providers/lansia_provider.dart';
import '../services/usb_serial_service.dart';
import '../theme/app_theme.dart';
import 'wearable_hero_painter.dart';

/// Header persisten bergaya hardware companion (Logo + LANSIA IOT + RX/TX Hz
/// di kiri, tombol aksi `CONNECT / SIMULATOR / LIVE / USB-OTG` + status dot di kanan).
class CompanionHeader extends StatelessWidget {
  const CompanionHeader({super.key});

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final conn = provider.connectionStatus;
    final safeCol = AppColors.safe(context);
    final warnCol = AppColors.preAlarm(context);
    final errCol = AppColors.emergency(context);

    final (Color statusCol, String statusText) = switch (conn) {
      ConnectionStatus.online => (safeCol, 'Connected'),
      ConnectionStatus.stale => (warnCol, 'Stale'),
      ConnectionStatus.offline => (errCol, 'Disconnected'),
    };

    final buttonColor = conn == ConnectionStatus.offline
        ? errCol
        : (provider.connectionMode == AppConnectionMode.usbSerial
            ? const Color(0xFF0284C7)
            : safeCol);

    final buttonLabel = conn == ConnectionStatus.offline
        ? 'CONNECT'
        : provider.connectionMode.pillLabel;

    final rxText = provider.rxHz > 0
        ? 'RX ${provider.rxHz.toStringAsFixed(provider.rxHz >= 1 ? 0 : 1)} Hz'
        : 'RX 0 Hz';
    final txText = provider.txHz > 0
        ? 'TX ${provider.txHz.toStringAsFixed(0)} Hz'
        : 'TX 0 Hz';

    return Material(
      color: AppColors.surface(context),
      child: Container(
        decoration: BoxDecoration(
          border: Border(
            bottom: BorderSide(color: AppColors.border(context), width: 1),
          ),
        ),
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
            child: Row(
              children: [
                // Brand emblem + title + RX/TX telemetry rate
                Expanded(
                  child: Row(
                    children: [
                      Container(
                        width: 44,
                        height: 44,
                        decoration: BoxDecoration(
                          color: safeCol.withValues(alpha: 0.10),
                          borderRadius: BorderRadius.circular(13),
                          border: Border.all(
                            color: safeCol.withValues(alpha: 0.28),
                          ),
                        ),
                        padding: const EdgeInsets.all(2),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(11),
                          child: Image.asset(
                            'assets/images/app_logo.png',
                            fit: BoxFit.cover,
                            semanticLabel: 'Logo LanSia IoT',
                            errorBuilder: (_, _, _) => Padding(
                              padding: const EdgeInsets.all(5),
                              child: CustomPaint(
                                painter: LansiaBrandLogoPainter(
                                  inkColor: AppColors.textPrimary(context),
                                  accentColor: safeCol,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              'LANSIA IOT',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context)
                                  .textTheme
                                  .titleMedium
                                  ?.copyWith(
                                    fontWeight: FontWeight.w900,
                                    letterSpacing: -0.2,
                                    height: 1.1,
                                  ),
                            ),
                            Text(
                              'Caregiver Companion · ${provider.deviceId}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context)
                                  .textTheme
                                  .bodySmall
                                  ?.copyWith(
                                    color: AppColors.textSecondary(context),
                                    fontSize: 11.5,
                                  ),
                            ),
                            const SizedBox(height: 3),
                            Wrap(
                              spacing: 10,
                              runSpacing: 2,
                              children: [
                                _RateDot(
                                  active: provider.rxHz > 0,
                                  activeColor: safeCol,
                                  label: rxText,
                                ),
                                _RateDot(
                                  active: provider.txHz > 0,
                                  activeColor: safeCol,
                                  label: txText,
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                // Right CONNECT / MODE button + status dot
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Semantics(
                      button: true,
                      label:
                          'Pilih koneksi perangkat, saat ini ${provider.connectionMode.fullLabel}',
                      child: FilledButton(
                        onPressed: () => _showConnectionSheet(context),
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(104, 42),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 8,
                          ),
                          backgroundColor: buttonColor,
                          foregroundColor: Colors.white,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        child: Text(
                          buttonLabel,
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w900,
                            letterSpacing: 0.4,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 4),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 7,
                          height: 7,
                          decoration: BoxDecoration(
                            color: statusCol,
                            shape: BoxShape.circle,
                          ),
                        ),
                        const SizedBox(width: 5),
                        Text(
                          statusText,
                          style: TextStyle(
                            color: statusCol,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _showConnectionSheet(BuildContext context) async {
    final provider = context.read<LansiaProvider>();
    final usbDevices = await provider.listUsbDevices();
    if (!context.mounted) return;

    await showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      backgroundColor: AppColors.surface(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheetCtx) {
        return _ConnectionPickerSheet(usbDevices: usbDevices);
      },
    );
  }
}

class _RateDot extends StatelessWidget {
  final bool active;
  final Color activeColor;
  final String label;

  const _RateDot({
    required this.active,
    required this.activeColor,
    required this.label,
  });

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 7,
          height: 7,
          decoration: BoxDecoration(
            color: active ? activeColor : AppColors.textSecondary(context).withValues(alpha: 0.4),
            shape: BoxShape.circle,
          ),
        ),
        const SizedBox(width: 4),
        Text(
          label,
          style: TextStyle(
            fontSize: 11,
            fontWeight: FontWeight.w600,
            color: AppColors.textSecondary(context),
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}

class _ConnectionPickerSheet extends StatefulWidget {
  final List<UsbDeviceInfo> usbDevices;

  const _ConnectionPickerSheet({required this.usbDevices});

  @override
  State<_ConnectionPickerSheet> createState() => _ConnectionPickerSheetState();
}

class _ConnectionPickerSheetState extends State<_ConnectionPickerSheet> {
  late List<UsbDeviceInfo> _devices;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _devices = widget.usbDevices;
  }

  Future<void> _refreshUsb() async {
    setState(() => _busy = true);
    final list = await context.read<LansiaProvider>().listUsbDevices();
    if (!mounted) return;
    setState(() {
      _devices = list;
      _busy = false;
    });
  }

  Future<void> _selectMode(AppConnectionMode mode, {int usbDeviceId = -1}) async {
    setState(() => _busy = true);
    final provider = context.read<LansiaProvider>();
    final String? msg;
    if (mode == AppConnectionMode.usbSerial) {
      msg = await provider.connectUsbDevice(deviceId: usbDeviceId);
    } else {
      msg = await provider.setConnectionMode(mode);
    }
    if (!mounted) return;
    setState(() => _busy = false);
    Navigator.of(context).pop();
    if (msg != null && msg.isNotEmpty) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(msg),
            backgroundColor: AppColors.preAlarm(context),
          ),
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final safeCol = AppColors.safe(context);

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'Pilih Koneksi Wearable',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w800,
                          ),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Pindai ulang USB-OTG',
                    onPressed: _busy ? null : _refreshUsb,
                    icon: const Icon(Icons.refresh_rounded),
                  ),
                ],
              ),
              Text(
                'Hubungkan ke ESP32 via Firebase RTDB (Wi-Fi/Hotspot), kabel USB-OTG 115200 baud, atau gunakan Mode Simulator.',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: AppColors.textSecondary(context),
                    ),
              ),
              const SizedBox(height: 14),
              _ConnectionOptionTile(
                icon: Icons.cloud_done_rounded,
                iconColor: safeCol,
                title: 'Live Firebase RTDB (Wi-Fi / Hotspot)',
                subtitle: provider.firebaseAvailable
                    ? 'Device ID: ${provider.deviceId}'
                    : 'Membutuhkan google-services.json',
                selected:
                    provider.connectionMode == AppConnectionMode.firebaseLive,
                onTap: _busy
                    ? null
                    : () => _selectMode(AppConnectionMode.firebaseLive),
              ),
              const SizedBox(height: 10),
              _ConnectionOptionTile(
                icon: Icons.usb_rounded,
                iconColor: const Color(0xFF0284C7),
                title: 'USB-OTG Serial (115200 baud)',
                subtitle: _devices.isEmpty
                    ? 'Colok kabel USB-OTG ke ESP32 lalu ketuk Refresh'
                    : '${_devices.length} perangkat terdeteksi (${_devices.first.chipHint})',
                selected:
                    provider.connectionMode == AppConnectionMode.usbSerial,
                onTap: _busy
                    ? null
                    : () => _selectMode(
                          AppConnectionMode.usbSerial,
                          usbDeviceId:
                              _devices.isNotEmpty ? _devices.first.deviceId : -1,
                        ),
              ),
              if (_devices.length > 1) ...[
                const SizedBox(height: 8),
                ..._devices.map(
                  (d) => Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: OutlinedButton.icon(
                      onPressed: _busy
                          ? null
                          : () => _selectMode(
                                AppConnectionMode.usbSerial,
                                usbDeviceId: d.deviceId,
                              ),
                      icon: const Icon(Icons.developer_board_rounded, size: 18),
                      label: Text('${d.productName} · ${d.chipHint}'),
                    ),
                  ),
                ),
              ],
              const SizedBox(height: 10),
              _ConnectionOptionTile(
                icon: Icons.science_rounded,
                iconColor: AppColors.preAlarm(context),
                title: 'Mode Simulator Lokal',
                subtitle: 'Tanpa alat fisik · panel uji Jalan/Duduk/Jatuh/SOS',
                selected:
                    provider.connectionMode == AppConnectionMode.simulator,
                onTap: _busy
                    ? null
                    : () => _selectMode(AppConnectionMode.simulator),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ConnectionOptionTile extends StatelessWidget {
  final IconData icon;
  final Color iconColor;
  final String title;
  final String subtitle;
  final bool selected;
  final VoidCallback? onTap;

  const _ConnectionOptionTile({
    required this.icon,
    required this.iconColor,
    required this.title,
    required this.subtitle,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final safeCol = AppColors.safe(context);
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: onTap,
      child: Container(
        constraints: const BoxConstraints(minHeight: 62),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: selected ? safeCol.withValues(alpha: 0.10) : Colors.transparent,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: selected ? safeCol : AppColors.border(context),
            width: selected ? 1.8 : 1,
          ),
        ),
        child: Row(
          children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: iconColor.withValues(alpha: 0.14),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, color: iconColor, size: 22),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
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
              color: selected ? safeCol : AppColors.textSecondary(context),
            ),
          ],
        ),
      ),
    );
  }
}
