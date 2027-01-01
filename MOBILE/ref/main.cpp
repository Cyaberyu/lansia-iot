#include <Arduino.h>
#include <Wire.h>
#include <math.h>

#include "config_pins.h"
#include "display_ui.h"
#include "eeprom_storage.h"
#include "firebase_sync.h"
#include "io_peripherals.h"
#include "net_portal.h"
#include "sensor_bno.h"
#include "serial_bridge.h"
#include "types.h"
#include "wifi_ui.h"

// Global FreeRTOS Mutexes (dideklarasikan extern di include/config_pins.h)
SemaphoreHandle_t g_i2cMutex = nullptr;
SemaphoreHandle_t g_stateMutex = nullptr;

namespace {
struct AppState {
  DeviceState device_state;
  ThresholdConfig thresholds;
  bool find_me_active;
  uint8_t countdown_rem_s;
  uint32_t countdown_last_tick_ms;
  uint32_t cancelled_entered_ms;
  HardwareButton last_button;
  uint32_t seq_counter;
  bool urgent_live_needed;
  bool force_display_redraw;
  bool request_cancel_chirp;
  bool apply_pending_theme;
  uint8_t pending_theme_id;
};

AppState s_app = {
    DeviceState::MONITORING,
    {DEFAULT_ACC_THRESHOLD_G, DEFAULT_TILT_THRESHOLD_DEG, DEFAULT_COUNTDOWN_SEC},
    false,
    0,
    0,
    0,
    HardwareButton::NONE,
    0,
    false,
    true,
    false,
    false,
    THEME_WARM_DAYLIGHT,
};

// State navigasi UI Core 1
UiScreen s_uiScreen = UiScreen::HOME;
uint8_t s_settingsCursor = 0;
uint8_t s_themeCursor = 0;
uint32_t s_lastUiInteractionMs = 0;

uint32_t s_lastLiveEmitMs = 0;
uint32_t s_lastHistorySummaryMs = 0;

inline bool isEmergencyDeviceState(DeviceState st) {
  return (st == DeviceState::PRE_ALARM_15S ||
          st == DeviceState::FALL_ALERT ||
          st == DeviceState::SOS_MANUAL ||
          st == DeviceState::CANCELLED);
}

HistoryRecord buildHistoryRecord(uint32_t seq, DeviceState state, const BnoSample& bno,
                                 const BatteryReading& batt, const NetworkStatus& net,
                                 bool offlineSync) {
  HistoryRecord rec;
  rec.seq = seq;
  rec.ts_ms = g_firebaseSync.getEpochMs();
  rec.device_state = state;
  rec.acc_g = (bno.peak_acc_g > bno.acc_g) ? bno.peak_acc_g : bno.acc_g;
  rec.linear_acc_g = (bno.peak_linear_acc_g > bno.linear_acc_g) ? bno.peak_linear_acc_g : bno.linear_acc_g;
  rec.pitch = bno.pitch;
  rec.roll = bno.roll;
  rec.yaw = bno.yaw;
  rec.batt_pct = batt.batt_pct;
  rec.wifi_rssi = net.wifi_connected ? net.wifi_rssi : -99;
  rec.offline_sync = offlineSync;
  return rec;
}

LiveTelemetryPacket buildLivePacket(uint32_t seq, const AppState& state, const BnoSample& bno,
                                    const BatteryReading& batt, const NetworkStatus& net,
                                    bool buzzerOn, uint16_t offlinePending) {
  LiveTelemetryPacket pkt;
  memset(&pkt, 0, sizeof(pkt));
  pkt.seq = seq;
  pkt.ts_ms = g_firebaseSync.getEpochMs();
  pkt.uptime_ms = millis();
  pkt.device_state = state.device_state;
  pkt.acc_g = (bno.peak_acc_g > bno.acc_g) ? bno.peak_acc_g : bno.acc_g;
  pkt.linear_acc_g = (bno.peak_linear_acc_g > bno.linear_acc_g) ? bno.peak_linear_acc_g : bno.linear_acc_g;
  pkt.pitch = bno.pitch;
  pkt.roll = bno.roll;
  pkt.yaw = bno.yaw;
  pkt.qw = bno.qw;
  pkt.qx = bno.qx;
  pkt.qy = bno.qy;
  pkt.qz = bno.qz;
  pkt.calib_sys = bno.calib_sys;
  pkt.calib_gyro = bno.calib_gyro;
  pkt.calib_accel = bno.calib_accel;
  pkt.calib_mag = bno.calib_mag;
  pkt.batt_pct = batt.batt_pct;
  pkt.batt_v = batt.batt_v;
  pkt.wifi_rssi = net.wifi_connected ? net.wifi_rssi : -99;
  pkt.buzzer_on = buzzerOn;
  pkt.countdown_rem_s = (state.device_state == DeviceState::PRE_ALARM_15S) ? state.countdown_rem_s : 0;
  pkt.last_button = state.last_button;
  pkt.offline_pending_count = offlinePending;
  strlcpy(pkt.fw_version, FW_VERSION, sizeof(pkt.fw_version));
  strlcpy(pkt.ip_addr, net.wifi_connected ? net.ip_str : "0.0.0.0", sizeof(pkt.ip_addr));
  return pkt;
}

// Callback progress OTA Lokal langsung di Core 1 agar bar 0-100% halus saat flashing
void onLocalOtaProgressUi(const OtaProgressState& otaSt) {
  DisplayModel m;
  memset(&m, 0, sizeof(m));
  m.screen = UiScreen::LOCAL_OTA;
  m.device_state = DeviceState::MONITORING;
  m.ota = otaSt;
  m.battery = g_battery.getReading();
  m.net = g_firebaseSync.getStatus();
  g_display.update(millis(), m, false);
}

// ============================================================================
// Shared Downlink Command Executor (Dipakai oleh Firebase Core 0 & Serial Core 1)
// Lock ordering ketat: JANGAN pernah menahan g_stateMutex saat mengakses I2C!
// ============================================================================
CommandAckPacket executeDownlinkCommand(const DownlinkCommand& cmd) {
  CommandAckPacket ack;
  memset(&ack, 0, sizeof(ack));
  strlcpy(ack.cmd_id, cmd.cmd_id, sizeof(ack.cmd_id));
  ack.type = cmd.type;
  ack.status = AckStatus::CONFIRMED;
  ack.applied_ts_ms = g_firebaseSync.getEpochMs();
  ack.eeprom_saved = false;
  ack.error_msg[0] = '\0';

  switch (cmd.type) {
    case CommandType::FIND_ME_BUZZER: {
      if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
        s_app.find_me_active = cmd.has_buzzer_target ? cmd.buzzer_target : !s_app.find_me_active;
        s_app.urgent_live_needed = true;
        s_app.force_display_redraw = true;
        xSemaphoreGive(g_stateMutex);
      }
      return ack;
    }

    case CommandType::ACK_RESET_ALERT: {
      if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
        s_app.device_state = DeviceState::MONITORING;
        s_app.find_me_active = false;
        s_app.countdown_rem_s = 0;
        s_app.last_button = HardwareButton::OK;
        s_app.urgent_live_needed = true;
        s_app.force_display_redraw = true;
        xSemaphoreGive(g_stateMutex);
      }
      g_sensorBno.resetFallLatch();
      return ack;
    }

    case CommandType::SET_THRESHOLD: {
      ThresholdConfig nextCfg;
      if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
        nextCfg = s_app.thresholds;
        xSemaphoreGive(g_stateMutex);
      } else {
        ack.status = AckStatus::ERROR;
        strlcpy(ack.error_msg, "State lock timeout", sizeof(ack.error_msg));
        return ack;
      }

      if (cmd.has_acc_threshold) {
        if (!isfinite(cmd.acc_threshold_g) || cmd.acc_threshold_g < 1.20f || cmd.acc_threshold_g > 6.00f) {
          ack.status = AckStatus::REJECTED;
          strlcpy(ack.error_msg, "acc_threshold_g harus 1.2 - 6.0 g", sizeof(ack.error_msg));
          return ack;
        }
        nextCfg.acc_threshold_g = roundDecimal2(cmd.acc_threshold_g);
      }

      if (cmd.has_tilt_threshold) {
        if (!isfinite(cmd.tilt_threshold_deg) || cmd.tilt_threshold_deg < 30.0f || cmd.tilt_threshold_deg > 85.0f) {
          ack.status = AckStatus::REJECTED;
          strlcpy(ack.error_msg, "tilt_threshold_deg harus 30 - 85 deg", sizeof(ack.error_msg));
          return ack;
        }
        nextCfg.tilt_threshold_deg = roundDecimal1(cmd.tilt_threshold_deg);
      }

      if (cmd.has_countdown_sec) {
        if (cmd.countdown_sec < 5U || cmd.countdown_sec > 60U) {
          ack.status = AckStatus::REJECTED;
          strlcpy(ack.error_msg, "countdown_sec harus 5 - 60 s", sizeof(ack.error_msg));
          return ack;
        }
        nextCfg.countdown_sec = cmd.countdown_sec;
      }

      if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
        s_app.thresholds = nextCfg;
        s_app.urgent_live_needed = true;
        s_app.force_display_redraw = true;
        xSemaphoreGive(g_stateMutex);
      }

      // Simpan ke CAT24C256 di luar g_stateMutex (g_eeprom menggunakan g_i2cMutex sendiri)
      ack.eeprom_saved = g_eeprom.saveConfig(nextCfg);
      ack.applied_ts_ms = g_firebaseSync.getEpochMs();
      return ack;
    }

    case CommandType::SET_THEME: {
      if (!cmd.has_theme || cmd.theme >= THEME_COUNT) {
        ack.status = AckStatus::REJECTED;
        strlcpy(ack.error_msg, "theme harus bernilai 0..4", sizeof(ack.error_msg));
        return ack;
      }
      if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
        s_app.pending_theme_id = cmd.theme;
        s_app.apply_pending_theme = true;
        s_app.force_display_redraw = true;
        xSemaphoreGive(g_stateMutex);
      }
      return ack;
    }

    case CommandType::PING: {
      // Command ringan diagnostik latensi Connection Manager (tanpa efek aktuator/EEPROM)
      return ack;
    }

    case CommandType::OTA_UPDATE: {
      if (!cmd.has_ota_url ||
          (strncmp(cmd.ota_url, "https://", 8) != 0 && strncmp(cmd.ota_url, "http://", 7) != 0)) {
        ack.status = AckStatus::REJECTED;
        strlcpy(ack.error_msg, "URL OTA harus diawali https:// atau http://", sizeof(ack.error_msg));
        return ack;
      }
      if (g_netPortal.isOtaActive()) {
        ack.status = AckStatus::REJECTED;
        strlcpy(ack.error_msg, "OTA sudah sedang berjalan", sizeof(ack.error_msg));
        return ack;
      }

      // Jadwalkan Cloud OTA di Core 0 (dieksekusi tepat setelah ACK OTA_STARTED terkirim!)
      g_firebaseSync.requestCloudOta(cmd.ota_url, cmd.cmd_id);
      ack.status = AckStatus::OTA_STARTED;
      return ack;
    }

    default:
      ack.status = AckStatus::REJECTED;
      strlcpy(ack.error_msg, "Unknown command type", sizeof(ack.error_msg));
      return ack;
  }
}

void syncBuzzerWithState(const AppState& snap, bool triggerCancelChirp) {
  if (triggerCancelChirp) {
    g_buzzer.setPattern(BuzzerPattern::CANCEL_CHIRP);
    return;
  }

  switch (snap.device_state) {
    case DeviceState::FALL_ALERT:
      g_buzzer.setPattern(BuzzerPattern::FALL_ALERT);
      break;
    case DeviceState::SOS_MANUAL:
      g_buzzer.setPattern(BuzzerPattern::SOS_MANUAL);
      break;
    case DeviceState::PRE_ALARM_15S:
      g_buzzer.setPattern(BuzzerPattern::PRE_ALARM);
      break;
    case DeviceState::CANCELLED:
      if (g_buzzer.getPattern() != BuzzerPattern::CANCEL_CHIRP) {
        g_buzzer.setPattern(snap.find_me_active ? BuzzerPattern::FIND_ME : BuzzerPattern::OFF);
      }
      break;
    case DeviceState::MONITORING:
    default:
      g_buzzer.setPattern(snap.find_me_active ? BuzzerPattern::FIND_ME : BuzzerPattern::OFF);
      break;
  }
}

void closeSubmenusForEmergency() {
  if (g_wifiUi.isActive()) {
    g_wifiUi.abort();
    g_firebaseSync.setPaused(false);
  }
  if (g_netPortal.getMode() != NetPortal::Mode::IDLE && !g_netPortal.isOtaWritingFlash()) {
    g_netPortal.stop();
  }
  s_uiScreen = UiScreen::HOME;
}

void triggerSosManual(uint32_t nowMs) {
  uint32_t seqForHistory = 0;
  if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
    s_app.device_state = DeviceState::SOS_MANUAL;
    s_app.last_button = HardwareButton::START;
    s_app.find_me_active = false;
    s_app.countdown_rem_s = 0;
    s_app.urgent_live_needed = true;
    s_app.force_display_redraw = true;
    s_app.seq_counter++;
    seqForHistory = s_app.seq_counter;
    xSemaphoreGive(g_stateMutex);
  }

  g_display.notifyActivity(nowMs);
  closeSubmenusForEmergency();

  const BnoSample bno = g_sensorBno.getSample();
  const BatteryReading batt = g_battery.getReading();
  const NetworkStatus net = g_firebaseSync.getStatus();
  HistoryRecord rec = buildHistoryRecord(seqForHistory, DeviceState::SOS_MANUAL, bno, batt, net,
                                         !g_firebaseSync.isOnline());
  g_firebaseSync.enqueueHistory(rec);
  g_serialBridge.logInfo("[SOS] Manual SOS triggered (START long-press >1.5s)");
}

void handleEmergencyButtons(const ButtonEvent& ev, uint32_t nowMs) {
  if (ev.pressed == HardwareButton::NONE) return;

  bool pushCancelHistory = false;
  uint32_t seqForHistory = 0;

  if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
    s_app.last_button = ev.pressed;

    if (ev.pressed == HardwareButton::BACK &&
        (s_app.device_state == DeviceState::PRE_ALARM_15S ||
         s_app.device_state == DeviceState::FALL_ALERT ||
         s_app.device_state == DeviceState::SOS_MANUAL)) {
      s_app.device_state = DeviceState::CANCELLED;
      s_app.find_me_active = false;
      s_app.countdown_rem_s = 0;
      s_app.cancelled_entered_ms = nowMs;
      s_app.request_cancel_chirp = true;
      s_app.urgent_live_needed = true;
      s_app.force_display_redraw = true;
      s_app.seq_counter++;
      seqForHistory = s_app.seq_counter;
      pushCancelHistory = true;
    } else if (ev.pressed == HardwareButton::OK &&
               (s_app.device_state == DeviceState::FALL_ALERT ||
                s_app.device_state == DeviceState::SOS_MANUAL ||
                s_app.device_state == DeviceState::CANCELLED)) {
      s_app.device_state = DeviceState::MONITORING;
      s_app.find_me_active = false;
      s_app.countdown_rem_s = 0;
      s_app.urgent_live_needed = true;
      s_app.force_display_redraw = true;
    }

    xSemaphoreGive(g_stateMutex);
  }

  if (ev.pressed == HardwareButton::BACK || ev.pressed == HardwareButton::OK) {
    g_sensorBno.resetFallLatch();
  }

  if (pushCancelHistory) {
    const BnoSample bno = g_sensorBno.getSample();
    const BatteryReading batt = g_battery.getReading();
    const NetworkStatus net = g_firebaseSync.getStatus();
    HistoryRecord rec = buildHistoryRecord(seqForHistory, DeviceState::CANCELLED, bno, batt, net,
                                           !g_firebaseSync.isOnline());
    g_firebaseSync.enqueueHistory(rec);
  }
}

void handleNormalButtons(const ButtonEvent& ev, uint32_t nowMs) {
  if (ev.pressed != HardwareButton::NONE) {
    s_lastUiInteractionMs = nowMs;
    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      s_app.last_button = ev.pressed;
      xSemaphoreGive(g_stateMutex);
    }
  }

  // 1. Submenu Pilih Wi-Fi (Async Scan + Saved Profiles + OSK 5 Tombol)
  if (s_uiScreen == UiScreen::WIFI_UI) {
    const WifiUiAction act = g_wifiUi.handleButton(ev, nowMs);
    if (act == WifiUiAction::EXIT_TO_SETTINGS) {
      g_firebaseSync.setPaused(false);
      s_uiScreen = UiScreen::SETTINGS;
      g_display.invalidateLayout();
    } else if (act == WifiUiAction::CONNECTED_GO_HOME) {
      g_firebaseSync.setPaused(false);
      s_uiScreen = UiScreen::HOME;
      g_display.invalidateLayout();
    }
    return;
  }

  // 2. Submenu Tema Layar (5 Tema dengan Color Swatch)
  if (s_uiScreen == UiScreen::THEME_PICKER) {
    if (ev.repeated == HardwareButton::UP) {
      s_themeCursor = (s_themeCursor == 0) ? (THEME_COUNT - 1) : (s_themeCursor - 1);
    } else if (ev.repeated == HardwareButton::DOWN) {
      s_themeCursor = static_cast<uint8_t>((s_themeCursor + 1) % THEME_COUNT);
    } else if (ev.clicked == HardwareButton::OK) {
      g_display.setTheme(s_themeCursor, true);
    } else if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  // 3. Submenu AP Portal Setup Wi-Fi & IP
  if (s_uiScreen == UiScreen::AP_PORTAL) {
    if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
      g_netPortal.stop();
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  // 4. Submenu OTA Lokal (/update)
  if (s_uiScreen == UiScreen::LOCAL_OTA) {
    if ((ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) &&
        !g_netPortal.isOtaWritingFlash()) {
      g_netPortal.stop();
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  // 5. Overlay Cloud OTA (tidak ada tombol keluar saat sedang menulis flash)
  if (s_uiScreen == UiScreen::CLOUD_OTA) {
    return;
  }

  // 6. Halaman 2: Menu Setting (4 item)
  if (s_uiScreen == UiScreen::SETTINGS) {
    if (ev.repeated == HardwareButton::UP) {
      s_settingsCursor = (s_settingsCursor == 0) ? 3 : (s_settingsCursor - 1);
    } else if (ev.repeated == HardwareButton::DOWN) {
      s_settingsCursor = static_cast<uint8_t>((s_settingsCursor + 1) % 4);
    } else if (ev.clicked == HardwareButton::BACK) {
      s_uiScreen = UiScreen::HOME;
    } else if (ev.clicked == HardwareButton::OK) {
      switch (s_settingsCursor) {
        case 0:  // Pilih Wi-Fi (Langsung di Alat)
          g_firebaseSync.setPaused(true);
          s_uiScreen = UiScreen::WIFI_UI;
          g_wifiUi.enter(nowMs);
          break;
        case 1:  // Tema Layar
          s_themeCursor = g_display.getThemeId();
          s_uiScreen = UiScreen::THEME_PICKER;
          break;
        case 2:  // Setup Wi-Fi & IP (AP Portal)
          s_uiScreen = UiScreen::AP_PORTAL;
          g_netPortal.startApPortal();
          break;
        case 3:  // Update Firmware (OTA Lokal)
          s_uiScreen = UiScreen::LOCAL_OTA;
          g_netPortal.startLocalOta();
          break;
      }
    }
    return;
  }

  // 7. Halaman 0 (Utama) & Halaman 1 (Diagnostik) — Navigasi 3 Halaman
  if (ev.repeated == HardwareButton::UP) {
    s_uiScreen = (s_uiScreen == UiScreen::HOME) ? UiScreen::SETTINGS : UiScreen::HOME;
  } else if (ev.repeated == HardwareButton::DOWN) {
    s_uiScreen = (s_uiScreen == UiScreen::HOME) ? UiScreen::DIAGNOSTIC : UiScreen::SETTINGS;
  } else if (ev.clicked == HardwareButton::OK) {
    bool clearedFindMe = false;
    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
      if (s_app.find_me_active) {
        s_app.find_me_active = false;
        s_app.urgent_live_needed = true;
        s_app.force_display_redraw = true;
        clearedFindMe = true;
      }
      xSemaphoreGive(g_stateMutex);
    }
    if (!clearedFindMe) {
      s_uiScreen = UiScreen::SETTINGS;
    }
  } else if (ev.clicked == HardwareButton::BACK) {
    bool clearedFindMe = false;
    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
      if (s_app.find_me_active) {
        s_app.find_me_active = false;
        s_app.urgent_live_needed = true;
        s_app.force_display_redraw = true;
        clearedFindMe = true;
      }
      xSemaphoreGive(g_stateMutex);
    }
    if (!clearedFindMe && s_uiScreen != UiScreen::HOME) {
      s_uiScreen = UiScreen::HOME;
    }
  }
}
}  // namespace

void setup() {
  Serial.begin(SERIAL_BAUD_RATE);
  delay(150);

  // 1. FreeRTOS Mutex (Bus I2C & Shared App State)
  g_i2cMutex = xSemaphoreCreateMutex();
  g_stateMutex = xSemaphoreCreateMutex();

  // 2. Serial Bridge JSON 1-baris
  g_serialBridge.begin(executeDownlinkCommand);
  g_serialBridge.logInfo("[BOOT] LanSia IoT ESP32-WROOM-32D v" FW_VERSION " starting...");

  // 3. Periferal Lokal (ST7789 + Tema NVS + Auto-Dim, Buzzer, Baterai, 5 Tombol)
  g_display.begin();
  g_display.showBootSplash("Init I2C, EEPROM & BNO055...");
  g_buzzer.begin();
  g_battery.begin();
  g_buttons.begin();
  g_netPortal.setProgressUiCallback(onLocalOtaProgressUi);

  // 4. Bus I2C 400 kHz (SDA=21, SCL=22)
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.setClock(I2C_FREQ_HZ);

  // 5. Muat Threshold Dinamis & Antrean Offline dari CAT24C256 (0x50)
  ThresholdConfig loadedCfg;
  g_eeprom.begin(loadedCfg);
  if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
    s_app.thresholds = loadedCfg;
    xSemaphoreGive(g_stateMutex);
  }

  // 6. Sensor IMU BNO055 (0x29 auto-fallback 0x28)
  g_sensorBno.begin();

  // 7. Wi-Fi (NVS + IP DHCP/Static) + NTP WIB + Firebase RTDB di FreeRTOS Core 0
  g_display.showBootSplash("Menghubungkan jaringan...");
  g_firebaseSync.begin(executeDownlinkCommand);

  const uint32_t now = millis();
  s_lastLiveEmitMs = now;
  s_lastHistorySummaryMs = now;
  s_lastUiInteractionMs = now;
  g_display.notifyActivity(now);
  g_serialBridge.logInfo("[BOOT] Setup complete. Entering real-time loop on Core 1.");
}

void loop() {
  const uint32_t nowMs = millis();

  // 1. Baca perintah USB Serial 1-baris (SET_WIFI, SET_THEME, OTA_UPDATE, Downlink, READ_ADC)
  g_serialBridge.update();

  // 2. Proses WebServer AP Portal / Local OTA jika aktif
  g_netPortal.update(nowMs);

  // 3. Update pembacaan Baterai LiPo 1S (GPIO 35 via analogReadMilliVolts)
  g_battery.update(nowMs);

  // 4. Scan 5 tombol fisik (klik singkat, long-press 1.2s/1.5s, auto-repeat UP/DOWN)
  const ButtonEvent btnEv = g_buttons.update(nowMs);
  if (btnEv.pressed != HardwareButton::NONE) {
    g_display.notifyActivity(nowMs);
  }

  const bool otaWritingFlash = g_netPortal.isOtaWritingFlash();

  // 5. Pemicu Darurat SOS Global: START tahan > 1.5 detik konsisten di SELURUH layar
  if (btnEv.long_pressed == HardwareButton::START && !otaWritingFlash) {
    triggerSosManual(nowMs);
  } else {
    DeviceState curSt = DeviceState::MONITORING;
    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      curSt = s_app.device_state;
      xSemaphoreGive(g_stateMutex);
    }

    if (!otaWritingFlash && isEmergencyDeviceState(curSt)) {
      handleEmergencyButtons(btnEv, nowMs);
    } else {
      handleNormalButtons(btnEv, nowMs);
    }
  }

  // 6. Polling async Wi-Fi scan / koneksi non-blocking jika submenu Pilih Wi-Fi aktif
  if (s_uiScreen == UiScreen::WIFI_UI && g_wifiUi.isActive()) {
    const WifiUiAction wifiAct = g_wifiUi.update(nowMs);
    if (wifiAct == WifiUiAction::CONNECTED_GO_HOME) {
      g_firebaseSync.setPaused(false);
      s_uiScreen = UiScreen::HOME;
      g_display.invalidateLayout();
    } else if (wifiAct == WifiUiAction::EXIT_TO_SETTINGS) {
      g_firebaseSync.setPaused(false);
      s_uiScreen = UiScreen::SETTINGS;
      g_display.invalidateLayout();
    }
  }

  // 7. Sinkron overlay Cloud OTA jika dipicu dari Firebase / Serial
  const OtaProgressState otaSnap = g_netPortal.getOtaState();
  if (otaSnap.active && !g_netPortal.isLocalOtaActive()) {
    if (s_uiScreen != UiScreen::CLOUD_OTA) {
      if (g_wifiUi.isActive()) g_wifiUi.abort();
      s_uiScreen = UiScreen::CLOUD_OTA;
      g_display.notifyActivity(nowMs);
    }
  } else if (s_uiScreen == UiScreen::CLOUD_OTA && !otaSnap.active) {
    s_uiScreen = UiScreen::HOME;
  }

  // 8. Sampling BNO055 50 Hz (tetap berjalan lancar di belakang layar scan/menu/portal!)
  ThresholdConfig activeCfg;
  DeviceState curState = DeviceState::MONITORING;
  if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    activeCfg = s_app.thresholds;
    curState = s_app.device_state;
    xSemaphoreGive(g_stateMutex);
  }

  const bool allowFallTrigger =
      (!otaWritingFlash) &&
      (curState == DeviceState::MONITORING || curState == DeviceState::CANCELLED);
  const BnoPollEvents bnoEv = g_sensorBno.update(nowMs, activeCfg, allowFallTrigger);

  // 9. Tangani hasil deteksi lokal BNO055 (impact spike & fall detection)
  bool enqueueEventHistory = false;
  DeviceState eventHistoryState = DeviceState::MONITORING;
  uint32_t eventHistorySeq = 0;

  if (bnoEv.fall_detected) {
    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
      s_app.device_state = DeviceState::PRE_ALARM_15S;
      s_app.find_me_active = false;
      s_app.countdown_rem_s = s_app.thresholds.countdown_sec;
      s_app.countdown_last_tick_ms = nowMs;
      s_app.urgent_live_needed = true;
      s_app.force_display_redraw = true;
      s_app.seq_counter++;
      eventHistorySeq = s_app.seq_counter;
      eventHistoryState = DeviceState::PRE_ALARM_15S;
      enqueueEventHistory = true;
      xSemaphoreGive(g_stateMutex);
    }
    // Safety Override mutlak: nyalakan backlight 100% & tutup submenu apa pun
    g_display.notifyActivity(nowMs);
    closeSubmenusForEmergency();
    g_serialBridge.logInfo("[FALL] Local BNO055 fall detected -> PRE_ALARM_15S");
  } else if (bnoEv.impact_spike) {
    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      s_app.urgent_live_needed = true;
      s_app.seq_counter++;
      eventHistorySeq = s_app.seq_counter;
      eventHistoryState = s_app.device_state;
      enqueueEventHistory = true;
      xSemaphoreGive(g_stateMutex);
    }
  }

  // 10. Timer State Machine (Countdown PRE_ALARM_15S -> FALL_ALERT, CANCELLED 4s -> MONITORING)
  bool triggerCancelChirp = false;
  bool urgentLive = false;
  bool forceRedraw = false;
  bool applyTheme = false;
  uint8_t newThemeId = THEME_WARM_DAYLIGHT;
  AppState stateSnap;

  if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
    if (s_app.device_state == DeviceState::PRE_ALARM_15S &&
        (nowMs - s_app.countdown_last_tick_ms >= 1000UL)) {
      s_app.countdown_last_tick_ms += 1000UL;
      if (s_app.countdown_rem_s > 0) {
        s_app.countdown_rem_s--;
      }
      if (s_app.countdown_rem_s == 0) {
        s_app.device_state = DeviceState::FALL_ALERT;
        s_app.urgent_live_needed = true;
        s_app.force_display_redraw = true;
        s_app.seq_counter++;
        eventHistorySeq = s_app.seq_counter;
        eventHistoryState = DeviceState::FALL_ALERT;
        enqueueEventHistory = true;
      }
    } else if (s_app.device_state == DeviceState::CANCELLED &&
               (nowMs - s_app.cancelled_entered_ms >= CANCELLED_HOLD_MS)) {
      s_app.device_state = DeviceState::MONITORING;
      s_app.urgent_live_needed = true;
      s_app.force_display_redraw = true;
    }

    if (s_app.apply_pending_theme) {
      applyTheme = true;
      newThemeId = s_app.pending_theme_id;
      s_app.apply_pending_theme = false;
    }

    triggerCancelChirp = s_app.request_cancel_chirp;
    s_app.request_cancel_chirp = false;

    urgentLive = s_app.urgent_live_needed;
    s_app.urgent_live_needed = false;

    forceRedraw = s_app.force_display_redraw;
    s_app.force_display_redraw = false;

    stateSnap = s_app;
    xSemaphoreGive(g_stateMutex);
  } else {
    stateSnap = s_app;
  }

  if (applyTheme) {
    g_display.setTheme(newThemeId, true);
    if (s_uiScreen == UiScreen::WIFI_UI && g_wifiUi.isActive()) {
      g_wifiUi.forceRedraw();
    }
    forceRedraw = true;
  }

  // Auto-kembali ke Halaman 0 Utama jika idle di Diagnostik/Setting selama 60 detik
  if ((s_uiScreen == UiScreen::DIAGNOSTIC || s_uiScreen == UiScreen::SETTINGS ||
       s_uiScreen == UiScreen::THEME_PICKER) &&
      (nowMs - s_lastUiInteractionMs >= UI_IDLE_RETURN_HOME_MS)) {
    s_uiScreen = UiScreen::HOME;
  }

  // Safety Override juga menutup submenu bila state darurat aktif
  if (!otaWritingFlash && isEmergencyDeviceState(stateSnap.device_state) &&
      s_uiScreen != UiScreen::HOME) {
    g_display.notifyActivity(nowMs);
    closeSubmenusForEmergency();
  }

  // Dorong history event penting (otomatis ke CAT24C256 EEPROM jika sedang offline)
  if (enqueueEventHistory) {
    const BnoSample bno = g_sensorBno.getSample();
    const BatteryReading batt = g_battery.getReading();
    const NetworkStatus net = g_firebaseSync.getStatus();
    HistoryRecord rec = buildHistoryRecord(eventHistorySeq, eventHistoryState, bno, batt, net,
                                           !g_firebaseSync.isOnline());
    g_firebaseSync.enqueueHistory(rec);
  }

  // 11. Update Piezo Buzzer non-blocking (GPIO 15, LEDC CH 2)
  syncBuzzerWithState(stateSnap, triggerCancelChirp);
  g_buzzer.update(nowMs);

  // 12. Jadwal Uplink `/live` (periodik 1000 ms atau instan) + USB Serial Stream
  const uint32_t liveIntervalMs = g_serialBridge.getLiveIntervalMs();
  const bool periodicDue = (nowMs - s_lastLiveEmitMs >= liveIntervalMs);

  if (!otaWritingFlash && (urgentLive || periodicDue)) {
    s_lastLiveEmitMs = nowMs;

    uint32_t nextSeq = 0;
    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      s_app.seq_counter++;
      nextSeq = s_app.seq_counter;
      stateSnap = s_app;
      xSemaphoreGive(g_stateMutex);
    }

    const BnoSample uplinkBno = g_sensorBno.consumeUplinkSnapshot();
    const BatteryReading batt = g_battery.getReading();
    const NetworkStatus net = g_firebaseSync.getStatus();
    const uint16_t pendingEep = g_eeprom.getPendingCount();

    LiveTelemetryPacket livePkt = buildLivePacket(
        nextSeq, stateSnap, uplinkBno, batt, net, g_buzzer.isActive(), pendingEep);

    g_serialBridge.emitLiveTelemetry(livePkt);
    g_firebaseSync.enqueueLive(livePkt, urgentLive);
  }

  // 13. Ringkasan /history periodik tiap 10 detik saat normal & online
  if (!otaWritingFlash && (nowMs - s_lastHistorySummaryMs >= HISTORY_SUMMARY_INTERVAL_MS)) {
    s_lastHistorySummaryMs = nowMs;
    if (g_firebaseSync.isOnline()) {
      const BnoSample bno = g_sensorBno.getSample();
      const BatteryReading batt = g_battery.getReading();
      const NetworkStatus net = g_firebaseSync.getStatus();
      HistoryRecord summary = buildHistoryRecord(stateSnap.seq_counter, stateSnap.device_state,
                                                 bno, batt, net, false);
      g_firebaseSync.enqueueHistory(summary);
    }
  }

  // 14. Render ST7789 240x240 (FreeFonts + Partial Redraw + Safety Override + Auto-Dim)
  DisplayModel dispModel;
  dispModel.screen = s_uiScreen;
  dispModel.device_state = stateSnap.device_state;
  dispModel.bno = g_sensorBno.getSample();
  dispModel.battery = g_battery.getReading();
  dispModel.net = g_firebaseSync.getStatus();
  dispModel.thresholds = stateSnap.thresholds;
  dispModel.ota = otaSnap;
  dispModel.buzzer_on = g_buzzer.isActive();
  dispModel.find_me_active = stateSnap.find_me_active;
  dispModel.countdown_rem_s = stateSnap.countdown_rem_s;
  dispModel.last_button = stateSnap.last_button;
  dispModel.offline_pending_count = g_eeprom.getPendingCount();
  dispModel.btn_raw_mv = btnEv.raw_adc_mv;
  dispModel.eeprom_available = g_eeprom.isAvailable();
  dispModel.settings_cursor = s_settingsCursor;
  dispModel.theme_picker_cursor = s_themeCursor;
  dispModel.ap_client_count = g_netPortal.getApClientCount();
  dispModel.ap_saved_restarting = g_netPortal.isRestartPending();

  g_display.update(nowMs, dispModel, forceRedraw);

  // Yield ringan ke FreeRTOS scheduler Core 1
  vTaskDelay(pdMS_TO_TICKS(5));
}
