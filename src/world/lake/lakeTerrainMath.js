import { clamp, fbm, smoothstep, valueNoise } from '../worldUtils.js';

export const WATER_LEVEL = 0.0;
export const LAKE_CX = -150;
export const LAKE_CZ = -210;
export const LAKE_Z_STRETCH = 1.18;
export const CLEARING_X = 0;
export const CLEARING_Z = 0;

function ridgedFbm(x, z, octaves = 4) {
  let value = 0;
  let amplitude = 0.54;
  let frequency = 1;
  let weight = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    let signal = 1 - Math.abs(valueNoise(x * frequency, z * frequency) * 2 - 1);
    signal *= signal * weight;
    weight = clamp(signal * 1.85, 0.25, 1.0);
    value += signal * amplitude;
    norm += amplitude;
    frequency *= 2.12;
    amplitude *= 0.48;
  }

  return norm > 0 ? value / norm : 0;
}

export function sampleShoreRadius(ang) {
  return (
    194 +
    Math.sin(ang * 2.0 + 0.7) * 24 +
    Math.cos(ang * 3.0 - 0.5) * 16 +
    Math.sin(ang * 5.0 + 1.1) * 8
  );
}

function sampleRawTerrainHeight(x, z) {
  const dx = x - LAKE_CX;
  const dz = (z - LAKE_CZ) / LAKE_Z_STRETCH;
  const r = Math.hypot(dx, dz);
  const ang = Math.atan2(dz, dx);
  const shoreR = sampleShoreRadius(ang);

  if (r < shoreR) {
    const depthT = smoothstep(0, 62, shoreR - r);
    const bedRipple = (fbm(x * 0.018 + 4.1, z * 0.018 - 2.3, 2) - 0.5) * 1.4;
    return -10.5 * depthT + bedRipple * depthT;
  }

  const distInland = r - shoreR;
  const beachRise = smoothstep(0, 26, distInland) * 3.4;

  const hillMask = smoothstep(24, 155, distInland);
  const peakMask = smoothstep(118, 350, distInland);
  const hillNoise = fbm(x * 0.0042 + 12.7, z * 0.0042 - 8.3, 3);
  const ridgeA = ridgedFbm(x * 0.0026 - 5.9, z * 0.0026 + 14.2, 4);
  const ridgeB = fbm(x * 0.0018 + 21.4, z * 0.0018 - 11.7, 3);
  const fineNoise = (fbm(x * 0.019 + 3.4, z * 0.019 + 6.8, 2) - 0.5) * 2.6;

  const hills = hillMask * (6 + hillNoise * 38);
  const peaks =
    peakMask *
    (Math.pow(ridgeA, 1.35) * 185 +
      Math.pow(Math.max(0, ridgeB - 0.25) / 0.75, 1.4) * 75);

  let h = beachRise + hills + peaks + hillMask * fineNoise;

  const clearingDist = Math.hypot(x - CLEARING_X, z - CLEARING_Z);
  if (clearingDist < 60 && distInland > 6) {
    const blend = (1 - smoothstep(32, 60, clearingDist)) * smoothstep(6, 18, distInland);
    h = h + (3.2 - h) * blend;
  }

  return h;
}

// Pre-computed closed scenic shoreline road loop (~1,820 m) running north past Hawke's clearing
const ROAD_SAMPLES = 256;
const roadPtsX = new Float32Array(ROAD_SAMPLES);
const roadPtsZ = new Float32Array(ROAD_SAMPLES);
const roadPtsY = new Float32Array(ROAD_SAMPLES);
const roadArc = new Float32Array(ROAD_SAMPLES + 1);
let roadMinR = Infinity;
let roadMaxR = 0;

for (let i = 0; i < ROAD_SAMPLES; i++) {
  const ang = 0.87 - (i / ROAD_SAMPLES) * Math.PI * 2;
  const shoreR = sampleShoreRadius(ang);
  const roadR = shoreR + 62 + Math.sin(ang * 4.0 + 0.3) * 9;
  if (roadR < roadMinR) roadMinR = roadR;
  if (roadR > roadMaxR) roadMaxR = roadR;
  const x = LAKE_CX + Math.cos(ang) * roadR;
  const z = LAKE_CZ + Math.sin(ang) * roadR * LAKE_Z_STRETCH;
  roadPtsX[i] = x;
  roadPtsZ[i] = z;

  const rawY = sampleRawTerrainHeight(x, z);
  roadPtsY[i] = clamp(rawY, 4.4, 21.0);
}

roadArc[0] = 0;
for (let i = 1; i <= ROAD_SAMPLES; i++) {
  const prev = i - 1;
  const cur = i % ROAD_SAMPLES;
  roadArc[i] =
    roadArc[i - 1] + Math.hypot(roadPtsX[cur] - roadPtsX[prev], roadPtsZ[cur] - roadPtsZ[prev]);
}

for (let pass = 0; pass < 4; pass++) {
  const tmp = Float32Array.from(roadPtsY);
  for (let i = 0; i < ROAD_SAMPLES; i++) {
    const prev = (i - 1 + ROAD_SAMPLES) % ROAD_SAMPLES;
    const next = (i + 1) % ROAD_SAMPLES;
    roadPtsY[i] = Math.max(4.4, (tmp[prev] + tmp[i] * 2 + tmp[next]) * 0.25);
  }
}

export const LAKE_ROAD_LEN = roadArc[ROAD_SAMPLES];

export function sampleLakeRoadXZ(s, out) {
  const wrapped = ((s % LAKE_ROAD_LEN) + LAKE_ROAD_LEN) % LAKE_ROAD_LEN;
  let lo = 0;
  let hi = ROAD_SAMPLES - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (roadArc[mid] <= wrapped) lo = mid;
    else hi = mid - 1;
  }
  const segLen = roadArc[lo + 1] - roadArc[lo];
  const t = segLen > 1e-4 ? (wrapped - roadArc[lo]) / segLen : 0;
  const nextIdx = (lo + 1) % ROAD_SAMPLES;
  out.x = roadPtsX[lo] + (roadPtsX[nextIdx] - roadPtsX[lo]) * t;
  out.z = roadPtsZ[lo] + (roadPtsZ[nextIdx] - roadPtsZ[lo]) * t;
}

const INV_TWO_PI = 1 / (Math.PI * 2);

function sampleRoadProximity(x, z, result, maxDist = Infinity) {
  const relX = x - LAKE_CX;
  const relZ = (z - LAKE_CZ) / LAKE_Z_STRETCH;
  const r = Math.hypot(relX, relZ);
  if (maxDist < Infinity) {
    const pad = maxDist + 6;
    if (r < roadMinR - pad || r > roadMaxR + pad) {
      result.distSq = 1e9;
      result.dist = 9999;
      result.roadY = 4.4;
      return;
    }
  }

  const ang = Math.atan2(relZ, relX);
  let norm = (0.87 - ang) * INV_TWO_PI;
  norm -= Math.floor(norm);
  const centerIdx = Math.round(norm * ROAD_SAMPLES) & (ROAD_SAMPLES - 1);

  let bestSq = Infinity;
  let bestY = 4.4;
  for (let off = -4; off <= 4; off++) {
    const i0 = (centerIdx + off + ROAD_SAMPLES) & (ROAD_SAMPLES - 1);
    const i1 = (i0 + 1) & (ROAD_SAMPLES - 1);
    const ax = roadPtsX[i0];
    const az = roadPtsZ[i0];
    const bx = roadPtsX[i1];
    const bz = roadPtsZ[i1];
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    const t = lenSq > 1e-4 ? clamp(((x - ax) * abx + (z - az) * abz) / lenSq, 0, 1) : 0;
    const px = ax + abx * t;
    const pz = az + abz * t;
    const dx = x - px;
    const dz = z - pz;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestSq) {
      bestSq = dSq;
      bestY = roadPtsY[i0] + (roadPtsY[i1] - roadPtsY[i0]) * t;
    }
  }

  result.distSq = bestSq;
  result.dist = bestSq < maxDist * maxDist ? Math.sqrt(bestSq) : 9999;
  result.roadY = bestY;
}

const _roadProx = { distSq: 1e9, dist: 9999, roadY: 4.4 };

export function distToLakeRoad(x, z) {
  sampleRoadProximity(x, z, _roadProx);
  return _roadProx.dist;
}

export function getRoadOutwardNormal(x, z, out) {
  const dx = x - LAKE_CX;
  const dz = z - LAKE_CZ;
  const len = Math.hypot(dx, dz) || 1;
  out.x = dx / len;
  out.z = dz / len;
  return out;
}

export function sampleLakeMeshHeight(x, z) {
  const rawH = sampleRawTerrainHeight(x, z);
  sampleRoadProximity(x, z, _roadProx, 17.5);
  if (_roadProx.distSq < 17.5 * 17.5) {
    const blend = 1 - smoothstep(6.2, 17.5, _roadProx.dist);
    return rawH + (_roadProx.roadY - rawH) * blend;
  }
  return rawH;
}

export function sampleLakeHeight(x, z) {
  return Math.max(WATER_LEVEL, sampleLakeMeshHeight(x, z));
}
