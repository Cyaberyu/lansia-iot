#ifndef UI_THEMES_H
#define UI_THEMES_H

#include <Arduino.h>
#include "ui_icons.h"

// ============================================================================
// LanSia IoT — Palet Warna Terkurasi ST7789 (RGB565)
// Seluruh warna dikonversi saat kompilasi dari hex sRGB 24-bit.
// ============================================================================
constexpr uint16_t rgb565(uint8_t r, uint8_t g, uint8_t b) {
  return static_cast<uint16_t>(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3));
}
constexpr uint16_t hex565(uint32_t hex) {
  return rgb565(static_cast<uint8_t>((hex >> 16) & 0xFF),
                static_cast<uint8_t>((hex >> 8) & 0xFF),
                static_cast<uint8_t>(hex & 0xFF));
}

// Warna semantik layar darurat (tidak ikut tema agar konsisten & kontras tinggi)
constexpr uint16_t kEmergencyAmber   = hex565(0xD97706);
constexpr uint16_t kEmergencyAmberDk = hex565(0x78350F);
constexpr uint16_t kEmergencyRed     = hex565(0xDC2626);
constexpr uint16_t kEmergencyRedDk   = hex565(0x7F1D1D);
constexpr uint16_t kEmergencyGreen   = hex565(0x0F9D58);
constexpr uint16_t kWhite            = hex565(0xFFFFFF);
constexpr uint16_t kStatusAmber      = hex565(0xF59E0B);
constexpr uint16_t kStatusRed        = hex565(0xE5484D);

enum ThemeId : uint8_t {
  THEME_WARM_DAYLIGHT = 0,
  THEME_NIGHT_CONTRAST = 1,
  THEME_HALLOWEEN = 2,
  THEME_WINTER = 3,
  THEME_NEW_YEAR = 4,
  THEME_COUNT = 5
};

enum ThemeDecoration : uint8_t {
  DECOR_NONE = 0,
  DECOR_SNOW_DOTS = 1
};

struct UiTheme {
  const char* name;
  uint16_t bg;          // Latar layar
  uint16_t card;        // Kartu / panel
  uint16_t divider;     // Garis tipis & elemen nonaktif
  uint16_t text;        // Teks utama & jam
  uint16_t subtext;     // Teks sekunder
  uint16_t date;        // Warna tanggal di Halaman Utama
  uint16_t accent;      // Aksen tema (ikon, progress bar)
  uint16_t okPill;      // Pill status AMAN
  uint16_t okText;      // Teks di atas pill AMAN
  uint16_t cancelBtn;   // Outline + teks tombol [BATAL]
  uint16_t sosBtn;      // Isi tombol [SOS]
  uint16_t sosText;     // Teks tombol [SOS]
  uint16_t selBg;       // Sorotan item menu / kursor keyboard
  uint16_t selText;     // Teks di atas sorotan
  const uint8_t* icon;  // Ikon header 20x20 1-bit (nullptr = tanpa ikon)
  uint8_t decoration;
};

// 0 — "Lansia Terang" (DEFAULT): krem hangat, teks navy, kontras tinggi siang hari
// 1 — "Lansia Gelap" : malam kontras tinggi, jam putih, tanggal amber
// 2 — "Halloween"    : editorial gelap ungu tua + aksen oranye + ikon labu
// 3 — "Salju"        : nordic biru tua + aksen es + kristal salju & titik salju halus
// 4 — "Tahun Baru"   : midnight & gold + ikon bintang
static const UiTheme kThemes[THEME_COUNT] = {
    {"Lansia Terang",
     hex565(0xFAF6EA), hex565(0xEFE9D8), hex565(0xD8D0BC), hex565(0x13293D), hex565(0x5C6B73),
     hex565(0x5C6B73), hex565(0x0F9D58), hex565(0x0F9D58), hex565(0xFFFFFF), hex565(0x13293D),
     hex565(0xC0392B), hex565(0xFFFFFF), hex565(0x13293D), hex565(0xFAF6EA), nullptr, DECOR_NONE},
    {"Lansia Gelap",
     hex565(0x0B0E14), hex565(0x161B26), hex565(0x2A3242), hex565(0xF8FAFC), hex565(0x94A3B8),
     hex565(0xFBBF24), hex565(0x10B981), hex565(0x10B981), hex565(0x06281C), hex565(0xF59E0B),
     hex565(0xEF4444), hex565(0xFFFFFF), hex565(0x10B981), hex565(0x0B0E14), nullptr, DECOR_NONE},
    {"Halloween",
     hex565(0x1A1025), hex565(0x271936), hex565(0x3B2A4D), hex565(0xFEF3C7), hex565(0xB8A58A),
     hex565(0xF97316), hex565(0xF97316), hex565(0x16A34A), hex565(0xFFFFFF), hex565(0xF97316),
     hex565(0xDC2626), hex565(0xFFFFFF), hex565(0xF97316), hex565(0x1A1025), kIconPumpkin20, DECOR_NONE},
    {"Salju",
     hex565(0x0F2942), hex565(0x173A5C), hex565(0x2A4E72), hex565(0xF8FAFC), hex565(0x9FB7CC),
     hex565(0xBAE6FD), hex565(0xBAE6FD), hex565(0x10B981), hex565(0xFFFFFF), hex565(0xBAE6FD),
     hex565(0xEF4444), hex565(0xFFFFFF), hex565(0xBAE6FD), hex565(0x0F2942), kIconSnowflake20, DECOR_SNOW_DOTS},
    {"Tahun Baru",
     hex565(0x0B132B), hex565(0x1C2541), hex565(0x2E3A5C), hex565(0xF8FAFC), hex565(0x94A3B8),
     hex565(0xEAB308), hex565(0xEAB308), hex565(0x10B981), hex565(0xFFFFFF), hex565(0xEAB308),
     hex565(0xEF4444), hex565(0xFFFFFF), hex565(0xEAB308), hex565(0x0B132B), kIconStar20, DECOR_NONE},
};

#endif  // UI_THEMES_H
