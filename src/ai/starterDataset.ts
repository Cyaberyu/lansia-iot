import type { AiFeatureVector } from '../types/telemetry';
import { roundTo } from '../utils/math';
import { buildCsvContent } from '../utils/exportFile';
import { AI_FEATURE_KEYS } from './featureExtractor';

export type MlpClassLabel = 'NORMAL' | 'FALSE_ALARM' | 'FALL';

export const MLP_CLASSES: ReadonlyArray<MlpClassLabel> = [
  'NORMAL',
  'FALSE_ALARM',
  'FALL',
];

export interface TrainingSample {
  id: string;
  label: MlpClassLabel;
  source: 'STARTER' | 'LIVE_CAPTURE' | 'IMPORTED';
  captured_at_ms: number;
  features: AiFeatureVector;
}

/** Deterministic PRNG (Mulberry32) so the 90-sample starter dataset is reproducible & calibrated */
function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randRange(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min);
}

/**
 * Generate 90 balanced, physically calibrated BNO055 samples:
 * - 30 NORMAL (berjalan santai, berdiri, duduk perlahan)
 * - 30 FALSE_ALARM (duduk cepat ke kursi, membungkuk ambil barang, guncangan tangan lalu kembali tegak)
 * - 30 FALL (jatuh ke depan, samping, belakang diikuti posisi rebah >60° dan diam pasca-impak)
 */
export function createCalibratedStarterDataset(): TrainingSample[] {
  const rng = createSeededRng(20260515);
  const baseTs = 1765000000000;
  const samples: TrainingSample[] = [];

  // 1. 30 NORMAL samples
  for (let i = 0; i < 30; i += 1) {
    const peakAcc = roundTo(randRange(rng, 0.98, 1.42), 2);
    const maxLinAcc = roundTo(
      Math.max(0.03, peakAcc - 1.0 + randRange(rng, -0.04, 0.08)),
      2,
    );
    const maxTilt = roundTo(randRange(rng, 3.2, 24.5), 1);
    const deltaPitch = roundTo(randRange(rng, 1.4, Math.min(20.0, maxTilt + 3)), 1);
    const deltaRoll = roundTo(randRange(rng, 1.0, 15.5), 1);
    const stillness = roundTo(rng() < 0.7 ? 0.0 : randRange(rng, 0.1, 0.3), 1);

    samples.push({
      id: `starter_norm_${String(i + 1).padStart(2, '0')}`,
      label: 'NORMAL',
      source: 'STARTER',
      captured_at_ms: baseTs + i * 1000,
      features: {
        peak_acc_g: peakAcc,
        max_linear_acc_g: maxLinAcc,
        max_tilt_deg: maxTilt,
        delta_pitch_deg: deltaPitch,
        delta_roll_deg: deltaRoll,
        post_impact_stillness_s: stillness,
      },
    });
  }

  // 2. 30 FALSE_ALARM samples (high impact >2.3g, moderate tilt <48°, quick recovery / brief stillness)
  for (let i = 0; i < 30; i += 1) {
    const peakAcc = roundTo(randRange(rng, 2.35, 3.35), 2);
    const maxLinAcc = roundTo(
      Math.max(1.25, peakAcc - 1.0 + randRange(rng, -0.1, 0.12)),
      2,
    );
    const maxTilt = roundTo(randRange(rng, 18.0, 47.5), 1);
    const deltaPitch = roundTo(randRange(rng, 16.0, 44.0), 1);
    const deltaRoll = roundTo(randRange(rng, 6.0, 29.0), 1);
    const stillness = roundTo(randRange(rng, 0.1, 0.8), 1);

    samples.push({
      id: `starter_fa_${String(i + 1).padStart(2, '0')}`,
      label: 'FALSE_ALARM',
      source: 'STARTER',
      captured_at_ms: baseTs + (30 + i) * 1000,
      features: {
        peak_acc_g: peakAcc,
        max_linear_acc_g: maxLinAcc,
        max_tilt_deg: maxTilt,
        delta_pitch_deg: deltaPitch,
        delta_roll_deg: deltaRoll,
        post_impact_stillness_s: stillness,
      },
    });
  }

  // 3. 30 FALL samples (impact >2.65g, prone body tilt 61°..88°, post-impact stillness 1.7..6.4s)
  for (let i = 0; i < 30; i += 1) {
    const isLateralFall = i % 3 === 1;
    const peakAcc = roundTo(randRange(rng, 2.68, 4.45), 2);
    const maxLinAcc = roundTo(
      Math.max(1.65, peakAcc - 1.0 + randRange(rng, -0.08, 0.15)),
      2,
    );
    const maxTilt = roundTo(randRange(rng, 61.5, 87.5), 1);
    const deltaPitch = roundTo(
      isLateralFall ? randRange(rng, 22.0, 52.0) : randRange(rng, 54.0, 84.0),
      1,
    );
    const deltaRoll = roundTo(
      isLateralFall ? randRange(rng, 52.0, 82.0) : randRange(rng, 12.0, 38.0),
      1,
    );
    const stillness = roundTo(randRange(rng, 1.7, 6.4), 1);

    samples.push({
      id: `starter_fall_${String(i + 1).padStart(2, '0')}`,
      label: 'FALL',
      source: 'STARTER',
      captured_at_ms: baseTs + (60 + i) * 1000,
      features: {
        peak_acc_g: peakAcc,
        max_linear_acc_g: maxLinAcc,
        max_tilt_deg: maxTilt,
        delta_pitch_deg: deltaPitch,
        delta_roll_deg: deltaRoll,
        post_impact_stillness_s: stillness,
      },
    });
  }

  return samples;
}

export function serializeDatasetToCsv(samples: TrainingSample[]): string {
  const headers = ['id', 'label', ...AI_FEATURE_KEYS, 'source', 'captured_at_ms'];
  const rows = samples.map((s) => [
    s.id,
    s.label,
    s.features.peak_acc_g,
    s.features.max_linear_acc_g,
    s.features.max_tilt_deg,
    s.features.delta_pitch_deg,
    s.features.delta_roll_deg,
    s.features.post_impact_stillness_s,
    s.source,
    s.captured_at_ms,
  ]);
  return buildCsvContent(headers, rows);
}

export function serializeDatasetToJson(samples: TrainingSample[]): string {
  return JSON.stringify(
    {
      schema: 'lansia-iot-bno055-dataset-v1',
      exported_at_ms: Date.now(),
      count: samples.length,
      samples,
    },
    null,
    2,
  );
}

function isValidMlpLabel(val: string): val is MlpClassLabel {
  return val === 'NORMAL' || val === 'FALSE_ALARM' || val === 'FALL';
}

function parseFiniteInRange(val: unknown, min: number, max: number): number | null {
  const num = typeof val === 'number' ? val : Number.parseFloat(String(val));
  if (!Number.isFinite(num)) return null;
  return Math.min(max, Math.max(min, num));
}

export function parseDatasetFromJson(text: string): TrainingSample[] {
  const parsed: unknown = JSON.parse(text);
  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as { samples?: unknown[] }).samples)
      ? (parsed as { samples: unknown[] }).samples
      : [];

  if (rawList.length === 0) {
    throw new Error('File JSON tidak berisi array sampel yang valid.');
  }

  const results: TrainingSample[] = [];
  rawList.forEach((item, idx) => {
    if (typeof item !== 'object' || item === null) return;
    const rec = item as Record<string, unknown>;
    const rawLabel = String(rec.label ?? '').trim().toUpperCase();
    if (!isValidMlpLabel(rawLabel)) return;

    const featSource =
      typeof rec.features === 'object' && rec.features !== null
        ? (rec.features as Record<string, unknown>)
        : rec;

    const peak_acc_g = parseFiniteInRange(featSource.peak_acc_g, 0, 12);
    const max_linear_acc_g = parseFiniteInRange(featSource.max_linear_acc_g, 0, 12);
    const max_tilt_deg = parseFiniteInRange(featSource.max_tilt_deg, 0, 180);
    const delta_pitch_deg = parseFiniteInRange(featSource.delta_pitch_deg, 0, 180);
    const delta_roll_deg = parseFiniteInRange(featSource.delta_roll_deg, 0, 180);
    const post_impact_stillness_s = parseFiniteInRange(
      featSource.post_impact_stillness_s,
      0,
      30,
    );

    if (
      peak_acc_g === null ||
      max_linear_acc_g === null ||
      max_tilt_deg === null ||
      delta_pitch_deg === null ||
      delta_roll_deg === null ||
      post_impact_stillness_s === null
    ) {
      return;
    }

    results.push({
      id:
        typeof rec.id === 'string' && rec.id.trim().length > 0
          ? rec.id.trim()
          : `import_${Date.now()}_${idx + 1}`,
      label: rawLabel,
      source: 'IMPORTED',
      captured_at_ms:
        typeof rec.captured_at_ms === 'number' && Number.isFinite(rec.captured_at_ms)
          ? rec.captured_at_ms
          : Date.now(),
      features: {
        peak_acc_g: roundTo(peak_acc_g, 2),
        max_linear_acc_g: roundTo(max_linear_acc_g, 2),
        max_tilt_deg: roundTo(max_tilt_deg, 1),
        delta_pitch_deg: roundTo(delta_pitch_deg, 1),
        delta_roll_deg: roundTo(delta_roll_deg, 1),
        post_impact_stillness_s: roundTo(post_impact_stillness_s, 1),
      },
    });
  });

  if (results.length === 0) {
    throw new Error(
      'Tidak ditemukan sampel valid dengan label NORMAL/FALSE_ALARM/FALL dan 6 fitur BNO055.',
    );
  }

  return results;
}

export function parseDatasetFromCsv(text: string): TrainingSample[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error('File CSV harus memiliki baris header dan minimal 1 baris data.');
  }

  const headerCols = (lines[0] ?? '')
    .split(',')
    .map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());

  const colIdx = (name: string) => headerCols.indexOf(name);
  const labelIdx = colIdx('label');
  const fIndices = AI_FEATURE_KEYS.map((k) => colIdx(k));

  if (labelIdx === -1 || fIndices.some((i) => i === -1)) {
    throw new Error(
      `Header CSV wajib memuat kolom: label, ${AI_FEATURE_KEYS.join(', ')}`,
    );
  }

  const idIdx = colIdx('id');
  const results: TrainingSample[] = [];

  for (let row = 1; row < lines.length; row += 1) {
    const line = lines[row];
    if (!line) continue;
    const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const rawLabel = (cols[labelIdx] ?? '').toUpperCase();
    if (!isValidMlpLabel(rawLabel)) continue;

    const peak_acc_g = parseFiniteInRange(cols[fIndices[0] ?? -1], 0, 12);
    const max_linear_acc_g = parseFiniteInRange(cols[fIndices[1] ?? -1], 0, 12);
    const max_tilt_deg = parseFiniteInRange(cols[fIndices[2] ?? -1], 0, 180);
    const delta_pitch_deg = parseFiniteInRange(cols[fIndices[3] ?? -1], 0, 180);
    const delta_roll_deg = parseFiniteInRange(cols[fIndices[4] ?? -1], 0, 180);
    const post_impact_stillness_s = parseFiniteInRange(
      cols[fIndices[5] ?? -1],
      0,
      30,
    );

    if (
      peak_acc_g === null ||
      max_linear_acc_g === null ||
      max_tilt_deg === null ||
      delta_pitch_deg === null ||
      delta_roll_deg === null ||
      post_impact_stillness_s === null
    ) {
      continue;
    }

    const rawId = idIdx >= 0 ? cols[idIdx] : undefined;
    results.push({
      id: rawId && rawId.length > 0 ? rawId : `csv_${Date.now()}_${row}`,
      label: rawLabel,
      source: 'IMPORTED',
      captured_at_ms: Date.now(),
      features: {
        peak_acc_g: roundTo(peak_acc_g, 2),
        max_linear_acc_g: roundTo(max_linear_acc_g, 2),
        max_tilt_deg: roundTo(max_tilt_deg, 1),
        delta_pitch_deg: roundTo(delta_pitch_deg, 1),
        delta_roll_deg: roundTo(delta_roll_deg, 1),
        post_impact_stillness_s: roundTo(post_impact_stillness_s, 1),
      },
    });
  }

  if (results.length === 0) {
    throw new Error('Tidak ada baris data CSV yang valid untuk dilatih.');
  }

  return results;
}
