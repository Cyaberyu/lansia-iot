#include "sensor_bno.h"
#include "config_pins.h"

#include <Adafruit_BNO055.h>
#include <Adafruit_Sensor.h>
#include <Preferences.h>
#include <Wire.h>
#include <math.h>

SensorBno g_sensorBno;

namespace {
constexpr const char* kBnoNvsNs            = "lansia_bno";
constexpr float kGravityMs2                = 9.80665f;
constexpr float kRadToDeg                  = 57.295779513f;
constexpr float kDegToRad                  = 0.01745329252f;
constexpr uint32_t kImpactWindowMs         = 3500UL;
constexpr uint32_t kTiltSustainMs          = 200UL;
constexpr uint32_t kPostImpactStillMs      = 800UL;   // Diam singkat 0.8 dtk pasca-benturan (anti false-alarm)
constexpr float    kStillLinearAccMaxG     = 0.40f;   // Batas linear acc dianggap diam/rebah
constexpr uint8_t  kMaxZeroFramesBeforeReinit = 50U;  // 1.0 dtk data nol berturut-turut -> auto-reinit I2C
constexpr uint32_t kSpikeNotifyCooldownMs  = 300UL;
constexpr uint32_t kCalibPollIntervalMs    = 500UL;
constexpr uint32_t kReinitIntervalMs       = 5000UL;

Adafruit_BNO055* s_bno = nullptr;

inline float clampf(float v, float lo, float hi) {
  return (v < lo) ? lo : ((v > hi) ? hi : v);
}

void normalizeQuat(float& w, float& x, float& y, float& z) {
  const float norm = sqrtf(w * w + x * x + y * y + z * z);
  if (norm < 1e-6f) {
    w = 1.0f;
    x = 0.0f;
    y = 0.0f;
    z = 0.0f;
    return;
  }
  w /= norm;
  x /= norm;
  y /= norm;
  z /= norm;
}

// Produk Hamilton quaternion (a * b) — identik dengan multiplyQuaternions di src/utils/math.ts
void multiplyQuat(float aw, float ax, float ay, float az,
                  float bw, float bx, float by, float bz,
                  float& ow, float& ox, float& oy, float& oz) {
  ow = aw * bw - ax * bx - ay * by - az * bz;
  ox = aw * bx + ax * bw + ay * bz - az * by;
  oy = aw * by - ax * bz + ay * bw + az * bx;
  oz = aw * bz + ax * by - ay * bx + az * bw;
  normalizeQuat(ow, ox, oy, oz);
}

// Konversi unit quaternion ke Euler aerospace Z-Y-X (identik dengan src/utils/math.ts)
void quatToEulerDeg(float qw, float qx, float qy, float qz,
                    float& pitchDeg, float& rollDeg, float& yawDeg) {
  normalizeQuat(qw, qx, qy, qz);

  const float sinrCosp = 2.0f * (qw * qx + qy * qz);
  const float cosrCosp = 1.0f - 2.0f * (qx * qx + qy * qy);
  rollDeg = atan2f(sinrCosp, cosrCosp) * kRadToDeg;

  const float sinp = clampf(2.0f * (qw * qy - qz * qx), -1.0f, 1.0f);
  pitchDeg = asinf(sinp) * kRadToDeg;

  const float sinyCosp = 2.0f * (qw * qz + qx * qy);
  const float cosyCosp = 1.0f - 2.0f * (qy * qy + qz * qz);
  float yawSigned = atan2f(sinyCosp, cosyCosp) * kRadToDeg;
  if (yawSigned < 0.0f) yawSigned += 360.0f;
  if (yawSigned >= 360.0f) yawSigned -= 360.0f;
  yawDeg = yawSigned;
}

float computeTiltDeg(float pitchDeg, float rollDeg) {
  const float cosTilt = clampf(cosf(pitchDeg * kDegToRad) * cosf(rollDeg * kDegToRad), -1.0f, 1.0f);
  return acosf(cosTilt) * kRadToDeg;
}
}  // namespace

SensorBno::SensorBno()
    : _ready(false),
      _addr(BNO055_ADDR_PRIMARY),
      _lastSampleMs(0),
      _lastCalibMs(0),
      _lastReinitAttemptMs(0),
      _tareActive(false),
      _offsetsSaved(false),
      _tareW(1.0f),
      _tareX(0.0f),
      _tareY(0.0f),
      _tareZ(0.0f),
      _rawQw(1.0f),
      _rawQx(0.0f),
      _rawQy(0.0f),
      _rawQz(0.0f),
      _impactLatched(false),
      _impactLatchedMs(0),
      _latchedPeakAccG(1.0f),
      _tiltSustainedStartMs(0),
      _stillnessStartMs(0),
      _lastSpikeNotifyMs(0),
      _zeroFrameCount(0) {
  memset(_savedOffsetBytes, 0, sizeof(_savedOffsetBytes));
  memset(&_sample, 0, sizeof(_sample));
  _sample.acc_g = 1.0f;
  _sample.peak_acc_g = 1.0f;
  _sample.qw = 1.0f;
  _sample.i2c_addr = BNO055_ADDR_PRIMARY;
}

bool SensorBno::probeAddress(uint8_t addr) {
  Wire.beginTransmission(addr);
  return (Wire.endTransmission() == 0);
}

void SensorBno::loadCalibrationFromNvs() {
  Preferences prefs;
  if (!prefs.begin(kBnoNvsNs, true)) return;

  // Gunakan key versi v2 (body-frame right-multiply, bebas drift yaw!) agar tare lama otomatis diabaikan
  _tareActive = prefs.isKey("tare_v2") ? prefs.getBool("tare_v2", false) : false;
  if (_tareActive) {
    _tareW = prefs.getFloat("tw", 1.0f);
    _tareX = prefs.getFloat("tx", 0.0f);
    _tareY = prefs.getFloat("ty", 0.0f);
    _tareZ = prefs.getFloat("tz", 0.0f);
    normalizeQuat(_tareW, _tareX, _tareY, _tareZ);
  } else {
    _tareW = 1.0f;
    _tareX = 0.0f;
    _tareY = 0.0f;
    _tareZ = 0.0f;
  }

  _offsetsSaved = false;
  prefs.end();
}

void SensorBno::applyOffsetsLocked() {
  if (!s_bno || !_offsetsSaved) return;
  s_bno->setMode(OPERATION_MODE_CONFIG);
  delay(25);
  s_bno->setSensorOffsets(_savedOffsetBytes);
  delay(10);
  s_bno->setMode(BNO055_OP_MODE);
  delay(20);
}

bool SensorBno::begin() {
  loadCalibrationFromNvs();
  if (!g_i2cMutex) return false;

  if (xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(500)) != pdTRUE) {
    return false;
  }

  uint8_t candidateAddrs[2] = {BNO055_ADDR_PRIMARY, BNO055_ADDR_FALLBACK};
  bool ok = false;

  for (uint8_t i = 0; i < 2; ++i) {
    const uint8_t addr = candidateAddrs[i];
    if (!probeAddress(addr)) {
      continue;
    }

    if (s_bno != nullptr) {
      delete s_bno;
      s_bno = nullptr;
    }
    // BNO055 lebih stabil diinisialisasi di 100 kHz selama internal reset, lalu naik ke 400 kHz
    Wire.setClock(100000UL);
    s_bno = new Adafruit_BNO055(55, addr, &Wire);
    if (s_bno->begin(BNO055_OP_MODE)) {
      delay(20);
      s_bno->setExtCrystalUse(true);
      Wire.setClock(I2C_FREQ_HZ);
      _addr = addr;
      _ready = true;
      _zeroFrameCount = 0;
      _sample.sensor_ok = true;
      _sample.i2c_addr = addr;
      readCalibrationLocked();
      ok = true;
      break;
    }
    Wire.setClock(I2C_FREQ_HZ);
  }

  xSemaphoreGive(g_i2cMutex);

  if (ok) {
    Serial.printf("[BNO055] Ready at 0x%02X (mode=%d, tare=%s, offsets=%s)\n",
                  _addr, (int)BNO055_OP_MODE,
                  _tareActive ? "ON" : "OFF",
                  _offsetsSaved ? "LOADED" : "NONE");
  } else {
    _ready = false;
    _sample.sensor_ok = false;
    Serial.println("[BNO055] WARN: Sensor not found at 0x29 or 0x28!");
  }
  return ok;
}

void SensorBno::readCalibrationLocked() {
  if (!s_bno) return;
  uint8_t sys = 0, gyro = 0, accel = 0, mag = 0;
  s_bno->getCalibration(&sys, &gyro, &accel, &mag);
  _sample.calib_sys = (sys > 3) ? 3 : sys;
  _sample.calib_gyro = (gyro > 3) ? 3 : gyro;
  _sample.calib_accel = (accel > 3) ? 3 : accel;
  _sample.calib_mag = (mag > 3) ? 3 : mag;
}

void SensorBno::applyTareAndComputeEuler(float rawW, float rawX, float rawY, float rawZ) {
  normalizeQuat(rawW, rawX, rawY, rawZ);
  _rawQw = rawW;
  _rawQx = rawX;
  _rawQy = rawY;
  _rawQz = rawZ;

  float qw = rawW, qx = rawX, qy = rawY, qz = rawZ;
  if (_tareActive) {
    // Right-multiplication (q_raw * q_mount^-1): mengompensasi sudut pemasangan casing di pinggang
    // tanpa mengubah arah gravitasi dunia, sehingga berputar 360° atau reboot tetap tegak 0°!
    multiplyQuat(rawW, rawX, rawY, rawZ, _tareW, _tareX, _tareY, _tareZ, qw, qx, qy, qz);
  }

  float pitch = 0.0f, roll = 0.0f, yaw = 0.0f;
  quatToEulerDeg(qw, qx, qy, qz, pitch, roll, yaw);
  const float tiltDeg = computeTiltDeg(pitch, roll);

  _sample.pitch = pitch;
  _sample.roll = roll;
  _sample.yaw = yaw;
  _sample.tilt_deg = tiltDeg;
  _sample.qw = qw;
  _sample.qx = qx;
  _sample.qy = qy;
  _sample.qz = qz;
}

bool SensorBno::calibratePostureNow() {
  if (!_ready || !s_bno) return false;

  // Ambil sampel quaternion mentah terbaru di bawah g_i2cMutex
  imu::Quaternion q;
  if (g_i2cMutex && xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(300)) == pdTRUE) {
    q = s_bno->getQuat();
    readCalibrationLocked();
    xSemaphoreGive(g_i2cMutex);
  } else {
    return false;
  }

  float rw = static_cast<float>(q.w());
  float rx = static_cast<float>(q.x());
  float ry = static_cast<float>(q.y());
  float rz = static_cast<float>(q.z());
  normalizeQuat(rw, rx, ry, rz);

  // Pisahkan yaw (heading Z) agar q_tare = q_raw* * q_yaw(psi0) = q_mount* (hanya kompensasi sudut pasang fisik!)
  float rawPitch = 0.0f, rawRoll = 0.0f, rawYawDeg = 0.0f;
  quatToEulerDeg(rw, rx, ry, rz, rawPitch, rawRoll, rawYawDeg);
  const float halfYawRad = (rawYawDeg * kDegToRad) * 0.5f;
  const float yw = cosf(halfYawRad);
  const float yz = sinf(halfYawRad);

  multiplyQuat(rw, -rx, -ry, -rz, yw, 0.0f, 0.0f, yz, _tareW, _tareX, _tareY, _tareZ);
  _tareActive = true;

  Preferences prefs;
  if (prefs.begin(kBnoNvsNs, false)) {
    prefs.putBool("tare_v2", true);
    prefs.putFloat("tw", _tareW);
    prefs.putFloat("tx", _tareX);
    prefs.putFloat("ty", _tareY);
    prefs.putFloat("tz", _tareZ);
    prefs.end();
  }

  // Segera perbarui snapshot -> Pitch=0, Roll=0 sehingga 3D Digital Twin langsung berdiri!
  applyTareAndComputeEuler(rw, rx, ry, rz);
  resetFallLatch();
  return true;
}

void SensorBno::resetCalibration() {
  _tareActive = false;
  _offsetsSaved = false;
  _tareW = 1.0f;
  _tareX = 0.0f;
  _tareY = 0.0f;
  _tareZ = 0.0f;
  memset(_savedOffsetBytes, 0, sizeof(_savedOffsetBytes));

  Preferences prefs;
  if (prefs.begin(kBnoNvsNs, false)) {
    prefs.clear();
    prefs.end();
  }

  applyTareAndComputeEuler(_rawQw, _rawQx, _rawQy, _rawQz);
  resetFallLatch();
}

BnoPollEvents SensorBno::update(uint32_t nowMs, const ThresholdConfig& cfg, bool allowFallTrigger) {
  BnoPollEvents ev = {false, false, false, 0.0f, 0.0f};

  if (!_ready) {
    if (nowMs - _lastReinitAttemptMs >= kReinitIntervalMs) {
      _lastReinitAttemptMs = nowMs;
      begin();
    }
    return ev;
  }

  if (nowMs - _lastSampleMs < BNO_SAMPLE_PERIOD_MS) {
    return ev;
  }
  _lastSampleMs = nowMs;

  if (!g_i2cMutex || xSemaphoreTake(g_i2cMutex, pdMS_TO_TICKS(I2C_MUTEX_TIMEOUT_MS)) != pdTRUE) {
    return ev;
  }

  imu::Vector<3> accelVec = s_bno->getVector(Adafruit_BNO055::VECTOR_ACCELEROMETER);
  imu::Vector<3> linVec = s_bno->getVector(Adafruit_BNO055::VECTOR_LINEARACCEL);
  imu::Quaternion quat = s_bno->getQuat();

  if (nowMs - _lastCalibMs >= kCalibPollIntervalMs) {
    _lastCalibMs = nowMs;
    readCalibrationLocked();
  }

  xSemaphoreGive(g_i2cMutex);

  const float ax = accelVec.x();
  const float ay = accelVec.y();
  const float az = accelVec.z();
  const float accG = sqrtf(ax * ax + ay * ay + az * az) / kGravityMs2;

  const float lx = linVec.x();
  const float ly = linVec.y();
  const float lz = linVec.z();
  const float linAccG = sqrtf(lx * lx + ly * ly + lz * lz) / kGravityMs2;

  const float rawQNorm = sqrtf(static_cast<float>(quat.w() * quat.w() + quat.x() * quat.x() +
                                                  quat.y() * quat.y() + quat.z() * quat.z()));

  // Deteksi I2C hang / BNO055 mengeluarkan data nol terus-menerus -> picu auto-recovery
  if (accG < 0.05f && rawQNorm < 0.01f) {
    if (_zeroFrameCount < 250U) _zeroFrameCount++;
    if (_zeroFrameCount >= kMaxZeroFramesBeforeReinit) {
      _ready = false;
      _sample.sensor_ok = false;
      _zeroFrameCount = 0;
      _lastReinitAttemptMs = nowMs;
      Serial.println("[BNO055] WARN: Zero/frozen I2C stream detected — scheduling auto-reinit.");
    }
    return ev;
  }
  _zeroFrameCount = 0;

  _sample.sensor_ok = true;
  _sample.acc_g = accG;
  _sample.linear_acc_g = linAccG;
  if (accG > _sample.peak_acc_g) _sample.peak_acc_g = accG;
  if (linAccG > _sample.peak_linear_acc_g) _sample.peak_linear_acc_g = linAccG;

  applyTareAndComputeEuler(static_cast<float>(quat.w()), static_cast<float>(quat.x()),
                           static_cast<float>(quat.y()), static_cast<float>(quat.z()));

  ev.sampled = true;

  // Jika Mode Uji aktif atau grace period boot, jangan latch deteksi jatuh
  if (!allowFallTrigger) {
    _impactLatched = false;
    _tiltSustainedStartMs = 0;
    _stillnessStartMs = 0;
    return ev;
  }

  // 1. Deteksi lonjakan benturan melebihi threshold dinamis
  if (accG > cfg.acc_threshold_g) {
    if (nowMs - _lastSpikeNotifyMs >= kSpikeNotifyCooldownMs) {
      _lastSpikeNotifyMs = nowMs;
      ev.impact_spike = true;
    }

    if (!_impactLatched) {
      _impactLatched = true;
      _impactLatchedMs = nowMs;
      _latchedPeakAccG = accG;
      _tiltSustainedStartMs = 0;
      _stillnessStartMs = 0;
    } else {
      _impactLatchedMs = nowMs;
      if (accG > _latchedPeakAccG) _latchedPeakAccG = accG;
      _stillnessStartMs = 0;  // Masih bergerak keras -> reset timer stillness
    }
  }

  // 2. Deteksi jatuh lokal cerdas: benturan + sudut rebah > threshold + diam singkat 0.8 dtk
  //    (memangkas false alarm duduk cepat / membungkuk sambil tetap responsif <1 detik)
  if (_impactLatched) {
    if (nowMs - _impactLatchedMs > kImpactWindowMs) {
      _impactLatched = false;
      _tiltSustainedStartMs = 0;
      _stillnessStartMs = 0;
    } else if (_sample.tilt_deg > cfg.tilt_threshold_deg) {
      if (_tiltSustainedStartMs == 0) {
        _tiltSustainedStartMs = nowMs;
      }
      if (linAccG <= kStillLinearAccMaxG) {
        if (_stillnessStartMs == 0) {
          _stillnessStartMs = nowMs;
        }
      } else {
        _stillnessStartMs = 0;
      }

      if ((nowMs - _tiltSustainedStartMs >= kTiltSustainMs) &&
          (_stillnessStartMs != 0) &&
          (nowMs - _stillnessStartMs >= kPostImpactStillMs)) {
        ev.fall_detected = true;
        ev.impact_peak_g = _latchedPeakAccG;
        ev.impact_tilt_deg = _sample.tilt_deg;
        _impactLatched = false;
        _tiltSustainedStartMs = 0;
        _stillnessStartMs = 0;
      }
    } else {
      _tiltSustainedStartMs = 0;
      _stillnessStartMs = 0;
    }
  }

  return ev;
}

BnoSample SensorBno::getSample() const {
  return _sample;
}

BnoSample SensorBno::consumeUplinkSnapshot() {
  BnoSample snap = _sample;
  _sample.peak_acc_g = _sample.acc_g;
  _sample.peak_linear_acc_g = _sample.linear_acc_g;
  return snap;
}

void SensorBno::resetFallLatch() {
  _impactLatched = false;
  _impactLatchedMs = 0;
  _latchedPeakAccG = 1.0f;
  _tiltSustainedStartMs = 0;
  _stillnessStartMs = 0;
}
