#ifndef EEPROM_STORAGE_H
#define EEPROM_STORAGE_H

#include <Arduino.h>
#include "types.h"

class EepromStorage {
 public:
  static constexpr uint16_t kRingCapacity = 256;

  EepromStorage();

  // Deteksi CAT24C256 di 0x50, muat threshold config & header ring-buffer (pakai g_i2cMutex)
  bool begin(ThresholdConfig& outConfig);

  bool isAvailable() const { return _available; }

  // Baca & simpan konfigurasi threshold dinamis (dengan magic byte & CRC-16)
  bool loadConfig(ThresholdConfig& outConfig);
  bool saveConfig(const ThresholdConfig& cfg);

  // Antrean ring-buffer log darurat offline di CAT24C256
  bool pushOfflineRecord(const HistoryRecord& rec);
  bool peekOfflineRecord(HistoryRecord& outRec);
  bool popOfflineRecord();
  bool clearOfflineQueue();

  uint16_t getPendingCount() const { return _pendingCount; }

 private:
  bool probeLocked();
  bool writeBytesLocked(uint16_t memAddr, const uint8_t* data, size_t len);
  bool readBytesLocked(uint16_t memAddr, uint8_t* data, size_t len);
  bool loadRingHeaderLocked();
  bool saveRingHeaderLocked();
  static uint16_t calcCrc16(const uint8_t* data, size_t len);
  static ThresholdConfig sanitizeConfig(const ThresholdConfig& in);

  bool _available;
  uint16_t _head;
  uint16_t _tail;
  uint16_t _pendingCount;
  uint32_t _totalWritten;
};

extern EepromStorage g_eeprom;

#endif // EEPROM_STORAGE_H
