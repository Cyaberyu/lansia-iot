#ifndef DISPLAY_UI_H
#define DISPLAY_UI_H

#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h>
#include <Arduino.h>

#include "types.h"
#include "ui_themes.h"

struct DisplayModel {
  UiScreen screen;
  DeviceState device_state;
  BnoSample bno;
  BatteryReading battery;
  NetworkStatus net;
  ThresholdConfig thresholds;
  OtaProgressState ota;
  DisplaySettings disp_cfg;
  AudioSettings audio_cfg;
  bool buzzer_on;
  bool find_me_active;
  bool test_mode_active;
  bool tare_active;
  uint8_t countdown_rem_s;
  HardwareButton last_button;
  uint16_t offline_pending_count;
  uint16_t btn_raw_adc;
  bool eeprom_available;
  uint8_t settings_cursor;       // 0..8 di Halaman 2 (scrollable)
  uint8_t sub_cursor;            // kursor baris di submenu aktif
  bool sub_edit_active;          // sedang mengedit angka slider (Kecerahan / Volume)
  uint8_t theme_picker_cursor;   // 0..4 di Submenu Tema
  bool calib_just_saved;         // feedback hijau singkat setelah 1-klik kalibrasi
  bool factory_reset_armed;      // konfirmasi langkah-2 Factory Reset
  uint8_t ap_client_count;
  bool ap_saved_restarting;
  char reset_reason[8];          // Kode penyebab reset terakhir (PWR/BRN/WDT/SW/PAN)
};

class DisplayUi {
 public:
  static constexpr int16_t kMargin = 14;
  static constexpr int16_t kRadius = 12;
  static constexpr int16_t kContentW = 240 - (2 * kMargin);  // 212 px
  static constexpr uint8_t kSettingsItemCount = 10;

  DisplayUi();

  void begin();
  void showBootSplash(const char* subtitle);

  // Animasi loading screen 3 detik (non-blocking, murni loading sistem tanpa kalibrasi)
  void drawBootAnimInit();
  void drawBootAnimFrame(uint32_t elapsedMs, uint32_t totalMs);

  // Manajemen tema & pengaturan layar persisten (NVS namespace "lansia_ui")
  uint8_t loadSavedTheme();
  bool setTheme(uint8_t themeId, bool saveToNvs = true);
  uint8_t getThemeId() const { return _themeId; }
  const UiTheme& theme() const { return kThemes[_themeId]; }

  void loadDisplaySettings();
  void saveDisplaySettings();
  DisplaySettings getDisplaySettings() const { return _dispCfg; }
  void setRotation(uint8_t rot, bool save = true);
  void setBrightnessPct(uint8_t pct, bool save = true);
  void setSleepMode(uint8_t mode, bool save = true);

  // Backlight GPIO 27 (Auto mati 10 dtk / Selalu Hidup / Mati; soft-start anti-brownout)
  void notifyActivity(uint32_t nowMs);
  void updateBacklight(uint32_t nowMs, bool forceFullBright);
  bool isScreenAsleep() const { return (_currentBrightnessPct == 0U && _targetBrightnessPct == 0U); }
  uint8_t getBrightnessPct() const { return _currentBrightnessPct; }

  // Render utama dengan Safety Override mutlak & partial redraw anti-flicker
  void update(uint32_t nowMs, const DisplayModel& model, bool forceFullRedraw = false);
  void invalidateLayout() { _layoutInitialized = false; }

  // Akses GFX & helper tipografi FreeFont bersama (dipakai juga oleh wifi_ui.cpp)
  Adafruit_ST7789& tft();
  static const GFXfont* fontClock();
  static const GFXfont* fontBadge();
  static const GFXfont* fontUi();
  static const GFXfont* fontMono();

  void drawCenteredText(const GFXfont* font, int16_t boxX, int16_t boxY,
                        int16_t boxW, int16_t boxH, const char* text, uint16_t color);
  void drawRightAlignedText(const GFXfont* font, int16_t rightX, int16_t boxY,
                            int16_t boxH, const char* text, uint16_t color);
  void drawLeftText(const GFXfont* font, int16_t leftX, int16_t boxY,
                    int16_t boxH, const char* text, uint16_t color);

  // Ikon vektor terkurasi (dipakai Top Bar & daftar Wi-Fi)
  void drawBatteryWidget(int16_t x, int16_t y, uint8_t pct, bool usbOnly, uint16_t bgCol,
                         uint16_t fgCol, bool lowFlash);
  void drawWifiArcs(int16_t cx, int16_t baseY, uint8_t bars, uint16_t activeCol,
                    uint16_t dimCol, bool slashed);
  void drawLockIcon(int16_t x, int16_t y, uint16_t color);
  void drawCheckmark(int16_t x, int16_t y, uint16_t color);

 private:
  void applyBrightnessPwm(uint8_t pct);
  void drawWinterDots(const UiTheme& th);
  void drawPageDots(uint8_t activePage, const UiTheme& th);

  void drawHomeFull(const DisplayModel& model);
  void updateHomePartial(uint32_t nowMs, const DisplayModel& model, bool forceAll);
  void drawTopBar(uint32_t nowMs, const DisplayModel& model, bool forceAll);

  void drawDiagnosticFull(const DisplayModel& model);
  void updateDiagnosticPartial(const DisplayModel& model, bool forceAll);

  void drawSettingsFull(const DisplayModel& model);
  void drawSettingsRow(uint8_t visibleSlot, uint8_t itemIdx, bool selected,
                       const DisplayModel& model, const UiTheme& th);

  void drawThemePickerFull(const DisplayModel& model);
  void drawThemePickerRow(uint8_t idx, bool selected, bool isActive, const UiTheme& th);

  void drawDisplaySettingsFull(const DisplayModel& model);
  void drawDisplaySettingsRow(uint8_t idx, const DisplayModel& model, const UiTheme& th);

  void drawAudioSettingsFull(const DisplayModel& model);
  void drawAudioSettingsRow(uint8_t idx, const DisplayModel& model, const UiTheme& th);

  void drawAlertSettingsFull(const DisplayModel& model);
  void drawAlertSettingsRow(uint8_t idx, const DisplayModel& model, const UiTheme& th);

  void drawCalibSensorFull(const DisplayModel& model);
  void updateCalibSensorPartial(const DisplayModel& model, bool forceAll);

  void drawSystemResetFull(const DisplayModel& model);
  void drawSystemResetButtons(const DisplayModel& model, const UiTheme& th);

  void drawApPortalFull(const DisplayModel& model);
  void updateApPortalPartial(const DisplayModel& model, bool forceAll);

  void drawOtaFull(const DisplayModel& model);
  void updateOtaPartial(const DisplayModel& model, bool forceAll);

  void drawEmergencyFull(const DisplayModel& model);
  void updateEmergencyPartial(const DisplayModel& model, bool forceAll);

  static bool isEmergencyState(DeviceState st);

  uint8_t _themeId;
  DisplaySettings _dispCfg;
  uint8_t _currentBrightnessPct;
  uint8_t _targetBrightnessPct;
  uint32_t _lastActivityMs;
  uint32_t _lastFadeStepMs;
  uint32_t _lastRefreshMs;

  bool _layoutInitialized;
  bool _lastWasEmergency;
  DeviceState _lastEmergencyState;
  UiScreen _lastScreen;
  uint8_t _lastRenderedThemeId;
  uint8_t _lastRenderedRot;

  // Cache partial redraw
  char _prevTimeStr[8];
  char _prevDateStr[20];
  int16_t _prevBattPct;
  bool _prevUsbOnly;
  bool _prevLowFlash;
  int8_t _prevWifiStateCode;
  bool _prevFindMe;
  bool _prevTestMode;
  uint16_t _prevOfflinePending;
  uint8_t _prevCountdown;
  bool _prevEmergOnline;

  uint8_t _prevSettingsCursor;
  uint8_t _settingsScrollTop;
  bool _prevSettingsTestMode;
  uint8_t _prevSettingsCountdown;

  uint8_t _prevThemeCursor;
  uint8_t _prevSubCursor;
  bool _prevSubEdit;
  DisplaySettings _prevDispCfg;
  AudioSettings _prevAudioCfg;
  ThresholdConfig _prevThrCfg;
  char _prevCalibLine[28];
  bool _prevCalibSaved;
  bool _prevTareActive;
  bool _prevFactoryArmed;

  uint8_t _prevApClients;
  bool _prevApSaved;
  int16_t _prevOtaPct;
  char _prevOtaMsg[48];
  char _prevDiagRows[7][24];
  int16_t _prevBootPct;
};

extern DisplayUi g_display;

#endif  // DISPLAY_UI_H
