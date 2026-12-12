import * as THREE from 'three';
import { CHUNK_SIZE } from '../core/constants.js';
import { createAerialFogUniforms, patchAerialFogShader } from './aerialFog.js';
import { createChunkStreamer } from './chunkStreamer.js';
import { buildHawkeCabinAndDock } from './hawkeCabin.js';
import { buildLakeDetails } from './lakeDetails.js';
import { buildAlpinePineForest } from './pineForest.js';
import { SUN_DIRECTION, createSunsetSkyDome } from './sky.js';
import {
  buildNormalMapFromHeightfield,
  clamp,
  fbm,
  hash2D,
  smoothstep,
  tileNoise,
  valueNoise,
} from './worldUtils.js';

export const WATER_LEVEL = 0.0;
const LAKE_CX = -150;
const LAKE_CZ = -210;
const LAKE_Z_STRETCH = 1.18;
const CLEARING_X = 0;
const CLEARING_Z = 0;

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

function sampleShoreRadius(ang) {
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

  // Rolling forested foothills rising into sharp ridged San Jacinto granite peaks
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

  // Keep Hawke's lakeside cabin clearing flat enough for comfortable pad takeoff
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

for (let i = 0; i < ROAD_SAMPLES; i++) {
  // Sweep clockwise (decreasing angle) so increasing s heads North (-Z) along east shore
  const ang = 0.87 - (i / ROAD_SAMPLES) * Math.PI * 2;
  const shoreR = sampleShoreRadius(ang);
  const roadR = shoreR + 62 + Math.sin(ang * 4.0 + 0.3) * 9;
  const x = LAKE_CX + Math.cos(ang) * roadR;
  const z = LAKE_CZ + Math.sin(ang) * roadR * LAKE_Z_STRETCH;
  roadPtsX[i] = x;
  roadPtsZ[i] = z;

  const rawY = sampleRawTerrainHeight(x, z);
  const clampedGrade = clamp(rawY, 4.4, 21.0);
  roadPtsY[i] = clampedGrade;
}

roadArc[0] = 0;
for (let i = 1; i <= ROAD_SAMPLES; i++) {
  const prev = i - 1;
  const cur = i % ROAD_SAMPLES;
  roadArc[i] = roadArc[i - 1] + Math.hypot(roadPtsX[cur] - roadPtsX[prev], roadPtsZ[cur] - roadPtsZ[prev]);
}

// Smooth road elevation vertically along loop to prevent abrupt humps
for (let pass = 0; pass < 4; pass++) {
  const tmp = Float32Array.from(roadPtsY);
  for (let i = 0; i < ROAD_SAMPLES; i++) {
    const prev = (i - 1 + ROAD_SAMPLES) % ROAD_SAMPLES;
    const next = (i + 1) % ROAD_SAMPLES;
    roadPtsY[i] = Math.max(4.4, (tmp[prev] + tmp[i] * 2 + tmp[next]) * 0.25);
  }
}

export const LAKE_ROAD_LEN = roadArc[ROAD_SAMPLES];

/**
 * Samples (x, z) along the scenic Lake Hemet shoreline highway loop at arc-length `s`.
 * @param {number} s Arc-length distance in meters along the closed road loop.
 * @param {{ x: number, z: number }} out
 */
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

/**
 * Computes distance and closest graded road elevation for any world (x, z).
 */
function sampleRoadProximity(x, z, result) {
  let bestCoarseIdx = 0;
  let bestCoarseSq = Infinity;
  for (let i = 0; i < ROAD_SAMPLES; i += 8) {
    const dx = x - roadPtsX[i];
    const dz = z - roadPtsZ[i];
    const dSq = dx * dx + dz * dz;
    if (dSq < bestCoarseSq) {
      bestCoarseSq = dSq;
      bestCoarseIdx = i;
    }
  }

  let bestSq = Infinity;
  let bestY = 4.4;
  for (let off = -9; off <= 9; off++) {
    const i0 = (bestCoarseIdx + off + ROAD_SAMPLES) % ROAD_SAMPLES;
    const i1 = (i0 + 1) % ROAD_SAMPLES;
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

  result.dist = Math.sqrt(bestSq);
  result.roadY = bestY;
}

const _roadProx = { dist: 9999, roadY: 4.4 };

export function distToLakeRoad(x, z) {
  sampleRoadProximity(x, z, _roadProx);
  return _roadProx.dist;
}

/**
 * Unit XZ vector pointing away from Lake Hemet toward the outer pine forest.
 */
export function getRoadOutwardNormal(x, z, out) {
  const dx = x - LAKE_CX;
  const dz = z - LAKE_CZ;
  const len = Math.hypot(dx, dz) || 1;
  out.x = dx / len;
  out.z = dz / len;
  return out;
}

/**
 * Evaluates rendered terrain mesh height (including underwater lakebed below y = 0).
 */
export function sampleLakeMeshHeight(x, z) {
  const rawH = sampleRawTerrainHeight(x, z);
  sampleRoadProximity(x, z, _roadProx);
  if (_roadProx.dist < 17.5) {
    const blend = 1 - smoothstep(6.2, 17.5, _roadProx.dist);
    return rawH + (_roadProx.roadY - rawH) * blend;
  }
  return rawH;
}

/**
 * Evaluates solid/water surface height for helicopter flight & ground vehicles.
 */
export function sampleLakeHeight(x, z) {
  return Math.max(WATER_LEVEL, sampleLakeMeshHeight(x, z));
}

function createRoadAsphaltTextures() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Mountain highway tarmac base
  ctx.fillStyle = '#3a3b3e';
  ctx.fillRect(0, 0, size, size);

  // Subtle asphalt aggregate noise
  for (let i = 0; i < 4200; i++) {
    const x = Math.floor(hash2D(i * 1.3, 7.1) * size);
    const y = Math.floor(hash2D(i * 2.7, 13.4) * size);
    const tone = 46 + Math.floor(hash2D(x, y) * 28);
    ctx.fillStyle = `rgb(${tone}, ${tone + 1}, ${tone + 2})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Gravel shoulder fade along outer edges (U = 0..1 across width)
  const leftGrad = ctx.createLinearGradient(0, 0, 26, 0);
  leftGrad.addColorStop(0, 'rgba(116, 108, 92, 0.92)');
  leftGrad.addColorStop(1, 'rgba(58, 59, 62, 0)');
  ctx.fillStyle = leftGrad;
  ctx.fillRect(0, 0, 26, size);

  const rightGrad = ctx.createLinearGradient(size - 26, 0, size, 0);
  rightGrad.addColorStop(0, 'rgba(58, 59, 62, 0)');
  rightGrad.addColorStop(1, 'rgba(116, 108, 92, 0.92)');
  ctx.fillStyle = rightGrad;
  ctx.fillRect(size - 26, 0, 26, size);

  // Faint white edge lines
  ctx.fillStyle = 'rgba(218, 222, 214, 0.45)';
  ctx.fillRect(28, 0, 3, size);
  ctx.fillRect(size - 31, 0, 3, size);

  // Weathered yellow center dashed stripe along V
  ctx.fillStyle = 'rgba(224, 178, 62, 0.85)';
  for (let y = 14; y < size; y += 64) {
    ctx.fillRect(size * 0.5 - 2.5, y, 5, 34);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function createAlpineTerrainTextures() {
  const size = 256;

  // 1. Forest floor: alpine grass blades, pine-needle duff, and dark loam
  const floorCanvas = document.createElement('canvas');
  floorCanvas.width = size;
  floorCanvas.height = size;
  const fCtx = floorCanvas.getContext('2d');
  const fImg = fCtx.createImageData(size, size);
  const fData = fImg.data;
  const fHeights = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const macro = tileNoise(u, v, 6, 6, 3);
      const duff = tileNoise(u, v, 18, 18, 19);
      const bladeA = tileNoise(u + v * 0.2, v, 48, 36, 31);
      const bladeB = tileNoise(u - v * 0.25, v, 42, 48, 47);
      const micro = tileNoise(u, v, 72, 72, 61);
      const h = macro * 0.35 + duff * 0.28 + Math.max(bladeA, bladeB) * 0.25 + micro * 0.12;
      fHeights[py * size + px] = h;

      // Neutral-tinted light-catching albedo so vertex biome colors control overall hue
      const shade = 152 + h * 92 + (micro - 0.5) * 26;
      const idx = (py * size + px) * 4;
      fData[idx] = Math.min(255, Math.max(0, Math.round(shade * 1.02)));
      fData[idx + 1] = Math.min(255, Math.max(0, Math.round(shade * 1.04)));
      fData[idx + 2] = Math.min(255, Math.max(0, Math.round(shade * 0.94)));
      fData[idx + 3] = 255;
    }
  }
  fCtx.putImageData(fImg, 0, 0);
  const floorMap = new THREE.CanvasTexture(floorCanvas);
  floorMap.wrapS = THREE.RepeatWrapping;
  floorMap.wrapT = THREE.RepeatWrapping;
  floorMap.colorSpace = THREE.SRGBColorSpace;
  floorMap.anisotropy = 4;
  const floorNormalMap = buildNormalMapFromHeightfield(fHeights, size, 2.6);

  // 2. Sierra granite rock: fractured crags, mineral speckle, and quartz seams
  const rockCanvas = document.createElement('canvas');
  rockCanvas.width = size;
  rockCanvas.height = size;
  const rCtx = rockCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);
  const rData = rImg.data;
  const rHeights = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const warp = (tileNoise(u, v, 6, 6, 11) - 0.5) * 0.18;
      const fracture = Math.abs(tileNoise(u + warp, v * 1.4, 12, 8, 23) * 2 - 1);
      const ledge = smoothstep(0.12, 0.55, fracture);
      const grain = tileNoise(u, v, 40, 40, 37);
      const speckle = tileNoise(u, v, 84, 84, 53);
      const h = ledge * 0.62 + grain * 0.24 + speckle * 0.14;
      rHeights[py * size + px] = h;

      const shade = 128 + ledge * 74 + (speckle - 0.5) * 48;
      const idx = (py * size + px) * 4;
      rData[idx] = Math.min(255, Math.max(0, Math.round(shade * 1.01)));
      rData[idx + 1] = Math.min(255, Math.max(0, Math.round(shade * 0.99)));
      rData[idx + 2] = Math.min(255, Math.max(0, Math.round(shade * 0.96)));
      rData[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);
  const rockMap = new THREE.CanvasTexture(rockCanvas);
  rockMap.wrapS = THREE.RepeatWrapping;
  rockMap.wrapT = THREE.RepeatWrapping;
  rockMap.colorSpace = THREE.SRGBColorSpace;
  rockMap.anisotropy = 4;
  const rockNormalMap = buildNormalMapFromHeightfield(rHeights, size, 3.4);

  return {
    floor: { map: floorMap, normalMap: floorNormalMap },
    rock: { map: rockMap, normalMap: rockNormalMap },
    dispose() {
      floorMap.dispose();
      floorNormalMap.dispose();
      rockMap.dispose();
      rockNormalMap.dispose();
    },
  };
}

function createAlpineWaterMaterial(sunDir, fogColor) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: { value: 0.00084 },
      uLakeCenter: { value: new THREE.Vector2(LAKE_CX, LAKE_CZ) },
      uLakeZStretch: { value: LAKE_Z_STRETCH },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec2 uLakeCenter;
      uniform float uLakeZStretch;
      varying vec3 vWorldPos;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash12(i);
        float b = hash12(i + vec2(1.0, 0.0));
        float c = hash12(i + vec2(0.0, 1.0));
        float d = hash12(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float waterHeight(vec2 p, float t, float detailAtten) {
        vec2 warp = vec2(
          vnoise(p * 0.026 + vec2(t * 0.06, -t * 0.04)),
          vnoise(p * 0.026 + vec2(-t * 0.05 + 17.3, t * 0.07 - 9.1))
        ) - 0.5;
        vec2 wp = p + warp * 5.5;

        // Rotate into prevailing mountain-breeze coordinates with anisotropic wind stretch
        mat2 breezeRot = mat2(0.84, -0.54, 0.54, 0.84);
        vec2 bp = (breezeRot * wp) * vec2(1.0, 1.75);

        mat2 octRot = mat2(0.80, -0.60, 0.60, 0.80);

        // Octave 1: broad gentle lake swell
        float n1 = vnoise(bp * 0.048 + vec2(t * 0.24, -t * 0.14));

        // Octave 2: medium wind chop (softly peaked)
        vec2 p2 = (octRot * bp) * 0.125 + vec2(-t * 0.34, t * 0.27);
        float v2 = vnoise(p2);
        float n2 = mix(v2, 1.0 - abs(v2 * 2.0 - 1.0), 0.45);

        // Octave 3: crisp ripples (softly peaked, distance-attenuated)
        vec2 p3 = (octRot * (octRot * bp)) * 0.29 + vec2(t * 0.48, t * 0.36);
        float v3 = vnoise(p3);
        float n3 = mix(v3, 1.0 - abs(v3 * 2.0 - 1.0), 0.45);

        // Octave 4: fine capillary sparkle
        vec2 p4 = (octRot * bp) * 0.64 + vec2(-t * 0.65, -t * 0.42);
        float n4 = vnoise(p4);

        return n1 * 0.42 +
               n2 * 0.28 +
               n3 * (0.18 * (0.35 + 0.65 * detailAtten)) +
               n4 * (0.12 * detailAtten);
      }

      void main() {
        vec2 wp = vWorldPos.xz;
        float t = uTime;
        float dist = length(cameraPosition - vWorldPos);

        // Analytical distance from winding Lake Hemet shoreline
        vec2 lRel = vec2(wp.x - uLakeCenter.x, (wp.y - uLakeCenter.y) / uLakeZStretch);
        float lR = length(lRel);
        float lAng = atan(lRel.y, lRel.x);
        float shoreR =
          194.0 +
          sin(lAng * 2.0 + 0.7) * 24.0 +
          cos(lAng * 3.0 - 0.5) * 16.0 +
          sin(lAng * 5.0 + 1.1) * 8.0;
        float shoreDist = max(0.0, shoreR - lR);
        float depthT = smoothstep(0.0, 26.0, shoreDist);

        // Macro wind-gust ("cat's paw") field + shoreline cove shelter
        float g1 = vnoise(wp * 0.0062 + t * vec2(0.022, -0.015));
        mat2 gustRot = mat2(0.84, -0.54, 0.54, 0.84);
        float g2 = vnoise((gustRot * wp) * 0.0145 + t * vec2(-0.018, 0.026));
        float windRaw = smoothstep(0.24, 0.78, g1 * 0.62 + g2 * 0.38);
        float shelter = mix(0.32, 1.0, smoothstep(0.0, 26.0, shoreDist));
        float windGust = mix(0.16, 1.0, windRaw * shelter);

        // Distance-adaptive 3-tap finite-difference ripple normals
        float detailAtten = 1.0 - smoothstep(110.0, 540.0, dist);
        float eps = mix(0.38, 1.75, smoothstep(45.0, 520.0, dist));
        float h0 = waterHeight(wp, t, detailAtten);
        float hx = waterHeight(wp + vec2(eps, 0.0), t, detailAtten);
        float hz = waterHeight(wp + vec2(0.0, eps), t, detailAtten);

        float dx = (h0 - hx) / eps;
        float dz = (h0 - hz) / eps;
        float normalScale = mix(0.14, 0.72, windGust) / (1.0 + dist * 0.00085);
        vec3 N = normalize(vec3(dx * normalScale, 1.0, dz * normalScale));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);

        // Depth-graded alpine dark blue water with macro basin variation & cat's-paw contrast
        vec3 shallowCol = vec3(0.022, 0.088, 0.115);
        vec3 deepWater = vec3(0.005, 0.021, 0.062);
        vec3 midBlue = vec3(0.015, 0.052, 0.122);
        float basinTone = vnoise(wp * 0.0085 + vec2(4.2, -7.1));
        vec3 deepBody = mix(deepWater, midBlue, clamp(0.32 + basinTone * 0.42 + (h0 - 0.5) * 0.38, 0.0, 1.0));
        deepBody *= mix(1.06, 0.84, windGust);
        vec3 col = mix(shallowCol, deepBody, depthT);

        // Sky-gradient & mountain rim Fresnel reflection
        vec3 R = reflect(-V, N);
        float reflElev = clamp(R.y, 0.0, 1.0);
        vec2 reflXZ = length(R.xz) > 0.0001 ? normalize(R.xz) : vec2(0.0, -1.0);
        vec2 sunXZ = length(uSunDir.xz) > 0.0001 ? normalize(uSunDir.xz) : vec2(0.0, -1.0);
        float sunHoriz = pow(max(dot(reflXZ, sunXZ), 0.0), 2.5);
        vec3 mtnSilhouetteCol = vec3(0.028, 0.055, 0.085);
        vec3 horizonRefl = mix(vec3(0.10, 0.16, 0.25), vec3(0.42, 0.26, 0.14), sunHoriz);
        vec3 zenithRefl = vec3(0.04, 0.09, 0.21);
        vec3 skyReflect = mix(mtnSilhouetteCol, horizonRefl, smoothstep(0.02, 0.14, reflElev));
        skyReflect = mix(skyReflect, zenithRefl, smoothstep(0.14, 0.58, reflElev));
        col = mix(col, skyReflect, fresnel * mix(0.66, 0.48, windGust));

        // Organic non-uniform shoreline lapping foam
        float shoreNoise =
          vnoise(wp * 0.16 + vec2(t * 0.25, -t * 0.18)) * 0.65 +
          vnoise(wp * 0.42 - vec2(t * 0.35, t * 0.22)) * 0.35;
        float foamReach = 1.8 + shoreNoise * 2.4;
        float foamWave = 0.5 + 0.5 * sin(shoreDist * 2.3 - t * 2.2 + shoreNoise * 3.8 + h0 * 3.2);
        float foamMask = (1.0 - smoothstep(0.0, foamReach, shoreDist)) * (0.28 + 0.72 * foamWave) * smoothstep(0.22, 0.78, shoreNoise);
        col = mix(col, vec3(0.55, 0.64, 0.72), clamp(foamMask * 0.46, 0.0, 0.48));

        // Crisp golden-hour solar reflection & sparkle (tighter on calm patches, broken scatter on gusts)
        float sunSpec = pow(max(dot(R, uSunDir), 0.0), mix(190.0, 115.0, windGust));
        float sunSparkle = pow(max(dot(R, uSunDir), 0.0), mix(36.0, 24.0, windGust));
        col += (vec3(1.85, 1.22, 0.54) * sunSpec + vec3(0.68, 0.40, 0.17) * sunSparkle) * mix(0.72, 1.18, windGust);

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.FrontSide,
    depthWrite: true,
    fog: false,
  });
}

function buildScenicLakeRoad(scene, aerialFogUniforms) {
  const roadTex = createRoadAsphaltTextures();
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: 0.92,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  roadMat.customProgramCacheKey = () => 'lake-road-fog-v1';
  roadMat.onBeforeCompile = (shader) => {
    patchAerialFogShader(shader, aerialFogUniforms);
  };

  const segments = 256;
  const halfW = 5.6;
  const positions = new Float32Array((segments + 1) * 2 * 3);
  const normals = new Float32Array((segments + 1) * 2 * 3);
  const uvs = new Float32Array((segments + 1) * 2 * 2);
  const indices = [];

  const pt = { x: 0, z: 0 };
  const nextPt = { x: 0, z: 0 };

  for (let i = 0; i <= segments; i++) {
    const s = (i / segments) * LAKE_ROAD_LEN;
    sampleLakeRoadXZ(s, pt);
    sampleLakeRoadXZ(s + 3.0, nextPt);

    const fx = nextPt.x - pt.x;
    const fz = nextPt.z - pt.z;
    const fLen = Math.hypot(fx, fz) || 1;
    const rightX = -fz / fLen;
    const rightZ = fx / fLen;

    const lx = pt.x - rightX * halfW;
    const lz = pt.z - rightZ * halfW;
    const rx = pt.x + rightX * halfW;
    const rz = pt.z + rightZ * halfW;

    const ly = sampleLakeMeshHeight(lx, lz) + 0.09;
    const ry = sampleLakeMeshHeight(rx, rz) + 0.09;

    const vBase = i * 6;
    positions[vBase] = lx;
    positions[vBase + 1] = ly;
    positions[vBase + 2] = lz;
    positions[vBase + 3] = rx;
    positions[vBase + 4] = ry;
    positions[vBase + 5] = rz;

    normals[vBase] = 0;
    normals[vBase + 1] = 1;
    normals[vBase + 2] = 0;
    normals[vBase + 3] = 0;
    normals[vBase + 4] = 1;
    normals[vBase + 5] = 0;

    const uvBase = i * 4;
    const vCoord = s / 16;
    uvs[uvBase] = 0;
    uvs[uvBase + 1] = vCoord;
    uvs[uvBase + 2] = 1;
    uvs[uvBase + 3] = vCoord;

    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const roadMesh = new THREE.Mesh(geo, roadMat);
  roadMesh.name = 'Lake_Shoreline_Road';
  roadMesh.receiveShadow = true;
  roadMesh.matrixAutoUpdate = false;
  roadMesh.updateMatrix();
  scene.add(roadMesh);

  return {
    dispose() {
      scene.remove(roadMesh);
      geo.dispose();
      roadMat.dispose();
      roadTex.dispose();
    },
  };
}

const LAKE_PALETTE = {
  LAKEBED: new THREE.Color(0x203234),
  SHORE: new THREE.Color(0x766c58),
  MEADOW: new THREE.Color(0x4b6a37),
  PINE_FLOOR: new THREE.Color(0x2c4225),
  GRANITE: new THREE.Color(0x6e716d),
  GRANITE_PEAK: new THREE.Color(0xa6a8a2),
  FROST_CREST: new THREE.Color(0xc2c7cb),
};

/**
 * Creates the Lake Hemet / San Jacinto alpine pine forest world inspired by
 * Stringfellow Hawke's lakeside cabin filming area in Airwolf.
 */
export function createLakeWorld(scene) {
  const sky = createSunsetSkyDome(scene, 0x7e8ea0, { alpine: true });
  const aerialFogUniforms = createAerialFogUniforms(SUN_DIRECTION);
  const terrainTextures = createAlpineTerrainTextures();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: terrainTextures.floor.map,
    normalMap: terrainTextures.floor.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.92,
    metalness: 0.03,
    flatShading: false,
  });
  terrainMat.customProgramCacheKey = () => 'lake-terrain-triplanar-v1';
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uRockMap = { value: terrainTextures.rock.map };
    shader.uniforms.uRockNormalMap = { value: terrainTextures.rock.normalMap };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vLkWorldPos;
varying vec3 vLkWorldNormal;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 lkWp = modelMatrix * vec4( transformed, 1.0 );
vLkWorldPos = lkWp.xyz;
vLkWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uRockMap;
uniform sampler2D uRockNormalMap;
varying vec3 vLkWorldPos;
varying vec3 vLkWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec3 lkWN = normalize( vLkWorldNormal );
  float lkCliffBlend = 1.0 - smoothstep( 0.68, 0.85, abs( lkWN.y ) );

  vec2 lkFloorMicroUv = vLkWorldPos.xz * 0.034;
  vec2 lkFloorMacroUv = lkFloorMicroUv * 0.17 + vec2( 0.41, 0.19 );
  vec4 lkFloorCol = mix( texture2D( map, lkFloorMicroUv ), texture2D( map, lkFloorMacroUv ), 0.42 );

  vec2 lkWallXMicro = vec2( vLkWorldPos.z, vLkWorldPos.y ) * 0.032;
  vec2 lkWallZMicro = vec2( vLkWorldPos.x, vLkWorldPos.y ) * 0.032;
  float lkWX = pow( abs( lkWN.x ), 3.0 );
  float lkWZ = pow( abs( lkWN.z ), 3.0 );
  float lkWSum = max( lkWX + lkWZ, 0.0001 );
  lkWX /= lkWSum;
  lkWZ /= lkWSum;

  vec4 lkRockX = mix(
    texture2D( uRockMap, lkWallXMicro ),
    texture2D( uRockMap, lkWallXMicro * 0.17 + vec2( 0.27, 0.15 ) ),
    0.40
  );
  vec4 lkRockZ = mix(
    texture2D( uRockMap, lkWallZMicro ),
    texture2D( uRockMap, lkWallZMicro * 0.17 + vec2( 0.51, 0.23 ) ),
    0.40
  );
  vec4 lkRockCol = lkRockX * lkWX + lkRockZ * lkWZ;

  diffuseColor *= mix( lkFloorCol, lkRockCol, lkCliffBlend );
  float lkWet = 1.0 - smoothstep( -0.15, 1.45, vLkWorldPos.y );
  diffuseColor.rgb *= mix( 1.0, 0.56, lkWet );
#endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#if defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 lkNWorld = normalize( vLkWorldNormal );
  float lkNCliffBlend = 1.0 - smoothstep( 0.68, 0.85, abs( lkNWorld.y ) );

  vec2 lkFNMicroUv = vLkWorldPos.xz * 0.034;
  vec3 lkFNMicro = texture2D( normalMap, lkFNMicroUv ).xyz * 2.0 - 1.0;
  vec3 lkFNMacro = texture2D( normalMap, lkFNMicroUv * 0.17 + vec2( 0.41, 0.19 ) ).xyz * 2.0 - 1.0;
  vec2 lkFNXY = ( lkFNMicro.xy * 0.68 + lkFNMacro.xy * 0.32 ) * normalScale;
  vec3 lkFloorWorldN = normalize( lkNWorld + vec3( lkFNXY.x, 0.0, lkFNXY.y ) * 0.55 );

  vec3 lkBlendedWorldN = lkFloorWorldN;
  if ( lkNCliffBlend > 0.001 ) {
    vec2 lkRNXUv = vec2( vLkWorldPos.z, vLkWorldPos.y ) * 0.032;
    vec2 lkRNZUv = vec2( vLkWorldPos.x, vLkWorldPos.y ) * 0.032;
    float lkNWX = pow( abs( lkNWorld.x ), 3.0 );
    float lkNWZ = pow( abs( lkNWorld.z ), 3.0 );
    float lkNWSum = max( lkNWX + lkNWZ, 0.0001 );
    lkNWX /= lkNWSum;
    lkNWZ /= lkNWSum;

    vec3 lkRNX = mix(
      texture2D( uRockNormalMap, lkRNXUv ).xyz * 2.0 - 1.0,
      texture2D( uRockNormalMap, lkRNXUv * 0.17 + vec2( 0.27, 0.15 ) ).xyz * 2.0 - 1.0,
      0.34
    );
    vec3 lkRNZ = mix(
      texture2D( uRockNormalMap, lkRNZUv ).xyz * 2.0 - 1.0,
      texture2D( uRockNormalMap, lkRNZUv * 0.17 + vec2( 0.51, 0.23 ) ).xyz * 2.0 - 1.0,
      0.34
    );
    vec3 lkRockWorldNX = normalize( lkNWorld + vec3( 0.0, lkRNX.y, -lkRNX.x * sign( lkNWorld.x + 0.0001 ) ) * normalScale.x * 0.65 );
    vec3 lkRockWorldNZ = normalize( lkNWorld + vec3( lkRNZ.x * sign( lkNWorld.z + 0.0001 ), lkRNZ.y, 0.0 ) * normalScale.x * 0.65 );
    vec3 lkRockSum = lkRockWorldNX * lkNWX + lkRockWorldNZ * lkNWZ;
    vec3 lkRockWorldN = length( lkRockSum ) > 0.0001 ? normalize( lkRockSum ) : lkNWorld;
    lkBlendedWorldN = normalize( mix( lkFloorWorldN, lkRockWorldN, lkNCliffBlend ) );
  }
  normal = normalize( ( viewMatrix * vec4( lkBlendedWorldN, 0.0 ) ).xyz );
#endif`
      );

    patchAerialFogShader(shader, aerialFogUniforms, { worldPosVar: 'vLkWorldPos' });
  };

  const scratch = new THREE.Color();

  function populateChunk(mesh, cx, cz) {
    const offsetX = cx * CHUNK_SIZE;
    const offsetZ = cz * CHUNK_SIZE;
    mesh.position.set(offsetX, 0, offsetZ);
    mesh.updateMatrix();

    const pos = mesh.geometry.attributes.position;
    const col = mesh.geometry.attributes.color;
    const colors = col.array;

    for (let i = 0; i < pos.count; i++) {
      const wx = offsetX + pos.getX(i);
      const wz = offsetZ + pos.getZ(i);
      const y = sampleLakeMeshHeight(wx, wz);
      pos.setY(i, y);

      if (y < 0.15) {
        scratch.copy(LAKE_PALETTE.LAKEBED).lerp(LAKE_PALETTE.SHORE, smoothstep(-3.0, 0.15, y));
      } else if (y < 2.2) {
        scratch.copy(LAKE_PALETTE.SHORE).lerp(LAKE_PALETTE.MEADOW, smoothstep(0.4, 2.2, y));
      } else if (y < 16) {
        const forestMix = smoothstep(2.2, 16, y);
        const groveShade = smoothstep(0.32, 0.72, fbm(wx * 0.0075 + 4.2, wz * 0.0075 - 9.1, 2));
        scratch.copy(LAKE_PALETTE.MEADOW).lerp(LAKE_PALETTE.PINE_FLOOR, Math.min(1, forestMix * 0.65 + groveShade * 0.32));
      } else if (y < 52) {
        const graniteMix = smoothstep(20, 52, y);
        scratch.copy(LAKE_PALETTE.PINE_FLOOR).lerp(LAKE_PALETTE.GRANITE, graniteMix * 0.7);
      } else if (y < 145) {
        const peakMix = smoothstep(52, 145, y);
        scratch.copy(LAKE_PALETTE.GRANITE).lerp(LAKE_PALETTE.GRANITE_PEAK, peakMix * 0.85);
      } else {
        const frostMix = smoothstep(145, 225, y);
        scratch.copy(LAKE_PALETTE.GRANITE_PEAK).lerp(LAKE_PALETTE.FROST_CREST, frostMix * 0.75);
      }

      const tint = (hash2D(Math.round(wx), Math.round(wz)) - 0.5) * 0.06;
      colors[i * 3] = Math.min(1, Math.max(0, scratch.r + tint));
      colors[i * 3 + 1] = Math.min(1, Math.max(0, scratch.g + tint * 0.9));
      colors[i * 3 + 2] = Math.min(1, Math.max(0, scratch.b + tint * 0.8));
    }

    pos.needsUpdate = true;
    col.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
  }

  const chunks = createChunkStreamer({
    scene,
    name: 'Lake_Alpine_Terrain',
    material: terrainMat,
    populateChunk,
    receiveShadow: true,
  });

  chunks.update(0, 0, true);

  // Reflective Alpine Lake water plane
  const waterGeo = new THREE.PlaneGeometry(880, 920, 1, 1);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = createAlpineWaterMaterial(SUN_DIRECTION, new THREE.Color(0x7e8ea0));
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.name = 'Lake_Hemet_Water';
  waterMesh.position.set(LAKE_CX, WATER_LEVEL, LAKE_CZ);
  waterMesh.matrixAutoUpdate = false;
  waterMesh.updateMatrix();
  scene.add(waterMesh);

  const cabin = buildHawkeCabinAndDock(scene, aerialFogUniforms, {
    sampleLakeHeight,
    lakeCenterX: LAKE_CX,
    lakeCenterZ: LAKE_CZ,
  });
  const road = buildScenicLakeRoad(scene, aerialFogUniforms);
  const forest = buildAlpinePineForest(scene, aerialFogUniforms, {
    sampleLakeMeshHeight,
    distToLakeRoad,
    lakeCenterX: LAKE_CX,
    lakeCenterZ: LAKE_CZ,
    clearingX: CLEARING_X,
    clearingZ: CLEARING_Z,
    cabinX: -26,
    cabinZ: -18,
  });
  const details = buildLakeDetails(scene, aerialFogUniforms, {
    sampleLakeMeshHeight,
    sampleLakeRoadXZ,
    lakeRoadLen: LAKE_ROAD_LEN,
    lakeCenterX: LAKE_CX,
    lakeCenterZ: LAKE_CZ,
    cabinX: -26,
    cabinZ: -18,
    clearingX: CLEARING_X,
    clearingZ: CLEARING_Z,
  });

  const spawnGroundY = sampleLakeHeight(CLEARING_X, CLEARING_Z);
  let worldClock = 0;

  function isWaterAt(x, z) {
    return sampleLakeMeshHeight(x, z) < WATER_LEVEL - 0.12;
  }

  function checkCollision(x, y, z, radius, outHit) {
    if (cabin.checkCollision(x, y, z, radius, outHit)) return true;
    if (forest.checkCollision(x, y, z, radius, outHit)) return true;
    return false;
  }

  return {
    mapId: 'lake',
    isNight: false,
    setSlasMix() {},
    lair: {
      loaded: true,
      centerX: 0,
      centerZ: 0,
      rimY: -100,
      outerRadius: 0,
      getInnerRadius: () => 999,
      setLightingBlend() {},
      dispose() {},
    },
    lighting: {
      hemiSky: 0xbad6f5,
      hemiGround: 0x303b25,
      fogColor: 0x7e8ea0,
      fogDensity: 0.00084,
      sunIntensity: 2.85,
      rimIntensity: 0.92,
    },
    spawn: {
      position: [CLEARING_X, spawnGroundY + 1.35, CLEARING_Z],
      yaw: 0.25,
      inLair: false,
      hasExitedLair: true,
    },
    intro: {
      target: [-40, 12, -55],
      radiusStart: 195,
      radiusEnd: 145,
      heightStart: 76,
      heightEnd: 54,
    },
    aerialFogUniforms,
    setAerialFogMix(mix) {
      aerialFogUniforms.uAerialMix.value = Math.max(0, Math.min(1, mix));
    },
    getGroundHeight: sampleLakeHeight,
    waterLevel: WATER_LEVEL,
    isWaterAt,
    checkCollision,
    update(dt, playerPos) {
      worldClock += dt;
      sky.update(dt, playerPos);
      waterMat.uniforms.uTime.value = worldClock;
      if (scene.fog) {
        waterMat.uniforms.uFogColor.value.copy(scene.fog.color);
        waterMat.uniforms.uFogDensity.value = scene.fog.density;
      }
      cabin.update(dt, worldClock);
      details.update(dt, worldClock);
      chunks.update(playerPos.x, playerPos.z, false);
    },
    dispose() {
      sky.dispose();
      cabin.dispose();
      road.dispose();
      forest.dispose();
      details.dispose();
      scene.remove(waterMesh);
      waterGeo.dispose();
      waterMat.dispose();
      chunks.dispose();
      terrainMat.dispose();
      terrainTextures.dispose();
    },
  };
}
