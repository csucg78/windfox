import * as THREE from 'three';
import {
  CHUNK_SEGMENTS,
  CHUNK_SIZE,
  MAX_CHUNKS_PER_FRAME,
  VIEW_RADIUS,
} from '../core/constants.js';
import { createAerialFogUniforms, patchAerialFogShader } from './aerialFog.js';
import { SUN_DIRECTION, createSunsetSkyDome } from './sky.js';
import { clamp, fbm, hash2D, smoothstep } from './worldUtils.js';

export const WATER_LEVEL = 0.0;
const LAKE_CX = -150;
const LAKE_CZ = -210;
const LAKE_Z_STRETCH = 1.18;
const CLEARING_X = 0;
const CLEARING_Z = 0;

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

  // Gently rolling pine foothills transitioning into steep San Jacinto granite peaks
  const hillMask = smoothstep(24, 155, distInland);
  const peakMask = smoothstep(140, 380, distInland);
  const hillNoise = fbm(x * 0.0042 + 12.7, z * 0.0042 - 8.3, 3);
  const peakNoise = fbm(x * 0.0031 - 5.9, z * 0.0031 + 14.2, 4);
  const fineNoise = (fbm(x * 0.019 + 3.4, z * 0.019 + 6.8, 2) - 0.5) * 2.6;

  const hills = hillMask * (6 + hillNoise * 38);
  const peaks = peakMask * Math.pow(Math.max(0, peakNoise - 0.22) / 0.78, 1.35) * 155;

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

function createAlpineWaterMaterial(sunDir, fogColor) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: { value: 0.00092 },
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
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz * 0.085;
        float t = uTime;
        float w1 = sin(p.x * 1.7 + p.y * 1.1 + t * 1.45) * cos(p.y * 1.4 - t * 1.1);
        float w2 = sin(p.x * 3.1 - p.y * 2.5 - t * 1.85);
        float nx = (cos(p.x * 1.7 + p.y * 1.1 + t * 1.45) * 1.7 + cos(p.x * 3.1 - p.y * 2.5 - t * 1.85) * 1.5) * 0.055;
        float nz = (sin(p.y * 1.4 - t * 1.1) * -1.4 + sin(p.x * 3.1 - p.y * 2.5 - t * 1.85) * 1.2) * 0.055;
        vec3 N = normalize(vec3(nx, 1.0, nz));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);

        vec3 deepWater = vec3(0.035, 0.14, 0.20);
        vec3 shallowTeal = vec3(0.08, 0.27, 0.30);
        vec3 skyReflect = vec3(0.24, 0.42, 0.58);
        vec3 col = mix(deepWater, shallowTeal, clamp(0.35 + w1 * 0.12 + w2 * 0.08, 0.0, 1.0));
        col = mix(col, skyReflect, fresnel * 0.65);

        vec3 R = reflect(-V, N);
        float sunSpec = pow(max(dot(R, uSunDir), 0.0), 140.0);
        float sunSparkle = pow(max(dot(R, uSunDir), 0.0), 28.0);
        col += vec3(1.8, 1.18, 0.52) * sunSpec + vec3(0.65, 0.38, 0.16) * sunSparkle;

        float dist = length(cameraPosition - vWorldPos);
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

function buildHawkeCabinAndDock(scene, aerialFogUniforms) {
  const cabinRoot = new THREE.Group();
  cabinRoot.name = 'Hawke_Lakeside_Cabin';
  scene.add(cabinRoot);

  const disposables = [];
  const track = (item) => {
    disposables.push(item);
    return item;
  };

  const logMat = applyFog(
    track(new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.88, metalness: 0.04 }))
  );
  const darkTimberMat = applyFog(
    track(new THREE.MeshStandardMaterial({ color: 0x3b2a1d, roughness: 0.9, metalness: 0.05 }))
  );
  const roofMat = applyFog(
    track(new THREE.MeshStandardMaterial({ color: 0x2c2e31, roughness: 0.86, metalness: 0.08 }))
  );
  const stoneMat = applyFog(
    track(new THREE.MeshStandardMaterial({ color: 0x6f6e6a, roughness: 0.94, metalness: 0.02 }))
  );
  const glowWindowMat = applyFog(
    track(
      new THREE.MeshStandardMaterial({
        color: 0xffd088,
        emissive: 0xffa842,
        emissiveIntensity: 0.85,
        roughness: 0.35,
      })
    )
  );
  const boatMat = applyFog(
    track(new THREE.MeshStandardMaterial({ color: 0x7c4f31, roughness: 0.8, metalness: 0.05 }))
  );

  function applyFog(mat) {
    patchMaterialFog(mat);
    return mat;
  }

  function patchMaterialFog(mat) {
    mat.customProgramCacheKey = () => 'lake-cabin-fog-v1';
    mat.onBeforeCompile = (shader) => {
      patchAerialFogShader(shader, aerialFogUniforms);
    };
    return mat;
  }

  // Place Hawke's cabin near northwest edge of grassy clearing facing Lake Hemet
  const cabinX = -26;
  const cabinZ = -18;
  const cabinBaseY = Math.max(1.8, sampleLakeHeight(cabinX, cabinZ));
  const cabinYaw = Math.atan2(-(LAKE_CX - cabinX), -(LAKE_CZ - cabinZ));

  const cabinGroup = new THREE.Group();
  cabinGroup.position.set(cabinX, cabinBaseY, cabinZ);
  cabinGroup.rotation.y = cabinYaw;
  cabinRoot.add(cabinGroup);

  // Foundation stone plinth
  const baseGeo = track(new THREE.BoxGeometry(10.6, 1.4, 7.6));
  const baseMesh = new THREE.Mesh(baseGeo, stoneMat);
  baseMesh.position.y = 0.2;
  cabinGroup.add(baseMesh);

  // Main cedar log body (-Z faces lake)
  const wallGeo = track(new THREE.BoxGeometry(9.6, 3.8, 6.6));
  const wallMesh = new THREE.Mesh(wallGeo, logMat);
  wallMesh.position.y = 2.6;
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  cabinGroup.add(wallMesh);

  // Pitched A-frame timber roof
  const roofPanelGeo = track(new THREE.BoxGeometry(11.0, 0.28, 4.7));
  const roofFront = new THREE.Mesh(roofPanelGeo, roofMat);
  roofFront.position.set(0, 5.55, -2.05);
  roofFront.rotation.x = -0.44;
  roofFront.castShadow = true;
  const roofBack = new THREE.Mesh(roofPanelGeo, roofMat);
  roofBack.position.set(0, 5.55, 2.05);
  roofBack.rotation.x = 0.44;
  roofBack.castShadow = true;
  cabinGroup.add(roofFront, roofBack);

  // Front lakeside covered porch & timber support posts
  const porchDeckGeo = track(new THREE.BoxGeometry(9.6, 0.32, 2.6));
  const porchDeck = new THREE.Mesh(porchDeckGeo, darkTimberMat);
  porchDeck.position.set(0, 0.9, -4.4);
  cabinGroup.add(porchDeck);

  const postGeo = track(new THREE.CylinderGeometry(0.14, 0.16, 3.2, 6));
  for (const px of [-4.2, -1.5, 1.5, 4.2]) {
    const post = new THREE.Mesh(postGeo, darkTimberMat);
    post.position.set(px, 2.5, -5.3);
    cabinGroup.add(post);
  }

  // Glowing cabin windows overlooking the lake
  const winGeo = track(new THREE.BoxGeometry(1.5, 1.25, 0.14));
  for (const wx of [-2.8, 2.8]) {
    const win = new THREE.Mesh(winGeo, glowWindowMat);
    win.position.set(wx, 2.75, -3.32);
    cabinGroup.add(win);
  }
  const doorGeo = track(new THREE.BoxGeometry(1.25, 2.35, 0.15));
  const door = new THREE.Mesh(doorGeo, darkTimberMat);
  door.position.set(0, 2.2, -3.32);
  cabinGroup.add(door);

  // River-stone chimney on east gable
  const chimneyGeo = track(new THREE.BoxGeometry(1.4, 7.6, 1.4));
  const chimney = new THREE.Mesh(chimneyGeo, stoneMat);
  chimney.position.set(4.8, 3.8, 0.6);
  cabinGroup.add(chimney);

  // Timber boat pier extending out onto Lake Hemet
  const dirToLakeX = Math.sin(-cabinYaw);
  const dirToLakeZ = Math.cos(-cabinYaw);
  const pierGroup = new THREE.Group();
  // Cabin local -Z points toward lake, so world forward is (-sin(yaw), -cos(yaw))
  const fwdX = -Math.sin(cabinYaw);
  const fwdZ = -Math.cos(cabinYaw);
  const pierStartX = cabinX + fwdX * 14;
  const pierStartZ = cabinZ + fwdZ * 14;
  pierGroup.position.set(pierStartX, 0.72, pierStartZ);
  pierGroup.rotation.y = cabinYaw;
  cabinRoot.add(pierGroup);

  const deckGeo = track(new THREE.BoxGeometry(3.2, 0.24, 24));
  const pierDeck = new THREE.Mesh(deckGeo, darkTimberMat);
  pierDeck.position.set(0, 0, -10);
  pierGroup.add(pierDeck);

  const pilingGeo = track(new THREE.CylinderGeometry(0.16, 0.18, 5.0, 6));
  for (let pz = -1; pz >= -21; pz -= 4.0) {
    for (const px of [-1.35, 1.35]) {
      const piling = new THREE.Mesh(pilingGeo, logMat);
      piling.position.set(px, -2.1, pz);
      pierGroup.add(piling);
    }
  }

  // Hawke's wooden bench at the end of the dock (cello spot)
  const benchGeo = track(new THREE.BoxGeometry(1.8, 0.42, 0.65));
  const bench = new THREE.Mesh(benchGeo, logMat);
  bench.position.set(0.5, 0.32, -20.5);
  pierGroup.add(bench);

  // Moored wooden rowboat bobbing gently beside the pier
  const boatPivot = new THREE.Group();
  boatPivot.position.set(2.9, 0.12, -16.5);
  boatPivot.rotation.y = 0.18;
  pierGroup.add(boatPivot);

  const hullGeo = track(new THREE.BoxGeometry(1.45, 0.55, 3.8));
  const boatHull = new THREE.Mesh(hullGeo, boatMat);
  boatPivot.add(boatHull);
  const seatGeo = track(new THREE.BoxGeometry(1.3, 0.1, 0.45));
  const boatSeat = new THREE.Mesh(seatGeo, darkTimberMat);
  boatSeat.position.y = 0.22;
  boatPivot.add(boatSeat);

  // Chimney woodsmoke puffs rising gently above the cabin
  const smokeMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xd8dce2,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    })
  );
  const smokeGeo = track(new THREE.IcosahedronGeometry(0.75, 1));
  const smokePuffs = Array.from({ length: 6 }, (_, idx) => {
    const m = new THREE.Mesh(smokeGeo, smokeMat);
    m.position.set(4.8, 8.0 + idx * 1.4, 0.6);
    cabinGroup.add(m);
    return { mesh: m, phase: idx / 6 };
  });

  // Unused locals kept quiet
  void dirToLakeX;
  void dirToLakeZ;

  return {
    update(dt, clock) {
      boatPivot.position.y = 0.12 + Math.sin(clock * 1.7) * 0.055;
      boatPivot.rotation.z = Math.cos(clock * 1.35) * 0.035;
      boatPivot.rotation.x = Math.sin(clock * 1.1) * 0.02;

      for (let i = 0; i < smokePuffs.length; i++) {
        const p = smokePuffs[i];
        p.phase = (p.phase + dt * 0.16) % 1;
        const u = p.phase;
        p.mesh.position.set(4.8 + u * 2.2, 7.9 + u * 8.5, 0.6 - u * 1.4);
        p.mesh.scale.setScalar(0.55 + u * 1.65);
      }
    },
    dispose() {
      scene.remove(cabinRoot);
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
    },
  };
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

function buildAlpinePineForest(scene, aerialFogUniforms) {
  const forestRoot = new THREE.Group();
  forestRoot.name = 'SanJacinto_Pine_Forest';
  scene.add(forestRoot);

  const patchMatFog = (mat) => {
    mat.customProgramCacheKey = () => 'lake-pine-fog-v1';
    mat.onBeforeCompile = (shader) => {
      patchAerialFogShader(shader, aerialFogUniforms);
    };
    return mat;
  };

  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.42, 6.2, 6);
  trunkGeo.translate(0, 3.1, 0);
  const trunkMat = patchMatFog(
    new THREE.MeshStandardMaterial({ color: 0x4f3926, roughness: 0.94, metalness: 0.02 })
  );

  const coneLowGeo = new THREE.ConeGeometry(3.4, 7.2, 7);
  coneLowGeo.translate(0, 6.8, 0);
  const coneMidGeo = new THREE.ConeGeometry(2.6, 6.2, 7);
  coneMidGeo.translate(0, 10.6, 0);
  const coneTopGeo = new THREE.ConeGeometry(1.75, 5.4, 7);
  coneTopGeo.translate(0, 14.0, 0);

  const foliageMat = patchMatFog(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.02,
      flatShading: true,
    })
  );

  const boulderGeo = new THREE.DodecahedronGeometry(1.4, 0);
  const boulderMat = patchMatFog(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.04,
      flatShading: true,
    })
  );

  const treeTransforms = [];
  const treeColors = [];
  const targetTrees = 860;
  const maxAttempts = 5200;

  for (let i = 0; i < maxAttempts && treeTransforms.length < targetTrees; i++) {
    const rAngle = hash2D(i * 1.13, 19.7) * Math.PI * 2;
    const rDist = 115 + Math.pow(hash2D(i * 2.31, 41.3), 0.72) * 760;
    const x = LAKE_CX + Math.cos(rAngle) * rDist;
    const z = LAKE_CZ + Math.sin(rAngle) * rDist * 1.1;

    const h = sampleLakeMeshHeight(x, z);
    if (h < 1.8 || h > 95) continue;
    if (Math.hypot(x - CLEARING_X, z - CLEARING_Z) < 38) continue;
    if (Math.hypot(x - (-26), z - (-18)) < 16) continue;
    if (distToLakeRoad(x, z) < 11.8) continue;

    const scaleXZ = 0.75 + hash2D(i * 3.17, 5.3) * 0.78;
    const scaleY = 0.8 + hash2D(i * 4.71, 9.1) * 0.95;
    const yaw = hash2D(i * 5.9, 1.7) * Math.PI * 2;

    const shade = 0.78 + hash2D(i * 6.3, 27.1) * 0.44;
    const col = new THREE.Color(0x274729).multiplyScalar(shade);
    col.r = Math.min(1, col.r + hash2D(i, 3) * 0.04);
    col.g = Math.min(1, col.g + hash2D(i, 7) * 0.06);

    treeTransforms.push({ x, y: h - 0.35, z, scaleXZ, scaleY, yaw });
    treeColors.push(col);
  }

  const treeCount = treeTransforms.length;
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const coneLowInst = new THREE.InstancedMesh(coneLowGeo, foliageMat, treeCount);
  const coneMidInst = new THREE.InstancedMesh(coneMidGeo, foliageMat, treeCount);
  const coneTopInst = new THREE.InstancedMesh(coneTopGeo, foliageMat, treeCount);

  const dummy = new THREE.Object3D();
  for (let i = 0; i < treeCount; i++) {
    const tr = treeTransforms[i];
    dummy.position.set(tr.x, tr.y, tr.z);
    dummy.rotation.set(0, tr.yaw, 0);
    dummy.scale.set(tr.scaleXZ, tr.scaleY, tr.scaleXZ);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    coneLowInst.setMatrixAt(i, dummy.matrix);
    coneMidInst.setMatrixAt(i, dummy.matrix);
    coneTopInst.setMatrixAt(i, dummy.matrix);
    coneLowInst.setColorAt(i, treeColors[i]);
    coneMidInst.setColorAt(i, treeColors[i]);
    coneTopInst.setColorAt(i, treeColors[i]);
  }

  for (const inst of [trunkInst, coneLowInst, coneMidInst, coneTopInst]) {
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    forestRoot.add(inst);
  }

  // Granite shoreline boulders & ridge outcrops
  const boulderMatrices = [];
  const boulderColors = [];
  const targetBoulders = 160;
  for (let i = 0; i < 900 && boulderMatrices.length < targetBoulders; i++) {
    const rAngle = hash2D(i * 1.9, 83.2) * Math.PI * 2;
    const rDist = 175 + hash2D(i * 3.7, 61.1) * 480;
    const x = LAKE_CX + Math.cos(rAngle) * rDist;
    const z = LAKE_CZ + Math.sin(rAngle) * rDist * 1.1;
    const h = sampleLakeMeshHeight(x, z);
    if (h < -0.5 || h > 85) continue;
    if (Math.hypot(x - CLEARING_X, z - CLEARING_Z) < 28) continue;
    if (distToLakeRoad(x, z) < 9.5) continue;

    dummy.position.set(x, h + 0.1, z);
    dummy.rotation.set(
      hash2D(i, 12) * Math.PI,
      hash2D(i, 24) * Math.PI,
      hash2D(i, 36) * Math.PI
    );
    const sx = 0.9 + hash2D(i, 48) * 2.2;
    const sy = 0.65 + hash2D(i, 60) * 1.45;
    const sz = 0.9 + hash2D(i, 72) * 2.0;
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boulderMatrices.push(dummy.matrix.clone());

    const gShade = 0.52 + hash2D(i, 84) * 0.3;
    boulderColors.push(new THREE.Color(gShade, gShade * 0.99, gShade * 0.95));
  }

  const boulderInst = new THREE.InstancedMesh(boulderGeo, boulderMat, boulderMatrices.length);
  for (let i = 0; i < boulderMatrices.length; i++) {
    boulderInst.setMatrixAt(i, boulderMatrices[i]);
    boulderInst.setColorAt(i, boulderColors[i]);
  }
  boulderInst.instanceMatrix.needsUpdate = true;
  if (boulderInst.instanceColor) boulderInst.instanceColor.needsUpdate = true;
  boulderInst.receiveShadow = true;
  boulderInst.matrixAutoUpdate = false;
  boulderInst.updateMatrix();
  forestRoot.add(boulderInst);

  return {
    dispose() {
      scene.remove(forestRoot);
      trunkGeo.dispose();
      trunkMat.dispose();
      coneLowGeo.dispose();
      coneMidGeo.dispose();
      coneTopGeo.dispose();
      foliageMat.dispose();
      boulderGeo.dispose();
      boulderMat.dispose();
    },
  };
}

const LAKE_PALETTE = {
  LAKEBED: new THREE.Color(0x283e3e),
  SHORE: new THREE.Color(0x887f66),
  MEADOW: new THREE.Color(0x4a6938),
  PINE_FLOOR: new THREE.Color(0x354d2d),
  GRANITE: new THREE.Color(0x767874),
  GRANITE_PEAK: new THREE.Color(0x9a9992),
};

/**
 * Creates the Lake Hemet / San Jacinto alpine pine forest world inspired by
 * Stringfellow Hawke's lakeside cabin filming area in Airwolf.
 */
export function createLakeWorld(scene) {
  const sky = createSunsetSkyDome(scene, 0x6f869c, { alpine: true });
  const aerialFogUniforms = createAerialFogUniforms(SUN_DIRECTION);

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.91,
    metalness: 0.03,
    flatShading: false,
  });
  terrainMat.customProgramCacheKey = () => 'lake-terrain-fog-v1';
  terrainMat.onBeforeCompile = (shader) => {
    patchAerialFogShader(shader, aerialFogUniforms);
  };

  const scratch = new THREE.Color();
  const terrainRoot = new THREE.Group();
  terrainRoot.name = 'Lake_Alpine_Terrain';
  scene.add(terrainRoot);

  const activeChunks = new Map();
  const chunkPool = [];
  const allChunkMeshes = [];
  const pendingQueue = [];
  const pendingKeys = new Set();
  let lastChunkX = null;
  let lastChunkZ = null;

  function acquireChunkMesh() {
    if (chunkPool.length > 0) {
      const reused = chunkPool.pop();
      reused.visible = true;
      return reused;
    }

    const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, CHUNK_SEGMENTS, CHUNK_SEGMENTS);
    geo.rotateX(-Math.PI / 2);
    const vertCount = geo.attributes.position.count;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3));

    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    terrainRoot.add(mesh);
    allChunkMeshes.push(mesh);
    return mesh;
  }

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
      } else if (y < 14) {
        const forestMix = smoothstep(2.2, 14, y);
        scratch.copy(LAKE_PALETTE.MEADOW).lerp(LAKE_PALETTE.PINE_FLOOR, forestMix * 0.75);
      } else if (y < 46) {
        const graniteMix = smoothstep(18, 46, y);
        scratch.copy(LAKE_PALETTE.PINE_FLOOR).lerp(LAKE_PALETTE.GRANITE, graniteMix * 0.65);
      } else {
        const peakMix = smoothstep(46, 120, y);
        scratch.copy(LAKE_PALETTE.GRANITE).lerp(LAKE_PALETTE.GRANITE_PEAK, peakMix * 0.85);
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

  function updateChunks(playerX, playerZ, immediate = false) {
    const pcx = Math.floor(playerX / CHUNK_SIZE + 0.5);
    const pcz = Math.floor(playerZ / CHUNK_SIZE + 0.5);

    if (pcx !== lastChunkX || pcz !== lastChunkZ) {
      lastChunkX = pcx;
      lastChunkZ = pcz;

      for (const [key, entry] of activeChunks.entries()) {
        if (Math.abs(entry.cx - pcx) > VIEW_RADIUS || Math.abs(entry.cz - pcz) > VIEW_RADIUS) {
          entry.mesh.visible = false;
          chunkPool.push(entry.mesh);
          activeChunks.delete(key);
        }
      }

      for (let i = pendingQueue.length - 1; i >= 0; i--) {
        const item = pendingQueue[i];
        if (Math.abs(item.cx - pcx) > VIEW_RADIUS || Math.abs(item.cz - pcz) > VIEW_RADIUS) {
          pendingKeys.delete(item.key);
          pendingQueue.splice(i, 1);
        }
      }

      for (let dz = -VIEW_RADIUS; dz <= VIEW_RADIUS; dz++) {
        for (let dx = -VIEW_RADIUS; dx <= VIEW_RADIUS; dx++) {
          const cx = pcx + dx;
          const cz = pcz + dz;
          const key = `${cx},${cz}`;
          if (!activeChunks.has(key) && !pendingKeys.has(key)) {
            if (immediate) {
              const mesh = acquireChunkMesh();
              populateChunk(mesh, cx, cz);
              activeChunks.set(key, { cx, cz, mesh });
            } else {
              pendingKeys.add(key);
              pendingQueue.push({ cx, cz, key, distSq: dx * dx + dz * dz });
            }
          }
        }
      }

      if (!immediate && pendingQueue.length > 1) {
        pendingQueue.sort((a, b) => a.distSq - b.distSq);
      }
    }

    if (!immediate && pendingQueue.length > 0) {
      const budget = Math.min(MAX_CHUNKS_PER_FRAME, pendingQueue.length);
      for (let i = 0; i < budget; i++) {
        const next = pendingQueue.shift();
        pendingKeys.delete(next.key);
        const mesh = acquireChunkMesh();
        populateChunk(mesh, next.cx, next.cz);
        activeChunks.set(next.key, { cx: next.cx, cz: next.cz, mesh });
      }
    }
  }

  updateChunks(0, 0, true);

  // Reflective Alpine Lake water plane
  const waterGeo = new THREE.PlaneGeometry(880, 920, 1, 1);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = createAlpineWaterMaterial(SUN_DIRECTION, new THREE.Color(0x6f869c));
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.name = 'Lake_Hemet_Water';
  waterMesh.position.set(LAKE_CX, WATER_LEVEL, LAKE_CZ);
  waterMesh.matrixAutoUpdate = false;
  waterMesh.updateMatrix();
  scene.add(waterMesh);

  const cabin = buildHawkeCabinAndDock(scene, aerialFogUniforms);
  const road = buildScenicLakeRoad(scene, aerialFogUniforms);
  const forest = buildAlpinePineForest(scene, aerialFogUniforms);

  const spawnGroundY = sampleLakeHeight(CLEARING_X, CLEARING_Z);
  let worldClock = 0;

  return {
    mapId: 'lake',
    lair: {
      loaded: true,
      rimY: -100,
      outerRadius: 0,
      getInnerRadius: () => 999,
      setLightingBlend() {},
      dispose() {},
    },
    lighting: {
      hemiSky: 0x9ec9f2,
      hemiGround: 0x263a2a,
      fogColor: 0x6f869c,
      fogDensity: 0.00092,
      sunIntensity: 2.55,
      rimIntensity: 0.95,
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
    update(dt, playerPos) {
      worldClock += dt;
      sky.update(dt, playerPos);
      waterMat.uniforms.uTime.value = worldClock;
      if (scene.fog) {
        waterMat.uniforms.uFogColor.value.copy(scene.fog.color);
        waterMat.uniforms.uFogDensity.value = scene.fog.density;
      }
      cabin.update(dt, worldClock);
      updateChunks(playerPos.x, playerPos.z, false);
    },
    dispose() {
      sky.dispose();
      cabin.dispose();
      road.dispose();
      forest.dispose();
      scene.remove(waterMesh);
      waterGeo.dispose();
      waterMat.dispose();
      scene.remove(terrainRoot);
      for (let i = 0; i < allChunkMeshes.length; i++) {
        allChunkMeshes[i].geometry.dispose();
      }
      terrainMat.dispose();
      activeChunks.clear();
      chunkPool.length = 0;
      pendingQueue.length = 0;
      pendingKeys.clear();
    },
  };
}
