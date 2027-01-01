#ifndef SERIAL_BRIDGE_H
#define SERIAL_BRIDGE_H

#include <Arduino.h>
#include "firebase_sync.h"
#include "types.h"

class SerialBridge {
 public:
  SerialBridge();

  void begin(CommandExecutorFn cmdHandler);

  // Panggil non-blocking di loop Core 1 untuk membaca perintah JSON 1-baris dari USB-C
  void update();

  // Kirim 1-baris JSON /live ke Web Dashboard jika streaming serial aktif
  void emitLiveTelemetry(const LiveTelemetryPacket& pkt);

  // Kirim 1-baris log informasi (non-JSON, aman diabaikan oleh serialAdapter.ts)
  void logInfo(const char* msg);

  bool isStreamEnabled() const { return _streamEnabled; }
  void setStreamEnabled(bool enabled) { _streamEnabled = enabled; }

  uint32_t getLiveIntervalMs() const { return _liveIntervalMs; }

 private:
  void processLine(const char* line);
  void writeLineAtomic(const String& line);
  void handleSetWifi(JsonDocument& doc);
  void handleSerialStreamToggle(JsonDocument& doc);
  void handleSetInterval(JsonDocument& doc);
  void handleReadAdc();

  static constexpr size_t kRxBufSize = 512;

  CommandExecutorFn _cmdHandler;
  SemaphoreHandle_t _serialMutex;
  char _rxBuf[kRxBufSize];
  size_t _rxLen;
  bool _streamEnabled;
  uint32_t _liveIntervalMs;
};

extern SerialBridge g_serialBridge;

#endif // SERIAL_BRIDGE_H
