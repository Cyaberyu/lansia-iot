#ifndef SENSOR_BNO_H
#define SENSOR_BNO_H

#include <Arduino.h>
#include "types.h"

struct BnoPollEvents {
  bool sampled;          // True jika sampel 50 Hz baru berhasil diambil
  bool impact_spike;     // True jika acc_g > acc_threshold_g (picu kirim instan /live)
  bool fall_detected;    // True jika fallback lokal ESP32 mendeteksi jatuh (impact + tilt)
  float impact_peak_g;   // Nilai puncak acc_g saat jatuh terdeteksi
  float impact_tilt_deg; // Sudut rebah saat jatuh terdeteksi
};

class SensorBno {
 public:
  SensorBno();

  // Inisialisasi BNO055 (0x29 fallback 0x28) + muat q_tare & 22-byte offset dari NVS
  bool begin();

  // Panggil non-blocking di loop utama; internal sampling tiap 20 ms (50 Hz)
  BnoPollEvents update(uint32_t nowMs, const ThresholdConfig& cfg, bool allowFallTrigger);

  // Kalibrasi otomatis 1-klik: jadikan posisi saat ini sebagai tegak/berdiri (0 deg)
  // sekaligus simpan q_tare & offset BNO055 ke NVS ("lansia_bno")
  bool calibratePostureNow();

  // Hapus kalibrasi q_tare & offset di NVS (kembali ke orientasi mentah sensor)
  void resetCalibration();

  bool isTareActive() const { return _tareActive; }
  bool hasSavedOffsets() const { return _offsetsSaved; }

  // Ambil snapshot terbaru (sudah dikompensasi q_tare -> 3D Digital Twin langsung tegak)
  BnoSample getSample() const;

  // Ambil snapshot dengan peak_acc_g lalu reset peak jendela untuk periode uplink berikutnya
  BnoSample consumeUplinkSnapshot();

  // Reset latch deteksi jatuh lokal (dipanggil saat ACK_RESET_ALERT / CANCELLED / Kalibrasi)
  void resetFallLatch();

  bool isReady() const { return _ready; }
  uint8_t getAddress() const { return _addr; }

 private:
  bool probeAddress(uint8_t addr);
  void readCalibrationLocked();
  void loadCalibrationFromNvs();
  void applyOffsetsLocked();
  void applyTareAndComputeEuler(float rawW, float rawX, float rawY, float rawZ);

  bool _ready;
  uint8_t _addr;
  uint32_t _lastSampleMs;
  uint32_t _lastCalibMs;
  uint32_t _lastReinitAttemptMs;

  // Quaternion Zero/Tare posisi berdiri normal (q_rel = q_tare * q_raw)
  bool _tareActive;
  bool _offsetsSaved;
  float _tareW, _tareX, _tareY, _tareZ;
  float _rawQw, _rawQx, _rawQy, _rawQz;
  uint8_t _savedOffsetBytes[22];

  // State fallback detektor jatuh lokal (benturan + rebah + stillness pasca-benturan)
  bool _impactLatched;
  uint32_t _impactLatchedMs;
  float _latchedPeakAccG;
  uint32_t _tiltSustainedStartMs;
  uint32_t _stillnessStartMs;
  uint32_t _lastSpikeNotifyMs;
  uint8_t _zeroFrameCount;

  BnoSample _sample;
};

extern SensorBno g_sensorBno;

#endif  // SENSOR_BNO_H
