# LanSia IoT Caregiver — Aplikasi Android (Flutter)

Aplikasi pendamping Android berbasis **Flutter (Dart 3 + Material 3 + `provider`)** dengan desain **Companion Hub** untuk memantau perangkat wearable ESP32-WROOM-32D + sensor IMU **BNO055** + layar **ST7789** + EEPROM **CAT24C256**.

## Fitur Utama
- **Companion Home Hub:** Header persisten (`LANSIA IOT`, `RX/TX Hz`, tombol **`CONNECT / SIMULATOR / LIVE / USB-OTG`** + status dot), Hero Card baterai melingkar + preview wearable ST7789 + tombol utama **`START MONITORING`**, grid 2×2 (**`CALIBRATION`**, **`CONTROL`**, **`FIRMWARE`**, **`TRAINING AI`**), serta kartu lebar **`SETTINGS`**.
- **3 Mode Koneksi:**
  1. **Live Firebase RTDB (`firebase_database`)** — sinkron penuh dengan `FIREBASE_SCHEMA.json` (`/devices/{deviceId}/live`, `/presence`, `/history`, `/commands`, `/ack`).
  2. **USB-OTG Serial (`115200 baud`)** — colok langsung kabel USB-C / OTG ke ESP32 (CP2102, CH340, FTDI, USB-CDC) via Android USB Host tanpa internet; mendukung telemetri live, semua downlink command, dan **provisioning Wi-Fi (`SET_WIFI`)** langsung ke NVS ESP32.
  3. **Mode Simulator Lokal** — otomatis aktif bila `google-services.json` belum dipasang, dilengkapi panel **Simulasi Aktivitas** bawaan di dalam `START MONITORING` (`Jalan`, `Berdiri`, `Duduk`, `Rebah`, `Oleng`, `Jatuh Depan`, `Jatuh Samping`, `SOS`).
- **Digital Twin 3D Offline (`assets/3d/digital_twin.html`):** Menggunakan aset Three.js asli dari Web Dashboard (`ElderlyTorsoModel` & `WearableUnitModel`) di dalam `Live Monitor` + fallback `2D`, `Tare 0°`, Grafik 30 detik (`fl_chart`), dan Riwayat kejadian.
- **Firmware Update OTA:** Mendukung **Cloud HTTPS OTA** (`OTA_UPDATE` → `OTA_STARTED`) dan **Local Web OTA** (`http://{ip_addr}/update` via Menu Setting → Update Firmware pada layar ST7789).
- **Training AI (Dataset Collector BNO055):** Klasifikasi aktivitas live berbasis fitur IMU, perekam sampel 10 frame berlabel (`acc_g`, `linear_acc_g`, `pitch/roll/yaw`, `qw..qz`) tersimpan lokal, dan salin **CSV (Edge Impulse)** / **JSON** ke Clipboard.
- **Kontak Darurat Multi-Kanal & Full-Screen Emergency Overlay:** Mendukung **Telepon Seluler (`tel:`)**, **WhatsApp (`wa.me` + pesan darurat otomatis)**, dan **Telegram (`t.me`)**, lengkap dengan sirene (`assets/sounds/alarm_siren.wav`), getar, serta proteksi tombol Back (`PopScope`).

---

## 1. Memasang `google-services.json` (Untuk Mode Live Firebase RTDB)
Proyek ini menggunakan plugin `com.google.gms.google-services` secara **kondisional** di `android/app/build.gradle.kts`, sehingga tetap bisa di-build dan dijalankan di **Mode Simulator** maupun **USB-OTG** tanpa file konfigurasi Firebase.

Untuk mengaktifkan **Mode Live Firebase RTDB**:
1. Buka **Firebase Console** → Project Settings → tambahkan aplikasi Android dengan package name **`com.lansia.iot.lansia_iot_app`**.
2. Unduh file **`google-services.json`** lalu salin ke:
   ```
   lansia_iot_app/android/app/google-services.json
   ```
3. Pastikan Realtime Database sudah aktif pada project tersebut dan `Device ID` di menu **Settings** cocok dengan ESP32 (default: `wearable_01`).

---

## 2. Menjalankan di HP Android / Emulator
```bash
cd lansia_iot_app
flutter pub get
flutter analyze
flutter test
flutter run
```

## 3. Build APK Android (Debug & Release)
```bash
# Debug APK (untuk pengujian langsung di HP Android)
flutter build apk --debug
# Output: build/app/outputs/flutter-apk/app-debug.apk

# Release APK (untuk distribusi akhir)
flutter build apk --release
# Output: build/app/outputs/flutter-apk/app-release.apk
```
