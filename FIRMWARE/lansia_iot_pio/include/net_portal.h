#ifndef NET_PORTAL_H
#define NET_PORTAL_H

#include <Arduino.h>
#include "types.h"

class NetPortal {
 public:
  enum class Mode : uint8_t {
    IDLE = 0,
    AP_PORTAL = 1,
    LOCAL_OTA = 2
  };

  NetPortal();

  // Mulai AP Portal sementara (SSID: LanSia-Setup, IP: 192.168.4.1) — otomatis pause Firebase
  bool startApPortal();

  // Mulai WebServer OTA Lokal pada http://<IP_ESP32>/update — otomatis pause Firebase
  bool startLocalOta();

  // Hentikan server aktif, pulihkan WIFI_STA, dan resume Firebase
  void stop();

  // Dipanggil dari loop Core 1 untuk memproses HTTP WebServer & restart terjadwal
  void update(uint32_t nowMs);

  // Dipanggil dari worker Core 0 SETELAH SSL Firebase dihentikan untuk Cloud HTTPS OTA
  bool runCloudOta(const char* url);

  Mode getMode() const { return _mode; }
  bool isApActive() const { return _mode == Mode::AP_PORTAL; }
  bool isLocalOtaActive() const { return _mode == Mode::LOCAL_OTA; }
  bool isRestartPending() const { return _restartAtMs != 0; }
  uint8_t getApClientCount() const;

  // Akses thread-safe status progres OTA untuk ST7789 & Safety Override
  OtaProgressState getOtaState() const;
  bool isOtaActive() const;
  bool isOtaWritingFlash() const;

  // Callback opsional untuk merender progress bar langsung saat upload lokal berlangsung
  typedef void (*OtaProgressUiCb)(const OtaProgressState& state);
  void setProgressUiCallback(OtaProgressUiCb cb) { _uiCb = cb; }

 private:
  void setOtaState(const OtaProgressState& st);
  void handleApRoot();
  void handleApStateJson();
  void handleApSave();
  void handleOtaPage();
  void handleOtaUploadDone();
  void handleOtaUploadChunk();

  Mode _mode;
  uint32_t _restartAtMs;
  size_t _otaExpectedBytes;
  uint8_t _lastReportedPct;
  OtaProgressState _otaState;
  OtaProgressUiCb _uiCb;
};

extern NetPortal g_netPortal;

#endif  // NET_PORTAL_H
