#include "serial_bridge.h"
#include "config_pins.h"
#include "io_peripherals.h"
#include "wifi_ui.h"

#include <ArduinoJson.h>

SerialBridge g_serialBridge;

SerialBridge::SerialBridge()
    : _cmdHandler(nullptr),
      _serialMutex(nullptr),
      _rxLen(0),
      _streamEnabled(DEFAULT_SERIAL_STREAM_ON),
      _liveIntervalMs(LIVE_UPLINK_INTERVAL_MS) {
  memset(_rxBuf, 0, sizeof(_rxBuf));
}

void SerialBridge::begin(CommandExecutorFn cmdHandler) {
  _cmdHandler = cmdHandler;
  if (_serialMutex == nullptr) {
    _serialMutex = xSemaphoreCreateMutex();
  }
}

void SerialBridge::writeLineAtomic(const String& line) {
  if (_serialMutex && xSemaphoreTake(_serialMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
    Serial.println(line);
    xSemaphoreGive(_serialMutex);
  } else {
    Serial.println(line);
  }
}

void SerialBridge::logInfo(const char* msg) {
  if (!msg) return;
  if (_serialMutex && xSemaphoreTake(_serialMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
    Serial.println(msg);
    xSemaphoreGive(_serialMutex);
  } else {
    Serial.println(msg);
  }
}

void SerialBridge::emitLiveTelemetry(const LiveTelemetryPacket& pkt) {
  if (!_streamEnabled) return;
  String line;
  serializeLiveTelemetryJson(pkt, line);
  writeLineAtomic(line);
}

void SerialBridge::update() {
  while (Serial.available() > 0) {
    const int c = Serial.read();
    if (c < 0) break;

    if (c == '\r') {
      continue;
    }
    if (c == '\n') {
      if (_rxLen > 0) {
        _rxBuf[_rxLen] = '\0';
        processLine(_rxBuf);
        _rxLen = 0;
      }
      continue;
    }

    if (_rxLen < (kRxBufSize - 1)) {
      _rxBuf[_rxLen++] = static_cast<char>(c);
    } else {
      // Baris terlalu panjang -> buang sampai newline berikutnya
      _rxLen = 0;
    }
  }
}

void SerialBridge::processLine(const char* line) {
  if (!line || line[0] != '{') {
    return;
  }

  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, line);
  if (err != DeserializationError::Ok || !doc.is<JsonObject>()) {
    writeLineAtomic("{\"ack\":\"ERROR\",\"error_msg\":\"Invalid JSON payload\"}");
    return;
  }

  const char* cmdField = doc["cmd"].as<const char*>();
  if (cmdField != nullptr) {
    if (strcmp(cmdField, "SET_WIFI") == 0) {
      handleSetWifi(doc);
      return;
    }
    if (strcmp(cmdField, "SERIAL_STREAM") == 0) {
      handleSerialStreamToggle(doc);
      return;
    }
    if (strcmp(cmdField, "SET_INTERVAL") == 0) {
      handleSetInterval(doc);
      return;
    }
    if (strcmp(cmdField, "READ_ADC") == 0) {
      handleReadAdc();
      return;
    }
  }

  // Cek apakah merupakan DownlinkCommand (FIND_ME_BUZZER / ACK_RESET_ALERT / SET_THRESHOLD)
  // Format 100% identik dengan serialAdapter.ts `sendCommand()`
  DownlinkCommand cmd;
  if (parseDownlinkCommandJson(doc.as<JsonVariantConst>(), "", cmd)) {
    if (!_cmdHandler) {
      writeLineAtomic("{\"ack\":\"ERROR\",\"error_msg\":\"Command handler not registered\"}");
      return;
    }
    CommandAckPacket ack = _cmdHandler(cmd);
    if (ack.applied_ts_ms == 0) {
      ack.applied_ts_ms = g_firebaseSync.getEpochMs();
    }
    String ackLine;
    serializeCommandAckJson(ack, ackLine);
    writeLineAtomic(ackLine);
    return;
  }

  writeLineAtomic("{\"ack\":\"ERROR\",\"error_msg\":\"Unknown serial command\"}");
}

void SerialBridge::handleSetWifi(JsonDocument& doc) {
  const char* ssid = doc["ssid"].as<const char*>();
  const char* pass = doc["pass"].as<const char*>();
  const char* devId = doc["device_id"].as<const char*>();

  if (!ssid || strlen(ssid) == 0) {
    writeLineAtomic("{\"ack\":\"WIFI_ERROR\",\"error_msg\":\"Wi-Fi SSID tidak boleh kosong\"}");
    return;
  }

  NetworkCredentials current = g_firebaseSync.getCredentials();
  const char* targetDevId = (devId && strlen(devId) > 0) ? devId : current.device_id;

  if (g_firebaseSync.saveWifiCredentials(ssid, pass ? pass : "", targetDevId, true)) {
    // Simpan juga ke daftar 5 profil Wi-Fi ("lansia_wifi") agar dikenali di alat
    WifiUi::saveProfile(ssid, pass ? pass : "");
    // Exact ACK yang ditunggu serialAdapter.ts (`{"ack":"WIFI_SAVED"}`)
    writeLineAtomic("{\"ack\":\"WIFI_SAVED\"}");
  } else {
    writeLineAtomic("{\"ack\":\"WIFI_ERROR\",\"error_msg\":\"Gagal menyimpan kredensial ke NVS Preferences\"}");
  }
}

void SerialBridge::handleSerialStreamToggle(JsonDocument& doc) {
  const bool enabled = doc["enabled"] | true;
  _streamEnabled = enabled;

  JsonDocument resp;
  resp["ack"] = "SERIAL_STREAM_UPDATED";
  resp["enabled"] = _streamEnabled;
  String out;
  serializeJson(resp, out);
  writeLineAtomic(out);
}

void SerialBridge::handleSetInterval(JsonDocument& doc) {
  uint32_t ms = doc["ms"] | LIVE_UPLINK_INTERVAL_MS;
  if (ms < 200UL) ms = 200UL;
  if (ms > 5000UL) ms = 5000UL;
  _liveIntervalMs = ms;

  JsonDocument resp;
  resp["ack"] = "INTERVAL_UPDATED";
  resp["ms"] = _liveIntervalMs;
  String out;
  serializeJson(resp, out);
  writeLineAtomic(out);
}

void SerialBridge::handleReadAdc() {
  const BatteryReading batt = g_battery.sampleNow();
  uint16_t btnRaw = 0;
  bool btnStable = true;
  const HardwareButton btn = g_buttons.readInstantButton(&btnRaw, &btnStable);

  JsonDocument resp;
  resp["ack"] = "ADC_INFO";
  resp["batt_adc_mv"] = batt.raw_adc_mv;
  resp["batt_v"] = roundDecimal2(batt.batt_v);
  resp["batt_pct"] = batt.batt_pct;
  resp["btn_adc_raw"] = btnRaw;
  resp["btn_adc_mv"] = (static_cast<uint32_t>(btnRaw) * 3300UL) / 4095UL;
  resp["btn_stable"] = btnStable;
  resp["btn_detected"] = buttonToStr(btn);

  String out;
  serializeJson(resp, out);
  writeLineAtomic(out);
}
