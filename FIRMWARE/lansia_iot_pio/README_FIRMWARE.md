# LanSia IoT — Firmware ESP32-WROOM-32D (PlatformIO / Arduino)

Firmware perangkat wearable pemantau postur & deteksi jatuh **LanSia IoT** berbasis **ESP32-WROOM-32D**, 100% sinkron dengan kontrak JSON pada `FIREBASE_SCHEMA.json`, `FIRMWARE_SYNC.md`, `firebaseAdapter.ts`, dan `serialAdapter.ts`.

---

## 1. Pemetaan Pin Hardware (`include/config_pins.h`)

| Komponen | Pin ESP32 | Catatan Teknis |
| :--- | :--- | :--- |
| **TFT ST7789 1.3" (240×240)** | `MOSI=23`, `SCLK=18`, `RST=25`, `DC=26`, `BLK=27`, `CS=-1` | Hardware SPI `SPI_MODE3` (tanpa CS), Backlight PWM LEDC CH 0 |
| **Bus I2C (400 kHz)** | `SDA=21`, `SCL=22` | Dilindungi FreeRTOS Mutex `g_i2cMutex` |
| **IMU Bosch BNO055** | I2C `0x29` (auto-fallback `0x28`) | Sampling `50 Hz`, default `OPERATION_MODE_IMUPLUS` (opsi `NDOF`) |
| **EEPROM CAT24C256** | I2C `0x50` | Threshold dinamis + Ring-Buffer 256 slot offline (`5 ms` jeda tulis) |
| **Buzzer MLT-8530 (Pasif SMD)** | `GPIO 15` | LEDC CH 2 non-blocking, volume terpisah Alarm & Tombol (`0–100%`), 4 suara alarm, boot Pink Panther |
| **Sensor Baterai LiPo 1S** | `GPIO 35` | Pembagi `100k / 100k` + `100nF`, `3.30V` (0%) – `4.20V` (100%), `analogReadMilliVolts()` |
| **5 Tombol Fisik** | `GPIO 34` (ADC Ladder 12-bit) | `R15=10k` pull-up; `OK=0Ω`, `DOWN=3.3k`, `BACK=10k`, `UP=22k`, `START=47k`; median-of-7 + spread reject + macro repeat |
| **Status LED (LED2–LED5)** | Nonaktif (`ENABLE_STATUS_LEDS false`) | Mencegah konflik pin dengan TFT LCD (`25, 26, 27`) |

---

## 2. Arsitektur Dual-Core Non-Blocking

- **Core 1 (Real-Time Loop):**
  - Sampling BNO055 `50 Hz` (`20 ms`) + pelacakan `peak_acc_g` jendela kirim & fallback deteksi jatuh lokal (`acc_g > acc_threshold_g` + sudut rebah `> tilt_threshold_deg`).
  - Debounce 5 tombol fisik (`BACK` membatalkan alarm -> `CANCELLED`, `START` memicu `SOS_MANUAL`, `OK` reset ke `MONITORING`, `UP`/`DOWN` atur kecerahan layar).
  - Pola bunyi buzzer non-blocking & partial-update ST7789 anti-flicker.
  - Protokol USB Serial 1-baris JSON (`115200 baud`) untuk provisioning Wi-Fi & mode fallback USB-C.
- **Core 0 (`lansia_net_task` — FreeRTOS Task):**
  - Auto-reconnect Wi-Fi + sinkronisasi NTP (`pool.ntp.org`, UTC+7 WIB).
  - Uplink `/devices/{deviceId}/live` tiap `1000 ms` (atau instan `< 50 ms` saat event/state berubah), `/presence` tiap `4000 ms`, dan `/history` (event penting, ringkasan 10 detik, serta flush CAT24C256 dengan jeda `180 ms` & `offline_sync: true`).
  - Downlink stream `/devices/{deviceId}/commands` (`FIND_ME_BUZZER`, `ACK_RESET_ALERT`, `SET_THRESHOLD`), kirim ACK ke `/ack/{cmd_id}`, lalu hapus node command yang sudah diproses.

---

## 3. Setup Kredensial (`include/secrets.h`)

Salin file template kredensial sebelum mengunggah firmware ke perangkat:

```powershell
Copy-Item include/secrets.example.h include/secrets.h
```

Lalu buka `include/secrets.h` dan isi:
- `DEFAULT_WIFI_SSID` & `DEFAULT_WIFI_PASS`
- `FIREBASE_RTDB_URL` (contoh: `https://nama-proyek-default-rtdb.asia-southeast1.firebasedatabase.app`)
- `FIREBASE_API_KEY` (dari Firebase Console → Project Settings → Web App)
- `DEFAULT_DEVICE_ID` (default `"wearable_01"`)

> **Catatan:** Kredensial Wi-Fi dan `device_id` juga dapat diubah kapan saja lewat Web Dashboard (menu **Sambungkan ESP32 → Provisioning Wi-Fi USB**) tanpa kompilasi ulang. Data disimpan permanen di NVS `Preferences` ESP32 dan otomatis dipakai setelah reboot.

---

## 4. Perintah Build, Upload & Monitor (PlatformIO CLI)

Jalankan dari dalam folder proyek `lansia_iot_pio/`:

```powershell
# 1. Kompilasi firmware
pio run

# 2. Unggah ke ESP32-WROOM-32D via USB
pio run -t upload

# 3. Buka Serial Monitor (115200 baud + ESP32 Exception Decoder)
pio device monitor
```

---

## 5. Kalibrasi Cepat ADC Baterai & 5 Tombol (`GPIO 35` & `GPIO 34`)

Firmware menyediakan perintah diagnostik `{"cmd":"READ_ADC"}` melalui Serial Monitor (`115200 baud`) agar Anda dapat melakukan kalibrasi tanpa memodifikasi kode uji:

### A. Kalibrasi Sensor Baterai LiPo 1S (`GPIO 35`)
1. Ukur tegangan baterai LiPo asli menggunakan multimeter digital (misalnya `V_multimeter = 4.08 V`).
2. Kirim baris JSON berikut melalui Serial Monitor:
   ```json
   {"cmd":"READ_ADC"}
   ```
3. ESP32 membalas contoh:
   ```json
   {"ack":"ADC_INFO","batt_adc_mv":2012,"batt_v":4.02,"batt_pct":80,"btn_adc_mv":3295,"btn_detected":"NONE"}
   ```
4. Hitung faktor kalibrasi halus:
   $$\text{BATT\_CAL\_FACTOR} = \frac{V_{\text{multimeter}}}{V_{\text{terbaca}}} = \frac{4.08}{4.02} \approx 1.015$$
5. Masukkan nilai tersebut ke `#define BATT_CAL_FACTOR 1.015f` pada `include/config_pins.h`, lalu upload ulang.

### B. Kalibrasi 5 Tombol Resistor Ladder (`GPIO 34` — Raw 12-bit `0..4095`)
Nilai default `v1.1.0` sudah disesuaikan dengan skematik PCB (`R15=10k` pull-up ke `3V3_SENSOR`; `OK=0Ω`, `DOWN=3.3k`, `BACK=10k`, `UP=22k`, `START=47k` ke `GND`) memakai `analogRead(34)` dengan filter **median-of-7 + spread rejection** agar bebas glitch tombol ganda / loncat tombol:
- `OK`: `0–380`
- `DOWN`: `600–1420`
- `BACK`: `1600–2400`
- `UP`: `2500–3100`
- `START`: `3160–3680`
- `IDLE`: `≥ 3800`

Untuk verifikasi langsung di board Anda: buka **Halaman 1 (Diagnostik)** dan lihat nilai `AD:` live, atau kirim `{"cmd":"READ_ADC"}` di Serial Monitor (`btn_adc_raw`, `btn_detected`, `btn_stable`). Rentang dapat disetel halus di `include/config_pins.h` (`BTN_*_RAW_MIN/MAX`). Jika suatu saat diganti 5 pin digital terpisah, aktifkan `#define BUTTON_MODE_DIGITAL`.

---

## 6. Referensi Protokol JSON USB Serial (`115200 baud`)

| Arah | Contoh Payload 1-Baris JSON | Fungsi |
| :--- | :--- | :--- |
| PC → ESP32 | `{"cmd":"SET_WIFI","ssid":"HomeWiFi","pass":"12345678","device_id":"wearable_01"}` | Simpan Wi-Fi & Device ID ke NVS, balas `{"ack":"WIFI_SAVED"}`, lalu reconnect |
| PC → ESP32 | `{"cmd":"SERIAL_STREAM","enabled":true}` | Aktifkan/matikan stream 1-baris JSON `/live` (default aktif untuk fallback USB-C) |
| PC → ESP32 | `{"cmd":"SET_INTERVAL","ms":500}` | Ubah interval kirim `/live` (`200–5000 ms`, berguna untuk uji QoS Skenario C) |
| PC → ESP32 | `{"cmd":"READ_ADC"}` | Baca tegangan mV mentah `GPIO 35` & `GPIO 34` untuk kalibrasi cepat |
| PC → ESP32 | `{"cmd_id":"cmd_1","type":"FIND_ME_BUZZER","buzzer_target":true}` | Kendali buzzer Find-Me via USB Serial (balas JSON `CommandAck`) |
| PC → ESP32 | `{"cmd_id":"cmd_2","type":"ACK_RESET_ALERT"}` | Reset alarm ke `MONITORING` via USB Serial |
| PC → ESP32 | `{"cmd_id":"cmd_3","type":"SET_THRESHOLD","acc_threshold_g":2.5,"tilt_threshold_deg":60,"countdown_sec":15}` | Simpan threshold baru ke CAT24C256 & balas JSON `CommandAck` (`eeprom_saved: true`) |
| PC → ESP32 | `{"cmd_id":"cmd_4","type":"SET_THEME","theme":1}` | Ganti tema layar ST7789 (`0..4`) dan simpan ke NVS `"lansia_ui"` |
| PC → ESP32 | `{"cmd_id":"cmd_5","type":"OTA_UPDATE","url":"https://.../firmware.bin"}` | Balas `status:"OTA_STARTED"`, tutup SSL Firebase, lalu jalankan HTTPS OTA dengan progress bar di LCD |

---

## 7. Fitur UI ST7789, Audio MLT-8530, Kalibrasi 1-Klik, Wi-Fi On-Device, AP Portal & OTA (`v1.1.0`)

- **Partisi OTA:** Menggunakan `board_build.partitions = min_spiffs.csv` (2 slot OTA ~1,96 MB).
- **Boot Screen Animasi 3 Detik (Non-Blocking):** Menampilkan logo **LanSia IoT**, status kalibrasi/warmup BNO055, dan progress bar 3 detik sembari memutar melodi boot (**Pink Panther** 120 BPM non-blocking / Chime / Mati) tanpa memblokir sistem.
- **4 Smooth FreeFonts & 5 Tema Terkurasi:** `Lansia Terang` (default), `Lansia Gelap`, `Halloween` (ikon labu), `Salju` (ikon kristal + titik salju tepi), dan `Tahun Baru` (ikon bintang), dengan rotasi default **180° (`LCD_ROTATION = 2`)** dan partial redraw anti-kedip.
- **Navigasi 3 Halaman (`UP`/`DOWN`) + Macro Hold Acceleration:**
  1. **Halaman 0 (Utama):** Top bar Baterai + Wi-Fi 3 busur (`OK`/`WF`/`OFF`), jam NTP WIB besar `HH:MM`, tanggal Indonesia, pill status (`AMAN` / `MODE UJI`), dan footer `[BATAL]` / `[SOS]`.
  2. **Halaman 1 (Diagnostik):** Layout 2 kolom `FreeMonoBold9pt7b` (`ACC`, `LIN`, `P/R/Y`, `CAL`, `V`, `RSSI`, `EEP`, `AD:` raw 12-bit live, `IP` + `DH`/`ST`, `FW_VERSION`).
  3. **Halaman 2 (Pengaturan — 10 Item Scrollable):**
     - **Mode Uji (`OFF`/`ON`):** Menahan pemicu alarm jatuh lokal saat maintenance/uji coba sambil tetap streaming telemetri (otomatis `OFF` saat reboot demi keselamatan).
     - **Durasi Alert (`3–30 dtk`):** Atur durasi hitung mundur Pre-Alarm (`3..30 dtk`), batas benturan (`1.5..5.0 g`), dan batas kemiringan (`30..85°`) langsung dari alat — tersimpan ke EEPROM CAT24C256 & otomatis sinkron ke Website + App Android via RTDB `/config`.
     - **Kalibrasi Sensor (1-Klik Berdiri):** Simpan quaternion tare (`q_tare`) + offset 22-byte BNO055 ke NVS `"lansia_bno"` agar postur vertikal di pinggang terbaca `Pitch ≈ 0°, Roll ≈ 0°` (avatar 3D langsung berdiri tegak), plus opsi `Reset Kalibrasi`.
     - **Tampilan & Layar:** Atur **Rotasi** (`0°/90°/180°/270°`), **Kecerahan** (`10–100%`, macro akselerasi saat ditahan), dan **Mode Layar** (`Auto 10s` = backlight 0% mati otomatis setelah 10 detik idle + bangunkan pada tekan pertama tanpa misfire, `Hidup`, `Mati`).
     - **Suara & Buzzer (MLT-8530):** Volume **Alarm** (`0–100%`), Volume **Tombol** (`0–100%`), pilihan **Suara Alarm** (`Sirine`, `Medis`, `Sweep`, `Pulse` — langsung preview), dan **Suara Boot** (`Pink Panther`, `Chime`, `Mati` — langsung preview).
     - **Tema Layar:** 5 tema dengan *color swatch* tersimpan di NVS `"lansia_ui"`.
     - **Pilih Wi-Fi:** Async scan non-blocking (maks 10 SSID, deduplikasi, simpan hingga 5 profil NVS `"lansia_wifi"`) + On-Screen Keyboard 5 tombol mode D-Pad (`UP`=Naik, `DOWN`=Turun, `BACK`=Kiri, `OK`=Kanan dengan auto-repeat; `START` klik singkat = Pilih, `START` tahan >1,5 detik tetap **SOS Global**).
     - **Setup Wi-Fi & IP (AP Portal):** SoftAP `LanSia-Setup` (`192.168.4.1`) dengan form Wi-Fi, `Device ID`, dan mode **DHCP / Static IP**.
     - **Update Firmware (OTA Lokal):** WebServer lokal `http://<IP_ESP32>/update` dengan progress bar real-time `0–100%`.
     - **Restart / Reset:** **Restart Alat** (`ESP.restart()`) & **Factory Reset** (konfirmasi 2 tahap, hapus NVS + antrean EEPROM) karena casing menutupi tombol reset fisik.
- **Safety Override Mutlak:** Event `PRE_ALARM_15S` (amber), `FALL_ALERT` / `SOS_MANUAL` (merah), dan `CANCELLED` (hijau 4 detik) langsung menyalakan backlight 100% (termasuk menembus mode layar `Mati`/`Auto 10s`) dan mengambil alih layar dari menu mana pun (kecuali saat flash OTA sedang ditulis).
