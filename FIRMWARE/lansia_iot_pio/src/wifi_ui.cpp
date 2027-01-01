#include "wifi_ui.h"

#include <Preferences.h>
#include <WiFi.h>

#include "display_ui.h"
#include "firebase_sync.h"

WifiUi g_wifiUi;

namespace {
constexpr const char* kWifiNvsNs = "lansia_wifi";
constexpr uint8_t kVisibleListRows = 4;
constexpr uint8_t kOskCols = 7;

const char* const kOskModeNames[4] = {"abc", "ABC", "123", "!@#"};
const char* const kOskCharsets[4] = {
    "abcdefghijklmnopqrstuvwxyz",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "0123456789-_./",
    "_-.@#!$%&*+?:;()[]=~^",
};

uint8_t scanRssiToBars(int32_t rssi) {
  if (rssi >= -60) return 3;
  if (rssi >= -74) return 2;
  if (rssi >= -88) return 1;
  return 0;
}
}  // namespace

WifiUi::WifiUi()
    : _active(false),
      _state(SubState::SCANNING),
      _needsFullRedraw(true),
      _scanCount(0),
      _listCursor(0),
      _listScrollTop(0),
      _targetEncrypted(true),
      _choiceCursor(0),
      _oskMode(0),
      _oskCursor(0),
      _stateEnterMs(0),
      _lastAnimMs(0),
      _animStep(0) {
  memset(_scans, 0, sizeof(_scans));
  _targetSsid[0] = '\0';
  _passwordBuf[0] = '\0';
  strlcpy(_connectedIp, "0.0.0.0", sizeof(_connectedIp));
}

// ============================================================================
// Manajemen Maksimal 5 Profil Wi-Fi di NVS ("lansia_wifi")
// ============================================================================
uint8_t WifiUi::loadProfiles(WifiProfile* outProfiles, uint8_t maxCount) {
  if (!outProfiles || maxCount == 0) return 0;
  Preferences prefs;
  if (!prefs.begin(kWifiNvsNs, true)) return 0;

  uint8_t count = prefs.getUChar("count", 0);
  if (count > WIFI_MAX_PROFILES) count = WIFI_MAX_PROFILES;
  if (count > maxCount) count = maxCount;

  uint8_t valid = 0;
  for (uint8_t i = 0; i < count; ++i) {
    char ks[6], kp[6];
    snprintf(ks, sizeof(ks), "s%u", i);
    snprintf(kp, sizeof(kp), "p%u", i);
    const String s = prefs.getString(ks, "");
    if (s.length() > 0) {
      strlcpy(outProfiles[valid].ssid, s.c_str(), sizeof(outProfiles[valid].ssid));
      strlcpy(outProfiles[valid].pass, prefs.getString(kp, "").c_str(),
              sizeof(outProfiles[valid].pass));
      valid++;
    }
  }
  prefs.end();
  return valid;
}

bool WifiUi::findSavedPassword(const char* ssid, char* passOut, size_t passSz) {
  if (!ssid || strlen(ssid) == 0) return false;
  WifiProfile profiles[WIFI_MAX_PROFILES];
  const uint8_t count = loadProfiles(profiles, WIFI_MAX_PROFILES);
  for (uint8_t i = 0; i < count; ++i) {
    if (strcmp(profiles[i].ssid, ssid) == 0) {
      if (passOut && passSz > 0) {
        strlcpy(passOut, profiles[i].pass, passSz);
      }
      return true;
    }
  }
  return false;
}

bool WifiUi::saveProfile(const char* ssid, const char* pass) {
  if (!ssid || strlen(ssid) == 0) return false;

  WifiProfile existing[WIFI_MAX_PROFILES];
  const uint8_t oldCount = loadProfiles(existing, WIFI_MAX_PROFILES);

  WifiProfile updated[WIFI_MAX_PROFILES];
  memset(updated, 0, sizeof(updated));
  strlcpy(updated[0].ssid, ssid, sizeof(updated[0].ssid));
  strlcpy(updated[0].pass, pass ? pass : "", sizeof(updated[0].pass));
  uint8_t newCount = 1;

  for (uint8_t i = 0; i < oldCount && newCount < WIFI_MAX_PROFILES; ++i) {
    if (strcmp(existing[i].ssid, ssid) == 0) continue;
    updated[newCount++] = existing[i];
  }

  Preferences prefs;
  if (!prefs.begin(kWifiNvsNs, false)) return false;
  prefs.putUChar("count", newCount);
  for (uint8_t i = 0; i < newCount; ++i) {
    char ks[6], kp[6];
    snprintf(ks, sizeof(ks), "s%u", i);
    snprintf(kp, sizeof(kp), "p%u", i);
    prefs.putString(ks, updated[i].ssid);
    prefs.putString(kp, updated[i].pass);
  }
  prefs.end();
  return true;
}

// ============================================================================
// Lifecycle & Async Scan
// ============================================================================
void WifiUi::enter(uint32_t nowMs) {
  _active = true;
  _scanCount = 0;
  _listCursor = 0;
  _listScrollTop = 0;
  _passwordBuf[0] = '\0';
  _targetSsid[0] = '\0';
  _oskMode = 0;
  _oskCursor = 0;
  startAsyncScan(nowMs);
}

void WifiUi::abort() {
  if (!_active) return;
  _active = false;
  WiFi.scanDelete();
  WiFi.setAutoReconnect(true);
}

void WifiUi::startAsyncScan(uint32_t nowMs) {
  _state = SubState::SCANNING;
  _stateEnterMs = nowMs;
  _lastAnimMs = nowMs;
  _animStep = 0;
  _needsFullRedraw = true;

  // Putus sementara & matikan auto-reconnect agar esp_wifi_scan_start tidak gagal (-2 / WIFI_SCAN_FAILED)
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_STA);
  WiFi.disconnect(false, false);
  vTaskDelay(pdMS_TO_TICKS(80));
  WiFi.scanDelete();

  // Async scan = true -> non-blocking agar sampling BNO055 50 Hz tetap lancar
  int16_t rc = WiFi.scanNetworks(true, false);
  if (rc == WIFI_SCAN_FAILED) {
    vTaskDelay(pdMS_TO_TICKS(120));
    WiFi.scanDelete();
    WiFi.scanNetworks(true, false);
  }
}

void WifiUi::collectScanResults() {
  const int16_t found = WiFi.scanComplete();
  _scanCount = 0;

  if (found > 0) {
    WifiProfile saved[WIFI_MAX_PROFILES];
    const uint8_t savedCount = loadProfiles(saved, WIFI_MAX_PROFILES);

    for (int16_t i = 0; i < found; ++i) {
      const String ssidStr = WiFi.SSID(i);
      if (ssidStr.length() == 0) continue;
      const int32_t rssi = WiFi.RSSI(i);
      const bool enc = (WiFi.encryptionType(i) != WIFI_AUTH_OPEN);

      // Deduplikasi SSID kembar (pertahankan RSSI terkuat)
      int8_t dupIdx = -1;
      for (uint8_t j = 0; j < _scanCount; ++j) {
        if (strcmp(_scans[j].ssid, ssidStr.c_str()) == 0) {
          dupIdx = static_cast<int8_t>(j);
          break;
        }
      }
      if (dupIdx >= 0) {
        if (rssi > _scans[dupIdx].rssi) {
          _scans[dupIdx].rssi = rssi;
          _scans[dupIdx].encrypted = enc;
        }
        continue;
      }

      if (_scanCount < WIFI_SCAN_MAX_RESULTS) {
        strlcpy(_scans[_scanCount].ssid, ssidStr.c_str(), sizeof(_scans[_scanCount].ssid));
        _scans[_scanCount].rssi = rssi;
        _scans[_scanCount].encrypted = enc;
        _scans[_scanCount].saved = false;
        for (uint8_t s = 0; s < savedCount; ++s) {
          if (strcmp(saved[s].ssid, _scans[_scanCount].ssid) == 0) {
            _scans[_scanCount].saved = true;
            break;
          }
        }
        _scanCount++;
      } else {
        // Jika daftar sudah 10, ganti yang terlemah bila kandidat baru lebih kuat
        uint8_t minIdx = 0;
        for (uint8_t j = 1; j < _scanCount; ++j) {
          if (_scans[j].rssi < _scans[minIdx].rssi) minIdx = j;
        }
        if (rssi > _scans[minIdx].rssi) {
          strlcpy(_scans[minIdx].ssid, ssidStr.c_str(), sizeof(_scans[minIdx].ssid));
          _scans[minIdx].rssi = rssi;
          _scans[minIdx].encrypted = enc;
          _scans[minIdx].saved = false;
          for (uint8_t s = 0; s < savedCount; ++s) {
            if (strcmp(saved[s].ssid, _scans[minIdx].ssid) == 0) {
              _scans[minIdx].saved = true;
              break;
            }
          }
        }
      }
    }

    // Urutkan descending berdasarkan RSSI terkuat
    for (uint8_t i = 0; i + 1 < _scanCount; ++i) {
      for (uint8_t j = i + 1; j < _scanCount; ++j) {
        if (_scans[j].rssi > _scans[i].rssi) {
          ScanEntry tmp = _scans[i];
          _scans[i] = _scans[j];
          _scans[j] = tmp;
        }
      }
    }
  }

  WiFi.scanDelete();
  _listCursor = (_scanCount > 0) ? 1 : 0;
  _listScrollTop = 0;
  _state = SubState::SSID_LIST;
  _needsFullRedraw = true;
}

void WifiUi::startConnect(const char* ssid, const char* pass, uint32_t nowMs) {
  strlcpy(_targetSsid, ssid, sizeof(_targetSsid));
  strlcpy(_passwordBuf, pass ? pass : "", sizeof(_passwordBuf));

  _state = SubState::CONNECTING;
  _stateEnterMs = nowMs;
  _lastAnimMs = nowMs;
  _animStep = 0;
  _needsFullRedraw = true;

  WiFi.disconnect(false, false);
  WiFi.setAutoReconnect(true);
  g_firebaseSync.applySavedIpConfig();
  if (_passwordBuf[0] != '\0') {
    WiFi.begin(_targetSsid, _passwordBuf);
  } else {
    WiFi.begin(_targetSsid);
  }
}

// ============================================================================
// Input Handling (5 Tombol Non-Blocking + Auto-Repeat + Bebas Konflik SOS)
// ============================================================================
WifiUiAction WifiUi::handleButton(const ButtonEvent& ev, uint32_t nowMs) {
  if (!_active) return WifiUiAction::NONE;

  switch (_state) {
    case SubState::SCANNING:
      if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
        abort();
        return WifiUiAction::EXIT_TO_SETTINGS;
      }
      return WifiUiAction::NONE;

    case SubState::SSID_LIST: {
      const uint8_t totalItems = static_cast<uint8_t>(_scanCount + 1);
      if (ev.repeated == HardwareButton::UP || ev.repeated == HardwareButton::DOWN) {
        const uint8_t oldCursor = _listCursor;
        const uint8_t oldTop = _listScrollTop;

        if (ev.repeated == HardwareButton::UP) {
          _listCursor = (_listCursor == 0) ? (totalItems - 1) : (_listCursor - 1);
        } else {
          _listCursor = (_listCursor + 1 >= totalItems) ? 0 : (_listCursor + 1);
        }

        if (_listCursor < _listScrollTop) {
          _listScrollTop = _listCursor;
        } else if (_listCursor >= _listScrollTop + kVisibleListRows) {
          _listScrollTop = static_cast<uint8_t>(_listCursor - kVisibleListRows + 1);
        }

        if (_listScrollTop != oldTop) {
          _needsFullRedraw = true;
        } else if (oldCursor != _listCursor && !_needsFullRedraw) {
          drawListRow(oldCursor - _listScrollTop, oldCursor, false);
          drawListRow(_listCursor - _listScrollTop, _listCursor, true);
        }
        return WifiUiAction::NONE;
      }

      if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
        abort();
        return WifiUiAction::EXIT_TO_SETTINGS;
      }

      if (ev.clicked == HardwareButton::OK) {
        if (_listCursor == 0) {
          startAsyncScan(nowMs);
          return WifiUiAction::NONE;
        }
        const ScanEntry& sel = _scans[_listCursor - 1];
        strlcpy(_targetSsid, sel.ssid, sizeof(_targetSsid));
        _targetEncrypted = sel.encrypted;

        char savedPass[65];
        if (findSavedPassword(sel.ssid, savedPass, sizeof(savedPass))) {
          strlcpy(_passwordBuf, savedPass, sizeof(_passwordBuf));
          _choiceCursor = 0;
          _state = SubState::SAVED_CHOICE;
          _needsFullRedraw = true;
        } else if (!sel.encrypted) {
          startConnect(sel.ssid, "", nowMs);
        } else {
          _passwordBuf[0] = '\0';
          _oskMode = 0;
          _oskCursor = 0;
          _state = SubState::OSK;
          _needsFullRedraw = true;
        }
      }
      return WifiUiAction::NONE;
    }

    case SubState::SAVED_CHOICE:
      if (ev.repeated == HardwareButton::UP || ev.repeated == HardwareButton::DOWN) {
        _choiceCursor = (_choiceCursor == 0) ? 1 : 0;
        if (!_needsFullRedraw) drawSavedChoiceButtons();
        return WifiUiAction::NONE;
      }
      if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
        _state = SubState::SSID_LIST;
        _needsFullRedraw = true;
        return WifiUiAction::NONE;
      }
      if (ev.clicked == HardwareButton::OK) {
        if (_choiceCursor == 0) {
          startConnect(_targetSsid, _passwordBuf, nowMs);
        } else {
          _passwordBuf[0] = '\0';
          _oskMode = 0;
          _oskCursor = 0;
          _state = SubState::OSK;
          _needsFullRedraw = true;
        }
      }
      return WifiUiAction::NONE;

    case SubState::OSK: {
      // Navigasi D-Pad 2D di keyboard (mendukung auto-repeat saat ditahan):
      // UP = naik 1 baris, DOWN = turun 1 baris, BACK = kiri, OK = kanan
      if (ev.repeated == HardwareButton::UP || ev.repeated == HardwareButton::DOWN ||
          ev.repeated == HardwareButton::BACK || ev.repeated == HardwareButton::OK) {
        const uint8_t oldIdx = _oskCursor;
        _oskCursor = oskMoveCursor(ev.repeated);
        if (!_needsFullRedraw && oldIdx != _oskCursor) {
          drawOskItem(oldIdx, false);
          drawOskItem(_oskCursor, true);
        }
        return WifiUiAction::NONE;
      }

      // START klik singkat = tekan/pilih karakter atau tombol aksi tersorot!
      // (START tahan >1.5s tetap konsisten ditangani global di main.cpp sebagai SOS_MANUAL)
      if (ev.clicked == HardwareButton::START) {
        const char* chars = oskCharset();
        const uint8_t charCount = static_cast<uint8_t>(strlen(chars));
        if (_oskCursor < charCount) {
          const size_t len = strlen(_passwordBuf);
          if (len + 1 < sizeof(_passwordBuf)) {
            _passwordBuf[len] = chars[_oskCursor];
            _passwordBuf[len + 1] = '\0';
            if (!_needsFullRedraw) drawOskPasswordBox();
          }
        } else {
          const uint8_t actIdx = static_cast<uint8_t>(_oskCursor - charCount);
          if (actIdx == 0) {
            // [MODE]: ganti mode karakter (abc -> ABC -> 123 -> !@#)
            _oskMode = static_cast<uint8_t>((_oskMode + 1) % 4);
            _oskCursor = static_cast<uint8_t>(strlen(oskCharset()));  // tetap di tombol [MODE]
            if (!_needsFullRedraw) {
              drawOskModeBadge();
              drawOskGridAll();
            }
          } else if (actIdx == 1) {
            // [DEL]: hapus 1 karakter
            const size_t len = strlen(_passwordBuf);
            if (len > 0) {
              _passwordBuf[len - 1] = '\0';
              if (!_needsFullRedraw) drawOskPasswordBox();
            }
          } else if (actIdx == 2) {
            // [BTL]: batal kembali ke daftar SSID
            _state = SubState::SSID_LIST;
            _needsFullRedraw = true;
          } else {
            // [CONN]: sambungkan ke Wi-Fi
            startConnect(_targetSsid, _passwordBuf, nowMs);
          }
        }
      }
      return WifiUiAction::NONE;
    }

    case SubState::CONNECTING:
      if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
        WiFi.disconnect(false, false);
        _state = SubState::SSID_LIST;
        _needsFullRedraw = true;
      }
      return WifiUiAction::NONE;

    case SubState::RESULT_OK:
      if (ev.clicked == HardwareButton::OK || ev.clicked == HardwareButton::BACK) {
        _active = false;
        return WifiUiAction::CONNECTED_GO_HOME;
      }
      return WifiUiAction::NONE;

    case SubState::RESULT_FAIL:
      if (ev.repeated == HardwareButton::UP || ev.repeated == HardwareButton::DOWN) {
        _choiceCursor = (_choiceCursor == 0) ? 1 : 0;
        if (!_needsFullRedraw) drawResultFailButtons();
        return WifiUiAction::NONE;
      }
      if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
        _state = SubState::SSID_LIST;
        _needsFullRedraw = true;
        return WifiUiAction::NONE;
      }
      if (ev.clicked == HardwareButton::OK) {
        if (_choiceCursor == 0) {
          // Ulangi Ketik -> buka OSK
          _oskCursor = 0;
          _state = SubState::OSK;
          _needsFullRedraw = true;
        } else {
          _state = SubState::SSID_LIST;
          _needsFullRedraw = true;
        }
      }
      return WifiUiAction::NONE;
  }

  return WifiUiAction::NONE;
}

// ============================================================================
// Non-Blocking Update Loop
// ============================================================================
WifiUiAction WifiUi::update(uint32_t nowMs) {
  if (!_active) return WifiUiAction::NONE;

  if (_state == SubState::SCANNING) {
    const int16_t status = WiFi.scanComplete();
    if (status == WIFI_SCAN_FAILED && (nowMs - _stateEnterMs < 3500UL)) {
      // Coba ulang scan jika driver Wi-Fi masih sibuk saat pertama kali dipanggil
      WiFi.disconnect(false, false);
      WiFi.scanDelete();
      WiFi.scanNetworks(true, false);
    } else if (status >= 0 || (status != WIFI_SCAN_RUNNING && (nowMs - _stateEnterMs > 7000UL))) {
      collectScanResults();
    } else if (nowMs - _lastAnimMs >= 350UL && !_needsFullRedraw) {
      _lastAnimMs = nowMs;
      _animStep = (_animStep + 1) % 4;
      const UiTheme& th = g_display.theme();
      char dots[8] = "   ";
      for (uint8_t i = 0; i < _animStep; ++i) dots[i] = '.';
      char msg[24];
      snprintf(msg, sizeof(msg), "Memindai%s", dots);
      g_display.tft().fillRect(24, 118, 192, 24, th.card);
      g_display.drawCenteredText(DisplayUi::fontUi(), 24, 118, 192, 24, msg, th.accent);
    }
  } else if (_state == SubState::CONNECTING) {
    if (WiFi.status() == WL_CONNECTED) {
      const String ip = WiFi.localIP().toString();
      strlcpy(_connectedIp, ip.c_str(), sizeof(_connectedIp));

      // Simpan ke daftar 5 profil ("lansia_wifi") & kredensial aktif ("lansia_cfg")
      saveProfile(_targetSsid, _passwordBuf);
      const NetworkCredentials curCreds = g_firebaseSync.getCredentials();
      g_firebaseSync.saveWifiCredentials(_targetSsid, _passwordBuf, curCreds.device_id, false);

      _state = SubState::RESULT_OK;
      _stateEnterMs = nowMs;
      _needsFullRedraw = true;
    } else if (nowMs - _stateEnterMs >= WIFI_CONNECT_TIMEOUT_MS ||
               WiFi.status() == WL_CONNECT_FAILED) {
      WiFi.disconnect(false, false);
      _choiceCursor = 0;
      _state = SubState::RESULT_FAIL;
      _stateEnterMs = nowMs;
      _needsFullRedraw = true;
    } else if (nowMs - _lastAnimMs >= 350UL && !_needsFullRedraw) {
      _lastAnimMs = nowMs;
      _animStep = (_animStep + 1) % 4;
      const UiTheme& th = g_display.theme();
      const uint32_t remS = (WIFI_CONNECT_TIMEOUT_MS - (nowMs - _stateEnterMs) + 999UL) / 1000UL;
      char msg[28];
      snprintf(msg, sizeof(msg), "Menyambung... (%lus)", static_cast<unsigned long>(remS));
      g_display.tft().fillRect(20, 126, 200, 24, th.card);
      g_display.drawCenteredText(DisplayUi::fontUi(), 20, 126, 200, 24, msg, th.accent);
    }
  } else if (_state == SubState::RESULT_OK) {
    if (nowMs - _stateEnterMs >= 2000UL) {
      _active = false;
      return WifiUiAction::CONNECTED_GO_HOME;
    }
  }

  if (_needsFullRedraw) {
    _needsFullRedraw = false;
    switch (_state) {
      case SubState::SCANNING:     drawScanningFull(); break;
      case SubState::SSID_LIST:    drawListFull(); break;
      case SubState::SAVED_CHOICE: drawSavedChoiceFull(); break;
      case SubState::OSK:          drawOskFull(); break;
      case SubState::CONNECTING:   drawConnectingFull(); break;
      case SubState::RESULT_OK:    drawResultOkFull(); break;
      case SubState::RESULT_FAIL:  drawResultFailFull(); break;
    }
  }

  return WifiUiAction::NONE;
}

// ============================================================================
// Renderers (FreeFonts + Partial Redraw Anti-Kedip)
// ============================================================================
void WifiUi::drawScanningFull() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  tft.fillScreen(th.bg);
  g_display.drawCenteredText(DisplayUi::fontUi(), 14, 12, 212, 22, "PILIH WI-FI", th.text);
  tft.fillRoundRect(14, 48, 212, 130, 12, th.card);
  g_display.drawWifiArcs(120, 98, 3, th.accent, th.divider, false);
  g_display.drawCenteredText(DisplayUi::fontUi(), 24, 118, 192, 24, "Memindai...", th.accent);
  g_display.drawCenteredText(DisplayUi::fontUi(), 14, 202, 212, 24, "[BATAL] Kembali", th.subtext);
}

void WifiUi::drawListFull() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  tft.fillScreen(th.bg);

  char hdr[20];
  snprintf(hdr, sizeof(hdr), "WI-FI (%u)", _scanCount);
  g_display.drawLeftText(DisplayUi::fontUi(), 14, 10, 22, hdr, th.text);
  g_display.drawRightAlignedText(DisplayUi::fontUi(), 226, 10, 22, "OK:Pilih", th.accent);

  const uint8_t totalItems = static_cast<uint8_t>(_scanCount + 1);
  for (uint8_t slot = 0; slot < kVisibleListRows; ++slot) {
    const uint8_t idx = static_cast<uint8_t>(_listScrollTop + slot);
    if (idx >= totalItems) break;
    drawListRow(slot, idx, idx == _listCursor);
  }

  g_display.drawCenteredText(DisplayUi::fontUi(), 14, 214, 212, 20, "UP/DN:Geser  BCK:Menu", th.subtext);
}

void WifiUi::drawListRow(uint8_t visibleSlot, uint8_t itemIdx, bool selected) {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  const int16_t y = 40 + static_cast<int16_t>(visibleSlot) * 42;
  const uint16_t bgCol = selected ? th.selBg : th.card;
  const uint16_t fgCol = selected ? th.selText : th.text;

  tft.fillRoundRect(14, y, 212, 36, 10, bgCol);

  if (itemIdx == 0) {
    g_display.drawCenteredText(DisplayUi::fontUi(), 14, y, 212, 36, "[Scan Ulang]", fgCol);
    return;
  }

  const ScanEntry& e = _scans[itemIdx - 1];
  char label[15];
  strlcpy(label, e.ssid, sizeof(label));
  if (strlen(e.ssid) > 13) {
    label[12] = '.';
    label[13] = '.';
    label[14] = '\0';
  }

  // Titik kecil di kiri jika profil SSID sudah tersimpan di NVS
  int16_t textX = 24;
  if (e.saved) {
    tft.fillCircle(23, y + 18, 3, selected ? th.selText : th.okPill);
    textX = 32;
  }
  g_display.drawLeftText(DisplayUi::fontUi(), textX, y, 36, label, fgCol);

  // Ikon gembok jika terenkripsi + ikon sinyal 3 busur di kanan
  if (e.encrypted) {
    g_display.drawLockIcon(180, y + 12, fgCol);
  }
  g_display.drawWifiArcs(209, y + 24, scanRssiToBars(e.rssi), fgCol,
                         selected ? th.bg : th.divider, false);
}

void WifiUi::drawSavedChoiceFull() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  tft.fillScreen(th.bg);

  g_display.drawCenteredText(DisplayUi::fontUi(), 14, 14, 212, 22, "WI-FI TERSIMPAN", th.accent);
  tft.fillRoundRect(14, 44, 212, 56, 12, th.card);
  char ssidTrim[17];
  strlcpy(ssidTrim, _targetSsid, sizeof(ssidTrim));
  g_display.drawCenteredText(DisplayUi::fontUi(), 18, 52, 204, 22, ssidTrim, th.text);
  g_display.drawCenteredText(DisplayUi::fontUi(), 18, 74, 204, 20, "Password tersimpan di alat", th.subtext);

  drawSavedChoiceButtons();
  g_display.drawCenteredText(DisplayUi::fontUi(), 14, 214, 212, 20, "OK:Pilih  BCK:Kembali", th.subtext);
}

void WifiUi::drawSavedChoiceButtons() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();

  const char* opts[2] = {"Hubungkan", "Ganti Password"};
  for (uint8_t i = 0; i < 2; ++i) {
    const int16_t y = 114 + static_cast<int16_t>(i) * 46;
    const bool sel = (_choiceCursor == i);
    tft.fillRoundRect(14, y, 212, 38, 10, sel ? th.selBg : th.card);
    g_display.drawCenteredText(DisplayUi::fontUi(), 14, y, 212, 38, opts[i],
                               sel ? th.selText : th.text);
  }
}

// ============================================================================
// ON-SCREEN KEYBOARD (OSK) 5 TOMBOL — Navigasi D-Pad 2D + START Pilih
// UP=Naik, DOWN=Turun, BACK=Kiri, OK=Kanan, START(singkat)=Pilih
// ============================================================================
const char* WifiUi::oskCharset() const {
  return kOskCharsets[_oskMode % 4];
}

uint8_t WifiUi::oskItemCount() const {
  // Karakter + 4 tombol aksi: [MODE], [DEL], [BTL], [CONN]
  return static_cast<uint8_t>(strlen(oskCharset()) + 4);
}

uint8_t WifiUi::oskCharRowCount() const {
  const uint8_t charCount = static_cast<uint8_t>(strlen(oskCharset()));
  return static_cast<uint8_t>((charCount + kOskCols - 1) / kOskCols);
}

uint8_t WifiUi::oskMoveCursor(HardwareButton dir) const {
  const uint8_t charCount = static_cast<uint8_t>(strlen(oskCharset()));
  const uint8_t charRows = oskCharRowCount();
  const bool inActions = (_oskCursor >= charCount);

  if (inActions) {
    const uint8_t actIdx = static_cast<uint8_t>(_oskCursor - charCount);  // 0..3
    static const uint8_t kActToCol[4] = {0, 2, 4, 6};

    if (dir == HardwareButton::BACK) {  // Kiri
      return static_cast<uint8_t>(charCount + ((actIdx + 3) % 4));
    }
    if (dir == HardwareButton::OK) {    // Kanan
      return static_cast<uint8_t>(charCount + ((actIdx + 1) % 4));
    }
    if (dir == HardwareButton::UP) {    // Naik ke baris karakter terbawah
      const uint8_t targetRow = static_cast<uint8_t>(charRows - 1);
      uint8_t targetIdx = static_cast<uint8_t>(targetRow * kOskCols + kActToCol[actIdx]);
      if (targetIdx >= charCount) targetIdx = static_cast<uint8_t>(charCount - 1);
      return targetIdx;
    }
    // DOWN: wrap ke baris karakter paling atas (row 0)
    return kActToCol[actIdx];
  }

  // Sedang di dalam grid karakter (row 0..charRows-1, col 0..6)
  const uint8_t row = static_cast<uint8_t>(_oskCursor / kOskCols);
  const uint8_t col = static_cast<uint8_t>(_oskCursor % kOskCols);
  const uint8_t rowStart = static_cast<uint8_t>(row * kOskCols);
  const uint8_t rowLen = (rowStart + kOskCols <= charCount)
                             ? kOskCols
                             : static_cast<uint8_t>(charCount - rowStart);

  if (dir == HardwareButton::BACK) {  // Kiri dalam baris (wrap)
    const uint8_t nextCol = (col == 0) ? static_cast<uint8_t>(rowLen - 1) : static_cast<uint8_t>(col - 1);
    return static_cast<uint8_t>(rowStart + nextCol);
  }
  if (dir == HardwareButton::OK) {    // Kanan dalam baris (wrap)
    const uint8_t nextCol = (col + 1 >= rowLen) ? 0 : static_cast<uint8_t>(col + 1);
    return static_cast<uint8_t>(rowStart + nextCol);
  }

  auto colToAction = [](uint8_t c) -> uint8_t {
    if (c <= 1) return 0;  // [MODE]
    if (c <= 3) return 1;  // [DEL]
    if (c == 4) return 2;  // [BTL]
    return 3;              // [CONN]
  };

  if (dir == HardwareButton::UP) {
    if (row == 0) {
      return static_cast<uint8_t>(charCount + colToAction(col));
    }
    return static_cast<uint8_t>((row - 1) * kOskCols + col);
  }

  // DOWN
  if (row + 1 >= charRows) {
    return static_cast<uint8_t>(charCount + colToAction(col));
  }
  uint8_t nextIdx = static_cast<uint8_t>((row + 1) * kOskCols + col);
  if (nextIdx >= charCount) nextIdx = static_cast<uint8_t>(charCount - 1);
  return nextIdx;
}

void WifiUi::drawOskFull() {
  const UiTheme& th = g_display.theme();
  g_display.tft().fillScreen(th.bg);

  // Atas kiri: nama SSID singkat
  char ssidTrim[14];
  strlcpy(ssidTrim, _targetSsid, sizeof(ssidTrim));
  g_display.drawLeftText(DisplayUi::fontUi(), 14, 6, 22, ssidTrim, th.text);

  drawOskModeBadge();
  drawOskPasswordBox();
  drawOskGridAll();

  // Petunjuk mini D-Pad + START di bawah
  g_display.drawCenteredText(DisplayUi::fontUi(), 6, 215, 228, 20,
                             "D-Pad:Geser  STR:Pilih", th.subtext);
}

void WifiUi::drawOskModeBadge() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  tft.fillRoundRect(172, 6, 54, 22, 7, th.accent);
  g_display.drawCenteredText(DisplayUi::fontUi(), 172, 6, 54, 22,
                             kOskModeNames[_oskMode % 4], th.bg);
}

void WifiUi::drawOskPasswordBox() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();

  tft.fillRoundRect(14, 32, 212, 28, 8, th.card);
  tft.drawRoundRect(14, 32, 212, 28, 8, th.divider);

  // Tampilkan maksimal 16 karakter terakhir + kursor '_'
  char vis[19];
  const size_t len = strlen(_passwordBuf);
  const size_t start = (len > 16) ? (len - 16) : 0;
  snprintf(vis, sizeof(vis), "%s_", _passwordBuf + start);
  g_display.drawLeftText(DisplayUi::fontMono(), 20, 32, 28, vis, th.text);
}

void WifiUi::drawOskGridAll() {
  const UiTheme& th = g_display.theme();
  g_display.tft().fillRect(12, 64, 216, 148, th.bg);
  const uint8_t total = oskItemCount();
  for (uint8_t i = 0; i < total; ++i) {
    drawOskItem(i, i == _oskCursor);
  }
}

void WifiUi::drawOskItem(uint8_t idx, bool selected) {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  const char* chars = oskCharset();
  const uint8_t charCount = static_cast<uint8_t>(strlen(chars));

  if (idx < charCount) {
    const uint8_t row = idx / kOskCols;
    const uint8_t col = idx % kOskCols;
    const int16_t x = 16 + static_cast<int16_t>(col) * 30;
    const int16_t y = 66 + static_cast<int16_t>(row) * 27;

    tft.fillRoundRect(x, y, 28, 25, 6, selected ? th.selBg : th.card);
    char chStr[2] = {chars[idx], '\0'};
    g_display.drawCenteredText(DisplayUi::fontMono(), x, y, 28, 25, chStr,
                               selected ? th.selText : th.text);
    return;
  }

  // Baris Aksi Bawah (y: 178..208, total lebar 212 px: 50 + 4 + 46 + 4 + 46 + 4 + 58)
  const uint8_t actIdx = static_cast<uint8_t>(idx - charCount);
  if (actIdx == 0) {
    // [MODE]: abc / ABC / 123 / !@#
    const uint16_t bgCol = selected ? th.selBg : th.card;
    const uint16_t fgCol = selected ? th.selText : th.accent;
    tft.fillRoundRect(14, 178, 50, 30, 8, bgCol);
    g_display.drawCenteredText(DisplayUi::fontUi(), 14, 178, 50, 30,
                               kOskModeNames[_oskMode % 4], fgCol);
  } else if (actIdx == 1) {
    // [DEL]: hapus 1 karakter
    const uint16_t bgCol = selected ? kStatusAmber : th.card;
    const uint16_t fgCol = selected ? hex565(0x1C1917) : th.text;
    tft.fillRoundRect(68, 178, 46, 30, 8, bgCol);
    g_display.drawCenteredText(DisplayUi::fontUi(), 68, 178, 46, 30, "DEL", fgCol);
  } else if (actIdx == 2) {
    // [BTL]: batal ke daftar SSID
    const uint16_t bgCol = selected ? kStatusRed : th.card;
    const uint16_t fgCol = selected ? kWhite : th.subtext;
    tft.fillRoundRect(118, 178, 46, 30, 8, bgCol);
    g_display.drawCenteredText(DisplayUi::fontUi(), 118, 178, 46, 30, "BTL", fgCol);
  } else {
    // [CONN]: sambungkan Wi-Fi
    const uint16_t bgCol = selected ? th.okPill : th.card;
    const uint16_t fgCol = selected ? th.okText : th.okPill;
    tft.fillRoundRect(168, 178, 58, 30, 8, bgCol);
    g_display.drawCenteredText(DisplayUi::fontUi(), 168, 178, 58, 30, "CONN", fgCol);
  }
}

void WifiUi::drawConnectingFull() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  tft.fillScreen(th.bg);
  g_display.drawCenteredText(DisplayUi::fontUi(), 14, 14, 212, 22, "MENYAMBUNGKAN", th.text);
  tft.fillRoundRect(14, 48, 212, 130, 12, th.card);

  char ssidTrim[17];
  strlcpy(ssidTrim, _targetSsid, sizeof(ssidTrim));
  g_display.drawCenteredText(DisplayUi::fontUi(), 18, 66, 204, 24, ssidTrim, th.text);
  g_display.drawWifiArcs(120, 114, 3, th.accent, th.divider, false);
  g_display.drawCenteredText(DisplayUi::fontUi(), 20, 126, 200, 24, "Menyambung... (12s)", th.accent);

  g_display.drawCenteredText(DisplayUi::fontUi(), 14, 202, 212, 24, "[BATAL] Hentikan", th.subtext);
}

void WifiUi::drawResultOkFull() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  tft.fillScreen(th.bg);
  tft.fillRoundRect(14, 42, 212, 152, 12, th.okPill);
  g_display.drawCheckmark(111, 58, th.okText);
  g_display.drawCenteredText(DisplayUi::fontBadge(), 14, 88, 212, 32, "TERHUBUNG!", th.okText);
  g_display.drawCenteredText(DisplayUi::fontMono(), 18, 128, 204, 24, _connectedIp, th.okText);
  g_display.drawCenteredText(DisplayUi::fontUi(), 18, 158, 204, 22, "Tersimpan ke NVS", th.okText);
}

void WifiUi::drawResultFailFull() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  tft.fillScreen(th.bg);
  g_display.drawCenteredText(DisplayUi::fontUi(), 14, 14, 212, 22, "KONEKSI GAGAL", kStatusRed);
  tft.fillRoundRect(14, 44, 212, 54, 12, th.card);
  g_display.drawCenteredText(DisplayUi::fontUi(), 18, 52, 204, 20, "Gagal / Password Salah", kStatusRed);
  char ssidTrim[17];
  strlcpy(ssidTrim, _targetSsid, sizeof(ssidTrim));
  g_display.drawCenteredText(DisplayUi::fontUi(), 18, 74, 204, 20, ssidTrim, th.subtext);

  drawResultFailButtons();
}

void WifiUi::drawResultFailButtons() {
  const UiTheme& th = g_display.theme();
  auto& tft = g_display.tft();
  const char* opts[2] = {"Ulangi Ketik", "Kembali"};
  for (uint8_t i = 0; i < 2; ++i) {
    const int16_t y = 114 + static_cast<int16_t>(i) * 46;
    const bool sel = (_choiceCursor == i);
    tft.fillRoundRect(14, y, 212, 38, 10, sel ? th.selBg : th.card);
    g_display.drawCenteredText(DisplayUi::fontUi(), 14, y, 212, 38, opts[i],
                               sel ? th.selText : th.text);
  }
}
