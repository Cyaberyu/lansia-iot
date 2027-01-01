import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { Grid, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Box,
  Crosshair,
  Pause,
  Play,
  RotateCcw,
  Scan,
  Undo2,
  User,
  WifiOff,
} from 'lucide-react';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import { multiplyQuaternions, quaternionToEuler } from '../../utils/math';
import { ElderlyTorsoModel } from './ElderlyTorsoModel';
import { WearableUnitModel } from './WearableUnitModel';

export interface DigitalTwinViewportProps {
  /** Optional compressed .glb asset URL (< 3 MB) for Mode A (Elderly Torso) */
  torsoGlbUrl?: string | null;
  /** Optional compressed .glb asset URL (< 3 MB) for Mode B (Wearable Casing) */
  wearableGlbUrl?: string | null;
}

type OrbitControlsInstance = ComponentRef<typeof OrbitControls>;

const CAMERA_PRESETS: Record<
  'TORSO' | 'WEARABLE',
  { position: [number, number, number]; target: [number, number, number] }
> = {
  TORSO: {
    position: [2.35, 1.82, 3.15],
    target: [0, 0.82, 0],
  },
  WEARABLE: {
    position: [2.15, 1.68, 2.85],
    target: [0, 1.05, 0],
  },
};

function detectWebGlSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return true;
  }
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') ||
          canvas.getContext('webgl') ||
          canvas.getContext('experimental-webgl')),
    );
  } catch {
    return false;
  }
}

interface CanvasErrorBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

interface CanvasErrorBoundaryState {
  hasError: boolean;
}

class CanvasErrorBoundary extends Component<
  CanvasErrorBoundaryProps,
  CanvasErrorBoundaryState
> {
  public override state: CanvasErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): CanvasErrorBoundaryState {
    return { hasError: true };
  }

  public override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function ViewportCameraController({
  mode,
  resetNonce,
  tareVersion,
  controlsRef,
}: {
  mode: 'TORSO' | 'WEARABLE';
  resetNonce: number;
  tareVersion: string;
  controlsRef: RefObject<OrbitControlsInstance | null>;
}) {
  const { camera, invalidate } = useThree();

  useEffect(() => {
    const preset = CAMERA_PRESETS[mode];
    camera.position.set(...preset.position);
    if (controlsRef.current) {
      controlsRef.current.target.set(...preset.target);
      controlsRef.current.update();
    } else {
      camera.lookAt(...preset.target);
    }
    invalidate();
  }, [camera, controlsRef, invalidate, mode, resetNonce]);

  useEffect(() => {
    invalidate();
  }, [invalidate, tareVersion]);

  return null;
}

/**
 * Zero-React-rerender FPS probe updating a plain DOM span every 500ms.
 */
function FpsTelemetryProbe({
  spanRef,
  isPaused,
}: {
  spanRef: RefObject<HTMLSpanElement | null>;
  isPaused: boolean;
}) {
  const frameCountRef = useRef(0);
  const lastSampleTimeRef = useRef(performance.now());

  useEffect(() => {
    if (isPaused && spanRef.current) {
      spanRef.current.textContent = 'PAUSED';
    } else if (!isPaused && spanRef.current) {
      frameCountRef.current = 0;
      lastSampleTimeRef.current = performance.now();
      spanRef.current.textContent = '60 FPS';
    }
  }, [isPaused, spanRef]);

  useFrame(() => {
    if (isPaused) return;
    frameCountRef.current += 1;
    const now = performance.now();
    const elapsed = now - lastSampleTimeRef.current;
    if (elapsed >= 500) {
      const fps = Math.min(60, Math.round((frameCountRef.current * 1000) / elapsed));
      if (spanRef.current) {
        spanRef.current.textContent = `${fps} FPS`;
      }
      frameCountRef.current = 0;
      lastSampleTimeRef.current = now;
    }
  });

  return null;
}

function Static2dFallback({
  mode,
  pitch,
  roll,
  yaw,
  accG,
  isTareActive,
}: {
  mode: 'TORSO' | 'WEARABLE';
  pitch: number | null;
  roll: number | null;
  yaw: number | null;
  accG: number | null;
  isTareActive: boolean;
}) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center bg-slate-50 px-6 text-center">
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-xs max-w-md">
        <p className="text-xs font-semibold text-slate-900">
          Fallback 2D Skematik ({mode === 'TORSO' ? 'Postur Lansia' : 'Unit Wearable'})
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Konteks WebGL tidak tersedia pada perangkat ini. Orientasi BNO055 tetap dipantau secara real-time:
        </p>
        <div className="mt-3 grid grid-cols-4 gap-1.5 font-mono text-xs tabular-nums">
          <div className="rounded border border-slate-200 bg-slate-50 py-1.5">
            <div className="text-[10px] text-slate-500">Pitch</div>
            <div className="font-bold text-slate-900">
              {pitch !== null ? `${pitch.toFixed(1)}°` : '—'}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 py-1.5">
            <div className="text-[10px] text-slate-500">Roll</div>
            <div className="font-bold text-slate-900">
              {roll !== null ? `${roll.toFixed(1)}°` : '—'}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 py-1.5">
            <div className="text-[10px] text-slate-500">Yaw</div>
            <div className="font-bold text-slate-900">
              {yaw !== null ? `${yaw.toFixed(1)}°` : '—'}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 py-1.5">
            <div className="text-[10px] text-slate-500">Acc</div>
            <div className="font-bold text-slate-900">
              {accG !== null ? `${accG.toFixed(2)}g` : '—'}
            </div>
          </div>
        </div>
        {isTareActive && (
          <p className="mt-2 font-mono text-[11px] font-semibold text-sky-700">
            Referensi Zero / Tare Aktif (0°, 0°, 0°)
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * 3D Motion Digital Twin Viewport (Hybrid Mode A: Postur Lansia <-> Mode B: Unit Wearable).
 * Features bright #f8fafc studio lighting, neutral slate floor grid, OrbitControls guardrails,
 * demand/always frameloop pause, Live Hardware BNO055 Zero/Tare calibration, and Framer Motion HUD.
 */
export function DigitalTwinViewport({
  torsoGlbUrl,
  wearableGlbUrl,
}: DigitalTwinViewportProps) {
  const live = useTelemetryStore((s) => s.live);
  const connectionStatus = useTelemetryStore((s) => s.connectionStatus);
  const twinMode = useTelemetryStore((s) => s.twinMode);
  const tareInverseQuat = useTelemetryStore((s) => s.tareInverseQuat);
  const setTwinMode = useTelemetryStore((s) => s.setTwinMode);
  const calibrateZeroTare = useTelemetryStore((s) => s.calibrateZeroTare);
  const resetZeroTare = useTelemetryStore((s) => s.resetZeroTare);

  const [isPaused, setIsPaused] = useState(false);
  const [isTabHidden, setIsTabHidden] = useState(false);
  const [resetViewNonce, setResetViewNonce] = useState(0);
  const [webGlSupported] = useState<boolean>(() => detectWebGlSupport());

  const orbitControlsRef = useRef<OrbitControlsInstance | null>(null);
  const fpsSpanRef = useRef<HTMLSpanElement | null>(null);

  // Mobile/background guardrail: pause WebGL loop automatically when browser tab is inactive
  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsTabHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const handleResetView = useCallback(() => {
    setResetViewNonce((n) => n + 1);
  }, []);

  const isOffline = connectionStatus === 'OFFLINE';
  const isTareActive = tareInverseQuat !== null;
  const isRenderPaused = isPaused || isTabHidden;

  // Compute HUD Euler readout (relative to Zero/Tare reference when Tare is active)
  const displayOrientation = useMemo(() => {
    if (!live) {
      return { pitch: null, roll: null, yaw: null, accG: null };
    }
    if (!tareInverseQuat) {
      return {
        pitch: live.pitch,
        roll: live.roll,
        yaw: live.yaw,
        accG: live.acc_g,
      };
    }
    const taredQuat = multiplyQuaternions(tareInverseQuat, {
      qw: live.qw,
      qx: live.qx,
      qy: live.qy,
      qz: live.qz,
    });
    const euler = quaternionToEuler(taredQuat);
    return {
      pitch: euler.pitch,
      roll: euler.roll,
      yaw: euler.yaw,
      accG: live.acc_g,
    };
  }, [live, tareInverseQuat]);

  const tareVersionKey = tareInverseQuat
    ? `${tareInverseQuat.qw.toFixed(4)}_${tareInverseQuat.qx.toFixed(4)}_${tareInverseQuat.qy.toFixed(4)}_${tareInverseQuat.qz.toFixed(4)}`
    : 'raw';

  const fallbackView = (
    <Static2dFallback
      mode={twinMode}
      pitch={displayOrientation.pitch}
      roll={displayOrientation.roll}
      yaw={displayOrientation.yaw}
      accG={displayOrientation.accG}
      isTareActive={isTareActive}
    />
  );

  return (
    <section
      aria-label="Viewport 3D Motion Digital Twin BNO055"
      className="rounded-xl border border-slate-200 bg-white p-4"
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <Box className="h-4 w-4 text-sky-700" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900">
            3D Motion Digital Twin — Mode Hybrid
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
          {isTareActive && (
            <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 font-semibold text-sky-700">
              <Crosshair className="h-3 w-3" aria-hidden="true" />
              TARE (0°, 0°, 0°)
            </span>
          )}
          <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-600">
            {twinMode === 'TORSO'
              ? 'Mode A · ElderlyTorsoModel'
              : 'Mode B · WearableUnitModel'}
          </span>
        </div>
      </div>

      {/* Studio 3D Viewport Container */}
      <div className="relative mt-3 h-[360px] sm:h-[400px] rounded-lg border border-slate-200 bg-[#f8fafc] overflow-hidden">
        {/* Top Framer Motion HUD: Left Hybrid Toggle + Right Tare, Reset View & Pause 3D */}
        <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 z-30 flex flex-wrap items-start justify-between gap-2">
          {/* Top-Left: Hybrid Toggle (Postur Lansia <-> Unit Wearable) */}
          <div
            role="group"
            aria-label="Pilih mode tampilan 3D Digital Twin"
            className="pointer-events-auto inline-flex items-center rounded-lg border border-slate-200/90 bg-white/95 p-0.5 shadow-xs backdrop-blur-xs"
          >
            {(
              [
                {
                  id: 'TORSO',
                  label: 'Postur Lansia',
                  icon: User,
                },
                {
                  id: 'WEARABLE',
                  label: 'Unit Wearable',
                  icon: Box,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = twinMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTwinMode(tab.id)}
                  aria-pressed={isActive}
                  className={`relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors duration-150 active:scale-[0.97] min-h-[44px] sm:min-h-[32px] ${
                    isActive
                      ? 'text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="twin-hybrid-mode-pill"
                      transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                      className="absolute inset-0 rounded-md bg-slate-900"
                      aria-hidden="true"
                    />
                  )}
                  <Icon
                    className="relative z-10 h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Top-Right: Zero / Tare, Reset Tare, Reset View, Pause 3D / Resume 3D */}
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={calibrateZeroTare}
              disabled={!live}
              title="Simpan invers quaternion BNO055 saat ini sebagai orientasi referensi lurus (0°, 0°, 0°)"
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold shadow-xs backdrop-blur-xs transition-colors duration-150 active:scale-[0.97] min-h-[44px] sm:min-h-[32px] disabled:opacity-50 disabled:cursor-not-allowed ${
                isTareActive
                  ? 'border-sky-300 bg-sky-50/95 text-sky-800 hover:bg-sky-100'
                  : 'border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Zero / Tare</span>
            </button>

            <button
              type="button"
              onClick={resetZeroTare}
              disabled={!isTareActive}
              title="Hapus kalibrasi Tare dan kembalikan ke quaternion mentah BNO055"
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold shadow-xs backdrop-blur-xs transition-colors duration-150 active:scale-[0.97] min-h-[44px] sm:min-h-[32px] ${
                isTareActive
                  ? 'border-slate-300 bg-white/95 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  : 'border-slate-200/70 bg-slate-100/80 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Undo2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Reset Tare</span>
            </button>

            <button
              type="button"
              onClick={handleResetView}
              title="Kembalikan sudut kamera 3D ke posisi standar"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white/95 px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-xs backdrop-blur-xs hover:bg-slate-100 hover:text-slate-900 transition-colors duration-150 active:scale-[0.97] min-h-[44px] sm:min-h-[32px]"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Reset View</span>
            </button>

            <button
              type="button"
              onClick={() => setIsPaused((prev) => !prev)}
              aria-pressed={isPaused}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-semibold shadow-xs backdrop-blur-xs transition-colors duration-150 active:scale-[0.97] min-h-[44px] sm:min-h-[32px] ${
                isPaused
                  ? 'border-amber-300 bg-amber-50/95 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {isPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Resume 3D</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Pause 3D</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* React Three Fiber Studio Canvas */}
        {webGlSupported ? (
          <CanvasErrorBoundary fallback={fallbackView}>
            <Canvas
              dpr={[1, 1.5]}
              frameloop={isRenderPaused ? 'demand' : 'always'}
              camera={{ position: [2.35, 1.82, 3.15], fov: 42, near: 0.1, far: 45 }}
              gl={{ antialias: true, powerPreference: 'high-performance' }}
            >
              <color attach="background" args={['#f8fafc']} />
              <fog attach="fog" args={['#f8fafc', 11, 22]} />

              {/* Clean Studio Lighting (DESIGN.md §4.3: ambient ~0.7 + directional ~0.9, no bloom) */}
              <ambientLight intensity={0.72} />
              <directionalLight position={[4.5, 7.5, 5.5]} intensity={0.9} />
              <directionalLight
                position={[-3.5, 3.5, -3.5]}
                intensity={0.28}
                color="#f1f5f9"
              />

              {/* Neutral Slate Floor Grid */}
              <Grid
                position={[0, 0, 0]}
                args={[14, 14]}
                cellSize={0.5}
                cellThickness={0.65}
                cellColor="#cbd5e1"
                sectionSize={2}
                sectionThickness={1.05}
                sectionColor="#94a3b8"
                fadeDistance={13}
                fadeStrength={1.2}
                infiniteGrid
              />

              {twinMode === 'TORSO' ? (
                <ElderlyTorsoModel glbUrl={torsoGlbUrl} />
              ) : (
                <WearableUnitModel glbUrl={wearableGlbUrl} />
              )}

              <OrbitControls
                ref={orbitControlsRef}
                makeDefault
                enablePan={false}
                enableDamping
                dampingFactor={0.08}
                minDistance={1.65}
                maxDistance={6.8}
                minPolarAngle={0.16}
                maxPolarAngle={Math.PI / 2 - 0.04}
              />

              <ViewportCameraController
                mode={twinMode}
                resetNonce={resetViewNonce}
                tareVersion={tareVersionKey}
                controlsRef={orbitControlsRef}
              />

              <FpsTelemetryProbe
                spanRef={fpsSpanRef}
                isPaused={isRenderPaused}
              />
            </Canvas>
          </CanvasErrorBoundary>
        ) : (
          fallbackView
        )}

        {/* Bottom HUD: Left Angle & Acc Readout (tabular-nums) + Right FPS & Asset Slot Badge */}
        <div className="pointer-events-none absolute bottom-2.5 left-2.5 right-2.5 z-30 flex flex-wrap items-center justify-between gap-2">
          <motion.div
            layout="position"
            transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
            className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border border-slate-200/95 bg-white/95 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 shadow-xs backdrop-blur-xs tabular-nums"
          >
            {isTareActive && (
              <span className="rounded bg-sky-100 px-1.5 py-0.2 text-[10px] font-bold text-sky-800">
                TARE
              </span>
            )}
            <span>
              Pitch{' '}
              <strong className="text-slate-900">
                {displayOrientation.pitch !== null
                  ? `${displayOrientation.pitch >= 0 ? '+' : ''}${displayOrientation.pitch.toFixed(1)}°`
                  : '—'}
              </strong>
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>
              Roll{' '}
              <strong className="text-slate-900">
                {displayOrientation.roll !== null
                  ? `${displayOrientation.roll >= 0 ? '+' : ''}${displayOrientation.roll.toFixed(1)}°`
                  : '—'}
              </strong>
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>
              Yaw{' '}
              <strong className="text-slate-900">
                {displayOrientation.yaw !== null
                  ? `${displayOrientation.yaw.toFixed(1)}°`
                  : '—'}
              </strong>
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>
              Acc{' '}
              <strong className="text-slate-900">
                {displayOrientation.accG !== null
                  ? `${displayOrientation.accG.toFixed(2)} g`
                  : '—'}
              </strong>
            </span>
          </motion.div>

          <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-200/90 bg-white/90 px-2 py-1 font-mono text-[11px] text-slate-600 shadow-xs backdrop-blur-xs tabular-nums">
            <Scan className="h-3 w-3 text-slate-400" aria-hidden="true" />
            <span ref={fpsSpanRef} className="font-semibold text-slate-800">
              60 FPS
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="hidden sm:inline text-slate-500">.glb ready</span>
          </div>
        </div>

        {/* Clean Dimmed OFFLINE Overlay (DESIGN.md §4.3) */}
        <AnimatePresence>
          {isOffline && (
            <motion.div
              key="offline-3d-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1.5px]"
            >
              <div
                role="status"
                className="inline-flex items-center gap-2 rounded-lg border border-rose-300 bg-white/98 px-4 py-2.5 text-xs font-bold text-rose-700 shadow-sm"
              >
                <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>DATA TERPUTUS — POSISI TERAKHIR</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
