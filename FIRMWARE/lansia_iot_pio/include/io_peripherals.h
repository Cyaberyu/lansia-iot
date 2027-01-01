#ifndef IO_PERIPHERALS_H
#define IO_PERIPHERALS_H

#include <Arduino.h>
#include "types.h"

struct ButtonEvent {
  HardwareButton pressed;       // Edge tekan awal (setelah debounce)
  HardwareButton clicked;       // Klik singkat (dilepas sebelum long-press / auto-repeat)
  HardwareButton long_pressed;  // Tahan >= 1500 ms (START) / >= 1200 ms (lainnya)
  HardwareButton repeated;      // Edge awal + auto-repeat progresif (UP/DOWN/BACK/OK)
  uint8_t repeat_step;          // Akselerasi macro untuk slider (1 -> 2 -> 5 -> 10)
  HardwareButton held;          // Tombol yang sedang ditahan saat ini
  uint16_t raw_adc_val;         // Nilai raw 12-bit analogRead(34) (0..4095)
  uint32_t raw_adc_mv;          // Perkiraan mV (untuk kompatibilitas READ_ADC)
};

class BatteryMonitor {
 public:
  BatteryMonitor();
  void begin();
  void update(uint32_t nowMs);
  BatteryReading sampleNow();
  BatteryReading getReading() const { return _reading; }

 private:
  BatteryReading _reading;
  uint32_t _lastSampleMs;
  bool _initialized;
};

class ButtonController {
 public:
  ButtonController();
  void begin();
  ButtonEvent update(uint32_t nowMs);
  uint16_t readRawMedian(uint16_t* outSpread = nullptr) const;
  uint32_t readRawMilliVolts() const;
  uint16_t getLastRawAdc() const { return _lastRawAdc; }
  uint32_t getLastRawMilliVolts() const { return _lastRawMv; }
  HardwareButton readInstantButton(uint16_t* outRaw = nullptr, bool* outStable = nullptr) const;

 private:
  HardwareButton _rawCandidate;
  HardwareButton _stableBtn;
  uint32_t _candidateSinceMs;
  uint32_t _pressStartMs;
  uint32_t _lastRepeatMs;
  bool _longPressFired;
  bool _repeatFired;
  uint16_t _lastRawAdc;
  uint32_t _lastRawMv;
};

class BuzzerController {
 public:
  BuzzerController();
  void begin();

  // Manajemen pengaturan audio persisten (NVS "lansia_ui")
  void loadSettings();
  void saveSettings();
  AudioSettings getSettings() const { return _settings; }
  void setAlarmVolume(uint8_t pct, bool save = true);
  void setButtonVolume(uint8_t pct, bool save = true);
  void setAlarmStyle(uint8_t style, bool save = true);
  void setBootStyle(uint8_t style, bool save = true);

  // Pola bunyi non-blocking berbasis millis()
  void setPattern(BuzzerPattern pattern);
  BuzzerPattern getPattern() const { return _pattern; }
  void playButtonClick();
  void playBootMelody();
  void playPreviewAlarm();
  void playLowBattChirp();
  void stopBootOrPreview();

  // Dipanggil dari loop utama non-blocking untuk menghasilkan nada & volume MLT-8530
  void update(uint32_t nowMs);

  // True jika alarm atau Find-Me sedang aktif (sesuai key JSON `buzzer_on`)
  bool isActive() const;
  bool isBootMelodyPlaying() const { return _pattern == BuzzerPattern::BOOT_MELODY; }

 private:
  static uint8_t volPctToDuty8(uint8_t pct);
  void applyTone(uint32_t freqHz, uint8_t volPct);
  void updateMelody(uint32_t nowMs);
  void updateAlarmPattern(uint32_t elapsedMs);

  AudioSettings _settings;
  BuzzerPattern _pattern;
  uint32_t _patternStartMs;
  uint32_t _clickEndMs;
  uint32_t _currentFreqHz;
  uint8_t _currentDuty;

  // State sequencer melodi non-blocking (Pink Panther / Chime)
  uint16_t _melodyIdx;
  uint32_t _melodyNoteStartMs;
  uint32_t _melodyNoteDurMs;
  bool _melodyActive;
};

extern BatteryMonitor g_battery;
extern ButtonController g_buttons;
extern BuzzerController g_buzzer;

#endif  // IO_PERIPHERALS_H
