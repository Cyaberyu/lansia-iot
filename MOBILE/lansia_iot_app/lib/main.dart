import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import 'providers/lansia_provider.dart';
import 'screens/home_shell.dart';
import 'theme/app_theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  bool firebaseAvailable = false;
  String? firebaseInitError;

  try {
    await Firebase.initializeApp();
    firebaseAvailable = Firebase.apps.isNotEmpty;
  } catch (e) {
    firebaseAvailable = false;
    firebaseInitError = e.toString();
    if (kDebugMode) {
      debugPrint(
        '[LanSia] Firebase belum dikonfigurasi (otomatis masuk Mode Simulator): $e',
      );
    }
  }

  runApp(
    LansiaCaregiverApp(
      firebaseAvailable: firebaseAvailable,
      firebaseInitError: firebaseInitError,
    ),
  );
}

class LansiaCaregiverApp extends StatelessWidget {
  final bool firebaseAvailable;
  final String? firebaseInitError;

  const LansiaCaregiverApp({
    super.key,
    required this.firebaseAvailable,
    this.firebaseInitError,
  });

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider<LansiaProvider>(
      create: (_) => LansiaProvider(
        firebaseAvailable: firebaseAvailable,
        firebaseInitError: firebaseInitError,
      )..initialize(),
      child: Selector<LansiaProvider, ThemeMode>(
        selector: (_, p) => p.appThemeMode,
        builder: (_, themeMode, _) {
          return MaterialApp(
            title: 'LanSia IoT Caregiver',
            debugShowCheckedModeBanner: false,
            theme: AppTheme.light(),
            darkTheme: AppTheme.dark(),
            themeMode: themeMode,
            home: const HomeShell(),
          );
        },
      ),
    );
  }
}
