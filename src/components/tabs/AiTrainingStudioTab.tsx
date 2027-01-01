import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BrainCircuit,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  FileJson,
  Play,
  PlusCircle,
  RotateCcw,
  Trash2,
  Upload,
  UploadCloud,
} from 'lucide-react';
import { AI_FEATURE_META } from '../../ai/featureExtractor';
import {
  DEFAULT_MLP_ARTIFACT,
  evaluateMlpSamples,
  trainMlpModel,
  validateMlpArtifact,
  type MlpModelArtifact,
} from '../../ai/mlpClassifier';
import {
  MLP_CLASSES,
  parseDatasetFromCsv,
  parseDatasetFromJson,
  serializeDatasetToCsv,
  serializeDatasetToJson,
  type MlpClassLabel,
} from '../../ai/starterDataset';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import {
  formatFilenameTimestamp,
  triggerBrowserDownload,
} from '../../utils/exportFile';
import { formatWibTime } from '../../utils/time';
import { TrainingHistoryChart } from '../charts/TrainingHistoryChart';

const CLASS_BADGE: Record<MlpClassLabel, string> = {
  NORMAL: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  FALSE_ALARM: 'bg-amber-50 text-amber-800 border-amber-300',
  FALL: 'bg-rose-50 text-rose-700 border-rose-300',
};

const PAGE_SIZE = 10;

export function AiTrainingStudioTab() {
  const aiPrediction = useTelemetryStore((s) => s.aiPrediction);
  const activeAiModel = useTelemetryStore((s) => s.activeAiModel);
  const studioDataset = useTelemetryStore((s) => s.studioDataset);
  const lastTrainingResult = useTelemetryStore((s) => s.lastTrainingResult);

  const captureLiveSample = useTelemetryStore((s) => s.captureLiveSample);
  const loadStarterDataset = useTelemetryStore((s) => s.loadStarterDataset);
  const setStudioDataset = useTelemetryStore((s) => s.setStudioDataset);
  const removeStudioSample = useTelemetryStore((s) => s.removeStudioSample);
  const clearStudioDataset = useTelemetryStore((s) => s.clearStudioDataset);
  const setLastTrainingResult = useTelemetryStore(
    (s) => s.setLastTrainingResult,
  );
  const deployAiModel = useTelemetryStore((s) => s.deployAiModel);
  const resetAiModelToDefault = useTelemetryStore(
    (s) => s.resetAiModelToDefault,
  );

  // Dataset controls
  const [captureLabel, setCaptureLabel] = useState<MlpClassLabel>('NORMAL');
  const [datasetFilter, setDatasetFilter] = useState<'ALL' | MlpClassLabel>(
    'ALL',
  );
  const [datasetPage, setDatasetPage] = useState(1);

  // Training hyperparameters
  const [epochsInput, setEpochsInput] = useState('120');
  const [lrInput, setLrInput] = useState('0.05');
  const [splitPct, setSplitPct] = useState(80);
  const [customModelName, setCustomModelName] = useState('');

  // Status banner feedback
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const datasetFileRef = useRef<HTMLInputElement | null>(null);
  const weightsFileRef = useRef<HTMLInputElement | null>(null);

  const features = aiPrediction.features;

  const classCounts = useMemo(() => {
    const counts: Record<MlpClassLabel, number> = {
      NORMAL: 0,
      FALSE_ALARM: 0,
      FALL: 0,
    };
    studioDataset.forEach((s) => {
      counts[s.label] += 1;
    });
    return counts;
  }, [studioDataset]);

  const filteredDataset = useMemo(
    () =>
      datasetFilter === 'ALL'
        ? studioDataset
        : studioDataset.filter((s) => s.label === datasetFilter),
    [studioDataset, datasetFilter],
  );

  const totalPages = Math.max(1, Math.ceil(filteredDataset.length / PAGE_SIZE));
  const safePage = Math.min(datasetPage, totalPages);
  const pagedSamples = useMemo(
    () =>
      filteredDataset.slice(
        (safePage - 1) * PAGE_SIZE,
        safePage * PAGE_SIZE,
      ),
    [filteredDataset, safePage],
  );

  // Candidate model shown in evaluation panel: latest trained candidate if available, else active deployed model
  const candidateArtifact: MlpModelArtifact =
    lastTrainingResult?.artifact ?? activeAiModel;

  const displayedMetrics = useMemo(() => {
    if (lastTrainingResult) {
      return lastTrainingResult.artifact.metrics;
    }
    if (studioDataset.length >= 3) {
      return evaluateMlpSamples(
        studioDataset,
        activeAiModel.weights,
        activeAiModel.featureScales,
      );
    }
    return activeAiModel.metrics;
  }, [lastTrainingResult, studioDataset, activeAiModel]);

  const isCandidateDeployed =
    candidateArtifact.modelId === activeAiModel.modelId;

  const handleLiveCapture = () => {
    const sample = captureLiveSample(captureLabel);
    setDatasetPage(1);
    setFeedback({
      tone: 'success',
      text: `Sampel live terekam sebagai ${sample.label} (Peak ${sample.features.peak_acc_g.toFixed(2)}g · Tilt ${sample.features.max_tilt_deg.toFixed(1)}° · Diam ${sample.features.post_impact_stillness_s.toFixed(1)}s).`,
    });
  };

  const handleLoadStarter = () => {
    loadStarterDataset();
    setDatasetFilter('ALL');
    setDatasetPage(1);
    setFeedback({
      tone: 'info',
      text: 'Starter Dataset terkalibrasi (90 sampel seimbang: 30 NORMAL, 30 FALSE_ALARM, 30 FALL) dimuat.',
    });
  };

  const handleImportDatasetFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const imported = file.name.toLowerCase().endsWith('.json')
        ? parseDatasetFromJson(text)
        : parseDatasetFromCsv(text);

      setStudioDataset(imported);
      setDatasetFilter('ALL');
      setDatasetPage(1);
      setFeedback({
        tone: 'success',
        text: `Berhasil mengimpor ${imported.length} sampel dari "${file.name}".`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal membaca file dataset CSV/JSON.',
      });
    }
  };

  const handleExportDatasetCsv = () => {
    if (studioDataset.length === 0) return;
    const csv = serializeDatasetToCsv(studioDataset);
    triggerBrowserDownload(
      csv,
      `lansia-bno055-dataset-${formatFilenameTimestamp()}.csv`,
      'text/csv;charset=utf-8',
    );
  };

  const handleExportDatasetJson = () => {
    if (studioDataset.length === 0) return;
    const json = serializeDatasetToJson(studioDataset);
    triggerBrowserDownload(
      json,
      `lansia-bno055-dataset-${formatFilenameTimestamp()}.json`,
      'application/json;charset=utf-8',
    );
  };

  const handleTrainModel = (e: FormEvent) => {
    e.preventDefault();
    const epochs = Number.parseInt(epochsInput, 10);
    const learningRate = Number.parseFloat(lrInput);

    if (!Number.isFinite(epochs) || !Number.isFinite(learningRate)) {
      setFeedback({
        tone: 'error',
        text: 'Masukkan nilai Epochs dan Learning Rate yang valid.',
      });
      return;
    }

    try {
      const result = trainMlpModel(studioDataset, {
        epochs,
        learningRate,
        trainSplitPct: splitPct,
        modelName: customModelName,
      });
      setLastTrainingResult(result);
      setFeedback({
        tone: 'success',
        text: `Training MLP selesai dalam ${result.durationMs.toFixed(1)} ms (${result.trainCount} train / ${result.testCount} test) · Test Macro F1: ${result.artifact.metrics.macroF1.toFixed(2)}%.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text:
          err instanceof Error ? err.message : 'Gagal melatih model MLP.',
      });
    }
  };

  const handleDeployCandidate = () => {
    deployAiModel(candidateArtifact);
    setFeedback({
      tone: 'success',
      text: `Model "${candidateArtifact.modelName}" (${candidateArtifact.modelId}) aktif di Live Monitor dan tersimpan di localStorage.`,
    });
  };

  const handleResetDefaultModel = () => {
    resetAiModelToDefault();
    setLastTrainingResult(null);
    setFeedback({
      tone: 'info',
      text: `Model dikembalikan ke bobot terkalibrasi bawaan (${DEFAULT_MLP_ARTIFACT.modelId}).`,
    });
  };

  const handleExportWeightsJson = () => {
    const content = JSON.stringify(candidateArtifact, null, 2);
    triggerBrowserDownload(
      content,
      `${candidateArtifact.modelId}-${formatFilenameTimestamp()}.json`,
      'application/json;charset=utf-8',
    );
  };

  const handleImportWeightsJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const validated = validateMlpArtifact(JSON.parse(text));
      deployAiModel(validated);
      setLastTrainingResult(null);
      setFeedback({
        tone: 'success',
        text: `Bobot model "${validated.modelName}" (${validated.modelId}) berhasil diimpor & diaktifkan ke Live Monitor.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'File JSON bobot model tidak valid.',
      });
    }
  };

  return (
    <div
      id="tabpanel-ai-studio"
      role="tabpanel"
      aria-labelledby="tab-ai-studio"
      className="space-y-4"
    >
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            AI Training Studio (Web-Side MLP 6→12→3)
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Ekstraksi 6 fitur jendela BNO055, kurasi dataset, pelatihan jaringan saraf tiruan ReLU + Softmax di browser, dan deployment langsung.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono font-semibold text-emerald-800 tabular-nums">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            Model Live: {activeAiModel.modelId} (F1 {activeAiModel.metrics.macroF1.toFixed(1)}%)
          </span>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : feedback.tone === 'error'
                ? 'border-rose-300 bg-rose-50 text-rose-800'
                : 'border-sky-200 bg-sky-50 text-sky-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="rounded px-2 py-0.5 font-semibold hover:bg-black/5"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Section 1: Live 6-Feature BNO055 Window + Method 1 Live Capture */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-slate-700" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Vektor 6 Fitur Jendela BNO055 (Real-Time Stream) &amp; Live Capture
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="select-capture-label"
              className="text-xs font-medium text-slate-600"
            >
              Label Rekaman:
            </label>
            <select
              id="select-capture-label"
              value={captureLabel}
              onChange={(e) => setCaptureLabel(e.target.value as MlpClassLabel)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 min-h-[38px]"
            >
              <option value="NORMAL">NORMAL</option>
              <option value="FALSE_ALARM">FALSE_ALARM</option>
              <option value="FALL">FALL</option>
            </select>

            <button
              type="button"
              onClick={handleLiveCapture}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
            >
              <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Rekam Sampel Live</span>
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {AI_FEATURE_META.map((meta) => {
            const val = features[meta.key];
            return (
              <div
                key={meta.key}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3"
              >
                <div className="font-mono text-[10px] text-slate-500 truncate">
                  {meta.key}
                </div>
                <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                  {val.toFixed(meta.decimals)} {meta.unit}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {meta.label}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Main 12-Col Grid: Left 5 cols (Dataset Manager + Training Config) | Right 7 cols (Evaluation + Deployment) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left 5 Columns: Dataset Curation & Training Hyperparameters */}
        <div className="xl:col-span-5 space-y-4">
          {/* Dataset Management Card (Methods 2 & 3) */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Manajemen Dataset ({studioDataset.length} Sampel)
                </h2>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                N:{classCounts.NORMAL} · FA:{classCounts.FALSE_ALARM} · F:
                {classCounts.FALL}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleLoadStarter}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Starter Dataset (90 Sampel)</span>
              </button>

              <input
                ref={datasetFileRef}
                type="file"
                accept=".csv,.json,text/csv,application/json"
                onChange={(e) => void handleImportDatasetFile(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => datasetFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Import CSV / JSON</span>
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={studioDataset.length === 0}
                  onClick={handleExportDatasetCsv}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  disabled={studioDataset.length === 0}
                  onClick={handleExportDatasetJson}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
                >
                  <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Export JSON</span>
                </button>
              </div>

              {studioDataset.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearStudioDataset();
                    setDatasetPage(1);
                  }}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Kosongkan</span>
                </button>
              )}
            </div>

            {/* Class Filter Chips */}
            <div
              className="mt-3 flex flex-wrap gap-1.5"
              role="group"
              aria-label="Filter kelas dataset"
            >
              {(['ALL', ...MLP_CLASSES] as const).map((cls) => {
                const active = datasetFilter === cls;
                const count =
                  cls === 'ALL' ? studioDataset.length : classCounts[cls];
                return (
                  <button
                    key={cls}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setDatasetFilter(cls);
                      setDatasetPage(1);
                    }}
                    className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {cls === 'ALL' ? 'Semua' : cls} ({count})
                  </button>
                );
              })}
            </div>

            {/* Compact Paginated Dataset Preview Table */}
            <div className="mt-3 rounded-lg border border-slate-200 overflow-hidden">
              {pagedSamples.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Dataset kosong. Klik &ldquo;Starter Dataset (90 Sampel)&rdquo;, &ldquo;Rekam Sampel Live&rdquo;, atau impor file CSV/JSON.
                </div>
              ) : (
                <div
                  className="overflow-x-auto"
                  tabIndex={0}
                  role="region"
                  aria-label="Pratinjau baris dataset pelatihan BNO055"
                >
                  <table className="w-full min-w-[420px] border-collapse text-left text-[11px]">
                    <caption className="visually-hidden">
                      Tabel sampel dataset pelatihan AI deteksi jatuh BNO055
                    </caption>
                    <thead className="bg-slate-100 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th scope="col" className="px-2.5 py-2 font-semibold">
                          Label
                        </th>
                        <th scope="col" className="px-2 py-2 font-semibold">
                          Acc/Lin (g)
                        </th>
                        <th scope="col" className="px-2 py-2 font-semibold">
                          Tilt/ΔP (°)
                        </th>
                        <th scope="col" className="px-2 py-2 font-semibold">
                          Diam (s)
                        </th>
                        <th scope="col" className="px-2 py-2 text-right font-semibold">
                          Aksi
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                      {pagedSamples.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50">
                          <td className="px-2.5 py-1.5">
                            <span
                              className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold ${CLASS_BADGE[s.label]}`}
                            >
                              {s.label}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-slate-800">
                            {s.features.peak_acc_g.toFixed(2)} /{' '}
                            {s.features.max_linear_acc_g.toFixed(2)}
                          </td>
                          <td className="px-2 py-1.5 text-slate-800">
                            {s.features.max_tilt_deg.toFixed(1)}° /{' '}
                            {s.features.delta_pitch_deg.toFixed(1)}°
                          </td>
                          <td className="px-2 py-1.5 text-slate-800">
                            {s.features.post_impact_stillness_s.toFixed(1)}s
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => removeStudioSample(s.id)}
                              aria-label={`Hapus sampel ${s.id}`}
                              className="rounded p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {filteredDataset.length > PAGE_SIZE && (
                <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
                  <span className="font-mono tabular-nums">
                    Hal {safePage}/{totalPages}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setDatasetPage((p) => Math.max(1, p - 1))}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() =>
                        setDatasetPage((p) => Math.min(totalPages, p + 1))
                      }
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* MLP Training Configuration Form */}
          <form
            onSubmit={handleTrainModel}
            className="rounded-xl border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <BrainCircuit className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Konfigurasi Training MLP
                </h2>
              </div>
              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                6 → 12 ReLU → 3 Softmax
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label
                  htmlFor="mlp-epochs"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  Epochs (10–500)
                </label>
                <input
                  id="mlp-epochs"
                  type="number"
                  min={10}
                  max={500}
                  step={1}
                  required
                  value={epochsInput}
                  onChange={(e) => setEpochsInput(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums min-h-[38px]"
                />
              </div>

              <div>
                <label
                  htmlFor="mlp-lr"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  Learning Rate
                </label>
                <input
                  id="mlp-lr"
                  type="number"
                  min={0.001}
                  max={0.5}
                  step={0.001}
                  required
                  value={lrInput}
                  onChange={(e) => setLrInput(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums min-h-[38px]"
                />
              </div>

              <div>
                <label
                  htmlFor="mlp-split"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  Train / Test Split
                </label>
                <select
                  id="mlp-split"
                  value={splitPct}
                  onChange={(e) => setSplitPct(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums min-h-[38px]"
                >
                  <option value={70}>70% / 30%</option>
                  <option value={80}>80% / 20% (Default)</option>
                  <option value={85}>85% / 15%</option>
                  <option value={90}>90% / 10%</option>
                </select>
              </div>
            </div>

            <div className="mt-2.5">
              <label
                htmlFor="mlp-model-name"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                Label Versi Model (Opsional)
              </label>
              <input
                id="mlp-model-name"
                type="text"
                maxLength={60}
                placeholder="Contoh: BNO055 Lansia v2 (Kalibrasi Ruang Tamu)"
                value={customModelName}
                onChange={(e) => setCustomModelName(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 min-h-[38px]"
              />
            </div>

            <button
              type="submit"
              disabled={studioDataset.length < 6}
              className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>Latih Model MLP Sekarang ({studioDataset.length} Sampel)</span>
            </button>
          </form>
        </div>

        {/* Right 7 Columns: Metrics, ECharts Loss/Acc, Confusion Matrix 3x3 & Deployment */}
        <div className="xl:col-span-7 space-y-4">
          {/* 4 Evaluation Metric Cards */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Evaluasi Model:{' '}
                  <span className="font-mono text-slate-700">
                    {candidateArtifact.modelName}
                  </span>
                </h2>
                <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                  ID: {candidateArtifact.modelId} · Dievaluasi pada{' '}
                  {displayedMetrics.evaluatedCount} sampel{' '}
                  {lastTrainingResult
                    ? `(Test Split ${100 - lastTrainingResult.artifact.hyperparams.trainSplitPct}% · durasi ${lastTrainingResult.durationMs} ms)`
                    : '(Model Aktif)'}
                </p>
              </div>

              <span
                className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  isCandidateDeployed
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-amber-300 bg-amber-50 text-amber-800'
                }`}
              >
                {isCandidateDeployed
                  ? 'Aktif di Live Monitor'
                  : 'Kandidat Baru (Belum Deploy)'}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[
                { label: 'Accuracy', val: displayedMetrics.accuracy },
                { label: 'Macro Precision', val: displayedMetrics.macroPrecision },
                { label: 'Macro Recall', val: displayedMetrics.macroRecall },
                { label: 'Macro F1-Score', val: displayedMetrics.macroF1 },
              ].map((m) => (
                <div
                  key={m.label}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3"
                >
                  <div className="text-[11px] font-medium text-slate-500">
                    {m.label}
                  </div>
                  <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {m.val.toFixed(2)}%
                  </div>
                </div>
              ))}
            </div>

            {/* ECharts Loss & Accuracy per Epoch */}
            <div className="mt-4 pt-3 border-t border-slate-100">
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="font-semibold text-slate-800">
                  Kurva Loss &amp; Accuracy per Epoch (Apache ECharts)
                </span>
                {lastTrainingResult && (
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    Final Loss:{' '}
                    {lastTrainingResult.history[
                      lastTrainingResult.history.length - 1
                    ]?.valLoss.toFixed(4)}
                  </span>
                )}
              </div>
              <TrainingHistoryChart
                history={lastTrainingResult?.history ?? []}
              />
            </div>
          </section>

          {/* Confusion Matrix 3x3 & Per-Class Breakdown */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-900 pb-3 border-b border-slate-100">
              Confusion Matrix 3×3 &amp; Metrik Per Kelas
            </h2>

            <div className="mt-3 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* 3x3 Confusion Matrix Table */}
              <div
                className="lg:col-span-7 overflow-x-auto"
                tabIndex={0}
                role="region"
                aria-label="Tabel Confusion Matrix 3x3"
              >
                <table className="w-full border-collapse text-xs">
                  <caption className="text-left text-[11px] text-slate-500 mb-2">
                    Baris = Label Aktual · Kolom = Prediksi MLP
                  </caption>
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-slate-600">
                      <th scope="col" className="px-2.5 py-2 text-left font-semibold">
                        Aktual \ Pred
                      </th>
                      {MLP_CLASSES.map((cls) => (
                        <th
                          key={cls}
                          scope="col"
                          className="px-2.5 py-2 text-center font-mono text-[11px] font-semibold"
                        >
                          {cls}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                    {MLP_CLASSES.map((actualCls, rIdx) => (
                      <tr key={actualCls}>
                        <th
                          scope="row"
                          className="bg-slate-50 px-2.5 py-2.5 text-left text-[11px] font-semibold text-slate-800"
                        >
                          {actualCls}
                        </th>
                        {MLP_CLASSES.map((predCls, cIdx) => {
                          const cellCount =
                            displayedMetrics.confusionMatrix[rIdx as 0 | 1 | 2][
                              cIdx as 0 | 1 | 2
                            ];
                          const isDiag = rIdx === cIdx;
                          const cellClass = isDiag
                            ? cellCount > 0
                              ? 'bg-emerald-50 text-emerald-800 font-bold'
                              : 'bg-slate-50 text-slate-500'
                            : cellCount > 0
                              ? 'bg-rose-50 text-rose-700 font-bold'
                              : 'bg-white text-slate-400';

                          return (
                            <td
                              key={predCls}
                              className={`border-l border-slate-200 px-2.5 py-2.5 text-center text-sm ${cellClass}`}
                            >
                              {cellCount}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Per-Class Precision / Recall / F1 */}
              <div className="lg:col-span-5 space-y-2">
                {displayedMetrics.perClass.map((clsMetric) => (
                  <div
                    key={clsMetric.label}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${CLASS_BADGE[clsMetric.label]}`}
                      >
                        {clsMetric.label}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        n = {clsMetric.support}
                      </span>
                    </div>
                    <div className="mt-1.5 grid grid-cols-3 gap-1 font-mono text-[11px] tabular-nums">
                      <div>
                        <span className="text-slate-500">P: </span>
                        <strong className="text-slate-900">
                          {clsMetric.precision.toFixed(1)}%
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500">R: </span>
                        <strong className="text-slate-900">
                          {clsMetric.recall.toFixed(1)}%
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500">F1: </span>
                        <strong className="text-emerald-700">
                          {clsMetric.f1.toFixed(1)}%
                        </strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Deployment & Weights Export/Import (.json) */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <UploadCloud className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Deployment Model &amp; Portabilitas Bobot (.json)
                </h2>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                Diperbarui: {formatWibTime(candidateArtifact.trainedAtMs)}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleDeployCandidate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-800 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                <UploadCloud className="h-4 w-4" aria-hidden="true" />
                <span>Deploy Model ke Live Monitor</span>
              </button>

              <button
                type="button"
                onClick={handleExportWeightsJson}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export Bobot (.json)</span>
              </button>

              <input
                ref={weightsFileRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportWeightsJson(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => weightsFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Import Bobot (.json)</span>
              </button>

              {activeAiModel.modelId !== DEFAULT_MLP_ARTIFACT.modelId && (
                <button
                  type="button"
                  onClick={handleResetDefaultModel}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset Bobot Default</span>
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
