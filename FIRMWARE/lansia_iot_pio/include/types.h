#ifndef TYPES_H
#define TYPES_H

#include <Arduino.h>
#include <ArduinoJson.h>
#include <stdint.h>

// ============================================================================
// LanSia IoT — Shared Telemetry, UI & Command Types
// 100% sinkron dengan FIREBASE_SCHEMA.json (v1.0.0), FIRMWARE_SYNC.md,
// dan src/types/telemetry.ts (flat snake_case JSON) + ekstensi OTA & Tema.
// ============================================================================

enum class DeviceState : uint8_t {
  MONITORING = 0,
  PRE_ALARM_15S = 1,
  FALL_ALERT = 2,
  SOS_MANUAL = 3,
  CANCELLED = 4
};

enum class HardwareButton : uint8_t {
  NONE = 0,
  UP = 1,
  DOWN = 2,
  BACK = 3,
  OK = 4,
  START = 5
};

enum class CommandType : uint8_t {
  UNKNOWN = 0,
  FIND_ME_BUZZER = 1,
  ACK_RESET_ALERT = 2,
  SET_THRESHOLD = 3,
  SET_THEME = 4,
  OTA_UPDATE = 5,
  PING = 6,
  CALIBRATE_POSTURE = 7,
  SET_TEST_MODE = 8,
  REBOOT_DEVICE = 9
};

enum class AckStatus : uint8_t {
  CONFIRMED = 0,
  REJECTED = 1,
  ERROR = 2,
  OTA_STARTED = 3
};

enum class BuzzerPattern : uint8_t {
  OFF = 0,
  PRE_ALARM = 1,
  FALL_ALERT = 2,
  SOS_MANUAL = 3,
  FIND_ME = 4,
  CANCEL_CHIRP = 5,
  BOOT_MELODY = 6,
  PREVIEW_ALARM = 7,
  LOW_BATT_CHIRP = 8
};

enum class ScreenSleepMode : uint8_t {
  AUTO_10S = 0,   // Mati total (0%) setelah 10 detik tanpa input
  ALWAYS_ON = 1,  // Selalu menyala pada kecerahan pilihan
  OFF = 2         // Hemat daya maksimal (nyala sementara saat disentuh / darurat)
};

enum class AlarmSoundStyle : uint8_t {
  SIREN = 0,      // Sirine dua-nada cepat (2800 <-> 1900 Hz)
  MEDICAL = 1,    // Beep medis 3 pulsa (2400 Hz)
  SWEEP = 2,      // Sweep naik (1600 -> 3200 Hz)
  PULSE = 3,      // Pulse darurat cepat (2700 Hz)
  COUNT = 4
};

enum class BootSoundStyle : uint8_t {
  PINK_PANTHER = 0,  // Melodi Pink Panther non-blocking (robsoncouto/arduino-songs)
  CHIME = 1,         // Chime startup lembut 3 nada
  OFF = 2,           // Tanpa suara boot
  COUNT = 3
};

struct AudioSettings {
  uint8_t alarm_vol_pct;   // 0..100%
  uint8_t btn_vol_pct;     // 0..100%
  uint8_t alarm_style;     // AlarmSoundStyle (0..3)
  uint8_t boot_style;      // BootSoundStyle (0..2)
};

struct DisplaySettings {
  uint8_t rotation;        // 0..3 (default 2 = 180 deg)
  uint8_t brightness_pct;  // 10..100%
  uint8_t sleep_mode;      // ScreenSleepMode (0..2)
};

enum class UiScreen : uint8_t {
  HOME = 0,              // Halaman 0: Jam besar, tanggal ID, status AMAN/MODE UJI, footer
  DIAGNOSTIC = 1,        // Halaman 1: Diagnostik 2 kolom & info jaringan
  SETTINGS = 2,          // Halaman 2: Menu Setting (scrollable 9 item)
  WIFI_UI = 3,           // Submenu: Async Scan + Saved Profiles + OSK 5 Tombol
  THEME_PICKER = 4,      // Submenu: Pilih 5 Tema Layar
  AP_PORTAL = 5,         // Submenu: AP Portal Setup Wi-Fi & IP (DHCP/Static)
  LOCAL_OTA = 6,         // Submenu: WebServer Update Firmware Lokal (/update)
  CLOUD_OTA = 7,         // Overlay: HTTPS Cloud OTA Progress
  DISPLAY_SETTINGS = 8,  // Submenu: Rotasi, Kecerahan, Mode Layar (Auto 10s / Hidup / Mati)
  AUDIO_SETTINGS = 9,    // Submenu: Vol Alarm, Vol Tombol, Nada Alarm, Nada Boot
  CALIB_SENSOR = 10,     // Submenu: Kalibrasi Posisi 1-Klik & Reset Kalibrasi BNO055
  SYSTEM_RESET = 11,     // Submenu: Restart Alat & Factory Reset
  ALERT_SETTINGS = 12    // Submenu: Durasi Countdown Pre-Alarm (3-30s) & Threshold Jatuh
};

// Dynamic Fall Detection Thresholds (tersimpan di CAT24C256 EEPROM)
struct ThresholdConfig {
  float acc_threshold_g;      // 1.20 .. 6.00 g (default 2.50)
  float tilt_threshold_deg;   // 30.0 .. 85.0 deg (default 60.0)
  uint8_t countdown_sec;      // 3 .. 60 s (default 15)
};

// Konfigurasi IP (DHCP vs Static IP) tersimpan di NVS Preferences
struct IpConfig {
  bool use_static;
  char ip[16];
  char gateway[16];
  char subnet[16];
  char dns[16];
};

// Profil Wi-Fi tersimpan di NVS ("lansia_wifi")
struct WifiProfile {
  char ssid[33];
  char pass[65];
};

// Status progres OTA (Lokal & Cloud) thread-safe
struct OtaProgressState {
  bool active;
  bool writing_flash;   // True saat flash sedang ditulis -> kunci safety override
  bool completed;
  bool failed;
  uint8_t percent;      // 0..100
  char url_display[48];
  char status_msg[48];
};

// Snapshot data mentah & hasil fusi BNO055 (diupdate 50 Hz)
struct BnoSample {
  bool sensor_ok;
  uint8_t i2c_addr;
  float acc_g;
  float linear_acc_g;
  float peak_acc_g;
  float peak_linear_acc_g;
  float pitch;
  float roll;
  float yaw;
  float tilt_deg;
  float qw;
  float qx;
  float qy;
  float qz;
  uint8_t calib_sys;
  uint8_t calib_gyro;
  uint8_t calib_accel;
  uint8_t calib_mag;
};

// Snapshot baterai LiPo 1S (GPIO 35)
struct BatteryReading {
  uint8_t batt_pct;
  float batt_v;
  uint32_t raw_adc_mv;
};

// Kontrak RTDB `/devices/{deviceId}/live` & Web Serial LiveTelemetry
// Seluruh 25 key lama dipertahankan + tambahan `fw_version` dan `ip_addr`
struct LiveTelemetryPacket {
  uint32_t seq;
  uint64_t ts_ms;
  uint32_t uptime_ms;
  DeviceState device_state;
  float acc_g;
  float linear_acc_g;
  float pitch;
  float roll;
  float yaw;
  float qw;
  float qx;
  float qy;
  float qz;
  uint8_t calib_sys;
  uint8_t calib_gyro;
  uint8_t calib_accel;
  uint8_t calib_mag;
  uint8_t batt_pct;
  float batt_v;
  int8_t wifi_rssi;
  bool buzzer_on;
  uint8_t countdown_rem_s;
  HardwareButton last_button;
  uint16_t offline_pending_count;
  char fw_version[16];
  char ip_addr[20];
  bool test_mode;
  bool posture_calibrated;
};

// Kontrak RTDB `/devices/{deviceId}/history/{pushId}`
struct HistoryRecord {
  uint32_t seq;
  uint64_t ts_ms;
  DeviceState device_state;
  float acc_g;
  float linear_acc_g;
  float pitch;
  float roll;
  float yaw;
  uint8_t batt_pct;
  int8_t wifi_rssi;
  bool offline_sync;
};

// Kontrak Downlink `/devices/{deviceId}/commands/{cmd_id}` & Serial Command
struct DownlinkCommand {
  char cmd_id[64];
  CommandType type;
  uint64_t issued_ts_ms;
  char issued_by[48];
  bool has_buzzer_target;
  bool buzzer_target;
  bool has_acc_threshold;
  float acc_threshold_g;
  bool has_tilt_threshold;
  float tilt_threshold_deg;
  bool has_countdown_sec;
  uint8_t countdown_sec;
  bool has_theme;
  uint8_t theme;
  bool has_ota_url;
  char ota_url[192];
  bool has_test_mode;
  bool test_mode;
  bool reset_calibration;
};

// Kontrak Uplink ACK `/devices/{deviceId}/ack/{cmd_id}` & Serial ACK
struct CommandAckPacket {
  char cmd_id[64];
  CommandType type;
  AckStatus status;
  uint64_t applied_ts_ms;
  bool eeprom_saved;
  char error_msg[96];
};

// Kredensial Wi-Fi & Device ID (disimpan di NVS Preferences, fallback secrets.h)
struct NetworkCredentials {
  char ssid[64];
  char pass[64];
  char device_id[40];
};

// Status konektivitas untuk ditampilkan di LCD ST7789 & serial status
struct NetworkStatus {
  bool wifi_connected;
  bool firebase_ready;
  bool ntp_synced;
  bool eeprom_flushing;
  bool use_static_ip;
  int8_t wifi_rssi;
  char ip_str[20];
  char device_id[40];
};

// ============================================================================
// Enum <-> String Converters (Identik dengan FIREBASE_SCHEMA.json + Ekstensi)
// ============================================================================
inline const char* deviceStateToStr(DeviceState state) {
  switch (state) {
    case DeviceState::MONITORING:    return "MONITORING";
    case DeviceState::PRE_ALARM_15S: return "PRE_ALARM_15S";
    case DeviceState::FALL_ALERT:    return "FALL_ALERT";
    case DeviceState::SOS_MANUAL:    return "SOS_MANUAL";
    case DeviceState::CANCELLED:     return "CANCELLED";
    default:                         return "MONITORING";
  }
}

inline const char* buttonToStr(HardwareButton btn) {
  switch (btn) {
    case HardwareButton::UP:    return "UP";
    case HardwareButton::DOWN:  return "DOWN";
    case HardwareButton::BACK:  return "BACK";
    case HardwareButton::OK:    return "OK";
    case HardwareButton::START: return "START";
    case HardwareButton::NONE:
    default:                    return "NONE";
  }
}

inline const char* commandTypeToStr(CommandType type) {
  switch (type) {
    case CommandType::FIND_ME_BUZZER:    return "FIND_ME_BUZZER";
    case CommandType::ACK_RESET_ALERT:   return "ACK_RESET_ALERT";
    case CommandType::SET_THRESHOLD:     return "SET_THRESHOLD";
    case CommandType::SET_THEME:         return "SET_THEME";
    case CommandType::OTA_UPDATE:        return "OTA_UPDATE";
    case CommandType::PING:              return "PING";
    case CommandType::CALIBRATE_POSTURE: return "CALIBRATE_POSTURE";
    case CommandType::SET_TEST_MODE:     return "SET_TEST_MODE";
    case CommandType::REBOOT_DEVICE:     return "REBOOT_DEVICE";
    default:                             return "UNKNOWN";
  }
}

inline CommandType strToCommandType(const char* s) {
  if (!s) return CommandType::UNKNOWN;
  if (strcmp(s, "FIND_ME_BUZZER") == 0)    return CommandType::FIND_ME_BUZZER;
  if (strcmp(s, "ACK_RESET_ALERT") == 0)   return CommandType::ACK_RESET_ALERT;
  if (strcmp(s, "SET_THRESHOLD") == 0)     return CommandType::SET_THRESHOLD;
  if (strcmp(s, "SET_THEME") == 0)         return CommandType::SET_THEME;
  if (strcmp(s, "OTA_UPDATE") == 0)        return CommandType::OTA_UPDATE;
  if (strcmp(s, "PING") == 0)              return CommandType::PING;
  if (strcmp(s, "CALIBRATE_POSTURE") == 0) return CommandType::CALIBRATE_POSTURE;
  if (strcmp(s, "SET_TEST_MODE") == 0)     return CommandType::SET_TEST_MODE;
  if (strcmp(s, "REBOOT_DEVICE") == 0)     return CommandType::REBOOT_DEVICE;
  return CommandType::UNKNOWN;
}

inline const char* ackStatusToStr(AckStatus status) {
  switch (status) {
    case AckStatus::CONFIRMED:   return "CONFIRMED";
    case AckStatus::REJECTED:    return "REJECTED";
    case AckStatus::OTA_STARTED: return "OTA_STARTED";
    case AckStatus::ERROR:
    default:                     return "ERROR";
  }
}

// ============================================================================
// Pembulatan Presisi Sesuai FIRMWARE_SYNC.md
// ============================================================================
inline float roundDecimal1(float v) { return roundf(v * 10.0f) / 10.0f; }
inline float roundDecimal2(float v) { return roundf(v * 100.0f) / 100.0f; }
inline float roundDecimal4(float v) { return roundf(v * 10000.0f) / 10000.0f; }

// ============================================================================
// Shared JSON Serializers (100% Identik untuk Firebase RTDB & USB Serial)
// ============================================================================
inline void serializeLiveTelemetryJson(const LiveTelemetryPacket& pkt, String& out) {
  JsonDocument doc;
  doc["seq"]                   = pkt.seq;
  doc["ts_ms"]                 = pkt.ts_ms;
  doc["uptime_ms"]             = pkt.uptime_ms;
  doc["device_state"]          = deviceStateToStr(pkt.device_state);
  doc["sensor_type"]           = "BNO055";
  doc["acc_g"]                 = roundDecimal2(pkt.acc_g);
  doc["linear_acc_g"]          = roundDecimal2(pkt.linear_acc_g);
  doc["pitch"]                 = roundDecimal1(pkt.pitch);
  doc["roll"]                  = roundDecimal1(pkt.roll);
  doc["yaw"]                   = roundDecimal1(pkt.yaw);
  doc["qw"]                    = roundDecimal4(pkt.qw);
  doc["qx"]                    = roundDecimal4(pkt.qx);
  doc["qy"]                    = roundDecimal4(pkt.qy);
  doc["qz"]                    = roundDecimal4(pkt.qz);
  doc["calib_sys"]             = pkt.calib_sys;
  doc["calib_gyro"]            = pkt.calib_gyro;
  doc["calib_accel"]           = pkt.calib_accel;
  doc["calib_mag"]             = pkt.calib_mag;
  doc["batt_pct"]              = pkt.batt_pct;
  doc["batt_v"]                = roundDecimal2(pkt.batt_v);
  doc["wifi_rssi"]             = pkt.wifi_rssi;
  doc["buzzer_on"]             = pkt.buzzer_on;
  doc["countdown_rem_s"]       = pkt.countdown_rem_s;
  doc["last_button"]           = buttonToStr(pkt.last_button);
  doc["offline_pending_count"] = pkt.offline_pending_count;
  doc["fw_version"]            = pkt.fw_version;
  doc["ip_addr"]               = pkt.ip_addr;
  doc["test_mode"]             = pkt.test_mode;
  doc["posture_calibrated"]    = pkt.posture_calibrated;

  out.clear();
  out.reserve(520);
  serializeJson(doc, out);
}

inline void serializePresenceJson(bool connected, uint64_t lastSeenMs, const char* disconnectReason, String& out) {
  JsonDocument doc;
  doc["connected"]         = connected;
  doc["last_seen_ms"]      = lastSeenMs;
  doc["disconnect_reason"] = disconnectReason ? disconnectReason : "none";

  out.clear();
  out.reserve(112);
  serializeJson(doc, out);
}

inline void serializeHistoryJson(const HistoryRecord& rec, String& out) {
  JsonDocument doc;
  doc["seq"]          = rec.seq;
  doc["ts_ms"]        = rec.ts_ms;
  doc["device_state"] = deviceStateToStr(rec.device_state);
  doc["acc_g"]        = roundDecimal2(rec.acc_g);
  doc["linear_acc_g"] = roundDecimal2(rec.linear_acc_g);
  doc["pitch"]        = roundDecimal1(rec.pitch);
  doc["roll"]         = roundDecimal1(rec.roll);
  doc["yaw"]          = roundDecimal1(rec.yaw);
  doc["batt_pct"]     = rec.batt_pct;
  doc["wifi_rssi"]    = rec.wifi_rssi;
  doc["offline_sync"] = rec.offline_sync;

  out.clear();
  out.reserve(240);
  serializeJson(doc, out);
}

inline void serializeCommandAckJson(const CommandAckPacket& ack, String& out) {
  JsonDocument doc;
  doc["cmd_id"]        = ack.cmd_id;
  doc["type"]          = commandTypeToStr(ack.type);
  doc["status"]        = ackStatusToStr(ack.status);
  doc["applied_ts_ms"] = ack.applied_ts_ms;
  doc["eeprom_saved"]  = ack.eeprom_saved;
  doc["error_msg"]     = ack.error_msg;

  out.clear();
  out.reserve(200);
  serializeJson(doc, out);
}

// Parse DownlinkCommand dari objek JsonVariantConst (dipakai Firebase & Serial)
inline bool parseDownlinkCommandJson(JsonVariantConst obj, const char* fallbackCmdId, DownlinkCommand& out) {
  if (!obj.is<JsonObjectConst>()) return false;
  memset(&out, 0, sizeof(out));

  const char* cmdIdStr = obj["cmd_id"].as<const char*>();
  if (!cmdIdStr || strlen(cmdIdStr) == 0) {
    cmdIdStr = fallbackCmdId;
  }
  if (!cmdIdStr || strlen(cmdIdStr) == 0) {
    snprintf(out.cmd_id, sizeof(out.cmd_id), "cmd_%lu", (unsigned long)millis());
  } else {
    strlcpy(out.cmd_id, cmdIdStr, sizeof(out.cmd_id));
  }

  const char* typeStr = obj["type"].as<const char*>();
  if (!typeStr || strlen(typeStr) == 0) {
    typeStr = obj["cmd"].as<const char*>();
  }
  out.type = strToCommandType(typeStr);
  if (out.type == CommandType::UNKNOWN) {
    return false;
  }

  out.issued_ts_ms = obj["issued_ts_ms"] | (uint64_t)0;
  const char* issuedByStr = obj["issued_by"].as<const char*>();
  strlcpy(out.issued_by, (issuedByStr && strlen(issuedByStr) > 0) ? issuedByStr : "web_dashboard",
          sizeof(out.issued_by));

  if (!obj["buzzer_target"].isNull()) {
    out.has_buzzer_target = true;
    out.buzzer_target = obj["buzzer_target"].as<bool>();
  }
  if (!obj["acc_threshold_g"].isNull()) {
    out.has_acc_threshold = true;
    out.acc_threshold_g = obj["acc_threshold_g"].as<float>();
  }
  if (!obj["tilt_threshold_deg"].isNull()) {
    out.has_tilt_threshold = true;
    out.tilt_threshold_deg = obj["tilt_threshold_deg"].as<float>();
  }
  if (!obj["countdown_sec"].isNull()) {
    out.has_countdown_sec = true;
    out.countdown_sec = obj["countdown_sec"].as<uint8_t>();
  }
  if (!obj["theme"].isNull()) {
    out.has_theme = true;
    out.theme = obj["theme"].as<uint8_t>();
  }
  // Terima baik `ota_url` (kontrak Web Dashboard & FIREBASE_SCHEMA.json) maupun `url`
  const char* urlStr = obj["ota_url"].as<const char*>();
  if (!urlStr || strlen(urlStr) == 0) {
    urlStr = obj["url"].as<const char*>();
  }
  if (urlStr && strlen(urlStr) > 0) {
    out.has_ota_url = true;
    strlcpy(out.ota_url, urlStr, sizeof(out.ota_url));
  }
  if (!obj["test_mode"].isNull()) {
    out.has_test_mode = true;
    out.test_mode = obj["test_mode"].as<bool>();
  }
  if (!obj["reset"].isNull()) {
    out.reset_calibration = obj["reset"].as<bool>();
  }

  return true;
}

#endif  // TYPES_H
