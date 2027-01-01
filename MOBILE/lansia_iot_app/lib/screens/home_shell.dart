import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../models/command_model.dart';
import '../providers/lansia_provider.dart';
import '../services/contact_service.dart';
import '../theme/app_theme.dart';
import '../widgets/companion_header.dart';
import '../widgets/emergency_overlay.dart';
import 'calibration_screen.dart';
import 'control_screen.dart';
import 'firmware_screen.dart';
import 'home_hub_screen.dart';
import 'live_monitor_screen.dart';
import 'settings_screen.dart';
import 'training_ai_screen.dart';

/// Kerangka utama Companion Hub LanSia IoT Caregiver.
/// Menampilkan `CompanionHeader` persisten di atas seluruh halaman, menavigasi
/// antara Home Hub & 6 sub-halaman (`Live Monitor`, `Calibration`, `Control`,
/// `Firmware`, `Training AI`, `Settings`), serta melindungi `EmergencyOverlay`
/// layar penuh dengan `PopScope`.
class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  HubRoute _route = HubRoute.home;
  MonitorSubTab _monitorInitialTab = MonitorSubTab.posture;

  void _goTo(HubRoute route, {MonitorSubTab? monitorTab}) {
    setState(() {
      _route = route;
      if (monitorTab != null) {
        _monitorInitialTab = monitorTab;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<LansiaProvider>();
    final ackBusy =
        provider.feedbackFor(CommandType.ackResetAlert)?.inProgress ?? false;
    final canPopApp = !provider.showEmergencyOverlay && _route == HubRoute.home;

    return PopScope(
      canPop: canPopApp,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        if (provider.showEmergencyOverlay) {
          ScaffoldMessenger.of(context)
            ..hideCurrentSnackBar()
            ..showSnackBar(
              SnackBar(
                content: const Text(
                  'Alarm darurat aktif! Tekan MATIKAN ALARM (ACK) terlebih dahulu.',
                ),
                backgroundColor: AppColors.emergency(context),
              ),
            );
          return;
        }
        if (_route != HubRoute.home) {
          _goTo(HubRoute.home);
        }
      },
      child: Stack(
        children: [
          Scaffold(
            body: Column(
              children: [
                const CompanionHeader(),
                Expanded(
                  child: switch (_route) {
                    HubRoute.home => HomeHubScreen(
                        onNavigate: (r) => _goTo(
                          r,
                          monitorTab: MonitorSubTab.posture,
                        ),
                      ),
                    HubRoute.monitor => LiveMonitorScreen(
                        key: ValueKey(_monitorInitialTab),
                        initialTab: _monitorInitialTab,
                        onBack: () => _goTo(HubRoute.home),
                        onContactNow: () => _openContact(context),
                      ),
                    HubRoute.calibration => CalibrationScreen(
                        onBack: () => _goTo(HubRoute.home),
                      ),
                    HubRoute.control => ControlScreen(
                        onBack: () => _goTo(HubRoute.home),
                        onContactNow: () => _openContact(context),
                      ),
                    HubRoute.firmware => FirmwareScreen(
                        onBack: () => _goTo(HubRoute.home),
                      ),
                    HubRoute.trainingAi => TrainingAiScreen(
                        onBack: () => _goTo(HubRoute.home),
                      ),
                    HubRoute.settings => SettingsScreen(
                        onBack: () => _goTo(HubRoute.home),
                        onOpenHistory: () => _goTo(
                          HubRoute.monitor,
                          monitorTab: MonitorSubTab.history,
                        ),
                      ),
                  },
                ),
              ],
            ),
          ),
          if (provider.showEmergencyOverlay)
            Positioned.fill(
              child: EmergencyOverlay(
                telemetry: provider.live,
                ackInProgress: ackBusy,
                alarmMuted: provider.alarmMuted,
                emergencyPhone: provider.emergencyPhone,
                onToggleMute: () =>
                    context.read<LansiaProvider>().toggleAlarmMuted(),
                onAcknowledge: () async {
                  final ack =
                      await context.read<LansiaProvider>().sendAckResetAlert();
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context)
                    ..hideCurrentSnackBar()
                    ..showSnackBar(
                      SnackBar(
                        content: Text(
                          ack.status.isSuccess
                              ? 'Alarm dimatikan & ACK terkirim ke ESP32.'
                              : 'Alarm lokal dihentikan (${ack.status.wireValue}).',
                        ),
                        backgroundColor: ack.status.isSuccess
                            ? AppColors.safe(context)
                            : AppColors.preAlarm(context),
                      ),
                    );
                },
                onCallNow: () => _openContact(context),
              ),
            ),
        ],
      ),
    );
  }

  Future<void> _openContact(BuildContext context) async {
    final p = context.read<LansiaProvider>();
    await ContactService.contactNow(
      context,
      preferredChannel: p.contactChannel,
      emergencyPhone: p.emergencyPhone,
      telegramHandle: p.telegramHandle,
      deviceId: p.deviceId,
      live: p.live,
    );
  }
}
