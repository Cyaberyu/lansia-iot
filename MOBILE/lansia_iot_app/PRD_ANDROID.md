# Product Requirements Document (PRD)
## LanSia IoT Caregiver — Aplikasi Android (Flutter)

* **Nama Produk:** LanSia IoT Caregiver App
* **Platform Target:** Android (`minSdk 23` / Android 6.0 ke atas)
* **Teknologi Utama:** Flutter (Dart), Material 3, Firebase Realtime Database
* **Direktori Proyek:** `lansia_iot_app/`
* **Package ID:** `com.lansia.iot.lansia_iot_app`
* **Status Dokumen:** Siap Implementasi (Sinkron dengan Firmware ESP32-WROOM-32D & Web Dashboard)

---

## 1. Ringkasan Eksekutif & Tujuan Produk

**LanSia IoT Caregiver** adalah aplikasi pendamping berbasis Android untuk keluarga atau pengasuh (*caregiver*) yang memantau lansia pengguna perangkat *wearable* **LanSia IoT** secara *real-time*.

Jika **Web Dashboard (React)** berfokus pada pemantauan layar lebar, 3D Digital Twin, dan analitik teknis, maka **Aplikasi Android (Flutter)** dirancang ringan, responsif di genggaman, dan berfokus pada **kecepatan respons darurat**, **notifikasi/alarm lokal yang tegas**, serta **kendali jarak jauh perangkat wearable** (kalibrasi EEPROM, pergantian tema layar ST7789, dan pembaruan firmware OTA).

### Tujuan Utama
1. Menyediakan pemantauan status lansia (`AMAN`, `PRE_ALARM_15S`, `FALL_ALERT`, `SOS_MANUAL`, `CANCELLED`) secara *real-time* dari satu proyek **Firebase Realtime Database** yang sama dengan ESP32 dan Web Dashboard.
2. Memberikan peringatan darurat instan berupa *full-screen overlay*, suara sirene lokal, dan getaran berulang saat insiden jatuh atau SOS terjadi.
3. Menyediakan kontrol dua arah (*downlink command* + konfirmasi `ACK`) untuk mematikan alarm, membunyikan perangkat (*Find-Me*), mengubah *threshold* jatuh di EEPROM CAT24C256, mengganti tema layar ST7789, dan memicu update firmware OTA.
4. Menyediakan **Mode Simulator Lokal** agar aplikasi tetap dapat dikompilasi, diuji, dan didemokan meskipun file `google-services.json` belum dipasang atau perangkat ESP32 sedang tidak aktif.

---

## 2. Ruang Lingkup & Pembagian Fase

| Fase | Ruang Lingkup Fitur | Target Keluaran |
| :--- | :--- | :--- |
| **Fase 1 (MVP — Demo-Ready)** | UI 4 Tab (Beranda, Grafik, Kontrol, Riwayat), koneksi live Firebase RTDB, Mode Simulator Lokal, Indikator Postur 2D, Grafik `fl_chart`, Full-Screen Emergency Overlay (sirene + getar saat aplikasi terbuka), kontrol `ACK`, `Find-Me`, Threshold EEPROM, 5 Tema ST7789, dan OTA (Lokal & Cloud). | File `.apk` rilis yang stabil, lulus `flutter analyze`, dan siap demo bersama ESP32 & Web. |
| **Fase 2 (Background Monitoring)** | Integrasi **Android Foreground Service** (`flutter_background_service`) + `flutter_local_notifications` agar *listener* RTDB dan sirene tetap aktif ketika layar HP mati atau aplikasi diminimalkan. | Aplikasi siap pemakaian harian non-stop di HP keluarga. |
| **Di Luar Cakupan (Out of Scope)** | 3D Digital Twin WebGL/Three.js (tetap eksklusif di Web Dashboard), Web Serial API, dan Cloud Firestore. | Menjaga aplikasi tetap ringan (60 FPS) dan hemat baterai. |

---

## 3. Arsitektur Sistem & Kontrak Data Firebase

Aplikasi Android terhubung ke proyek **Firebase Realtime Database (`firebase_database`)** yang sama persis dengan firmware ESP32 dan Web Dashboard berdasarkan `FIREBASE_SCHEMA.json` dan `FIRMWARE_SYNC.md`.

### 3.1. Struktur Path Realtime Database

| Path RTDB | Arah | Fungsi di Aplikasi Flutter |
| :--- | :--- | :--- |
| `/devices/{deviceId}/live` | Read (Stream) | Membaca telemetri sensor live, status jatuh, baterai, RSSI, kalibrasi BNO055, antrean EEPROM, `fw_version`, dan `ip_addr`. |
| `/devices/{deviceId}/presence` | Read (Stream) | Memantau status koneksi *online/offline* perangkat dan `last_seen_ms`. |
| `/devices/{deviceId}/history` | Read (Stream) | Menampilkan riwayat insiden jatuh, SOS, pembatalan, dan log hasil sinkronisasi *offline* dari EEPROM (`offline_sync: true`). |
| `/devices/{deviceId}/commands/{cmdId}` | Write | Mengirim perintah kontrol dua arah ke ESP32. |
| `/devices/{deviceId}/ack/{cmdId}` | Read (Listener) | Memverifikasi apakah perintah sudah diterima dan dieksekusi oleh ESP32 (`CONFIRMED`, `OTA_STARTED`, `eeprom_saved`, atau `TIMEOUT`). |

### 3.2. Daftar Perintah Downlink (`commands`)

| Nama Command | Payload Utama | Respons yang Diharapkan di UI |
| :--- | :--- | :--- |
| `ACK_RESET_ALERT` | `{"cmd": "ACK_RESET_ALERT", ...}` | Menghentikan alarm di ESP32 & menutup *Emergency Overlay* di HP setelah terkonfirmasi. |
| `FIND_ME_BUZZER` | `{"cmd": "FIND_ME_BUZZER", ...}` | Membunyikan piezo buzzer di perangkat untuk membantu mencari alat; tampilkan *snackbar* konfirmasi ACK. |
| `SET_THRESHOLD` | `acc_threshold_g`, `tilt_threshold_deg`, `countdown_sec` | Menampilkan status *loading* lalu badge `Tersimpan ke EEPROM` saat ACK mengembalikan `eeprom_saved: true`. |
| `SET_THEME` | `theme` (`0` s.d. `4`) | Mengubah tema aktif layar ST7789 secara langsung dan menandai kartu tema aktif. |
| `OTA_UPDATE` | `url` (tautan HTTPS file `.bin`) | Memicu Cloud OTA pada ESP32 dan menampilkan status `OTA_STARTED` dari ACK. |

### 3.3. Mode Simulator Lokal (Fallback)
* Jika `google-services.json` belum terpasang atau inisialisasi Firebase gagal, aplikasi **tidak boleh crash** dan otomatis masuk ke **Mode Simulator**.
* Pengguna dapat beralih secara manual antara **`SIMULATOR`** dan **`LIVE`** melalui *toggle* di AppBar.
* Saat Mode Simulator aktif, tersedia tombol uji cepat (**Simulasi Jatuh** dan **Simulasi SOS**) untuk memvalidasi *countdown* `PRE_ALARM_15S`, *Emergency Overlay*, suara sirene, dan getaran tanpa perlu menjatuhkan perangkat fisik.

---

## 4. Spesifikasi Fitur Fungsional

### 4.1. Navigasi Utama (4 Tab — Bottom Navigation Bar)

#### Tab 1: Beranda (Monitoring Utama)
* **Status Card Utama:** Menampilkan status lansia secara mencolok (`AMAN`, `PRE_ALARM_15S` disertai angka hitung mundur besar, `FALL_ALERT`, `SOS_MANUAL`, `CANCELLED`), dilengkapi badge status perangkat (`ONLINE` / `OFFLINE`) dan waktu pembaruan terakhir (*relative time* / WIB).
* **Indikator Postur 2D Interaktif:** Visualisasi ringan berbasis `CustomPainter` yang menampilkan siluet/ikon postur tubuh miring secara *real-time* mengikuti sudut `pitch` dan `roll` dari sensor BNO055, beserta angka derajat kemiringan.
* **Grid Ringkasan Hardware (4 Kartu):**
  * **Baterai:** Persentase (`%`), tegangan (`V`), dan warna dinamis (hijau `>40%`, amber `20–40%`, merah `<20%`).
  * **Koneksi Wi-Fi:** Nilai `RSSI (dBm)` + kategori kualitas sinyal.
  * **Kalibrasi BNO055:** Status indikator 4 sumbu (`S`, `G`, `A`, `M` bernilai `0–3`).
  * **Memori EEPROM:** Jumlah antrean log *offline* (`offline_pending_count`) yang menunggu sinkronisasi.
* **Panel Aksi Cepat (3 Tombol Ramah Jempol):**
  1. **`Bunyikan Alat (Find-Me)`** — mengirim `FIND_ME_BUZZER`.
  2. **`Matikan Alarm (ACK)`** — mengirim `ACK_RESET_ALERT` (aktif/disorot saat status waspada/darurat).
  3. **`Hubungi Lansia`** — membuka aplikasi telepon (`tel:`) ke nomor darurat tersimpan.

#### Tab 2: Grafik (Sensor Live)
* **Grafik Akselerasi Real-Time (`fl_chart`):** Grafik garis jendela 30 detik terakhir yang memplot `acc_g` dan `linear_acc_g`, lengkap dengan garis batas putus-putus (*threshold line*) sesuai nilai `acc_threshold_g` aktif.
* **Kartu Orientasi & Telemetri:** Menampilkan nilai *real-time* `Pitch`, `Roll`, `Yaw` (derajat), nomor urut paket (`seq`), serta *timestamp* paket terakhir.

#### Tab 3: Kontrol (Pengaturan Alat, Tema, & OTA)
* **Kalibrasi Threshold EEPROM:**
  * Slider `acc_threshold_g` (`1.5g – 4.0g`), `tilt_threshold_deg` (`30° – 80°`), dan `countdown_sec` (`5 – 30 detik`).
  * Tombol **Simpan ke Perangkat** yang mengirim `SET_THRESHOLD` dan menampilkan umpan balik ACK (`Menunggu ESP32...` → `Tersimpan di EEPROM` / `Timeout`).
* **Tema Layar Wearable ST7789:**
  * 5 kartu pilihan tema dengan *color swatch* pratinjau yang mengirim command `SET_THEME`:
    * `0` — **Lansia Terang** *(Default — Krem Hangat)*
    * `1` — **Lansia Gelap** *(Kontras Tinggi)*
    * `2` — **Halloween**
    * `3` — **Salju**
    * `4` — **Tahun Baru**
* **Jaringan & Update Firmware (OTA):**
  * Menampilkan versi firmware aktif (`fw_version`) dan alamat IP lokal perangkat (`ip_addr`).
  * **OTA Lokal (Satu Wi-Fi):** Tombol **"Buka Halaman OTA Lokal"** yang membuka `http://{ip_addr}/update` via browser eksternal (`url_launcher`), lengkap dengan catatan singkat untuk mengaktifkan *Menu Setting → Update Firmware* di layar ESP32 terlebih dahulu.
  * **Cloud OTA (Jarak Jauh):** Kolom input URL file `.bin` (HTTPS) + tombol **"Kirim Perintah Update OTA"** yang memvalidasi format URL, mengirim command `OTA_UPDATE`, dan memantau ACK `OTA_STARTED`.
* **Pengaturan Aplikasi:** Input `Device ID` (default: `wearable_01`) dan **Nomor Telepon Darurat Lansia** (tersimpan persisten di `SharedPreferences`).

#### Tab 4: Riwayat (Log Kejadian)
* Daftar kronologis (terbaru di atas) dari `/devices/{deviceId}/history`.
* **Filter Chip:** `Semua`, `Jatuh / SOS`, dan `Offline Sync EEPROM`.
* Setiap item menampilkan jenis kejadian (dengan badge warna semantik), waktu kejadian format WIB (`dd MMM yyyy, HH:mm:ss`), nilai puncak `peak_acc_g` / sudut kemiringan, serta tag khusus **`Offline Sync`** jika `offline_sync == true`.

### 4.2. Full-Screen Emergency Overlay
* Aktif otomatis di atas seluruh tab begitu `device_state` berubah menjadi `FALL_ALERT` atau `SOS_MANUAL`.
* Memutar audio lokal `assets/sounds/alarm_siren.wav` secara berulang (*loop*) dan mengaktifkan pola getar berulang (`vibration`).
* Menampilkan informasi jenis darurat (`JATUH TERDETEKSI!` / `SOS DARURAT!`), waktu kejadian, nilai puncak akselerasi, serta dua tombol aksi berukuran besar (tinggi minimal `56dp`):
  * **`MATIKAN ALARM (ACK)`** — mengirim `ACK_RESET_ALERT`, menghentikan sirene lokal & getaran.
  * **`HUBUNGI SEKARANG`** — langsung memanggil nomor darurat lansia.

---

## 5. Spesifikasi Desain UI/UX (Anti-Slop — Clean Healthcare Mobile UI)

### 5.1. Sistem Warna

| Token | Mode Terang *(Default)* | Mode Gelap *(System)* | Penggunaan |
| :--- | :--- | :--- | :--- |
| Background Utama | `#FAF6EA` (Krem Hangat) | `#0B0E14` (Hitam Pekat) | Latar belakang utama seluruh layar |
| Surface / Kartu | `#FFFFFF` | `#161B26` | Kartu status, grafik, kontrol, item riwayat |
| Border Halus | `#E6E0D0` | `#263042` | Garis tepi kartu (`1dp`, radius `16dp`) |
| Teks Utama | `#13293D` (Navy Gelap) | `#F8FAFC` | Judul, angka utama, label tombol |
| Teks Sekunder | `#5C6B73` | `#94A3B8` | Subjudul, satuan, timestamp |
| Status Aman | `#0F9D58` (Hijau Zamrud) | `#10B981` | Badge `AMAN`, koneksi online, ACK sukses |
| Status Pre-Alarm | `#D97706` (Amber) | `#F59E0B` | Status `PRE_ALARM_15S`, peringatan baterai sedang |
| Status Darurat / SOS | `#DC2626` (Merah Tegas) | `#EF4444` | `FALL_ALERT`, `SOS_MANUAL`, *Emergency Overlay* |

### 5.2. Prinsip Tipografi & Ergonomi
* **Angka Stabil:** Seluruh angka dinamis wajib menggunakan `FontFeature.tabularFigures()`.
* **Ukuran Target Sentuh:** Tombol interaktif minimal `48×48 dp`; tombol aksi darurat minimal tinggi `56 dp`.
* **Keamanan Aksi Kritis:** Perintah **Cloud OTA** wajib memiliki dialog konfirmasi sebelum dieksekusi.

---

## 6. Spesifikasi Teknis & Konfigurasi Android

### 6.1. Dependencies (`pubspec.yaml`)
`provider`, `firebase_core`, `firebase_database`, `fl_chart`, `shared_preferences`, `audioplayers`, `vibration`, `url_launcher`, `intl`.

### 6.2. Struktur Direktori (`lansia_iot_app/lib/`)

```text
lib/
├── main.dart
├── theme/
│   └── app_theme.dart
├── models/
│   ├── telemetry_model.dart
│   ├── history_event_model.dart
│   └── command_model.dart
├── services/
│   ├── firebase_telemetry_service.dart
│   ├── simulator_service.dart
│   └── alarm_service.dart
├── providers/
│   └── lansia_provider.dart
├── screens/
│   ├── home_shell.dart
│   ├── dashboard_screen.dart
│   ├── chart_screen.dart
│   ├── control_screen.dart
│   └── history_screen.dart
└── widgets/
    ├── posture_2d_widget.dart
    ├── emergency_overlay.dart
    └── hardware_status_grid.dart
```

### 6.3. Konfigurasi Khusus Android
* `minSdk = 23` pada `android/app/build.gradle` / `.kts`.
* Plugin `com.google.gms.google-services` diterapkan secara kondisional (`if (file("google-services.json").exists())`) agar build Simulator tetap lulus tanpa file tersebut.
* `AndroidManifest.xml`: izin `INTERNET`, `VIBRATE`, `android:usesCleartextTraffic="true"`, serta `<queries>` untuk `tel`, `http`, dan `https`.
* Aset audio lokal `assets/sounds/alarm_siren.wav` (~2 detik, nada sirene 880 Hz–1320 Hz).

---

## 7. Kebutuhan Non-Fungsional & Kriteria Penerimaan
1. Seluruh `StreamSubscription`, `Timer`, dan `AudioPlayer` dibersihkan di `dispose()`.
2. Timeout ACK downlink ditetapkan `8 detik` dengan pesan `TIMEOUT` yang informatif.
3. `flutter pub get`, `flutter analyze`, dan `flutter build apk --debug` lulus bersih meskipun `google-services.json` belum terpasang.
4. Mode Simulator, grafik `fl_chart`, indikator postur 2D, sirene + *Emergency Overlay*, sinkronisasi live Firebase, ganti 5 tema ST7789, dan OTA Lokal/Cloud berjalan sesuai spesifikasi.
