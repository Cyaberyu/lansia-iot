# LanSia IoT — Web Dashboard Monitoring & Deteksi Jatuh Wearable

**LanSia IoT** adalah sistem *wearable* pemantauan dan deteksi jatuh untuk lansia berbasis **ESP32-WROOM-32D** + sensor tunggal **BNO055 (9-DoF IMU)**, **EEPROM CAT24C256**, dan **Web Dashboard React + TypeScript + 3D Digital Twin + Web-Side AI (MLP) + Firebase (RTDB & Firestore)**.

---

## Fitur Utama

1. **Live Monitor & Global Telemetry Bar**
   - Pemantauan *heartbeat* perangkat real-time (`Online < 5s`, `Stale 5–15s`, `Offline > 15s`), Wi-Fi RSSI (dBm), Baterai LiPo (% & V + peringatan `< 20%`), status sinkronisasi EEPROM `CAT24C256`, dan indikator kalibrasi 4-bar BNO055 (`Sys / Gyro / Accel / Mag: 0–3`).
   - **Global Emergency Banner** (Framer Motion) dengan hitung mundur 15 detik, alarm Web Audio API + tombol *Mute*, serta status `AMAN / DIBATALKAN` saat tombol fisik `BACK` ditekan.
   - **Downlink 4-State** (`IDLE -> PENDING -> CONFIRMED (ACK + ms) / TIMEOUT > 5000 ms`) untuk **Find-Me Buzzer (`GPIO 15`)**, **Acknowledge / Reset Alert**, dan **Dynamic Threshold** (`acc_threshold_g`, `tilt_threshold_deg`, `countdown_sec`) tersimpan di EEPROM `CAT24C256`.

2. **3D Motion Digital Twin Hybrid (`@react-three/fiber` + `@react-three/drei`)**
   - Toggle instan **Postur Torso Lansia** ↔ **Unit Wearable LanSia IoT** dengan interpolasi halus `Quaternion.slerp` di `useFrame` (tanpa re-render React 60 FPS), tombol `Reset View`, `Pause 3D`, kalibrasi `Zero / Tare`, serta wrapper `ModelAssetSlot` siap ganti ke `.glb`.

3. **Grafik Time-Series & Step Chart (Apache ECharts)**
   - Sliding window 60 sampel untuk `acc_g` (+ *markLine* threshold dinamis & *markPoint* anomali), `pitch / roll / yaw` (+ batas `±tilt_threshold_deg`), dan *step chart* transisi `device_state`.
   - *Honest gap handling* (`connectNulls: false`) saat perangkat `Offline` atau data `null`.

4. **Web-Side AI Engine & AI Training Studio**
   - Ekstraksi 6 fitur jendela BNO055 + **MLP Neural Network** murni TypeScript (`6 → 12 ReLU → 3 Softmax`) berjalan langsung di browser.
   - Input dataset via Live Capture 1-klik, Starter Dataset 90 sampel, atau Import/Export CSV & JSON; visualisasi ECharts Loss/Accuracy & Confusion Matrix 3×3; deploy model ke `localStorage` & sinkron metadata ke Firestore `device_configs`.

5. **Riwayat & Log Anomali + QoS Benchmark (30 Sampel)**
   - Filter cepat (`FALL_ALERT`, `SOS_MANUAL`, `FALSE_ALARM`, `CANCELLED`, `EEPROM_SYNC`), paginasi, dan **Export CSV / JSON**.
   - Pengujian QoS 30 sampel pada 3 skenario (**Delay**, **Jitter**, **Packet Loss berbasis `seq`**, **Throughput bps**), perbandingan Bar Chart ECharts, simpan ke Firestore `qos_benchmarks`, dan Export CSV.

6. **Built-in Simulator Mode (0 Kuota Firebase) ↔ Live Hardware**
   - Sakelar `LIVE HARDWARE` ↔ `SIMULATOR MODE` meng-unsubscribe bersih seluruh listener Firebase RTDB, membatalkan `onDisconnect()`, dan memanggil `goOffline(rtdb)` saat Simulator aktif.
   - Jika `.env` belum dikonfigurasi, aplikasi otomatis melakukan *graceful fallback* ke **Simulator Mode** tanpa error.

---

## Arsitektur & Struktur Proyek

```text
├── FIREBASE_SCHEMA.json       # Kontrak JSON datar snake_case (ESP32 ↔ Web ↔ Mobile)
├── FIRMWARE_SYNC.md           # Panduan sinkronisasi firmware ESP32-WROOM-32D + BNO055
├── database.rules.json        # Security Rules Firebase Realtime Database
├── firestore.rules            # Security Rules Cloud Firestore
├── firebase.json              # Konfigurasi deploy RTDB, Firestore & Firebase Hosting
├── .env.example               # Template kredensial Firebase Web SDK
└── src/
    ├── ai/                    # Feature extractor BNO055, MLP classifier & starter dataset
    ├── components/
    │   ├── charts/            # Apache ECharts time-series, step chart, QoS & training
    │   ├── downlink/          # Panel kontrol aktuator & dynamic threshold 4-state
    │   ├── layout/            # TopBar, EmergencyBanner, NavigationTabs
    │   ├── simulator/         # Panel 6 preset & 4 slider manual simulator
    │   ├── tabs/              # LiveMonitor, AiTrainingStudio, HistoryLog, QosBenchmark
    │   └── three/             # 3D Motion Digital Twin (Torso & Wearable)
    ├── services/
    │   ├── firebase/
    │   │   └── firebaseApp.ts # Lazy init Firebase v10+ modular + validasi .env & fallback
    │   └── telemetry/
    │       ├── types.ts       # Kontrak TelemetryAdapter
    │       ├── simulatorAdapter.ts
    │       └── firebaseAdapter.ts # RTDB (live, presence, onDisconnect, limitToLast(60), cmd/ack) & Firestore
    ├── store/
    │   └── useTelemetryStore.ts
    └── types/
        └── telemetry.ts
```

---

## Integrasi Firebase (Spark Plan Friendly)

### Skema Realtime Database (`RTDB`)
- `/devices/{deviceId}/live` — Stream telemetri BNO055 1 Hz.
- `/devices/{deviceId}/presence` — Status konektivitas perangkat ESP32.
- `/devices/{deviceId}/history` — Dibaca **wajib** dengan `orderByChild('ts_ms')` + `limitToLast(60)`.
- `/devices/{deviceId}/commands/{cmdId}` & `/devices/{deviceId}/ack/{cmdId}` — Downlink aktuator & threshold dengan timeout ACK `5000 ms`.
- `/web_clients/{sessionId}` — Presence sesi browser dengan pendaftaran `onDisconnect()` otomatis via `.info/connected`.

### Skema Cloud Firestore
- `device_configs/{deviceId}` — Konfigurasi threshold dinamis & metadata model AI aktif.
- `ai_anomaly_logs/{logId}` — Log anomali terdeduplikasi (dibaca dengan `limit(100)`).
- `qos_benchmarks/{runId}` — Hasil uji QoS 30 sampel (hanya `create`, `sample_count <= 200`).

---

## Menjalankan Proyek

### 1. Instalasi Dependensi
```bash
npm install
```

### 2. Konfigurasi Firebase (Opsional untuk Live Hardware)
Salin `.env.example` menjadi `.env`, lalu isi kredensial dari **Firebase Console → Project Settings → Web App**:

```bash
cp .env.example .env
```

> Tanpa `.env`, dashboard tetap berjalan penuh menggunakan **Simulator Mode** (0 panggilan jaringan & 0 kuota Firebase).

### 3. Menjalankan Mode Pengembangan
```bash
npm run dev
```

### 4. Typecheck & Production Build
```bash
npm run typecheck
npm run build
```

`vite.config.ts` sudah dilengkapi `manualChunks` terpisah untuk `three`, `echarts`, dan `firebase` guna optimasi *caching* dan ukuran *bundle* awal.

### 5. Deploy ke Firebase (Rules & Hosting)
```bash
npm run build
firebase deploy --only database,firestore:rules,hosting
```
