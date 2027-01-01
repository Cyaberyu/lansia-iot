#ifndef SECRETS_EXAMPLE_H
#define SECRETS_EXAMPLE_H

// ============================================================================
// LanSia IoT — Template Kredensial Wi-Fi & Firebase RTDB
// ============================================================================
// LANGKAH PENTING:
// 1. Salin file ini menjadi `include/secrets.h` (diabaikan oleh .gitignore).
// 2. Isi SSID, Password Wi-Fi, URL Firebase RTDB, dan Firebase Web API Key Anda.
// 3. Catatan: Kredensial Wi-Fi dan Device ID yang dikirim via Web Serial
//    (`{"cmd":"SET_WIFI",...}`) akan disimpan di NVS Preferences dan otomatis
//    menggantikan nilai default di bawah ini setelah reboot.
// ============================================================================

#define DEFAULT_WIFI_SSID       "NAMA_WIFI_ANDA"
#define DEFAULT_WIFI_PASS       "PASSWORD_WIFI_ANDA"

// Contoh: "https://lansia-iot-default-rtdb.asia-southeast1.firebasedatabase.app"
// (Tanpa trailing slash '/' di akhir)
#define FIREBASE_RTDB_URL       "https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app"

// Web API Key dari Firebase Console -> Project Settings -> General -> Web API Key
#define FIREBASE_API_KEY        "YOUR_FIREBASE_WEB_API_KEY"

// Default Wearable Device ID (sinkron dengan /devices/{deviceId} di FIREBASE_SCHEMA.json)
#define DEFAULT_DEVICE_ID       "wearable_01"

// Mode Autentikasi RTDB:
// - `false` (Default): Menggunakan test_mode langsung ke RTDB (cocok dengan
//   `database.rules.json` saat ini dimana `.read: true, .write: true`, tidak
//   perlu mengaktifkan Anonymous Auth di Firebase Console).
// - `true`           : Menggunakan Firebase Anonymous Auth (pastikan Anonymous
//   Sign-in aktif di Firebase Console -> Authentication -> Sign-in method).
#define FIREBASE_USE_ANON_AUTH  false

// Opsional: Jika memakai Database Secret (Legacy Token) atau Email/Password Auth,
// isi salah satu di bawah ini (biarkan kosong "" jika tidak digunakan).
#define FIREBASE_DB_SECRET      ""
#define FIREBASE_USER_EMAIL     ""
#define FIREBASE_USER_PASSWORD  ""

#endif // SECRETS_EXAMPLE_H
