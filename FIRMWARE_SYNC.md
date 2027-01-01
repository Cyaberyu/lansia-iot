# Catatan Sinkronisasi Firmware ESP32 — LanSia IoT (`BNO055` + Firebase RTDB)

Dokumen ini menjadi kontrak tetap antara firmware **ESP32-WROOM-32D** (Arduino IDE) dan **Web Dashboard LanSia IoT** (serta aplikasi mobile di masa mendatang).

---

## 1. Daftar Key JSON & Tipe Data

### A. Uplink Live — `/devices/wearable_01/live` (`PUT` / Set JSON)
| Key JSON | Tipe C++ (ESP32) | Satuan / Rentang / Keterangan |
| :--- | :--- | :--- |
| `seq` | `uint32_t` | Counter naik `+1` tiap paket (wajib untuk perhitungan Packet Loss & Jitter QoS) |
| `ts_ms` | `uint64_t` | Epoch ms (dari NTP) atau fallback server timestamp RTDB |
| `uptime_ms` | `uint32_t` | `millis()` sejak ESP32 boot |
| `device_state` | `const char*` | `"MONITORING"` \| `"PRE_ALARM_15S"` \| `"FALL_ALERT"` \| `"SOS_MANUAL"` \| `"CANCELLED"` |
| `sensor_type` | `const char*` | Selalu `"BNO055"` |
| `acc_g` | `float` | Magnitudo akselerometer total dalam $g$ (2 desimal, diam ≈ `1.00`) |
| `linear_acc_g` | `float` | Linear acceleration BNO055 tanpa gravitasi dalam $g$ (2 desimal) |
| `pitch` | `float` | Derajat (`-90.0` s.d. `+90.0`, 1 desimal) |
| `roll` | `float` | Derajat (`-180.0` s.d. `+180.0`, 1 desimal) |
| `yaw` | `float` | Derajat (`0.0` s.d. `360.0`, 1 desimal) |
| `qw, qx, qy, qz` | `float` | Unit Quaternion dari `bno.getQuat()` (4 desimal, untuk 3D Digital Twin) |
| `calib_sys` | `uint8_t` | Kalibrasi BNO055 System (`0–3`) |
| `calib_gyro` | `uint8_t` | Kalibrasi BNO055 Gyroscope (`0–3`) |
| `calib_accel` | `uint8_t` | Kalibrasi BNO055 Accelerometer (`0–3`) |
| `calib_mag` | `uint8_t` | Kalibrasi BNO055 Magnetometer (`0–3`) |
| `batt_pct` | `uint8_t` | Persentase baterai LiPo (`0–100`) dari ADC `GPIO 35` |
| `batt_v` | `float` | Tegangan baterai LiPo dalam Volt (`3.20–4.20 V`, 2 desimal) |
| `wifi_rssi` | `int8_t` | `WiFi.RSSI()` dalam dBm (contoh: `-61`) |
| `buzzer_on` | `bool` | Status aktual Piezo Buzzer `GPIO 15` (`true` / `false`) |
| `countdown_rem_s` | `uint8_t` | Sisa hitung mundur (`15 → 0` saat `PRE_ALARM_15S`, selain itu `0`) |
| `last_button` | `const char*` | `"NONE"` \| `"UP"` \| `"DOWN"` \| `"BACK"` \| `"OK"` \| `"START"` |
| `offline_pending_count` | `uint16_t` | Jumlah record tertunda di EEPROM `CAT24C256` |
| `fw_version` *(opsional)* | `const char*` | Versi firmware ESP32 aktif (contoh: `"1.0.0"` atau `"v1.0.0"`) |
| `ip_addr` *(opsional)* | `const char*` | Alamat IPv4 lokal ESP32 (`WiFi.localIP().toString()`, untuk OTA Lokal) |

### B. Presence — `/devices/wearable_01/presence`
| Key JSON | Tipe C++ | Keterangan |
| :--- | :--- | :--- |
| `connected` | `bool` | `true` saat online; set `false` via `onDisconnect()` jika pakai RTDB stream |
| `last_seen_ms` | `uint64_t` | Timestamp terakhir; Web menandai `Stale > 5s` dan `Offline > 15s` |
| `disconnect_reason` | `const char*` | `"none"` saat online; `"unexpected_disconnect"` saat terputus |

### C. History — `/devices/wearable_01/history/{pushId}` (`POST` / Push)
Key wajib: `seq`, `ts_ms`, `device_state`, `acc_g`, `linear_acc_g`, `pitch`, `roll`, `yaw`, `batt_pct`, `wifi_rssi`, `offline_sync` (`true` jika hasil *flush* EEPROM `CAT24C256`).

### D. Downlink Commands — `/devices/wearable_01/commands/{cmd_id}`
ESP32 membaca `cmd_id`, `type`, dan `issued_ts_ms`:
* `FIND_ME_BUZZER`: baca `buzzer_target` (`bool`) → ubah output `GPIO 15`.
* `ACK_RESET_ALERT`: matikan buzzer, reset `device_state` ke `"MONITORING"`, kembalikan tampilan LCD ST7789 ke normal.
* `SET_THRESHOLD`: baca `acc_threshold_g`, `tilt_threshold_deg`, `countdown_sec` → terapkan di RAM & simpan ke EEPROM `CAT24C256`.
* `SET_THEME`: baca `theme` (`0..4`: `0=Terang`, `1=Gelap`, `2=Halloween`, `3=Salju`, `4=Tahun Baru`) → ubah tema layar ST7789 & simpan ke EEPROM/NVS, sinkron juga di `/devices/{id}/config/theme`.
* `PING`: command ringan diagnostik latensi dari Connection Manager (tanpa efek aktuator/EEPROM) → balas langsung `status: "CONFIRMED"`.
* `OTA_UPDATE`: baca `ota_url` (`https://.../firmware.bin`) → balas `status: "OTA_STARTED"`, unduh & flash binary via `HTTPUpdate`, lalu tulis `status: "CONFIRMED"` (atau langsung *reboot* dengan `fw_version` baru).

### E. Uplink ACK — `/devices/wearable_01/ack/{cmd_id}`
Key wajib: `cmd_id` (harus identik), `type`, `status` (`"CONFIRMED"` \| `"OTA_STARTED"` \| `"REJECTED"` \| `"ERROR"`), `applied_ts_ms` (`uint64_t`), `eeprom_saved` (`bool`), `error_msg` (`""` jika sukses).

---

## 2. Interval Kirim & Penghematan Kuota Firebase (Spark Plan)
* **Sampling Internal BNO055:** `50 Hz` (tiap `20 ms`) di RAM ESP32 untuk menangkap nilai puncak benturan (*peak* `acc_g`).
* **Kirim Periodik `/live` (Normal):** Tiap `1000 ms` (`1 Hz`) — kirim puncak `acc_g` tertinggi dalam jendela 1 detik terakhir agar benturan singkat tidak terlewat.
* **Mode Uji QoS Skenario C:** Dapat dipercepat sementara ke `250–500 ms` (`2–4 Hz`) khusus selama pengambilan 30 sampel QoS.
* **Kirim Instan Berbasis Event:** Langsung kirim (`< 50 ms`) saat `acc_g > acc_threshold_g`, tombol `START`/`BACK` ditekan, atau `device_state` berubah.
* **Throttling `/history`:** Hanya *push* ke `/history` saat terjadi *event* penting (`FALL_ALERT`, `SOS_MANUAL`, `CANCELLED`, puncak benturan `> threshold`) atau ringkasan tiap `10 detik` saat normal.
* **Flush EEPROM `CAT24C256`:** Saat Wi-Fi tersambung kembali, kirim log tertunda satu per satu dengan `offline_sync: true` dan jeda `150–200 ms` per paket agar tidak memicu Watchdog Timer ESP32.

---

## 3. Sinkronisasi Waktu (NTP) & Pembersihan Command
* Gunakan `configTime(7 * 3600, 0, "pool.ntp.org")` saat boot agar `ts_ms` akurat untuk kalkulasi Delay & Jitter QoS.
* Setelah menulis ACK ke `/ack/{cmd_id}`, hapus node lama di `/commands/{cmd_id}` agar antrean perintah tidak menumpuk di RTDB.

---

## 4. Protokol USB-C Web Serial (115200 baud) & OTA Lokal
* **Wi-Fi Provisioning (Web → ESP32, 1 baris JSON + `\n`):**
  ```json
  {"cmd":"SET_WIFI","ssid":"NamaWiFi","pass":"PasswordWiFi","device_id":"wearable_01"}
  ```
  ESP32 menyimpan kredensial ke NVS/Preferences lalu membalas 1 baris JSON:
  ```json
  {"ack":"WIFI_SAVED"}
  ```
* **Mode Fallback Stream USB Langsung (ESP32 → Web):** ESP32 cukup mencetak 1 baris JSON `LiveTelemetry` (format key identik dengan bagian 1.A) per paket ke `Serial.println(...)`. Jika NTP belum sinkron (`ts_ms: 0`), dashboard otomatis menormalkan timestamp menggunakan waktu browser.
* **Downlink Command via Serial (Web → ESP32):** Dashboard mengirim objek `DeviceCommand` 1 baris JSON (`FIND_ME_BUZZER`, `ACK_RESET_ALERT`, `SET_THRESHOLD`, `SET_THEME`) diakhiri `\n`; ESP32 membalas 1 baris JSON `CommandAck` (`cmd_id`, `type`, `status`, `applied_ts_ms`, `eeprom_saved`, `error_msg`).
* **Utilitas Diagnostik Serial (Web → ESP32):**
  * `{"cmd":"SERIAL_STREAM","enabled":true}` → mengaktifkan/mematikan streaming JSON live via USB.
  * `{"cmd":"READ_ADC"}` → ESP32 membalas `{"ack":"ADC_INFO","batt_adc_mv":...,"batt_v":...,"batt_pct":...,"btn_adc_mv":...,"btn_detected":"NONE"}`.
  * `{"cmd":"SET_INTERVAL","ms":500}` (`200–10000 ms`) → ESP32 membalas `{"ack":"INTERVAL_UPDATED","ms":500}`.
* **OTA Lokal (Satu Wi-Fi):** Aktifkan server HTTP update di ESP32 pada endpoint `http://{ip_addr}/update` (melalui *Menu Setting → Update Firmware* di layar alat) untuk unggah langsung file `.pio/build/esp32dev/firmware.bin`.
