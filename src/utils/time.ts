const wibTimeFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const wibDateTimeFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** Format Unix epoch ms into HH:mm:ss WIB */
export function formatWibTime(tsMs: number | null): string {
  if (tsMs === null || !Number.isFinite(tsMs)) {
    return '--:--:-- WIB';
  }
  return `${wibTimeFormatter.format(new Date(tsMs)).replace(/\./g, ':')} WIB`;
}

/** Format Unix epoch ms into DD MMM YYYY, HH:mm:ss WIB */
export function formatWibDateTime(tsMs: number | null): string {
  if (tsMs === null || !Number.isFinite(tsMs)) {
    return 'Belum ada data';
  }
  return `${wibDateTimeFormatter.format(new Date(tsMs)).replace(/\./g, ':')} WIB`;
}

/** Format relative age in seconds since last heartbeat */
export function formatElapsedSeconds(elapsedMs: number | null): string {
  if (elapsedMs === null || elapsedMs < 0) return '—';
  const secs = Math.floor(elapsedMs / 1000);
  if (secs < 1) return '<1 dtk lalu';
  if (secs < 60) return `${secs} dtk lalu`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${rem}d lalu`;
}
