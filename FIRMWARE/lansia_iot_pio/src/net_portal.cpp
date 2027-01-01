#include "net_portal.h"
#include "config_pins.h"
#include "firebase_sync.h"
#include "serial_bridge.h"
#include "wifi_ui.h"

#include <ArduinoJson.h>
#include <HTTPUpdate.h>
#include <Update.h>
#include <WebServer.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_task_wdt.h>

NetPortal g_netPortal;

namespace {
WebServer* s_server = nullptr;

// Halaman HTML AP Portal (disimpan di Flash PROGMEM -> 0 byte RAM statis)
const char kApPortalHtml[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LanSia IoT Setup</title><style>
body{font-family:system-ui,sans-serif;background:#f7f4ea;color:#13293d;margin:0;padding:18px}
.card{max-width:420px;margin:0 auto;background:#fff;border-radius:14px;padding:20px;box-shadow:0 4px 16px rgba(0,0,0,.08)}
h2{margin:0 0 6px;font-size:20px}p{margin:0 0 14px;color:#5c6b73;font-size:13px}
label{display:block;font-size:13px;font-weight:600;margin:10px 0 4px}
input,select{width:100%;box-sizing:border-box;padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px}
.static-box{display:none;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;margin-top:10px}
button{width:100%;margin-top:16px;padding:12px;border:0;border-radius:10px;background:#0f9d58;color:#fff;font-size:15px;font-weight:700;cursor:pointer}
</style></head><body><div class="card">
<h2>LanSia IoT — Setup Wi-Fi &amp; IP</h2>
<p>Konfigurasi disimpan permanen di NVS ESP32.</p>
<form method="POST" action="/save">
<label>Wi-Fi SSID</label><input id="ssid" name="ssid" required maxlength="32">
<label>Wi-Fi Password</label><input id="pass" name="pass" type="password" maxlength="64" placeholder="Kosongkan jika open Wi-Fi">
<label>Device ID</label><input id="dev" name="device_id" required maxlength="32" value="wearable_01">
<label>Mode Alamat IP</label>
<select id="ipm" name="ip_mode" onchange="toggleIp()">
<option value="dhcp">DHCP (Otomatis)</option>
<option value="static">Static IP (Manual)</option>
</select>
<div id="stbox" class="static-box">
<label>IP Address</label><input id="ip" name="ip" placeholder="192.168.1.50">
<label>Gateway</label><input id="gw" name="gw" placeholder="192.168.1.1">
<label>Subnet Mask</label><input id="sn" name="sn" value="255.255.255.0">
<label>DNS Server</label><input id="dns" name="dns" value="8.8.8.8">
</div>
<button type="submit">Simpan &amp; Restart ESP32</button>
</form></div><script>
function toggleIp(){document.getElementById('stbox').style.display=document.getElementById('ipm').value==='static'?'block':'none';}
fetch('/state.json').then(r=>r.json()).then(d=>{
  if(d.ssid)document.getElementById('ssid').value=d.ssid;
  if(d.device_id)document.getElementById('dev').value=d.device_id;
  if(d.use_static){document.getElementById('ipm').value='static';toggleIp();}
  if(d.ip)document.getElementById('ip').value=d.ip;
  if(d.gw)document.getElementById('gw').value=d.gw;
  if(d.sn)document.getElementById('sn').value=d.sn;
  if(d.dns)document.getElementById('dns').value=d.dns;
}).catch(()=>{});
</script></body></html>)rawliteral";

// Halaman HTML OTA Lokal (PROGMEM)
const char kOtaHtml[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LanSia IoT OTA Update</title><style>
body{font-family:system-ui,sans-serif;background:#0b0e14;color:#f8fafc;margin:0;padding:20px}
.card{max-width:420px;margin:0 auto;background:#161b26;border-radius:14px;padding:22px;border:1px solid #2a3242}
h2{margin:0 0 8px}p{color:#94a3b8;font-size:13px;margin:0 0 16px}
input[type=file]{width:100%;padding:12px;background:#0b0e14;border:1px dashed #475569;border-radius:10px;color:#e2e8f0;box-sizing:border-box}
button{width:100%;margin-top:14px;padding:12px;border:0;border-radius:10px;background:#10b981;color:#06281c;font-size:15px;font-weight:700;cursor:pointer}
.bar{width:100%;height:16px;background:#0b0e14;border-radius:8px;overflow:hidden;margin-top:16px}
.fill{width:0%;height:100%;background:#10b981;transition:width .15s}
#st{margin-top:10px;font-size:13px;color:#fbbf24}
</style></head><body><div class="card">
<h2>LanSia IoT — Local OTA</h2>
<p>Pilih file <code>firmware.bin</code> hasil <code>pio run</code> (partisi min_spiffs.csv).</p>
<input id="f" type="file" accept=".bin">
<button onclick="up()">Upload &amp; Flash Firmware</button>
<div class="bar"><div id="fl" class="fill"></div></div>
<div id="st">Menunggu file .bin...</div>
</div><script>
function up(){
  const f=document.getElementById('f').files[0];
  if(!f){alert('Pilih file .bin terlebih dahulu');return;}
  const fd=new FormData();fd.append('update',f,f.name);
  const x=new XMLHttpRequest();
  x.upload.onprogress=e=>{if(e.lengthComputable){const p=Math.round(e.loaded*100/e.total);
    document.getElementById('fl').style.width=p+'%';
    document.getElementById('st').textContent='Mengunggah: '+p+'%';}};
  x.onload=()=>{document.getElementById('st').textContent=x.status===200?'Berhasil! ESP32 sedang restart...':'Gagal: '+x.responseText;};
  x.onerror=()=>{document.getElementById('st').textContent='Koneksi terputus saat upload.';};
  x.open('POST','/update');x.send(fd);
}
</script></body></html>)rawliteral";

void feedWatchdogSafe() {
  if (esp_task_wdt_status(NULL) == ESP_OK) {
    esp_task_wdt_reset();
  }
  yield();
}
}  // namespace

NetPortal::NetPortal()
    : _mode(Mode::IDLE),
      _restartAtMs(0),
      _otaExpectedBytes(0),
      _lastReportedPct(255),
      _uiCb(nullptr) {
  memset(&_otaState, 0, sizeof(_otaState));
}

void NetPortal::setOtaState(const OtaProgressState& st) {
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
    _otaState = st;
    xSemaphoreGive(g_stateMutex);
  } else {
    _otaState = st;
  }
}

OtaProgressState NetPortal::getOtaState() const {
  OtaProgressState snap;
  memset(&snap, 0, sizeof(snap));
  if (g_stateMutex && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(30)) == pdTRUE) {
    snap = _otaState;
    xSemaphoreGive(g_stateMutex);
  } else {
    snap = _otaState;
  }
  return snap;
}

bool NetPortal::isOtaActive() const {
  return getOtaState().active;
}

bool NetPortal::isOtaWritingFlash() const {
  const OtaProgressState st = getOtaState();
  return st.active && st.writing_flash;
}

uint8_t NetPortal::getApClientCount() const {
  if (_mode != Mode::AP_PORTAL) return 0;
  return WiFi.softAPgetStationNum();
}

// ============================================================================
// AP PORTAL: Setup Wi-Fi & IP (DHCP / Static IP)
// ============================================================================
bool NetPortal::startApPortal() {
  stop();

  // Pause sesi Firebase sementara agar RAM heap aman sebelum menyalakan AP + WebServer
  g_firebaseSync.setPaused(true);
  vTaskDelay(pdMS_TO_TICKS(120));

  WiFi.disconnect(false, false);
  WiFi.mode(WIFI_AP);
  IPAddress apIp(192, 168, 4, 1);
  IPAddress apMask(255, 255, 255, 0);
  WiFi.softAPConfig(apIp, apIp, apMask);
  if (!WiFi.softAP(AP_PORTAL_SSID)) {
    g_serialBridge.logInfo("[PORTAL] ERR: Gagal menyalakan SoftAP!");
    WiFi.mode(WIFI_STA);
    g_firebaseSync.setPaused(false);
    return false;
  }

  s_server = new WebServer(80);
  s_server->on("/", HTTP_GET, [this]() { handleApRoot(); });
  s_server->on("/state.json", HTTP_GET, [this]() { handleApStateJson(); });
  s_server->on("/save", HTTP_POST, [this]() { handleApSave(); });
  s_server->onNotFound([this]() { handleApRoot(); });
  s_server->begin();

  _mode = Mode::AP_PORTAL;
  _restartAtMs = 0;
  g_serialBridge.logInfo("[PORTAL] AP Portal active: LanSia-Setup @ 192.168.4.1");
  return true;
}

void NetPortal::handleApRoot() {
  if (!s_server) return;
  s_server->send_P(200, "text/html", kApPortalHtml);
}

void NetPortal::handleApStateJson() {
  if (!s_server) return;
  const NetworkCredentials creds = g_firebaseSync.getCredentials();
  const IpConfig ipCfg = g_firebaseSync.getIpConfig();

  JsonDocument doc;
  doc["ssid"] = creds.ssid;
  doc["device_id"] = creds.device_id;
  doc["use_static"] = ipCfg.use_static;
  doc["ip"] = ipCfg.ip;
  doc["gw"] = ipCfg.gateway;
  doc["sn"] = ipCfg.subnet;
  doc["dns"] = ipCfg.dns;

  String out;
  serializeJson(doc, out);
  s_server->send(200, "application/json", out);
}

void NetPortal::handleApSave() {
  if (!s_server) return;

  String ssid = s_server->arg("ssid");
  String pass = s_server->arg("pass");
  String devId = s_server->arg("device_id");
  String ipMode = s_server->arg("ip_mode");
  ssid.trim();
  devId.trim();

  if (ssid.length() == 0 || devId.length() == 0) {
    s_server->send(400, "text/plain", "SSID dan Device ID wajib diisi.");
    return;
  }

  IpConfig ipCfg;
  memset(&ipCfg, 0, sizeof(ipCfg));
  ipCfg.use_static = (ipMode == "static");
  if (ipCfg.use_static) {
    String ipStr = s_server->arg("ip");
    String gwStr = s_server->arg("gw");
    String snStr = s_server->arg("sn");
    String dnsStr = s_server->arg("dns");
    ipStr.trim();
    gwStr.trim();
    snStr.trim();
    dnsStr.trim();

    IPAddress testIp, testGw, testSn, testDns;
    if (!testIp.fromString(ipStr) || !testGw.fromString(gwStr) || !testSn.fromString(snStr)) {
      s_server->send(400, "text/plain", "Format Static IP / Gateway / Subnet tidak valid.");
      return;
    }
    if (dnsStr.length() == 0 || !testDns.fromString(dnsStr)) {
      dnsStr = "8.8.8.8";
    }
    strlcpy(ipCfg.ip, ipStr.c_str(), sizeof(ipCfg.ip));
    strlcpy(ipCfg.gateway, gwStr.c_str(), sizeof(ipCfg.gateway));
    strlcpy(ipCfg.subnet, snStr.c_str(), sizeof(ipCfg.subnet));
    strlcpy(ipCfg.dns, dnsStr.c_str(), sizeof(ipCfg.dns));
  }

  // Simpan IP Config + Profil Wi-Fi + Kredensial Aktif ke NVS
  g_firebaseSync.saveIpConfig(ipCfg);
  WifiUi::saveProfile(ssid.c_str(), pass.c_str());
  g_firebaseSync.saveWifiCredentials(ssid.c_str(), pass.c_str(), devId.c_str(), false);

  s_server->send(200, "text/html",
                 "<html><body style='font-family:sans-serif;text-align:center;padding:40px'>"
                 "<h2>Pengaturan Tersimpan!</h2>"
                 "<p>LanSia IoT akan restart dalam 2 detik...</p></body></html>");
  _restartAtMs = millis() + 1500UL;
}

// ============================================================================
// LOCAL OTA: WebServer /update (Update.h)
// ============================================================================
bool NetPortal::startLocalOta() {
  stop();

  OtaProgressState st;
  memset(&st, 0, sizeof(st));
  st.active = true;
  st.writing_flash = false;
  st.percent = 0;

  if (WiFi.status() != WL_CONNECTED) {
    st.failed = true;
    strlcpy(st.url_display, "Wi-Fi Offline", sizeof(st.url_display));
    strlcpy(st.status_msg, "Hubungkan Wi-Fi dahulu", sizeof(st.status_msg));
    setOtaState(st);
    _mode = Mode::LOCAL_OTA;
    return false;
  }

  // Pause sesi Firebase sementara agar RAM heap lega selama flashing OTA
  g_firebaseSync.setPaused(true);
  vTaskDelay(pdMS_TO_TICKS(120));

  const String ip = WiFi.localIP().toString();
  snprintf(st.url_display, sizeof(st.url_display), "http://%s/update", ip.c_str());
  strlcpy(st.status_msg, "Buka URL di browser...", sizeof(st.status_msg));
  setOtaState(st);

  s_server = new WebServer(80);
  s_server->on("/", HTTP_GET, [this]() { handleOtaPage(); });
  s_server->on("/update", HTTP_GET, [this]() { handleOtaPage(); });
  s_server->on(
      "/update", HTTP_POST,
      [this]() { handleOtaUploadDone(); },
      [this]() { handleOtaUploadChunk(); });
  s_server->begin();

  _mode = Mode::LOCAL_OTA;
  _restartAtMs = 0;
  _otaExpectedBytes = 0;
  _lastReportedPct = 255;
  g_serialBridge.logInfo("[OTA] Local WebServer OTA active at /update");
  return true;
}

void NetPortal::handleOtaPage() {
  if (!s_server) return;
  s_server->send_P(200, "text/html", kOtaHtml);
}

void NetPortal::handleOtaUploadChunk() {
  if (!s_server) return;
  HTTPUpload& upload = s_server->upload();

  if (upload.status == UPLOAD_FILE_START) {
    feedWatchdogSafe();
    _otaExpectedBytes = (s_server->clientContentLength() > 0)
                            ? static_cast<size_t>(s_server->clientContentLength())
                            : 0;
    _lastReportedPct = 0;

    OtaProgressState st = getOtaState();
    st.active = true;
    st.writing_flash = true;
    st.failed = false;
    st.completed = false;
    st.percent = 0;
    strlcpy(st.status_msg, "Menulis flash...", sizeof(st.status_msg));
    setOtaState(st);
    if (_uiCb) _uiCb(st);

    if (!Update.begin(UPDATE_SIZE_UNKNOWN, U_FLASH)) {
      st.writing_flash = false;
      st.failed = true;
      snprintf(st.status_msg, sizeof(st.status_msg), "Init gagal: %s", Update.errorString());
      setOtaState(st);
      if (_uiCb) _uiCb(st);
    }
  } else if (upload.status == UPLOAD_FILE_WRITE) {
    feedWatchdogSafe();
    if (Update.isRunning()) {
      if (Update.write(upload.buf, upload.currentSize) != upload.currentSize) {
        OtaProgressState st = getOtaState();
        st.failed = true;
        snprintf(st.status_msg, sizeof(st.status_msg), "Write err: %s", Update.errorString());
        setOtaState(st);
        if (_uiCb) _uiCb(st);
        return;
      }

      uint8_t pct = 0;
      if (_otaExpectedBytes > 0) {
        uint64_t calc = (static_cast<uint64_t>(upload.totalSize) * 100ULL) / _otaExpectedBytes;
        pct = (calc >= 99ULL) ? 99U : static_cast<uint8_t>(calc);
      } else {
        pct = static_cast<uint8_t>((upload.totalSize / 16384U) % 95U);
      }

      if (_lastReportedPct == 255 || pct >= _lastReportedPct + 2U || pct == 99U) {
        _lastReportedPct = pct;
        OtaProgressState st = getOtaState();
        st.percent = pct;
        snprintf(st.status_msg, sizeof(st.status_msg), "Flashing %u KB...",
                 static_cast<unsigned>(upload.totalSize / 1024U));
        setOtaState(st);
        if (_uiCb) _uiCb(st);
      }
    }
  } else if (upload.status == UPLOAD_FILE_END) {
    feedWatchdogSafe();
    OtaProgressState st = getOtaState();
    if (Update.end(true)) {
      st.percent = 100;
      st.completed = true;
      st.failed = false;
      st.writing_flash = true;
      strlcpy(st.status_msg, "Selesai! Restart...", sizeof(st.status_msg));
    } else {
      st.failed = true;
      st.writing_flash = false;
      snprintf(st.status_msg, sizeof(st.status_msg), "Gagal: %s", Update.errorString());
    }
    setOtaState(st);
    if (_uiCb) _uiCb(st);
  } else if (upload.status == UPLOAD_FILE_ABORTED) {
    Update.abort();
    OtaProgressState st = getOtaState();
    st.failed = true;
    st.writing_flash = false;
    strlcpy(st.status_msg, "Upload dibatalkan", sizeof(st.status_msg));
    setOtaState(st);
    if (_uiCb) _uiCb(st);
  }
}

void NetPortal::handleOtaUploadDone() {
  if (!s_server) return;
  const bool ok = !Update.hasError();
  s_server->sendHeader("Connection", "close");
  s_server->send(ok ? 200 : 500, "text/plain", ok ? "OK" : Update.errorString());
  if (ok) {
    _restartAtMs = millis() + 1400UL;
  }
}

// ============================================================================
// CLOUD HTTPS OTA (Dipanggil dari Core 0 setelah BearSSL Firebase dihentikan)
// ============================================================================
bool NetPortal::runCloudOta(const char* url) {
  if (!url || strlen(url) < 8) return false;

  OtaProgressState st;
  memset(&st, 0, sizeof(st));
  st.active = true;
  st.writing_flash = true;
  st.percent = 0;
  strlcpy(st.url_display, "Cloud HTTPS OTA", sizeof(st.url_display));
  strlcpy(st.status_msg, "Menghubungi server...", sizeof(st.status_msg));
  setOtaState(st);

  g_serialBridge.logInfo("[OTA] Starting Cloud HTTPUpdate...");

  HTTPUpdate updater;
  updater.rebootOnUpdate(false);
  updater.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);

  uint8_t lastPct = 255;
  updater.onProgress([this, &lastPct](int cur, int total) {
    feedWatchdogSafe();
    uint8_t pct = 0;
    if (total > 0) {
      uint64_t calc = (static_cast<uint64_t>(cur) * 100ULL) / static_cast<uint64_t>(total);
      pct = (calc > 100ULL) ? 100U : static_cast<uint8_t>(calc);
    }
    if (lastPct == 255 || pct >= lastPct + 2U || pct == 100U) {
      lastPct = pct;
      OtaProgressState curSt = getOtaState();
      curSt.percent = pct;
      snprintf(curSt.status_msg, sizeof(curSt.status_msg), "Mengunduh %u KB...",
               static_cast<unsigned>(cur / 1024));
      setOtaState(curSt);
    }
  });

  t_httpUpdate_return ret = HTTP_UPDATE_FAILED;
  const bool isHttps = (strncmp(url, "https://", 8) == 0);

  if (isHttps) {
    WiFiClientSecure secClient;
    secClient.setInsecure();
    secClient.setTimeout(15000);
    ret = updater.update(secClient, String(url));
  } else {
    WiFiClient plainClient;
    plainClient.setTimeout(15000);
    ret = updater.update(plainClient, String(url));
  }

  if (ret == HTTP_UPDATE_OK) {
    OtaProgressState doneSt = getOtaState();
    doneSt.percent = 100;
    doneSt.completed = true;
    doneSt.failed = false;
    strlcpy(doneSt.status_msg, "Selesai! Restart...", sizeof(doneSt.status_msg));
    setOtaState(doneSt);
    g_serialBridge.logInfo("[OTA] Cloud OTA success. Rebooting...");
    vTaskDelay(pdMS_TO_TICKS(1500));
    ESP.restart();
    return true;
  }

  OtaProgressState errSt = getOtaState();
  errSt.failed = true;
  errSt.writing_flash = false;
  snprintf(errSt.status_msg, sizeof(errSt.status_msg), "Gagal: %.36s",
           updater.getLastErrorString().c_str());
  setOtaState(errSt);
  g_serialBridge.logInfo("[OTA] Cloud OTA failed.");
  vTaskDelay(pdMS_TO_TICKS(3500));

  memset(&errSt, 0, sizeof(errSt));
  setOtaState(errSt);
  return false;
}

// ============================================================================
// Stop & Loop Handler
// ============================================================================
void NetPortal::stop() {
  if (s_server != nullptr) {
    s_server->stop();
    delete s_server;
    s_server = nullptr;
  }

  if (_mode == Mode::AP_PORTAL) {
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
  }

  if (_mode != Mode::IDLE) {
    OtaProgressState cleared;
    memset(&cleared, 0, sizeof(cleared));
    setOtaState(cleared);
    _mode = Mode::IDLE;
    _restartAtMs = 0;
    g_firebaseSync.setPaused(false);
  }
}

void NetPortal::update(uint32_t nowMs) {
  if (_mode == Mode::IDLE) return;

  if (s_server != nullptr) {
    s_server->handleClient();
  }

  if (_restartAtMs != 0 && static_cast<int32_t>(nowMs - _restartAtMs) >= 0) {
    _restartAtMs = 0;
    delay(100);
    ESP.restart();
  }
}
