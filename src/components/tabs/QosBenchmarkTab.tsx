import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Gauge,
  Play,
  RotateCcw,
  Square,
  Wifi,
} from 'lucide-react';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type { QosBenchmarkResult, QosScenarioId } from '../../types/telemetry';
import {
  buildCsvContent,
  formatFilenameTimestamp,
  triggerBrowserDownload,
} from '../../utils/exportFile';
import { roundTo } from '../../utils/math';
import { formatWibDateTime, formatWibTime } from '../../utils/time';
import { QosComparisonBarChart } from '../charts/QosComparisonBarChart';

const TARGET_SAMPLES = 30;

interface ScenarioMeta {
  id: QosScenarioId;
  shortCode: string;
  title: string;
  desc: string;
  simIntervalMs: number;
  simBaseDelayMs: number;
  simDelayJitterMs: number;
  simRssiBase: number;
  simDropProb: number;
}

const SCENARIOS: ReadonlyArray<ScenarioMeta> = [
  {
    id: 'A_DEKAT_STABIL',
    shortCode: 'Skenario A',
    title: 'Skenario A — Dekat / Stabil',
    desc: 'Jarak dekat router (< 3 m, RSSI ~ -58 dBm), kanal bersih, latensi rendah & tanpa packet loss.',
    simIntervalMs: 140,
    simBaseDelayMs: 46,
    simDelayJitterMs: 11,
    simRssiBase: -58,
    simDropProb: 0,
  },
  {
    id: 'B_JAUH_TEMBOK',
    shortCode: 'Skenario B',
    title: 'Skenario B — Jauh / Terhalang Tembok',
    desc: 'Redaman dinding beton (> 10 m, RSSI ~ -81 dBm), variasi antrean paket tinggi & potensi gap seq.',
    simIntervalMs: 175,
    simBaseDelayMs: 164,
    simDelayJitterMs: 56,
    simRssiBase: -81,
    simDropProb: 0.065,
  },
  {
    id: 'C_INTERVAL_CEPAT',
    shortCode: 'Skenario C',
    title: 'Skenario C — Interval Cepat',
    desc: 'Pengiriman frekuensi tinggi (burst ~80 ms) untuk menguji batas Throughput (bps) & ketahanan urutan seq.',
    simIntervalMs: 80,
    simBaseDelayMs: 72,
    simDelayJitterMs: 22,
    simRssiBase: -64,
    simDropProb: 0.03,
  },
];

interface QosProbeSample {
  index: number;
  seq: number;
  seqGapDropped: number;
  rxTsMs: number;
  delayMs: number;
  deltaJitterMs: number | null;
  payloadBytes: number;
  rssiDbm: number;
}

export function QosBenchmarkTab() {
  const deviceId = useTelemetryStore((s) => s.deviceId);
  const dataSourceMode = useTelemetryStore((s) => s.dataSourceMode);
  const connectionStatus = useTelemetryStore((s) => s.connectionStatus);
  const live = useTelemetryStore((s) => s.live);
  const qosResultsByScenario = useTelemetryStore((s) => s.qosResultsByScenario);
  const recordQosBenchmarkResult = useTelemetryStore(
    (s) => s.recordQosBenchmarkResult,
  );
  const clearQosBenchmarks = useTelemetryStore((s) => s.clearQosBenchmarks);

  const [selectedScenario, setSelectedScenario] =
    useState<QosScenarioId>('A_DEKAT_STABIL');
  const [isRunning, setIsRunning] = useState(false);
  const [samples, setSamples] = useState<QosProbeSample[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const timerRef = useRef<number | null>(null);
  const liveUnsubRef = useRef<(() => void) | null>(null);

  const stopActiveRun = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (liveUnsubRef.current !== null) {
      liveUnsubRef.current();
      liveUnsubRef.current = null;
    }
    setIsRunning(false);
  };

  useEffect(() => {
    return () => {
      stopActiveRun();
    };
  }, []);

  const finalizeBenchmark = (
    scenarioId: QosScenarioId,
    collected: QosProbeSample[],
    elapsedSecOverride: number | null,
    startedAtMs: number,
  ) => {
    stopActiveRun();
    if (collected.length === 0) return;

    const firstSample = collected[0]!;
    const lastSample = collected[collected.length - 1]!;

    // 1. Average Delay (ms)
    const sumDelay = collected.reduce((acc, s) => acc + s.delayMs, 0);
    const avgDelayMs = roundTo(sumDelay / collected.length, 2);

    // 2. Mean Packet-to-Packet Delay Variation / Jitter (ITU-T / TIPHON: sum(|d_i - d_{i-1}|) / (N - 1))
    let jitterSum = 0;
    let jitterPairs = 0;
    for (let i = 1; i < collected.length; i += 1) {
      jitterSum += Math.abs(collected[i]!.delayMs - collected[i - 1]!.delayMs);
      jitterPairs += 1;
    }
    const jitterMs =
      jitterPairs > 0 ? roundTo(jitterSum / jitterPairs, 2) : 0;

    // 3. Sequence-based Packet Loss (%)
    const expectedPackets = Math.max(
      collected.length,
      lastSample.seq - firstSample.seq + 1,
    );
    const lostPackets = Math.max(0, expectedPackets - collected.length);
    const packetLossPct = roundTo((lostPackets / expectedPackets) * 100, 2);

    // 4. Throughput (bps = total bits / elapsed seconds)
    const totalBytes = collected.reduce((acc, s) => acc + s.payloadBytes, 0);
    const elapsedSec =
      elapsedSecOverride !== null
        ? Math.max(0.2, elapsedSecOverride)
        : Math.max(
            0.2,
            (Math.max(Date.now(), lastSample.rxTsMs) - startedAtMs) / 1000,
          );
    const throughputBps = Math.round((totalBytes * 8) / elapsedSec);

    const result: QosBenchmarkResult = {
      run_id: `qos_${scenarioId.toLowerCase()}_${Date.now()}`,
      device_id: deviceId,
      scenario: scenarioId,
      sample_count: collected.length,
      avg_delay_ms: avgDelayMs,
      jitter_ms: jitterMs,
      packet_loss_pct: packetLossPct,
      throughput_bps: throughputBps,
      created_at_ms: Date.now(),
    };

    recordQosBenchmarkResult(result);
  };

  const handleStartBenchmark = () => {
    setErrorBanner(null);

    if (
      (dataSourceMode === 'LIVE_HARDWARE' || dataSourceMode === 'LIVE_SERIAL') &&
      connectionStatus === 'OFFLINE'
    ) {
      setErrorBanner(
        dataSourceMode === 'LIVE_SERIAL'
          ? 'Mode LIVE · USB SERIAL sedang Offline (belum menerima baris JSON LiveTelemetry dari ESP32). Pastikan port USB terbuka atau alihkan ke SIMULATOR.'
          : 'Mode LIVE · FIREBASE sedang Offline (belum menerima paket /live dari ESP32 di Firebase RTDB). Pastikan perangkat ESP32 aktif atau alihkan ke SIMULATOR.',
      );
      return;
    }

    stopActiveRun();
    setSamples([]);
    setIsRunning(true);

    const scenarioMeta =
      SCENARIOS.find((s) => s.id === selectedScenario) ?? SCENARIOS[0]!;
    const startedAtMs = Date.now();

    if (dataSourceMode === 'SIMULATOR') {
      const currentPacket = useTelemetryStore.getState().live;
      const basePayloadBytes = currentPacket
        ? new TextEncoder().encode(JSON.stringify(currentPacket)).length
        : 318;
      let simSeq = (currentPacket?.seq ?? 2000) + 10;
      let simulatedElapsedMs = 0;
      const localBuffer: QosProbeSample[] = [];

      timerRef.current = window.setInterval(() => {
        const idx = localBuffer.length + 1;
        // Simulate occasional seq drop in wall-attenuated / burst scenarios
        const droppedNow =
          idx > 1 && Math.random() < scenarioMeta.simDropProb ? 1 : 0;
        simSeq += 1 + droppedNow;

        // Track scenario-faithful inter-packet duration independent of background browser timer throttling
        simulatedElapsedMs +=
          scenarioMeta.simIntervalMs * (1 + droppedNow) +
          (Math.random() - 0.5) * 10;

        const wave =
          Math.sin(idx * 0.85) * (scenarioMeta.simDelayJitterMs * 0.45);
        const randomJitter =
          (Math.random() - 0.5) * scenarioMeta.simDelayJitterMs;
        const delayMs = roundTo(
          Math.max(12, scenarioMeta.simBaseDelayMs + wave + randomJitter),
          1,
        );
        const prevDelay =
          localBuffer.length > 0
            ? localBuffer[localBuffer.length - 1]!.delayMs
            : null;
        const deltaJitterMs =
          prevDelay !== null ? roundTo(Math.abs(delayMs - prevDelay), 1) : null;

        const payloadBytes =
          basePayloadBytes + Math.floor((Math.random() - 0.5) * 10);
        const rssiDbm =
          scenarioMeta.simRssiBase + Math.round((Math.random() - 0.5) * 4);

        const sample: QosProbeSample = {
          index: idx,
          seq: simSeq,
          seqGapDropped: droppedNow,
          rxTsMs: Date.now(),
          delayMs,
          deltaJitterMs,
          payloadBytes,
          rssiDbm,
        };

        localBuffer.push(sample);
        setSamples([...localBuffer]);

        if (localBuffer.length >= TARGET_SAMPLES) {
          finalizeBenchmark(
            scenarioMeta.id,
            localBuffer,
            simulatedElapsedMs / 1000,
            startedAtMs,
          );
        }
      }, scenarioMeta.simIntervalMs);
    } else {
      // Live Hardware stream listener via Zustand store subscription
      let lastSeenSeq: number | null = null;
      const localBuffer: QosProbeSample[] = [];

      liveUnsubRef.current = useTelemetryStore.subscribe((state) => {
        const pkt = state.live;
        if (!pkt) return;
        if (lastSeenSeq !== null && pkt.seq <= lastSeenSeq) return;

        const dropped =
          lastSeenSeq !== null ? Math.max(0, pkt.seq - lastSeenSeq - 1) : 0;
        lastSeenSeq = pkt.seq;

        const now = Date.now();
        const delayMs = roundTo(Math.max(5, Math.abs(now - pkt.ts_ms)), 1);
        const prevDelay =
          localBuffer.length > 0
            ? localBuffer[localBuffer.length - 1]!.delayMs
            : null;
        const deltaJitterMs =
          prevDelay !== null ? roundTo(Math.abs(delayMs - prevDelay), 1) : null;
        const payloadBytes = new TextEncoder().encode(
          JSON.stringify(pkt),
        ).length;

        const sample: QosProbeSample = {
          index: localBuffer.length + 1,
          seq: pkt.seq,
          seqGapDropped: dropped,
          rxTsMs: now,
          delayMs,
          deltaJitterMs,
          payloadBytes,
          rssiDbm: pkt.wifi_rssi,
        };

        localBuffer.push(sample);
        setSamples([...localBuffer]);

        if (localBuffer.length >= TARGET_SAMPLES) {
          finalizeBenchmark(scenarioMeta.id, localBuffer, null, startedAtMs);
        }
      });
    }
  };

  const handleExportQosCsv = () => {
    const completedScenarios = SCENARIOS.map(
      (sc) => qosResultsByScenario[sc.id],
    ).filter((r): r is QosBenchmarkResult => r !== null);

    if (completedScenarios.length === 0 && samples.length === 0) return;

    const summaryHeaders = [
      'section',
      'run_id',
      'device_id',
      'scenario',
      'sample_count',
      'avg_delay_ms',
      'jitter_ms',
      'packet_loss_pct',
      'throughput_bps',
      'timestamp_wib',
    ];

    const rows: Array<Array<unknown>> = completedScenarios.map((res) => [
      'SCENARIO_SUMMARY',
      res.run_id,
      res.device_id,
      res.scenario,
      res.sample_count,
      res.avg_delay_ms,
      res.jitter_ms,
      res.packet_loss_pct,
      res.throughput_bps,
      formatWibDateTime(res.created_at_ms),
    ]);

    if (samples.length > 0) {
      rows.push([]);
      rows.push([
        'PACKET_SAMPLE',
        'sample_no',
        'scenario',
        'seq',
        'seq_dropped',
        'delay_ms',
        'delta_jitter_ms',
        'payload_bytes',
        'rssi_dbm',
        'rx_time_wib',
      ]);
      samples.forEach((s) => {
        rows.push([
          'SAMPLE_ROW',
          s.index,
          selectedScenario,
          s.seq,
          s.seqGapDropped,
          s.delayMs,
          s.deltaJitterMs ?? 0,
          s.payloadBytes,
          s.rssiDbm,
          formatWibTime(s.rxTsMs),
        ]);
      });
    }

    const csv = buildCsvContent(summaryHeaders, rows);
    triggerBrowserDownload(
      csv,
      `lansia-iot-qos-benchmark-${formatFilenameTimestamp()}.csv`,
      'text/csv;charset=utf-8',
    );
  };

  const activeScenarioResult = qosResultsByScenario[selectedScenario];
  const anyScenarioCompleted = Object.values(qosResultsByScenario).some(
    (r) => r !== null,
  );

  return (
    <div
      id="tabpanel-qos"
      role="tabpanel"
      aria-labelledby="tab-qos"
      className="space-y-4"
    >
      {/* Page Heading */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            QoS Benchmark (Pengujian 30 Sampel)
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Evaluasi Delay rata-rata (ms), Jitter (ms), Packet Loss (%) berbasis nomor urut{' '}
            <code className="font-mono">seq</code>, dan Throughput (bps) pada 3 skenario uji.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!anyScenarioCompleted && samples.length === 0}
            onClick={handleExportQosCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-45 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>

          {anyScenarioCompleted && !isRunning && (
            <button
              type="button"
              onClick={() => {
                clearQosBenchmarks();
                setSamples([]);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Hasil</span>
            </button>
          )}
        </div>
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800"
        >
          {errorBanner}
        </div>
      )}

      {/* 3 Scenario Selector Cards */}
      <section
        aria-label="Pilihan Skenario Pengujian QoS"
        className="grid grid-cols-1 lg:grid-cols-3 gap-3"
      >
        {SCENARIOS.map((sc) => {
          const isSelected = selectedScenario === sc.id;
          const savedResult = qosResultsByScenario[sc.id];

          return (
            <button
              key={sc.id}
              type="button"
              disabled={isRunning}
              onClick={() => setSelectedScenario(sc.id)}
              aria-pressed={isSelected}
              className={`text-left rounded-xl border p-4 transition-colors duration-150 active:scale-[0.99] disabled:opacity-70 ${
                isSelected
                  ? 'border-slate-900 bg-white ring-1 ring-slate-900'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  {sc.title}
                </span>
                {savedResult ? (
                  <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    30/30
                  </span>
                ) : (
                  <Gauge
                    className="h-4 w-4 text-slate-400 shrink-0"
                    aria-hidden="true"
                  />
                )}
              </div>
              <p className="mt-1.5 text-xs text-slate-600">{sc.desc}</p>

              {savedResult ? (
                <div className="mt-3 pt-2.5 border-t border-slate-100 grid grid-cols-4 gap-1 font-mono text-[11px] tabular-nums">
                  <div>
                    <div className="text-[10px] text-slate-400">Delay</div>
                    <strong className="text-slate-900">
                      {savedResult.avg_delay_ms}ms
                    </strong>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Jitter</div>
                    <strong className="text-slate-900">
                      {savedResult.jitter_ms}ms
                    </strong>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Loss</div>
                    <strong className="text-slate-900">
                      {savedResult.packet_loss_pct}%
                    </strong>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Tput</div>
                    <strong className="text-emerald-700">
                      {savedResult.throughput_bps}
                    </strong>
                  </div>
                </div>
              ) : (
                <div className="mt-3 pt-2 border-t border-slate-100 font-mono text-[11px] text-slate-400">
                  Belum diuji · Klik untuk memilih
                </div>
              )}
            </button>
          );
        })}
      </section>

      {/* Benchmark Execution Control Bar & Live Progress n/30 */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">
                Kontrol Eksekusi:{' '}
                {SCENARIOS.find((s) => s.id === selectedScenario)?.title}
              </span>
              <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600 tabular-nums">
                <Wifi className="h-3 w-3" aria-hidden="true" />
                seq aktif: {live ? `#${live.seq}` : '—'}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Mengakuisisi 30 paket berurutan dan menghitung metrik QoS otomatis.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right font-mono tabular-nums">
              <div className="text-xs text-slate-500">Progres Sampel</div>
              <div className="text-lg font-bold text-slate-900">
                {isRunning
                  ? samples.length
                  : activeScenarioResult
                    ? activeScenarioResult.sample_count
                    : samples.length}{' '}
                / {TARGET_SAMPLES}
              </div>
            </div>

            {isRunning ? (
              <button
                type="button"
                onClick={stopActiveRun}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hentikan Uji</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartBenchmark}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors duration-150 active:scale-[0.97] min-h-[44px]"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Mulai Uji 30 Sampel</span>
              </button>
            )}
          </div>
        </div>

        {/* Native accessible progress element */}
        <div className="mt-3">
          <progress
            max={TARGET_SAMPLES}
            value={
              isRunning
                ? samples.length
                : activeScenarioResult
                  ? activeScenarioResult.sample_count
                  : samples.length
            }
            aria-label="Progres akuisisi 30 sampel QoS"
            className="h-2.5 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-slate-100 [&::-webkit-progress-value]:bg-slate-900 [&::-moz-progress-bar]:bg-slate-900"
          />
        </div>

        {/* 4 Calculated KPI Metrics for Selected Scenario */}
        <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-medium text-slate-500">
              Average Delay
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {activeScenarioResult
                ? `${activeScenarioResult.avg_delay_ms.toFixed(1)} ms`
                : '— ms'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              Rata-rata waktu tempuh paket
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-medium text-slate-500">
              Jitter (Variasi Delay)
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {activeScenarioResult
                ? `${activeScenarioResult.jitter_ms.toFixed(1)} ms`
                : '— ms'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              Mean |Delay[i] − Delay[i−1]|
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-medium text-slate-500">
              Packet Loss (Berbasis seq)
            </div>
            <div
              className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                activeScenarioResult && activeScenarioResult.packet_loss_pct > 5
                  ? 'text-rose-700'
                  : 'text-slate-900'
              }`}
            >
              {activeScenarioResult
                ? `${activeScenarioResult.packet_loss_pct.toFixed(2)}%`
                : '— %'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              Deteksi loncatan nomor urut seq
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-medium text-slate-500">
              Throughput
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
              {activeScenarioResult
                ? `${activeScenarioResult.throughput_bps.toLocaleString('id-ID')} bps`
                : '— bps'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              Total bit JSON / durasi uji
            </div>
          </div>
        </div>
      </section>

      {/* Apache ECharts Comparison Bar Chart across the 3 Scenarios */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">
            Visualisasi Perbandingan 3 Skenario (Apache ECharts)
          </h2>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            Target koleksi Firestore: qos_benchmarks
          </span>
        </div>

        <QosComparisonBarChart resultsByScenario={qosResultsByScenario} />
      </section>

      {/* 30-Sample Packet Probe Table */}
      {samples.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">
              Rincian Sampel Paket Terakuisisi ({samples.length} / {TARGET_SAMPLES})
            </h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              Skenario: {selectedScenario}
            </span>
          </div>

          <div
            className="max-h-80 overflow-auto"
            tabIndex={0}
            role="region"
            aria-label="Tabel 30 sampel pengukuran QoS"
          >
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <caption className="visually-hidden">
                Log 30 sampel paket telemetri untuk kalkulasi QoS
              </caption>
              <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-slate-600">
                <tr>
                  <th scope="col" className="px-4 py-2 font-semibold">
                    #
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Waktu Terima
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Nomor seq
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Status Urutan
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Delay (ms)
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    |ΔDelay| (ms)
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Payload (B)
                  </th>
                  <th scope="col" className="px-4 py-2 font-semibold">
                    RSSI
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                {samples.map((s) => (
                  <tr key={s.index} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-semibold text-slate-700">
                      {s.index}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {formatWibTime(s.rxTsMs)}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-900">
                      #{s.seq}
                    </td>
                    <td className="px-3 py-2">
                      {s.seqGapDropped > 0 ? (
                        <span className="rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                          LOST {s.seqGapDropped} PKT
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-semibold">
                          OK (+1)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-900">
                      {s.delayMs.toFixed(1)} ms
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      {s.deltaJitterMs !== null
                        ? `${s.deltaJitterMs.toFixed(1)} ms`
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      {s.payloadBytes} B
                    </td>
                    <td className="px-4 py-2 text-slate-600">
                      {s.rssiDbm} dBm
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
