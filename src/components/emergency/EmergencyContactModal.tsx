import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  MessageCircle,
  Phone,
  Send,
  Settings2,
  X,
} from 'lucide-react';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import {
  buildEmergencyMessage,
  copyTextToClipboard,
  launchEmergencyChannel,
  normalizeIndonesianPhone,
  normalizeTelegramHandle,
  sendTelegramBotMessage,
} from '../../utils/emergencyContact';

export function EmergencyContactModal() {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const copyTimerRef = useRef<number | null>(null);

  const isOpen = useTelemetryStore((s) => s.isContactModalOpen);
  const setContactModalOpen = useTelemetryStore((s) => s.setContactModalOpen);
  const setActiveTab = useTelemetryStore((s) => s.setActiveTab);
  const deviceId = useTelemetryStore((s) => s.deviceId);
  const live = useTelemetryStore((s) => s.live);
  const caregiver = useTelemetryStore((s) => s.caregiverSettings);
  const setLastTelegramBotAlert = useTelemetryStore(
    (s) => s.setLastTelegramBotAlert,
  );

  const [feedback, setFeedback] = useState<{
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [botBusy, setBotBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && !dialog.open) {
      setFeedback(null);
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      setContactModalOpen(false);
    };
    dialog.addEventListener('close', handleClose);

    let cleanupBackdrop: (() => void) | null = null;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        );
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) dialog.close();
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onDown);
      dialog.addEventListener('pointerup', onUp);
      cleanupBackdrop = () => {
        dialog.removeEventListener('pointerdown', onDown);
        dialog.removeEventListener('pointerup', onUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupBackdrop?.();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [setContactModalOpen]);

  const emergencyMessage = buildEmergencyMessage({
    deviceId,
    live,
    elderlyName: caregiver.elderlyName,
  });

  const waNum = normalizeIndonesianPhone(caregiver.emergencyPhone);
  const tgHandle = normalizeTelegramHandle(caregiver.telegramHandle);
  const hasBotConfig =
    caregiver.telegramBotToken.trim().length > 0 &&
    caregiver.telegramChatId.trim().length > 0;

  const handleLaunch = async (channel: 'whatsapp' | 'telegram' | 'phone') => {
    const res = await launchEmergencyChannel({
      channel,
      contact: caregiver,
      deviceId,
      live,
    });
    setFeedback({ tone: res.ok ? 'ok' : 'err', text: res.message });
  };

  const handleSendBot = async () => {
    setBotBusy(true);
    setFeedback(null);
    const res = await sendTelegramBotMessage({
      botToken: caregiver.telegramBotToken,
      chatId: caregiver.telegramChatId,
      text: emergencyMessage,
    });
    setBotBusy(false);
    setLastTelegramBotAlert({
      ts_ms: Date.now(),
      ok: res.ok,
      message: res.message,
    });
    setFeedback({
      tone: res.ok ? 'ok' : 'err',
      text:
        res.ok && res.latencyMs !== undefined
          ? `${res.message} (${res.latencyMs} ms)`
          : res.message,
    });
  };

  const handleCopyMessage = async () => {
    const ok = await copyTextToClipboard(emergencyMessage);
    if (!ok) {
      setFeedback({
        tone: 'err',
        text: 'Clipboard tidak tersedia di browser ini.',
      });
      return;
    }
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 2000);
  };

  const handleOpenSettings = () => {
    dialogRef.current?.close();
    setActiveTab('settings');
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      className="esp-modal w-[calc(100vw-1.5rem)] max-w-lg max-h-[calc(100dvh-2rem)] rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
            <Phone className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1
              id={titleId}
              className="text-base font-bold tracking-tight text-slate-900"
            >
              Hubungi Lansia / Keluarga
            </h1>
            <p className="text-xs text-slate-500">
              Pilih saluran tercepat · Laporan kondisi otomatis terlampir
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Tutup dialog kontak darurat"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors duration-150 active:scale-[0.97]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {/* Live Message Preview */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-700">
              Pesan Laporan Darurat Otomatis
            </span>
            <button
              type="button"
              onClick={() => void handleCopyMessage()}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 transition-colors duration-150"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                  <span>Tersalin</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Salin</span>
                </>
              )}
            </button>
          </div>
          <p className="font-mono text-[11px] leading-relaxed text-slate-700 tabular-nums break-words">
            {emergencyMessage}
          </p>
        </div>

        {/* 3 Primary Contact Channels (+ Optional Bot Direct Push) */}
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => void handleLaunch('whatsapp')}
            className="w-full inline-flex items-center justify-between gap-3 rounded-lg bg-emerald-600 px-4 py-3 text-left text-xs font-semibold text-white hover:bg-emerald-700 transition-colors duration-150 active:scale-[0.98] min-h-[50px]"
          >
            <span className="inline-flex items-center gap-2.5">
              <MessageCircle className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
              <span>WhatsApp (Chat + Pesan Darurat)</span>
            </span>
            <span className="font-mono text-[11px] opacity-90 tabular-nums">
              {waNum ? `+${waNum}` : 'Belum diatur'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleLaunch('telegram')}
            className="w-full inline-flex items-center justify-between gap-3 rounded-lg bg-sky-600 px-4 py-3 text-left text-xs font-semibold text-white hover:bg-sky-700 transition-colors duration-150 active:scale-[0.98] min-h-[50px]"
          >
            <span className="inline-flex items-center gap-2.5">
              <Send className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
              <span>Telegram (Chat + Salin Pesan)</span>
            </span>
            <span className="font-mono text-[11px] opacity-90 tabular-nums">
              {tgHandle
                ? `@${tgHandle}`
                : waNum
                  ? `+${waNum}`
                  : 'Share Link'}
            </span>
          </button>

          {hasBotConfig && (
            <button
              type="button"
              onClick={() => void handleSendBot()}
              disabled={botBusy}
              className="w-full inline-flex items-center justify-between gap-3 rounded-lg border border-sky-300 bg-sky-50 px-4 py-3 text-left text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-60 transition-colors duration-150 active:scale-[0.98] min-h-[50px]"
            >
              <span className="inline-flex items-center gap-2.5">
                {botBusy ? (
                  <Loader2
                    className="h-4.5 w-4.5 shrink-0 animate-spin text-sky-700"
                    aria-hidden="true"
                  />
                ) : (
                  <Bot className="h-4.5 w-4.5 shrink-0 text-sky-700" aria-hidden="true" />
                )}
                <span>
                  {botBusy
                    ? 'Mengirim via Telegram Bot...'
                    : 'Kirim Langsung via Telegram Bot API'}
                </span>
              </span>
              <span className="font-mono text-[11px] text-sky-700 tabular-nums">
                Chat {caregiver.telegramChatId}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleLaunch('phone')}
            className="w-full inline-flex items-center justify-between gap-3 rounded-lg bg-slate-900 px-4 py-3 text-left text-xs font-semibold text-white hover:bg-slate-800 transition-colors duration-150 active:scale-[0.98] min-h-[50px]"
          >
            <span className="inline-flex items-center gap-2.5">
              <Phone className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
              <span>Telepon Seluler Langsung</span>
            </span>
            <span className="font-mono text-[11px] opacity-90 tabular-nums">
              {caregiver.emergencyPhone.trim() || 'Belum diatur'}
            </span>
          </button>
        </div>

        {/* Inline Feedback */}
        {feedback && (
          <div
            role={feedback.tone === 'err' ? 'alert' : 'status'}
            aria-live="polite"
            className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
              feedback.tone === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-300 bg-rose-50 text-rose-800'
            }`}
          >
            {feedback.tone === 'ok' ? (
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5"
                aria-hidden="true"
              />
            ) : (
              <AlertCircle
                className="h-4 w-4 shrink-0 text-rose-600 mt-0.5"
                aria-hidden="true"
              />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Settings Shortcut Footer */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
          <span className="text-slate-500">
            Ingin ubah nomor WA, Telegram, atau Bot API?
          </span>
          <button
            type="button"
            onClick={handleOpenSettings}
            className="inline-flex items-center gap-1 font-semibold text-slate-900 hover:underline underline-offset-2 shrink-0"
          >
            <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Buka Pengaturan</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
