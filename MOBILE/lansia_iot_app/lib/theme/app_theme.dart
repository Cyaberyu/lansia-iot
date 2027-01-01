import 'package:material_ui/material_ui.dart';

/// Palet warna & Material 3 ThemeData untuk LanSia IoT Caregiver.
/// Selaras dengan layar wearable ST7789 (Lansia Terang #FAF6EA & Lansia Gelap #0B0E14)
/// serta semantik status darurat ber-kontras tinggi.
class AppColors {
  const AppColors._();

  // Mode Terang (Default — Krem Hangat)
  static const Color lightBackground = Color(0xFFFAF6EA);
  static const Color lightSurface = Color(0xFFFFFFFF);
  static const Color lightSurfaceAlt = Color(0xFFEFE9D8);
  static const Color lightBorder = Color(0xFFE6E0D0);
  static const Color lightTextPrimary = Color(0xFF13293D);
  static const Color lightTextSecondary = Color(0xFF5C6B73);

  // Mode Gelap (System Dark)
  static const Color darkBackground = Color(0xFF0B0E14);
  static const Color darkSurface = Color(0xFF161B26);
  static const Color darkSurfaceAlt = Color(0xFF1E2534);
  static const Color darkBorder = Color(0xFF263042);
  static const Color darkTextPrimary = Color(0xFFF8FAFC);
  static const Color darkTextSecondary = Color(0xFF94A3B8);

  // Status Semantik (Light)
  static const Color safeLight = Color(0xFF0F9D58);
  static const Color preAlarmLight = Color(0xFFD97706);
  static const Color emergencyLight = Color(0xFFDC2626);
  static const Color cancelledLight = Color(0xFF475569);

  // Status Semantik (Dark)
  static const Color safeDark = Color(0xFF10B981);
  static const Color preAlarmDark = Color(0xFFF59E0B);
  static const Color emergencyDark = Color(0xFFEF4444);
  static const Color cancelledDark = Color(0xFF94A3B8);

  static Color safe(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark ? safeDark : safeLight;

  static Color preAlarm(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark
          ? preAlarmDark
          : preAlarmLight;

  static Color emergency(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark
          ? emergencyDark
          : emergencyLight;

  static Color cancelled(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark
          ? cancelledDark
          : cancelledLight;

  static Color border(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark
          ? darkBorder
          : lightBorder;

  static Color textPrimary(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark
          ? darkTextPrimary
          : lightTextPrimary;

  static Color textSecondary(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark
          ? darkTextSecondary
          : lightTextSecondary;

  static Color surface(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark
          ? darkSurface
          : lightSurface;

  static Color surfaceAlt(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark
          ? darkSurfaceAlt
          : lightSurfaceAlt;
}

/// Representasi 5 tema layar ST7789 yang 100% sinkron dengan `ui_themes.h`.
class WearableThemeOption {
  final int id;
  final String name;
  final String subtitle;
  final Color bg;
  final Color card;
  final Color text;
  final Color accent;
  final IconData icon;

  const WearableThemeOption({
    required this.id,
    required this.name,
    required this.subtitle,
    required this.bg,
    required this.card,
    required this.text,
    required this.accent,
    required this.icon,
  });
}

const List<WearableThemeOption> kWearableThemes = [
  WearableThemeOption(
    id: 0,
    name: 'Lansia Terang',
    subtitle: 'Default · Krem hangat kontras tinggi',
    bg: Color(0xFFFAF6EA),
    card: Color(0xFFEFE9D8),
    text: Color(0xFF13293D),
    accent: Color(0xFF0F9D58),
    icon: Icons.wb_sunny_rounded,
  ),
  WearableThemeOption(
    id: 1,
    name: 'Lansia Gelap',
    subtitle: 'Malam hari · Kontras tinggi',
    bg: Color(0xFF0B0E14),
    card: Color(0xFF161B26),
    text: Color(0xFFF8FAFC),
    accent: Color(0xFF10B981),
    icon: Icons.dark_mode_rounded,
  ),
  WearableThemeOption(
    id: 2,
    name: 'Halloween',
    subtitle: 'Ungu gelap · Aksen oranye',
    bg: Color(0xFF1A1025),
    card: Color(0xFF271936),
    text: Color(0xFFFEF3C7),
    accent: Color(0xFFF97316),
    icon: Icons.nightlight_round,
  ),
  WearableThemeOption(
    id: 3,
    name: 'Salju',
    subtitle: 'Nordic biru · Aksen biru es',
    bg: Color(0xFF0F2942),
    card: Color(0xFF173A5C),
    text: Color(0xFFF8FAFC),
    accent: Color(0xFFBAE6FD),
    icon: Icons.ac_unit_rounded,
  ),
  WearableThemeOption(
    id: 4,
    name: 'Tahun Baru',
    subtitle: 'Midnight navy · Aksen emas',
    bg: Color(0xFF0B132B),
    card: Color(0xFF1C2541),
    text: Color(0xFFF8FAFC),
    accent: Color(0xFFEAB308),
    icon: Icons.auto_awesome_rounded,
  ),
];

class AppTheme {
  const AppTheme._();

  static ThemeData light() {
    final baseScheme = ColorScheme.fromSeed(
      seedColor: AppColors.safeLight,
      brightness: Brightness.light,
      primary: AppColors.safeLight,
      onPrimary: Colors.white,
      secondary: AppColors.lightTextPrimary,
      onSecondary: Colors.white,
      error: AppColors.emergencyLight,
      onError: Colors.white,
      surface: AppColors.lightSurface,
      onSurface: AppColors.lightTextPrimary,
      outline: AppColors.lightBorder,
      outlineVariant: AppColors.lightBorder,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      colorScheme: baseScheme,
      scaffoldBackgroundColor: AppColors.lightBackground,
      appBarTheme: const AppBarTheme(
        backgroundColor: AppColors.lightBackground,
        foregroundColor: AppColors.lightTextPrimary,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        scrolledUnderElevation: 1,
        centerTitle: false,
        titleTextStyle: TextStyle(
          color: AppColors.lightTextPrimary,
          fontSize: 19,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.2,
        ),
      ),
      cardTheme: CardThemeData(
        color: AppColors.lightSurface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: AppColors.lightBorder, width: 1),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(48, 48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(48, 48),
          foregroundColor: AppColors.lightTextPrimary,
          side: const BorderSide(color: AppColors.lightBorder, width: 1.2),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.lightBackground,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.lightBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.lightBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.safeLight, width: 1.5),
        ),
      ),
      dividerTheme: const DividerThemeData(
        color: AppColors.lightBorder,
        thickness: 1,
        space: 1,
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
    );
  }

  static ThemeData dark() {
    final baseScheme = ColorScheme.fromSeed(
      seedColor: AppColors.safeDark,
      brightness: Brightness.dark,
      primary: AppColors.safeDark,
      onPrimary: const Color(0xFF06281C),
      secondary: AppColors.darkTextPrimary,
      onSecondary: AppColors.darkBackground,
      error: AppColors.emergencyDark,
      onError: Colors.white,
      surface: AppColors.darkSurface,
      onSurface: AppColors.darkTextPrimary,
      outline: AppColors.darkBorder,
      outlineVariant: AppColors.darkBorder,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      colorScheme: baseScheme,
      scaffoldBackgroundColor: AppColors.darkBackground,
      appBarTheme: const AppBarTheme(
        backgroundColor: AppColors.darkBackground,
        foregroundColor: AppColors.darkTextPrimary,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        scrolledUnderElevation: 1,
        centerTitle: false,
        titleTextStyle: TextStyle(
          color: AppColors.darkTextPrimary,
          fontSize: 19,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.2,
        ),
      ),
      cardTheme: CardThemeData(
        color: AppColors.darkSurface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: AppColors.darkBorder, width: 1),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(48, 48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(48, 48),
          foregroundColor: AppColors.darkTextPrimary,
          side: const BorderSide(color: AppColors.darkBorder, width: 1.2),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.darkBackground,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.darkBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.darkBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.safeDark, width: 1.5),
        ),
      ),
      dividerTheme: const DividerThemeData(
        color: AppColors.darkBorder,
        thickness: 1,
        space: 1,
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
    );
  }
}
