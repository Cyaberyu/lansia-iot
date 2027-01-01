#include "eeprom_storage.h"
#include "config_pins.h"

#include <Wire.h>
#include <math.h>

EepromStorage g_eeprom;

namespace {
constexpr uint16_t kAddrConfigBlock = 0x0000;  // Page 0 (64 bytes)
constexpr uint16_t kAddrRingHeader  = 0x0040;  // Page 1 (64 bytes)
constexpr uint16_t kAddrRingData    = 0x0080;  // Pages 2..129 (256 * 32B = 8192 bytes)

constexpr uint32_t kConfigMagic     = 0x4C414E53UL;  // "LANS"
constexpr uint32_t kRingMagic       = 0x4C4F4753UL;  // "LOGS"
constexpr uint16_t kStructVersion   = 1U;
constexpr size_t   kMaxI2cChunk     = 16U;           // Aman terhadap buffer Wire & page 64B

struct __attribute__((packed)) EepromConfigBlock {
  uint32_t magic;
  uint16_t version;
  float acc_threshold_g;
  float tilt_threshold_deg;
  uint8_t countdown_sec;
  uint8_t reserved[3];
  uint16_t crc16;
};

struct __attribute__((packed)) EepromRingHeader {
  uint32_t magic;
  uint16_t version;
  uint16_t head;
  uint16_t tail;
  uint16_t count;
  uint32_t total_written;
  uint16_t crc16;
};

struct __attribute__((packed)) EepromOfflineSlot {
  uint32_t seq;
  uint64_t ts_ms;
  uint8_t device_state;
  uint8_t batt_pct;
  int8_t wifi_rssi;
  uint8_t flags;
  int16_t acc_g_x100;
  int16_t lin_acc_g_x100;
  int16_t pitch_x10;
  int16_t roll_x10;
  uint16_t yaw_x10;
  uint32_t reserved;
  uint16_t crc16;
};

static_assert(sizeof(EepromConfigBlock) <= EEPROM_PAGE_SIZE, "Config block must fit in 1 EEPROM page");
static_assert(sizeof(EepromRingHeader)  <= EEPROM_PAGE_SIZE, "Ring header must fit in 1 EEPROM page");
static_assert(sizeof(EepromOfflineSlot) == 32, "Offline record must be exact 32 bytes (2 per 64B page)");

inline void eepromWriteCycleDelay() {
  if (xTaskGetSchedulerState() == taskSCHEDULER_RUNNING) {
    vTaskDelay(pdMS_TO_TICKS(EEPROM_WRITE_CYCLE_MS));
  } else {
    delay(EEPROM_WRITE_CYCLE_MS);
  }
}

inline int16_t clampInt16(float v) {
  if (v > 32767.0f) return 32767;
  if (v < -32768.0f) return -32768;
  return static_cast<int16_t>(roundf(v));
}
}  // namespace

EepromStorage::EepromStorage()
    : _available(false),
      _head(0),
      _tail(0),
      _pendingCount(0),
      _totalWritten(0) {}

uint16_t EepromStorage::calcCrc16(const uint8_t* data, size_t len) {
  uint16_t crc = 0xFFFFU;
  for (size_t i = 0; i < len; ++i) {
    crc ^= static_cast<uint16_t>(data[i]) << 8;
    for (uint8_t b = 0; b < 8; ++b) {
      if (crc & 0x8000U) {
        crc = static_cast<uint16_t>((crc << 1) ^ 0x1021U);
      } else {
        crc <<= 1;
      }
    }
  }
  return crc;
}

ThresholdConfig EepromStorage::sanitizeConfig(const ThresholdConfig& in) {
  ThresholdConfig out = in;
  if (!isfinite(out.acc_threshold_g) || out.acc_threshold_g < 1.20f || out.acc_threshold_g > 6.00f) {
    out.acc_threshold_g = DEFAULT_ACC_THRESHOLD_G;
  }
  if (!isfinite(out.tilt_threshold_deg) || out.tilt_threshold_deg < 30.0f || out.tilt_threshold_deg > 85.0f) {
    out.tilt_threshold_deg = DEFAULT_TILT_THRESHOLD_DEG;
  }
  if (out.countdown_sec < 3U || out.countdown_sec > 60U) {
    out.countdown_sec = DEFAULT_COUNTDOWN_SEC;
  }
  return out;
}

bool EepromStorage::probeLocked() {
  Wire.beginTransmission(EEPROM_I2C_ADDR);
  return (Wire.endTransmission() == 0);
}

bool EepromStorage::writeBytesLocked(uint16_t memAddr, const uint8_t* data, size_t len) {
  if ((uint32_t)memAddr + len > EEPROM_TOTAL_BYTES) return false;

  size_t offset = 0;
  while (offset < len) {
    const uint16_t currentAddr = static_cast<uint16_t>(memAddr + offset);
    const size_t pageRemain = EEPROM_PAGE_SIZE - (currentAddr % EEPROM_PAGE_SIZE);
    size_t chunk = len - offset;
    if (chunk > pageRemain) chunk = pageRemain;
    if (chunk > kMaxI2cChunk) chunk = kMaxI2cChunk;

    Wire.beginTransmission(EEPROM_I2C_ADDR);
    Wire.write(static_cast<uint8_t>((currentAddr >> 8) & 0xFF));
    Wire.write(static_cast<uint8_t>(currentAddr & 0xFF));
    Wire.write(data + offset, chunk);
    const uint8_t err = Wire.endTransmission();
    if (err != 0) {
      return false;
    }

    // Jeda wajib 5 ms siklus tulis halaman CAT24C256
    eepromWriteCycleDelay();
    offset += chunk;
  }
  return true;
}

bool EepromStorage::readBytesLocked(uint16_t memAddr, uint8_t* data, size_t len) {
  if ((uint32_t)memAddr + len > EEPROM_TOTAL_BYTES) return false;

  size_t offset = 0;
  while (offset < len) {
    const uint16_t currentAddr = static_cast<uint16_t>(memAddr + offset);
    size_t chunk = len - offset;
    if (chunk > kMaxI2cChunk) chunk = kMaxI2cChunk;

    Wire.beginTransmission(EEPROM_I2C_ADDR);
    Wire.write(static_cast<uint8_t>((currentAddr >> 8) & 0xFF));
    Wire.write(static_cast<uint8_t>(currentAddr & 0xFF));
    if (Wire.endTransmission(false) != 0) {
      return false;
    }

    const size_t got = Wire.requestFrom(static_cast<uint8_t>(EEPROM_I2C_ADDR), static_cast<uint8_t>(chunk));
    if (got != chunk) {
      return false;
    }
    for (size_t i = 0; i < chunk; ++i) {
      data[offset + i] = static_cast<uint8_t>(Wire.read());
    }
    offset += chunk;
  }
  return true;
}

bool EepromStorage::begin(ThresholdConfig& outConfig) {
  outConfig.acc_threshold_g = DEFAULT_ACC_THRESHOLD_G;
  outConfig.tilt_threshold_deg = DEFAULT_TILT_THRESHOLD_DEG;
  outConfig.countdown_sec = DEFAULT_COUNTDOWN_SEC;

  if (!g_i2cMutex) return false;
  if (xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(500)) != pdTRUE) {
    return false;
  }

  _available = probeLocked();
  if (!_available) {
    xSemaphoreGive(g_i2cMutex);
    Serial.println("[EEPROM] WARN: CAT24C256 not detected at 0x50 — running RAM-only fallback.");
    return false;
  }

  // 1. Muat header ring-buffer (inisialisasi bila belum pernah diformat)
  if (!loadRingHeaderLocked()) {
    _head = 0;
    _tail = 0;
    _pendingCount = 0;
    _totalWritten = 0;
    saveRingHeaderLocked();
  }
  xSemaphoreGive(g_i2cMutex);

  // 2. Muat threshold config (tulis nilai default jika belum valid)
  if (!loadConfig(outConfig)) {
    outConfig.acc_threshold_g = DEFAULT_ACC_THRESHOLD_G;
    outConfig.tilt_threshold_deg = DEFAULT_TILT_THRESHOLD_DEG;
    outConfig.countdown_sec = DEFAULT_COUNTDOWN_SEC;
    saveConfig(outConfig);
    Serial.println("[EEPROM] Initialized default threshold config in CAT24C256.");
  }

  Serial.printf("[EEPROM] CAT24C256 ready @ 0x%02X | thr=(%.2fg, %.1fdeg, %us) | pending=%u\n",
                EEPROM_I2C_ADDR, outConfig.acc_threshold_g, outConfig.tilt_threshold_deg,
                outConfig.countdown_sec, _pendingCount);
  return true;
}

bool EepromStorage::loadConfig(ThresholdConfig& outConfig) {
  if (!_available || !g_i2cMutex) return false;
  if (xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(I2C_MUTEX_TIMEOUT_MS * 3)) != pdTRUE) {
    return false;
  }

  EepromConfigBlock blk;
  memset(&blk, 0, sizeof(blk));
  const bool readOk = readBytesLocked(kAddrConfigBlock, reinterpret_cast<uint8_t*>(&blk), sizeof(blk));
  xSemaphoreGive(g_i2cMutex);

  if (!readOk) return false;
  if (blk.magic != kConfigMagic || blk.version != kStructVersion) return false;

  const uint16_t expectedCrc = calcCrc16(reinterpret_cast<const uint8_t*>(&blk),
                                         sizeof(EepromConfigBlock) - sizeof(uint16_t));
  if (blk.crc16 != expectedCrc) return false;

  ThresholdConfig loaded = {blk.acc_threshold_g, blk.tilt_threshold_deg, blk.countdown_sec};
  outConfig = sanitizeConfig(loaded);
  return true;
}

bool EepromStorage::saveConfig(const ThresholdConfig& cfg) {
  if (!_available || !g_i2cMutex) return false;

  const ThresholdConfig clean = sanitizeConfig(cfg);
  EepromConfigBlock blk;
  memset(&blk, 0, sizeof(blk));
  blk.magic = kConfigMagic;
  blk.version = kStructVersion;
  blk.acc_threshold_g = clean.acc_threshold_g;
  blk.tilt_threshold_deg = clean.tilt_threshold_deg;
  blk.countdown_sec = clean.countdown_sec;
  blk.crc16 = calcCrc16(reinterpret_cast<const uint8_t*>(&blk),
                        sizeof(EepromConfigBlock) - sizeof(uint16_t));

  if (xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(I2C_MUTEX_TIMEOUT_MS * 3)) != pdTRUE) {
    return false;
  }

  const bool writeOk = writeBytesLocked(kAddrConfigBlock, reinterpret_cast<const uint8_t*>(&blk), sizeof(blk));
  EepromConfigBlock verifyBlk;
  memset(&verifyBlk, 0, sizeof(verifyBlk));
  const bool verifyOk = writeOk &&
                        readBytesLocked(kAddrConfigBlock, reinterpret_cast<uint8_t*>(&verifyBlk), sizeof(verifyBlk)) &&
                        memcmp(&blk, &verifyBlk, sizeof(blk)) == 0;

  xSemaphoreGive(g_i2cMutex);
  return verifyOk;
}

bool EepromStorage::loadRingHeaderLocked() {
  EepromRingHeader hdr;
  memset(&hdr, 0, sizeof(hdr));
  if (!readBytesLocked(kAddrRingHeader, reinterpret_cast<uint8_t*>(&hdr), sizeof(hdr))) {
    return false;
  }
  if (hdr.magic != kRingMagic || hdr.version != kStructVersion) {
    return false;
  }
  const uint16_t expectedCrc = calcCrc16(reinterpret_cast<const uint8_t*>(&hdr),
                                         sizeof(EepromRingHeader) - sizeof(uint16_t));
  if (hdr.crc16 != expectedCrc) {
    return false;
  }
  if (hdr.head >= kRingCapacity || hdr.tail >= kRingCapacity || hdr.count > kRingCapacity) {
    return false;
  }

  _head = hdr.head;
  _tail = hdr.tail;
  _pendingCount = hdr.count;
  _totalWritten = hdr.total_written;
  return true;
}

bool EepromStorage::saveRingHeaderLocked() {
  EepromRingHeader hdr;
  memset(&hdr, 0, sizeof(hdr));
  hdr.magic = kRingMagic;
  hdr.version = kStructVersion;
  hdr.head = _head;
  hdr.tail = _tail;
  hdr.count = _pendingCount;
  hdr.total_written = _totalWritten;
  hdr.crc16 = calcCrc16(reinterpret_cast<const uint8_t*>(&hdr),
                        sizeof(EepromRingHeader) - sizeof(uint16_t));
  return writeBytesLocked(kAddrRingHeader, reinterpret_cast<const uint8_t*>(&hdr), sizeof(hdr));
}

bool EepromStorage::pushOfflineRecord(const HistoryRecord& rec) {
  if (!_available || !g_i2cMutex) return false;

  EepromOfflineSlot slot;
  memset(&slot, 0, sizeof(slot));
  slot.seq = rec.seq;
  slot.ts_ms = rec.ts_ms;
  slot.device_state = static_cast<uint8_t>(rec.device_state);
  slot.batt_pct = rec.batt_pct;
  slot.wifi_rssi = rec.wifi_rssi;
  slot.flags = 0x01;  // offline_sync = true
  slot.acc_g_x100 = clampInt16(rec.acc_g * 100.0f);
  slot.lin_acc_g_x100 = clampInt16(rec.linear_acc_g * 100.0f);
  slot.pitch_x10 = clampInt16(rec.pitch * 10.0f);
  slot.roll_x10 = clampInt16(rec.roll * 10.0f);
  float yawNorm = fmodf(rec.yaw, 360.0f);
  if (yawNorm < 0.0f) yawNorm += 360.0f;
  slot.yaw_x10 = static_cast<uint16_t>(roundf(yawNorm * 10.0f));
  slot.crc16 = calcCrc16(reinterpret_cast<const uint8_t*>(&slot),
                         sizeof(EepromOfflineSlot) - sizeof(uint16_t));

  if (xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(I2C_MUTEX_TIMEOUT_MS * 3)) != pdTRUE) {
    return false;
  }

  const uint16_t slotAddr = static_cast<uint16_t>(kAddrRingData + (_tail * sizeof(EepromOfflineSlot)));
  const bool ok = writeBytesLocked(slotAddr, reinterpret_cast<const uint8_t*>(&slot), sizeof(slot));
  if (ok) {
    _tail = static_cast<uint16_t>((_tail + 1U) % kRingCapacity);
    if (_pendingCount == kRingCapacity) {
      // Ring penuh: timpa record paling lama
      _head = static_cast<uint16_t>((_head + 1U) % kRingCapacity);
    } else {
      _pendingCount++;
    }
    _totalWritten++;
    saveRingHeaderLocked();
  }

  xSemaphoreGive(g_i2cMutex);
  return ok;
}

bool EepromStorage::peekOfflineRecord(HistoryRecord& outRec) {
  if (!_available || _pendingCount == 0 || !g_i2cMutex) return false;

  if (xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(I2C_MUTEX_TIMEOUT_MS * 3)) != pdTRUE) {
    return false;
  }

  EepromOfflineSlot slot;
  memset(&slot, 0, sizeof(slot));
  const uint16_t slotAddr = static_cast<uint16_t>(kAddrRingData + (_head * sizeof(EepromOfflineSlot)));
  const bool readOk = readBytesLocked(slotAddr, reinterpret_cast<uint8_t*>(&slot), sizeof(slot));
  if (!readOk) {
    xSemaphoreGive(g_i2cMutex);
    return false;
  }

  const uint16_t expectedCrc = calcCrc16(reinterpret_cast<const uint8_t*>(&slot),
                                         sizeof(EepromOfflineSlot) - sizeof(uint16_t));
  if (slot.crc16 != expectedCrc) {
    // Lewati slot rusak agar antrean tidak macet permanen
    _head = static_cast<uint16_t>((_head + 1U) % kRingCapacity);
    if (_pendingCount > 0) _pendingCount--;
    saveRingHeaderLocked();
    xSemaphoreGive(g_i2cMutex);
    return false;
  }

  xSemaphoreGive(g_i2cMutex);

  outRec.seq = slot.seq;
  outRec.ts_ms = slot.ts_ms;
  outRec.device_state = (slot.device_state <= static_cast<uint8_t>(DeviceState::CANCELLED))
                            ? static_cast<DeviceState>(slot.device_state)
                            : DeviceState::MONITORING;
  outRec.acc_g = static_cast<float>(slot.acc_g_x100) / 100.0f;
  outRec.linear_acc_g = static_cast<float>(slot.lin_acc_g_x100) / 100.0f;
  outRec.pitch = static_cast<float>(slot.pitch_x10) / 10.0f;
  outRec.roll = static_cast<float>(slot.roll_x10) / 10.0f;
  outRec.yaw = static_cast<float>(slot.yaw_x10) / 10.0f;
  outRec.batt_pct = slot.batt_pct;
  outRec.wifi_rssi = slot.wifi_rssi;
  outRec.offline_sync = true;
  return true;
}

bool EepromStorage::popOfflineRecord() {
  if (!_available || _pendingCount == 0 || !g_i2cMutex) return false;
  if (xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(I2C_MUTEX_TIMEOUT_MS * 3)) != pdTRUE) {
    return false;
  }

  _head = static_cast<uint16_t>((_head + 1U) % kRingCapacity);
  _pendingCount--;
  const bool ok = saveRingHeaderLocked();

  xSemaphoreGive(g_i2cMutex);
  return ok;
}

bool EepromStorage::clearOfflineQueue() {
  if (!_available || !g_i2cMutex) return false;
  if (xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(I2C_MUTEX_TIMEOUT_MS * 3)) != pdTRUE) {
    return false;
  }

  _head = 0;
  _tail = 0;
  _pendingCount = 0;
  const bool ok = saveRingHeaderLocked();

  xSemaphoreGive(g_i2cMutex);
  return ok;
}
