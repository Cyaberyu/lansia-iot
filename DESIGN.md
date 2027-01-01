# Design System & Engineering UI Guidelines (`DESIGN.md`) — LanSia IoT

## 1. Filosofi Desain: Anti-Slop Telemetry UI
Antarmuka **LanSia IoT** mengadopsi estetika **Clean Light Engineering Dashboard** yang presisi, padat informasi namun lega dibaca, dan tetap tajam saat ditampilkan melalui proyektor presentasi kampus.

**Prinsip Utama:**
* **Dilarang AI Slop:** Tidak ada latar neon gelap yang menyilaukan, tidak ada efek *glow* berlebihan, tidak ada gradasi dekoratif pada kartu KPI, dan tidak ada teks pemasaran (*marketing fluff*).
* **Hirarki Berbasis Data:** Angka sensor, status perangkat, dan aksi darurat menjadi fokus utama; elemen dekoratif ditiadakan.
* **Kejujuran Visual:** Jika data terputus (`null`/`Offline`), grafik wajib memutus garis (*gap*), status berubah jelas ke `Offline`, dan Simulator Mode selalu menampilkan label `SIMULATION ACTIVE`.

---

## 2. Sistem Warna (Tailwind Slate/Zinc + Semantik Ketat)

### 2.1 Permukaan & Teks Netral
| Peran | Token Tailwind | Penggunaan |
| :--- | :--- | :--- |
| **Canvas Utama** | `bg-slate-50` | Latar belakang halaman utama |
| **Surface / Card** | `bg-white border border-slate-200` | Kartu KPI, panel grafik, viewport 3D, tabel |
| **Surface Sekunder** | `bg-slate-100` | Header tabel, latar tombol toggle non-aktif, HUD subtle |
| **Teks Primer** | `text-slate-900` | Judul, nilai KPI utama, label penting |
| **Teks Sekunder** | `text-slate-600` / `text-slate-500` | Satuan, subtitle, metadata timestamp |
| **Aksen Interaktif Netral** | `bg-slate-900 text-white` (hover `bg-slate-800`) | Tombol aksi primer non-darurat, tab aktif |

### 2.2 Warna Semantik Ketat (Hanya untuk Status Bermakna)
| Status | Teks / Ikon | Latar Badge / Banner | Border |
| :--- | :--- | :--- | :--- |
| **Normal / Online / Confirmed (ACK)** | `text-emerald-700` | `bg-emerald-50` | `border-emerald-200` |
| **Warning / Stale / Pre-Alarm / Simulator** | `text-amber-700` | `bg-amber-50` | `border-amber-300` |
| **Danger / Fall Alert / SOS / Offline / Timeout** | `text-rose-700` | `bg-rose-50` (Banner utama: `bg-rose-600 text-white`) | `border-rose-300` |
| **Info / EEPROM Sync / BNO055 Active** | `text-sky-700` | `bg-sky-50` | `border-sky-200` |

---

## 3. Tipografi & Penyelarasan Numerik
* **Font UI:** `Inter`, system-ui, sans-serif (bersih dan netral).
* **Font Data & Numerik:** `JetBrains Mono`, ui-monospace, monospace dengan utility wajib **`tabular-nums`** (`font-variant-numeric: tabular-nums`) pada:
  * Seluruh angka KPI sensor (`acc_g`, `linear_acc_g`, `pitch`, `roll`, `yaw`, baterai, RSSI).
  * Hitung mundur 15 detik (*countdown*).
  * Latensi ACK (`ms`), hasil QoS (`Delay`, `Jitter`, `Packet Loss`, `Throughput`), dan tabel log.
  * Sumbu (*axis*) serta *tooltip* Apache ECharts.
* Tujuan `tabular-nums`: mencegah angka bergetar ke kiri-kanan (*layout jitter*) saat telemetri diperbarui setiap detik.

---

## 4. Pola Komponen Standar

### 4.1 Kontrol Aktuator Downlink (4-State Machine)
Setiap tombol perintah ke ESP32 (`Find-Me Buzzer`, `Acknowledge / Reset Alert`, `Simpan Threshold`) harus menampilkan keempat status secara eksplisit:
1. **`IDLE`:** Tombol siap diklik (`bg-slate-900` atau `border-slate-300 bg-white`).
2. **`PENDING`:** Tombol non-aktif (*disabled*) dengan spinner + teks `Mengirim...` + timer berjalan.
3. **`CONFIRMED`:** Badge hijau `emerald-600` bertuliskan `Terkonfirmasi (ACK · 184 ms)` (kembali ke `IDLE` otomatis setelah 4 detik atau saat interaksi baru).
4. **`TIMEOUT`:** Badge merah `rose-600` bertuliskan `Timeout (>5s)` + tombol aksi `Coba Lagi`.

### 4.2 Grafik Apache ECharts (`src/components/charts/`)
* Wajib memakai komponen pembungkus `EChartBox` berbasis `ResizeObserver` dan pembersihan `chart.dispose()` saat *unmount*.
* Grid tipis `stroke: #e2e8f0` (dashed), tanpa animasi transisi lambat saat update *live* (`animationDurationUpdate: 150`).
* Wajib **`connectNulls: false`** pada seluruh seri *time-series* agar kondisi `Offline` / *packet gap* terlihat sebagai garis terputus.
* Garis ambang batas (`markLine`) memakai garis putus-putus amber/merah dengan label nilai angka di ujung kanan (`2.5 g`, `±60°`).
* Transisi `device_state` memakai Step Chart (`step: 'end'`).

### 4.3 Viewport 3D Motion Digital Twin (`src/components/three/`)
* Latar kanvas terang netral (`#f8fafc`) dengan grid lantai `slate-300` agar selaras dengan kartu UI.
* Pencahayaan studio: `ambientLight` (0.7) + `directionalLight` (0.9) tanpa *bloom* atau efek partikel berlebihan.
* Interpolasi wajib di dalam `useFrame` menggunakan `Quaternion.slerp(..., 0.14)` dan `THREE.MathUtils.lerp` — membaca state lewat `useTelemetryStore.getState()` agar tidak memicu *re-render* React 60 fps.
* HUD minimalis di pojok kanvas:
  * Kiri atas: Toggle Hybrid (`Postur Lansia` | `Unit Wearable`).
  * Kanan atas: Tombol ikon + teks `Reset View` dan `Pause 3D` / `Resume 3D`.
  * Kiri bawah: Pembacaan ringkas `Pitch · Roll · Yaw · Acc` dalam `font-mono tabular-nums`.
  * Overlay redup bersih saat `OFFLINE`: `DATA TERPUTUS — POSISI TERAKHIR`.

### 4.4 Grid & Responsivitas
* Desktop (`>= 1280px`): Layout 12 kolom di Tab `Live Monitor`:
  * Baris 1: 5 KPI Cards sejajar.
  * Baris 2: Kiri (7 kolom) Viewport 3D Hybrid + Panel Output AI; Kanan (5 kolom) Kontrol Aktuator + Dynamic Threshold + Simulator Drawer (jika aktif).
  * Baris 3: 2 Grafik Time-Series sejajar (`acc_g` & `Pitch/Roll/Yaw`) + 1 Step Chart `device_state` lebar penuh di bawahnya.
* Tablet/Mobile (`< 1024px`): Menumpuk rapi 1–2 kolom dengan padding konsisten (`p-4` / `gap-4`).
