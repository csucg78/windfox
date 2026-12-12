import * as THREE from 'three';
import { createRadialShadowTexture } from '../../core/assets.js';
import { buildNormalMapFromHeightfield, hash2D, smoothstep, tileNoise } from '../worldUtils.js';

export function scaleBoxUVs(geo, sx, sy, sz, tileMeters = 2.6) {
  const uvAttr = geo.attributes.uv;
  if (!uvAttr) return geo;
  const arr = uvAttr.array;

  for (let face = 0; face < 6; face++) {
    let uScale = 1;
    let vScale = 1;
    if (face < 2) {
      uScale = sz / tileMeters;
      vScale = sy / tileMeters;
    } else if (face < 4) {
      uScale = sx / tileMeters;
      vScale = sz / tileMeters;
    } else {
      uScale = sx / tileMeters;
      vScale = sy / tileMeters;
    }
    const base = face * 8;
    for (let k = 0; k < 4; k++) {
      arr[base + k * 2] *= uScale;
      arr[base + k * 2 + 1] *= vScale;
    }
  }
  uvAttr.needsUpdate = true;
  return geo;
}

export function scaleWorldPlanarUVs(geo, tileMeters = 2.6) {
  const uvAttr = geo.attributes.uv;
  if (!uvAttr) return geo;
  const inv = 1 / tileMeters;
  for (let i = 0; i < uvAttr.count; i++) {
    uvAttr.setXY(i, uvAttr.getX(i) * inv, uvAttr.getY(i) * inv);
  }
  uvAttr.needsUpdate = true;
  return geo;
}

export function createAoStoneBoxGeometry(sx, sy, sz, tileMeters = 2.6) {
  const geo = new THREE.BoxGeometry(sx, sy, sz, 1, 6, 1);
  scaleBoxUVs(geo, sx, sy, sz, tileMeters);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const halfH = sy * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const yNorm = (pos.getY(i) + halfH) / sy;
    const dampBase = smoothstep(0.0, 0.22, yNorm);
    const eaveShadow = 1 - smoothstep(0.76, 1.0, yNorm) * 0.32;
    const ao = (0.76 + 0.24 * dampBase) * eaveShadow;
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao * (0.98 + 0.02 * dampBase);
    colors[i * 3 + 2] = ao * (0.95 + 0.05 * dampBase);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function createFieldstoneTextures() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);
  const rData = rImg.data;

  const heights = new Float32Array(size * size);

  const courses = 10;
  const courseStones = new Array(courses);
  for (let c = 0; c < courses; c++) {
    const count = 4 + Math.floor(hash2D(c * 7, 13) * 3);
    const cuts = [];
    let sum = 0;
    const rawW = [];
    for (let k = 0; k < count; k++) {
      const w = 0.65 + hash2D(c * 17 + k, 29) * 0.75;
      rawW.push(w);
      sum += w;
    }
    let acc = 0;
    const phaseShift = (c % 2) * 0.42 + hash2D(c, 53) * 0.25;
    for (let k = 0; k < count; k++) {
      const wNorm = rawW[k] / sum;
      const pick = hash2D(c * 31 + k * 7, 11);
      let baseR = 114;
      let baseG = 110;
      let baseB = 104;
      if (pick < 0.25) {
        baseR = 128;
        baseG = 116;
        baseB = 98;
      } else if (pick < 0.52) {
        baseR = 96;
        baseG = 101;
        baseB = 106;
      } else if (pick < 0.78) {
        baseR = 126;
        baseG = 124;
        baseB = 119;
      } else {
        baseR = 84;
        baseG = 81;
        baseB = 78;
      }
      const shade = 0.88 + hash2D(c * 19, k * 23) * 0.24;
      cuts.push({
        u0: acc,
        u1: acc + wNorm,
        r: baseR * shade,
        g: baseG * shade,
        b: baseB * shade,
        gloss: 0.68 + hash2D(k, c * 11) * 0.16,
      });
      acc += wNorm;
    }
    courseStones[c] = { phaseShift, cuts };
  }

  for (let py = 0; py < size; py++) {
    const v = py / size;
    const warpV = (tileNoise(0.25, v, 8, 12, 3) - 0.5) * 0.018;
    const vW = ((v + warpV) % 1 + 1) % 1;
    const cPos = vW * courses;
    const cIdx = Math.floor(cPos) % courses;
    const cLocal = cPos - Math.floor(cPos);
    const course = courseStones[cIdx];

    for (let px = 0; px < size; px++) {
      const u = px / size;
      const bedWarp = (tileNoise(u, v, 14, 14, 7) - 0.5) * 0.11;
      const vDistEdge = Math.min(cLocal, 1 - cLocal) + bedWarp * 0.45;

      const uShifted = ((u + course.phaseShift + bedWarp * 0.22) % 1 + 1) % 1;
      let stone = course.cuts[0];
      let uDistEdge = 0.2;
      for (let k = 0; k < course.cuts.length; k++) {
        const s = course.cuts[k];
        if (uShifted >= s.u0 && uShifted <= s.u1) {
          stone = s;
          uDistEdge = Math.min(uShifted - s.u0, s.u1 - uShifted) * course.cuts.length;
          break;
        }
      }

      const jointDist = Math.min(vDistEdge, uDistEdge * 0.9);
      const stoneMask = smoothstep(0.035, 0.13, jointDist);
      const pillow = Math.pow(smoothstep(0.035, 0.44, jointDist), 0.68);

      const fine = tileNoise(u, v, 64, 64, 19);
      const speckle = tileNoise(u, v, 128, 128, 37);
      const moss = smoothstep(0.62, 0.88, tileNoise(u, v, 10, 10, 71)) * (1 - stoneMask * 0.65);

      const h =
        stoneMask * (0.28 + 0.58 * pillow) + (fine * 0.55 + speckle * 0.45) * (0.07 + 0.11 * stoneMask);
      heights[py * size + px] = h;

      const mortarR = 86 + fine * 14;
      const mortarG = 83 + fine * 13;
      const mortarB = 78 + fine * 12;

      const grainShade = 0.84 + fine * 0.22 + (speckle - 0.5) * 0.18 - (1 - pillow) * 0.12;
      let outR = mortarR + (stone.r * grainShade - mortarR) * stoneMask;
      let outG = mortarG + (stone.g * grainShade - mortarG) * stoneMask;
      let outB = mortarB + (stone.b * grainShade - mortarB) * stoneMask;

      outR += (60 - outR) * moss * 0.34;
      outG += (76 - outG) * moss * 0.34;
      outB += (48 - outB) * moss * 0.34;

      const pidx = (py * size + px) * 4;
      data[pidx] = Math.min(255, Math.max(0, Math.round(outR)));
      data[pidx + 1] = Math.min(255, Math.max(0, Math.round(outG)));
      data[pidx + 2] = Math.min(255, Math.max(0, Math.round(outB)));
      data[pidx + 3] = 255;

      const roughVal = Math.round((0.97 + (stone.gloss - 0.97) * stoneMask) * 255);
      rData[pidx] = roughVal;
      rData[pidx + 1] = roughVal;
      rData[pidx + 2] = roughVal;
      rData[pidx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  rCtx.putImageData(rImg, 0, 0);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 4;

  const normalMap = buildNormalMapFromHeightfield(heights, size, 3.2);
  return { map, normalMap, roughnessMap };
}

function createCedarShakeTextures() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);
  const rData = rImg.data;

  const heights = new Float32Array(size * size);

  const courses = 14;
  for (let py = 0; py < size; py++) {
    const v = py / size;
    const coursePos = v * courses;
    const courseIdx = Math.floor(coursePos);
    const courseLocalY = coursePos - courseIdx;

    const courseShadow = smoothstep(0.0, 0.24, courseLocalY);
    const slopeStep = 0.2 + 0.74 * courseLocalY;

    const shinglesPerCourse = 10;
    const stagger = (courseIdx % 2) * 0.52 + (hash2D(courseIdx, 19) - 0.5) * 0.26;

    for (let px = 0; px < size; px++) {
      const u = px / size;
      const shPos =
        ((u * shinglesPerCourse + stagger) % shinglesPerCourse + shinglesPerCourse) %
        shinglesPerCourse;
      const shIdx = Math.floor(shPos);
      const shLocalX = shPos - shIdx;

      const splitGap = Math.min(shLocalX, 1 - shLocalX);
      const seamMask = smoothstep(0.02, 0.075, splitGap);

      const woodVar = hash2D(shIdx + 7, courseIdx * 13 + 3);
      const silverTint = smoothstep(0.58, 1.0, woodVar);
      const grain = tileNoise(u, v, 96, 20, 17);
      const moss = smoothstep(0.72, 0.92, tileNoise(u, v, 8, 8, 43));

      heights[py * size + px] = slopeStep * seamMask + grain * 0.16;

      let baseR = 64 + woodVar * 26 + silverTint * 22;
      let baseG = 49 + woodVar * 20 + silverTint * 24;
      let baseB = 38 + woodVar * 16 + silverTint * 27;

      baseR += (52 - baseR) * moss * 0.42;
      baseG += (68 - baseG) * moss * 0.42;
      baseB += (40 - baseB) * moss * 0.42;

      const shade =
        (0.54 + 0.46 * courseShadow) * (0.4 + 0.6 * seamMask) * (0.82 + grain * 0.34);

      const pidx = (py * size + px) * 4;
      data[pidx] = Math.min(255, Math.max(0, Math.round(baseR * shade)));
      data[pidx + 1] = Math.min(255, Math.max(0, Math.round(baseG * shade)));
      data[pidx + 2] = Math.min(255, Math.max(0, Math.round(baseB * shade)));
      data[pidx + 3] = 255;

      const roughVal = Math.round((0.82 + (1 - grain) * 0.14) * 255);
      rData[pidx] = roughVal;
      rData[pidx + 1] = roughVal;
      rData[pidx + 2] = roughVal;
      rData[pidx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  rCtx.putImageData(rImg, 0, 0);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 4;

  const normalMap = buildNormalMapFromHeightfield(heights, size, 2.9);
  return { map, normalMap, roughnessMap };
}

function createTimberPlankTextures() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const heights = new Float32Array(size * size);

  const planks = 8;
  for (let py = 0; py < size; py++) {
    const v = py / size;
    const pPos = v * planks;
    const pIdx = Math.floor(pPos);
    const pLocalY = pPos - pIdx;
    const seamDist = Math.min(pLocalY, 1 - pLocalY);
    const seamMask = smoothstep(0.025, 0.085, seamDist);
    const plankTint = 0.84 + hash2D(pIdx, 43) * 0.32;

    for (let px = 0; px < size; px++) {
      const u = px / size;
      const fiber = tileNoise(u, v, 8, 72, 27) * 0.65 + tileNoise(u, v, 24, 128, 31) * 0.35;
      heights[py * size + px] = seamMask * (0.55 + fiber * 0.32);

      const shade = plankTint * (0.45 + 0.55 * seamMask) * (0.76 + fiber * 0.42);
      const pidx = (py * size + px) * 4;
      data[pidx] = Math.min(255, Math.max(0, Math.round(118 * shade)));
      data[pidx + 1] = Math.min(255, Math.max(0, Math.round(82 * shade)));
      data[pidx + 2] = Math.min(255, Math.max(0, Math.round(54 * shade)));
      data[pidx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const normalMap = buildNormalMapFromHeightfield(heights, size, 1.9);
  return { map, normalMap };
}

function createWarmWindowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.62,
    8,
    size * 0.5,
    size * 0.52,
    size * 0.66
  );
  grad.addColorStop(0.0, '#fff2c2');
  grad.addColorStop(0.28, '#ffb856');
  grad.addColorStop(0.65, '#ad511c');
  grad.addColorStop(1.0, '#2c1108');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = 'rgba(26, 10, 5, 0.52)';
  ctx.fillRect(0, 0, size, 26);
  ctx.fillRect(size * 0.48, 0, 10, size * 0.45);

  ctx.fillStyle = 'rgba(38, 16, 10, 0.58)';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(46, 0);
  ctx.quadraticCurveTo(22, size * 0.48, 34, size);
  ctx.lineTo(0, size);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(size - 46, 0);
  ctx.quadraticCurveTo(size - 22, size * 0.48, size - 34, size);
  ctx.lineTo(size, size);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSmokeWispTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const puffs = [
    [64, 64, 48, 0.48],
    [46, 56, 34, 0.36],
    [82, 58, 32, 0.34],
    [58, 42, 30, 0.3],
    [66, 80, 32, 0.28],
  ];
  for (let i = 0; i < puffs.length; i++) {
    const [cx, cy, r, a] = puffs[i];
    const g = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
    g.addColorStop(0.0, `rgba(232, 236, 242, ${a})`);
    g.addColorStop(0.45, `rgba(214, 220, 228, ${a * 0.55})`);
    g.addColorStop(1.0, 'rgba(205, 212, 220, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let _cachedCabinTextures = null;

export function getCabinTextures() {
  if (_cachedCabinTextures) return _cachedCabinTextures;
  _cachedCabinTextures = {
    fieldstone: createFieldstoneTextures(),
    cedarShake: createCedarShakeTextures(),
    timberPlank: createTimberPlankTextures(),
    windowTex: createWarmWindowTexture(),
    smokeWispTex: createSmokeWispTexture(),
    cabinShadowTex: createRadialShadowTexture({
      size: 128,
      innerRadius: 20,
      outerRadius: 62,
      stops: [
        [0, 'rgba(6, 10, 6, 0.58)'],
        [0.62, 'rgba(8, 12, 8, 0.28)'],
        [1, 'rgba(8, 12, 8, 0.0)'],
      ],
    }),
  };
  return _cachedCabinTextures;
}
