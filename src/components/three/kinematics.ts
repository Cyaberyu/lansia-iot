import * as THREE from 'three';
import type { DeviceState, LiveTelemetry } from '../../types/telemetry';
import type { Quaternion } from '../../utils/math';

export interface StatusPalette3D {
  primaryHex: string;
  accentHex: string;
  screenBgHex: string;
  screenHeaderHex: string;
  screenTextHex: string;
  statusTitle: string;
  statusSub: string;
}

export const DEVICE_STATE_PALETTE_3D: Record<DeviceState, StatusPalette3D> = {
  MONITORING: {
    primaryHex: '#10b981',
    accentHex: '#059669',
    screenBgHex: '#062c22',
    screenHeaderHex: '#059669',
    screenTextHex: '#ecfdf5',
    statusTitle: 'MONITORING',
    statusSub: 'BNO055 AKTIF',
  },
  PRE_ALARM_15S: {
    primaryHex: '#f59e0b',
    accentHex: '#d97706',
    screenBgHex: '#361f04',
    screenHeaderHex: '#d97706',
    screenTextHex: '#fffbeb',
    statusTitle: 'PRE-ALARM',
    statusSub: '[BACK] BATALKAN',
  },
  FALL_ALERT: {
    primaryHex: '#e11d48',
    accentHex: '#be123c',
    screenBgHex: '#3b0716',
    screenHeaderHex: '#dc2626',
    screenTextHex: '#fff1f2',
    statusTitle: 'FALL ALERT',
    statusSub: 'DARURAT JATUH!',
  },
  SOS_MANUAL: {
    primaryHex: '#e11d48',
    accentHex: '#9f1239',
    screenBgHex: '#3b0716',
    screenHeaderHex: '#be123c',
    screenTextHex: '#fff1f2',
    statusTitle: 'SOS MANUAL',
    statusSub: 'TOMBOL START!',
  },
  CANCELLED: {
    primaryHex: '#0284c7',
    accentHex: '#0369a1',
    screenBgHex: '#08263a',
    screenHeaderHex: '#0284c7',
    screenTextHex: '#f0f9ff',
    statusTitle: 'DIBATALKAN',
    statusSub: 'STATUS AMAN',
  },
};

/**
 * Zero-allocation mapping from BNO055 / aerospace quaternion (Z-up, Y-pitch, X-roll)
 * into Three.js world space (Y-up, X-pitch, Z-roll), applying optional Zero/Tare inverse quaternion.
 *
 * Uses the exact proper orthogonal cyclic permutation (x_imu, y_imu, z_imu) -> (z_three, x_three, y_three)
 * with determinant +1 so intrinsic Yaw -> Pitch -> Roll rotations preserve handedness and norm.
 */
export function writeTargetThreeQuaternion(
  live: LiveTelemetry | null,
  tareInverseQuat: Quaternion | null,
  outTarget: THREE.Quaternion,
  scratchTare: THREE.Quaternion,
  scratchRaw: THREE.Quaternion,
): void {
  if (!live) {
    outTarget.identity();
    return;
  }

  scratchRaw.set(live.qy, live.qz, live.qx, live.qw);
  if (scratchRaw.lengthSq() < 1e-8) {
    scratchRaw.identity();
  } else {
    scratchRaw.normalize();
  }

  if (tareInverseQuat) {
    scratchTare.set(
      tareInverseQuat.qy,
      tareInverseQuat.qz,
      tareInverseQuat.qx,
      tareInverseQuat.qw,
    );
    if (scratchTare.lengthSq() < 1e-8) {
      scratchTare.identity();
    } else {
      scratchTare.normalize();
    }
    outTarget.multiplyQuaternions(scratchTare, scratchRaw).normalize();
  } else {
    outTarget.copy(scratchRaw);
  }
}

/**
 * Compute body tilt angle (0..180 degrees) from Three.js world vertical (+Y)
 * directly from a unit THREE.Quaternion with zero object allocations.
 */
export function computeTiltDegFromThreeQuat(q: THREE.Quaternion): number {
  const upY = Math.min(1, Math.max(-1, 1 - 2 * (q.x * q.x + q.z * q.z)));
  return (Math.acos(upY) * 180) / Math.PI;
}

/**
 * Draw crisp offline Canvas2D content for the simulated ST7789 1.3" (240x240) IPS TFT display.
 */
export function drawVirtualSt7789Screen(
  ctx: CanvasRenderingContext2D,
  size: number,
  state: DeviceState,
  accG: number,
  battPct: number,
  countdownRemS: number,
  buzzerOn: boolean,
  isOffline: boolean,
): void {
  const palette = DEVICE_STATE_PALETTE_3D[state];

  // Background
  ctx.fillStyle = isOffline ? '#1e293b' : palette.screenBgHex;
  ctx.fillRect(0, 0, size, size);

  // Top status bar
  ctx.fillStyle = isOffline ? '#475569' : palette.screenHeaderHex;
  ctx.fillRect(0, 0, size, 44);

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 18px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('LanSia', 14, 23);

  ctx.font = '700 17px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(battPct)}%`, size - 14, 23);

  // Divider line
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(0, 44, size, 2);

  // Main center status readout
  ctx.textAlign = 'center';
  ctx.fillStyle = isOffline ? '#cbd5e1' : palette.screenTextHex;

  if (isOffline) {
    ctx.font = '700 24px "JetBrains Mono", monospace';
    ctx.fillText('OFFLINE', size / 2, 108);
    ctx.font = '600 15px "Inter", system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('TAHAN POSISI', size / 2, 140);
  } else if (state === 'PRE_ALARM_15S') {
    ctx.font = '700 21px "JetBrains Mono", monospace';
    ctx.fillText('PRE-ALARM', size / 2, 78);

    ctx.font = '700 54px "JetBrains Mono", monospace';
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(`${countdownRemS}s`, size / 2, 130);

    ctx.font = '700 15px "JetBrains Mono", monospace';
    ctx.fillStyle = '#fde68a';
    ctx.fillText('[BACK] BATAL', size / 2, 174);
  } else {
    ctx.font = '700 25px "JetBrains Mono", monospace';
    ctx.fillText(palette.statusTitle, size / 2, 104);

    ctx.font = '600 16px "JetBrains Mono", monospace';
    ctx.fillStyle = palette.primaryHex;
    ctx.fillText(palette.statusSub, size / 2, 138);

    ctx.font = '600 18px "JetBrains Mono", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`ACC ${accG.toFixed(2)}g`, size / 2, 174);
  }

  // Bottom footer bar
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(0, size - 40, size, 40);

  ctx.font = '600 14px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('ST7789', 14, size - 19);

  ctx.textAlign = 'right';
  ctx.fillStyle = buzzerOn ? '#fb7185' : '#34d399';
  ctx.fillText(buzzerOn ? 'BUZ:ON' : 'BUZ:OFF', size - 14, size - 19);
}
