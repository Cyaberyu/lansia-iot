export interface Quaternion {
  qw: number;
  qx: number;
  qy: number;
  qz: number;
}

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Convert BNO055 Euler angles (degrees) to normalized unit Quaternion (qw, qx, qy, qz).
 * Uses intrinsic Z-Y-X (Yaw -> Pitch -> Roll) aerospace convention matching IMU sensors.
 */
export function eulerToQuaternion(
  pitchDeg: number,
  rollDeg: number,
  yawDeg: number,
): Quaternion {
  const degToRad = Math.PI / 180;
  const halfPitch = (pitchDeg * degToRad) / 2;
  const halfRoll = (rollDeg * degToRad) / 2;
  const halfYaw = (yawDeg * degToRad) / 2;

  const cp = Math.cos(halfPitch);
  const sp = Math.sin(halfPitch);
  const cr = Math.cos(halfRoll);
  const sr = Math.sin(halfRoll);
  const cy = Math.cos(halfYaw);
  const sy = Math.sin(halfYaw);

  const rawW = cr * cp * cy + sr * sp * sy;
  const rawX = sr * cp * cy - cr * sp * sy;
  const rawY = cr * sp * cy + sr * cp * sy;
  const rawZ = cr * cp * sy - sr * sp * cy;

  const norm = Math.hypot(rawW, rawX, rawY, rawZ) || 1;

  return {
    qw: roundTo(rawW / norm, 4),
    qx: roundTo(rawX / norm, 4),
    qy: roundTo(rawY / norm, 4),
    qz: roundTo(rawZ / norm, 4),
  };
}

/** Compute combined body tilt angle from pitch and roll (degrees) */
export function computeTiltAngleDeg(pitchDeg: number, rollDeg: number): number {
  const rad = Math.PI / 180;
  const cosTilt = clamp(
    Math.cos(pitchDeg * rad) * Math.cos(rollDeg * rad),
    -1,
    1,
  );
  return roundTo((Math.acos(cosTilt) * 180) / Math.PI, 1);
}

/** Normalize a quaternion to unit length (falls back to identity if degenerate) */
export function normalizeQuaternion(q: Quaternion): Quaternion {
  const norm = Math.hypot(q.qw, q.qx, q.qy, q.qz);
  if (norm < 1e-6) {
    return { qw: 1, qx: 0, qy: 0, qz: 0 };
  }
  return {
    qw: q.qw / norm,
    qx: q.qx / norm,
    qy: q.qy / norm,
    qz: q.qz / norm,
  };
}

/** Compute the inverse (conjugate) of a unit quaternion for Zero / Tare calibration */
export function invertQuaternion(q: Quaternion): Quaternion {
  const unit = normalizeQuaternion(q);
  return {
    qw: unit.qw,
    qx: -unit.qx,
    qy: -unit.qy,
    qz: -unit.qz,
  };
}

/** Hamilton quaternion product (a ⊗ b) */
export function multiplyQuaternions(a: Quaternion, b: Quaternion): Quaternion {
  return normalizeQuaternion({
    qw: a.qw * b.qw - a.qx * b.qx - a.qy * b.qy - a.qz * b.qz,
    qx: a.qw * b.qx + a.qx * b.qw + a.qy * b.qz - a.qz * b.qy,
    qy: a.qw * b.qy - a.qx * b.qz + a.qy * b.qw + a.qz * b.qx,
    qz: a.qw * b.qz + a.qx * b.qy - a.qy * b.qx + a.qz * b.qw,
  });
}

/**
 * Extract intrinsic Z-Y-X aerospace Euler angles (degrees) from a BNO055 Quaternion.
 * Exact inverse of eulerToQuaternion; returns signed yaw (-180..+180) so Zero/Tare centers smoothly around 0.0°.
 */
export function quaternionToEuler(q: Quaternion): {
  pitch: number;
  roll: number;
  yaw: number;
} {
  const { qw, qx, qy, qz } = normalizeQuaternion(q);
  const radToDeg = 180 / Math.PI;

  const sinrCosp = 2 * (qw * qx + qy * qz);
  const cosrCosp = 1 - 2 * (qx * qx + qy * qy);
  const roll = Math.atan2(sinrCosp, cosrCosp) * radToDeg;

  const sinp = clamp(2 * (qw * qy - qz * qx), -1, 1);
  const pitch = Math.asin(sinp) * radToDeg;

  const sinyCosp = 2 * (qw * qz + qx * qy);
  const cosyCosp = 1 - 2 * (qy * qy + qz * qz);
  const yaw = Math.atan2(sinyCosp, cosyCosp) * radToDeg;

  const normalizeZero = (v: number) => (Math.abs(v) < 0.05 ? 0 : roundTo(v, 1));

  return {
    pitch: normalizeZero(pitch),
    roll: normalizeZero(roll),
    yaw: normalizeZero(yaw),
  };
}
