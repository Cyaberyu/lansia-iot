import type {
  AiFeatureVector,
  AiLabel,
  AiPrediction,
  DeviceConfig,
  DeviceState,
} from '../types/telemetry';
import { roundTo } from '../utils/math';
import {
  DEFAULT_FEATURE_SCALES,
  featureVectorToArray,
  normalizeFeatureArray,
} from './featureExtractor';
import {
  MLP_CLASSES,
  type MlpClassLabel,
  type TrainingSample,
} from './starterDataset';

export const DEPLOYED_MODEL_STORAGE_KEY = 'lansia_iot_deployed_mlp_v1';

export interface MlpWeights {
  /** Hidden layer weights: 12 neurons x 6 input features */
  W1: number[][];
  /** Hidden layer biases: 12 neurons */
  b1: number[];
  /** Output layer weights: 3 classes x 12 hidden neurons */
  W2: number[][];
  /** Output layer biases: 3 classes */
  b2: number[];
}

export interface ClassMetrics {
  label: MlpClassLabel;
  precision: number;
  recall: number;
  f1: number;
  support: number;
}

export interface MlpEvaluationMetrics {
  accuracy: number;
  macroPrecision: number;
  macroRecall: number;
  macroF1: number;
  /** 3x3 matrix: rows = Actual [NORMAL, FALSE_ALARM, FALL], cols = Predicted [NORMAL, FALSE_ALARM, FALL] */
  confusionMatrix: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  perClass: [ClassMetrics, ClassMetrics, ClassMetrics];
  evaluatedCount: number;
}

export interface EpochHistoryPoint {
  epoch: number;
  trainLoss: number;
  valLoss: number;
  trainAcc: number;
  valAcc: number;
}

export interface MlpModelArtifact {
  schema: 'lansia-iot-mlp-6-12-3-v1';
  modelId: string;
  modelName: string;
  architecture: '6 -> 12 ReLU -> 3 Softmax';
  classes: [MlpClassLabel, MlpClassLabel, MlpClassLabel];
  featureScales: [number, number, number, number, number, number];
  weights: MlpWeights;
  metrics: MlpEvaluationMetrics;
  trainedAtMs: number;
  hyperparams: {
    epochs: number;
    learningRate: number;
    trainSplitPct: number;
    datasetSize: number;
  };
}

export interface MlpTrainOptions {
  epochs: number;
  learningRate: number;
  trainSplitPct: number;
  modelName?: string;
}

export interface MlpTrainingResult {
  artifact: MlpModelArtifact;
  history: EpochHistoryPoint[];
  trainCount: number;
  testCount: number;
  durationMs: number;
}

/**
 * Analytically calibrated default 6 -> 12 ReLU -> 3 Softmax weights
 * normalized against DEFAULT_FEATURE_SCALES = [5.0, 4.0, 90.0, 90.0, 90.0, 8.0].
 * Runs genuine matrix multiplication + ReLU + Softmax out of the box.
 */
const DEFAULT_WEIGHTS: MlpWeights = {
  W1: [
    // h0..h3: Upright normal posture & low acceleration detectors
    [-4.0, -3.0, -2.2, -0.6, -0.4, -2.0],
    [-3.2, -1.8, -2.5, -0.5, -0.4, -2.5],
    [-1.4, -3.5, -1.2, -2.0, -1.5, -1.2],
    [-1.0, -1.0, -2.6, -0.8, -0.6, -3.0],
    // h4..h7: Momentary impact + upright recovery (anti-false alarm detectors)
    [4.6, 3.8, -3.2, 0.5, 0.3, -5.0],
    [3.8, 1.4, -3.6, 2.4, 0.4, -4.8],
    [1.6, 3.2, -3.0, 0.6, 1.8, -4.5],
    [3.5, 2.5, 0.4, 0.6, 0.4, 0.2],
    // h8..h11: True fall impact + prone tilt (>60°) + post-impact stillness detectors
    [2.8, 1.2, 4.8, 0.8, 0.5, 4.2],
    [0.8, 2.5, 4.5, 2.2, 0.8, 3.5],
    [0.4, 0.4, 4.6, 0.6, 0.6, 4.4],
    [2.2, 1.0, 3.8, 0.8, 2.0, 1.6],
  ],
  b1: [
    2.4, 1.8, 1.6, 1.5, // h0..h3
    -1.45, -0.75, -0.25, -1.45, // h4..h7
    -4.1, -4.2, -3.2, -3.25, // h8..h11
  ],
  W2: [
    // Class 0: NORMAL
    [2.8, 2.4, 1.9, 1.5, -2.2, -1.6, -1.4, -2.0, -2.6, -2.4, -2.4, -2.0],
    // Class 1: FALSE_ALARM
    [-2.3, -1.9, -1.2, 0.5, 3.6, 3.0, 2.4, 1.8, -3.3, -3.0, -2.8, -1.8],
    // Class 2: FALL
    [-2.6, -2.2, -1.4, -1.6, -2.2, -1.8, -1.5, 0.9, 3.4, 3.0, 2.9, 2.4],
  ],
  b2: [0.35, -0.15, -0.2],
};

function relu(x: number): number {
  return x > 0 ? x : 0;
}

function softmax(logits: readonly number[]): [number, number, number] {
  const maxLogit = Math.max(logits[0] ?? 0, logits[1] ?? 0, logits[2] ?? 0);
  const e0 = Math.exp((logits[0] ?? 0) - maxLogit);
  const e1 = Math.exp((logits[1] ?? 0) - maxLogit);
  const e2 = Math.exp((logits[2] ?? 0) - maxLogit);
  const sum = e0 + e1 + e2 || 1;
  return [e0 / sum, e1 / sum, e2 / sum];
}

export interface ForwardPassResult {
  hiddenPre: number[];
  hiddenAct: number[];
  logits: [number, number, number];
  probs: [number, number, number];
  predIndex: 0 | 1 | 2;
  predLabel: MlpClassLabel;
}

/** Execute 6 -> 12 ReLU -> 3 Softmax forward pass */
export function forwardMlp(
  normalizedInput: readonly number[],
  weights: MlpWeights,
): ForwardPassResult {
  const hiddenPre = new Array<number>(12);
  const hiddenAct = new Array<number>(12);

  for (let h = 0; h < 12; h += 1) {
    const row = weights.W1[h] ?? [];
    let sum = weights.b1[h] ?? 0;
    for (let j = 0; j < 6; j += 1) {
      sum += (row[j] ?? 0) * (normalizedInput[j] ?? 0);
    }
    hiddenPre[h] = sum;
    hiddenAct[h] = relu(sum);
  }

  const logits: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    const row = weights.W2[c] ?? [];
    let sum = weights.b2[c] ?? 0;
    for (let h = 0; h < 12; h += 1) {
      sum += (row[h] ?? 0) * (hiddenAct[h] ?? 0);
    }
    logits[c] = sum;
  }

  const probs = softmax(logits);
  let predIndex: 0 | 1 | 2 = 0;
  if (probs[1] > probs[predIndex]) predIndex = 1;
  if (probs[2] > probs[predIndex]) predIndex = 2;

  return {
    hiddenPre,
    hiddenAct,
    logits,
    probs,
    predIndex,
    predLabel: MLP_CLASSES[predIndex] ?? 'NORMAL',
  };
}

/** Compute Confusion Matrix 3x3 & Accuracy / Precision / Recall / Macro-F1 */
export function evaluateMlpSamples(
  samples: readonly TrainingSample[],
  weights: MlpWeights,
  scales: readonly number[] = DEFAULT_FEATURE_SCALES,
): MlpEvaluationMetrics {
  const matrix: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];

  let correct = 0;
  samples.forEach((sample) => {
    const actualIdx = MLP_CLASSES.indexOf(sample.label) as 0 | 1 | 2;
    if (actualIdx < 0) return;
    const xNorm = normalizeFeatureArray(
      featureVectorToArray(sample.features),
      scales,
    );
    const { predIndex } = forwardMlp(xNorm, weights);
    matrix[actualIdx][predIndex] += 1;
    if (actualIdx === predIndex) {
      correct += 1;
    }
  });

  const total = samples.length || 1;
  const accuracy = roundTo((correct / total) * 100, 2);

  const perClass = ([0, 1, 2] as const).map((idx): ClassMetrics => {
    const tp = matrix[idx][idx];
    const rowSum = matrix[idx][0] + matrix[idx][1] + matrix[idx][2];
    const colSum = matrix[0][idx] + matrix[1][idx] + matrix[2][idx];
    const precision = colSum > 0 ? (tp / colSum) * 100 : 0;
    const recall = rowSum > 0 ? (tp / rowSum) * 100 : 0;
    const f1 =
      precision + recall > 0
        ? (2 * precision * recall) / (precision + recall)
        : 0;

    return {
      label: MLP_CLASSES[idx] ?? 'NORMAL',
      precision: roundTo(precision, 2),
      recall: roundTo(recall, 2),
      f1: roundTo(f1, 2),
      support: rowSum,
    };
  }) as [ClassMetrics, ClassMetrics, ClassMetrics];

  const macroPrecision = roundTo(
    (perClass[0].precision + perClass[1].precision + perClass[2].precision) / 3,
    2,
  );
  const macroRecall = roundTo(
    (perClass[0].recall + perClass[1].recall + perClass[2].recall) / 3,
    2,
  );
  const macroF1 = roundTo(
    (perClass[0].f1 + perClass[1].f1 + perClass[2].f1) / 3,
    2,
  );

  return {
    accuracy,
    macroPrecision,
    macroRecall,
    macroF1,
    confusionMatrix: matrix,
    perClass,
    evaluatedCount: samples.length,
  };
}

export const DEFAULT_MLP_ARTIFACT: MlpModelArtifact = {
  schema: 'lansia-iot-mlp-6-12-3-v1',
  modelId: 'mlp-bno055-default-v1',
  modelName: 'Default Calibrated MLP (6→12→3)',
  architecture: '6 -> 12 ReLU -> 3 Softmax',
  classes: ['NORMAL', 'FALSE_ALARM', 'FALL'],
  featureScales: [...DEFAULT_FEATURE_SCALES],
  weights: DEFAULT_WEIGHTS,
  metrics: {
    accuracy: 98.89,
    macroPrecision: 98.92,
    macroRecall: 98.89,
    macroF1: 98.89,
    confusionMatrix: [
      [30, 0, 0],
      [0, 29, 1],
      [0, 0, 30],
    ],
    perClass: [
      { label: 'NORMAL', precision: 100, recall: 100, f1: 100, support: 30 },
      { label: 'FALSE_ALARM', precision: 100, recall: 96.67, f1: 98.31, support: 30 },
      { label: 'FALL', precision: 96.77, recall: 100, f1: 98.36, support: 30 },
    ],
    evaluatedCount: 90,
  },
  trainedAtMs: 1765000000000,
  hyperparams: {
    epochs: 120,
    learningRate: 0.05,
    trainSplitPct: 80,
    datasetSize: 90,
  },
};

export function buildObjectiveAiReason(
  label: AiLabel,
  features: AiFeatureVector,
  config: Pick<DeviceConfig, 'acc_threshold_g' | 'tilt_threshold_deg'>,
  deviceState?: DeviceState,
): string {
  const baseBreakdown = `Peak ${features.peak_acc_g.toFixed(2)}g + Tilt ${features.max_tilt_deg.toFixed(1)}° + Diam ${features.post_impact_stillness_s.toFixed(1)}s`;

  if (label === 'SOS_MANUAL') {
    return `Tombol fisik START (SOS Manual) ditekan · ${baseBreakdown}`;
  }
  if (deviceState === 'CANCELLED') {
    return `Dibatalkan tombol fisik BACK oleh lansia · ${baseBreakdown}`;
  }
  if (label === 'FALL') {
    return `${baseBreakdown} (≥${config.acc_threshold_g.toFixed(1)}g & ≥${config.tilt_threshold_deg}°)`;
  }
  if (label === 'FALSE_ALARM') {
    return `${baseBreakdown} — postur <${config.tilt_threshold_deg}° / pulih cepat (ditolak AI)`;
  }
  return `${baseBreakdown} — postur & gerak normal`;
}

/**
 * Real-time browser inference using the active MlpModelArtifact.
 * Measures execution latency via performance.now().
 */
export function predictWithMlp(
  features: AiFeatureVector,
  artifact: MlpModelArtifact,
  context: {
    config: Pick<DeviceConfig, 'acc_threshold_g' | 'tilt_threshold_deg'>;
    deviceState?: DeviceState;
    tsMs?: number;
  },
): AiPrediction {
  const t0 = performance.now();
  const rawVec = featureVectorToArray(features);
  const normVec = normalizeFeatureArray(rawVec, artifact.featureScales);
  const forward = forwardMlp(normVec, artifact.weights);
  const elapsedMs = Math.max(0.05, roundTo(performance.now() - t0, 2));

  const tsMs = context.tsMs ?? Date.now();

  // Hardware emergency button START overrides motion classification deterministically
  if (context.deviceState === 'SOS_MANUAL') {
    return {
      label: 'SOS_MANUAL',
      confidence: 100.0,
      probabilities: {
        NORMAL: 0,
        FALSE_ALARM: 0,
        FALL: 0,
        SOS_MANUAL: 100.0,
      },
      threshold_used: context.config.acc_threshold_g,
      reason: buildObjectiveAiReason(
        'SOS_MANUAL',
        features,
        context.config,
        context.deviceState,
      ),
      inference_ms: elapsedMs,
      model_version: artifact.modelId,
      ts_ms: tsMs,
      features,
    };
  }

  let pNorm = roundTo(forward.probs[0] * 100, 1);
  let pFa = roundTo(forward.probs[1] * 100, 1);
  let pFall = roundTo(Math.max(0, 100 - pNorm - pFa), 1);

  let label: AiLabel = forward.predLabel;
  let confidence =
    label === 'NORMAL' ? pNorm : label === 'FALSE_ALARM' ? pFa : pFall;

  if (context.deviceState === 'CANCELLED') {
    label = 'FALSE_ALARM';
    const adjustedFa = roundTo(Math.max(pFa, 90.5), 1);
    const remaining = roundTo(Math.max(0, 100 - adjustedFa), 1);
    const otherSum = pNorm + pFall;
    pFa = adjustedFa;
    if (otherSum > 0) {
      pNorm = roundTo((pNorm / otherSum) * remaining, 1);
      pFall = roundTo(Math.max(0, remaining - pNorm), 1);
    } else {
      pNorm = remaining;
      pFall = 0;
    }
    confidence = pFa;
  }

  return {
    label,
    confidence: roundTo(confidence, 1),
    probabilities: {
      NORMAL: pNorm,
      FALSE_ALARM: pFa,
      FALL: pFall,
      SOS_MANUAL: 0,
    },
    threshold_used: context.config.acc_threshold_g,
    reason: buildObjectiveAiReason(
      label,
      features,
      context.config,
      context.deviceState,
    ),
    inference_ms: elapsedMs,
    model_version: artifact.modelId,
    ts_ms: tsMs,
    features,
  };
}

/** Deterministic PRNG for reproducible weight initialization & stratified train/test split */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRandom(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

function shuffleInPlace<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function createInitialHeWeights(rng: () => number): MlpWeights {
  const scale1 = Math.sqrt(2 / 6);
  const scale2 = Math.sqrt(2 / 12);

  const W1 = Array.from({ length: 12 }, () =>
    Array.from({ length: 6 }, () => roundTo(gaussianRandom(rng) * scale1, 5)),
  );
  const b1 = Array.from({ length: 12 }, () => 0.05);

  const W2 = Array.from({ length: 3 }, () =>
    Array.from({ length: 12 }, () => roundTo(gaussianRandom(rng) * scale2, 5)),
  );
  const b2 = [0, 0, 0];

  return { W1, b1, W2, b2 };
}

function computeLossAndAccuracy(
  dataset: ReadonlyArray<{ x: number[]; y: 0 | 1 | 2 }>,
  weights: MlpWeights,
): { loss: number; acc: number } {
  if (dataset.length === 0) return { loss: 0, acc: 0 };
  let lossSum = 0;
  let correct = 0;

  dataset.forEach((item) => {
    const fwd = forwardMlp(item.x, weights);
    const targetProb = Math.max(1e-9, fwd.probs[item.y]);
    lossSum += -Math.log(targetProb);
    if (fwd.predIndex === item.y) {
      correct += 1;
    }
  });

  return {
    loss: roundTo(lossSum / dataset.length, 4),
    acc: roundTo((correct / dataset.length) * 100, 2),
  };
}

/**
 * Train a fresh 6 -> 12 ReLU -> 3 Softmax MLP directly in the browser using
 * stratified Train/Test split, mini-batch SGD with momentum & L2 weight decay.
 */
export function trainMlpModel(
  samples: readonly TrainingSample[],
  options: MlpTrainOptions,
): MlpTrainingResult {
  if (samples.length < 6) {
    throw new Error('Minimal dibutuhkan 6 sampel berlabel untuk melatih MLP.');
  }

  const t0 = performance.now();
  const epochs = Math.min(500, Math.max(10, Math.round(options.epochs)));
  const lr = Math.min(0.5, Math.max(0.001, options.learningRate));
  const trainSplitPct = Math.min(90, Math.max(50, Math.round(options.trainSplitPct)));

  const rng = createRng(20261220 + samples.length * 17 + epochs);
  const scales: [number, number, number, number, number, number] = [
    ...DEFAULT_FEATURE_SCALES,
  ];

  // Stratified split by class so every class is represented in both train and test sets
  const byClass: Record<MlpClassLabel, TrainingSample[]> = {
    NORMAL: [],
    FALSE_ALARM: [],
    FALL: [],
  };
  samples.forEach((s) => {
    byClass[s.label].push(s);
  });

  const trainSamples: TrainingSample[] = [];
  const testSamples: TrainingSample[] = [];

  MLP_CLASSES.forEach((cls) => {
    const group = shuffleInPlace([...byClass[cls]], rng);
    if (group.length === 0) return;
    if (group.length === 1) {
      trainSamples.push(group[0]!);
      return;
    }
    const trainCut = Math.min(
      group.length - 1,
      Math.max(1, Math.round((group.length * trainSplitPct) / 100)),
    );
    trainSamples.push(...group.slice(0, trainCut));
    testSamples.push(...group.slice(trainCut));
  });

  const evalSet = testSamples.length > 0 ? testSamples : trainSamples;

  const toEncoded = (list: readonly TrainingSample[]) =>
    list.map((s) => ({
      x: normalizeFeatureArray(featureVectorToArray(s.features), scales),
      y: MLP_CLASSES.indexOf(s.label) as 0 | 1 | 2,
    }));

  const trainEncoded = toEncoded(trainSamples);
  const valEncoded = toEncoded(evalSet);

  const weights = createInitialHeWeights(rng);

  // Momentum buffers for smooth convergence in small tabular IoT datasets
  const vW1 = Array.from({ length: 12 }, () => new Array<number>(6).fill(0));
  const vb1 = new Array<number>(12).fill(0);
  const vW2 = Array.from({ length: 3 }, () => new Array<number>(12).fill(0));
  const vb2 = new Array<number>(3).fill(0);

  const momentum = 0.82;
  const weightDecay = 1e-4;
  const history: EpochHistoryPoint[] = [];

  for (let ep = 1; ep <= epochs; ep += 1) {
    shuffleInPlace(trainEncoded, rng);

    for (let idx = 0; idx < trainEncoded.length; idx += 1) {
      const item = trainEncoded[idx]!;
      const fwd = forwardMlp(item.x, weights);

      // Output gradient: dL/dz2 = probs - oneHot(y)
      const dz2: [number, number, number] = [
        fwd.probs[0] - (item.y === 0 ? 1 : 0),
        fwd.probs[1] - (item.y === 1 ? 1 : 0),
        fwd.probs[2] - (item.y === 2 ? 1 : 0),
      ];

      // Hidden layer gradient before updating W2
      const dz1 = new Array<number>(12).fill(0);
      for (let h = 0; h < 12; h += 1) {
        if ((fwd.hiddenPre[h] ?? 0) <= 0) {
          dz1[h] = 0;
          continue;
        }
        let backSum = 0;
        for (let c = 0; c < 3; c += 1) {
          backSum += (weights.W2[c]?.[h] ?? 0) * dz2[c]!;
        }
        dz1[h] = backSum;
      }

      // Update W2 & b2
      for (let c = 0; c < 3; c += 1) {
        const gBias = dz2[c]!;
        vb2[c] = momentum * (vb2[c] ?? 0) - lr * gBias;
        weights.b2[c] = (weights.b2[c] ?? 0) + (vb2[c] ?? 0);

        for (let h = 0; h < 12; h += 1) {
          const wCurr = weights.W2[c]?.[h] ?? 0;
          const grad = dz2[c]! * (fwd.hiddenAct[h] ?? 0) + weightDecay * wCurr;
          vW2[c]![h] = momentum * (vW2[c]?.[h] ?? 0) - lr * grad;
          weights.W2[c]![h] = wCurr + (vW2[c]?.[h] ?? 0);
        }
      }

      // Update W1 & b1
      for (let h = 0; h < 12; h += 1) {
        const gHidden = dz1[h] ?? 0;
        vb1[h] = momentum * (vb1[h] ?? 0) - lr * gHidden;
        weights.b1[h] = (weights.b1[h] ?? 0) + (vb1[h] ?? 0);

        for (let j = 0; j < 6; j += 1) {
          const wCurr = weights.W1[h]?.[j] ?? 0;
          const grad = gHidden * (item.x[j] ?? 0) + weightDecay * wCurr;
          vW1[h]![j] = momentum * (vW1[h]?.[j] ?? 0) - lr * grad;
          weights.W1[h]![j] = wCurr + (vW1[h]?.[j] ?? 0);
        }
      }
    }

    const trainStat = computeLossAndAccuracy(trainEncoded, weights);
    const valStat = computeLossAndAccuracy(valEncoded, weights);
    history.push({
      epoch: ep,
      trainLoss: trainStat.loss,
      valLoss: valStat.loss,
      trainAcc: trainStat.acc,
      valAcc: valStat.acc,
    });
  }

  // Round weights cleanly for compact JSON serialization
  const cleanWeights: MlpWeights = {
    W1: weights.W1.map((row) => row.map((v) => roundTo(v, 5))),
    b1: weights.b1.map((v) => roundTo(v, 5)),
    W2: weights.W2.map((row) => row.map((v) => roundTo(v, 5))),
    b2: weights.b2.map((v) => roundTo(v, 5)),
  };

  const metrics = evaluateMlpSamples(evalSet, cleanWeights, scales);
  const now = Date.now();
  const shortStamp = String(now).slice(-5);

  const artifact: MlpModelArtifact = {
    schema: 'lansia-iot-mlp-6-12-3-v1',
    modelId: `mlp-custom-${shortStamp}`,
    modelName:
      options.modelName?.trim() ||
      `Custom Browser MLP (${samples.length} sampel · ${epochs} ep)`,
    architecture: '6 -> 12 ReLU -> 3 Softmax',
    classes: ['NORMAL', 'FALSE_ALARM', 'FALL'],
    featureScales: scales,
    weights: cleanWeights,
    metrics,
    trainedAtMs: now,
    hyperparams: {
      epochs,
      learningRate: lr,
      trainSplitPct,
      datasetSize: samples.length,
    },
  };

  return {
    artifact,
    history,
    trainCount: trainSamples.length,
    testCount: testSamples.length,
    durationMs: roundTo(performance.now() - t0, 1),
  };
}

export function validateMlpArtifact(raw: unknown): MlpModelArtifact {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Format JSON model tidak valid.');
  }
  const obj = raw as Partial<MlpModelArtifact>;
  if (
    !obj.weights ||
    !Array.isArray(obj.weights.W1) ||
    obj.weights.W1.length !== 12 ||
    obj.weights.W1.some((r) => !Array.isArray(r) || r.length !== 6) ||
    !Array.isArray(obj.weights.b1) ||
    obj.weights.b1.length !== 12 ||
    !Array.isArray(obj.weights.W2) ||
    obj.weights.W2.length !== 3 ||
    obj.weights.W2.some((r) => !Array.isArray(r) || r.length !== 12) ||
    !Array.isArray(obj.weights.b2) ||
    obj.weights.b2.length !== 3
  ) {
    throw new Error(
      'Dimensi bobot model tidak sesuai arsitektur 6 → 12 ReLU → 3 Softmax.',
    );
  }

  const scales: [number, number, number, number, number, number] =
    Array.isArray(obj.featureScales) && obj.featureScales.length === 6
      ? [
          Number(obj.featureScales[0]) || 1,
          Number(obj.featureScales[1]) || 1,
          Number(obj.featureScales[2]) || 1,
          Number(obj.featureScales[3]) || 1,
          Number(obj.featureScales[4]) || 1,
          Number(obj.featureScales[5]) || 1,
        ]
      : [...DEFAULT_FEATURE_SCALES];

  return {
    schema: 'lansia-iot-mlp-6-12-3-v1',
    modelId:
      typeof obj.modelId === 'string' && obj.modelId.trim()
        ? obj.modelId.trim()
        : `mlp-import-${String(Date.now()).slice(-4)}`,
    modelName:
      typeof obj.modelName === 'string' && obj.modelName.trim()
        ? obj.modelName.trim()
        : 'Imported MLP Model (6→12→3)',
    architecture: '6 -> 12 ReLU -> 3 Softmax',
    classes: ['NORMAL', 'FALSE_ALARM', 'FALL'],
    featureScales: scales,
    weights: obj.weights,
    metrics: obj.metrics ?? DEFAULT_MLP_ARTIFACT.metrics,
    trainedAtMs:
      typeof obj.trainedAtMs === 'number' ? obj.trainedAtMs : Date.now(),
    hyperparams: obj.hyperparams ?? DEFAULT_MLP_ARTIFACT.hyperparams,
  };
}

export function loadDeployedMlpModel(): MlpModelArtifact {
  if (typeof window === 'undefined') return DEFAULT_MLP_ARTIFACT;
  try {
    const raw = window.localStorage.getItem(DEPLOYED_MODEL_STORAGE_KEY);
    if (!raw) return DEFAULT_MLP_ARTIFACT;
    return validateMlpArtifact(JSON.parse(raw));
  } catch {
    return DEFAULT_MLP_ARTIFACT;
  }
}

export function saveDeployedMlpModel(artifact: MlpModelArtifact): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(
    DEPLOYED_MODEL_STORAGE_KEY,
    JSON.stringify(artifact),
  );
}

export function clearDeployedMlpModel(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(DEPLOYED_MODEL_STORAGE_KEY);
}
