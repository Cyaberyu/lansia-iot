import type {
  CaregiverContactSettings,
  DeviceState,
  EmergencyContactChannel,
  LiveTelemetry,
} from '../types/telemetry';
import { computeTiltAngleDeg } from './math';
import { formatWibTime } from './time';

const DEVICE_STATE_LABEL_ID: Record<DeviceState, string> = {
  MONITORING: 'AMAN',
  PRE_ALARM_15S: 'PRE-ALARM (15 DTK)',
  FALL_ALERT: 'JATUH TERDETEKSI',
  SOS_MANUAL: 'SOS DARURAT',
  CANCELLED: 'DIBATALKAN',
};

export const EMERGENCY_CHANNEL_OPTIONS: Array<{
  id: EmergencyContactChannel;
  label: string;
  shortLabel: string;
}> = [
  { id: 'ask', label: 'Pilih Saat Diklik (Tel / WA / TG)', shortLabel: 'Pilih Saat Diklik' },
  { id: 'whatsapp', label: 'Langsung WhatsApp (wa.me)', shortLabel: 'WhatsApp' },
  { id: 'telegram', label: 'Langsung Telegram (t.me)', shortLabel: 'Telegram' },
  { id: 'phone', label: 'Langsung Telepon Seluler (tel:)', shortLabel: 'Telepon' },
];

/**
 * Normalizes Indonesian phone numbers (`08...` -> `628...`, strips non-digits).
 * Identical to `ContactService.normalizeIndonesianPhone()` in the Flutter app.
 */
export function normalizeIndonesianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  return digits;
}

/**
 * Strips leading `@` and whitespace from Telegram handles.
 */
export function normalizeTelegramHandle(raw: string): string {
  return raw.trim().replace(/^@+/, '').replace(/\s+/g, '');
}

/**
 * Builds the standardized LanSia IoT emergency report text matching the Flutter app.
 */
export function buildEmergencyMessage(params: {
  deviceId: string;
  live: LiveTelemetry | null;
  elderlyName?: string;
}): string {
  const { deviceId, live, elderlyName } = params;
  const cleanName = elderlyName?.trim() ?? '';
  const subject = cleanName ? `${cleanName} (${deviceId})` : deviceId;

  if (!live) {
    const nowTime = formatWibTime(Date.now());
    return `[LanSia IoT] Pengecekan kondisi ${subject} (${nowTime}) — Perangkat sedang tidak mengirim data live. Mohon segera cek kondisi lansia.`;
  }

  const timeStr = formatWibTime(live.ts_ms);
  const stateLabel = DEVICE_STATE_LABEL_ID[live.device_state] ?? live.device_state;
  const tiltDeg = computeTiltAngleDeg(live.pitch, live.roll);

  return `[LanSia IoT] Status ${stateLabel} pada ${subject} (${timeStr}) — Acc ${live.acc_g.toFixed(2)}g, Miring ${tiltDeg.toFixed(1)}°, Baterai ${live.batt_pct}%. Mohon segera cek kondisi lansia.`;
}

export function buildWhatsAppUrl(phoneRaw: string, message: string): string | null {
  const waNum = normalizeIndonesianPhone(phoneRaw);
  if (!waNum) return null;
  const url = new URL(`https://wa.me/${waNum}`);
  url.searchParams.set('text', message);
  return url.toString();
}

export function buildTelegramDirectUrl(
  telegramHandle: string,
  phoneRaw: string,
): string | null {
  const cleanHandle = normalizeTelegramHandle(telegramHandle);
  if (cleanHandle) {
    return `https://t.me/${encodeURIComponent(cleanHandle)}`;
  }
  const waNum = normalizeIndonesianPhone(phoneRaw);
  if (waNum) {
    return `https://t.me/+${waNum}`;
  }
  return null;
}

export function buildTelegramShareUrl(message: string): string {
  const url = new URL('https://t.me/share/url');
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://lansia-iot-tubes-26.web.app';
  url.searchParams.set('url', origin);
  url.searchParams.set('text', message);
  return url.toString();
}

export function buildPhoneDialUrl(phoneRaw: string): string | null {
  const trimmed = phoneRaw.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[^\d+]/g, '');
  if (!cleaned) return null;
  return `tel:${cleaned}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface LaunchContactResult {
  ok: boolean;
  message: string;
  copiedToClipboard?: boolean;
}

/**
 * Opens WhatsApp, Telegram, or Phone Dialer safely in a new tab/handler.
 * For Telegram direct chat (`t.me/username`), copies the emergency message to clipboard
 * first so the caregiver can paste immediately in the opened chat.
 */
export async function launchEmergencyChannel(params: {
  channel: Exclude<EmergencyContactChannel, 'ask'>;
  contact: CaregiverContactSettings;
  deviceId: string;
  live: LiveTelemetry | null;
}): Promise<LaunchContactResult> {
  const { channel, contact, deviceId, live } = params;
  const msg = buildEmergencyMessage({
    deviceId,
    live,
    elderlyName: contact.elderlyName,
  });

  if (channel === 'whatsapp') {
    const waUrl = buildWhatsAppUrl(contact.emergencyPhone, msg);
    if (!waUrl) {
      return {
        ok: false,
        message:
          'Nomor WhatsApp belum diisi. Atur nomor di tab Pengaturan & Kontak.',
      };
    }
    window.open(waUrl, '_blank', 'noopener,noreferrer');
    return {
      ok: true,
      message: 'WhatsApp dibuka dengan teks laporan darurat otomatis.',
    };
  }

  if (channel === 'telegram') {
    const copied = await copyTextToClipboard(msg);
    const directUrl = buildTelegramDirectUrl(
      contact.telegramHandle,
      contact.emergencyPhone,
    );
    const targetUrl = directUrl ?? buildTelegramShareUrl(msg);
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
    return {
      ok: true,
      copiedToClipboard: copied,
      message: directUrl
        ? copied
          ? 'Telegram dibuka & pesan darurat disalin ke clipboard (siap paste).'
          : 'Chat Telegram dibuka.'
        : 'Telegram Share dibuka dengan pesan darurat otomatis.',
    };
  }

  const telUrl = buildPhoneDialUrl(contact.emergencyPhone);
  if (!telUrl) {
    return {
      ok: false,
      message:
        'Nomor telepon darurat belum diisi. Atur nomor di tab Pengaturan & Kontak.',
    };
  }
  window.location.href = telUrl;
  return {
    ok: true,
    message: `Membuka dialer telepon untuk ${contact.emergencyPhone}.`,
  };
}

export interface TelegramBotSendResult {
  ok: boolean;
  message: string;
  latencyMs?: number;
}

/**
 * Sends a direct message via Telegram Bot API (`sendMessage`) when Bot Token & Chat ID
 * are configured locally by the user.
 */
export async function sendTelegramBotMessage(params: {
  botToken: string;
  chatId: string;
  text: string;
}): Promise<TelegramBotSendResult> {
  const token = params.botToken.trim();
  const chatId = params.chatId.trim();

  if (!token || !chatId) {
    return {
      ok: false,
      message: 'Bot Token dan Chat ID Telegram wajib diisi terlebih dahulu.',
    };
  }

  const startedAt = performance.now();
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: params.text,
          disable_web_page_preview: true,
        }),
      },
    );

    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
    } | null;

    if (!res.ok || !json?.ok) {
      return {
        ok: false,
        latencyMs,
        message:
          json?.description
            ? `Telegram API error: ${json.description}`
            : `Gagal mengirim ke Telegram (HTTP ${res.status}).`,
      };
    }

    return {
      ok: true,
      latencyMs,
      message: `Pesan darurat terkirim ke Telegram Chat ID ${chatId}.`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Gagal menghubungi Telegram Bot API: ${err.message}`
          : 'Gagal menghubungi Telegram Bot API (cek koneksi internet).',
    };
  }
}

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function sendBrowserEmergencyNotification(params: {
  title: string;
  body: string;
  tag?: string;
}): boolean {
  if (!isBrowserNotificationSupported()) return false;
  if (window.Notification.permission !== 'granted') return false;
  try {
    new window.Notification(params.title, {
      body: params.body,
      tag: params.tag ?? 'lansia-iot-alert',
      requireInteraction: true,
    });
    return true;
  } catch {
    return false;
  }
}
