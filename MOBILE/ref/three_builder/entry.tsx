import React, { useEffect, useRef, useState, type ComponentRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Grid, OrbitControls } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { ElderlyTorsoModel } from '../three/ElderlyTorsoModel';
import { WearableUnitModel } from '../three/WearableUnitModel';
import {
  applyExternalUpdate,
  calibrateMobileTare,
  resetMobileTare,
  subscribeMobileTwin,
  useTelemetryStore,
  type TwinMode,
} from './storeShim';

type OrbitControlsInstance = ComponentRef<typeof OrbitControls>;

const CAMERA_PRESETS: Record<
  TwinMode,
  { position: [number, number, number]; target: [number, number, number] }
> = {
  TORSO: {
    position: [2.15, 1.72, 2.85],
    target: [0, 0.85, 0],
  },
  WEARABLE: {
    position: [1.95, 1.55, 2.55],
    target: [0, 1.05, 0],
  },
};

declare global {
  interface Window {
    updateTwinState?: (payload: Record<string, unknown>) => void;
    resetTwinCamera?: () => void;
    calibrateTwinTare?: () => boolean;
    resetTwinTare?: () => void;
  }
}

function CameraPresetSync({
  mode,
  resetNonce,
  controlsRef,
}: {
  mode: TwinMode;
  resetNonce: number;
  controlsRef: React.RefObject<OrbitControlsInstance | null>;
}) {
  const { camera } = useThree();

  useEffect(() => {
    const preset = CAMERA_PRESETS[mode];
    camera.position.set(...preset.position);
    if (controlsRef.current) {
      controlsRef.current.target.set(...preset.target);
      controlsRef.current.update();
    } else {
      camera.lookAt(...preset.target);
    }
  }, [camera, controlsRef, mode, resetNonce]);

  return null;
}

function CanvasBgSync({ transparent, bgHex }: { transparent: boolean; bgHex: string }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    if (transparent) {
      scene.background = null;
      gl.setClearColor(0x000000, 0);
    } else {
      gl.setClearColor(bgHex, 1);
    }
  }, [gl, scene, transparent, bgHex]);
  return null;
}

function MobileDigitalTwinApp() {
  const initial = useTelemetryStore.getState();
  const [mode, setMode] = useState<TwinMode>(initial.twinMode);
  const [isDark, setIsDark] = useState<boolean>(initial.isDark);
  const [transparent, setTransparent] = useState<boolean>(initial.transparent);
  const [hideGrid, setHideGrid] = useState<boolean>(initial.hideGrid);
  const [autoRotate, setAutoRotate] = useState<boolean>(initial.autoRotate);
  const [resetNonce, setResetNonce] = useState<number>(0);
  const controlsRef = useRef<OrbitControlsInstance | null>(null);

  useEffect(() => {
    const unsub = subscribeMobileTwin(() => {
      const s = useTelemetryStore.getState();
      setMode(s.twinMode);
      setIsDark(s.isDark);
      setTransparent(s.transparent);
      setHideGrid(s.hideGrid);
      setAutoRotate(s.autoRotate);
    });

    window.updateTwinState = (payload) => {
      applyExternalUpdate(payload as Parameters<typeof applyExternalUpdate>[0]);
    };
    window.resetTwinCamera = () => {
      setResetNonce((n) => n + 1);
    };
    window.calibrateTwinTare = () => calibrateMobileTare();
    window.resetTwinTare = () => resetMobileTare();

    return () => {
      unsub();
    };
  }, []);

  const bgHex = isDark ? '#0E131D' : '#F3EEE0';
  const cellHex = isDark ? '#334155' : '#D5CCB6';
  const sectionHex = isDark ? '#475569' : '#AFA58E';

  return (
    <div style={{ width: '100%', height: '100%', background: transparent ? 'transparent' : bgHex, overflow: 'hidden', touchAction: 'none' }}>
      <Canvas
        dpr={[1, 1.5]}
        frameloop="always"
        camera={{ position: CAMERA_PRESETS.TORSO.position, fov: 42, near: 0.1, far: 45 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      >
        <CanvasBgSync transparent={transparent} bgHex={bgHex} />
        {!transparent && <color attach="background" args={[bgHex]} />}
        {!transparent && <fog attach="fog" args={[bgHex, 11, 22]} />}

        <ambientLight intensity={isDark ? 0.85 : 0.82} />
        <directionalLight position={[4.5, 7.5, 5.5]} intensity={1.0} />
        <directionalLight position={[-3.5, 3.5, -3.5]} intensity={0.36} color="#f1f5f9" />

        {!hideGrid && (
          <Grid
            position={[0, 0, 0]}
            args={[14, 14]}
            cellSize={0.5}
            cellThickness={0.65}
            cellColor={cellHex}
            sectionSize={2}
            sectionThickness={1.05}
            sectionColor={sectionHex}
            fadeDistance={13}
            fadeStrength={1.2}
            infiniteGrid
          />
        )}

        {mode === 'TORSO' ? <ElderlyTorsoModel /> : <WearableUnitModel />}

        <OrbitControls
          ref={controlsRef}
          makeDefault
          enablePan={false}
          enableDamping
          dampingFactor={0.08}
          autoRotate={autoRotate}
          autoRotateSpeed={1.6}
          minDistance={1.55}
          maxDistance={6.2}
          minPolarAngle={0.16}
          maxPolarAngle={Math.PI / 2 - 0.04}
        />

        <CameraPresetSync
          mode={mode}
          resetNonce={resetNonce}
          controlsRef={controlsRef}
        />
      </Canvas>
    </div>
  );
}

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(
      window.WebGLRenderingContext &&
      (c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'))
    );
  } catch {
    return false;
  }
}

const rootEl = document.getElementById('web3d-root') || document.getElementById('root');
if (rootEl && hasWebGL()) {
  createRoot(rootEl).render(<MobileDigitalTwinApp />);
}
