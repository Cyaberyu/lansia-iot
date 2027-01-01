#include "firebase_sync.h"
#include "config_pins.h"
#include "eeprom_storage.h"
#include "net_portal.h"
#include "serial_bridge.h"
#include "wifi_ui.h"

#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#warning "include/secrets.h belum dibuat — menggunakan nilai template dari include/secrets.example.h"
#endif

#include <ArduinoJson.h>
#include <Firebase_ESP_Client.h>
#include <Preferences.h>
#include <WiFi.h>
#include <sys/time.h>
#include <time.h>

FirebaseSync g_firebaseSync;

namespace {
constexpr const char* kNvsNamespace        = "lansia_cfg";
constexpr uint32_t kWifiRetryIntervalMs    = 10000UL;
constexpr uint32_t kStreamRetryIntervalMs  = 5000UL;
constexpr uint32_t kFallbackPollIntervalMs = 4000UL;
constexpr time_t   kMinValidEpochSec       = 1700000000L;  // Nov 2023+

FirebaseData s_fbData;
FirebaseData s_fbStream;
FirebaseAuth s_fbAuth;
FirebaseConfig s_fbConfig;

void firebaseNetworkTaskEntry(void* param) {
  auto* self = static_cast<FirebaseSync*>(param);
  for (;;) {
    self->taskLoop();
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

bool isPlaceholderCredential(const char* val, const char* placeholderPrefix) {
  if (!val || strlen(val) == 0) return true;
  return strncmp(val, placeholderPrefix, strlen(placeholderPrefix)) == 0;
}

// Wajib: Firebase-ESP-Client (v4.x) melewati strip "https://" saat `test_mode = true`,
// sehingga `database_url` harus berupa host bersih tanpa skema & trailing slash.
String extractRtdbHost(const char* rawUrl) {
  String host = rawUrl ? String(rawUrl) : String();
  host.trim();
  if (host.startsWith("https://")) {
    host.remove(0, 8);
  } else if (host.startsWith("http://")) {
    host.remove(0, 7);
  }
  const int slashIdx = host.indexOf('/');
  if (slashIdx >= 0) {
    host.remove(slashIdx);
  }
  return host;
}

int parseHttpMonth(const char* m) {
  static const char* const kMonths[12] = {
      "Jan", "Feb", "Mar", "Apr", "May", "Jun",
      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
  for (int i = 0; i < 12; ++i) {
    if (strncmp(m, kMonths[i], 3) == 0) return i;
  }
  return -1;
}

// Konversi UTC struct tm -> epoch seconds tanpa ketergantungan TZ lokal
int64_t utcTmToEpochSec(int year, int mon0, int day, int hour, int min, int sec) {
  int y = year;
  int m = mon0 + 1;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const int64_t era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned doy = (153 * (m - 3) + 2) / 5 + static_cast<unsigned>(day) - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  const int64_t days = era * 146097 + static_cast<int64_t>(doe) - 719468;
  return days * 86400LL + hour * 3600LL + min * 60LL + sec;
}

// Fallback sinkronisasi jam via HTTP Date header (port 80, nol BearSSL RAM)
// agar jam LCD WIB & ts_ms tetap akurat meski hotspot memblokir UDP NTP 123!
bool syncClockViaHttpDate() {
  WiFiClient client;
  client.setTimeout(2500);
  if (!client.connect("clients3.google.com", 80)) {
    return false;
  }
  client.print(
      "HEAD /generate_204 HTTP/1.1\r\n"
      "Host: clients3.google.com\r\n"
      "Connection: close\r\n\r\n");

  const uint32_t startMs = millis();
  while (client.connected() && !client.available() && (millis() - startMs < 2500UL)) {
    vTaskDelay(pdMS_TO_TICKS(10));
  }

  bool ok = false;
  while (client.available() && (millis() - startMs < 3000UL)) {
    String line = client.readStringUntil('\n');
    line.trim();
    if (line.length() == 0) break;
    if (line.startsWith("Date:") || line.startsWith("date:")) {
      // Format RFC 7231: "Date: Thu, 24 Dec 2026 14:15:30 GMT"
      char dow[8], monStr[8];
      int day = 0, year = 0, hh = 0, mm = 0, ss = 0;
      const char* p = line.c_str() + 5;
      while (*p == ' ') p++;
      if (sscanf(p, "%7[^,], %d %3s %d %d:%d:%d", dow, &day, monStr, &year, &hh, &mm, &ss) == 7) {
        const int mon0 = parseHttpMonth(monStr);
        if (mon0 >= 0 && year >= 2024) {
          const int64_t epochSec = utcTmToEpochSec(year, mon0, day, hh, mm, ss);
          if (epochSec >= kMinValidEpochSec) {
            struct timeval tv;
            tv.tv_sec = static_cast<time_t>(epochSec);
            tv.tv_usec = 0;
            settimeofday(&tv, nullptr);
            ok = true;
            break;
          }
        }
      }
    }
  }
  client.stop();
  return ok;
}
}  // namespace

FirebaseSync::FirebaseSync()
    : _cmdHandler(nullptr),
      _taskHandle(nullptr),
      _historyQueue(nullptr),
      _credentialsDirty(false),
      _paused(false),
      _firebaseInitialized(false),
      _streamStarted(false),
      _ntpConfigured(false),
      _otaRequested(false),
      _lastFbSuccessMs(0),
      _lastFbErrLogMs(0),
      _consecutiveFbErrors(0),
      _hasPendingLive(false),
      _pendingLiveUrgent(false),
      _hasPendingSharedCfg(false),
      _lastWifiAttemptMs(0),
      _lastHttpTimeAttemptMs(0),
      _lastPresenceMs(0),
      _lastStreamRetryMs(0),
      _lastFallbackPollMs(0),
      _lastEepromFlushMs(0) {
  memset(&_creds, 0, sizeof(_creds));
  memset(&_ipCfg, 0, sizeof(_ipCfg));
  memset(&_status, 0, sizeof(_status));
  memset(&_pendingLive, 0, sizeof(_pendingLive));
  memset(&_pendingSharedCfg, 0, sizeof(_pendingSharedCfg));
  _pendingOtaUrl[0] = '\0';
  _pendingOtaCmdId[0] = '\0';
  _status.wifi_rssi = -99;
  strlcpy(_status.ip_str, "0.0.0.0", sizeof(_status.ip_str));
  strlcpy(_status.device_id, DEFAULT_DEVICE_ID, sizeof(_status.device_id));
}

void FirebaseSync::loadCredentialsAndIpFromNvs() {
  String ssid = DEFAULT_WIFI_SSID;
  String pass = DEFAULT_WIFI_PASS;
  String devId = DEFAULT_DEVICE_ID;
  IpConfig loadedIp;
  memset(&loadedIp, 0, sizeof(loadedIp));
  strlcpy(loadedIp.subnet, "255.255.255.0", sizeof(loadedIp.subnet));
  strlcpy(loadedIp.dns, "8.8.8.8", sizeof(loadedIp.dns));

  bool foundInCfg = false;
  Preferences prefs;
  if (prefs.begin(kNvsNamespace, true)) {
    const String savedSsid = prefs.isKey("wifi_ssid") ? prefs.getString("wifi_ssid", "") : "";
    const String savedPass = prefs.isKey("wifi_pass") ? prefs.getString("wifi_pass", "") : "";
    const String savedDevId = prefs.isKey("device_id") ? prefs.getString("device_id", "") : "";

    loadedIp.use_static = prefs.isKey("ip_static") ? prefs.getBool("ip_static", false) : false;
    const String sIp  = prefs.isKey("ip_addr") ? prefs.getString("ip_addr", "") : "";
    const String sGw  = prefs.isKey("ip_gw") ? prefs.getString("ip_gw", "") : "";
    const String sSn  = prefs.isKey("ip_sn") ? prefs.getString("ip_sn", "255.255.255.0") : "255.255.255.0";
    const String sDns = prefs.isKey("ip_dns") ? prefs.getString("ip_dns", "8.8.8.8") : "8.8.8.8";
    prefs.end();

    if (savedSsid.length() > 0) {
      ssid = savedSsid;
      pass = savedPass;
      foundInCfg = true;
    }
    if (savedDevId.length() > 0) {
      devId = savedDevId;
    }
    strlcpy(loadedIp.ip, sIp.c_str(), sizeof(loadedIp.ip));
    strlcpy(loadedIp.gateway, sGw.c_str(), sizeof(loadedIp.gateway));
    strlcpy(loadedIp.subnet, sSn.c_str(), sizeof(loadedIp.subnet));
    strlcpy(loadedIp.dns, sDns.c_str(), sizeof(loadedIp.dns));
  }

  // Fallback ke profil terbaru dari namespace "lansia_wifi" jika "lansia_cfg" belum terisi
  if (!foundInCfg) {
    WifiProfile topProfile;
    if (WifiUi::loadProfiles(&topProfile, 1) > 0) {
      ssid = topProfile.ssid;
      pass = topProfile.pass;
    }
  }

  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
    strlcpy(_creds.ssid, ssid.c_str(), sizeof(_creds.ssid));
    strlcpy(_creds.pass, pass.c_str(), sizeof(_creds.pass));
    strlcpy(_creds.device_id, devId.c_str(), sizeof(_creds.device_id));
    _ipCfg = loadedIp;
    _status.use_static_ip = loadedIp.use_static;
    strlcpy(_status.device_id, devId.c_str(), sizeof(_status.device_id));
    xSemaphoreGive(g_stateMutex);
  }
}

bool FirebaseSync::saveWifiCredentials(const char* ssid, const char* pass, const char* deviceId,
                                       bool triggerReconnect) {
  if (!ssid || strlen(ssid) == 0 || !deviceId || strlen(deviceId) == 0) {
    return false;
  }

  Preferences prefs;
  if (!prefs.begin(kNvsNamespace, false)) {
    return false;
  }
  const size_t w1 = prefs.putString("wifi_ssid", ssid);
  prefs.putString("wifi_pass", pass ? pass : "");
  const size_t w2 = prefs.putString("device_id", deviceId);
  prefs.end();

  if (w1 == 0 || w2 == 0) {
    return false;
  }

  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(150)) == pdTRUE) {
    strlcpy(_creds.ssid, ssid, sizeof(_creds.ssid));
    strlcpy(_creds.pass, pass ? pass : "", sizeof(_creds.pass));
    strlcpy(_creds.device_id, deviceId, sizeof(_creds.device_id));
    strlcpy(_status.device_id, deviceId, sizeof(_status.device_id));
    if (triggerReconnect) {
      _credentialsDirty = true;
    }
    xSemaphoreGive(g_stateMutex);
  }

  if (triggerReconnect && _taskHandle != nullptr) {
    xTaskNotifyGive(_taskHandle);
  }
  return true;
}

bool FirebaseSync::saveIpConfig(const IpConfig& cfg) {
  Preferences prefs;
  if (!prefs.begin(kNvsNamespace, false)) {
    return false;
  }
  prefs.putBool("ip_static", cfg.use_static);
  prefs.putString("ip_addr", cfg.ip);
  prefs.putString("ip_gw", cfg.gateway);
  prefs.putString("ip_sn", cfg.subnet[0] ? cfg.subnet : "255.255.255.0");
  prefs.putString("ip_dns", cfg.dns[0] ? cfg.dns : "8.8.8.8");
  prefs.end();

  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(100)) == pdTRUE) {
    _ipCfg = cfg;
    _status.use_static_ip = cfg.use_static;
    xSemaphoreGive(g_stateMutex);
  }
  return true;
}

IpConfig FirebaseSync::getIpConfig() const {
  IpConfig snap;
  memset(&snap, 0, sizeof(snap));
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    snap = _ipCfg;
    xSemaphoreGive(g_stateMutex);
  }
  return snap;
}

void FirebaseSync::applySavedIpConfig() const {
  const IpConfig cfg = getIpConfig();
  if (cfg.use_static) {
    IPAddress ip, gw, sn, dns;
    if (ip.fromString(cfg.ip) && gw.fromString(cfg.gateway) && sn.fromString(cfg.subnet)) {
      if (!dns.fromString(cfg.dns)) {
        dns = IPAddress(8, 8, 8, 8);
      }
      WiFi.config(ip, gw, sn, dns);
      return;
    }
  }
  // Reset ke DHCP otomatis: WAJIB 0.0.0.0 (bukan INADDR_NONE / 255.255.255.255!)
  WiFi.config(IPAddress(0, 0, 0, 0), IPAddress(0, 0, 0, 0), IPAddress(0, 0, 0, 0), IPAddress(0, 0, 0, 0));
}

void FirebaseSync::setPaused(bool paused) {
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
    _paused = paused;
    if (paused) {
      _status.firebase_ready = false;
      _status.eeprom_flushing = false;
    }
    xSemaphoreGive(g_stateMutex);
  }
  if (_taskHandle != nullptr) {
    xTaskNotifyGive(_taskHandle);
  }
}

bool FirebaseSync::isPaused() const {
  bool p = false;
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    p = _paused;
    xSemaphoreGive(g_stateMutex);
  }
  return p;
}

void FirebaseSync::requestCloudOta(const char* url, const char* cmdId) {
  if (!url || strlen(url) < 8) return;
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
    strlcpy(_pendingOtaUrl, url, sizeof(_pendingOtaUrl));
    strlcpy(_pendingOtaCmdId, (cmdId && strlen(cmdId) > 0) ? cmdId : "", sizeof(_pendingOtaCmdId));
    _otaRequested = true;
    xSemaphoreGive(g_stateMutex);
  }
  if (_taskHandle != nullptr) {
    xTaskNotifyGive(_taskHandle);
  }
}

void FirebaseSync::releaseFirebaseSockets() {
  if (_streamStarted) {
    Firebase.RTDB.endStream(&s_fbStream);
    _streamStarted = false;
  }
  s_fbStream.stopWiFiClient();
  s_fbData.stopWiFiClient();
}

bool FirebaseSync::begin(CommandExecutorFn cmdHandler) {
  _cmdHandler = cmdHandler;
  loadCredentialsAndIpFromNvs();

  _historyQueue = xQueueCreate(16, sizeof(HistoryRecord));
  if (_historyQueue == nullptr) {
    g_serialBridge.logInfo("[NET] ERR: Failed to create history queue!");
    return false;
  }

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.persistent(false);
  // Anti-brownout & hemat baterai LiPo 1S: turunkan puncak TX sedikit + aktifkan Modem Sleep
  WiFi.setTxPower(WIFI_POWER_17dBm);
  WiFi.setSleep(true);
  applySavedIpConfig();

  BaseType_t res = xTaskCreatePinnedToCore(
      firebaseNetworkTaskEntry,
      "lansia_net_task",
      12288,
      this,
      1,
      &_taskHandle,
      0);

  if (res != pdPASS) {
    g_serialBridge.logInfo("[NET] ERR: Failed to create network FreeRTOS task!");
    return false;
  }
  return true;
}

void FirebaseSync::enqueueLive(const LiveTelemetryPacket& pkt, bool urgent) {
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    _pendingLive = pkt;
    _hasPendingLive = true;
    if (urgent) {
      _pendingLiveUrgent = true;
    }
    xSemaphoreGive(g_stateMutex);
  }
  if (urgent && _taskHandle != nullptr) {
    xTaskNotifyGive(_taskHandle);
  }
}

void FirebaseSync::enqueueHistory(const HistoryRecord& rec) {
  if (!isOnline() || _historyQueue == nullptr) {
    g_eeprom.pushOfflineRecord(rec);
    return;
  }

  if (xQueueSend(_historyQueue, &rec, 0) != pdTRUE) {
    g_eeprom.pushOfflineRecord(rec);
  } else if (_taskHandle != nullptr) {
    xTaskNotifyGive(_taskHandle);
  }
}

void FirebaseSync::enqueueSharedConfig(const ThresholdConfig& cfg) {
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
    _pendingSharedCfg = cfg;
    _hasPendingSharedCfg = true;
    xSemaphoreGive(g_stateMutex);
  }
  if (_taskHandle != nullptr) {
    xTaskNotifyGive(_taskHandle);
  }
}

uint64_t FirebaseSync::getEpochMs() const {
  struct timeval tv;
  if (gettimeofday(&tv, nullptr) == 0 && tv.tv_sec >= kMinValidEpochSec) {
    return (static_cast<uint64_t>(tv.tv_sec) * 1000ULL) +
           static_cast<uint64_t>(tv.tv_usec / 1000UL);
  }
  return 0ULL;
}

bool FirebaseSync::isNtpSynced() const {
  return getEpochMs() > 0ULL;
}

NetworkStatus FirebaseSync::getStatus() const {
  NetworkStatus snap;
  memset(&snap, 0, sizeof(snap));
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    snap = _status;
    xSemaphoreGive(g_stateMutex);
  }
  return snap;
}

NetworkCredentials FirebaseSync::getCredentials() const {
  NetworkCredentials snap;
  memset(&snap, 0, sizeof(snap));
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    snap = _creds;
    xSemaphoreGive(g_stateMutex);
  }
  return snap;
}

bool FirebaseSync::isOnline() const {
  bool online = false;
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    online = (!_paused) && _status.wifi_connected && _status.firebase_ready;
    xSemaphoreGive(g_stateMutex);
  }
  return online;
}

void FirebaseSync::handleWifiState(uint32_t nowMs) {
  NetworkCredentials creds = getCredentials();
  bool needReconnect = false;

  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
    needReconnect = _credentialsDirty;
    _credentialsDirty = false;
    xSemaphoreGive(g_stateMutex);
  }

  if (needReconnect) {
    releaseFirebaseSockets();
    WiFi.disconnect(true, false);
    _lastWifiAttemptMs = 0;
    g_serialBridge.logInfo("[WIFI] Applying new credentials from NVS...");
  }

  const bool connected = (WiFi.status() == WL_CONNECTED);

  if (!connected) {
    if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      _status.wifi_connected = false;
      _status.firebase_ready = false;
      _status.eeprom_flushing = false;
      _status.wifi_rssi = -99;
      strlcpy(_status.ip_str, "0.0.0.0", sizeof(_status.ip_str));
      xSemaphoreGive(g_stateMutex);
    }

    if (strlen(creds.ssid) == 0 || isPlaceholderCredential(creds.ssid, "NAMA_WIFI")) {
      return;
    }

    if (_lastWifiAttemptMs == 0 || (nowMs - _lastWifiAttemptMs >= kWifiRetryIntervalMs)) {
      _lastWifiAttemptMs = nowMs;
      applySavedIpConfig();
      if (creds.pass[0] != '\0') {
        WiFi.begin(creds.ssid, creds.pass);
      } else {
        WiFi.begin(creds.ssid);
      }
    }
    return;
  }

  if (!_ntpConfigured) {
    setenv("TZ", "WIB-7", 1);
    tzset();
    configTime(7 * 3600, 0, "time.google.com", "id.pool.ntp.org", "pool.ntp.org");
    _ntpConfigured = true;
    _lastHttpTimeAttemptMs = nowMs;
  }

  // Jika UDP NTP diblokir hotspot (>5 detik belum sinkron), fallback ke HTTP Date header
  if (!isNtpSynced() && (nowMs - _lastHttpTimeAttemptMs >= 5000UL)) {
    _lastHttpTimeAttemptMs = nowMs + 25000UL;  // retry tiap 30 detik jika gagal
    if (syncClockViaHttpDate()) {
      g_serialBridge.logInfo("[TIME] Clock synced via HTTP Date fallback (WIB UTC+7).");
    }
  }

  const int8_t rssi = static_cast<int8_t>(WiFi.RSSI());
  const String ipStr = WiFi.localIP().toString();
  const bool ntpOk = isNtpSynced();

  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    _status.wifi_connected = true;
    _status.ntp_synced = ntpOk;
    _status.wifi_rssi = rssi;
    strlcpy(_status.ip_str, ipStr.c_str(), sizeof(_status.ip_str));
    xSemaphoreGive(g_stateMutex);
  }

  if (!_firebaseInitialized) {
    initFirebaseClient();
  }
}

void FirebaseSync::initFirebaseClient() {
  if (isPlaceholderCredential(FIREBASE_RTDB_URL, "https://your-project")) {
    return;
  }

  const String rtdbHost = extractRtdbHost(FIREBASE_RTDB_URL);
  if (rtdbHost.length() == 0) {
    return;
  }

  s_fbConfig = FirebaseConfig();
  s_fbAuth = FirebaseAuth();

  s_fbConfig.database_url = rtdbHost;
  s_fbConfig.timeout.serverResponse = 5000;
  s_fbConfig.timeout.socketConnection = 5000;
  s_fbConfig.timeout.wifiReconnect = 5000;

  if (strlen(FIREBASE_DB_SECRET) > 0) {
    s_fbConfig.signer.tokens.legacy_token = FIREBASE_DB_SECRET;
  } else if (strlen(FIREBASE_USER_EMAIL) > 0 && strlen(FIREBASE_USER_PASSWORD) > 0) {
    s_fbConfig.api_key = FIREBASE_API_KEY;
    s_fbAuth.user.email = FIREBASE_USER_EMAIL;
    s_fbAuth.user.password = FIREBASE_USER_PASSWORD;
  } else if (FIREBASE_USE_ANON_AUTH) {
    s_fbConfig.api_key = FIREBASE_API_KEY;
    Firebase.signUp(&s_fbConfig, &s_fbAuth, "", "");
  } else {
    s_fbConfig.api_key = FIREBASE_API_KEY;
    s_fbConfig.signer.test_mode = true;
  }

  s_fbData.setBSSLBufferSize(4096, 1024);
  s_fbData.setResponseSize(2048);
  s_fbStream.setBSSLBufferSize(4096, 1024);
  s_fbStream.setResponseSize(2048);

  Firebase.reconnectNetwork(true);
  Firebase.begin(&s_fbConfig, &s_fbAuth);
  _firebaseInitialized = true;
  g_serialBridge.logInfo("[FB] Firebase RTDB client initialized.");
}

void FirebaseSync::ensureCommandStream(uint32_t nowMs) {
  if (_streamStarted) return;
  if (_lastStreamRetryMs != 0 && (nowMs - _lastStreamRetryMs < kStreamRetryIntervalMs)) {
    return;
  }
  _lastStreamRetryMs = nowMs;

  const NetworkCredentials creds = getCredentials();
  char path[96];
  snprintf(path, sizeof(path), "/devices/%s/commands", creds.device_id);

  if (Firebase.RTDB.beginStream(&s_fbStream, path)) {
    _streamStarted = true;
    g_serialBridge.logInfo("[FB] Downlink stream active on /commands.");
  }
}

void FirebaseSync::handleCommandJsonObject(JsonVariantConst obj, const char* fallbackCmdId) {
  if (!_cmdHandler) return;

  DownlinkCommand cmd;
  if (!parseDownlinkCommandJson(obj, fallbackCmdId, cmd)) {
    return;
  }

  // Fallback ekstra: jika jam belum sinkron & command membawa epoch ms valid, pakai untuk seed jam
  if (!isNtpSynced() && cmd.issued_ts_ms >= static_cast<uint64_t>(kMinValidEpochSec) * 1000ULL) {
    struct timeval tv;
    tv.tv_sec = static_cast<time_t>(cmd.issued_ts_ms / 1000ULL);
    tv.tv_usec = static_cast<suseconds_t>((cmd.issued_ts_ms % 1000ULL) * 1000ULL);
    settimeofday(&tv, nullptr);
  }

  CommandAckPacket ack = _cmdHandler(cmd);
  if (ack.applied_ts_ms == 0) {
    ack.applied_ts_ms = getEpochMs();
  }
  sendAckAndDeleteCommand(ack);
}

void FirebaseSync::sendAckAndDeleteCommand(const CommandAckPacket& ack) {
  const NetworkCredentials creds = getCredentials();

  String ackJsonStr;
  serializeCommandAckJson(ack, ackJsonStr);
  FirebaseJson fbJson;
  fbJson.setJsonData(ackJsonStr);

  char ackPath[128];
  snprintf(ackPath, sizeof(ackPath), "/devices/%s/ack/%s", creds.device_id, ack.cmd_id);
  Firebase.RTDB.setJSON(&s_fbData, ackPath, &fbJson);

  char cmdPath[128];
  snprintf(cmdPath, sizeof(cmdPath), "/devices/%s/commands/%s", creds.device_id, ack.cmd_id);
  Firebase.RTDB.deleteNode(&s_fbData, cmdPath);
}

void FirebaseSync::processCommandStream() {
  if (!_streamStarted) return;

  if (!Firebase.RTDB.readStream(&s_fbStream)) {
    _streamStarted = false;
    return;
  }
  if (s_fbStream.streamTimeout() || !s_fbStream.streamAvailable()) {
    return;
  }

  const String dataPath = s_fbStream.dataPath();
  const String eventType = s_fbStream.eventType();
  if (eventType != "put" && eventType != "patch") {
    return;
  }
  if (s_fbStream.dataTypeEnum() != firebase_rtdb_data_type_json) {
    return;
  }

  const String payload = s_fbStream.jsonString();
  if (payload.length() < 2 || payload == "null") {
    return;
  }

  JsonDocument doc;
  if (deserializeJson(doc, payload) != DeserializationError::Ok) {
    return;
  }

  if (dataPath == "/" || dataPath.length() == 0) {
    JsonObjectConst root = doc.as<JsonObjectConst>();
    for (JsonPairConst kv : root) {
      if (kv.value().is<JsonObjectConst>()) {
        handleCommandJsonObject(kv.value(), kv.key().c_str());
      }
    }
  } else {
    String childKey = dataPath;
    if (childKey.startsWith("/")) {
      childKey.remove(0, 1);
    }
    int slashIdx = childKey.indexOf('/');
    if (slashIdx > 0) {
      childKey = childKey.substring(0, slashIdx);
    }
    handleCommandJsonObject(doc.as<JsonVariantConst>(), childKey.c_str());
  }
}

void FirebaseSync::pollCommandsFallback(uint32_t nowMs) {
  if (_streamStarted) return;
  if (nowMs - _lastFallbackPollMs < kFallbackPollIntervalMs) return;
  _lastFallbackPollMs = nowMs;

  const NetworkCredentials creds = getCredentials();
  char path[96];
  snprintf(path, sizeof(path), "/devices/%s/commands", creds.device_id);

  if (!Firebase.RTDB.getJSON(&s_fbData, path)) {
    return;
  }
  if (s_fbData.dataTypeEnum() != firebase_rtdb_data_type_json) {
    return;
  }

  const String payload = s_fbData.jsonString();
  if (payload.length() < 2 || payload == "null") {
    return;
  }

  JsonDocument doc;
  if (deserializeJson(doc, payload) != DeserializationError::Ok) {
    return;
  }

  JsonObjectConst root = doc.as<JsonObjectConst>();
  for (JsonPairConst kv : root) {
    if (kv.value().is<JsonObjectConst>()) {
      handleCommandJsonObject(kv.value(), kv.key().c_str());
    }
  }
}

bool FirebaseSync::uploadLivePacket(const LiveTelemetryPacket& pkt) {
  const NetworkCredentials creds = getCredentials();
  char path[96];
  snprintf(path, sizeof(path), "/devices/%s/live", creds.device_id);

  String jsonStr;
  serializeLiveTelemetryJson(pkt, jsonStr);
  FirebaseJson fbJson;
  fbJson.setJsonData(jsonStr);

  const bool ok = Firebase.RTDB.setJSON(&s_fbData, path, &fbJson);
  if (ok) {
    _lastFbSuccessMs = millis();
    _consecutiveFbErrors = 0;
  } else {
    if (_consecutiveFbErrors < 10) _consecutiveFbErrors++;
    const uint32_t now = millis();
    if (now - _lastFbErrLogMs >= 5000UL) {
      _lastFbErrLogMs = now;
      String msg = String("[FB] ERR /live: ") + s_fbData.errorReason();
      g_serialBridge.logInfo(msg.c_str());
    }
  }
  return ok;
}

bool FirebaseSync::uploadPresence(uint64_t tsMs) {
  const NetworkCredentials creds = getCredentials();
  char path[96];
  snprintf(path, sizeof(path), "/devices/%s/presence", creds.device_id);

  String jsonStr;
  serializePresenceJson(true, tsMs, "none", jsonStr);
  FirebaseJson fbJson;
  fbJson.setJsonData(jsonStr);

  const bool ok = Firebase.RTDB.setJSON(&s_fbData, path, &fbJson);
  if (ok) {
    _lastFbSuccessMs = millis();
    _consecutiveFbErrors = 0;
  } else if (_consecutiveFbErrors < 10) {
    _consecutiveFbErrors++;
  }
  return ok;
}

bool FirebaseSync::pushHistoryRecord(const HistoryRecord& rec) {
  const NetworkCredentials creds = getCredentials();
  char path[96];
  snprintf(path, sizeof(path), "/devices/%s/history", creds.device_id);

  String jsonStr;
  serializeHistoryJson(rec, jsonStr);
  FirebaseJson fbJson;
  fbJson.setJsonData(jsonStr);

  return Firebase.RTDB.pushJSON(&s_fbData, path, &fbJson);
}

void FirebaseSync::flushOneEepromRecord(uint32_t nowMs) {
  if (!g_eeprom.isAvailable() || g_eeprom.getPendingCount() == 0) {
    if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      _status.eeprom_flushing = false;
      xSemaphoreGive(g_stateMutex);
    }
    return;
  }

  if (nowMs - _lastEepromFlushMs < EEPROM_FLUSH_INTERVAL_MS) {
    return;
  }
  _lastEepromFlushMs = nowMs;

  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    _status.eeprom_flushing = true;
    xSemaphoreGive(g_stateMutex);
  }

  HistoryRecord rec;
  if (!g_eeprom.peekOfflineRecord(rec)) {
    return;
  }

  rec.offline_sync = true;
  if (rec.ts_ms == 0) {
    rec.ts_ms = getEpochMs();
  }

  if (pushHistoryRecord(rec)) {
    g_eeprom.popOfflineRecord();
  }
}

void FirebaseSync::taskLoop() {
  const uint32_t nowMs = millis();

  // 0. Eksekusi Cloud HTTPS OTA jika ada permintaan (ACK OTA_STARTED sudah terkirim!)
  bool runOta = false;
  char otaUrl[192];
  char otaCmdId[64];
  otaUrl[0] = '\0';
  otaCmdId[0] = '\0';
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    if (_otaRequested) {
      runOta = true;
      _otaRequested = false;
      strlcpy(otaUrl, _pendingOtaUrl, sizeof(otaUrl));
      strlcpy(otaCmdId, _pendingOtaCmdId, sizeof(otaCmdId));
      _pendingOtaCmdId[0] = '\0';
      _status.firebase_ready = false;
      _status.eeprom_flushing = false;
    }
    xSemaphoreGive(g_stateMutex);
  }
  if (runOta) {
    // Bebaskan seluruh BearSSL Firebase sebelum HTTPUpdate agar heap RAM cukup!
    releaseFirebaseSockets();
    vTaskDelay(pdMS_TO_TICKS(150));
    const bool otaOk = g_netPortal.runCloudOta(otaUrl);
    // Jika OTA gagal (tidak restart), kirim ACK terminal ERROR ke RTDB agar dashboard langsung tahu
    if (!otaOk && strlen(otaCmdId) > 0 && WiFi.status() == WL_CONNECTED && _firebaseInitialized) {
      CommandAckPacket errAck;
      memset(&errAck, 0, sizeof(errAck));
      strlcpy(errAck.cmd_id, otaCmdId, sizeof(errAck.cmd_id));
      errAck.type = CommandType::OTA_UPDATE;
      errAck.status = AckStatus::ERROR;
      errAck.applied_ts_ms = getEpochMs();
      errAck.eeprom_saved = false;
      strlcpy(errAck.error_msg, "Cloud HTTPUpdate gagal mengunduh atau menulis flash", sizeof(errAck.error_msg));
      sendAckAndDeleteCommand(errAck);
    }
    return;
  }

  // 1. Jika sedang dipause (AP Portal / Local OTA / On-Device Wi-Fi UI), tutup SSL & idle
  if (isPaused()) {
    releaseFirebaseSockets();
    HistoryRecord queuedRec;
    while (_historyQueue != nullptr && xQueueReceive(_historyQueue, &queuedRec, 0) == pdTRUE) {
      g_eeprom.pushOfflineRecord(queuedRec);
    }
    return;
  }

  // 2. Kelola koneksi Wi-Fi non-blocking & NTP
  handleWifiState(nowMs);

  const bool fbReady = (WiFi.status() == WL_CONNECTED) && _firebaseInitialized && Firebase.ready();
  const bool cloudVerifiedOk = fbReady && (_lastFbSuccessMs > 0) && (_consecutiveFbErrors < 3);
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    _status.firebase_ready = cloudVerifiedOk;
    xSemaphoreGive(g_stateMutex);
  }

  if (!fbReady) {
    HistoryRecord queuedRec;
    while (_historyQueue != nullptr && xQueueReceive(_historyQueue, &queuedRec, 0) == pdTRUE) {
      g_eeprom.pushOfflineRecord(queuedRec);
    }
    return;
  }

  // 3. Pantau downlink commands (/devices/{deviceId}/commands) prioritas tinggi
  ensureCommandStream(nowMs);
  processCommandStream();
  pollCommandsFallback(nowMs);

  // Jika barusan ada command OTA_UPDATE, langsung keluar agar iterasi berikutnya segera flash
  if (_otaRequested) {
    return;
  }

  // 4. Refresh /presence secara periodik (< 5s jendela Stale)
  if (_lastPresenceMs == 0 || (nowMs - _lastPresenceMs >= PRESENCE_INTERVAL_MS)) {
    if (uploadPresence(getEpochMs())) {
      _lastPresenceMs = nowMs;
    }
  }

  // 5. Kirim paket /live terbaru (periodik 1 Hz atau instan berbasis event)
  LiveTelemetryPacket liveCopy;
  bool shouldSendLive = false;
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    if (_hasPendingLive) {
      liveCopy = _pendingLive;
      _hasPendingLive = false;
      _pendingLiveUrgent = false;
      shouldSendLive = true;
    }
    xSemaphoreGive(g_stateMutex);
  }
  if (shouldSendLive) {
    if (liveCopy.ts_ms == 0) {
      liveCopy.ts_ms = getEpochMs();
    }
    uploadLivePacket(liveCopy);
  }

  // 5b. Sinkronkan perubahan Durasi Alert / Threshold dari alat ke /devices/{id}/config
  ThresholdConfig sharedCfgCopy;
  bool shouldSyncCfg = false;
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    if (_hasPendingSharedCfg) {
      sharedCfgCopy = _pendingSharedCfg;
      _hasPendingSharedCfg = false;
      shouldSyncCfg = true;
    }
    xSemaphoreGive(g_stateMutex);
  }
  if (shouldSyncCfg) {
    const NetworkCredentials creds = getCredentials();
    char cfgPath[96];
    snprintf(cfgPath, sizeof(cfgPath), "/devices/%s/config", creds.device_id);
    FirebaseJson cfgJson;
    cfgJson.set("acc_threshold_g", roundDecimal2(sharedCfgCopy.acc_threshold_g));
    cfgJson.set("tilt_threshold_deg", roundDecimal1(sharedCfgCopy.tilt_threshold_deg));
    cfgJson.set("countdown_sec", static_cast<int>(sharedCfgCopy.countdown_sec));
    cfgJson.set("updated_at_ms", static_cast<double>(getEpochMs()));
    cfgJson.set("updated_by", "esp32_wearable");
    Firebase.RTDB.updateNode(&s_fbData, cfgPath, &cfgJson);
  }

  // 6. Kirim history event/summary dari antrean RAM
  HistoryRecord histRec;
  if (_historyQueue != nullptr && xQueueReceive(_historyQueue, &histRec, 0) == pdTRUE) {
    if (histRec.ts_ms == 0) {
      histRec.ts_ms = getEpochMs();
    }
    if (!pushHistoryRecord(histRec)) {
      g_eeprom.pushOfflineRecord(histRec);
    }
  }

  // 7. Flush antrean offline EEPROM CAT24C256 (1 record tiap 180 ms, offline_sync: true)
  flushOneEepromRecord(nowMs);
}
