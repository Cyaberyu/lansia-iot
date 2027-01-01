import type {
  AiFeatureVector,
  DeviceConfig,
  LiveTelemetry,
  TelemetryBufferSlot,
} from '../types/telemetry';
import { computeTiltAngleDeg, roundTo } from '../utils/math';

export const AI_FEATURE_KEYS: ReadonlyArray<keyof AiFeatureVector> = [
  'peak_acc_g',
  'max_linear_acc_g',
  'max_tilt_deg',
  'delta_pitch_deg',
  'delta_roll_deg',
  'post_impact_stillness_s',
];

export const AI_FEATURE_META: ReadonlyArray<{
  key: keyof AiFeatureVector;
  label: string;
  unit: string;
  scaleMax: number;
  decimals: number;
}> = [
  {
    key: 'peak_acc_g',
    label: 'Peak Resultant Acc',
    unit: 'g',
    scaleMax: 5.0,
    decimals: 2,
  },
  {
    key: 'max_linear_acc_g',
    label: 'Max Linear Acc',
    unit: 'g',
    scaleMax: 4.0,
    decimals: 2,
  },
  {
    key: 'max_tilt_deg',
    label: 'Max Body Tilt',
    unit: '°',
    scaleMax: 90.0,
    decimals: 1,
  },
  {
    key: 'delta_pitch_deg',
    label: 'Delta Pitch (Window)',
    unit: '°',
    scaleMax: 90.0,
    decimals: 1,
  },
  {
    key: 'delta_roll_deg',
    label: 'Delta Roll (Window)',
    unit: '°',
    scaleMax: 90.0,
    decimals: 1,
  },
  {
    key: 'post_impact_stillness_s',
    label: 'Post-Impact Stillness',
    unit: 's',
    scaleMax: 8.0,
    decimals: 1,
  },
];

/** Default physical domain scale divisors used to normalize inputs into [0, ~1.2] */
export const DEFAULT_FEATURE_SCALES: [
  number,
  number,
  number,
  number,
  number,
  number,
] = [5.0, 4.0, 90.0, 90.0, 90.0, 8.0];

export function featureVectorToArray(
  features: AiFeatureVector,
): [number, number, number, number, number, number] {
  return [
    features.peak_acc_g,
    features.max_linear_acc_g,
    features.max_tilt_deg,
    features.delta_pitch_deg,
    features.delta_roll_deg,
    features.post_impact_stillness_s,
  ];
}

export function normalizeFeatureArray(
  raw: readonly number[],
  scales: readonly number[] = DEFAULT_FEATURE_SCALES,
): number[] {
  return raw.map((val, idx) => {
    const divisor = scales[idx] || 1;
    return val / divisor;
  });
}

/**
 * Extract 6 BNO055 window features from the current packet and recent sliding buffer.
 * Uses up to the last 10 valid samples (~10s window at 1 Hz) while stopping across offline null gaps
 * so old pre-disconnect spikes do not contaminate post-reconnect windows.
 */
export function extractBno055WindowFeatures(
  live: LiveTelemetry,
  buffer: TelemetryBufferSlot[],
  config: Pick<DeviceConfig, 'acc_threshold_g' | 'tilt_threshold_deg' | 'countdown_sec'>,
): AiFeatureVector {
  // Collect contiguous valid samples from the tail of the sliding buffer (up to 10 slots)
  const contiguousTail: LiveTelemetry[] = [];
  const sliceStart = Math.max(0, buffer.length - 10);
  for (let i = buffer.length - 1; i >= sliceStart; i -= 1) {
    const slot = buffer[i];
    if (!slot || slot.sample === null) {
      break;
    }
    contiguousTail.unshift(slot.sample);
  }

  if (
    contiguousTail.length === 0 ||
    contiguousTail[contiguousTail.length - 1]?.seq !== live.seq
  ) {
    contiguousTail.push(live);
  }

  const windowSamples = contiguousTail.slice(-10);

  let peakAcc = live.acc_g;
  let maxLinAcc = live.linear_acc_g;
  let maxTilt = computeTiltAngleDeg(live.pitch, live.roll);
  let minPitch = live.pitch;
  let maxPitch = live.pitch;
  let minRoll = live.roll;
  let maxRoll = live.roll;

  let peakImpactIndex = -1;

  windowSamples.forEach((sample, idx) => {
    if (sample.acc_g > peakAcc) peakAcc = sample.acc_g;
    if (sample.linear_acc_g > maxLinAcc) maxLinAcc = sample.linear_acc_g;

    const tilt = computeTiltAngleDeg(sample.pitch, sample.roll);
    if (tilt > maxTilt) maxTilt = tilt;

    if (sample.pitch < minPitch) minPitch = sample.pitch;
    if (sample.pitch > maxPitch) maxPitch = sample.pitch;
    if (sample.roll < minRoll) minRoll = sample.roll;
    if (sample.roll > maxRoll) maxRoll = sample.roll;

    if (sample.acc_g >= config.acc_threshold_g) {
      peakImpactIndex = idx;
    }
  });

  const currentTilt = computeTiltAngleDeg(live.pitch, live.roll);
  const deltaPitch =
    windowSamples.length > 1
      ? Math.max(maxPitch - minPitch, Math.abs(live.pitch - 4.0) * 0.85)
      : Math.abs(live.pitch);
  const deltaRoll =
    windowSamples.length > 1
      ? Math.max(maxRoll - minRoll, Math.abs(live.roll) * 0.85)
      : Math.abs(live.roll);

  // Compute post-impact stillness duration (seconds)
  let stillnessSec = 0;

  if (
    live.device_state === 'PRE_ALARM_15S' ||
    live.device_state === 'FALL_ALERT'
  ) {
    const elapsedCountdown = Math.max(0, config.countdown_sec - live.countdown_rem_s);
    stillnessSec = Math.max(2.1, Math.min(8.0, elapsedCountdown + 1.8));
  } else if (peakImpactIndex >= 0 && currentTilt >= config.tilt_threshold_deg * 0.85) {
    // Count low-motion samples after impact while body remains prone/tilted
    let stillFrames = 0;
    for (let i = peakImpactIndex; i < windowSamples.length; i += 1) {
      const s = windowSamples[i];
      if (!s) continue;
      const t = computeTiltAngleDeg(s.pitch, s.roll);
      if (t >= config.tilt_threshold_deg * 0.8 && Math.abs(s.acc_g - 1.0) <= 0.35) {
        stillFrames += 1;
      }
    }
    stillnessSec = Math.max(1.6, stillFrames * 1.0);
  } else if (peakImpactIndex >= 0) {
    // Momentary impact followed by upright recovery -> brief stillness (< 0.8s)
    stillnessSec = currentTilt < 45 ? 0.3 : 0.9;
  } else if (
    currentTilt >= config.tilt_threshold_deg &&
    Math.abs(live.acc_g - 1.0) <= 0.25
  ) {
    // Manual slider test: high tilt + high acc or resting prone
    stillnessSec = live.acc_g >= config.acc_threshold_g ? 2.4 : 1.5;
  }

  // If current live packet itself is an active fall impact + prone tilt, reflect immediate fall signature
  if (
    live.acc_g >= config.acc_threshold_g &&
    currentTilt >= config.tilt_threshold_deg &&
    stillnessSec < 1.8
  ) {
    stillnessSec = 2.0;
  }

  return {
    peak_acc_g: roundTo(peakAcc, 2),
    max_linear_acc_g: roundTo(maxLinAcc, 2),
    max_tilt_deg: roundTo(maxTilt, 1),
    delta_pitch_deg: roundTo(Math.min(180, deltaPitch), 1),
    delta_roll_deg: roundTo(Math.min(180, deltaRoll), 1),
    post_impact_stillness_s: roundTo(Math.min(8.0, stillnessSec), 1),
  };
}
