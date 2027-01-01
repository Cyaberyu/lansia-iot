#include <Arduino.h>
#include <Preferences.h>
#include <Wire.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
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
  bool reboot_requested;
  uint32_t reboot_request_ms;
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
    false,
    0,
};

// State navigasi UI Core 1
UiScreen s_uiScreen = UiScreen::HOME;
uint8_t s_settingsCursor = 0;
uint8_t s_themeCursor = 0;
uint8_t s_subCursor = 0;
bool s_subEditActive = false;
volatile bool s_testModeActive = false;  // Mode Uji / Maintenance (selalu OFF saat reboot demi keselamatan)
bool s_calibJustSaved = false;
uint32_t s_calibSavedAtMs = 0;
bool s_factoryResetArmed = false;
bool s_swallowUntilRelease = false;  // Cegah salah aksi saat membangunkan layar yang tidur

uint32_t s_lastUiInteractionMs = 0;
uint32_t s_lastLiveEmitMs = 0;
uint32_t s_lastHistorySummaryMs = 0;
uint32_t s_lastLowBattChirpMs = 0;
char s_resetReasonTag[8] = "PWR";

const char* resetReasonToShortTag(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON:  return "PWR";
    case ESP_RST_EXT:      return "EXT";
    case ESP_RST_SW:       return "SW";
    case ESP_RST_PANIC:    return "PAN";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:      return "WDT";
    case ESP_RST_BROWNOUT: return "BRN";
    case ESP_RST_DEEPSLEEP:return "SLP";
    default:               return "OTH";
  }
}

const char* resetReasonToLongName(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON:  return "POWERON";
    case ESP_RST_EXT:      return "EXT_PIN";
    case ESP_RST_SW:       return "SW_RESTART";
    case ESP_RST_PANIC:    return "PANIC_CRASH";
    case ESP_RST_INT_WDT:  return "INT_WDT";
    case ESP_RST_TASK_WDT: return "TASK_WDT";
    case ESP_RST_WDT:      return "OTHER_WDT";
    case ESP_RST_BROWNOUT: return "BROWNOUT (Tegangan 3.3V drop!)";
    case ESP_RST_DEEPSLEEP:return "DEEPSLEEP";
    default:               return "UNKNOWN";
  }
}

void initCore1Watchdog() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  esp_task_wdt_config_t wdtCfg = {};
  wdtCfg.timeout_ms = TWDT_TIMEOUT_SEC * 1000U;
  wdtCfg.idle_core_mask = 0;
  wdtCfg.trigger_panic = true;
  esp_task_wdt_reconfigure(&wdtCfg);
#else
  esp_task_wdt_init(TWDT_TIMEOUT_SEC, true);
#endif
  esp_task_wdt_add(NULL);
}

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
  pkt.test_mode = s_testModeActive;
  pkt.posture_calibrated = g_sensorBno.isTareActive();
  return pkt;
}

void onLocalOtaProgressUi(const OtaProgressState& otaSt) {
  DisplayModel m;
  memset(&m, 0, sizeof(m));
  m.screen = UiScreen::LOCAL_OTA;
  m.device_state = DeviceState::MONITORING;
  m.ota = otaSt;
  m.battery = g_battery.getReading();
  m.net = g_firebaseSync.getStatus();
  m.disp_cfg = g_display.getDisplaySettings();
  m.audio_cfg = g_buzzer.getSettings();
  g_display.update(millis(), m, false);
}

void performFactoryReset() {
  g_display.showBootSplash("Menghapus setelan...");
  g_firebaseSync.setPaused(true);

  const char* namespaces[] = {"lansia_cfg", "lansia_wifi", "lansia_ui", "lansia_bno"};
  for (size_t i = 0; i < sizeof(namespaces) / sizeof(namespaces[0]); ++i) {
    Preferences prefs;
    if (prefs.begin(namespaces[i], false)) {
      prefs.clear();
      prefs.end();
    }
  }
  g_eeprom.clearOfflineQueue();
  ThresholdConfig defCfg = {DEFAULT_ACC_THRESHOLD_G, DEFAULT_TILT_THRESHOLD_DEG, DEFAULT_COUNTDOWN_SEC};
  g_eeprom.saveConfig(defCfg);

  delay(400);
  ESP.restart();
}

// ============================================================================
// Shared Downlink Command Executor (Dipakai oleh Firebase Core 0 & Serial Core 1)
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
        if (cmd.countdown_sec < 3U || cmd.countdown_sec > 60U) {
          ack.status = AckStatus::REJECTED;
          strlcpy(ack.error_msg, "countdown_sec harus 3 - 60 s", sizeof(ack.error_msg));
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
      return ack;
    }

    case CommandType::CALIBRATE_POSTURE: {
      if (cmd.reset_calibration) {
        g_sensorBno.resetCalibration();
        s_calibJustSaved = false;
        g_serialBridge.logInfo("[BNO055] Remote calibration reset via downlink.");
      } else {
        if (!g_sensorBno.calibratePostureNow()) {
          ack.status = AckStatus::ERROR;
          strlcpy(ack.error_msg, "BNO055 belum siap untuk kalibrasi postur", sizeof(ack.error_msg));
          return ack;
        }
        s_calibJustSaved = true;
        s_calibSavedAtMs = millis();
        g_serialBridge.logInfo("[BNO055] Remote 1-click posture tare saved to NVS.");
      }
      if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
        s_app.urgent_live_needed = true;
        s_app.force_display_redraw = true;
        xSemaphoreGive(g_stateMutex);
      }
      return ack;
    }

    case CommandType::SET_TEST_MODE: {
      s_testModeActive = cmd.has_test_mode ? cmd.test_mode : !s_testModeActive;
      g_sensorBno.resetFallLatch();
      if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
        s_app.urgent_live_needed = true;
        s_app.force_display_redraw = true;
        xSemaphoreGive(g_stateMutex);
      }
      g_serialBridge.logInfo(s_testModeActive ? "[SYS] Remote Mode Uji AKTIF"
                                              : "[SYS] Remote Mode Uji NONAKTIF");
      return ack;
    }

    case CommandType::REBOOT_DEVICE: {
      if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
        s_app.reboot_requested = true;
        s_app.reboot_request_ms = millis();
        xSemaphoreGive(g_stateMutex);
      }
      g_serialBridge.logInfo("[SYS] Remote reboot scheduled (600ms)...");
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
    default: {
      const BuzzerPattern cur = g_buzzer.getPattern();
      if (snap.find_me_active) {
        g_buzzer.setPattern(BuzzerPattern::FIND_ME);
      } else if (cur != BuzzerPattern::BOOT_MELODY && cur != BuzzerPattern::PREVIEW_ALARM &&
                 cur != BuzzerPattern::CANCEL_CHIRP && cur != BuzzerPattern::LOW_BATT_CHIRP) {
        g_buzzer.setPattern(BuzzerPattern::OFF);
      }
      break;
    }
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
  s_subEditActive = false;
  s_factoryResetArmed = false;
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
  if (ev.pressed != HardwareButton::NONE || ev.repeated != HardwareButton::NONE) {
    s_lastUiInteractionMs = nowMs;
    g_buzzer.playButtonClick();
  }
  if (ev.pressed != HardwareButton::NONE) {
    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      s_app.last_button = ev.pressed;
      xSemaphoreGive(g_stateMutex);
    }
  }

  // 1. Submenu Pilih Wi-Fi (Async Scan + Saved Profiles + OSK 2D D-Pad Macro)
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

  // 1b. Submenu Durasi Alert & Threshold Jatuh (Countdown 3-30s, Acc g, Tilt deg -> EEPROM + RTDB)
  if (s_uiScreen == UiScreen::ALERT_SETTINGS) {
    ThresholdConfig cfg;
    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
      cfg = s_app.thresholds;
      xSemaphoreGive(g_stateMutex);
    } else {
      cfg = {DEFAULT_ACC_THRESHOLD_G, DEFAULT_TILT_THRESHOLD_DEG, DEFAULT_COUNTDOWN_SEC};
    }

    if (s_subEditActive) {
      bool changed = false;
      if (ev.repeated == HardwareButton::UP || ev.repeated == HardwareButton::DOWN) {
        const int dir = (ev.repeated == HardwareButton::UP) ? 1 : -1;
        if (s_subCursor == 0) {
          int next = static_cast<int>(cfg.countdown_sec) + dir * static_cast<int>(ev.repeat_step);
          if (next < 3) next = 3;
          if (next > 30) next = 30;
          cfg.countdown_sec = static_cast<uint8_t>(next);
          changed = true;
        } else if (s_subCursor == 1) {
          float step = 0.1f * static_cast<float>(ev.repeat_step > 2 ? 2 : 1);
          float next = roundDecimal1(cfg.acc_threshold_g + dir * step);
          if (next < 1.5f) next = 1.5f;
          if (next > 5.0f) next = 5.0f;
          cfg.acc_threshold_g = next;
          changed = true;
        } else {
          float next = roundf(cfg.tilt_threshold_deg + dir * static_cast<float>(ev.repeat_step));
          if (next < 30.0f) next = 30.0f;
          if (next > 85.0f) next = 85.0f;
          cfg.tilt_threshold_deg = next;
          changed = true;
        }
      } else if (ev.clicked == HardwareButton::OK || ev.clicked == HardwareButton::BACK) {
        s_subEditActive = false;
        g_eeprom.saveConfig(cfg);
        g_firebaseSync.enqueueSharedConfig(cfg);
        g_serialBridge.logInfo("[SYS] Alert countdown & threshold saved to EEPROM + synced to RTDB.");
        return;
      }

      if (changed && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
        s_app.thresholds = cfg;
        xSemaphoreGive(g_stateMutex);
      }
      return;
    }

    if (ev.repeated == HardwareButton::UP) {
      s_subCursor = (s_subCursor == 0) ? 2 : (s_subCursor - 1);
    } else if (ev.repeated == HardwareButton::DOWN) {
      s_subCursor = static_cast<uint8_t>((s_subCursor + 1) % 3);
    } else if (ev.clicked == HardwareButton::OK) {
      s_subEditActive = true;
    } else if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
      s_subEditActive = false;
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  // 2. Submenu Tampilan & Layar (Rotasi, Kecerahan 10-100%, Mode Auto 10s / Hidup / Mati)
  if (s_uiScreen == UiScreen::DISPLAY_SETTINGS) {
    DisplaySettings cfg = g_display.getDisplaySettings();
    if (s_subEditActive && s_subCursor == 1) {
      // Edit Kecerahan dengan akselerasi macro (step 1 -> 2 -> 5 -> 10)
      if (ev.repeated == HardwareButton::UP) {
        uint16_t next = static_cast<uint16_t>(cfg.brightness_pct) + ev.repeat_step;
        if (next > 100U) next = 100U;
        g_display.setBrightnessPct(static_cast<uint8_t>(next), false);
      } else if (ev.repeated == HardwareButton::DOWN) {
        int16_t next = static_cast<int16_t>(cfg.brightness_pct) - ev.repeat_step;
        if (next < 10) next = 10;
        g_display.setBrightnessPct(static_cast<uint8_t>(next), false);
      } else if (ev.clicked == HardwareButton::OK || ev.clicked == HardwareButton::BACK) {
        g_display.saveDisplaySettings();
        s_subEditActive = false;
      }
      return;
    }

    if (ev.repeated == HardwareButton::UP) {
      s_subCursor = (s_subCursor == 0) ? 2 : (s_subCursor - 1);
    } else if (ev.repeated == HardwareButton::DOWN) {
      s_subCursor = static_cast<uint8_t>((s_subCursor + 1) % 3);
    } else if (ev.clicked == HardwareButton::OK) {
      if (s_subCursor == 0) {
        g_display.setRotation(static_cast<uint8_t>((cfg.rotation + 1) % 4), true);
      } else if (s_subCursor == 1) {
        s_subEditActive = true;
      } else {
        g_display.setSleepMode(static_cast<uint8_t>((cfg.sleep_mode + 1) % 3), true);
      }
    } else if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
      s_subEditActive = false;
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  // 3. Submenu Suara & Buzzer (Vol Alarm 0-100%, Vol Tombol 0-100%, Suara Alarm, Suara Boot)
  if (s_uiScreen == UiScreen::AUDIO_SETTINGS) {
    AudioSettings acfg = g_buzzer.getSettings();
    if (s_subEditActive && (s_subCursor == 0 || s_subCursor == 1)) {
      uint8_t curVal = (s_subCursor == 0) ? acfg.alarm_vol_pct : acfg.btn_vol_pct;
      if (ev.repeated == HardwareButton::UP) {
        uint16_t next = static_cast<uint16_t>(curVal) + ev.repeat_step;
        if (next > 100U) next = 100U;
        if (s_subCursor == 0) {
          g_buzzer.setAlarmVolume(static_cast<uint8_t>(next), false);
        } else {
          g_buzzer.setButtonVolume(static_cast<uint8_t>(next), false);
          g_buzzer.playButtonClick();
        }
      } else if (ev.repeated == HardwareButton::DOWN) {
        int16_t next = static_cast<int16_t>(curVal) - ev.repeat_step;
        if (next < 0) next = 0;
        if (s_subCursor == 0) {
          g_buzzer.setAlarmVolume(static_cast<uint8_t>(next), false);
        } else {
          g_buzzer.setButtonVolume(static_cast<uint8_t>(next), false);
          g_buzzer.playButtonClick();
        }
      } else if (ev.clicked == HardwareButton::OK || ev.clicked == HardwareButton::BACK) {
        g_buzzer.saveSettings();
        s_subEditActive = false;
        if (s_subCursor == 0) g_buzzer.playPreviewAlarm();
      }
      return;
    }

    if (ev.repeated == HardwareButton::UP) {
      s_subCursor = (s_subCursor == 0) ? 3 : (s_subCursor - 1);
    } else if (ev.repeated == HardwareButton::DOWN) {
      s_subCursor = static_cast<uint8_t>((s_subCursor + 1) % 4);
    } else if (ev.clicked == HardwareButton::OK) {
      if (s_subCursor == 0 || s_subCursor == 1) {
        g_buzzer.stopBootOrPreview();
        s_subEditActive = true;
      } else if (s_subCursor == 2) {
        g_buzzer.setAlarmStyle(static_cast<uint8_t>((acfg.alarm_style + 1) % 4), true);
        g_buzzer.playPreviewAlarm();
      } else {
        g_buzzer.setBootStyle(static_cast<uint8_t>((acfg.boot_style + 1) % 3), true);
        g_buzzer.playBootMelody();
      }
    } else if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
      g_buzzer.stopBootOrPreview();
      s_subEditActive = false;
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  // 4. Submenu Kalibrasi Sensor BNO055 (1-Klik Berdiri Tegak + Reset)
  if (s_uiScreen == UiScreen::CALIB_SENSOR) {
    if (ev.repeated == HardwareButton::UP || ev.repeated == HardwareButton::DOWN) {
      s_subCursor = (s_subCursor == 0) ? 1 : 0;
    } else if (ev.clicked == HardwareButton::OK) {
      if (s_subCursor == 0) {
        if (g_sensorBno.calibratePostureNow()) {
          s_calibJustSaved = true;
          s_calibSavedAtMs = nowMs;
          g_buzzer.setPattern(BuzzerPattern::CANCEL_CHIRP);
          if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
            s_app.urgent_live_needed = true;  // Langsung kirim ke Web agar avatar 3D langsung berdiri!
            xSemaphoreGive(g_stateMutex);
          }
          g_serialBridge.logInfo("[BNO055] 1-click posture tare saved to NVS.");
        }
      } else {
        g_sensorBno.resetCalibration();
        s_calibJustSaved = false;
        if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
          s_app.urgent_live_needed = true;
          xSemaphoreGive(g_stateMutex);
        }
        g_serialBridge.logInfo("[BNO055] Calibration tare reset.");
      }
    } else if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
      s_calibJustSaved = false;
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  // 5. Submenu Restart / Factory Reset
  if (s_uiScreen == UiScreen::SYSTEM_RESET) {
    if (ev.repeated == HardwareButton::UP || ev.repeated == HardwareButton::DOWN) {
      s_subCursor = (s_subCursor == 0) ? 1 : 0;
      s_factoryResetArmed = false;
    } else if (ev.clicked == HardwareButton::OK) {
      if (s_subCursor == 0) {
        g_display.showBootSplash("Memulai ulang...");
        delay(350);
        ESP.restart();
      } else {
        if (!s_factoryResetArmed) {
          s_factoryResetArmed = true;
        } else {
          performFactoryReset();
        }
      }
    } else if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
      s_factoryResetArmed = false;
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  // 6. Submenu Tema Layar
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

  // 7. Submenu AP Portal
  if (s_uiScreen == UiScreen::AP_PORTAL) {
    if (ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) {
      g_netPortal.stop();
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  // 8. Submenu OTA Lokal
  if (s_uiScreen == UiScreen::LOCAL_OTA) {
    if ((ev.clicked == HardwareButton::BACK || ev.long_pressed == HardwareButton::BACK) &&
        !g_netPortal.isOtaWritingFlash()) {
      g_netPortal.stop();
      s_uiScreen = UiScreen::SETTINGS;
    }
    return;
  }

  if (s_uiScreen == UiScreen::CLOUD_OTA) {
    return;
  }

  // 9. Halaman 2: Menu Pengaturan (Scrollable 9 item dengan macro repeat!)
  if (s_uiScreen == UiScreen::SETTINGS) {
    const uint8_t count = DisplayUi::kSettingsItemCount;
    if (ev.repeated == HardwareButton::UP) {
      s_settingsCursor = (s_settingsCursor == 0) ? (count - 1) : (s_settingsCursor - 1);
    } else if (ev.repeated == HardwareButton::DOWN) {
      s_settingsCursor = static_cast<uint8_t>((s_settingsCursor + 1) % count);
    } else if (ev.clicked == HardwareButton::BACK) {
      s_uiScreen = UiScreen::HOME;
    } else if (ev.clicked == HardwareButton::OK) {
      s_subCursor = 0;
      s_subEditActive = false;
      switch (s_settingsCursor) {
        case 0:  // Mode Uji / Maintenance toggle
          s_testModeActive = !s_testModeActive;
          g_sensorBno.resetFallLatch();
          g_serialBridge.logInfo(s_testModeActive ? "[SYS] Mode Uji (Maintenance) AKTIF"
                                                  : "[SYS] Mode Uji (Maintenance) NONAKTIF");
          break;
        case 1:  // Durasi Alert & Threshold Jatuh (Countdown 3-30s -> EEPROM)
          s_uiScreen = UiScreen::ALERT_SETTINGS;
          break;
        case 2:  // Kalibrasi Sensor 1-Klik
          s_calibJustSaved = false;
          s_uiScreen = UiScreen::CALIB_SENSOR;
          break;
        case 3:  // Tampilan & Layar
          s_uiScreen = UiScreen::DISPLAY_SETTINGS;
          break;
        case 4:  // Suara & Buzzer
          s_uiScreen = UiScreen::AUDIO_SETTINGS;
          break;
        case 5:  // Tema Layar
          s_themeCursor = g_display.getThemeId();
          s_uiScreen = UiScreen::THEME_PICKER;
          break;
        case 6:  // Pilih Wi-Fi (Langsung di Alat)
          g_firebaseSync.setPaused(true);
          s_uiScreen = UiScreen::WIFI_UI;
          g_wifiUi.enter(nowMs);
          break;
        case 7:  // Setup Wi-Fi & IP (AP Portal)
          s_uiScreen = UiScreen::AP_PORTAL;
          g_netPortal.startApPortal();
          break;
        case 8:  // Update Firmware (OTA Lokal)
          s_uiScreen = UiScreen::LOCAL_OTA;
          g_netPortal.startLocalOta();
          break;
        case 9:  // Restart / Factory Reset
          s_factoryResetArmed = false;
          s_uiScreen = UiScreen::SYSTEM_RESET;
          break;
      }
    }
    return;
  }

  // 10. Halaman 0 (Utama) & Halaman 1 (Diagnostik) — Navigasi 3 Halaman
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
  delay(120);

  // 1. FreeRTOS Mutex (Bus I2C & Shared App State)
  g_i2cMutex = xSemaphoreCreateMutex();
  g_stateMutex = xSemaphoreCreateMutex();

  // 2. Serial Bridge JSON 1-baris & Deteksi Reset Reason (BROWNOUT / WDT / PWR / SW)
  const esp_reset_reason_t rstReason = esp_reset_reason();
  strlcpy(s_resetReasonTag, resetReasonToShortTag(rstReason), sizeof(s_resetReasonTag));
  g_serialBridge.begin(executeDownlinkCommand);
  char bootBanner[96];
  snprintf(bootBanner, sizeof(bootBanner), "[BOOT] LanSia IoT ESP32-WROOM-32D v%s | Reset: %s (%s)",
           FW_VERSION, resetReasonToLongName(rstReason), s_resetReasonTag);
  g_serialBridge.logInfo(bootBanner);

  // 3. Periferal Lokal (ST7789 + Tema/Rotasi/Kecerahan NVS, MLT-8530 Buzzer, Baterai, 5 Tombol)
  g_display.begin();
  g_buzzer.begin();
  g_battery.begin();
  g_buttons.begin();
  g_netPortal.setProgressUiCallback(onLocalOtaProgressUi);

  // 4. Mulai Animasi Loading Screen 3 Detik + Melodi Boot (Pink Panther non-blocking!)
  g_display.drawBootAnimInit();
  g_buzzer.playBootMelody();
  const uint32_t bootAnimStartMs = millis();

  // 5. Inisialisasi Bus I2C 400 kHz, EEPROM CAT24C256 & BNO055 (sambil melodi boot berjalan!)
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.setClock(I2C_FREQ_HZ);

  ThresholdConfig loadedCfg;
  g_eeprom.begin(loadedCfg);
  if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
    s_app.thresholds = loadedCfg;
    xSemaphoreGive(g_stateMutex);
  }

  g_sensorBno.begin();
  g_firebaseSync.begin(executeDownlinkCommand);

  // 6. Jalankan sisa animasi loading 3 detik secara non-blocking (murni loading sistem, tanpa kalibrasi saat boot)
  while (millis() - bootAnimStartMs < BOOT_ANIM_DURATION_MS) {
    const uint32_t now = millis();
    g_buzzer.update(now);
    g_serialBridge.update();
    g_display.drawBootAnimFrame(now - bootAnimStartMs, BOOT_ANIM_DURATION_MS);
    vTaskDelay(pdMS_TO_TICKS(15));
  }

  const uint32_t now = millis();
  s_lastLiveEmitMs = now;
  s_lastHistorySummaryMs = now;
  s_lastUiInteractionMs = now;
  s_lastLowBattChirpMs = now;
  initCore1Watchdog();
  g_display.notifyActivity(now);
  g_display.invalidateLayout();
  g_serialBridge.logInfo("[BOOT] Setup complete. Watchdog active (15s). Entering Core 1 loop.");
}

void loop() {
  esp_task_wdt_reset();
  const uint32_t nowMs = millis();

  // 1. Baca perintah USB Serial 1-baris
  g_serialBridge.update();

  // 2. Proses WebServer AP Portal / Local OTA jika aktif
  g_netPortal.update(nowMs);

  // 3. Update pembacaan Baterai LiPo 1S (GPIO 35)
  g_battery.update(nowMs);

  // 4. Scan 5 tombol fisik (raw ADC34 + median-of-7 + spread rejection + macro repeat)
  const ButtonEvent btnEv = g_buttons.update(nowMs);
  const bool otaWritingFlash = g_netPortal.isOtaWritingFlash();

  DeviceState curSt = DeviceState::MONITORING;
  if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    curSt = s_app.device_state;
    xSemaphoreGive(g_stateMutex);
  }
  const bool inEmergency = (!otaWritingFlash) && isEmergencyDeviceState(curSt);

  // 5. Bangunkan layar yang tidur pada sentuhan pertama (tanpa salah pencet menu!)
  if (s_swallowUntilRelease && btnEv.held == HardwareButton::NONE) {
    s_swallowUntilRelease = false;
  }

  if (btnEv.long_pressed == HardwareButton::START && !otaWritingFlash) {
    // SOS Global tetap selalu bekerja kapan pun (termasuk dari layar tidur!)
    s_swallowUntilRelease = false;
    triggerSosManual(nowMs);
  } else if (!inEmergency && g_display.isScreenAsleep() && btnEv.pressed != HardwareButton::NONE) {
    // Bangunkan layar dengan soft-start backlight TANPA klik buzzer serentak (cegah brownout spike!)
    g_display.notifyActivity(nowMs);
    s_lastUiInteractionMs = nowMs;
    s_swallowUntilRelease = true;
  } else if (!s_swallowUntilRelease) {
    if (btnEv.pressed != HardwareButton::NONE) {
      g_display.notifyActivity(nowMs);
    }
    if (inEmergency) {
      handleEmergencyButtons(btnEv, nowMs);
    } else {
      handleNormalButtons(btnEv, nowMs);
    }
  }

  // Bersihkan badge feedback "TERKALIBRASI!" setelah 3 detik
  if (s_calibJustSaved && (nowMs - s_calibSavedAtMs >= 3000UL)) {
    s_calibJustSaved = false;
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

  // 8. Sampling BNO055 50 Hz (tetap berjalan saat Mode Uji, namun fall trigger ditahan!)
  ThresholdConfig activeCfg;
  DeviceState curState = DeviceState::MONITORING;
  if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    activeCfg = s_app.thresholds;
    curState = s_app.device_state;
    xSemaphoreGive(g_stateMutex);
  }

  const bool allowFallTrigger =
      (!otaWritingFlash) && (!s_testModeActive) &&
      (curState == DeviceState::MONITORING || curState == DeviceState::CANCELLED);
  const BnoPollEvents bnoEv = g_sensorBno.update(nowMs, activeCfg, allowFallTrigger);

  // 9. Tangani hasil deteksi lokal BNO055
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

  // 10. Timer State Machine (PRE_ALARM_15S -> FALL_ALERT, CANCELLED 4s -> MONITORING)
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
      if (s_app.countdown_rem_s > 0) s_app.countdown_rem_s--;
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

  // Auto-kembali ke Halaman 0 Utama jika idle di menu selama 60 detik
  if ((s_uiScreen == UiScreen::DIAGNOSTIC || s_uiScreen == UiScreen::SETTINGS ||
       s_uiScreen == UiScreen::THEME_PICKER || s_uiScreen == UiScreen::DISPLAY_SETTINGS ||
       s_uiScreen == UiScreen::AUDIO_SETTINGS || s_uiScreen == UiScreen::CALIB_SENSOR ||
       s_uiScreen == UiScreen::SYSTEM_RESET || s_uiScreen == UiScreen::ALERT_SETTINGS) &&
      (nowMs - s_lastUiInteractionMs >= UI_IDLE_RETURN_HOME_MS)) {
    s_subEditActive = false;
    s_factoryResetArmed = false;
    s_uiScreen = UiScreen::HOME;
  }

  if (!otaWritingFlash && isEmergencyDeviceState(stateSnap.device_state) &&
      s_uiScreen != UiScreen::HOME) {
    g_display.notifyActivity(nowMs);
    closeSubmenusForEmergency();
  }

  if (enqueueEventHistory) {
    const BnoSample bno = g_sensorBno.getSample();
    const BatteryReading batt = g_battery.getReading();
    const NetworkStatus net = g_firebaseSync.getStatus();
    HistoryRecord rec = buildHistoryRecord(eventHistorySeq, eventHistoryState, bno, batt, net,
                                           !g_firebaseSync.isOnline());
    g_firebaseSync.enqueueHistory(rec);
  }

  // 10b. Eksekusi Remote Reboot setelah jeda 600ms (agar ACK selesai terkirim ke cloud/serial)
  if (stateSnap.reboot_requested && (nowMs - stateSnap.reboot_request_ms >= 600UL)) {
    g_display.showBootSplash("Memulai ulang...");
    delay(250);
    ESP.restart();
  }

  // 11. Update MLT-8530 Buzzer non-blocking + Pengingat Baterai Lemah (<15% khusus baterai LiPo)
  const BatteryReading curBatt = g_battery.getReading();
  if (!inEmergency && stateSnap.device_state == DeviceState::MONITORING &&
      curBatt.batt_v >= BATT_USB_ONLY_V_MAX && curBatt.batt_pct < BATT_LOW_REMINDER_PCT &&
      (nowMs - s_lastLowBattChirpMs >= BATT_LOW_REMINDER_MS)) {
    s_lastLowBattChirpMs = nowMs;
    g_buzzer.playLowBattChirp();
  }
  syncBuzzerWithState(stateSnap, triggerCancelChirp);
  g_buzzer.update(nowMs);

  // 12. Jadwal Uplink `/live` + USB Serial Stream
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

  // 14. Render ST7789 240x240
  DisplayModel dispModel;
  dispModel.screen = s_uiScreen;
  dispModel.device_state = stateSnap.device_state;
  dispModel.bno = g_sensorBno.getSample();
  dispModel.battery = g_battery.getReading();
  dispModel.net = g_firebaseSync.getStatus();
  dispModel.thresholds = stateSnap.thresholds;
  dispModel.ota = otaSnap;
  dispModel.disp_cfg = g_display.getDisplaySettings();
  dispModel.audio_cfg = g_buzzer.getSettings();
  dispModel.buzzer_on = g_buzzer.isActive();
  dispModel.find_me_active = stateSnap.find_me_active;
  dispModel.test_mode_active = s_testModeActive;
  dispModel.tare_active = g_sensorBno.isTareActive();
  dispModel.countdown_rem_s = stateSnap.countdown_rem_s;
  dispModel.last_button = stateSnap.last_button;
  dispModel.offline_pending_count = g_eeprom.getPendingCount();
  dispModel.btn_raw_adc = btnEv.raw_adc_val;
  dispModel.eeprom_available = g_eeprom.isAvailable();
  dispModel.settings_cursor = s_settingsCursor;
  dispModel.sub_cursor = s_subCursor;
  dispModel.sub_edit_active = s_subEditActive;
  dispModel.theme_picker_cursor = s_themeCursor;
  dispModel.calib_just_saved = s_calibJustSaved;
  dispModel.factory_reset_armed = s_factoryResetArmed;
  dispModel.ap_client_count = g_netPortal.getApClientCount();
  dispModel.ap_saved_restarting = g_netPortal.isRestartPending();
  strlcpy(dispModel.reset_reason, s_resetReasonTag, sizeof(dispModel.reset_reason));

  g_display.update(nowMs, dispModel, forceRedraw);

  vTaskDelay(pdMS_TO_TICKS(5));
}
