interface KpiSparklineProps {
  /** Array of numeric values or null (offline gap) */
  values: ReadonlyArray<number | null>;
  min: number;
  max: number;
  threshold?: number;
  strokeColor?: string;
  thresholdColor?: string;
  ariaLabel: string;
}

/**
 * Lightweight inline SVG Sparkline for KPI Telemetry Cards.
 * Respects connectNulls: false by splitting path segments across null offline slots.
 */
export function KpiSparkline({
  values,
  min,
  max,
  threshold,
  strokeColor = '#0f172a',
  thresholdColor = '#e11d48',
  ariaLabel,
}: KpiSparklineProps) {
  const width = 140;
  const height = 28;
  const padY = 3;
  const range = Math.max(0.001, max - min);

  const toY = (val: number) => {
    const clamped = Math.min(max, Math.max(min, val));
    const ratio = (clamped - min) / range;
    return height - padY - ratio * (height - padY * 2);
  };

  const count = values.length;
  const segments: string[] = [];
  let currentSegment: string[] = [];

  values.forEach((v, idx) => {
    if (v === null || !Number.isFinite(v)) {
      if (currentSegment.length > 0) {
        segments.push(currentSegment.join(' '));
        currentSegment = [];
      }
      return;
    }
    const x = count > 1 ? (idx / (count - 1)) * width : width;
    const y = toY(v);
    const cmd = currentSegment.length === 0 ? 'M' : 'L';
    currentSegment.push(`${cmd}${x.toFixed(1)},${y.toFixed(1)}`);
  });

  if (currentSegment.length > 0) {
    segments.push(currentSegment.join(' '));
  }

  const thresholdY =
    threshold !== undefined && threshold >= min && threshold <= max
      ? toY(threshold)
      : null;

  return (
    <svg
      role="img"
      aria-label={ariaLabel}
      viewBox={`0 0 ${width} ${height}`}
      className="mt-2 h-7 w-full overflow-visible"
      preserveAspectRatio="none"
    >
      {thresholdY !== null && (
        <line
          x1={0}
          y1={thresholdY}
          x2={width}
          y2={thresholdY}
          stroke={thresholdColor}
          strokeWidth={1}
          strokeDasharray="3 3"
          opacity={0.65}
        />
      )}
      {segments.length === 0 ? (
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="#cbd5e1"
          strokeWidth={1}
          strokeDasharray="2 2"
        />
      ) : (
        segments.map((d, idx) => (
          <path
            key={idx}
            d={d}
            fill="none"
            stroke={strokeColor}
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))
      )}
    </svg>
  );
}
