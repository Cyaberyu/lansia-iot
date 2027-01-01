#ifndef CONFIG_PINS_H
#define CONFIG_PINS_H

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>

#if __has_include(<esp_arduino_version.h>)
#include <esp_arduino_version.h>
#endif

// ============================================================================
// 0. Identitas Firmware & Orientasi Layar
// ============================================================================
#define FW_VERSION              "1.2.0"
#define LCD_ROTATION            2        // Default 180 derajat agar tegak di casing (dapat diubah di menu)
#define LCD_INVERT_DISPLAY      true     // Panel IPS ST7789 1.3" umumnya butuh inversi warna

// ============================================================================
// 1. TFT LCD ST7789 1.3" (240x240, SPI Tanpa CS / SPI_MODE3)
//    JANGAN UBAH PIN YANG SUDAH DITETAPKAN!
// ============================================================================
#define TFT_MOSI            23
#define TFT_SCLK            18
#define TFT_RST             25
#define TFT_DC              26
#define TFT_BLK             27
#define TFT_CS              -1

#define TFT_WIDTH           240
#define TFT_HEIGHT          240
#define TFT_SPI_MODE        SPI_MODE3
#define TFT_SPI_FREQ_HZ     27000000UL   // Stabil untuk PCB bolong / kabel jumper
#define TFT_ROTATION        LCD_ROTATION

#define TFT_BLK_LEDC_CH     0
#define TFT_BLK_PWM_FREQ    5000
#define TFT_BLK_PWM_RES     8

// Manajemen Backlight GPIO 27 (LEDC CH 0) — Mode Auto 10 dtk / Hidup / Mati
#define BL_ACTIVE_PCT           100      // Maksimum saat darurat / OTA
#define BL_DEFAULT_BRIGHT_PCT   85       // Kecerahan default user (dapat diatur 10..100%)
#define BL_AUTO_OFF_MS          10000UL  // Auto layar mati (0%) setelah 10 detik tanpa input
#define BL_FADE_STEP_PCT        8        // Transisi halus saat mematikan backlight
#define BL_FADE_UP_STEP_PCT     8        // Soft-start ramp-up anti-brownout saat bangun (~150 ms)
#define BL_FADE_INTERVAL_MS     15UL     // Interval tiap langkah PWM backlight

// ============================================================================
// 2. Bus I2C (400 kHz) — Dilindungi FreeRTOS Mutex `g_i2cMutex`
// ============================================================================
#define I2C_SDA                 21
#define I2C_SCL                 22
#define I2C_FREQ_HZ             400000UL
#define I2C_MUTEX_TIMEOUT_MS    100

// Sensor IMU 9-DoF Bosch BNO055
#define BNO055_ADDR_PRIMARY     0x29
#define BNO055_ADDR_FALLBACK    0x28

// Mode operasi BNO055:
// Default `OPERATION_MODE_IMUPLUS` (6-DoF accel+gyro fusion, kebal gangguan magnet indoor).
#define BNO055_OP_MODE          OPERATION_MODE_IMUPLUS

// EEPROM Eksternal CAT24C256 (32 KB, 64-byte page, siklus tulis 5 ms)
#define EEPROM_I2C_ADDR         0x50
#define EEPROM_TOTAL_BYTES      32768U
#define EEPROM_PAGE_SIZE        64U
#define EEPROM_WRITE_CYCLE_MS   5U

// ============================================================================
// 3. Buzzer Magnetik Pasif SMD MLT-8530 (GPIO 15, LEDC CH 2, Non-Blocking)
// ============================================================================
#define PIN_BUZZER              15
#define BUZZER_LEDC_CH          2
#define BUZZER_PWM_FREQ         2700     // Resonansi optimal MLT-8530 (~2.7 kHz)
#define BUZZER_PWM_RES          8
#define BUZZER_DEFAULT_ALM_VOL  85       // Volume Alarm default (0..100%)
#define BUZZER_DEFAULT_BTN_VOL  40       // Volume Klik Tombol default (0..100%)

// ============================================================================
// 4. Sensor Baterai LiPo 1S (Pembagi Tegangan 100k / 100k + C 100nF di GPIO 35)
// ============================================================================
#define PIN_BATT_ADC            35
#define BATT_R1_OHM             100000.0f
#define BATT_R2_OHM             100000.0f
#define BATT_V_MIN              3.30f    // 0%
#define BATT_V_MAX              4.20f    // 100%
#define BATT_CAL_FACTOR         1.00f    // Kalibrasi halus terhadap multimeter
#define BATT_USB_ONLY_V_MAX     2.20f    // Di bawah 2.20 V -> dianggap suplai USB tanpa baterai LiPo
#define BATT_LOW_REMINDER_PCT   15U      // Ambang pengingat baterai lemah lokal (< 15%)
#define BATT_LOW_REMINDER_MS    300000UL // Interval chirp pengingat baterai lemah (5 menit)
#define BATT_ADC_SAMPLES        16U
#define BATT_SAMPLE_INTERVAL_MS 2000UL

// ============================================================================
// 5. 5 Tombol Fisik (OK, DOWN, BACK, UP, START) — Skematik ADC34
//    R15=10k pull-up ke 3V3_SENSOR; ke GND:
//      OK    = R16 (0 ohm)   -> ~0    raw (12-bit analogRead)
//      DOWN  = R17 (3.3k)    -> ~1016 raw
//      BACK  = R19 (10k)     -> ~2048 raw
//      UP    = R20 (22k)     -> ~2815 raw
//      START = R32 (47k)     -> ~3376 raw
//      IDLE  = Open          -> ~4095 raw
// ============================================================================
// #define BUTTON_MODE_DIGITAL

#define PIN_BTN_ADC             34
#define BTN_ADC_MEDIAN_SAMPLES  7U       // Median-of-7 + spread rejection anti ghost-press
#define BTN_ADC_SPREAD_MAX      140U     // Tolak bacaan jika max-min > 140 (sedang transisi kontak)
#define BTN_DEBOUNCE_MS         45UL
#define BTN_LONG_PRESS_MS       1200UL
#define BTN_LONG_START_MS       1500UL   // Tahan START = SOS_MANUAL di seluruh layar
#define BTN_REPEAT_DELAY_MS     380UL    // Mulai auto-repeat (macro) setelah ditahan 380 ms
#define BTN_REPEAT_SLOW_MS      130UL    // Kecepatan repeat tahap 1 (0.4 - 1.1 dtk)
#define BTN_REPEAT_MED_MS       75UL     // Kecepatan repeat tahap 2 (1.1 - 2.0 dtk)
#define BTN_REPEAT_FAST_MS      45UL     // Kecepatan repeat tahap 3 (> 2.0 dtk)

// Rentang 12-bit raw analogRead(34) sesuai skematik PCB & verifikasi lapangan
#define BTN_RAW_OK_MAX          380U
#define BTN_RAW_DOWN_MIN        600U
#define BTN_RAW_DOWN_MAX        1420U
#define BTN_RAW_BACK_MIN        1600U
#define BTN_RAW_BACK_MAX        2400U
#define BTN_RAW_UP_MIN          2500U
#define BTN_RAW_UP_MAX          3100U
#define BTN_RAW_START_MIN       3160U
#define BTN_RAW_START_MAX       3680U
#define BTN_RAW_IDLE_MIN        3800U

#ifdef BUTTON_MODE_DIGITAL
#define PIN_BTN_UP              32
#define PIN_BTN_DOWN            33
#define PIN_BTN_BACK            14
#define PIN_BTN_OK              13
#define PIN_BTN_START           4
#endif

// ============================================================================
// 6. Status LED (LED2-LED5) — NONAKTIF agar tidak bentrok dengan LCD (25, 26, 27)
// ============================================================================
#define ENABLE_STATUS_LEDS      false
#if ENABLE_STATUS_LEDS
#define PIN_LED2                -1
#define PIN_LED3                -1
#define PIN_LED4                -1
#define PIN_LED5                -1
#endif

// ============================================================================
// 7. Timing & Parameter Default Sistem
// ============================================================================
#define SERIAL_BAUD_RATE            115200UL
#define DEFAULT_SERIAL_STREAM_ON    true

#define BOOT_ANIM_DURATION_MS       3000UL   // Loading screen animasi + grace period BNO055 3 detik
#define BNO_SAMPLE_PERIOD_MS        20UL     // 50 Hz internal sampling
#define LIVE_UPLINK_INTERVAL_MS     1000UL   // 1 Hz normal /live uplink (Spark Plan friendly)
#define PRESENCE_INTERVAL_MS        4000UL   // Refresh /presence tiap 4 detik
#define HISTORY_SUMMARY_INTERVAL_MS 10000UL  // Ringkasan normal /history tiap 10 detik
#define EEPROM_FLUSH_INTERVAL_MS    180UL    // Jeda flush antrean EEPROM CAT24C256
#define DISPLAY_REFRESH_MS          200UL    // Update region dinamis ST7789 (~5 Hz)
#define CANCELLED_HOLD_MS           4000UL   // Layar hijau AMAN / DIBATALKAN selama 4 detik
#define UI_IDLE_RETURN_HOME_MS      60000UL  // Kembali ke Halaman Utama setelah 60 dtk idle
#define TWDT_TIMEOUT_SEC            15U      // Hardware Task Watchdog (auto-pulih bila hang)

// Wi-Fi, AP Portal & OTA
#define WIFI_CONNECT_TIMEOUT_MS     12000UL
#define WIFI_MAX_PROFILES           5
#define WIFI_SCAN_MAX_RESULTS       10
#define AP_PORTAL_SSID              "LanSia-Setup"
#define AP_PORTAL_IP_STR            "192.168.4.1"

// Default threshold deteksi jatuh (fallback jika EEPROM kosong/baru)
#define DEFAULT_ACC_THRESHOLD_G     2.50f
#define DEFAULT_TILT_THRESHOLD_DEG  60.0f
#define DEFAULT_COUNTDOWN_SEC       15U

// ============================================================================
// 8. Global FreeRTOS Mutexes (dideklarasikan di main.cpp)
// ============================================================================
extern SemaphoreHandle_t g_i2cMutex;
extern SemaphoreHandle_t g_stateMutex;

// ============================================================================
// 9. Helper LEDC PWM Aman terhadap Arduino-ESP32 Core 2.x vs 3.x
// ============================================================================
inline void lansiaLedcAttach(uint8_t pin, uint8_t channel, uint32_t freq, uint8_t resolutionBits) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  ledcAttachChannel(pin, freq, resolutionBits, channel);
#else
  ledcSetup(channel, freq, resolutionBits);
  ledcAttachPin(pin, channel);
#endif
}

inline void lansiaLedcWrite(uint8_t pin, uint8_t channel, uint32_t duty) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  (void)channel;
  ledcWrite(pin, duty);
#else
  (void)pin;
  ledcWrite(channel, duty);
#endif
}

// Atur frekuensi (Hz) sekaligus duty 8-bit (0..128 = 0..50% volume) untuk MLT-8530
inline void lansiaLedcWriteToneDuty(uint8_t pin, uint8_t channel, uint32_t freqHz, uint8_t duty8Bit) {
  if (freqHz == 0 || duty8Bit == 0) {
    lansiaLedcWrite(pin, channel, 0);
    return;
  }
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  (void)channel;
  ledcChangeFrequency(pin, freqHz, BUZZER_PWM_RES);
  ledcWrite(pin, duty8Bit);
#else
  (void)pin;
  ledcSetup(channel, freqHz, BUZZER_PWM_RES);
  ledcWrite(channel, duty8Bit);
#endif
}

#endif  // CONFIG_PINS_H
