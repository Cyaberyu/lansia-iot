# Product Requirements Document (PRD) — LanSia IoT Web Dashboard

**Proyek:** LanSia IoT — Sistem Monitoring & Deteksi Jatuh Wearable untuk Lansia  
**Versi:** 1.0.0  
**Platform Web:** React 18+ · Vite · TypeScript (Strict) · Tailwind CSS · Apache ECharts · React Three Fiber · Framer Motion · Firebase (RTDB & Firestore)

---

## 1. Ringkasan & Tujuan Sistem
**LanSia IoT Web Dashboard** adalah antarmuka pemantauan *real-time* bagi keluarga/*caregiver* sekaligus alat pengujian teknis & demonstrasi sistem *wearable* deteksi jatuh. Dashboard dirancang untuk:
1. Memantau telemetri **BNO055 (9-DoF)**, status baterai, sinyal Wi-Fi, dan kalibrasi sensor secara langsung.
2. Menjalankan **inferensi AI deteksi jatuh** dan **pelatihan model AI (MLP)** langsung di browser agar beban CPU mikrokontroler tetap ringan.
3. Memberikan kontrol aktuator dua arah (*downlink*) dengan verifikasi **ACK + latensi (ms)**.
4. Menyediakan **3D Motion Digital Twin (Hybrid)**, **Simulator Mode lokal**, **Ekspor Log CSV/JSON**, dan **QoS Benchmark 30 Sampel**.

---

## 2. Profil Hardware & Pembagian Beban
| Komponen | Spesifikasi | Peran dalam Sistem |
| :--- | :--- | :--- |
| **Mikrokontroler** | `ESP32-WROOM-32D` | Sampling BNO055 (50 Hz), kontrol LCD & tombol, fallback lokal + EEPROM saat offline, komunikasi Firebase RTDB. |
| **Sensor Tunggal** | `BNO055` (9-DoF IMU) | `acc_g`, `linear_acc_g`, `pitch`, `roll`, `yaw`, Quaternion (`qw, qx, qy, qz`), dan status kalibrasi `0–3` (`sys, gyro, accel, mag`). |
| **Monitoring Daya** | ADC `GPIO 35` (LiPo) | `batt_pct` (0–100%), `batt_v` (Volt), peringatan *Low Battery* `< 20%`. |
| **Input Fisik** | 5-Button Keypad | `UP`, `DOWN`, `BACK` (Cancel Alarm), `OK`, `START` (SOS Manual). |
| **Aktuator** | Piezo Buzzer (`GPIO 15`) & TFT `ST7789 1.3"` | Alarm audio lokal, fitur *Find-Me*, dan tampilan status sinkron (`MONITORING`, `PRE_ALARM_15S`, `FALL_ALERT`, `SOS_MANUAL`, `CANCELLED`). |
| **Memori Offline** | EEPROM `CAT24C256` | Menyimpan log darurat saat Wi-Fi terputus (*offline*) dan konfigurasi *threshold* dinamis. |
| **Otak AI Utama** | Web Browser (TypeScript MLP) | Ekstraksi 6 fitur jendela BNO055, klasifikasi *real-time*, serta *training* & evaluasi model langsung di browser. |

---

## 3. Struktur Navigasi & Spesifikasi Fitur

### 3.1 Komponen Global (Muncul di Semua Tab)
* **Global Top Bar:**
  * Badge status perangkat berbasis *heartbeat* (`live.ts_ms` & `presence.connected`):
    * `Online`: `< 5 detik`
    * `Stale`: `5–15 detik`
    * `Offline`: `> 15 detik`
  * Indikator **Wi-Fi RSSI (dBm)**, **Baterai LiPo (% & V)** dengan peringatan merah `< 20%`, status **Sync EEPROM CAT24C256**, dan indikator 4-bar **Kalibrasi BNO055 (`Sys / G / A / M: 0–3`)**.
  * Sakelar sumber data: **`LIVE HARDWARE`** ↔ **`SIMULATOR MODE`**. Saat Simulator aktif, tampilkan badge amber tegas **`SIMULATION ACTIVE`** dan pastikan seluruh listener Firebase berhenti (*0 kuota terpakai*).
* **Global Emergency Banner:**
  * Muncul otomatis dengan animasi halus (Framer Motion) saat `device_state` bernilai `PRE_ALARM_15S`, `FALL_ALERT`, atau `SOS_MANUAL`.
  * Menampilkan **Live Countdown 15 detik** (`tabular-nums`), bunyi alarm Web Audio API + tombol **Mute**, dan langsung berubah ke status **`AMAN / DIBATALKAN`** jika lansia menekan tombol fisik `BACK`.

---

### 3.2 Tab 1 — `Live Monitor`
1. **KPI Telemetry Cards (`tabular-nums`):**
   * Resultant Acceleration (`acc_g`), Linear Acceleration (`linear_acc_g`), Orientasi (`Pitch`, `Roll`, `Yaw` dalam derajat), `device_state`, dan ringkasan Kalibrasi BNO055.
2. **3D Motion Digital Twin — Mode Hybrid (React Three Fiber):**
   * Toggle cepat antara:
     * **Mode A — Postur Torso Lansia:** Siluet tubuh prosedural di atas lantai grid dengan unit LanSia IoT di pinggang; tubuh miring/rebah *real-time* mengikuti BNO055, menampilkan ring gelombang impak saat `acc_g > acc_threshold_g` dan aksen merah saat `FALL_ALERT`.
     * **Mode B — Unit Wearable LanSia IoT:** Replikasi prosedural casing cetak 3D (bodi biru bertuliskan `LanSia IoT` + slot sabuk, tutup atas, layar TFT virtual sinkron warna status, 5 tombol *extender*, sumbu XYZ, panah vektor gaya `acc_g`, dan animasi gelombang suara saat `buzzer_on === true`).
   * Arsitektur `ModelAssetSlot` siap diganti aset `.glb` (`useGLTF`) kapan saja.
   * Gerakan halus via `Quaternion.slerp` & `MathUtils.lerp` di `useFrame`, dilengkapi tombol **`Reset View`** dan **`Pause 3D`**.
3. **Grafik Time-Series & Step Chart (Apache ECharts, Sliding Window 30–60 Detik):**
   * **Chart 1 (`acc_g`):** Garis referensi horizontal (`markLine`) dinamis di `acc_threshold_g` (default `2.5 g`) + `markPoint` marker anomali.
   * **Chart 2 (`pitch`, `roll`, `yaw`):** Garis referensi (`markLine`) batas rebah `±tilt_threshold_deg` (`60°`).
   * **Chart 3 (`device_state`):** Step chart (`step: 'end'`) transisi status perangkat.
   * **Gap Handling Wajib:** `connectNulls: false` agar celah kosong tampil jujur saat data `null` atau perangkat `Offline`.
4. **Panel Output AI Real-Time:**
   * Menampilkan kelas prediksi (`NORMAL`, `FALSE_ALARM`, `FALL`, `SOS_MANUAL`), **Confidence Score (%)**, **Feature Breakdown** singkat (contoh: *"Peak 3.42g + Tilt 78.6° + Diam 2.4s"*), **waktu inferensi (ms)**, dan **versi model aktif**.
5. **Panel Kontrol Aktuator & Dynamic Threshold (Downlink 4-State):**
   * Siklus tombol wajib 4 state: **`Idle`** → **`Pending`** (spinner) → **`Confirmed (ACK + latensi ms)`** / **`Timeout (> 5000 ms)`** + tombol *Retry*.
   * Aksi tersedia:
     * **`Find-Me / Test Buzzer`** (ON/OFF `GPIO 15`).
     * **`Acknowledge / Reset Alert`** (reset status darurat & kembalikan LCD ke `MONITORING`).
     * **Form `Dynamic Threshold`** (`acc_threshold_g`, `tilt_threshold_deg`, `countdown_sec`) dengan badge konfirmasi **`Tersimpan di EEPROM CAT24C256`** saat ACK `eeprom_saved: true`.

---

### 3.3 Tab 2 — `AI Training Studio`
* **6 Fitur Jendela BNO055:** `peak_acc_g`, `max_linear_acc_g`, `max_tilt_deg`, `delta_pitch_deg`, `delta_roll_deg`, `post_impact_stillness_s`.
* **Input Dataset (3 Cara):**
  1. **Live Capture 1-Klik:** Rekam langsung dari stream BNO055 atau Simulator Mode dengan pemilih label (`NORMAL`, `FALSE_ALARM`, `FALL`).
  2. **Starter Dataset Terkalibrasi:** Muat 90 sampel seimbang (30 per kelas) dengan 1 klik untuk demonstrasi cepat.
  3. **Impor / Ekspor Dataset:** Format `.csv` dan `.json`.
* **Mesin Training di Browser:** MLP Neural Network murni TypeScript (`6 → 12 ReLU → 3 Softmax`) dengan parameter `Epochs`, `Learning Rate`, dan `Train/Test Split` (default `80:20`).
* **Evaluasi Visual:** Grafik ECharts **Loss & Accuracy per Epoch**, **Confusion Matrix 3×3**, serta metrik **Accuracy, Precision, Recall, dan Macro F1-Score**.
* **Deployment:** Tombol **`Deploy Model ke Live Monitor`** (tersimpan di `localStorage` + metadata ke Firestore `device_configs`) serta Export/Import bobot model `.json`.

---

### 3.4 Tab 3 — `Riwayat & Log`
* Tabel kronologis kejadian & anomali (`tabular-nums`) dengan filter cepat: `Semua`, `FALL_ALERT`, `SOS_MANUAL`, `FALSE_ALARM`, `CANCELLED`, `EEPROM_SYNC`.
* Tombol **`Export CSV`** dan **`Export JSON`** satu klik.

---

### 3.5 Tab 4 — `QoS Benchmark` (Pengujian 30 Sampel)
* Pilihan 3 skenario pengujian:
  * **Skenario A:** Dekat / Stabil
  * **Skenario B:** Jauh / Terhalang Tembok
  * **Skenario C:** Interval Cepat
* Tombol **`Mulai Uji 30 Sampel`** dengan progres `n/30`.
* Kalkulasi otomatis: **Delay rata-rata (ms)**, **Jitter (ms)**, **Packet Loss (%)** berbasis nomor urut `seq`, dan **Throughput (bps)**.
* Visualisasi **Bar Chart ECharts** perbandingan 3 skenario, simpan hasil ke Firestore (`qos_benchmarks`), dan **`Export CSV`**.

---

### 3.6 Built-in Simulator Mode (Lokal di Browser)
* **6 Preset Skenario 1-Klik:**
  1. *Aktivitas Normal* (`acc_g` 1.0–1.3 g, tilt < 20°).
  2. *Duduk Cepat / Uji Anti-False Alarm* (lonjakan `> 2.6 g` sesaat, kembali tegak `< 45°` → ditolak AI).
  3. *Jatuh Penuh + Countdown 15s* (`acc_g > 3.2 g`, tilt `> 75°`, diam → `FALL_ALERT` + buzzer).
  4. *Jatuh + Dibatalkan Tombol `BACK`* (membatalkan countdown → status `CANCELLED`).
  5. *SOS Manual + Low Battery* (`SOS_MANUAL`, baterai turun `< 15%`).
  6. *Offline + Flush Sync EEPROM* (`Online` → `Stale` → `Offline` membentuk celah grafik, lalu *reconnect* + suntik 3 log `offline_sync: true`).
* **4 Slider Manual Real-Time:** `Pitch (-90..90°)`, `Roll (-90..90°)`, `Yaw (0..360°)`, `Acc (0.5..5.0 g)` dengan konversi Euler → Quaternion otomatis.
* **Toggle Simulasi ACK:** `ACK Normal (~180 ms)` vs `Simulasi Timeout (> 5000 ms)`.

---

## 4. Batasan Ruang Lingkup (*Out of Scope*)
Fitur berikut **secara eksplisit tidak dibuat**:
* Peta GPS *real-time*, *live camera/CCTV*, atau AI Chatbot.
* Sistem registrasi/login multi-user, manajemen banyak pasien/dokter, atau halaman *settings* berlapis.
* Pengiriman data mentah frekuensi tinggi (`> 5 Hz`) terus-menerus ke Firebase.
* Aset 3D fotorealistis berat (`> 5 MB`) yang menghambat *frame rate* presentasi.
