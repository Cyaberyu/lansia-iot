#include "display_ui.h"
#include "config_pins.h"

#include <Fonts/FreeMonoBold9pt7b.h>
#include <Fonts/FreeSansBold12pt7b.h>
#include <Fonts/FreeSansBold24pt7b.h>
#include <Fonts/FreeSansBold9pt7b.h>
#include <Preferences.h>
#include <SPI.h>
#include <math.h>
#include <time.h>

DisplayUi g_display;

namespace {
constexpr const char* kUiNvsNamespace = "lansia_ui";
constexpr const char* kUiNvsThemeKey  = "theme_id";
constexpr time_t kMinValidEpochSec    = 1700000000L;
constexpr uint8_t kVisibleSettingsRows = 4;

const char* const kDaysId[7] = {"Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"};
const char* const kMonthsId[12] = {"Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
                                   "Jul", "Agu", "Sep", "Okt", "Nov", "Des"};

const char* const kSettingsLabels[DisplayUi::kSettingsItemCount] = {
    "Mode Uji",
    "Durasi Alert",
    "Kalibrasi Sensor",
    "Tampilan & Layar",
    "Suara & Buzzer",
    "Tema Layar",
    "Pilih Wi-Fi",
    "Setup Wi-Fi & IP",
    "Update Firmware",
    "Restart / Reset",
};

const char* const kRotLabels[4] = {"0 deg", "90 deg", "180 deg", "270 deg"};
const char* const kSleepLabels[3] = {"Auto 10s", "Hidup", "Mati"};
const char* const kAlarmSoundLabels[4] = {"Sirine", "Medis", "Sweep", "Pulse"};
const char* const kBootSoundLabels[3] = {"PinkPanthr", "Chime", "Mati"};

Adafruit_ST7789 s_tft(TFT_CS, TFT_DC, TFT_RST);

uint8_t rssiToBars(int8_t rssi) {
  if (rssi >= -60) return 3;
  if (rssi >= -74) return 2;
  if (rssi >= -88) return 1;
  return 0;
}

void formatTimeAndDateWib(char* timeOut, size_t timeSz, char* dateOut, size_t dateSz) {
  time_t nowSec = time(nullptr);
  if (nowSec < kMinValidEpochSec) {
    strlcpy(timeOut, "00:00", timeSz);
    strlcpy(dateOut, "Menunggu NTP", dateSz);
    return;
  }
  struct tm tmLocal;
  localtime_r(&nowSec, &tmLocal);
  snprintf(timeOut, timeSz, "%02d:%02d", tmLocal.tm_hour, tmLocal.tm_min);
  const int wday = (tmLocal.tm_wday >= 0 && tmLocal.tm_wday < 7) ? tmLocal.tm_wday : 0;
  const int mon  = (tmLocal.tm_mon >= 0 && tmLocal.tm_mon < 12) ? tmLocal.tm_mon : 0;
  snprintf(dateOut, dateSz, "%s, %d %s", kDaysId[wday], tmLocal.tm_mday, kMonthsId[mon]);
}
}  // namespace

DisplayUi::DisplayUi()
    : _themeId(THEME_WARM_DAYLIGHT),
      _currentBrightnessPct(BL_DEFAULT_BRIGHT_PCT),
      _targetBrightnessPct(BL_DEFAULT_BRIGHT_PCT),
      _lastActivityMs(0),
      _lastFadeStepMs(0),
      _lastRefreshMs(0),
      _layoutInitialized(false),
      _lastWasEmergency(false),
      _lastEmergencyState(DeviceState::MONITORING),
      _lastScreen(UiScreen::HOME),
      _lastRenderedThemeId(255),
      _lastRenderedRot(255),
      _prevBattPct(-1),
      _prevUsbOnly(false),
      _prevLowFlash(false),
      _prevWifiStateCode(-1),
      _prevFindMe(false),
      _prevTestMode(false),
      _prevOfflinePending(0xFFFF),
      _prevCountdown(255),
      _prevEmergOnline(false),
      _prevSettingsCursor(255),
      _settingsScrollTop(0),
      _prevSettingsTestMode(false),
      _prevSettingsCountdown(255),
      _prevThemeCursor(255),
      _prevSubCursor(255),
      _prevSubEdit(false),
      _prevCalibSaved(false),
      _prevTareActive(false),
      _prevFactoryArmed(false),
      _prevApClients(255),
      _prevApSaved(false),
      _prevOtaPct(-1),
      _prevBootPct(-1) {
  _dispCfg.rotation = LCD_ROTATION;
  _dispCfg.brightness_pct = BL_DEFAULT_BRIGHT_PCT;
  _dispCfg.sleep_mode = static_cast<uint8_t>(ScreenSleepMode::AUTO_10S);
  memset(&_prevDispCfg, 0xFF, sizeof(_prevDispCfg));
  memset(&_prevAudioCfg, 0xFF, sizeof(_prevAudioCfg));
  memset(&_prevThrCfg, 0, sizeof(_prevThrCfg));
  _prevTimeStr[0] = '\0';
  _prevDateStr[0] = '\0';
  _prevOtaMsg[0] = '\0';
  _prevCalibLine[0] = '\0';
  memset(_prevDiagRows, 0, sizeof(_prevDiagRows));
}

Adafruit_ST7789& DisplayUi::tft() { return s_tft; }
const GFXfont* DisplayUi::fontClock() { return &FreeSansBold24pt7b; }
const GFXfont* DisplayUi::fontBadge() { return &FreeSansBold12pt7b; }
const GFXfont* DisplayUi::fontUi() { return &FreeSansBold9pt7b; }
const GFXfont* DisplayUi::fontMono() { return &FreeMonoBold9pt7b; }

bool DisplayUi::isEmergencyState(DeviceState st) {
  return (st == DeviceState::PRE_ALARM_15S ||
          st == DeviceState::FALL_ALERT ||
          st == DeviceState::SOS_MANUAL ||
          st == DeviceState::CANCELLED);
}

void DisplayUi::begin() {
  loadSavedTheme();
  loadDisplaySettings();

  lansiaLedcAttach(TFT_BLK, TFT_BLK_LEDC_CH, TFT_BLK_PWM_FREQ, TFT_BLK_PWM_RES);
  _lastActivityMs = millis();
  _currentBrightnessPct = _dispCfg.brightness_pct;
  _targetBrightnessPct = _dispCfg.brightness_pct;
  applyBrightnessPwm(_currentBrightnessPct);

  SPI.begin(TFT_SCLK, -1, TFT_MOSI, -1);
  s_tft.init(TFT_WIDTH, TFT_HEIGHT, TFT_SPI_MODE);
  s_tft.setSPISpeed(TFT_SPI_FREQ_HZ);
  s_tft.setRotation(_dispCfg.rotation);
  s_tft.invertDisplay(LCD_INVERT_DISPLAY);
  s_tft.setTextWrap(false);
  s_tft.setTextSize(1);
  _lastRenderedRot = _dispCfg.rotation;

  s_tft.fillScreen(theme().bg);
}

uint8_t DisplayUi::loadSavedTheme() {
  Preferences prefs;
  uint8_t id = THEME_WARM_DAYLIGHT;
  if (prefs.begin(kUiNvsNamespace, true)) {
    id = prefs.isKey(kUiNvsThemeKey) ? prefs.getUChar(kUiNvsThemeKey, THEME_WARM_DAYLIGHT) : THEME_WARM_DAYLIGHT;
    prefs.end();
  }
  if (id >= THEME_COUNT) id = THEME_WARM_DAYLIGHT;
  _themeId = id;
  return _themeId;
}

bool DisplayUi::setTheme(uint8_t themeId, bool saveToNvs) {
  if (themeId >= THEME_COUNT) return false;
  _themeId = themeId;
  _layoutInitialized = false;
  if (saveToNvs) {
    Preferences prefs;
    if (prefs.begin(kUiNvsNamespace, false)) {
      prefs.putUChar(kUiNvsThemeKey, _themeId);
      prefs.end();
    }
  }
  return true;
}

void DisplayUi::loadDisplaySettings() {
  Preferences prefs;
  if (prefs.begin(kUiNvsNamespace, true)) {
    _dispCfg.rotation       = prefs.isKey("lcd_rot") ? prefs.getUChar("lcd_rot", LCD_ROTATION) : LCD_ROTATION;
    _dispCfg.brightness_pct = prefs.isKey("lcd_bri") ? prefs.getUChar("lcd_bri", BL_DEFAULT_BRIGHT_PCT) : BL_DEFAULT_BRIGHT_PCT;
    _dispCfg.sleep_mode     = prefs.isKey("lcd_slp") ? prefs.getUChar("lcd_slp", static_cast<uint8_t>(ScreenSleepMode::AUTO_10S))
                                                     : static_cast<uint8_t>(ScreenSleepMode::AUTO_10S);
    prefs.end();
  }
  if (_dispCfg.rotation > 3U) _dispCfg.rotation = LCD_ROTATION;
  if (_dispCfg.brightness_pct < 10U) _dispCfg.brightness_pct = 10U;
  if (_dispCfg.brightness_pct > 100U) _dispCfg.brightness_pct = 100U;
  if (_dispCfg.sleep_mode > 2U) _dispCfg.sleep_mode = 0U;
}

void DisplayUi::saveDisplaySettings() {
  Preferences prefs;
  if (prefs.begin(kUiNvsNamespace, false)) {
    prefs.putUChar("lcd_rot", _dispCfg.rotation);
    prefs.putUChar("lcd_bri", _dispCfg.brightness_pct);
    prefs.putUChar("lcd_slp", _dispCfg.sleep_mode);
    prefs.end();
  }
}

void DisplayUi::setRotation(uint8_t rot, bool save) {
  rot %= 4U;
  _dispCfg.rotation = rot;
  s_tft.setRotation(rot);
  _lastRenderedRot = rot;
  _layoutInitialized = false;
  if (save) saveDisplaySettings();
}

void DisplayUi::setBrightnessPct(uint8_t pct, bool save) {
  if (pct < 10U) pct = 10U;
  if (pct > 100U) pct = 100U;
  _dispCfg.brightness_pct = pct;
  _currentBrightnessPct = pct;
  _targetBrightnessPct = pct;
  applyBrightnessPwm(pct);
  if (save) saveDisplaySettings();
}

void DisplayUi::setSleepMode(uint8_t mode, bool save) {
  if (mode > 2U) mode = 0U;
  _dispCfg.sleep_mode = mode;
  _lastActivityMs = millis();
  if (save) saveDisplaySettings();
}

void DisplayUi::applyBrightnessPwm(uint8_t pct) {
  const uint32_t duty = (static_cast<uint32_t>(pct) * 255UL) / 100UL;
  lansiaLedcWrite(TFT_BLK, TFT_BLK_LEDC_CH, duty);
}

void DisplayUi::notifyActivity(uint32_t nowMs) {
  _lastActivityMs = nowMs;
  _targetBrightnessPct = _dispCfg.brightness_pct;
  // Soft-start anti-brownout: jika sedang dari 0% (tidur), naikkan pelan lewat updateBacklight()
  // agar tidak terjadi lonjakan inrush arus 0% -> 100% instan yang memicu Brownout Reset!
  if (_currentBrightnessPct == 0U) {
    _currentBrightnessPct = BL_FADE_UP_STEP_PCT;
    _lastFadeStepMs = nowMs;
    applyBrightnessPwm(_currentBrightnessPct);
  }
}

void DisplayUi::updateBacklight(uint32_t nowMs, bool forceFullBright) {
  if (forceFullBright) {
    _lastActivityMs = nowMs;
    _targetBrightnessPct = BL_ACTIVE_PCT;
  } else {
    const auto mode = static_cast<ScreenSleepMode>(_dispCfg.sleep_mode);
    if (mode == ScreenSleepMode::ALWAYS_ON) {
      _targetBrightnessPct = _dispCfg.brightness_pct;
    } else if (mode == ScreenSleepMode::OFF) {
      // Mode Mati: mati cepat (2 detik setelah interaksi) agar hemat baterai maksimal
      _targetBrightnessPct = (nowMs - _lastActivityMs >= 2000UL) ? 0U : _dispCfg.brightness_pct;
    } else {
      // AUTO_10S: mati total (0%) setelah 10 detik tanpa input tombol
      _targetBrightnessPct = (nowMs - _lastActivityMs >= BL_AUTO_OFF_MS) ? 0U : _dispCfg.brightness_pct;
    }
  }

  if (_currentBrightnessPct != _targetBrightnessPct && (nowMs - _lastFadeStepMs >= BL_FADE_INTERVAL_MS)) {
    _lastFadeStepMs = nowMs;
    if (_currentBrightnessPct > _targetBrightnessPct) {
      _currentBrightnessPct = (_currentBrightnessPct - _targetBrightnessPct > BL_FADE_STEP_PCT)
                                  ? (_currentBrightnessPct - BL_FADE_STEP_PCT)
                                  : _targetBrightnessPct;
    } else {
      const uint8_t upStep = forceFullBright ? 16U : BL_FADE_UP_STEP_PCT;
      _currentBrightnessPct = (_targetBrightnessPct - _currentBrightnessPct > upStep)
                                  ? (_currentBrightnessPct + upStep)
                                  : _targetBrightnessPct;
    }
    applyBrightnessPwm(_currentBrightnessPct);
  }
}

void DisplayUi::drawCenteredText(const GFXfont* font, int16_t boxX, int16_t boxY,
                                 int16_t boxW, int16_t boxH, const char* text, uint16_t color) {
  if (!text) return;
  s_tft.setFont(font);
  s_tft.setTextSize(1);
  s_tft.setTextColor(color);
  int16_t x1 = 0, y1 = 0;
  uint16_t w = 0, h = 0;
  s_tft.getTextBounds(text, 0, 0, &x1, &y1, &w, &h);
  const int16_t cx = boxX + (boxW - static_cast<int16_t>(w)) / 2 - x1;
  const int16_t cy = boxY + (boxH - static_cast<int16_t>(h)) / 2 - y1;
  s_tft.setCursor(cx, cy);
  s_tft.print(text);
}

void DisplayUi::drawRightAlignedText(const GFXfont* font, int16_t rightX, int16_t boxY,
                                     int16_t boxH, const char* text, uint16_t color) {
  if (!text) return;
  s_tft.setFont(font);
  s_tft.setTextSize(1);
  s_tft.setTextColor(color);
  int16_t x1 = 0, y1 = 0;
  uint16_t w = 0, h = 0;
  s_tft.getTextBounds(text, 0, 0, &x1, &y1, &w, &h);
  const int16_t cx = rightX - static_cast<int16_t>(w) - x1;
  const int16_t cy = boxY + (boxH - static_cast<int16_t>(h)) / 2 - y1;
  s_tft.setCursor(cx, cy);
  s_tft.print(text);
}

void DisplayUi::drawLeftText(const GFXfont* font, int16_t leftX, int16_t boxY,
                             int16_t boxH, const char* text, uint16_t color) {
  if (!text) return;
  s_tft.setFont(font);
  s_tft.setTextSize(1);
  s_tft.setTextColor(color);
  int16_t x1 = 0, y1 = 0;
  uint16_t w = 0, h = 0;
  s_tft.getTextBounds(text, 0, 0, &x1, &y1, &w, &h);
  const int16_t cx = leftX - x1;
  const int16_t cy = boxY + (boxH - static_cast<int16_t>(h)) / 2 - y1;
  s_tft.setCursor(cx, cy);
  s_tft.print(text);
}

void DisplayUi::drawBatteryWidget(int16_t x, int16_t y, uint8_t pct, bool usbOnly,
                                  uint16_t bgCol, uint16_t fgCol, bool lowFlash) {
  s_tft.fillRect(x, y, 88, 22, bgCol);

  if (usbOnly) {
    // Suplai USB tanpa baterai LiPo -> tampilkan badge USB bersih (tidak berkedip merah 0% palsu)
    s_tft.drawRoundRect(x, y + 2, 46, 18, 5, fgCol);
    drawCenteredText(fontUi(), x, y + 2, 46, 18, "USB", fgCol);
    return;
  }

  uint16_t fillCol = kEmergencyGreen;
  if (pct < 20U) {
    fillCol = lowFlash ? kStatusRed : kEmergencyRedDk;
  } else if (pct <= 40U) {
    fillCol = kStatusAmber;
  }

  const int16_t bx = x;
  const int16_t by = y + 3;
  const uint16_t outlineCol = (pct < 20U) ? kStatusRed : fgCol;
  s_tft.drawRoundRect(bx, by, 28, 16, 3, outlineCol);
  s_tft.drawRoundRect(bx + 1, by + 1, 26, 14, 2, outlineCol);
  s_tft.fillRoundRect(bx + 28, by + 4, 3, 8, 1, outlineCol);

  int16_t innerW = (static_cast<int16_t>(pct) * 22 + 50) / 100;
  if (pct > 0 && innerW < 2) innerW = 2;
  if (innerW > 22) innerW = 22;
  if (innerW > 0) {
    s_tft.fillRect(bx + 3, by + 3, innerW, 10, fillCol);
  }

  char buf[8];
  snprintf(buf, sizeof(buf), (pct < 20U) ? "%u%%!" : "%u%%", pct);
  drawLeftText(fontUi(), bx + 35, y, 22, buf, (pct < 20U) ? kStatusRed : fgCol);
}

void DisplayUi::drawWifiArcs(int16_t cx, int16_t baseY, uint8_t bars, uint16_t activeCol,
                             uint16_t dimCol, bool slashed) {
  const uint16_t dotCol = (bars >= 1 && !slashed) ? activeCol : dimCol;
  s_tft.fillCircle(cx, baseY, 2, dotCol);

  const int16_t radii[3] = {6, 10, 14};
  for (uint8_t level = 0; level < 3; ++level) {
    const uint16_t col = (!slashed && bars > level) ? activeCol : dimCol;
    const int16_t r = radii[level];
    for (int16_t deg = -135; deg <= -45; deg += 4) {
      const float rad = static_cast<float>(deg) * 0.01745329f;
      const int16_t px = cx + static_cast<int16_t>(roundf(cosf(rad) * r));
      const int16_t py = baseY + static_cast<int16_t>(roundf(sinf(rad) * r));
      s_tft.drawPixel(px, py, col);
      s_tft.drawPixel(px, py - 1, col);
    }
  }

  if (slashed) {
    s_tft.drawLine(cx - 10, baseY - 13, cx + 10, baseY + 2, dimCol);
    s_tft.drawLine(cx - 10, baseY - 12, cx + 10, baseY + 3, dimCol);
  }
}

void DisplayUi::drawLockIcon(int16_t x, int16_t y, uint16_t color) {
  s_tft.drawCircle(x + 5, y + 3, 3, color);
  s_tft.fillRoundRect(x + 1, y + 5, 9, 7, 2, color);
}

void DisplayUi::drawCheckmark(int16_t x, int16_t y, uint16_t color) {
  for (int8_t t = -1; t <= 1; ++t) {
    s_tft.drawLine(x, y + 7 + t, x + 6, y + 13 + t, color);
    s_tft.drawLine(x + 6, y + 13 + t, x + 17, y + 2 + t, color);
  }
}

void DisplayUi::drawWinterDots(const UiTheme& th) {
  if (th.decoration != DECOR_SNOW_DOTS) return;
  static const int16_t kDots[][3] = {
      {5, 16, 1},   {234, 22, 1}, {6, 78, 2},   {233, 94, 1},
      {5, 146, 1},  {234, 158, 2},{7, 212, 1},  {232, 224, 1},
      {102, 5, 1},  {142, 6, 1},  {84, 236, 1}, {162, 235, 1},
  };
  for (size_t i = 0; i < sizeof(kDots) / sizeof(kDots[0]); ++i) {
    s_tft.fillCircle(kDots[i][0], kDots[i][1], kDots[i][2], th.accent);
  }
}

void DisplayUi::drawPageDots(uint8_t activePage, const UiTheme& th) {
  for (uint8_t i = 0; i < 3; ++i) {
    const int16_t cx = 110 + (i * 10);
    s_tft.fillCircle(cx, 235, (i == activePage) ? 3 : 2,
                     (i == activePage) ? th.accent : th.divider);
  }
}

void DisplayUi::showBootSplash(const char* subtitle) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);
  drawWinterDots(th);
  s_tft.fillRoundRect(kMargin, 48, kContentW, 136, kRadius, th.card);
  drawCenteredText(fontBadge(), kMargin, 78, kContentW, 30, "LanSia IoT", th.text);
  char verBuf[24];
  snprintf(verBuf, sizeof(verBuf), "Firmware v%s", FW_VERSION);
  drawCenteredText(fontUi(), kMargin, 114, kContentW, 20, verBuf, th.accent);
  drawCenteredText(fontUi(), kMargin, 144, kContentW, 22,
                   subtitle ? subtitle : "Memuat sistem...", th.subtext);
  _layoutInitialized = false;
}

// ============================================================================
// ANIMASI LOADING SCREEN 3 DETIK (Non-Blocking + Progress Bar Halus)
// ============================================================================
void DisplayUi::drawBootAnimInit() {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);
  drawWinterDots(th);

  s_tft.fillRoundRect(kMargin, 30, kContentW, 178, kRadius, th.card);
  if (th.icon != nullptr) {
    s_tft.drawBitmap(110, 42, th.icon, UI_ICON_W, UI_ICON_H, th.accent);
  } else {
    // Emblem hati/perisai minimalis dengan centang
    s_tft.fillCircle(120, 56, 15, th.okPill);
    drawCheckmark(111, 49, th.okText);
  }

  drawCenteredText(fontBadge(), kMargin, 80, kContentW, 28, "LanSia IoT", th.text);
  char verBuf[24];
  snprintf(verBuf, sizeof(verBuf), "Wearable v%s", FW_VERSION);
  drawCenteredText(fontUi(), kMargin, 110, kContentW, 20, verBuf, th.accent);

  // Frame progress bar
  s_tft.drawRoundRect(32, 142, 176, 16, 7, th.divider);
  _prevBootPct = -1;
  _layoutInitialized = false;
}

void DisplayUi::drawBootAnimFrame(uint32_t elapsedMs, uint32_t totalMs) {
  const UiTheme& th = theme();
  uint8_t pct = (totalMs > 0) ? static_cast<uint8_t>((elapsedMs * 100UL) / totalMs) : 100U;
  if (pct > 100U) pct = 100U;

  if (static_cast<int16_t>(pct) == _prevBootPct) return;
  _prevBootPct = static_cast<int16_t>(pct);

  // Partial redraw bar progress
  const int16_t fillW = (static_cast<int16_t>(pct) * 172) / 100;
  if (fillW >= 4) {
    s_tft.fillRoundRect(34, 144, fillW, 12, 5, th.accent);
  }

  // Teks loading sistem murni (kalibrasi sensor hanya dilakukan lewat menu Pengaturan)
  const char* msg = "Menyiapkan perangkat...";
  if (pct >= 92U) {
    msg = "Sistem siap!";
  } else if (pct >= 65U) {
    msg = "Menyiapkan jaringan...";
  } else if (pct >= 35U) {
    msg = "Memuat modul sistem...";
  }

  s_tft.fillRect(kMargin + 6, 168, kContentW - 12, 24, th.card);
  drawCenteredText(fontUi(), kMargin, 168, kContentW, 24, msg, th.subtext);
}

// ============================================================================
// MAIN RENDER DISPATCHER (Safety Override Mutlak + Partial Redraw)
// ============================================================================
void DisplayUi::update(uint32_t nowMs, const DisplayModel& model, bool forceFullRedraw) {
  const bool otaWriting = model.ota.active && model.ota.writing_flash;
  const bool emergencyNow = (!otaWriting) && isEmergencyState(model.device_state);

  const bool keepBright = emergencyNow || model.ota.active ||
                          model.screen == UiScreen::AP_PORTAL ||
                          model.screen == UiScreen::LOCAL_OTA ||
                          model.screen == UiScreen::CLOUD_OTA;
  updateBacklight(nowMs, keepBright);

  // Jika layar sedang tidur total (0% & target 0%), hemat SPI kecuali saat state berubah / darurat
  if (!emergencyNow && !forceFullRedraw && isScreenAsleep() && _layoutInitialized) {
    return;
  }

  if (!emergencyNow && model.screen == UiScreen::WIFI_UI) {
    _lastWasEmergency = false;
    _lastScreen = UiScreen::WIFI_UI;
    _layoutInitialized = false;
    return;
  }

  const bool modeChanged =
      (!_layoutInitialized) ||
      (emergencyNow != _lastWasEmergency) ||
      (emergencyNow && model.device_state != _lastEmergencyState) ||
      (!emergencyNow && model.screen != _lastScreen) ||
      (_themeId != _lastRenderedThemeId) ||
      (_dispCfg.rotation != _lastRenderedRot);

  const bool countdownTicked =
      emergencyNow && model.device_state == DeviceState::PRE_ALARM_15S &&
      model.countdown_rem_s != _prevCountdown;

  const bool otaPctChanged =
      !emergencyNow &&
      (model.screen == UiScreen::LOCAL_OTA || model.screen == UiScreen::CLOUD_OTA) &&
      (static_cast<int16_t>(model.ota.percent) != _prevOtaPct ||
       strcmp(model.ota.status_msg, _prevOtaMsg) != 0);

  const bool interactiveMenuChange =
      !emergencyNow &&
      ((model.screen == UiScreen::SETTINGS &&
        (model.settings_cursor != _prevSettingsCursor ||
         model.test_mode_active != _prevSettingsTestMode ||
         model.thresholds.countdown_sec != _prevSettingsCountdown)) ||
       (model.screen == UiScreen::THEME_PICKER && model.theme_picker_cursor != _prevThemeCursor) ||
       (model.screen == UiScreen::ALERT_SETTINGS &&
        (model.sub_cursor != _prevSubCursor || model.sub_edit_active != _prevSubEdit ||
         model.thresholds.countdown_sec != _prevThrCfg.countdown_sec ||
         fabsf(model.thresholds.acc_threshold_g - _prevThrCfg.acc_threshold_g) > 0.01f ||
         fabsf(model.thresholds.tilt_threshold_deg - _prevThrCfg.tilt_threshold_deg) > 0.1f)) ||
       (model.screen == UiScreen::DISPLAY_SETTINGS &&
        (model.sub_cursor != _prevSubCursor || model.sub_edit_active != _prevSubEdit ||
         memcmp(&model.disp_cfg, &_prevDispCfg, sizeof(DisplaySettings)) != 0)) ||
       (model.screen == UiScreen::AUDIO_SETTINGS &&
        (model.sub_cursor != _prevSubCursor || model.sub_edit_active != _prevSubEdit ||
         memcmp(&model.audio_cfg, &_prevAudioCfg, sizeof(AudioSettings)) != 0)) ||
       (model.screen == UiScreen::CALIB_SENSOR &&
        (model.sub_cursor != _prevSubCursor || model.calib_just_saved != _prevCalibSaved ||
         model.tare_active != _prevTareActive)) ||
       (model.screen == UiScreen::SYSTEM_RESET &&
        (model.sub_cursor != _prevSubCursor || model.factory_reset_armed != _prevFactoryArmed)));

  if (!forceFullRedraw && !modeChanged && !countdownTicked && !otaPctChanged &&
      !interactiveMenuChange && (nowMs - _lastRefreshMs < DISPLAY_REFRESH_MS)) {
    return;
  }
  _lastRefreshMs = nowMs;

  if (emergencyNow) {
    if (forceFullRedraw || modeChanged) {
      drawEmergencyFull(model);
      _lastWasEmergency = true;
      _lastEmergencyState = model.device_state;
      _layoutInitialized = true;
      updateEmergencyPartial(model, true);
    } else {
      updateEmergencyPartial(model, false);
    }
    return;
  }

  if (forceFullRedraw || modeChanged) {
    _lastWasEmergency = false;
    _lastScreen = model.screen;
    _lastRenderedThemeId = _themeId;
    _lastRenderedRot = _dispCfg.rotation;
    _layoutInitialized = true;

    switch (model.screen) {
      case UiScreen::HOME:
        drawHomeFull(model);
        updateHomePartial(nowMs, model, true);
        break;
      case UiScreen::DIAGNOSTIC:
        drawDiagnosticFull(model);
        updateDiagnosticPartial(model, true);
        break;
      case UiScreen::SETTINGS:
        drawSettingsFull(model);
        break;
      case UiScreen::THEME_PICKER:
        drawThemePickerFull(model);
        break;
      case UiScreen::DISPLAY_SETTINGS:
        drawDisplaySettingsFull(model);
        break;
      case UiScreen::AUDIO_SETTINGS:
        drawAudioSettingsFull(model);
        break;
      case UiScreen::ALERT_SETTINGS:
        drawAlertSettingsFull(model);
        break;
      case UiScreen::CALIB_SENSOR:
        drawCalibSensorFull(model);
        updateCalibSensorPartial(model, true);
        break;
      case UiScreen::SYSTEM_RESET:
        drawSystemResetFull(model);
        break;
      case UiScreen::AP_PORTAL:
        drawApPortalFull(model);
        updateApPortalPartial(model, true);
        break;
      case UiScreen::LOCAL_OTA:
      case UiScreen::CLOUD_OTA:
        drawOtaFull(model);
        updateOtaPartial(model, true);
        break;
      case UiScreen::WIFI_UI:
        break;
    }
    return;
  }

  // Partial redraw untuk layar aktif
  switch (model.screen) {
    case UiScreen::HOME:
      updateHomePartial(nowMs, model, false);
      break;

    case UiScreen::DIAGNOSTIC:
      updateDiagnosticPartial(model, false);
      break;

    case UiScreen::SETTINGS: {
      uint8_t nextTop = _settingsScrollTop;
      if (model.settings_cursor < nextTop) {
        nextTop = model.settings_cursor;
      } else if (model.settings_cursor >= nextTop + kVisibleSettingsRows) {
        nextTop = static_cast<uint8_t>(model.settings_cursor - kVisibleSettingsRows + 1);
      }

      if (nextTop != _settingsScrollTop) {
        _settingsScrollTop = nextTop;
        drawSettingsFull(model);
      } else if (model.settings_cursor != _prevSettingsCursor ||
                 model.test_mode_active != _prevSettingsTestMode ||
                 model.thresholds.countdown_sec != _prevSettingsCountdown) {
        if (_prevSettingsCursor >= _settingsScrollTop &&
            _prevSettingsCursor < _settingsScrollTop + kVisibleSettingsRows) {
          drawSettingsRow(_prevSettingsCursor - _settingsScrollTop, _prevSettingsCursor,
                          false, model, theme());
        }
        drawSettingsRow(model.settings_cursor - _settingsScrollTop, model.settings_cursor,
                        true, model, theme());
        if (model.thresholds.countdown_sec != _prevSettingsCountdown &&
            1 >= _settingsScrollTop && 1 < _settingsScrollTop + kVisibleSettingsRows) {
          drawSettingsRow(static_cast<uint8_t>(1 - _settingsScrollTop), 1,
                          model.settings_cursor == 1, model, theme());
        }
        _prevSettingsCursor = model.settings_cursor;
        _prevSettingsTestMode = model.test_mode_active;
        _prevSettingsCountdown = model.thresholds.countdown_sec;
      }
      break;
    }

    case UiScreen::THEME_PICKER:
      if (model.theme_picker_cursor != _prevThemeCursor) {
        if (_prevThemeCursor < THEME_COUNT) {
          drawThemePickerRow(_prevThemeCursor, false, _prevThemeCursor == _themeId, theme());
        }
        drawThemePickerRow(model.theme_picker_cursor, true,
                           model.theme_picker_cursor == _themeId, theme());
        _prevThemeCursor = model.theme_picker_cursor;
      }
      break;

    case UiScreen::DISPLAY_SETTINGS:
      for (uint8_t i = 0; i < 3; ++i) {
        drawDisplaySettingsRow(i, model, theme());
      }
      _prevSubCursor = model.sub_cursor;
      _prevSubEdit = model.sub_edit_active;
      _prevDispCfg = model.disp_cfg;
      break;

    case UiScreen::AUDIO_SETTINGS:
      for (uint8_t i = 0; i < 4; ++i) {
        drawAudioSettingsRow(i, model, theme());
      }
      _prevSubCursor = model.sub_cursor;
      _prevSubEdit = model.sub_edit_active;
      _prevAudioCfg = model.audio_cfg;
      break;

    case UiScreen::ALERT_SETTINGS:
      for (uint8_t i = 0; i < 3; ++i) {
        drawAlertSettingsRow(i, model, theme());
      }
      _prevSubCursor = model.sub_cursor;
      _prevSubEdit = model.sub_edit_active;
      _prevThrCfg = model.thresholds;
      break;

    case UiScreen::CALIB_SENSOR:
      updateCalibSensorPartial(model, false);
      break;

    case UiScreen::SYSTEM_RESET:
      drawSystemResetButtons(model, theme());
      _prevSubCursor = model.sub_cursor;
      _prevFactoryArmed = model.factory_reset_armed;
      break;

    case UiScreen::AP_PORTAL:
      updateApPortalPartial(model, false);
      break;

    case UiScreen::LOCAL_OTA:
    case UiScreen::CLOUD_OTA:
      updateOtaPartial(model, false);
      break;

    case UiScreen::WIFI_UI:
      break;
  }
}

// ============================================================================
// HALAMAN 0: UTAMA — RAMAH LANSIA
// ============================================================================
void DisplayUi::drawHomeFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);
  drawWinterDots(th);

  if (th.icon != nullptr) {
    s_tft.drawBitmap(110, 14, th.icon, UI_ICON_W, UI_ICON_H, th.accent);
  }

  s_tft.fillRoundRect(kMargin, 44, kContentW, 86, kRadius, th.card);

  s_tft.drawRoundRect(kMargin, 196, 101, 34, kRadius, th.cancelBtn);
  s_tft.drawRoundRect(kMargin + 1, 197, 99, 32, kRadius - 1, th.cancelBtn);
  drawCenteredText(fontUi(), kMargin, 196, 101, 34, "BATAL", th.cancelBtn);

  s_tft.fillRoundRect(kMargin + 111, 196, 101, 34, kRadius, th.sosBtn);
  drawCenteredText(fontUi(), kMargin + 111, 196, 101, 34, "SOS", th.sosText);

  drawPageDots(0, th);

  _prevTimeStr[0] = '\0';
  _prevDateStr[0] = '\0';
  _prevBattPct = -1;
  _prevWifiStateCode = -1;
  _prevFindMe = !model.find_me_active;
  _prevTestMode = !model.test_mode_active;
  _prevOfflinePending = 0xFFFF;
}

void DisplayUi::drawTopBar(uint32_t nowMs, const DisplayModel& model, bool forceAll) {
  const UiTheme& th = theme();
  const bool usbOnly = (model.battery.batt_v < BATT_USB_ONLY_V_MAX);
  const bool lowFlash = (!usbOnly) && (model.battery.batt_pct < 20U) && (((nowMs / 600UL) % 2UL) == 0UL);

  if (forceAll || usbOnly != _prevUsbOnly ||
      static_cast<int16_t>(model.battery.batt_pct) != _prevBattPct ||
      lowFlash != _prevLowFlash) {
    drawBatteryWidget(kMargin, 12, model.battery.batt_pct, usbOnly, th.bg, th.text, lowFlash);
    _prevBattPct = static_cast<int16_t>(model.battery.batt_pct);
    _prevUsbOnly = usbOnly;
    _prevLowFlash = lowFlash;
  }

  const uint8_t bars = model.net.wifi_connected ? rssiToBars(model.net.wifi_rssi) : 0;
  const int8_t stateCode = static_cast<int8_t>((model.net.wifi_connected ? 16 : 0) |
                                               (model.net.firebase_ready ? 8 : 0) |
                                               (bars & 0x07));
  if (forceAll || stateCode != _prevWifiStateCode) {
    s_tft.fillRect(140, 10, 88, 28, th.bg);

    if (model.net.wifi_connected && model.net.firebase_ready) {
      drawWifiArcs(164, 30, bars, th.okPill, th.divider, false);
      drawRightAlignedText(fontUi(), 226, 12, 22, "OK", th.okPill);
    } else if (model.net.wifi_connected) {
      drawWifiArcs(164, 30, bars, kStatusAmber, th.divider, false);
      drawRightAlignedText(fontUi(), 226, 12, 22, "WF", kStatusAmber);
    } else {
      drawWifiArcs(160, 30, 0, th.subtext, th.subtext, true);
      drawRightAlignedText(fontUi(), 226, 12, 22, "OFF", th.subtext);
    }
    _prevWifiStateCode = stateCode;
  }
}

void DisplayUi::updateHomePartial(uint32_t nowMs, const DisplayModel& model, bool forceAll) {
  const UiTheme& th = theme();
  drawTopBar(nowMs, model, forceAll);

  char timeStr[8];
  char dateStr[20];
  formatTimeAndDateWib(timeStr, sizeof(timeStr), dateStr, sizeof(dateStr));

  if (forceAll || strcmp(timeStr, _prevTimeStr) != 0) {
    s_tft.fillRect(kMargin + 6, 50, kContentW - 12, 46, th.card);
    drawCenteredText(fontClock(), kMargin, 50, kContentW, 46, timeStr, th.text);
    strlcpy(_prevTimeStr, timeStr, sizeof(_prevTimeStr));
  }

  if (forceAll || strcmp(dateStr, _prevDateStr) != 0) {
    s_tft.fillRect(kMargin + 6, 100, kContentW - 12, 24, th.card);
    drawCenteredText(fontUi(), kMargin, 100, kContentW, 24, dateStr, th.date);
    strlcpy(_prevDateStr, dateStr, sizeof(_prevDateStr));
  }

  if (forceAll || model.find_me_active != _prevFindMe ||
      model.test_mode_active != _prevTestMode ||
      model.offline_pending_count != _prevOfflinePending) {
    if (model.find_me_active) {
      s_tft.fillRoundRect(kMargin, 140, kContentW, 46, kRadius, kStatusAmber);
      drawCenteredText(fontBadge(), kMargin, 140, kContentW, 46, "FIND-ME!", hex565(0x1C1917));
    } else if (model.test_mode_active) {
      s_tft.fillRoundRect(kMargin, 140, kContentW, 46, kRadius, kStatusAmber);
      drawCenteredText(fontBadge(), kMargin, 140, kContentW, 46, "MODE UJI", hex565(0x1C1917));
    } else {
      s_tft.fillRoundRect(kMargin, 140, kContentW, 46, kRadius, th.okPill);
      drawCheckmark(58, 155, th.okText);
      drawLeftText(fontBadge(), 86, 140, 46, "AMAN", th.okText);
      if (model.offline_pending_count > 0) {
        char eepTag[10];
        snprintf(eepTag, sizeof(eepTag), "+%u", model.offline_pending_count);
        drawRightAlignedText(fontUi(), 218, 140, 46, eepTag, th.okText);
      }
    }
    _prevFindMe = model.find_me_active;
    _prevTestMode = model.test_mode_active;
    _prevOfflinePending = model.offline_pending_count;
  }
}

// ============================================================================
// HALAMAN 1: DIAGNOSTIK & INFO JARINGAN
// ============================================================================
void DisplayUi::drawDiagnosticFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);
  drawWinterDots(th);

  drawLeftText(fontUi(), kMargin, 10, 22, "DIAGNOSTIK", th.text);
  drawRightAlignedText(fontUi(), 226, 10, 22, "2/3", th.accent);

  s_tft.fillRoundRect(kMargin, 36, kContentW, 174, kRadius, th.card);
  drawCenteredText(fontUi(), kMargin, 212, kContentW, 20, "UP/DN:Hal   OK:Menu", th.subtext);
  drawPageDots(1, th);

  memset(_prevDiagRows, 0, sizeof(_prevDiagRows));
  (void)model;
}

void DisplayUi::updateDiagnosticPartial(const DisplayModel& model, bool forceAll) {
  const UiTheme& th = theme();
  char rows[7][24];

  snprintf(rows[0], sizeof(rows[0]), "ACC:%4.2f LIN:%4.2f", model.bno.acc_g, model.bno.linear_acc_g);
  snprintf(rows[1], sizeof(rows[1]), "P:%+5.1f  R:%+5.1f", model.bno.pitch, model.bno.roll);
  snprintf(rows[2], sizeof(rows[2]), "Y:%5.1f  C:%u%u%u%u",
           model.bno.yaw, model.bno.calib_sys, model.bno.calib_gyro,
           model.bno.calib_accel, model.bno.calib_mag);
  if (model.battery.batt_v < BATT_USB_ONLY_V_MAX) {
    snprintf(rows[3], sizeof(rows[3]), "B:USB    RS:%4d",
             model.net.wifi_connected ? model.net.wifi_rssi : -99);
  } else {
    snprintf(rows[3], sizeof(rows[3]), "B:%4.2fV  RS:%4d",
             model.battery.batt_v, model.net.wifi_connected ? model.net.wifi_rssi : -99);
  }
  snprintf(rows[4], sizeof(rows[4]), "EEP:%-3u  AD:%4u",
           model.offline_pending_count, model.btn_raw_adc);

  if (model.net.wifi_connected) {
    snprintf(rows[5], sizeof(rows[5]), "%-15.15s %s",
             model.net.ip_str, model.net.use_static_ip ? "ST" : "DH");
  } else {
    snprintf(rows[5], sizeof(rows[5]), "IP: OFFLINE (%s)", model.net.use_static_ip ? "ST" : "DH");
  }
  snprintf(rows[6], sizeof(rows[6]), "v%-5.5s R:%-3.3s %s",
           FW_VERSION, model.reset_reason[0] ? model.reset_reason : "PWR",
           model.test_mode_active ? "UJI" : (model.tare_active ? "T+" : "T-"));

  for (uint8_t i = 0; i < 7; ++i) {
    if (forceAll || strcmp(rows[i], _prevDiagRows[i]) != 0) {
      const int16_t ry = 42 + static_cast<int16_t>(i) * 23;
      s_tft.fillRect(kMargin + 4, ry, kContentW - 8, 22, th.card);
      uint16_t col = th.text;
      if (i == 4 && model.offline_pending_count > 0) col = kStatusAmber;
      if (i == 5) col = model.net.wifi_connected ? th.accent : th.subtext;
      if (i == 6) col = model.test_mode_active ? kStatusAmber : th.subtext;
      drawLeftText(fontMono(), kMargin + 6, ry, 22, rows[i], col);
      strlcpy(_prevDiagRows[i], rows[i], sizeof(_prevDiagRows[i]));
    }
  }
}

// ============================================================================
// HALAMAN 2: MENU PENGATURAN (Scrollable 9 Item, 4 Baris Terlihat)
// ============================================================================
void DisplayUi::drawSettingsFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);
  drawWinterDots(th);

  if (model.settings_cursor < _settingsScrollTop) {
    _settingsScrollTop = model.settings_cursor;
  } else if (model.settings_cursor >= _settingsScrollTop + kVisibleSettingsRows) {
    _settingsScrollTop = static_cast<uint8_t>(model.settings_cursor - kVisibleSettingsRows + 1);
  }

  drawLeftText(fontUi(), kMargin, 10, 22, "PENGATURAN", th.text);
  char idxBuf[10];
  snprintf(idxBuf, sizeof(idxBuf), "%u/%u", model.settings_cursor + 1, kSettingsItemCount);
  drawRightAlignedText(fontUi(), 226, 10, 22, idxBuf, th.accent);

  for (uint8_t slot = 0; slot < kVisibleSettingsRows; ++slot) {
    const uint8_t idx = static_cast<uint8_t>(_settingsScrollTop + slot);
    if (idx >= kSettingsItemCount) break;
    drawSettingsRow(slot, idx, idx == model.settings_cursor, model, th);
  }

  // Indikator scrollbar tipis di kanan (x=232)
  const int16_t trackY = 42;
  const int16_t trackH = 160;
  s_tft.fillRoundRect(232, trackY, 4, trackH, 2, th.divider);
  const int16_t thumbH = (trackH * kVisibleSettingsRows) / kSettingsItemCount;
  const int16_t thumbY = trackY + ((trackH - thumbH) * _settingsScrollTop) /
                                      (kSettingsItemCount - kVisibleSettingsRows);
  s_tft.fillRoundRect(232, thumbY, 4, thumbH, 2, th.accent);

  drawCenteredText(fontUi(), kMargin, 212, kContentW, 20, "OK:Buka   BCK:Kembali", th.subtext);
  drawPageDots(2, th);

  _prevSettingsCursor = model.settings_cursor;
  _prevSettingsTestMode = model.test_mode_active;
  _prevSettingsCountdown = model.thresholds.countdown_sec;
}

void DisplayUi::drawSettingsRow(uint8_t visibleSlot, uint8_t itemIdx, bool selected,
                                const DisplayModel& model, const UiTheme& th) {
  const int16_t y = 40 + static_cast<int16_t>(visibleSlot) * 42;
  const uint16_t bgCol  = selected ? th.selBg : th.card;
  const uint16_t txtCol = selected ? th.selText : th.text;

  // Lebar 210 px agar tidak menyentuh scrollbar tipis x=232
  s_tft.fillRoundRect(kMargin, y, 210, 36, 10, bgCol);
  drawLeftText(fontUi(), kMargin + 12, y, 36, kSettingsLabels[itemIdx], txtCol);

  if (itemIdx == 0) {
    const char* tag = model.test_mode_active ? "ON" : "OFF";
    const uint16_t tagCol = model.test_mode_active
                                ? (selected ? th.selText : kStatusAmber)
                                : (selected ? th.selText : th.subtext);
    drawRightAlignedText(fontUi(), kMargin + 198, y, 36, tag, tagCol);
  } else if (itemIdx == 1) {
    char cdTag[10];
    snprintf(cdTag, sizeof(cdTag), "%us", model.thresholds.countdown_sec);
    drawRightAlignedText(fontUi(), kMargin + 198, y, 36, cdTag,
                         selected ? th.selText : th.accent);
  } else {
    drawRightAlignedText(fontUi(), kMargin + 198, y, 36, ">", txtCol);
  }

  // Update angka halaman di kanan atas saat kursor bergerak
  if (selected) {
    s_tft.fillRect(178, 8, 52, 24, th.bg);
    char idxBuf[10];
    snprintf(idxBuf, sizeof(idxBuf), "%u/%u", itemIdx + 1, kSettingsItemCount);
    drawRightAlignedText(fontUi(), 226, 10, 22, idxBuf, th.accent);
  }
}

// ============================================================================
// SUBMENU: DURASI ALERT & THRESHOLD JATUH (Countdown 3-30s, Acc g, Tilt deg)
// ============================================================================
void DisplayUi::drawAlertSettingsFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);

  drawLeftText(fontUi(), kMargin, 10, 22, "DURASI ALERT", th.text);
  for (uint8_t i = 0; i < 3; ++i) {
    drawAlertSettingsRow(i, model, th);
  }
  drawCenteredText(fontUi(), kMargin, 214, kContentW, 20, "OK:Edit/Simpan BCK:Kbl", th.subtext);

  _prevSubCursor = model.sub_cursor;
  _prevSubEdit = model.sub_edit_active;
  _prevThrCfg = model.thresholds;
}

void DisplayUi::drawAlertSettingsRow(uint8_t idx, const DisplayModel& model, const UiTheme& th) {
  const int16_t y = 44 + static_cast<int16_t>(idx) * 52;
  const bool sel = (model.sub_cursor == idx);
  const bool editing = sel && model.sub_edit_active;
  const uint16_t bgCol  = editing ? th.accent : (sel ? th.selBg : th.card);
  const uint16_t txtCol = editing ? th.bg : (sel ? th.selText : th.text);

  s_tft.fillRoundRect(kMargin, y, kContentW, 42, 10, bgCol);

  const char* titles[3] = {"Hitung Mundur", "Benturan", "Kemiringan"};
  char valBuf[20];
  if (idx == 0) {
    snprintf(valBuf, sizeof(valBuf), editing ? "< %us >" : "%u dtk",
             model.thresholds.countdown_sec);
  } else if (idx == 1) {
    snprintf(valBuf, sizeof(valBuf), editing ? "<%.1fg>" : "%.1f g",
             model.thresholds.acc_threshold_g);
  } else {
    snprintf(valBuf, sizeof(valBuf), editing ? "<%.0f deg>" : "%.0f deg",
             model.thresholds.tilt_threshold_deg);
  }

  drawLeftText(fontUi(), kMargin + 10, y, 42, titles[idx], txtCol);
  drawRightAlignedText(fontUi(), kMargin + kContentW - 10, y, 42, valBuf, txtCol);
}

// ============================================================================
// SUBMENU: TAMPILAN & LAYAR (Rotasi, Kecerahan 10-100%, Mode Auto 10s/Hidup/Mati)
// ============================================================================
void DisplayUi::drawDisplaySettingsFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);

  drawLeftText(fontUi(), kMargin, 10, 22, "TAMPILAN LAYAR", th.text);
  for (uint8_t i = 0; i < 3; ++i) {
    drawDisplaySettingsRow(i, model, th);
  }
  drawCenteredText(fontUi(), kMargin, 214, kContentW, 20, "OK:Ubah   BCK:Kembali", th.subtext);

  _prevSubCursor = model.sub_cursor;
  _prevSubEdit = model.sub_edit_active;
  _prevDispCfg = model.disp_cfg;
}

void DisplayUi::drawDisplaySettingsRow(uint8_t idx, const DisplayModel& model, const UiTheme& th) {
  const int16_t y = 44 + static_cast<int16_t>(idx) * 52;
  const bool sel = (model.sub_cursor == idx);
  const bool editing = sel && model.sub_edit_active;
  const uint16_t bgCol  = editing ? th.accent : (sel ? th.selBg : th.card);
  const uint16_t txtCol = editing ? th.bg : (sel ? th.selText : th.text);

  s_tft.fillRoundRect(kMargin, y, kContentW, 42, 10, bgCol);

  const char* titles[3] = {"Rotasi", "Kecerahan", "Mode Layar"};
  char valBuf[20];
  if (idx == 0) {
    strlcpy(valBuf, kRotLabels[model.disp_cfg.rotation % 4], sizeof(valBuf));
  } else if (idx == 1) {
    snprintf(valBuf, sizeof(valBuf), editing ? "< %u%% >" : "%u%%", model.disp_cfg.brightness_pct);
  } else {
    strlcpy(valBuf, kSleepLabels[model.disp_cfg.sleep_mode % 3], sizeof(valBuf));
  }

  drawLeftText(fontUi(), kMargin + 12, y, 42, titles[idx], txtCol);
  drawRightAlignedText(fontUi(), kMargin + kContentW - 12, y, 42, valBuf, txtCol);
}

// ============================================================================
// SUBMENU: SUARA & BUZZER (Vol Alarm, Vol Tombol, Suara Alarm, Suara Boot)
// ============================================================================
void DisplayUi::drawAudioSettingsFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);

  drawLeftText(fontUi(), kMargin, 10, 22, "SUARA & BUZZER", th.text);
  for (uint8_t i = 0; i < 4; ++i) {
    drawAudioSettingsRow(i, model, th);
  }
  drawCenteredText(fontUi(), kMargin, 214, kContentW, 20, "OK:Ubah/Tes  BCK:Kbl", th.subtext);

  _prevSubCursor = model.sub_cursor;
  _prevSubEdit = model.sub_edit_active;
  _prevAudioCfg = model.audio_cfg;
}

void DisplayUi::drawAudioSettingsRow(uint8_t idx, const DisplayModel& model, const UiTheme& th) {
  const int16_t y = 40 + static_cast<int16_t>(idx) * 42;
  const bool sel = (model.sub_cursor == idx);
  const bool editing = sel && model.sub_edit_active;
  const uint16_t bgCol  = editing ? th.accent : (sel ? th.selBg : th.card);
  const uint16_t txtCol = editing ? th.bg : (sel ? th.selText : th.text);

  s_tft.fillRoundRect(kMargin, y, kContentW, 36, 10, bgCol);

  const char* titles[4] = {"Vol Alarm", "Vol Tombol", "Suara Alarm", "Suara Boot"};
  char valBuf[20];
  if (idx == 0) {
    snprintf(valBuf, sizeof(valBuf), editing ? "<%u%%>" : "%u%%", model.audio_cfg.alarm_vol_pct);
  } else if (idx == 1) {
    snprintf(valBuf, sizeof(valBuf), editing ? "<%u%%>" : "%u%%", model.audio_cfg.btn_vol_pct);
  } else if (idx == 2) {
    strlcpy(valBuf, kAlarmSoundLabels[model.audio_cfg.alarm_style % 4], sizeof(valBuf));
  } else {
    strlcpy(valBuf, kBootSoundLabels[model.audio_cfg.boot_style % 3], sizeof(valBuf));
  }

  drawLeftText(fontUi(), kMargin + 10, y, 36, titles[idx], txtCol);
  drawRightAlignedText(fontUi(), kMargin + kContentW - 10, y, 36, valBuf, txtCol);
}

// ============================================================================
// SUBMENU: KALIBRASI SENSOR BNO055 (1-Klik Berdiri Tegak + Reset)
// ============================================================================
void DisplayUi::drawCalibSensorFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);

  drawLeftText(fontUi(), kMargin, 10, 22, "KALIBRASI IMU", th.text);
  s_tft.fillRoundRect(kMargin, 38, kContentW, 76, kRadius, th.card);
  drawCenteredText(fontUi(), kMargin, 44, kContentW, 20, "Berdiri tegak lalu klik OK", th.subtext);

  drawCenteredText(fontUi(), kMargin, 214, kContentW, 20, "OK:Jalankan  BCK:Kbl", th.subtext);
  _prevCalibLine[0] = '\0';
  _prevSubCursor = 255;
  _prevCalibSaved = !model.calib_just_saved;
  _prevTareActive = !model.tare_active;
}

void DisplayUi::updateCalibSensorPartial(const DisplayModel& model, bool forceAll) {
  const UiTheme& th = theme();
  char liveLine[28];
  snprintf(liveLine, sizeof(liveLine), "P:%+5.1f R:%+5.1f", model.bno.pitch, model.bno.roll);

  if (forceAll || strcmp(liveLine, _prevCalibLine) != 0) {
    s_tft.fillRect(kMargin + 6, 66, kContentW - 12, 22, th.card);
    drawCenteredText(fontMono(), kMargin, 66, kContentW, 22, liveLine, th.text);
    strlcpy(_prevCalibLine, liveLine, sizeof(_prevCalibLine));
  }

  if (forceAll || model.calib_just_saved != _prevCalibSaved ||
      model.tare_active != _prevTareActive) {
    s_tft.fillRect(kMargin + 6, 90, kContentW - 12, 20, th.card);
    if (model.calib_just_saved) {
      drawCenteredText(fontUi(), kMargin, 90, kContentW, 20, "TERKALIBRASI! (0 deg)", th.okPill);
    } else if (model.tare_active) {
      drawCenteredText(fontUi(), kMargin, 90, kContentW, 20, "Status: Aktif (NVS)", th.accent);
    } else {
      drawCenteredText(fontUi(), kMargin, 90, kContentW, 20, "Status: Belum dikalibrasi", kStatusAmber);
    }
    _prevCalibSaved = model.calib_just_saved;
    _prevTareActive = model.tare_active;
  }

  if (forceAll || model.sub_cursor != _prevSubCursor) {
    const char* btns[2] = {"Kalibrasi Berdiri", "Reset Kalibrasi"};
    for (uint8_t i = 0; i < 2; ++i) {
      const int16_t y = 124 + static_cast<int16_t>(i) * 44;
      const bool sel = (model.sub_cursor == i);
      const uint16_t bgCol = sel ? (i == 0 ? th.okPill : kStatusRed) : th.card;
      const uint16_t fgCol = sel ? (i == 0 ? th.okText : kWhite) : th.text;
      s_tft.fillRoundRect(kMargin, y, kContentW, 38, 10, bgCol);
      drawCenteredText(fontUi(), kMargin, y, kContentW, 38, btns[i], fgCol);
    }
    _prevSubCursor = model.sub_cursor;
  }
}

// ============================================================================
// SUBMENU: RESTART / FACTORY RESET (Karena Tombol Reset Tertutup Casing)
// ============================================================================
void DisplayUi::drawSystemResetFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);

  drawCenteredText(fontUi(), kMargin, 12, kContentW, 22, "RESTART / RESET", th.accent);
  s_tft.fillRoundRect(kMargin, 42, kContentW, 66, kRadius, th.card);
  drawCenteredText(fontUi(), kMargin + 6, 48, kContentW - 12, 24, "Nyalakan ulang atau", th.subtext);
  drawCenteredText(fontUi(), kMargin + 6, 74, kContentW - 12, 24, "hapus seluruh setelan", th.subtext);

  drawSystemResetButtons(model, th);
  drawCenteredText(fontUi(), kMargin, 214, kContentW, 20, "OK:Pilih   BCK:Batal", th.subtext);

  _prevSubCursor = model.sub_cursor;
  _prevFactoryArmed = model.factory_reset_armed;
}

void DisplayUi::drawSystemResetButtons(const DisplayModel& model, const UiTheme& th) {
  // Tombol 0: Restart Alat
  const bool s0 = (model.sub_cursor == 0);
  s_tft.fillRoundRect(kMargin, 120, kContentW, 38, 10, s0 ? th.selBg : th.card);
  drawCenteredText(fontUi(), kMargin, 120, kContentW, 38, "Restart Alat",
                   s0 ? th.selText : th.text);

  // Tombol 1: Factory Reset (2-langkah konfirmasi)
  const bool s1 = (model.sub_cursor == 1);
  const uint16_t bg1 = model.factory_reset_armed ? kStatusRed : (s1 ? kStatusAmber : th.card);
  const uint16_t fg1 = model.factory_reset_armed ? kWhite : (s1 ? hex565(0x1C1917) : kStatusRed);
  const char* lbl1 = model.factory_reset_armed ? "OK Lagi: HAPUS!" : "Factory Reset";
  s_tft.fillRoundRect(kMargin, 166, kContentW, 38, 10, bg1);
  drawCenteredText(fontUi(), kMargin, 166, kContentW, 38, lbl1, fg1);
}

// ============================================================================
// SUBMENU: TEMA LAYAR (5 Tema dengan Color Swatch)
// ============================================================================
void DisplayUi::drawThemePickerFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);

  drawLeftText(fontUi(), kMargin, 10, 22, "TEMA LAYAR", th.text);
  for (uint8_t i = 0; i < THEME_COUNT; ++i) {
    drawThemePickerRow(i, i == model.theme_picker_cursor, i == _themeId, th);
  }
  drawCenteredText(fontUi(), kMargin, 216, kContentW, 20, "OK:Pilih   BCK:Tutup", th.subtext);
  _prevThemeCursor = model.theme_picker_cursor;
}

void DisplayUi::drawThemePickerRow(uint8_t idx, bool selected, bool isActive, const UiTheme& th) {
  const int16_t y = 38 + static_cast<int16_t>(idx) * 35;
  const uint16_t rowBg = selected ? th.selBg : th.card;
  const uint16_t txtCol = selected ? th.selText : th.text;
  const UiTheme& item = kThemes[idx];

  s_tft.fillRoundRect(kMargin, y, kContentW, 31, 9, rowBg);

  const int16_t sx = kMargin + 8;
  const int16_t sy = y + 6;
  s_tft.fillRoundRect(sx, sy, 19, 19, 4, item.bg);
  s_tft.fillRect(sx + 10, sy + 10, 7, 7, item.accent);
  s_tft.drawRoundRect(sx, sy, 19, 19, 4, selected ? th.selText : th.divider);

  drawLeftText(fontUi(), sx + 26, y, 31, item.name, txtCol);
  if (isActive) {
    drawRightAlignedText(fontUi(), kMargin + kContentW - 10, y, 31, "OK", txtCol);
  }
}

// ============================================================================
// SUBMENU: AP PORTAL & OTA
// ============================================================================
void DisplayUi::drawApPortalFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);

  drawCenteredText(fontUi(), kMargin, 12, kContentW, 22, "SETUP WI-FI & IP", th.accent);
  s_tft.fillRoundRect(kMargin, 42, kContentW, 140, kRadius, th.card);

  drawCenteredText(fontUi(), kMargin, 52, kContentW, 20, "Sambungkan HP ke Wi-Fi:", th.subtext);
  drawCenteredText(fontBadge(), kMargin, 74, kContentW, 28, AP_PORTAL_SSID, th.text);

  drawCenteredText(fontUi(), kMargin, 108, kContentW, 20, "Lalu buka browser:", th.subtext);
  drawCenteredText(fontMono(), kMargin, 130, kContentW, 24, AP_PORTAL_IP_STR, th.accent);

  s_tft.drawRoundRect(kMargin, 194, kContentW, 34, kRadius, th.cancelBtn);
  drawCenteredText(fontUi(), kMargin, 194, kContentW, 34, "[BATAL] Keluar Portal", th.cancelBtn);

  _prevApClients = 255;
  _prevApSaved = !model.ap_saved_restarting;
}

void DisplayUi::updateApPortalPartial(const DisplayModel& model, bool forceAll) {
  const UiTheme& th = theme();
  if (forceAll || model.ap_client_count != _prevApClients ||
      model.ap_saved_restarting != _prevApSaved) {
    s_tft.fillRect(kMargin + 6, 156, kContentW - 12, 22, th.card);
    char buf[32];
    if (model.ap_saved_restarting) {
      strlcpy(buf, "Tersimpan! Restarting...", sizeof(buf));
      drawCenteredText(fontUi(), kMargin, 156, kContentW, 22, buf, th.okPill);
    } else {
      snprintf(buf, sizeof(buf), "Perangkat terhubung: %u", model.ap_client_count);
      drawCenteredText(fontUi(), kMargin, 156, kContentW, 22, buf, th.subtext);
    }
    _prevApClients = model.ap_client_count;
    _prevApSaved = model.ap_saved_restarting;
  }
}

void DisplayUi::drawOtaFull(const DisplayModel& model) {
  const UiTheme& th = theme();
  s_tft.fillScreen(th.bg);

  const bool isCloud = (model.screen == UiScreen::CLOUD_OTA);
  drawCenteredText(fontUi(), kMargin, 12, kContentW, 22,
                   isCloud ? "CLOUD OTA UPDATE" : "UPDATE FIRMWARE", th.accent);

  s_tft.fillRoundRect(kMargin, 40, kContentW, 148, kRadius, th.card);

  char verBuf[24];
  snprintf(verBuf, sizeof(verBuf), "Saat ini: v%s", FW_VERSION);
  drawCenteredText(fontUi(), kMargin, 48, kContentW, 20, verBuf, th.subtext);

  drawCenteredText(fontUi(), kMargin + 4, 72, kContentW - 8, 22,
                   model.ota.url_display[0] ? model.ota.url_display : "Siap...", th.text);

  s_tft.drawRoundRect(28, 104, 184, 20, 8, th.divider);

  if (!model.ota.writing_flash && !isCloud) {
    s_tft.drawRoundRect(kMargin, 196, kContentW, 34, kRadius, th.cancelBtn);
    drawCenteredText(fontUi(), kMargin, 196, kContentW, 34, "[BATAL] Keluar OTA", th.cancelBtn);
  } else {
    drawCenteredText(fontUi(), kMargin, 198, kContentW, 26, "Jangan matikan daya!", kStatusAmber);
  }

  _prevOtaPct = -1;
  _prevOtaMsg[0] = '\0';
}

void DisplayUi::updateOtaPartial(const DisplayModel& model, bool forceAll) {
  const UiTheme& th = theme();
  const uint8_t pct = (model.ota.percent > 100U) ? 100U : model.ota.percent;

  if (forceAll || static_cast<int16_t>(pct) != _prevOtaPct) {
    s_tft.fillRoundRect(30, 106, 180, 16, 6, th.bg);
    const int16_t fillW = (static_cast<int16_t>(pct) * 180) / 100;
    if (fillW >= 6) {
      const uint16_t barCol = model.ota.failed ? kStatusRed
                                               : (model.ota.completed ? th.okPill : th.accent);
      s_tft.fillRoundRect(30, 106, fillW, 16, 6, barCol);
    }

    char pctBuf[8];
    snprintf(pctBuf, sizeof(pctBuf), "%u%%", pct);
    s_tft.fillRect(kMargin + 20, 128, kContentW - 40, 28, th.card);
    drawCenteredText(fontBadge(), kMargin, 128, kContentW, 28, pctBuf, th.text);
    _prevOtaPct = static_cast<int16_t>(pct);
  }

  if (forceAll || strcmp(model.ota.status_msg, _prevOtaMsg) != 0) {
    s_tft.fillRect(kMargin + 6, 160, kContentW - 12, 22, th.card);
    const uint16_t msgCol = model.ota.failed ? kStatusRed
                                             : (model.ota.completed ? th.okPill : th.subtext);
    drawCenteredText(fontUi(), kMargin, 160, kContentW, 22, model.ota.status_msg, msgCol);
    strlcpy(_prevOtaMsg, model.ota.status_msg, sizeof(_prevOtaMsg));
  }
}

// ============================================================================
// SAFETY OVERRIDE MUTLAK — LAYAR DARURAT KONTRAS TINGGI
// ============================================================================
void DisplayUi::drawEmergencyFull(const DisplayModel& model) {
  switch (model.device_state) {
    case DeviceState::PRE_ALARM_15S:
      s_tft.fillScreen(kEmergencyAmber);
      drawCenteredText(fontBadge(), 8, 16, 224, 30, "JATUH TERDETEKSI?", kWhite);
      s_tft.fillRoundRect(34, 58, 172, 106, 16, kEmergencyAmberDk);
      s_tft.fillRoundRect(kMargin, 180, kContentW, 44, kRadius, kWhite);
      drawCenteredText(fontUi(), kMargin, 180, kContentW, 44, "TEKAN [BATAL]", kEmergencyAmberDk);
      break;

    case DeviceState::FALL_ALERT:
      s_tft.fillScreen(kEmergencyRed);
      drawCenteredText(fontBadge(), kMargin, 28, kContentW, 34, "DARURAT!", kWhite);
      s_tft.fillRoundRect(kMargin, 74, kContentW, 92, kRadius, kEmergencyRedDk);
      drawCenteredText(fontUi(), kMargin, 86, kContentW, 24, "Jatuh terkonfirmasi", kWhite);
      s_tft.fillRoundRect(kMargin, 184, kContentW, 40, kRadius, kWhite);
      drawCenteredText(fontUi(), kMargin, 184, kContentW, 40, "[BATAL] / [OK] Reset", kEmergencyRedDk);
      break;

    case DeviceState::SOS_MANUAL:
      s_tft.fillScreen(kEmergencyRed);
      drawCenteredText(fontBadge(), kMargin, 28, kContentW, 34, "SOS AKTIF", kWhite);
      s_tft.fillRoundRect(kMargin, 74, kContentW, 92, kRadius, kEmergencyRedDk);
      drawCenteredText(fontUi(), kMargin, 86, kContentW, 24, "Bantuan darurat dipanggil", kWhite);
      s_tft.fillRoundRect(kMargin, 184, kContentW, 40, kRadius, kWhite);
      drawCenteredText(fontUi(), kMargin, 184, kContentW, 40, "[BATAL] / [OK] Reset", kEmergencyRedDk);
      break;

    case DeviceState::CANCELLED:
      s_tft.fillScreen(kEmergencyGreen);
      drawCheckmark(111, 56, kWhite);
      drawCenteredText(fontBadge(), kMargin, 96, kContentW, 34, "AMAN", kWhite);
      drawCenteredText(fontBadge(), kMargin, 134, kContentW, 30, "DIBATALKAN", kWhite);
      drawCenteredText(fontUi(), kMargin, 186, kContentW, 24, "Kembali memantau...", kWhite);
      break;

    default:
      break;
  }

  _prevCountdown = 255;
  _prevEmergOnline = !model.net.firebase_ready;
}

void DisplayUi::updateEmergencyPartial(const DisplayModel& model, bool forceAll) {
  if (model.device_state == DeviceState::PRE_ALARM_15S) {
    if (forceAll || model.countdown_rem_s != _prevCountdown) {
      char numBuf[8];
      snprintf(numBuf, sizeof(numBuf), "%u", model.countdown_rem_s);
      s_tft.fillRoundRect(42, 66, 156, 90, 12, kEmergencyAmberDk);
      drawCenteredText(fontClock(), 42, 66, 156, 90, numBuf, kWhite);
      _prevCountdown = model.countdown_rem_s;
    }
    return;
  }

  if (model.device_state == DeviceState::FALL_ALERT ||
      model.device_state == DeviceState::SOS_MANUAL) {
    if (forceAll || model.net.firebase_ready != _prevEmergOnline) {
      s_tft.fillRect(kMargin + 6, 122, kContentW - 12, 28, kEmergencyRedDk);
      const char* statusTxt = model.net.firebase_ready ? "Notifikasi terkirim"
                                                       : "Offline: Simpan EEPROM";
      drawCenteredText(fontUi(), kMargin, 122, kContentW, 28, statusTxt, kWhite);
      _prevEmergOnline = model.net.firebase_ready;
    }
  }
}
