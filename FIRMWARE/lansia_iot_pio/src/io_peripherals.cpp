#include "io_peripherals.h"
#include "config_pins.h"

#include <Preferences.h>

BatteryMonitor g_battery;
ButtonController g_buttons;
BuzzerController g_buzzer;

namespace {
constexpr const char* kAudioNvsNs = "lansia_ui";

// Frekuensi nada standar (Hz) untuk melodi non-blocking
constexpr uint16_t kNoteRest = 0;
constexpr uint16_t kNoteD4   = 294;
constexpr uint16_t kNoteDS4  = 311;
constexpr uint16_t kNoteE4   = 330;
constexpr uint16_t kNoteFS4  = 370;
constexpr uint16_t kNoteG4   = 392;
constexpr uint16_t kNoteA4   = 440;
constexpr uint16_t kNoteAS4  = 466;
constexpr uint16_t kNoteB4   = 494;
constexpr uint16_t kNoteC5   = 523;
constexpr uint16_t kNoteE5   = 659;
constexpr uint16_t kNoteG5   = 784;

struct MelodyStep {
  uint16_t freq;
  int8_t divider;  // positif = 1/div, negatif = dotted (1.5x) — format robsoncouto/arduino-songs
};

// Intro ikonik Pink Panther (robsoncouto/arduino-songs, tempo 120 BPM -> wholenote = 2000 ms)
// Diringkas pada frasa pembuka yang langsung dikenali (~3.6 detik, 100% non-blocking via millis())
constexpr uint32_t kPinkWholeNoteMs = 2000UL;
const MelodyStep kPinkPantherIntro[] = {
    {kNoteDS4, 8},  {kNoteE4, -4},  {kNoteRest, 8}, {kNoteFS4, 8},  {kNoteG4, -4},
    {kNoteRest, 8}, {kNoteDS4, 8},  {kNoteE4, -8},  {kNoteFS4, 8},  {kNoteG4, -8},
    {kNoteC5, 8},   {kNoteB4, -8},  {kNoteE4, 8},   {kNoteG4, -8},  {kNoteB4, 8},
    {kNoteAS4, 2},  {kNoteA4, -16}, {kNoteG4, -16}, {kNoteE4, -16}, {kNoteD4, -16},
    {kNoteE4, 2},
};
constexpr uint16_t kPinkPantherLen = sizeof(kPinkPantherIntro) / sizeof(kPinkPantherIntro[0]);

// Chime startup singkat 3 nada naik (C5 -> E5 -> G5)
constexpr uint32_t kChimeWholeNoteMs = 1200UL;
const MelodyStep kStartupChime[] = {
    {kNoteC5, 8}, {kNoteE5, 8}, {kNoteG5, 4},
};
constexpr uint16_t kStartupChimeLen = sizeof(kStartupChime) / sizeof(kStartupChime[0]);

uint32_t calcNoteDurationMs(int8_t divider, uint32_t wholeNoteMs) {
  if (divider > 0) {
    return wholeNoteMs / static_cast<uint32_t>(divider);
  }
  if (divider < 0) {
    const uint32_t base = wholeNoteMs / static_cast<uint32_t>(-divider);
    return base + (base / 2UL);
  }
  return 100UL;
}
}  // namespace

// ============================================================================
// BatteryMonitor — Sensor Baterai LiPo 1S (GPIO 35, 100k / 100k + 100nF)
// ============================================================================
BatteryMonitor::BatteryMonitor()
    : _lastSampleMs(0), _initialized(false) {
  _reading.batt_pct = 100;
  _reading.batt_v = 4.20f;
  _reading.raw_adc_mv = 2100;
}

void BatteryMonitor::begin() {
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_BATT_ADC, ADC_11db);
  pinMode(PIN_BATT_ADC, INPUT);
  sampleNow();
}

BatteryReading BatteryMonitor::sampleNow() {
  uint32_t sumMv = 0;
  for (uint8_t i = 0; i < BATT_ADC_SAMPLES; ++i) {
    sumMv += analogReadMilliVolts(PIN_BATT_ADC);
  }
  const float avgPinMv = static_cast<float>(sumMv) / static_cast<float>(BATT_ADC_SAMPLES);
  const float dividerRatio = (BATT_R1_OHM + BATT_R2_OHM) / BATT_R2_OHM;
  const float instantV = (avgPinMv / 1000.0f) * dividerRatio * BATT_CAL_FACTOR;

  if (!_initialized) {
    _reading.batt_v = instantV;
    _initialized = true;
  } else {
    _reading.batt_v = (_reading.batt_v * 0.75f) + (instantV * 0.25f);
  }

  _reading.raw_adc_mv = static_cast<uint32_t>(roundf(avgPinMv));

  float pctFloat = ((_reading.batt_v - BATT_V_MIN) / (BATT_V_MAX - BATT_V_MIN)) * 100.0f;
  if (pctFloat < 0.0f) pctFloat = 0.0f;
  if (pctFloat > 100.0f) pctFloat = 100.0f;
  _reading.batt_pct = static_cast<uint8_t>(roundf(pctFloat));

  return _reading;
}

void BatteryMonitor::update(uint32_t nowMs) {
  if (nowMs - _lastSampleMs >= BATT_SAMPLE_INTERVAL_MS) {
    _lastSampleMs = nowMs;
    sampleNow();
  }
}

// ============================================================================
// ButtonController — 5 Tombol Skematik ADC34 (Median-of-7 + Spread Rejection + Macro)
// R15=10k pull-up; OK=0R, DOWN=3.3k, BACK=10k, UP=22k, START=47k
// ============================================================================
ButtonController::ButtonController()
    : _rawCandidate(HardwareButton::NONE),
      _stableBtn(HardwareButton::NONE),
      _candidateSinceMs(0),
      _pressStartMs(0),
      _lastRepeatMs(0),
      _longPressFired(false),
      _repeatFired(false),
      _lastRawAdc(4095),
      _lastRawMv(3300) {}

void ButtonController::begin() {
#ifdef BUTTON_MODE_DIGITAL
  pinMode(PIN_BTN_UP, INPUT_PULLUP);
  pinMode(PIN_BTN_DOWN, INPUT_PULLUP);
  pinMode(PIN_BTN_BACK, INPUT_PULLUP);
  pinMode(PIN_BTN_OK, INPUT_PULLUP);
  pinMode(PIN_BTN_START, INPUT_PULLUP);
#else
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_BTN_ADC, ADC_11db);
  pinMode(PIN_BTN_ADC, INPUT);
#endif
}

uint16_t ButtonController::readRawMedian(uint16_t* outSpread) const {
#ifdef BUTTON_MODE_DIGITAL
  if (outSpread) *outSpread = 0;
  return 0;
#else
  uint16_t s[BTN_ADC_MEDIAN_SAMPLES];
  for (uint8_t i = 0; i < BTN_ADC_MEDIAN_SAMPLES; ++i) {
    s[i] = static_cast<uint16_t>(analogRead(PIN_BTN_ADC));
  }
  // Insertion sort cepat untuk 7 sampel
  for (uint8_t i = 1; i < BTN_ADC_MEDIAN_SAMPLES; ++i) {
    const uint16_t key = s[i];
    int8_t j = static_cast<int8_t>(i) - 1;
    while (j >= 0 && s[j] > key) {
      s[j + 1] = s[j];
      j--;
    }
    s[j + 1] = key;
  }
  if (outSpread) {
    *outSpread = static_cast<uint16_t>(s[BTN_ADC_MEDIAN_SAMPLES - 1] - s[0]);
  }
  return s[BTN_ADC_MEDIAN_SAMPLES / 2];
#endif
}

uint32_t ButtonController::readRawMilliVolts() const {
#ifdef BUTTON_MODE_DIGITAL
  return 0;
#else
  return analogReadMilliVolts(PIN_BTN_ADC);
#endif
}

HardwareButton ButtonController::readInstantButton(uint16_t* outRaw, bool* outStable) const {
#ifdef BUTTON_MODE_DIGITAL
  if (outRaw) *outRaw = 0;
  if (outStable) *outStable = true;
  if (digitalRead(PIN_BTN_START) == LOW) return HardwareButton::START;
  if (digitalRead(PIN_BTN_BACK)  == LOW) return HardwareButton::BACK;
  if (digitalRead(PIN_BTN_OK)    == LOW) return HardwareButton::OK;
  if (digitalRead(PIN_BTN_UP)    == LOW) return HardwareButton::UP;
  if (digitalRead(PIN_BTN_DOWN)  == LOW) return HardwareButton::DOWN;
  return HardwareButton::NONE;
#else
  uint16_t spread = 0;
  const uint16_t raw = readRawMedian(&spread);
  if (outRaw) *outRaw = raw;

  // Tolak bacaan bila tegangan sedang bergerak (spread besar) agar anti salah tombol
  if (spread > BTN_ADC_SPREAD_MAX) {
    if (outStable) *outStable = false;
    return _rawCandidate;
  }

  if (raw <= BTN_RAW_OK_MAX) {
    if (outStable) *outStable = true;
    return HardwareButton::OK;
  }
  if (raw >= BTN_RAW_DOWN_MIN && raw <= BTN_RAW_DOWN_MAX) {
    if (outStable) *outStable = true;
    return HardwareButton::DOWN;
  }
  if (raw >= BTN_RAW_BACK_MIN && raw <= BTN_RAW_BACK_MAX) {
    if (outStable) *outStable = true;
    return HardwareButton::BACK;
  }
  if (raw >= BTN_RAW_UP_MIN && raw <= BTN_RAW_UP_MAX) {
    if (outStable) *outStable = true;
    return HardwareButton::UP;
  }
  if (raw >= BTN_RAW_START_MIN && raw <= BTN_RAW_START_MAX) {
    if (outStable) *outStable = true;
    return HardwareButton::START;
  }
  if (raw >= BTN_RAW_IDLE_MIN) {
    if (outStable) *outStable = true;
    return HardwareButton::NONE;
  }

  // Di zona dead-band antar tombol (mis. 2 tombol tertekan / transisi) -> abaikan
  if (outStable) *outStable = false;
  return _rawCandidate;
#endif
}

ButtonEvent ButtonController::update(uint32_t nowMs) {
  ButtonEvent ev = {
      HardwareButton::NONE,
      HardwareButton::NONE,
      HardwareButton::NONE,
      HardwareButton::NONE,
      1,
      _stableBtn,
      _lastRawAdc,
      _lastRawMv,
  };

  uint16_t raw = 4095;
  bool stableSample = true;
  const HardwareButton instant = readInstantButton(&raw, &stableSample);
  _lastRawAdc = raw;
  _lastRawMv = (static_cast<uint32_t>(raw) * 3300UL) / 4095UL;
  ev.raw_adc_val = raw;
  ev.raw_adc_mv = _lastRawMv;

  if (stableSample) {
    if (instant != _rawCandidate) {
      _rawCandidate = instant;
      _candidateSinceMs = nowMs;
    }

    if ((nowMs - _candidateSinceMs) >= BTN_DEBOUNCE_MS && _rawCandidate != _stableBtn) {
      const HardwareButton prevStable = _stableBtn;
      _stableBtn = _rawCandidate;

      if (_stableBtn != HardwareButton::NONE) {
        ev.pressed = _stableBtn;
        if (_stableBtn == HardwareButton::UP || _stableBtn == HardwareButton::DOWN ||
            _stableBtn == HardwareButton::BACK || _stableBtn == HardwareButton::OK) {
          ev.repeated = _stableBtn;
          ev.repeat_step = 1;
        }
        _pressStartMs = nowMs;
        _lastRepeatMs = nowMs;
        _longPressFired = false;
        _repeatFired = false;
      } else {
        if (prevStable != HardwareButton::NONE && !_longPressFired && !_repeatFired) {
          ev.clicked = prevStable;
        }
        _longPressFired = false;
        _repeatFired = false;
      }
    }
  }

  if (_stableBtn != HardwareButton::NONE) {
    const uint32_t heldMs = nowMs - _pressStartMs;

    // Auto-repeat progresif ("macro") untuk D-Pad (UP/DOWN/BACK/OK) di Menu, Slider & OSK:
    // makin lama ditahan, laju gulir makin cepat dan step slider makin besar!
    if (_stableBtn == HardwareButton::UP || _stableBtn == HardwareButton::DOWN ||
        _stableBtn == HardwareButton::BACK || _stableBtn == HardwareButton::OK) {
      if (heldMs >= BTN_REPEAT_DELAY_MS) {
        uint32_t intervalMs = BTN_REPEAT_SLOW_MS;
        uint8_t step = 2;
        if (heldMs >= 2000UL) {
          intervalMs = BTN_REPEAT_FAST_MS;
          step = 10;
        } else if (heldMs >= 1100UL) {
          intervalMs = BTN_REPEAT_MED_MS;
          step = 5;
        }
        if ((nowMs - _lastRepeatMs) >= intervalMs) {
          _lastRepeatMs = nowMs;
          _repeatFired = true;
          ev.repeated = _stableBtn;
          ev.repeat_step = step;
        }
      }
    }

    // Long-press: START >= 1500 ms (SOS global), tombol lain >= 1200 ms
    const uint32_t longThreshold =
        (_stableBtn == HardwareButton::START) ? BTN_LONG_START_MS : BTN_LONG_PRESS_MS;
    if (!_longPressFired && heldMs >= longThreshold) {
      _longPressFired = true;
      ev.long_pressed = _stableBtn;
    }
  }

  ev.held = _stableBtn;
  return ev;
}

// ============================================================================
// BuzzerController — MLT-8530 Passive Magnetic Buzzer (GPIO 15, LEDC CH 2)
// Kontrol volume 0-100%, 4 suara alarm, beep tombol, & Pink Panther non-blocking
// ============================================================================
BuzzerController::BuzzerController()
    : _pattern(BuzzerPattern::OFF),
      _patternStartMs(0),
      _clickEndMs(0),
      _currentFreqHz(0),
      _currentDuty(0),
      _melodyIdx(0),
      _melodyNoteStartMs(0),
      _melodyNoteDurMs(0),
      _melodyActive(false) {
  _settings.alarm_vol_pct = BUZZER_DEFAULT_ALM_VOL;
  _settings.btn_vol_pct = BUZZER_DEFAULT_BTN_VOL;
  _settings.alarm_style = static_cast<uint8_t>(AlarmSoundStyle::SIREN);
  _settings.boot_style = static_cast<uint8_t>(BootSoundStyle::PINK_PANTHER);
}

void BuzzerController::begin() {
  loadSettings();
  lansiaLedcAttach(PIN_BUZZER, BUZZER_LEDC_CH, BUZZER_PWM_FREQ, BUZZER_PWM_RES);
  applyTone(0, 0);
}

void BuzzerController::loadSettings() {
  Preferences prefs;
  if (prefs.begin(kAudioNvsNs, true)) {
    _settings.alarm_vol_pct = prefs.isKey("alm_vol") ? prefs.getUChar("alm_vol", BUZZER_DEFAULT_ALM_VOL) : BUZZER_DEFAULT_ALM_VOL;
    _settings.btn_vol_pct   = prefs.isKey("btn_vol") ? prefs.getUChar("btn_vol", BUZZER_DEFAULT_BTN_VOL) : BUZZER_DEFAULT_BTN_VOL;
    _settings.alarm_style   = prefs.isKey("alm_snd") ? prefs.getUChar("alm_snd", static_cast<uint8_t>(AlarmSoundStyle::SIREN)) : 0;
    _settings.boot_style    = prefs.isKey("boot_snd") ? prefs.getUChar("boot_snd", static_cast<uint8_t>(BootSoundStyle::PINK_PANTHER)) : 0;
    prefs.end();
  }
  if (_settings.alarm_vol_pct > 100U) _settings.alarm_vol_pct = 100U;
  if (_settings.btn_vol_pct > 100U) _settings.btn_vol_pct = 100U;
  if (_settings.alarm_style >= static_cast<uint8_t>(AlarmSoundStyle::COUNT)) _settings.alarm_style = 0;
  if (_settings.boot_style >= static_cast<uint8_t>(BootSoundStyle::COUNT)) _settings.boot_style = 0;
}

void BuzzerController::saveSettings() {
  Preferences prefs;
  if (prefs.begin(kAudioNvsNs, false)) {
    prefs.putUChar("alm_vol", _settings.alarm_vol_pct);
    prefs.putUChar("btn_vol", _settings.btn_vol_pct);
    prefs.putUChar("alm_snd", _settings.alarm_style);
    prefs.putUChar("boot_snd", _settings.boot_style);
    prefs.end();
  }
}

void BuzzerController::setAlarmVolume(uint8_t pct, bool save) {
  if (pct > 100U) pct = 100U;
  _settings.alarm_vol_pct = pct;
  if (save) saveSettings();
}

void BuzzerController::setButtonVolume(uint8_t pct, bool save) {
  if (pct > 100U) pct = 100U;
  _settings.btn_vol_pct = pct;
  if (save) saveSettings();
}

void BuzzerController::setAlarmStyle(uint8_t style, bool save) {
  if (style >= static_cast<uint8_t>(AlarmSoundStyle::COUNT)) style = 0;
  _settings.alarm_style = style;
  if (save) saveSettings();
}

void BuzzerController::setBootStyle(uint8_t style, bool save) {
  if (style >= static_cast<uint8_t>(BootSoundStyle::COUNT)) style = 0;
  _settings.boot_style = style;
  if (save) saveSettings();
}

// Kurva perseptual kuadratik 0..100% -> duty 8-bit 0..128 (0..50% hardware duty MLT-8530)
uint8_t BuzzerController::volPctToDuty8(uint8_t pct) {
  if (pct == 0U) return 0U;
  if (pct >= 100U) return 128U;
  uint32_t d = 1UL + (static_cast<uint32_t>(pct) * static_cast<uint32_t>(pct) * 127UL) / 10000UL;
  if (d > 128UL) d = 128UL;
  return static_cast<uint8_t>(d);
}

void BuzzerController::applyTone(uint32_t freqHz, uint8_t volPct) {
  const uint8_t duty = (freqHz == 0) ? 0U : volPctToDuty8(volPct);
  if (freqHz == _currentFreqHz && duty == _currentDuty) {
    return;
  }
  _currentFreqHz = freqHz;
  _currentDuty = duty;
  lansiaLedcWriteToneDuty(PIN_BUZZER, BUZZER_LEDC_CH, freqHz, duty);
}

void BuzzerController::setPattern(BuzzerPattern pattern) {
  if (_pattern == pattern) return;
  _pattern = pattern;
  _patternStartMs = millis();
  if (_pattern != BuzzerPattern::BOOT_MELODY) {
    _melodyActive = false;
  }
  if (_pattern == BuzzerPattern::OFF) {
    applyTone(0, 0);
  }
}

void BuzzerController::playButtonClick() {
  if (_settings.btn_vol_pct == 0U) return;
  // Jangan timpa alarm darurat atau melodi boot yang sedang berjalan
  if (isActive() || _pattern == BuzzerPattern::BOOT_MELODY || _pattern == BuzzerPattern::PREVIEW_ALARM) {
    return;
  }
  _clickEndMs = millis() + 20UL;
}

void BuzzerController::playBootMelody() {
  if (_settings.boot_style == static_cast<uint8_t>(BootSoundStyle::OFF)) {
    stopBootOrPreview();
    return;
  }
  _pattern = BuzzerPattern::BOOT_MELODY;
  _patternStartMs = millis();
  _melodyIdx = 0;
  _melodyNoteStartMs = 0;
  _melodyNoteDurMs = 0;
  _melodyActive = true;
}

void BuzzerController::playPreviewAlarm() {
  if (isActive()) return;
  _pattern = BuzzerPattern::PREVIEW_ALARM;
  _patternStartMs = millis();
  _melodyActive = false;
}

void BuzzerController::playLowBattChirp() {
  if (isActive() || _pattern == BuzzerPattern::BOOT_MELODY || _pattern == BuzzerPattern::PREVIEW_ALARM) {
    return;
  }
  _pattern = BuzzerPattern::LOW_BATT_CHIRP;
  _patternStartMs = millis();
  _melodyActive = false;
}

void BuzzerController::stopBootOrPreview() {
  if (_pattern == BuzzerPattern::BOOT_MELODY || _pattern == BuzzerPattern::PREVIEW_ALARM) {
    _pattern = BuzzerPattern::OFF;
    _melodyActive = false;
    applyTone(0, 0);
  }
}

bool BuzzerController::isActive() const {
  return (_pattern == BuzzerPattern::PRE_ALARM ||
          _pattern == BuzzerPattern::FALL_ALERT ||
          _pattern == BuzzerPattern::SOS_MANUAL ||
          _pattern == BuzzerPattern::FIND_ME);
}

void BuzzerController::updateMelody(uint32_t nowMs) {
  const bool isPink = (_settings.boot_style == static_cast<uint8_t>(BootSoundStyle::PINK_PANTHER));
  const MelodyStep* seq = isPink ? kPinkPantherIntro : kStartupChime;
  const uint16_t seqLen = isPink ? kPinkPantherLen : kStartupChimeLen;
  const uint32_t wholeMs = isPink ? kPinkWholeNoteMs : kChimeWholeNoteMs;

  if (!_melodyActive || _melodyIdx >= seqLen) {
    _melodyActive = false;
    _pattern = BuzzerPattern::OFF;
    applyTone(0, 0);
    return;
  }

  if (_melodyNoteStartMs == 0) {
    _melodyNoteStartMs = nowMs;
    _melodyNoteDurMs = calcNoteDurationMs(seq[_melodyIdx].divider, wholeMs);
  }

  const uint32_t elapsed = nowMs - _melodyNoteStartMs;
  if (elapsed >= _melodyNoteDurMs) {
    _melodyIdx++;
    if (_melodyIdx >= seqLen) {
      _melodyActive = false;
      _pattern = BuzzerPattern::OFF;
      applyTone(0, 0);
      return;
    }
    _melodyNoteStartMs = nowMs;
    _melodyNoteDurMs = calcNoteDurationMs(seq[_melodyIdx].divider, wholeMs);
  }

  const uint32_t noteElapsed = nowMs - _melodyNoteStartMs;
  const uint32_t playMs = (_melodyNoteDurMs * 9UL) / 10UL;  // 90% bunyi, 10% jeda artikulasi
  const uint16_t freq = seq[_melodyIdx].freq;
  const uint8_t vol = (_settings.alarm_vol_pct > 0) ? _settings.alarm_vol_pct : _settings.btn_vol_pct;

  if (freq > 0 && noteElapsed < playMs) {
    applyTone(freq, vol);
  } else {
    applyTone(0, 0);
  }
}

void BuzzerController::updateAlarmPattern(uint32_t elapsedMs) {
  const uint8_t vol = _settings.alarm_vol_pct;
  switch (static_cast<AlarmSoundStyle>(_settings.alarm_style)) {
    case AlarmSoundStyle::SIREN: {
      const uint32_t phase = elapsedMs % 600UL;
      if (phase < 240UL) {
        applyTone(2800UL, vol);
      } else if (phase < 480UL) {
        applyTone(1950UL, vol);
      } else {
        applyTone(0, 0);
      }
      break;
    }

    case AlarmSoundStyle::MEDICAL: {
      // Pola beep medis 3 pulsa jelas (120 ms on / 90 ms off) + jeda
      const uint32_t phase = elapsedMs % 1000UL;
      if (phase < 120UL || (phase >= 210UL && phase < 330UL) || (phase >= 420UL && phase < 540UL)) {
        applyTone(2550UL, vol);
      } else {
        applyTone(0, 0);
      }
      break;
    }

    case AlarmSoundStyle::SWEEP: {
      // Sweep naik halus 1600 Hz -> 3200 Hz setiap 650 ms
      const uint32_t phase = elapsedMs % 650UL;
      if (phase < 520UL) {
        const uint32_t freq = 1600UL + ((phase / 20UL) * 60UL);
        applyTone(freq, vol);
      } else {
        applyTone(0, 0);
      }
      break;
    }

    case AlarmSoundStyle::PULSE:
    default: {
      const uint32_t phase = elapsedMs % 280UL;
      applyTone(phase < 140UL ? 2750UL : 0UL, vol);
      break;
    }
  }
}

void BuzzerController::update(uint32_t nowMs) {
  const uint32_t elapsed = nowMs - _patternStartMs;

  switch (_pattern) {
    case BuzzerPattern::OFF:
      if (_clickEndMs != 0 && static_cast<int32_t>(_clickEndMs - nowMs) > 0) {
        applyTone(2650UL, _settings.btn_vol_pct);
      } else {
        _clickEndMs = 0;
        applyTone(0, 0);
      }
      break;

    case BuzzerPattern::BOOT_MELODY:
      updateMelody(nowMs);
      break;

    case BuzzerPattern::PREVIEW_ALARM:
      if (elapsed >= 700UL) {
        _pattern = BuzzerPattern::OFF;
        applyTone(0, 0);
      } else {
        updateAlarmPattern(elapsed);
      }
      break;

    case BuzzerPattern::PRE_ALARM: {
      const uint32_t phase = elapsed % 1000UL;
      applyTone(phase < 180UL ? 2350UL : 0UL, _settings.alarm_vol_pct);
      break;
    }

    case BuzzerPattern::FALL_ALERT:
      updateAlarmPattern(elapsed);
      break;

    case BuzzerPattern::SOS_MANUAL: {
      const uint32_t phase = elapsed % 900UL;
      if (phase < 120UL || (phase >= 200UL && phase < 320UL) || (phase >= 400UL && phase < 560UL)) {
        applyTone(2700UL, _settings.alarm_vol_pct);
      } else {
        applyTone(0, 0);
      }
      break;
    }

    case BuzzerPattern::FIND_ME: {
      const uint32_t phase = elapsed % 1200UL;
      if (phase < 150UL) {
        applyTone(2450UL, _settings.alarm_vol_pct);
      } else if (phase >= 210UL && phase < 360UL) {
        applyTone(3100UL, _settings.alarm_vol_pct);
      } else {
        applyTone(0, 0);
      }
      break;
    }

    case BuzzerPattern::CANCEL_CHIRP: {
      const uint8_t vol = (_settings.alarm_vol_pct > 25U) ? _settings.alarm_vol_pct : 45U;
      if (elapsed < 90UL) {
        applyTone(2200UL, vol);
      } else if (elapsed < 180UL) {
        applyTone(1650UL, vol);
      } else {
        _pattern = BuzzerPattern::OFF;
        applyTone(0, 0);
      }
      break;
    }

    case BuzzerPattern::LOW_BATT_CHIRP: {
      // Pengingat baterai lemah lembut 2 nada pendek (tidak menyentak arus / tidak mengganggu)
      const uint8_t vol = (_settings.btn_vol_pct > 15U) ? _settings.btn_vol_pct : 30U;
      if (elapsed < 70UL) {
        applyTone(1800UL, vol);
      } else if (elapsed >= 130UL && elapsed < 200UL) {
        applyTone(1450UL, vol);
      } else if (elapsed >= 220UL) {
        _pattern = BuzzerPattern::OFF;
        applyTone(0, 0);
      } else {
        applyTone(0, 0);
      }
      break;
    }
  }
}
