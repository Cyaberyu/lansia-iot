import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ClipboardList,
  Database,
  Download,
  FileJson,
  Trash2,
} from 'lucide-react';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type { AnomalyEventType } from '../../types/telemetry';
import {
  buildCsvContent,
  formatFilenameTimestamp,
  triggerBrowserDownload,
} from '../../utils/exportFile';
import { formatWibDateTime } from '../../utils/time';

type FilterType = 'ALL' | AnomalyEventType;

const FILTERS: Array<{ id: FilterType; label: string }> = [
  { id: 'ALL', label: 'Semua' },
  { id: 'FALL_ALERT', label: 'FALL_ALERT' },
  { id: 'SOS_MANUAL', label: 'SOS_MANUAL' },
  { id: 'FALSE_ALARM', label: 'FALSE_ALARM' },
  { id: 'CANCELLED', label: 'CANCELLED' },
  { id: 'EEPROM_SYNC', label: 'EEPROM_SYNC' },
];

const EVENT_BADGE: Record<AnomalyEventType, string> = {
  FALL_ALERT: 'bg-rose-50 text-rose-700 border-rose-300',
  SOS_MANUAL: 'bg-rose-50 text-rose-700 border-rose-300',
  FALSE_ALARM: 'bg-amber-50 text-amber-800 border-amber-300',
  CANCELLED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  EEPROM_SYNC: 'bg-sky-50 text-sky-700 border-sky-200',
};

const PAGE_SIZE = 15;

export function HistoryLogTab() {
  const logs = useTelemetryStore((s) => s.logs);
  const clearLogs = useTelemetryStore((s) => s.clearLogs);
  const setActiveTab = useTelemetryStore((s) => s.setActiveTab);

  const [filter, setFilter] = useState<FilterType>('ALL');
  const [page, setPage] = useState(1);

  const filteredLogs = useMemo(
    () =>
      filter === 'ALL' ? logs : logs.filter((l) => l.event_type === filter),
    [logs, filter],
  );

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedLogs = useMemo(
    () =>
      filteredLogs.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredLogs, safePage],
  );

  const handleExportCsv = () => {
    if (filteredLogs.length === 0) return;
    const headers = [
      'log_id',
      'device_id',
      'ts_ms',
      'waktu_wib',
      'event_type',
      'ai_label',
      'ai_confidence_pct',
      'ai_inference_ms',
      'ai_model_version',
      'peak_acc_g',
      'max_linear_acc_g',
      'max_tilt_deg',
      'delta_pitch_deg',
      'delta_roll_deg',
      'post_impact_stillness_s',
      'batt_pct',
      'wifi_rssi_dbm',
      'offline_sync',
      'acknowledged',
      'ai_reason',
    ];

    const rows = filteredLogs.map((l) => [
      l.log_id,
      l.device_id,
      l.ts_ms,
      formatWibDateTime(l.ts_ms),
      l.event_type,
      l.ai_label,
      l.ai_confidence,
      l.ai_inference_ms,
      l.ai_model_version,
      l.peak_acc_g,
      l.max_linear_acc_g,
      l.max_tilt_deg,
      l.delta_pitch_deg,
      l.delta_roll_deg,
      l.post_impact_stillness_s,
      l.batt_pct,
      l.wifi_rssi,
      l.offline_sync,
      l.acknowledged,
      l.ai_reason,
    ]);

    const csv = buildCsvContent(headers, rows);
    const suffix = filter === 'ALL' ? 'all' : filter.toLowerCase();
    triggerBrowserDownload(
      csv,
      `lansia-iot-logs-${suffix}-${formatFilenameTimestamp()}.csv`,
      'text/csv;charset=utf-8',
    );
  };

  const handleExportJson = () => {
    if (filteredLogs.length === 0) return;
    const payload = JSON.stringify(
      {
        schema: 'lansia-iot-anomaly-logs-v1',
        exported_at_ms: Date.now(),
        filter_applied: filter,
        count: filteredLogs.length,
        logs: filteredLogs,
      },
      null,
      2,
    );
    const suffix = filter === 'ALL' ? 'all' : filter.toLowerCase();
    triggerBrowserDownload(
      payload,
      `lansia-iot-logs-${suffix}-${formatFilenameTimestamp()}.json`,
      'application/json;charset=utf-8',
    );
  };

  return (
    <div
      id="tabpanel-history"
      role="tabpanel"
      aria-labelledby="tab-history"
      className="space-y-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            Riwayat &amp; Log Anomali
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Log kronologis kejadian darurat, penolakan false-alarm AI, pembatalan tombol BACK, dan sinkronisasi EEPROM CAT24C256.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={filteredLogs.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV ({filteredLogs.length})</span>
          </button>

          <button
            type="button"
            disabled={filteredLogs.length === 0}
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-45 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
          >
            <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export JSON</span>
          </button>

          {logs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                clearLogs();
                setPage(1);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Bersihkan</span>
            </button>
          )}
        </div>
      </div>

      {/* Unified Page-Level Filter Bar */}
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Filter tipe kejadian log"
      >
        {FILTERS.map((item) => {
          const isActive = filter === item.id;
          const count =
            item.id === 'ALL'
              ? logs.length
              : logs.filter((l) => l.event_type === item.id).length;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setFilter(item.id);
                setPage(1);
              }}
              aria-pressed={isActive}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] min-h-[36px] ${
                isActive
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span>{item.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                  isActive
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Chronological Table with Sticky Header & Pagination */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {filteredLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500">
              <ClipboardList className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="mt-3 text-sm font-semibold text-slate-900">
              Belum ada log kejadian untuk filter ini
            </h2>
            <p className="mt-1 text-xs text-slate-500 max-w-md">
              Jalankan salah satu Preset Simulator pada tab Live Monitor (seperti Duduk Cepat, Jatuh Penuh, SOS Manual, atau Offline + Flush EEPROM) agar log kejadian terekam secara otomatis.
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('live')}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors duration-150 active:scale-[0.97] min-h-[38px]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Buka Live Monitor</span>
            </button>
          </div>
        ) : (
          <>
            <div
              className="max-h-[540px] overflow-auto"
              tabIndex={0}
              role="region"
              aria-label="Tabel riwayat kejadian dan anomali"
            >
              <table className="w-full min-w-[740px] border-collapse text-left text-xs">
                <caption className="visually-hidden">
                  Daftar kronologis kejadian dan anomali wearable LanSia IoT
                </caption>
                <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Waktu (WIB)
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Event Type
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      AI Prediksi &amp; Conf.
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Peak Acc / Tilt / Diam
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Baterai / RSSI
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Keterangan / Pemicu
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Sumber
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedLogs.map((log) => (
                    <tr key={log.log_id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 whitespace-nowrap tabular-nums">
                        {formatWibDateTime(log.ts_ms)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${EVENT_BADGE[log.event_type]}`}
                        >
                          {log.event_type}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-800 whitespace-nowrap tabular-nums">
                        <div className="font-semibold">
                          {log.ai_label} ({log.ai_confidence.toFixed(1)}%)
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {log.ai_model_version} · {log.ai_inference_ms.toFixed(2)}ms
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-800 whitespace-nowrap tabular-nums">
                        {log.peak_acc_g.toFixed(2)}g · {log.max_tilt_deg.toFixed(1)}° ·{' '}
                        {log.post_impact_stillness_s.toFixed(1)}s
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                        {log.batt_pct}% · {log.wifi_rssi < 0 ? `${log.wifi_rssi} dBm` : '— dBm'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 max-w-xs">
                        {log.ai_reason}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {log.offline_sync ? (
                          <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-700">
                            <Database className="h-3 w-3" aria-hidden="true" />
                            offline_sync: true
                          </span>
                        ) : (
                          <span className="font-mono text-[11px] text-slate-500">
                            live stream
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
              <span className="font-mono tabular-nums">
                Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, filteredLogs.length)} dari{' '}
                {filteredLogs.length} log
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <span className="font-mono px-2 tabular-nums">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
