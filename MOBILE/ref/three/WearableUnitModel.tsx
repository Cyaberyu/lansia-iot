import { useEffect, useMemo, useRef } from 'react';
import { RoundedBox } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import type { HardwareButton } from '../../types/telemetry';
import {
  drawVirtualSt7789Screen,
  writeTargetThreeQuaternion,
} from './kinematics';
import { ModelAssetSlot } from './ModelAssetSlot';

export interface WearableUnitModelProps {
  /** Optional compressed .glb asset (< 3 MB) of the 3D-printed CAD enclosure */
  glbUrl?: string | null;
}

const SLERP_ALPHA = 0.14;
const UNIT_CENTER_Y = 1.05;

interface ButtonExtenderSpec {
  id: Exclude<HardwareButton, 'NONE'>;
  label: string;
  x: number;
  y: number;
  capColor: string;
  ringColor: string;
}

const BUTTON_EXTENDERS: ButtonExtenderSpec[] = [
  {
    id: 'UP',
    label: 'UP',
    x: -0.34,
    y: -0.22,
    capColor: '#1e293b',
    ringColor: '#93c5fd',
  },
  {
    id: 'DOWN',
    label: 'DN',
    x: -0.34,
    y: -0.56,
    capColor: '#1e293b',
    ringColor: '#93c5fd',
  },
  {
    id: 'OK',
    label: 'OK',
    x: 0.0,
    y: -0.39,
    capColor: '#0f172a',
    ringColor: '#e2e8f0',
  },
  {
    id: 'BACK',
    label: 'BACK',
    x: 0.34,
    y: -0.22,
    capColor: '#0369a1',
    ringColor: '#bae6fd',
  },
  {
    id: 'START',
    label: 'SOS',
    x: 0.34,
    y: -0.56,
    capColor: '#dc2626',
    ringColor: '#fecdd3',
  },
];

function createBrandPlateTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1e40af';
    ctx.fillRect(0, 0, 512, 128);

    ctx.strokeStyle = 'rgba(191, 219, 254, 0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, 500, 116);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 46px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('LanSia IoT', 24, 52);

    ctx.fillStyle = '#bfdbfe';
    ctx.font = '600 22px "JetBrains Mono", monospace';
    ctx.fillText('ESP32 · BNO055 · CAT24C256', 26, 96);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createButtonCapTexture(
  label: string,
  bgHex: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, 128, 128);

    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(64, 64, 54, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 34px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 64, 66);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createAxisBadgeTexture(
  text: string,
  bgHex: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 96, 64);
    ctx.fillStyle = bgHex;
    ctx.beginPath();
    ctx.roundRect(6, 8, 84, 48, 12);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 28px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 48, 33);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Mode B — Unit Wearable LanSia IoT:
 * Procedural CAD replication of the blue 3D-printed LanSia IoT waist enclosure:
 * - Blue main casing + integrated rear belt loop slots + top snap/screw lid
 * - Virtual ST7789 1.3" IPS TFT screen synced live with device_state & countdown
 * - 5 physical button extenders (UP, DOWN, BACK, OK, START) with active press motion
 * - Local XYZ coordinate axes (+X Red, +Y Emerald, +Z Sky)
 * - Dynamic acc_g force vector arrow scaling via THREE.MathUtils.lerp
 * - Propagating acoustic sound wave rings when buzzer_on === true
 */
export function WearableUnitModel({ glbUrl }: WearableUnitModelProps) {
  const unitGroupRef = useRef<THREE.Group>(null);
  const accShaftRef = useRef<THREE.Mesh>(null);
  const accConeRef = useRef<THREE.Mesh>(null);
  const accShaftMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const accConeMatRef = useRef<THREE.MeshStandardMaterial>(null);

  const buttonGroupRefs = useRef<
    Partial<Record<Exclude<HardwareButton, 'NONE'>, THREE.Group | null>>
  >({});

  const soundWaveRefs = useRef<Array<THREE.Mesh | null>>([null, null, null]);
  const soundWaveMatRefs = useRef<Array<THREE.MeshBasicMaterial | null>>([
    null,
    null,
    null,
  ]);

  // Pre-allocated math objects for 60 FPS loop
  const currentQuatRef = useRef(new THREE.Quaternion());
  const targetQuatRef = useRef(new THREE.Quaternion());
  const scratchTareRef = useRef(new THREE.Quaternion());
  const scratchRawRef = useRef(new THREE.Quaternion());

  const smoothedAccLengthRef = useRef(1.15);
  const buzzerWaveIntensityRef = useRef(0);
  const buzzerPhaseRef = useRef(0);
  const lastScreenSignatureRef = useRef('');

  // Dynamic Canvas2D textures (100% offline, zero external font fetches)
  const brandTexture = useMemo(() => createBrandPlateTexture(), []);

  const buttonCapTextures = useMemo(
    () =>
      Object.fromEntries(
        BUTTON_EXTENDERS.map((btn) => [
          btn.id,
          createButtonCapTexture(btn.label, btn.capColor),
        ]),
      ) as Record<Exclude<HardwareButton, 'NONE'>, THREE.CanvasTexture>,
    [],
  );

  const axisTextures = useMemo(
    () => ({
      x: createAxisBadgeTexture('+X', '#dc2626'),
      y: createAxisBadgeTexture('+Y', '#16a34a'),
      z: createAxisBadgeTexture('+Z', '#0284c7'),
      acc: createAxisBadgeTexture('acc_g', '#d97706'),
    }),
    [],
  );

  const tftCanvasBundle = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      drawVirtualSt7789Screen(ctx, 256, 'MONITORING', 1.02, 84, 0, false, false);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return { canvas, ctx, texture };
  }, []);

  // Clean GPU texture disposal on unmount
  useEffect(() => {
    return () => {
      brandTexture.dispose();
      tftCanvasBundle.texture.dispose();
      Object.values(buttonCapTextures).forEach((t) => t.dispose());
      Object.values(axisTextures).forEach((t) => t.dispose());
    };
  }, [axisTextures, brandTexture, buttonCapTextures, tftCanvasBundle]);

  useFrame((_, delta) => {
    const store = useTelemetryStore.getState();
    const { live, config, connectionStatus, tareInverseQuat } = store;

    writeTargetThreeQuaternion(
      live,
      tareInverseQuat,
      targetQuatRef.current,
      scratchTareRef.current,
      scratchRawRef.current,
    );

    // Smooth orientation slerp (DESIGN.md §4.3)
    currentQuatRef.current.slerp(targetQuatRef.current, SLERP_ALPHA);
    if (unitGroupRef.current) {
      unitGroupRef.current.quaternion.copy(currentQuatRef.current);
    }

    const deviceState = live?.device_state ?? 'MONITORING';
    const accG = live?.acc_g ?? 1.0;
    const battPct = live?.batt_pct ?? 84;
    const countdownRemS = live?.countdown_rem_s ?? 0;
    const buzzerOn = Boolean(live?.buzzer_on);
    const isOffline = connectionStatus === 'OFFLINE';
    const lastButton = live?.last_button ?? 'NONE';

    // Redraw virtual ST7789 TFT texture ONLY when displayed values change
    const roundedAcc = Math.round(accG * 20) / 20;
    const screenSig = `${deviceState}|${roundedAcc.toFixed(2)}|${battPct}|${countdownRemS}|${buzzerOn ? 1 : 0}|${isOffline ? 1 : 0}`;
    if (screenSig !== lastScreenSignatureRef.current && tftCanvasBundle.ctx) {
      lastScreenSignatureRef.current = screenSig;
      drawVirtualSt7789Screen(
        tftCanvasBundle.ctx,
        256,
        deviceState,
        accG,
        battPct,
        countdownRemS,
        buzzerOn,
        isOffline,
      );
      tftCanvasBundle.texture.needsUpdate = true;
    }

    // Physical 5-button extender press interpolation
    for (const btn of BUTTON_EXTENDERS) {
      const grp = buttonGroupRefs.current[btn.id];
      if (!grp) continue;
      const targetZ = lastButton === btn.id ? 0.342 : 0.372;
      grp.position.z = THREE.MathUtils.lerp(grp.position.z, targetZ, 0.24);
    }

    // Dynamic acc_g force vector arrow scaling via THREE.MathUtils.lerp
    const targetArrowLen = THREE.MathUtils.clamp(0.85 + accG * 0.36, 1.0, 2.45);
    smoothedAccLengthRef.current = THREE.MathUtils.lerp(
      smoothedAccLengthRef.current,
      targetArrowLen,
      0.18,
    );

    const arrowLen = smoothedAccLengthRef.current;
    if (accShaftRef.current && accConeRef.current) {
      accShaftRef.current.scale.set(1, arrowLen, 1);
      accShaftRef.current.position.y = arrowLen / 2;
      accConeRef.current.position.y = arrowLen + 0.08;
    }

    const isSpike = accG >= config.acc_threshold_g;
    const vectorHex = isSpike ? '#e11d48' : '#d97706';
    if (accShaftMatRef.current && accConeMatRef.current) {
      accShaftMatRef.current.color.set(vectorHex);
      accConeMatRef.current.color.set(vectorHex);
    }

    // Propagating acoustic sound wave rings when buzzer_on === true
    buzzerWaveIntensityRef.current = THREE.MathUtils.lerp(
      buzzerWaveIntensityRef.current,
      buzzerOn ? 1 : 0,
      Math.min(1, delta * 6),
    );

    const waveAmp = buzzerWaveIntensityRef.current;
    if (waveAmp > 0.02) {
      buzzerPhaseRef.current = (buzzerPhaseRef.current + delta * 1.85) % 1;
      for (let i = 0; i < 3; i += 1) {
        const mesh = soundWaveRefs.current[i];
        const mat = soundWaveMatRefs.current[i];
        if (!mesh || !mat) continue;

        mesh.visible = true;
        const phase = (buzzerPhaseRef.current + i / 3) % 1;
        const scale = 0.65 + phase * 1.85;
        mesh.scale.set(scale, scale, 1);
        mat.opacity = (1 - phase) * 0.78 * waveAmp;
      }
    } else {
      for (let i = 0; i < 3; i += 1) {
        const mesh = soundWaveRefs.current[i];
        if (mesh) mesh.visible = false;
      }
    }
  });

  return (
    <group name="wearable-unit-digital-twin">
      {/* Subtle Studio Pedestal Shadow Ring on Floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
        <circleGeometry args={[0.85, 48]} />
        <meshBasicMaterial color="#e2e8f0" transparent opacity={0.5} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0]}>
        <ringGeometry args={[0.82, 0.86, 48]} />
        <meshBasicMaterial
          color="#cbd5e1"
          transparent
          opacity={0.8}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Main Rotating Wearable Unit Group driven by BNO055 Quaternion */}
      <group ref={unitGroupRef} position={[0, UNIT_CENTER_Y, 0]}>
        <ModelAssetSlot glbUrl={glbUrl}>
          {/* 1. Main 3D-Printed Blue Lower Housing (PLA/PETG Royal Blue) */}
          <RoundedBox
            args={[1.46, 1.82, 0.56]}
            radius={0.1}
            smoothness={4}
            position={[0, 0, -0.04]}
          >
            <meshStandardMaterial
              color="#1d4ed8"
              roughness={0.42}
              metalness={0.08}
            />
          </RoundedBox>

          {/* Parting Seam Groove between Main Housing & Snap/Screw Top Lid */}
          <RoundedBox
            args={[1.48, 1.84, 0.035]}
            radius={0.1}
            smoothness={4}
            position={[0, 0, 0.235]}
          >
            <meshStandardMaterial color="#1e3a8a" roughness={0.6} />
          </RoundedBox>

          {/* 2. Top Front Lid (Tutup Atas Cetak 3D) */}
          <RoundedBox
            args={[1.46, 1.82, 0.14]}
            radius={0.08}
            smoothness={4}
            position={[0, 0, 0.285]}
          >
            <meshStandardMaterial
              color="#2563eb"
              roughness={0.38}
              metalness={0.08}
            />
          </RoundedBox>

          {/* 4 Stainless M2.5 Corner Screw Bosses on Top Lid */}
          {(
            [
              [-0.58, 0.76],
              [0.58, 0.76],
              [-0.58, -0.76],
              [0.58, -0.76],
            ] as const
          ).map(([sx, sy], idx) => (
            <mesh
              key={`screw-${idx}`}
              position={[sx, sy, 0.352]}
              rotation={[Math.PI / 2, 0, 0]}
            >
              <cylinderGeometry args={[0.042, 0.042, 0.018, 16]} />
              <meshStandardMaterial
                color="#cbd5e1"
                roughness={0.28}
                metalness={0.72}
              />
            </mesh>
          ))}

          {/* Rear Left & Right Belt Clip Slots (Slot Sabuk Pinggang) */}
          {([-1, 1] as const).map((side) => (
            <group key={`belt-slot-${side}`} position={[side * 0.81, 0, -0.18]}>
              {/* Outer 3D-printed loop ear */}
              <RoundedBox
                args={[0.18, 1.06, 0.14]}
                radius={0.03}
                smoothness={3}
              >
                <meshStandardMaterial color="#1e40af" roughness={0.46} />
              </RoundedBox>
              {/* Dark recessed strap pass-through slot */}
              <RoundedBox
                args={[0.075, 0.82, 0.15]}
                radius={0.012}
                smoothness={2}
                position={[side * 0.012, 0, 0]}
              >
                <meshStandardMaterial color="#0f172a" roughness={0.8} />
              </RoundedBox>
            </group>
          ))}

          {/* Bottom USB-C Charging Port Cutout */}
          <RoundedBox
            args={[0.26, 0.06, 0.11]}
            radius={0.02}
            smoothness={2}
            position={[0, -0.905, 0]}
          >
            <meshStandardMaterial
              color="#334155"
              roughness={0.4}
              metalness={0.5}
            />
          </RoundedBox>

          {/* Piezo Buzzer Acoustic Vent Grill Slots (Top-Right GPIO 15) */}
          {[-0.06, 0, 0.06].map((offsetY, idx) => (
            <RoundedBox
              key={`grill-${idx}`}
              args={[0.18, 0.024, 0.02]}
              radius={0.008}
              smoothness={2}
              position={[0.46, 0.56 + offsetY, 0.354]}
            >
              <meshStandardMaterial color="#0f172a" roughness={0.75} />
            </RoundedBox>
          ))}

          {/* Silkscreen / Embossed Brand Plate: "LanSia IoT" */}
          <mesh position={[-0.1, 0.75, 0.357]}>
            <planeGeometry args={[0.88, 0.22]} />
            <meshStandardMaterial map={brandTexture} roughness={0.35} />
          </mesh>
        </ModelAssetSlot>

        {/* 3. Virtual ST7789 1.3" IPS TFT Screen (Synced Live with DeviceState) */}
        <group position={[0, 0.24, 0.356]}>
          {/* Recessed Matte Black Bezel */}
          <RoundedBox args={[0.84, 0.84, 0.024]} radius={0.035} smoothness={3}>
            <meshStandardMaterial color="#0f172a" roughness={0.32} />
          </RoundedBox>
          {/* Active IPS LCD Surface */}
          <mesh position={[0, 0, 0.014]}>
            <planeGeometry args={[0.74, 0.74]} />
            <meshBasicMaterial map={tftCanvasBundle.texture} />
          </mesh>
        </group>

        {/* 4. 5 Physical Button Extenders (UP, DOWN, OK, BACK, START) */}
        {BUTTON_EXTENDERS.map((btn) => (
          <group key={btn.id}>
            {/* Fixed Guide Collar on Top Lid */}
            <mesh
              position={[btn.x, btn.y, 0.355]}
              rotation={[Math.PI / 2, 0, 0]}
            >
              <cylinderGeometry args={[0.125, 0.132, 0.022, 24]} />
              <meshStandardMaterial color={btn.ringColor} roughness={0.4} />
            </mesh>

            {/* Movable 3D-Printed Button Extender Plunger */}
            <group
              ref={(el) => {
                buttonGroupRefs.current[btn.id] = el;
              }}
              position={[btn.x, btn.y, 0.372]}
            >
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.104, 0.108, 0.065, 24]} />
                <meshStandardMaterial color={btn.capColor} roughness={0.35} />
              </mesh>
              {/* Tactile Label Face */}
              <mesh position={[0, 0, 0.034]}>
                <circleGeometry args={[0.1, 24]} />
                <meshBasicMaterial map={buttonCapTextures[btn.id]} />
              </mesh>
            </group>
          </group>
        ))}

        {/* 5. Local BNO055 XYZ Coordinate Axes (+X Red, +Y Emerald, +Z Sky) */}
        <group name="bno055-xyz-axes">
          {/* +X Axis (Right) */}
          <group position={[0.75, 0, 0]}>
            <mesh position={[0.38, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
              <cylinderGeometry args={[0.014, 0.014, 0.76, 12]} />
              <meshBasicMaterial color="#dc2626" />
            </mesh>
            <mesh position={[0.8, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
              <coneGeometry args={[0.042, 0.11, 14]} />
              <meshBasicMaterial color="#dc2626" />
            </mesh>
            <sprite position={[0.98, 0, 0]} scale={[0.24, 0.16, 1]}>
              <spriteMaterial map={axisTextures.x} transparent />
            </sprite>
          </group>

          {/* +Y Axis (Up) */}
          <group position={[0, 0.92, 0]}>
            <mesh position={[0, 0.34, 0]}>
              <cylinderGeometry args={[0.014, 0.014, 0.68, 12]} />
              <meshBasicMaterial color="#16a34a" />
            </mesh>
            <mesh position={[0, 0.72, 0]}>
              <coneGeometry args={[0.042, 0.11, 14]} />
              <meshBasicMaterial color="#16a34a" />
            </mesh>
            <sprite position={[0, 0.9, 0]} scale={[0.24, 0.16, 1]}>
              <spriteMaterial map={axisTextures.y} transparent />
            </sprite>
          </group>

          {/* +Z Axis (Front / Normal to TFT Screen) */}
          <group position={[0, 0, 0.38]}>
            <mesh position={[0, 0, 0.36]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.014, 0.014, 0.72, 12]} />
              <meshBasicMaterial color="#0284c7" />
            </mesh>
            <mesh position={[0, 0, 0.76]} rotation={[Math.PI / 2, 0, 0]}>
              <coneGeometry args={[0.042, 0.11, 14]} />
              <meshBasicMaterial color="#0284c7" />
            </mesh>
            <sprite position={[0, 0, 0.94]} scale={[0.24, 0.16, 1]}>
              <spriteMaterial map={axisTextures.z} transparent />
            </sprite>
          </group>
        </group>

        {/* 6. Dynamic Resultant Force Vector Arrow (acc_g) */}
        <group
          position={[-0.48, 0.55, 0.2]}
          rotation={[0.26, 0, 0.42]}
          name="acc-g-force-vector"
        >
          <mesh ref={accShaftRef} position={[0, 0.58, 0]}>
            <cylinderGeometry args={[0.024, 0.024, 1, 16]} />
            <meshStandardMaterial
              ref={accShaftMatRef}
              color="#d97706"
              roughness={0.3}
            />
          </mesh>
          <mesh ref={accConeRef} position={[0, 1.24, 0]}>
            <coneGeometry args={[0.068, 0.16, 18]} />
            <meshStandardMaterial
              ref={accConeMatRef}
              color="#d97706"
              roughness={0.3}
            />
          </mesh>
          <sprite position={[-0.22, 0.95, 0]} scale={[0.3, 0.2, 1]}>
            <spriteMaterial map={axisTextures.acc} transparent />
          </sprite>
        </group>

        {/* 7. Acoustic Sound Wave Rings when buzzer_on === true */}
        <group position={[0.48, 0.56, 0.38]} rotation={[0, 0.22, 0]}>
          {[0, 1, 2].map((idx) => (
            <mesh
              key={`sound-wave-${idx}`}
              ref={(el) => {
                soundWaveRefs.current[idx] = el;
              }}
              visible={false}
              position={[0, 0, idx * 0.04]}
            >
              <ringGeometry args={[0.16, 0.2, 36]} />
              <meshBasicMaterial
                ref={(el) => {
                  soundWaveMatRefs.current[idx] = el;
                }}
                color="#e11d48"
                transparent
                opacity={0}
                side={THREE.DoubleSide}
              />
            </mesh>
          ))}
        </group>
      </group>
    </group>
  );
}
