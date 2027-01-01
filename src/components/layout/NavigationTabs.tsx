import {
  Activity,
  BrainCircuit,
  ClipboardList,
  Gauge,
  Settings2,
} from 'lucide-react';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type { DashboardTabId } from '../../types/telemetry';

interface TabItem {
  id: DashboardTabId;
  label: string;
  shortLabel: string;
  icon: typeof Activity;
}

const TABS: TabItem[] = [
  {
    id: 'live',
    label: 'Live Monitor',
    shortLabel: 'Live',
    icon: Activity,
  },
  {
    id: 'ai-studio',
    label: 'AI Training Studio',
    shortLabel: 'AI Studio',
    icon: BrainCircuit,
  },
  {
    id: 'history',
    label: 'Riwayat & Log',
    shortLabel: 'Riwayat',
    icon: ClipboardList,
  },
  {
    id: 'qos',
    label: 'QoS Benchmark',
    shortLabel: 'QoS',
    icon: Gauge,
  },
  {
    id: 'settings',
    label: 'Pengaturan & Kontak',
    shortLabel: 'Kontak',
    icon: Settings2,
  },
];

export function NavigationTabs() {
  const activeTab = useTelemetryStore((s) => s.activeTab);
  const setActiveTab = useTelemetryStore((s) => s.setActiveTab);
  const logsCount = useTelemetryStore((s) => s.logs.length);

  return (
    <>
      {/* Desktop & Tablet Horizontal Tab Bar */}
      <nav
        aria-label="Navigasi Utama"
        className="hidden md:block border-b border-slate-200 bg-white"
      >
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-2">
          <div
            role="tablist"
            aria-label="Halaman Dashboard LanSia IoT"
            className="flex flex-wrap items-center gap-1.5"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  id={`tab-${tab.id}`}
                  aria-selected={isActive}
                  aria-controls={`tabpanel-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors duration-150 active:scale-[0.97] min-h-[38px] ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{tab.label}</span>
                  {tab.id === 'history' && logsCount > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {logsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Mobile Bottom Navigation Bar (min 44x44px touch targets + safe-area) */}
      <nav
        aria-label="Navigasi Bawah Mobile"
        className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-sm mobile-bottom-nav"
      >
        <div
          role="tablist"
          aria-label="Halaman Dashboard Mobile"
          className="grid grid-cols-5 gap-1 pt-1.5"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-1 rounded-lg py-1.5 min-h-[48px] min-w-[44px] text-[11px] font-semibold transition-colors duration-150 active:scale-[0.97] ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{tab.shortLabel}</span>
                {tab.id === 'history' && logsCount > 0 && (
                  <span className="absolute top-1 right-2 rounded-full bg-rose-600 px-1 font-mono text-[9px] font-bold text-white tabular-nums">
                    {logsCount > 99 ? '99+' : logsCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
