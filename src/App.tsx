import { useEffect } from 'react';
import { MotionConfig } from 'framer-motion';
import { EmergencyContactModal } from './components/emergency/EmergencyContactModal';
import { GlobalEmergencyBanner } from './components/layout/GlobalEmergencyBanner';
import { GlobalTopBar } from './components/layout/GlobalTopBar';
import { NavigationTabs } from './components/layout/NavigationTabs';
import { AiTrainingStudioTab } from './components/tabs/AiTrainingStudioTab';
import { HistoryLogTab } from './components/tabs/HistoryLogTab';
import { LiveMonitorTab } from './components/tabs/LiveMonitorTab';
import { QosBenchmarkTab } from './components/tabs/QosBenchmarkTab';
import { SettingsCaregiverTab } from './components/tabs/SettingsCaregiverTab';
import { useTelemetryStore } from './store/useTelemetryStore';
import type { DashboardTabId } from './types/telemetry';

const TAB_TITLES: Record<DashboardTabId, string> = {
  live: 'Live Monitor',
  'ai-studio': 'AI Training Studio',
  history: 'Riwayat & Log',
  qos: 'QoS Benchmark',
  settings: 'Pengaturan & Kontak',
};

export function App() {
  const activeTab = useTelemetryStore((s) => s.activeTab);
  const deviceState = useTelemetryStore((s) => s.live?.device_state ?? 'MONITORING');
  const initTelemetry = useTelemetryStore((s) => s.initTelemetry);
  const cleanupTelemetry = useTelemetryStore((s) => s.cleanupTelemetry);

  useEffect(() => {
    initTelemetry();
    return () => {
      cleanupTelemetry();
    };
  }, [initTelemetry, cleanupTelemetry]);

  useEffect(() => {
    const isEmergency =
      deviceState === 'PRE_ALARM_15S' ||
      deviceState === 'FALL_ALERT' ||
      deviceState === 'SOS_MANUAL';
    const prefix = isEmergency ? `[${deviceState}] ` : '';
    document.title = `${prefix}${TAB_TITLES[activeTab]} | LanSia IoT`;
  }, [activeTab, deviceState]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        <GlobalTopBar />
        <GlobalEmergencyBanner />
        <NavigationTabs />

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 mx-auto w-full max-w-[1440px] px-4 sm:px-6 pt-5 pb-24 md:pb-10"
        >
          {activeTab === 'live' && <LiveMonitorTab />}
          {activeTab === 'ai-studio' && <AiTrainingStudioTab />}
          {activeTab === 'history' && <HistoryLogTab />}
          {activeTab === 'qos' && <QosBenchmarkTab />}
          {activeTab === 'settings' && <SettingsCaregiverTab />}
        </main>
      </div>
      <EmergencyContactModal />
    </MotionConfig>
  );
}

export default App;
