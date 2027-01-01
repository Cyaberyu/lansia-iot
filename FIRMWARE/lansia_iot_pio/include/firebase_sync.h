#ifndef FIREBASE_SYNC_H
#define FIREBASE_SYNC_H

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include "types.h"

// Callback eksekusi command downlink (dipakai bersama oleh Firebase & Serial Bridge)
typedef CommandAckPacket (*CommandExecutorFn)(const DownlinkCommand& cmd);

class FirebaseSync {
 public:
  FirebaseSync();

  // Muat kredensial & konfigurasi IP (DHCP/Static) dari NVS lalu mulai task Core 0
  bool begin(CommandExecutorFn cmdHandler);

  // Simpan kredensial Wi-Fi & Device ID ke NVS Preferences
  bool saveWifiCredentials(const char* ssid, const char* pass, const char* deviceId,
                           bool triggerReconnect = true);

  // Simpan & terapkan konfigurasi IP (DHCP vs Static IP)
  bool saveIpConfig(const IpConfig& cfg);
  IpConfig getIpConfig() const;
  void applySavedIpConfig() const;

  // Pause/Resume sesi Firebase sementara (membebaskan heap BearSSL saat AP Portal / OTA / Wi-Fi UI)
  void setPaused(bool paused);
  bool isPaused() const;

  // Antrekan Cloud HTTPS OTA untuk dieksekusi Core 0 setelah ACK terkirim & SSL Firebase ditutup
  void requestCloudOta(const char* url, const char* cmdId = nullptr);

  // Kirim snapshot /live ke worker Core 0 (urgent=true -> kirim instan <50 ms)
  void enqueueLive(const LiveTelemetryPacket& pkt, bool urgent);

  // Kirim record /history ke worker Core 0 (otomatis fallback ke EEPROM jika offline)
  void enqueueHistory(const HistoryRecord& rec);

  // Sinkronkan perubahan threshold/countdown dari layar alat ke RTDB `/devices/{id}/config`
  void enqueueSharedConfig(const ThresholdConfig& cfg);

  // Waktu epoch UTC ms dari NTP (0 jika NTP belum sinkron)
  uint64_t getEpochMs() const;
  bool isNtpSynced() const;

  // Status konektivitas thread-safe
  NetworkStatus getStatus() const;
  NetworkCredentials getCredentials() const;
  bool isOnline() const;

  // Dipanggil secara internal oleh FreeRTOS network task Core 0
  void taskLoop();

 private:
  void loadCredentialsAndIpFromNvs();
  void releaseFirebaseSockets();
  void handleWifiState(uint32_t nowMs);
  void initFirebaseClient();
  void ensureCommandStream(uint32_t nowMs);
  void processCommandStream();
  void pollCommandsFallback(uint32_t nowMs);
  void handleCommandJsonObject(JsonVariantConst obj, const char* fallbackCmdId);
  void sendAckAndDeleteCommand(const CommandAckPacket& ack);
  bool uploadLivePacket(const LiveTelemetryPacket& pkt);
  bool uploadPresence(uint64_t tsMs);
  bool pushHistoryRecord(const HistoryRecord& rec);
  void flushOneEepromRecord(uint32_t nowMs);

  CommandExecutorFn _cmdHandler;
  TaskHandle_t _taskHandle;
  QueueHandle_t _historyQueue;

  NetworkCredentials _creds;
  IpConfig _ipCfg;
  NetworkStatus _status;
  bool _credentialsDirty;
  bool _paused;
  bool _firebaseInitialized;
  bool _streamStarted;
  bool _ntpConfigured;

  // Pending Cloud OTA request
  bool _otaRequested;
  char _pendingOtaUrl[192];
  char _pendingOtaCmdId[64];

  // Pelacakan status kesehatan koneksi RTDB aktual (untuk indikator OK vs WF)
  uint32_t _lastFbSuccessMs;
  uint32_t _lastFbErrLogMs;
  uint8_t _consecutiveFbErrors;

  // Buffer latest /live packet (dilindungi g_stateMutex)
  LiveTelemetryPacket _pendingLive;
  bool _hasPendingLive;
  bool _pendingLiveUrgent;

  // Buffer sync /config (threshold & durasi alert yang diubah langsung di alat)
  ThresholdConfig _pendingSharedCfg;
  bool _hasPendingSharedCfg;

  uint32_t _lastWifiAttemptMs;
  uint32_t _lastHttpTimeAttemptMs;
  uint32_t _lastPresenceMs;
  uint32_t _lastStreamRetryMs;
  uint32_t _lastFallbackPollMs;
  uint32_t _lastEepromFlushMs;
};

extern FirebaseSync g_firebaseSync;

#endif  // FIREBASE_SYNC_H
