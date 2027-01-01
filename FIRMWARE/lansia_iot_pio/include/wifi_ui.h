#ifndef WIFI_UI_H
#define WIFI_UI_H

#include <Arduino.h>
#include "config_pins.h"
#include "io_peripherals.h"
#include "types.h"

enum class WifiUiAction : uint8_t {
  NONE = 0,
  EXIT_TO_SETTINGS = 1,
  CONNECTED_GO_HOME = 2
};

class WifiUi {
 public:
  WifiUi();

  // Manajemen maksimal 5 profil SSID+Password di NVS (namespace "lansia_wifi")
  static uint8_t loadProfiles(WifiProfile* outProfiles, uint8_t maxCount);
  static bool findSavedPassword(const char* ssid, char* passOut, size_t passSz);
  static bool saveProfile(const char* ssid, const char* pass);

  // Masuk ke submenu Pilih Wi-Fi (memulai WiFi.scanNetworks(true) non-blocking)
  void enter(uint32_t nowMs);

  // Keluar paksa (mis. saat Safety Override darurat) — bebaskan buffer scan
  void abort();

  bool isActive() const { return _active; }

  // Tangani input tombol non-blocking (klik singkat, long-press, auto-repeat)
  WifiUiAction handleButton(const ButtonEvent& ev, uint32_t nowMs);

  // Polling status scan async & proses koneksi Wi-Fi non-blocking
  WifiUiAction update(uint32_t nowMs);

  void forceRedraw() { _needsFullRedraw = true; }

 private:
  enum class SubState : uint8_t {
    SCANNING = 0,
    SSID_LIST = 1,
    SAVED_CHOICE = 2,
    OSK = 3,
    CONNECTING = 4,
    RESULT_OK = 5,
    RESULT_FAIL = 6
  };

  struct ScanEntry {
    char ssid[33];
    int32_t rssi;
    bool encrypted;
    bool saved;
  };

  void startAsyncScan(uint32_t nowMs);
  void collectScanResults();
  void startConnect(const char* ssid, const char* pass, uint32_t nowMs);

  // Renderers dengan partial redraw anti-kedip
  void drawScanningFull();
  void drawListFull();
  void drawListRow(uint8_t visibleSlot, uint8_t itemIdx, bool selected);
  void drawSavedChoiceFull();
  void drawSavedChoiceButtons();

  void drawOskFull();
  void drawOskModeBadge();
  void drawOskPasswordBox();
  void drawOskGridAll();
  void drawOskItem(uint8_t idx, bool selected);
  uint8_t oskItemCount() const;
  uint8_t oskCharRowCount() const;
  uint8_t oskMoveCursor(HardwareButton dir) const;
  const char* oskCharset() const;

  void drawConnectingFull();
  void drawResultOkFull();
  void drawResultFailFull();
  void drawResultFailButtons();

  bool _active;
  SubState _state;
  bool _needsFullRedraw;

  ScanEntry _scans[WIFI_SCAN_MAX_RESULTS];
  uint8_t _scanCount;
  uint8_t _listCursor;    // 0 = [Scan Ulang], 1.._scanCount = SSID
  uint8_t _listScrollTop;

  char _targetSsid[33];
  char _passwordBuf[65];
  bool _targetEncrypted;
  uint8_t _choiceCursor;  // 0 = Hubungkan / Ulangi Ketik, 1 = Ganti Password / Kembali

  uint8_t _oskMode;       // 0=abc, 1=ABC, 2=123, 3=!@#
  uint8_t _oskCursor;

  uint32_t _stateEnterMs;
  uint32_t _lastAnimMs;
  uint8_t _animStep;
  char _connectedIp[20];
};

extern WifiUi g_wifiUi;

#endif  // WIFI_UI_H
