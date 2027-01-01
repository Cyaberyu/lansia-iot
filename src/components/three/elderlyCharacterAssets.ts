import * as THREE from 'three';

/**
 * Procedural Canvas2D herringbone tweed texture for the dark charcoal-brown jacket.
 * 100% offline, zero external image requests.
 */
export function createTweedJacketTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#38322c';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle vertical herringbone weave columns
    const colW = 16;
    for (let x = 0; x < 256; x += colW) {
      const dir = (x / colW) % 2 === 0 ? 1 : -1;
      for (let y = -16; y < 272; y += 8) {
        ctx.strokeStyle =
          (y / 8) % 2 === 0
            ? 'rgba(120, 108, 96, 0.28)'
            : 'rgba(24, 20, 18, 0.34)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (dir > 0) {
          ctx.moveTo(x, y);
          ctx.lineTo(x + colW, y + 10);
        } else {
          ctx.moveTo(x + colW, y);
          ctx.lineTo(x, y + 10);
        }
        ctx.stroke();
      }
    }

    // Fine wool speckle
    for (let i = 0; i < 600; i += 1) {
      const px = (i * 73) % 256;
      const py = (i * 137) % 256;
      ctx.fillStyle =
        i % 3 === 0 ? 'rgba(214, 204, 192, 0.08)' : 'rgba(15, 13, 12, 0.12)';
      ctx.fillRect(px, py, 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Subtle warm taupe woven trouser texture.
 */
export function createTrouserTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#5a4f45';
    ctx.fillRect(0, 0, 128, 128);

    ctx.strokeStyle = 'rgba(35, 29, 24, 0.18)';
    ctx.lineWidth = 1;
    for (let x = 0; x < 128; x += 6) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 128);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(220, 210, 198, 0.07)';
    for (let y = 0; y < 128; y += 6) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(128, y);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Optic-lime fuzzy tennis ball texture with classic white curved seam for the 4 quad-cane feet.
 */
export function createTennisBallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#97c93d';
    ctx.fillRect(0, 0, 256, 128);

    // Subtle felt texture noise
    for (let i = 0; i < 900; i += 1) {
      const px = (i * 47) % 256;
      const py = (i * 89) % 128;
      ctx.fillStyle =
        i % 2 === 0 ? 'rgba(220, 252, 130, 0.22)' : 'rgba(85, 122, 26, 0.2)';
      ctx.fillRect(px, py, 2, 2);
    }

    // Classic sinusoidal tennis ball seam in crisp off-white
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let x = 0; x <= 256; x += 4) {
      const t = (x / 256) * Math.PI * 2;
      const y = 64 + Math.sin(t * 2) * 34;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Signature round metallic/coral lapel pin badge for the left jacket lapel.
 */
export function createLapelBadgeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);

    // Metallic crimped cap rim
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();

    // Inner cream face
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(64, 64, 48, 0, Math.PI * 2);
    ctx.fill();

    // Vintage red-purple band
    ctx.fillStyle = '#9f1239';
    ctx.fillRect(20, 48, 88, 32);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 18px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('LANSIA', 64, 64);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Subtle transparent facial expression overlay (grumpy downturned mouth, nasolabial creases, forehead lines).
 */
export function createFacialExpressionTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);

    // Subtle forehead wrinkle lines
    ctx.strokeStyle = 'rgba(138, 88, 72, 0.34)';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(68, 42);
    ctx.quadraticCurveTo(128, 37, 188, 42);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(78, 56);
    ctx.quadraticCurveTo(128, 52, 178, 56);
    ctx.stroke();

    // Nasolabial cheek folds flanking the grumpy mouth
    ctx.strokeStyle = 'rgba(128, 76, 62, 0.52)';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(92, 146);
    ctx.quadraticCurveTo(64, 174, 44, 198);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(164, 146);
    ctx.quadraticCurveTo(192, 174, 212, 198);
    ctx.stroke();

    // Signature wide grumpy frown line
    ctx.strokeStyle = 'rgba(110, 62, 52, 0.78)';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(56, 194);
    ctx.quadraticCurveTo(128, 166, 200, 194);
    ctx.stroke();

    // Subtle lower lip shadow
    ctx.strokeStyle = 'rgba(138, 88, 72, 0.36)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(96, 198);
    ctx.quadraticCurveTo(128, 191, 160, 198);
    ctx.stroke();

    // Subtle rosy cheek warmth
    const drawBlush = (cx: number, cy: number) => {
      const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 34);
      grad.addColorStop(0, 'rgba(214, 118, 104, 0.22)');
      grad.addColorStop(1, 'rgba(214, 118, 104, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, 34, 0, Math.PI * 2);
      ctx.fill();
    };
    drawBlush(62, 152);
    drawBlush(194, 152);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface QuadCaneGeometries {
  shaft: THREE.TubeGeometry;
  prongs: THREE.TubeGeometry[];
  ballOffsets: Array<[number, number, number]>;
}

/**
 * Build smooth curved quad-foot walking cane geometry (crook handle + S-shaft + 4 splayed feet).
 * Local origin is at the base junction above the 4 tennis balls; handle rises to y = +0.58.
 */
export function createQuadCaneGeometries(): QuadCaneGeometries {
  const shaftCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.02, 0),
    new THREE.Vector3(0.01, 0.12, 0.01),
    new THREE.Vector3(-0.018, 0.23, 0.018),
    new THREE.Vector3(0.032, 0.34, 0.02),
    new THREE.Vector3(0.015, 0.435, 0.015),
    new THREE.Vector3(-0.035, 0.465, 0.005),
    new THREE.Vector3(-0.085, 0.43, -0.005),
  ]);
  const shaft = new THREE.TubeGeometry(shaftCurve, 28, 0.021, 10, false);

  const footRadius = 0.145;
  const angles = [
    Math.PI * 0.25,
    Math.PI * 0.75,
    Math.PI * 1.25,
    Math.PI * 1.75,
  ];

  const prongs: THREE.TubeGeometry[] = [];
  const ballOffsets: Array<[number, number, number]> = [];

  for (const angle of angles) {
    const dx = Math.cos(angle) * footRadius;
    const dz = Math.sin(angle) * footRadius;
    const prongCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.03, 0),
      new THREE.Vector3(dx * 0.65, 0.015, dz * 0.65),
      new THREE.Vector3(dx, -0.04, dz),
      new THREE.Vector3(dx, -0.075, dz),
    ]);
    prongs.push(new THREE.TubeGeometry(prongCurve, 12, 0.016, 8, false));
    ballOffsets.push([dx, -0.105, dz]);
  }

  return { shaft, prongs, ballOffsets };
}
