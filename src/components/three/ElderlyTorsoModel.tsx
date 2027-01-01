import { useEffect, useMemo, useRef } from 'react';
import { RoundedBox } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import {
  createFacialExpressionTexture,
  createLapelBadgeTexture,
  createQuadCaneGeometries,
  createTennisBallTexture,
  createTrouserTexture,
  createTweedJacketTexture,
} from './elderlyCharacterAssets';
import {
  computeTiltDegFromThreeQuat,
  DEVICE_STATE_PALETTE_3D,
  writeTargetThreeQuaternion,
} from './kinematics';
import { ModelAssetSlot } from './ModelAssetSlot';

export interface ElderlyTorsoModelProps {
  /** Optional compressed .glb elderly character asset (< 3 MB) to replace procedural character */
  glbUrl?: string | null;
}

const SLERP_ALPHA = 0.14;
const BASE_HIP_HEIGHT = 0.72;
const FALLEN_HIP_HEIGHT = 0.45;

/**
 * Mode A — Postur Lansia (Stylized Grandpa Character + Waist LanSia IoT Unit + Quad Tennis-Ball Cane):
 * Driven at 60 FPS inside `useFrame` via `Quaternion.slerp(..., 0.14)` and `THREE.MathUtils.lerp`
 * reading `useTelemetryStore.getState()` directly (0 React re-renders).
 */
export function ElderlyTorsoModel({ glbUrl }: ElderlyTorsoModelProps) {
  const pivotGroupRef = useRef<THREE.Group>(null);
  const jacketAlertMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const waistScreenMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const waistBeaconMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const stanceRingMatRef = useRef<THREE.MeshBasicMaterial>(null);

  const impactRing1Ref = useRef<THREE.Mesh>(null);
  const impactRing1MatRef = useRef<THREE.MeshBasicMaterial>(null);
  const impactRing2Ref = useRef<THREE.Mesh>(null);
  const impactRing2MatRef = useRef<THREE.MeshBasicMaterial>(null);
  const waistPulseRingRef = useRef<THREE.Mesh>(null);
  const waistPulseMatRef = useRef<THREE.MeshBasicMaterial>(null);

  // Pre-allocated math objects (zero GC pressure in 60 FPS loop)
  const currentQuatRef = useRef(new THREE.Quaternion());
  const targetQuatRef = useRef(new THREE.Quaternion());
  const scratchTareRef = useRef(new THREE.Quaternion());
  const scratchRawRef = useRef(new THREE.Quaternion());

  const targetAccentColorRef = useRef(new THREE.Color('#10b981'));
  const alertEmissiveColorRef = useRef(new THREE.Color('#000000'));
  const neutralRingColorRef = useRef(new THREE.Color('#94a3b8'));
  const impactColorRef = useRef(new THREE.Color('#e11d48'));

  const hipHeightRef = useRef(BASE_HIP_HEIGHT);
  const impactEnergyRef = useRef(0);
  const wavePhaseRef = useRef(0);

  // Procedural offline textures & quad cane geometry
  const tweedTexture = useMemo(() => createTweedJacketTexture(), []);
  const trouserTexture = useMemo(() => createTrouserTexture(), []);
  const tennisBallTexture = useMemo(() => createTennisBallTexture(), []);
  const lapelBadgeTexture = useMemo(() => createLapelBadgeTexture(), []);
  const facialTexture = useMemo(() => createFacialExpressionTexture(), []);
  const quadCane = useMemo(() => createQuadCaneGeometries(), []);

  // Shared jacket material so the entire blazer responds cohesively to FALL_ALERT / PRE_ALARM accents
  const jacketMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: tweedTexture,
        color: '#ffffff',
        roughness: 0.78,
        metalness: 0.04,
        emissive: new THREE.Color('#000000'),
        emissiveIntensity: 0,
      }),
    [tweedTexture],
  );

  // Clean GPU disposal on unmount
  useEffect(() => {
    jacketAlertMatRef.current = jacketMaterial;
    return () => {
      tweedTexture.dispose();
      trouserTexture.dispose();
      tennisBallTexture.dispose();
      lapelBadgeTexture.dispose();
      facialTexture.dispose();
      jacketMaterial.dispose();
      quadCane.shaft.dispose();
      quadCane.prongs.forEach((g) => g.dispose());
    };
  }, [
    facialTexture,
    jacketMaterial,
    lapelBadgeTexture,
    quadCane,
    tennisBallTexture,
    trouserTexture,
    tweedTexture,
  ]);

  useFrame((_, delta) => {
    const store = useTelemetryStore.getState();
    const { live, config, tareInverseQuat } = store;

    writeTargetThreeQuaternion(
      live,
      tareInverseQuat,
      targetQuatRef.current,
      scratchTareRef.current,
      scratchRawRef.current,
    );

    // Smooth orientation interpolation (DESIGN.md §4.3: Quaternion.slerp(..., 0.14))
    currentQuatRef.current.slerp(targetQuatRef.current, SLERP_ALPHA);

    // Lower hip pivot smoothly when body falls horizontal so character rests cleanly above floor grid
    const tiltDeg = computeTiltDegFromThreeQuat(currentQuatRef.current);
    const fallFactor = THREE.MathUtils.clamp((tiltDeg - 32) / 48, 0, 1);
    const targetHipY = THREE.MathUtils.lerp(
      BASE_HIP_HEIGHT,
      FALLEN_HIP_HEIGHT,
      fallFactor,
    );
    hipHeightRef.current = THREE.MathUtils.lerp(
      hipHeightRef.current,
      targetHipY,
      0.12,
    );

    if (pivotGroupRef.current) {
      pivotGroupRef.current.quaternion.copy(currentQuatRef.current);
      pivotGroupRef.current.position.y = hipHeightRef.current;
    }

    const deviceState = live?.device_state ?? 'MONITORING';
    const accG = live?.acc_g ?? 1.0;
    const accThreshold = config.acc_threshold_g;
    const isEmergencyAlert =
      deviceState === 'FALL_ALERT' || deviceState === 'SOS_MANUAL';
    const isPreAlarm = deviceState === 'PRE_ALARM_15S';

    const palette = DEVICE_STATE_PALETTE_3D[deviceState];
    targetAccentColorRef.current.set(palette.primaryHex);

    const pulseWave = 0.5 + 0.5 * Math.sin(performance.now() * 0.009);

    // Subtle red/amber alert rim accent on the blazer during FALL_ALERT / PRE_ALARM_15S
    if (jacketAlertMatRef.current) {
      alertEmissiveColorRef.current.set(
        isEmergencyAlert ? '#e11d48' : isPreAlarm ? '#d97706' : '#000000',
      );
      jacketAlertMatRef.current.emissive.lerp(alertEmissiveColorRef.current, 0.14);
      const targetEmissive = isEmergencyAlert
        ? 0.22 + pulseWave * 0.24
        : isPreAlarm
          ? 0.12 + pulseWave * 0.12
          : 0;
      jacketAlertMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        jacketAlertMatRef.current.emissiveIntensity,
        targetEmissive,
        0.16,
      );
    }

    if (waistScreenMatRef.current) {
      waistScreenMatRef.current.color.lerp(targetAccentColorRef.current, 0.2);
      waistScreenMatRef.current.emissive.lerp(targetAccentColorRef.current, 0.2);
    }

    if (waistBeaconMatRef.current) {
      const beaconActive =
        Boolean(live?.buzzer_on) || isEmergencyAlert || isPreAlarm;
      waistBeaconMatRef.current.color.set(
        beaconActive ? (isPreAlarm ? '#f59e0b' : '#e11d48') : '#10b981',
      );
      waistBeaconMatRef.current.emissive.copy(waistBeaconMatRef.current.color);
      waistBeaconMatRef.current.emissiveIntensity = beaconActive
        ? 0.4 + pulseWave * 0.55
        : 0.14;
    }

    if (stanceRingMatRef.current) {
      stanceRingMatRef.current.color.lerp(
        isEmergencyAlert || isPreAlarm
          ? targetAccentColorRef.current
          : neutralRingColorRef.current,
        0.14,
      );
    }

    // Impact shockwave rings when acc_g exceeds acc_threshold_g (+ smooth propagation decay)
    const isOverAccThreshold = accG >= accThreshold;
    if (isOverAccThreshold) {
      const spikeStrength = THREE.MathUtils.clamp(
        0.78 + (accG - accThreshold) * 0.45,
        0.78,
        1.5,
      );
      impactEnergyRef.current = Math.max(impactEnergyRef.current, spikeStrength);
    } else {
      impactEnergyRef.current = THREE.MathUtils.lerp(
        impactEnergyRef.current,
        isEmergencyAlert ? 0.44 : 0,
        Math.min(1, delta * 1.9),
      );
      if (impactEnergyRef.current < 0.02) {
        impactEnergyRef.current = 0;
      }
    }

    const energy = impactEnergyRef.current;
    impactColorRef.current.set(
      isEmergencyAlert || accG >= accThreshold + 0.55 ? '#e11d48' : '#d97706',
    );

    if (energy > 0.01) {
      wavePhaseRef.current = (wavePhaseRef.current + delta * 1.45) % 1;
      const p1 = wavePhaseRef.current;
      const p2 = (wavePhaseRef.current + 0.5) % 1;

      if (impactRing1Ref.current && impactRing1MatRef.current) {
        impactRing1Ref.current.visible = true;
        const s1 = 0.72 + p1 * (1.28 + energy * 0.45);
        impactRing1Ref.current.scale.set(s1, s1, 1);
        impactRing1MatRef.current.color.copy(impactColorRef.current);
        impactRing1MatRef.current.opacity =
          (1 - p1) * Math.min(0.84, energy * 0.68);
      }

      if (impactRing2Ref.current && impactRing2MatRef.current) {
        impactRing2Ref.current.visible = true;
        const s2 = 0.72 + p2 * (1.28 + energy * 0.45);
        impactRing2Ref.current.scale.set(s2, s2, 1);
        impactRing2MatRef.current.color.copy(impactColorRef.current);
        impactRing2MatRef.current.opacity =
          (1 - p2) * Math.min(0.74, energy * 0.58);
      }

      if (waistPulseRingRef.current && waistPulseMatRef.current) {
        waistPulseRingRef.current.visible = true;
        const sw = 0.85 + p1 * 1.35;
        waistPulseRingRef.current.scale.set(sw, sw, 1);
        waistPulseMatRef.current.color.copy(impactColorRef.current);
        waistPulseMatRef.current.opacity =
          (1 - p1) * Math.min(0.78, energy * 0.62);
      }
    } else {
      if (impactRing1Ref.current) impactRing1Ref.current.visible = false;
      if (impactRing2Ref.current) impactRing2Ref.current.visible = false;
      if (waistPulseRingRef.current) waistPulseRingRef.current.visible = false;
    }
  });

  return (
    <group name="elderly-character-digital-twin">
      {/* Neutral Floor Stance Reference & Center-of-Balance Ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
        <circleGeometry args={[0.66, 48]} />
        <meshBasicMaterial color="#e2e8f0" transparent opacity={0.42} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.007, 0]}>
        <ringGeometry args={[0.64, 0.68, 48]} />
        <meshBasicMaterial
          ref={stanceRingMatRef}
          color="#94a3b8"
          transparent
          opacity={0.78}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Forward (+Z) Floor Heading Indicator */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0.75]}>
        <coneGeometry args={[0.065, 0.13, 3]} />
        <meshBasicMaterial color="#64748b" />
      </mesh>

      {/* Expanding Floor Impact Shockwave Rings (acc_g > acc_threshold_g & FALL_ALERT) */}
      <mesh
        ref={impactRing1Ref}
        visible={false}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.012, 0]}
      >
        <ringGeometry args={[0.52, 0.62, 56]} />
        <meshBasicMaterial
          ref={impactRing1MatRef}
          color="#e11d48"
          transparent
          opacity={0}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh
        ref={impactRing2Ref}
        visible={false}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.013, 0]}
      >
        <ringGeometry args={[0.52, 0.59, 56]} />
        <meshBasicMaterial
          ref={impactRing2MatRef}
          color="#e11d48"
          transparent
          opacity={0}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Main Hip-Pivot Character Group driven by BNO055 Quaternion */}
      <group ref={pivotGroupRef} position={[0, BASE_HIP_HEIGHT, 0]}>
        <ModelAssetSlot glbUrl={glbUrl}>
          {/* === 1. LOWER BODY: HIGH-WAISTED TROUSERS & LOAFER SHOES === */}
          <group name="lower-body">
            {/* High-waisted Pelvis / Upper Trouser Block */}
            <RoundedBox
              args={[0.5, 0.28, 0.34]}
              radius={0.055}
              smoothness={4}
              position={[0, -0.05, 0]}
            >
              <meshStandardMaterial map={trouserTexture} roughness={0.82} />
            </RoundedBox>

            {/* Right Trouser Leg (Viewer's Left, x = -0.135) */}
            <group position={[-0.135, -0.37, 0]}>
              <mesh>
                <cylinderGeometry args={[0.125, 0.108, 0.44, 18]} />
                <meshStandardMaterial map={trouserTexture} roughness={0.82} />
              </mesh>
              {/* Trouser Bottom Cuff */}
              <mesh position={[0, -0.205, 0]}>
                <cylinderGeometry args={[0.114, 0.114, 0.055, 18]} />
                <meshStandardMaterial color="#4e443b" roughness={0.85} />
              </mesh>
              {/* Dark Leather Loafer */}
              <RoundedBox
                args={[0.16, 0.095, 0.28]}
                radius={0.04}
                smoothness={4}
                position={[0, -0.275, 0.055]}
                rotation={[0, 0.08, 0]}
              >
                <meshStandardMaterial color="#1f1b18" roughness={0.55} />
              </RoundedBox>
            </group>

            {/* Left Trouser Leg (Viewer's Right, x = +0.14, slight relaxed stance) */}
            <group position={[0.14, -0.37, 0]} rotation={[0, -0.14, 0.05]}>
              <mesh>
                <cylinderGeometry args={[0.125, 0.108, 0.44, 18]} />
                <meshStandardMaterial map={trouserTexture} roughness={0.82} />
              </mesh>
              {/* Trouser Bottom Cuff */}
              <mesh position={[0, -0.205, 0]}>
                <cylinderGeometry args={[0.114, 0.114, 0.055, 18]} />
                <meshStandardMaterial color="#4e443b" roughness={0.85} />
              </mesh>
              {/* Dark Leather Loafer angled slightly outward */}
              <RoundedBox
                args={[0.16, 0.095, 0.28]}
                radius={0.04}
                smoothness={4}
                position={[0.02, -0.275, 0.055]}
                rotation={[0, -0.25, 0]}
              >
                <meshStandardMaterial color="#1f1b18" roughness={0.55} />
              </RoundedBox>
            </group>
          </group>

          {/* === 2. UPPER TORSO: WHITE SHIRT, BOW TIE & TWEED BLAZER === */}
          <group name="upper-torso">
            {/* Inner White Collared Shirt Core */}
            <RoundedBox
              args={[0.42, 0.38, 0.31]}
              radius={0.05}
              smoothness={4}
              position={[0, 0.24, 0.015]}
            >
              <meshStandardMaterial color="#f1f5f9" roughness={0.68} />
            </RoundedBox>

            {/* Shirt Center Button Placket */}
            <mesh position={[0, 0.21, 0.172]}>
              <boxGeometry args={[0.032, 0.24, 0.008]} />
              <meshStandardMaterial color="#e2e8f0" roughness={0.65} />
            </mesh>
            <mesh position={[0, 0.21, 0.178]}>
              <cylinderGeometry args={[0.011, 0.011, 0.008, 12]} />
              <meshStandardMaterial color="#cbd5e1" roughness={0.5} />
            </mesh>

            {/* Signature Black Bow Tie */}
            <group position={[0, 0.34, 0.195]}>
              {/* Left Bow Wing */}
              <RoundedBox
                args={[0.12, 0.088, 0.035]}
                radius={0.016}
                smoothness={3}
                position={[-0.072, 0, 0]}
                rotation={[0, 0.18, 0.12]}
              >
                <meshStandardMaterial color="#18181b" roughness={0.62} />
              </RoundedBox>
              {/* Right Bow Wing */}
              <RoundedBox
                args={[0.12, 0.088, 0.035]}
                radius={0.016}
                smoothness={3}
                position={[0.072, 0, 0]}
                rotation={[0, -0.18, -0.12]}
              >
                <meshStandardMaterial color="#18181b" roughness={0.62} />
              </RoundedBox>
              {/* Bow Center Knot */}
              <RoundedBox
                args={[0.052, 0.062, 0.045]}
                radius={0.015}
                smoothness={3}
              >
                <meshStandardMaterial color="#09090b" roughness={0.55} />
              </RoundedBox>
            </group>

            {/* Dark Brown Tweed Blazer — Back & Shoulders */}
            <RoundedBox
              args={[0.62, 0.48, 0.22]}
              radius={0.07}
              smoothness={4}
              position={[0, 0.24, -0.095]}
              material={jacketMaterial}
            />

            {/* Tweed Blazer — Right Front Panel (Viewer's Left) */}
            <RoundedBox
              args={[0.21, 0.5, 0.21]}
              radius={0.05}
              smoothness={4}
              position={[-0.205, 0.21, 0.07]}
              material={jacketMaterial}
            />
            {/* Right Jacket Pocket Flap */}
            <RoundedBox
              args={[0.13, 0.045, 0.03]}
              radius={0.01}
              smoothness={2}
              position={[-0.21, 0.07, 0.175]}
              material={jacketMaterial}
            />

            {/* Tweed Blazer — Left Front Panel (Viewer's Right) */}
            <RoundedBox
              args={[0.21, 0.5, 0.21]}
              radius={0.05}
              smoothness={4}
              position={[0.205, 0.21, 0.07]}
              material={jacketMaterial}
            />
            {/* Left Jacket Pocket Flap */}
            <RoundedBox
              args={[0.13, 0.045, 0.03]}
              radius={0.01}
              smoothness={2}
              position={[0.21, 0.07, 0.175]}
              material={jacketMaterial}
            />

            {/* Blazer Angled Lapels */}
            <RoundedBox
              args={[0.095, 0.28, 0.045]}
              radius={0.015}
              smoothness={3}
              position={[-0.14, 0.34, 0.165]}
              rotation={[0, 0.18, -0.24]}
              material={jacketMaterial}
            />
            <RoundedBox
              args={[0.095, 0.28, 0.045]}
              radius={0.015}
              smoothness={3}
              position={[0.14, 0.34, 0.165]}
              rotation={[0, -0.18, 0.24]}
              material={jacketMaterial}
            />

            {/* Iconic Round Soda-Cap Lapel Pin Badge on Left Chest */}
            <group position={[0.185, 0.365, 0.196]} rotation={[0, -0.15, 0]}>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.042, 0.042, 0.014, 20]} />
                <meshStandardMaterial
                  color="#cbd5e1"
                  roughness={0.3}
                  metalness={0.65}
                />
              </mesh>
              <mesh position={[0, 0, 0.008]}>
                <circleGeometry args={[0.038, 20]} />
                <meshBasicMaterial map={lapelBadgeTexture} />
              </mesh>
            </group>
          </group>

          {/* === 3. ARMS, HANDS & QUAD TENNIS-BALL WALKING CANE === */}
          {/* Right Arm (Viewer's Left, resting naturally by his side) */}
          <group position={[-0.36, 0.37, 0.01]} rotation={[0.06, 0, -0.11]}>
            {/* Shoulder Cap */}
            <mesh material={jacketMaterial}>
              <sphereGeometry args={[0.11, 18, 18]} />
            </mesh>
            {/* Flared Tweed Sleeve */}
            <mesh position={[0, -0.22, 0]} material={jacketMaterial}>
              <cylinderGeometry args={[0.095, 0.115, 0.42, 16]} />
            </mesh>
            {/* White Shirt Cuff */}
            <mesh position={[0, -0.44, 0]}>
              <cylinderGeometry args={[0.088, 0.088, 0.05, 16]} />
              <meshStandardMaterial color="#f1f5f9" roughness={0.65} />
            </mesh>
            {/* Stylized Hand + Thumb */}
            <RoundedBox
              args={[0.1, 0.125, 0.075]}
              radius={0.032}
              smoothness={3}
              position={[0, -0.52, 0.01]}
            >
              <meshStandardMaterial color="#e4b5a2" roughness={0.64} />
            </RoundedBox>
            <RoundedBox
              args={[0.04, 0.068, 0.04]}
              radius={0.016}
              smoothness={2}
              position={[0.055, -0.51, 0.035]}
              rotation={[0.2, 0, -0.35]}
            >
              <meshStandardMaterial color="#e0af9b" roughness={0.64} />
            </RoundedBox>
          </group>

          {/* Left Arm (Viewer's Right, reaching out to grip the walking cane) */}
          <group position={[0.35, 0.36, 0.02]} rotation={[-0.24, 0, 0.42]}>
            {/* Shoulder Cap */}
            <mesh material={jacketMaterial}>
              <sphereGeometry args={[0.11, 18, 18]} />
            </mesh>
            {/* Flared Tweed Sleeve */}
            <mesh position={[0, -0.21, 0]} material={jacketMaterial}>
              <cylinderGeometry args={[0.092, 0.11, 0.4, 16]} />
            </mesh>
            {/* White Shirt Cuff */}
            <mesh position={[0, -0.42, 0]}>
              <cylinderGeometry args={[0.085, 0.085, 0.05, 16]} />
              <meshStandardMaterial color="#f1f5f9" roughness={0.65} />
            </mesh>
            {/* Hand gripping Cane Crook */}
            <RoundedBox
              args={[0.105, 0.11, 0.085]}
              radius={0.035}
              smoothness={3}
              position={[0, -0.485, 0.01]}
            >
              <meshStandardMaterial color="#e4b5a2" roughness={0.64} />
            </RoundedBox>
          </group>

          {/* Iconic Quad-Foot Walking Cane with 4 Optic-Green Tennis Balls */}
          <group position={[0.57, -0.51, 0.12]} name="tennis-ball-quad-cane">
            {/* Curved Crook Handle & Shaft */}
            <mesh geometry={quadCane.shaft}>
              <meshStandardMaterial
                color="#7c756c"
                roughness={0.38}
                metalness={0.58}
              />
            </mesh>

            {/* Metallic Height-Lock Collar & Hub */}
            <mesh position={[0, 0.13, 0.008]}>
              <cylinderGeometry args={[0.034, 0.034, 0.08, 14]} />
              <meshStandardMaterial
                color="#645e56"
                roughness={0.42}
                metalness={0.55}
              />
            </mesh>
            <mesh position={[0, 0.025, 0]}>
              <cylinderGeometry args={[0.048, 0.054, 0.05, 16]} />
              <meshStandardMaterial
                color="#645e56"
                roughness={0.42}
                metalness={0.55}
              />
            </mesh>

            {/* 4 Splayed Metal Prongs */}
            {quadCane.prongs.map((prongGeo, idx) => (
              <mesh key={`prong-${idx}`} geometry={prongGeo}>
                <meshStandardMaterial
                  color="#7c756c"
                  roughness={0.38}
                  metalness={0.58}
                />
              </mesh>
            ))}

            {/* 4 Iconic Green Tennis Balls on the Quad Feet */}
            {quadCane.ballOffsets.map(([bx, by, bz], idx) => (
              <mesh
                key={`tennis-ball-${idx}`}
                position={[bx, by, bz]}
                rotation={[0.3 * idx, 1.1 * idx, 0.25]}
              >
                <sphereGeometry args={[0.072, 20, 20]} />
                <meshStandardMaterial
                  map={tennisBallTexture}
                  roughness={0.86}
                  metalness={0.02}
                />
              </mesh>
            ))}
          </group>

          {/* === 4. ICONIC SQUARE-JAWED HEAD, GLASSES, WHITE HAIR & GRUMPY EXPRESSION === */}
          <group position={[0, 0.67, 0.05]} name="character-head">
            {/* Main Rounded-Square Head Block */}
            <RoundedBox
              args={[0.52, 0.48, 0.42]}
              radius={0.11}
              smoothness={5}
              position={[0, 0.03, 0]}
            >
              <meshStandardMaterial color="#e6b8a6" roughness={0.62} />
            </RoundedBox>

            {/* Prominent Wide Square Jaw & Chin */}
            <RoundedBox
              args={[0.56, 0.22, 0.44]}
              radius={0.075}
              smoothness={4}
              position={[0, -0.115, 0.015]}
            >
              <meshStandardMaterial color="#e4b4a1" roughness={0.62} />
            </RoundedBox>

            {/* Subtle Grumpy Facial Expression Plane (Frown, Cheek Folds, Forehead Lines) */}
            <mesh position={[0, 0.01, 0.236]}>
              <planeGeometry args={[0.48, 0.44]} />
              <meshBasicMaterial
                map={facialTexture}
                transparent
                depthWrite={false}
              />
            </mesh>

            {/* Big Round Bulbous Nose */}
            <mesh position={[0, -0.005, 0.265]} scale={[1.28, 0.96, 1.05]}>
              <sphereGeometry args={[0.088, 24, 24]} />
              <meshStandardMaterial color="#df9f8d" roughness={0.58} />
            </mesh>
            {/* Subtle Nostril Shadows */}
            <mesh position={[-0.048, -0.055, 0.265]}>
              <sphereGeometry args={[0.02, 10, 10]} />
              <meshStandardMaterial color="#b47566" roughness={0.7} />
            </mesh>
            <mesh position={[0.048, -0.055, 0.265]}>
              <sphereGeometry args={[0.02, 10, 10]} />
              <meshStandardMaterial color="#b47566" roughness={0.7} />
            </mesh>

            {/* Stern Half-Lidded Eyes behind Glasses */}
            {([-1, 1] as const).map((side) => (
              <group
                key={`eye-${side}`}
                position={[side * 0.125, 0.072, 0.218]}
              >
                {/* Sclera */}
                <mesh scale={[1.15, 0.85, 0.55]}>
                  <sphereGeometry args={[0.046, 16, 16]} />
                  <meshStandardMaterial color="#f8fafc" roughness={0.25} />
                </mesh>
                {/* Iris & Pupil */}
                <mesh position={[0, -0.004, 0.024]}>
                  <sphereGeometry args={[0.022, 14, 14]} />
                  <meshStandardMaterial color="#1e293b" roughness={0.2} />
                </mesh>
                {/* Tiny Eye Catchlight */}
                <mesh position={[0.007, 0.006, 0.042]}>
                  <sphereGeometry args={[0.006, 8, 8]} />
                  <meshBasicMaterial color="#ffffff" />
                </mesh>
                {/* Stern Heavy Upper Eyelid */}
                <RoundedBox
                  args={[0.105, 0.042, 0.05]}
                  radius={0.015}
                  smoothness={2}
                  position={[0, 0.026, 0.014]}
                  rotation={[0, 0, side * 0.08]}
                >
                  <meshStandardMaterial color="#dca996" roughness={0.62} />
                </RoundedBox>
              </group>
            ))}

            {/* Thick White Bushy Eyebrows */}
            {([-1, 1] as const).map((side) => (
              <RoundedBox
                key={`brow-${side}`}
                args={[0.19, 0.052, 0.068]}
                radius={0.022}
                smoothness={3}
                position={[side * 0.135, 0.155, 0.23]}
                rotation={[0, 0, side * 0.09]}
              >
                <meshStandardMaterial color="#f1f5f9" roughness={0.78} />
              </RoundedBox>
            ))}

            {/* Signature Thick Square Black Horn-Rimmed Glasses */}
            <group position={[0, 0.068, 0.252]} name="black-square-glasses">
              {([-1, 1] as const).map((side) => (
                <group key={`lens-frame-${side}`} position={[side * 0.145, 0, 0]}>
                  {/* Top Heavy Rim */}
                  <RoundedBox
                    args={[0.23, 0.036, 0.038]}
                    radius={0.008}
                    smoothness={2}
                    position={[0, 0.072, 0]}
                  >
                    <meshStandardMaterial color="#18181b" roughness={0.32} />
                  </RoundedBox>
                  {/* Bottom Rim */}
                  <RoundedBox
                    args={[0.215, 0.028, 0.034]}
                    radius={0.007}
                    smoothness={2}
                    position={[0, -0.072, 0]}
                  >
                    <meshStandardMaterial color="#18181b" roughness={0.32} />
                  </RoundedBox>
                  {/* Outer Side Rim */}
                  <RoundedBox
                    args={[0.032, 0.17, 0.036]}
                    radius={0.007}
                    smoothness={2}
                    position={[side * 0.098, 0, 0]}
                  >
                    <meshStandardMaterial color="#18181b" roughness={0.32} />
                  </RoundedBox>
                  {/* Inner Nose Rim */}
                  <RoundedBox
                    args={[0.028, 0.155, 0.034]}
                    radius={0.007}
                    smoothness={2}
                    position={[-side * 0.094, 0, 0]}
                  >
                    <meshStandardMaterial color="#18181b" roughness={0.32} />
                  </RoundedBox>
                  {/* Subtle Translucent Glass Lens */}
                  <mesh position={[0, 0, -0.004]}>
                    <planeGeometry args={[0.175, 0.125]} />
                    <meshStandardMaterial
                      color="#e0f2fe"
                      transparent
                      opacity={0.22}
                      roughness={0.08}
                      metalness={0.15}
                    />
                  </mesh>
                  {/* Glasses Temple Arm extending back to the Ear */}
                  <RoundedBox
                    args={[0.024, 0.028, 0.25]}
                    radius={0.006}
                    smoothness={2}
                    position={[side * 0.118, 0.055, -0.125]}
                  >
                    <meshStandardMaterial color="#18181b" roughness={0.35} />
                  </RoundedBox>
                </group>
              ))}
              {/* Center Nose Bridge Bar */}
              <RoundedBox
                args={[0.095, 0.034, 0.034]}
                radius={0.008}
                smoothness={2}
                position={[0, 0.054, 0.002]}
              >
                <meshStandardMaterial color="#18181b" roughness={0.32} />
              </RoundedBox>
            </group>

            {/* Ears + Right-Ear Hearing Aid */}
            <group position={[-0.275, 0.015, 0.01]}>
              <RoundedBox args={[0.075, 0.17, 0.09]} radius={0.034} smoothness={3}>
                <meshStandardMaterial color="#dda996" roughness={0.62} />
              </RoundedBox>
              {/* Small In-Ear Hearing Aid (matching reference) */}
              <RoundedBox
                args={[0.032, 0.068, 0.042]}
                radius={0.014}
                smoothness={2}
                position={[-0.022, 0.01, 0.02]}
              >
                <meshStandardMaterial color="#78716c" roughness={0.45} />
              </RoundedBox>
            </group>
            <group position={[0.275, 0.015, 0.01]}>
              <RoundedBox args={[0.075, 0.17, 0.09]} radius={0.034} smoothness={3}>
                <meshStandardMaterial color="#dda996" roughness={0.62} />
              </RoundedBox>
            </group>

            {/* Swept Silvery-White Hair Crown & Side Tufts */}
            <group position={[0, 0.255, -0.015]} name="white-hair">
              {/* Main Swept Hair Top Crown */}
              <RoundedBox
                args={[0.53, 0.16, 0.43]}
                radius={0.072}
                smoothness={4}
                position={[0, 0.035, 0]}
              >
                <meshStandardMaterial color="#e5e7eb" roughness={0.78} />
              </RoundedBox>
              {/* Styled Front Hair Wave / Quiff */}
              <RoundedBox
                args={[0.42, 0.11, 0.22]}
                radius={0.052}
                smoothness={4}
                position={[-0.03, 0.095, 0.07]}
                rotation={[0.08, 0, 0.06]}
              >
                <meshStandardMaterial color="#f1f5f9" roughness={0.76} />
              </RoundedBox>
              {/* Hair Back Coverage */}
              <RoundedBox
                args={[0.52, 0.34, 0.14]}
                radius={0.06}
                smoothness={4}
                position={[0, -0.14, -0.17]}
              >
                <meshStandardMaterial color="#d8dde4" roughness={0.8} />
              </RoundedBox>
              {/* Left & Right Temple Hair Tufts above Ears */}
              {([-1, 1] as const).map((side) => (
                <RoundedBox
                  key={`hair-side-${side}`}
                  args={[0.09, 0.2, 0.28]}
                  radius={0.04}
                  smoothness={3}
                  position={[side * 0.255, -0.075, -0.04]}
                >
                  <meshStandardMaterial color="#e2e8f0" roughness={0.78} />
                </RoundedBox>
              ))}
            </group>
          </group>
        </ModelAssetSlot>

        {/* === 5. HIGH-WAIST LEATHER BELT + BUCKLE + MOUNTED BLUE LANSIA IOT UNIT === */}
        <group position={[0, 0.065, 0]} name="waist-belt-and-wearable">
          {/* Dark Leather Belt */}
          <RoundedBox
            args={[0.525, 0.078, 0.365]}
            radius={0.022}
            smoothness={3}
          >
            <meshStandardMaterial color="#362e28" roughness={0.68} />
          </RoundedBox>

          {/* Brushed Metallic Center Belt Buckle */}
          <RoundedBox
            args={[0.105, 0.095, 0.026]}
            radius={0.012}
            smoothness={2}
            position={[0, 0, 0.186]}
          >
            <meshStandardMaterial
              color="#a8a29e"
              roughness={0.32}
              metalness={0.65}
            />
          </RoundedBox>
          <mesh position={[0, 0, 0.194]}>
            <boxGeometry args={[0.058, 0.054, 0.015]} />
            <meshStandardMaterial color="#362e28" roughness={0.7} />
          </mesh>

          {/* Waist-Mounted Blue LanSia IoT Wearable Unit (Front-Right Waist Hip) */}
          <group position={[0.165, 0.005, 0.192]} rotation={[0, 0.18, 0]}>
            <RoundedBox
              args={[0.132, 0.162, 0.064]}
              radius={0.015}
              smoothness={3}
            >
              <meshStandardMaterial
                color="#1d4ed8"
                roughness={0.36}
                metalness={0.08}
              />
            </RoundedBox>

            {/* Mini ST7789 Virtual Screen synced with device_state */}
            <mesh position={[0, 0.022, 0.033]}>
              <planeGeometry args={[0.076, 0.076]} />
              <meshStandardMaterial
                ref={waistScreenMatRef}
                color="#10b981"
                emissive="#10b981"
                emissiveIntensity={0.48}
                roughness={0.25}
              />
            </mesh>

            {/* Mini Emergency/Buzzer Status LED */}
            <mesh position={[0.042, 0.058, 0.034]}>
              <sphereGeometry args={[0.012, 12, 12]} />
              <meshStandardMaterial
                ref={waistBeaconMatRef}
                color="#10b981"
                emissive="#10b981"
                emissiveIntensity={0.22}
              />
            </mesh>

            {/* Waist Shock Halo Ring on acc_g Spike */}
            <mesh
              ref={waistPulseRingRef}
              visible={false}
              position={[0, 0, 0.038]}
            >
              <ringGeometry args={[0.11, 0.148, 32]} />
              <meshBasicMaterial
                ref={waistPulseMatRef}
                color="#e11d48"
                transparent
                opacity={0}
                side={THREE.DoubleSide}
              />
            </mesh>
          </group>
        </group>
      </group>
    </group>
  );
}
