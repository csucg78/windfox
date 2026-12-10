import * as THREE from 'three';
import { createAerialFogUniforms, patchAerialFogShader } from './aerialFog.js';

function hash1D(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function hash2D(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const C_TALUS_BASE = new THREE.Color(0xb0613e);
const C_TALUS_DARK = new THREE.Color(0x843b2a);
const C_CLIFF_RED = new THREE.Color(0xc7532d);
const C_CLIFF_BUFF = new THREE.Color(0xdc824e);
const C_CLIFF_DARK = new THREE.Color(0x6d2622);
const C_CAPROCK = new THREE.Color(0xd69058);

function tileNoise(u, v, freqU, freqV, seed = 0) {
  const x = u * freqU;
  const y = v * freqV;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % freqU) + freqU) % freqU;
  const x1 = (x0 + 1) % freqU;
  const y0 = ((iy % freqV) + freqV) % freqV;
  const y1 = (y0 + 1) % freqV;
  const a = hash2D(x0 + seed * 17, y0 + seed * 31);
  const b = hash2D(x1 + seed * 17, y0 + seed * 31);
  const c = hash2D(x0 + seed * 17, y1 + seed * 31);
  const d = hash2D(x1 + seed * 17, y1 + seed * 31);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Converts a tileable [0..1] Float32 heightfield into a tangent-space RGB normal map
 * using a seamless 3x3 Sobel gradient filter (run once at load time).
 */
function buildNormalMapFromHeightfield(heights, size, strength = 2.6) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const sample = (x, y) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const tl = sample(px - 1, py - 1);
      const t = sample(px, py - 1);
      const tr = sample(px + 1, py - 1);
      const l = sample(px - 1, py);
      const r = sample(px + 1, py);
      const bl = sample(px - 1, py + 1);
      const b = sample(px, py + 1);
      const br = sample(px + 1, py + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (py * size + px) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const normalMap = new THREE.CanvasTexture(canvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = 4;
  return normalMap;
}

/**
 * Shared Monument Valley shader hook: injects height-based valley haze and
 * directional Mie sunset inscattering vs cool twilight aerial perspective
 * via `patchAerialFogShader` (preserving dense cavern fog inside the Lair).
 * Also optionally applies dual-frequency (1x + 0.17x) anti-tiling detail blending.
 */
export function applyMonumentAtmosphericShader(material, fogOrSunDir, { dualFreqDetail = true } = {}) {
  const sharedUniforms =
    fogOrSunDir && fogOrSunDir.uSunDir && fogOrSunDir.uAerialMix
      ? fogOrSunDir
      : createAerialFogUniforms(fogOrSunDir);
  const cacheTag = dualFreqDetail ? 'mv-atmos-dual-v2' : 'mv-atmos-v2';
  material.customProgramCacheKey = () => cacheTag;
  material.onBeforeCompile = (shader) => {
    patchAerialFogShader(shader, sharedUniforms);

    if (dualFreqDetail) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
  vec4 mvMicroDiff = texture2D( map, vMapUv );
  vec4 mvMacroDiff = texture2D( map, vMapUv * 0.17 + vec2(0.37, 0.21) );
  vec4 sampledDiffuseColor = mix( mvMicroDiff, mvMacroDiff, 0.42 );
  diffuseColor *= sampledDiffuseColor;
#endif`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#if defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 mvNMicro = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  vec3 mvNMacro = texture2D( normalMap, vNormalMapUv * 0.17 + vec2(0.37, 0.21) ).xyz * 2.0 - 1.0;
  vec3 mapN = normalize( vec3( (mvNMicro.xy * 0.68 + mvNMacro.xy * 0.32) * normalScale, mvNMicro.z ) );
  normal = normalize( tbn * mapN );
#endif`
        );
    }
  };
}

/**
 * Generates shared tileable procedural detail albedo + Sobel tangent-space RGB
 * normal maps for realistic Navajo sandstone cliffs and wind-rippled desert sand.
 */
export function createDesertSurfaceTextures() {
  const makePair = (mode) => {
    const size = 512;
    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const aCtx = albedoCanvas.getContext('2d');
    const aImg = aCtx.createImageData(size, size);
    const aData = aImg.data;
    const heights = new Float32Array(size * size);

    const isCliff = mode === 'cliff';
    for (let py = 0; py < size; py++) {
      const v = py / size;
      const strataB = Math.sin(v * Math.PI * 2 * 23 + 1.3) * 0.5 + 0.5;
      for (let px = 0; px < size; px++) {
        const u = px / size;
        const idx = (py * size + px) * 4;

        let heightVal;
        let shade;
        if (isCliff) {
          const warp = (tileNoise(u, v, 6, 6, 1) - 0.5) * 0.08;
          const vW = ((v + warp) % 1 + 1) % 1;
          const ledge =
            (Math.sin(vW * Math.PI * 2 * 11) * 0.5 + 0.5) * 0.5 +
            (Math.sin(vW * Math.PI * 2 * 29 + 0.8) * 0.5 + 0.5) * 0.3 +
            strataB * 0.2;
          // Vertical erosion cracks & desert varnish streaks
          const crack = tileNoise(u, v, 24, 5, 3);
          const grit = tileNoise(u, v, 48, 48, 7) * 0.6 + tileNoise(u, v, 96, 96, 11) * 0.4;
          heightVal = ledge * 0.56 + crack * 0.24 + grit * 0.2;
          shade = 0.78 + ledge * 0.24 + (grit - 0.5) * 0.16 - (crack < 0.22 ? 0.14 : 0);
        } else {
          // Wind-rippled desert sand + fine alkali gravel & pebble speckles
          const ripplePhase = (u * 14 + v * 5 + (tileNoise(u, v, 4, 4, 2) - 0.5) * 1.4) * Math.PI * 2;
          const ripple = Math.sin(ripplePhase) * 0.5 + 0.5;
          const coarse = tileNoise(u, v, 10, 10, 5);
          const fine = tileNoise(u, v, 44, 44, 9);
          const pebble = tileNoise(u, v, 96, 96, 13);
          heightVal = ripple * 0.34 + coarse * 0.28 + fine * 0.24 + pebble * 0.14;
          shade = 0.84 + (coarse - 0.5) * 0.18 + (ripple - 0.5) * 0.1 + (pebble - 0.5) * 0.14;
        }

        const r = Math.min(255, Math.max(0, Math.round(shade * 250)));
        const g = Math.min(255, Math.max(0, Math.round(shade * (isCliff ? 242 : 246))));
        const b = Math.min(255, Math.max(0, Math.round(shade * (isCliff ? 236 : 240))));
        aData[idx] = r;
        aData[idx + 1] = g;
        aData[idx + 2] = b;
        aData[idx + 3] = 255;

        heights[py * size + px] = heightVal;
      }
    }

    aCtx.putImageData(aImg, 0, 0);

    const map = new THREE.CanvasTexture(albedoCanvas);
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;

    const normalMap = buildNormalMapFromHeightfield(heights, size, isCliff ? 3.4 : 2.3);

    return { map, normalMap };
  };

  return {
    sand: makePair('sand'),
    cliff: makePair('cliff'),
  };
}

/**
 * Builds a single fluted, stratified Monument Valley sandstone pillar/butte
 * with a sweeping concave talus scree apron, sheer ribbed cliff face, and flat caprock.
 */
function buildFlutedButteGeometry({
  topRadiusX,
  topRadiusZ,
  baseRadiusX,
  baseRadiusZ,
  height,
  talusRatio = 0.36,
  radialSegments = 36,
  heightSegments = 20,
  fluteDepth = 0.12,
  fluteFreq = 7,
  seed = 1.0,
}) {
  const rings = heightSegments + 1;
  const cols = radialSegments;
  // Side vertices + top cap center + top cap ring
  const sideVertCount = rings * cols;
  const topCenterIdx = sideVertCount;
  const topRingStart = sideVertCount + 1;
  const totalVerts = sideVertCount + 1 + cols;

  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = [];

  const scratch = new THREE.Color();

  // Precompute angular fluting & organic faceted silhouette per radial column
  const colAngle = new Float32Array(cols);
  const colFlute = new Float32Array(cols);
  const colCliffJitter = new Float32Array(cols);
  const colVarnish = new Float32Array(cols);

  for (let c = 0; c < cols; c++) {
    const theta = (c / cols) * Math.PI * 2;
    colAngle[c] = theta;
    const harmonic =
      Math.sin(theta * fluteFreq + seed * 3.1) * 0.55 +
      Math.cos(theta * (fluteFreq * 2 - 1) - seed * 5.7) * 0.3 +
      Math.sin(theta * 3 + seed * 1.7) * 0.15;
    colFlute[c] = 1 + harmonic * fluteDepth;
    colCliffJitter[c] = (hash1D(c * 13.7 + seed * 41.3) - 0.5) * 0.1;
    // Vertical desert varnish dark streaks on selected cliff ribs
    colVarnish[c] = hash1D(c * 29.1 + seed * 17.9) > 0.62 ? 0.14 : 0.0;
  }

  for (let r = 0; r < rings; r++) {
    const t = r / heightSegments; // 0 = base, 1 = flat caprock top
    const y = t * height;

    // Monument Valley signature profile:
    // 0..talusRatio: sweeping concave scree apron flaring wide at base
    // talusRatio..0.94: near-vertical sheer sandstone cliff with subtle horizontal ledges
    // 0.94..1.0: crisp beveled caprock rim
    let blend; // 0 = baseRadius, 1 = topRadius
    if (t < talusRatio) {
      const u = t / talusRatio;
      // Concave exponential-like talus flare
      blend = Math.pow(u, 0.58) * 0.84;
    } else if (t < 0.94) {
      const u = (t - talusRatio) / (0.94 - talusRatio);
      const ledge = Math.sin(u * Math.PI * 3.0) * 0.018;
      blend = 0.84 + u * 0.14 + ledge;
    } else {
      const u = (t - 0.94) / 0.06;
      blend = 0.98 + u * 0.02;
    }

    const rx = baseRadiusX + (topRadiusX - baseRadiusX) * blend;
    const rz = baseRadiusZ + (topRadiusZ - baseRadiusZ) * blend;

    // Stronger vertical fluting on cliff walls, softer gully ridges on talus apron
    const fluteWeight = t < talusRatio ? 0.55 + 0.45 * (t / talusRatio) : 1.0;

    // Horizontal Navajo sandstone sedimentary strata band
    const strataA = Math.sin(y * 0.28 + seed * 4.0) * 0.5 + 0.5;
    const strataB = Math.sin(y * 0.72 - seed * 2.3) * 0.5 + 0.5;
    const strata = strataA * 0.65 + strataB * 0.35;

    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const theta = colAngle[c];
      const radMult =
        1 + (colFlute[c] - 1) * fluteWeight + colCliffJitter[c] * (t < talusRatio ? 0.4 : 0.9);
      // Slight gully grooves in the talus skirt
      const talusGully =
        t < talusRatio ? 1 + Math.sin(theta * (fluteFreq + 4) + seed) * 0.06 * (1 - t / talusRatio) : 1;

      const x = Math.cos(theta) * rx * radMult * talusGully;
      const z = Math.sin(theta) * rz * radMult * talusGully;
      // Slight natural unevenness on the caprock rim
      const yOffset = r === rings - 1 ? Math.sin(theta * 3 + seed) * (height * 0.012) : 0;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y + yOffset;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = (c / cols) * Math.max(2, Math.round((baseRadiusX + baseRadiusZ) * 0.045));
      uvs[idx * 2 + 1] = (y / 38);

      // Color by elevation zone + sedimentary strata + vertical desert varnish
      if (t < talusRatio) {
        const u = t / talusRatio;
        scratch.copy(C_TALUS_BASE).lerp(C_TALUS_DARK, u * 0.45 + strata * 0.25);
      } else if (t < 0.93) {
        scratch.copy(C_CLIFF_RED);
        if (strata > 0.62) {
          scratch.lerp(C_CLIFF_BUFF, (strata - 0.62) * 1.45);
        } else if (strata < 0.32) {
          scratch.lerp(C_CLIFF_DARK, (0.32 - strata) * 1.7);
        }
        // Subtle vertical dark desert-varnish streaks on cliff face
        if (colVarnish[c] > 0) {
          scratch.lerp(C_CLIFF_DARK, colVarnish[c] * smoothstep(talusRatio, 0.75, t));
        }
      } else {
        const u = (t - 0.93) / 0.07;
        scratch.copy(C_CLIFF_BUFF).lerp(C_CAPROCK, u);
      }

      // Baked base-seam, talus-gully & recessed cliff-flute ambient occlusion (~20% darkening in crevices)
      const baseAo = 0.78 + 0.22 * smoothstep(0.0, 0.18, t);
      const gullyAo = 1.0 - Math.max(0, 1.0 - colFlute[c]) * 0.72;
      const talusGrooveAo = t < talusRatio ? 1.0 - Math.max(0, 1.0 - talusGully) * 2.2 : 1.0;
      const ao = baseAo * gullyAo * talusGrooveAo;

      const micro = (hash1D(idx * 7.3 + seed * 19.1) - 0.5) * 0.045;
      colors[idx * 3] = Math.min(1, Math.max(0, scratch.r * ao + micro));
      colors[idx * 3 + 1] = Math.min(1, Math.max(0, scratch.g * ao + micro * 0.75));
      colors[idx * 3 + 2] = Math.min(1, Math.max(0, scratch.b * ao + micro * 0.55));
    }
  }

  // Side faces
  for (let r = 0; r < heightSegments; r++) {
    for (let c = 0; c < cols; c++) {
      const nextC = (c + 1) % cols;
      const a = r * cols + c;
      const b = r * cols + nextC;
      const d = (r + 1) * cols + c;
      const e = (r + 1) * cols + nextC;
      indices.push(a, d, b);
      indices.push(b, d, e);
    }
  }

  // Flat caprock top (duplicated ring so flatShading gives a crisp rim edge)
  positions[topCenterIdx * 3] = 0;
  positions[topCenterIdx * 3 + 1] = height;
  positions[topCenterIdx * 3 + 2] = 0;
  uvs[topCenterIdx * 2] = 0.5;
  uvs[topCenterIdx * 2 + 1] = 0.5;
  colors[topCenterIdx * 3] = C_CAPROCK.r;
  colors[topCenterIdx * 3 + 1] = C_CAPROCK.g;
  colors[topCenterIdx * 3 + 2] = C_CAPROCK.b;

  const lastRingOffset = heightSegments * cols;
  for (let c = 0; c < cols; c++) {
    const srcIdx = lastRingOffset + c;
    const dstIdx = topRingStart + c;
    positions[dstIdx * 3] = positions[srcIdx * 3];
    positions[dstIdx * 3 + 1] = positions[srcIdx * 3 + 1];
    positions[dstIdx * 3 + 2] = positions[srcIdx * 3 + 2];
    uvs[dstIdx * 2] = 0.5 + positions[srcIdx * 3] * 0.02;
    uvs[dstIdx * 2 + 1] = 0.5 + positions[srcIdx * 3 + 2] * 0.02;
    colors[dstIdx * 3] = C_CAPROCK.r * 0.96;
    colors[dstIdx * 3 + 1] = C_CAPROCK.g * 0.96;
    colors[dstIdx * 3 + 2] = C_CAPROCK.b * 0.96;
  }

  for (let c = 0; c < cols; c++) {
    const nextC = (c + 1) % cols;
    indices.push(topCenterIdx, topRingStart + nextC, topRingStart + c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Computes the analytical elevation of a single fluted pillar at local (lx, lz)
 * so helicopter terrain collision and radar altitude match the 3D monuments.
 */
function samplePillarHeight(lx, lz, pillar) {
  const nx = lx / pillar.baseRadiusX;
  const nz = lz / pillar.baseRadiusZ;
  const rBaseSq = nx * nx + nz * nz;
  if (rBaseSq >= 1.0) return 0;

  const rBase = Math.sqrt(rBaseSq);
  const topRatio = Math.min(
    0.92,
    (pillar.topRadiusX / pillar.baseRadiusX + pillar.topRadiusZ / pillar.baseRadiusZ) * 0.5
  );
  if (rBase <= topRatio) {
    return pillar.height;
  }
  // Steep cliff drop from topRatio -> talusEdge, then sweeping concave talus apron to 1.0
  const talusEdge = topRatio + (1 - topRatio) * 0.22;
  if (rBase <= talusEdge) {
    const u = (rBase - topRatio) / Math.max(0.001, talusEdge - topRatio);
    return pillar.height * (1 - u * (1 - pillar.talusRatio));
  }
  const u = (rBase - talusEdge) / Math.max(0.001, 1 - talusEdge);
  return pillar.height * pillar.talusRatio * Math.pow(1 - u, 1.65);
}

/**
 * Creates iconic Monument Valley 3D formations (West/East Mitten Buttes, Merrick
 * monoliths, Three Sisters spires, broad flat-topped mesas) plus instanced desert
 * sagebrush scrub and sandstone boulders across the valley floor.
 */
export function createMonumentValleyScenery(
  scene,
  sampleDesertHeight,
  sampleCanyonCenterX,
  sampleEastCanyonZ,
  sampleWestCanyonZ,
  surfaceTextures = null,
  sunDir = null
) {
  const monumentsGroup = new THREE.Group();
  scene.add(monumentsGroup);

  const cliffTex = surfaceTextures ? surfaceTextures.cliff : null;
  const monumentMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: cliffTex ? cliffTex.map : null,
    normalMap: cliffTex ? cliffTex.normalMap : null,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: 0.92,
    metalness: 0.02,
    flatShading: false,
  });
  if (sunDir) {
    applyMonumentAtmosphericShader(monumentMat, sunDir, { dualFreqDetail: true });
  }

  // Safety check: keep monuments strictly clear of the Lair and all three convoy roads
  function isClearOfCorridors(x, z, padRadius) {
    const distOrigin = Math.hypot(x, z);
    if (distOrigin < 125 + padRadius) return false;

    if (z < 120 && z > -2850) {
      if (Math.abs(x - sampleCanyonCenterX(z)) < 68 + padRadius) return false;
    }
    if (x > 60 && x < 2400) {
      if (Math.abs(z - sampleEastCanyonZ(x)) < 54 + padRadius) return false;
    }
    if (x < -60 && x > -2400) {
      if (Math.abs(z - sampleWestCanyonZ(x)) < 54 + padRadius) return false;
    }
    return true;
  }

  // Collision/elevation records for fast sampleHeight(x, z)
  const formationRecords = [];

  function addFormation(spec) {
    const { x, z, type, scale = 1.0, yaw = 0, seed = 1.0 } = spec;
    const baseY = sampleDesertHeight(x, z) - 3.5; // Embed slightly so talus meets terrain seamlessly

    const group = new THREE.Group();
    group.position.set(x, baseY, z);
    group.rotation.y = yaw;

    const pillars = [];

    if (type === 'mitten') {
      // Iconic Monument Valley Mitten Butte: tall fluted main block + flanking "thumb" spire
      const mainSpec = {
        topRadiusX: 30 * scale,
        topRadiusZ: 18 * scale,
        baseRadiusX: 74 * scale,
        baseRadiusZ: 56 * scale,
        height: 118 * scale,
        talusRatio: 0.38,
        radialSegments: 22,
        heightSegments: 12,
        fluteDepth: 0.13,
        fluteFreq: 7,
        seed,
      };
      const thumbSpec = {
        topRadiusX: 9.5 * scale,
        topRadiusZ: 8.5 * scale,
        baseRadiusX: 34 * scale,
        baseRadiusZ: 30 * scale,
        height: 82 * scale,
        talusRatio: 0.42,
        radialSegments: 14,
        heightSegments: 10,
        fluteDepth: 0.15,
        fluteFreq: 5,
        seed: seed + 13.7,
      };
      const thumbOffsetX = 36 * scale;
      const thumbOffsetZ = 4 * scale;

      const mainMesh = new THREE.Mesh(buildFlutedButteGeometry(mainSpec), monumentMat);
      mainMesh.matrixAutoUpdate = false;
      mainMesh.updateMatrix();
      group.add(mainMesh);

      const thumbMesh = new THREE.Mesh(buildFlutedButteGeometry(thumbSpec), monumentMat);
      thumbMesh.position.set(thumbOffsetX, 0, thumbOffsetZ);
      thumbMesh.matrixAutoUpdate = false;
      thumbMesh.updateMatrix();
      group.add(thumbMesh);

      pillars.push({ ox: 0, oz: 0, ...mainSpec });
      pillars.push({ ox: thumbOffsetX, oz: thumbOffsetZ, ...thumbSpec });
    } else if (type === 'spires') {
      // Three Sisters / Totem Pole cluster of slender vertical sandstone needles on a talus pedestal
      const spireConfigs = [
        { ox: -16 * scale, oz: -4 * scale, rx: 7.5 * scale, rz: 6.5 * scale, br: 32 * scale, h: 108 * scale, s: seed },
        { ox: 4 * scale, oz: 6 * scale, rx: 6.2 * scale, rz: 5.8 * scale, br: 28 * scale, h: 94 * scale, s: seed + 7.1 },
        { ox: 20 * scale, oz: -3 * scale, rx: 8.2 * scale, rz: 7.0 * scale, br: 34 * scale, h: 102 * scale, s: seed + 19.3 },
      ];
      for (const sc of spireConfigs) {
        const pSpec = {
          topRadiusX: sc.rx,
          topRadiusZ: sc.rz,
          baseRadiusX: sc.br,
          baseRadiusZ: sc.br * 0.88,
          height: sc.h,
          talusRatio: 0.34,
          radialSegments: 14,
          heightSegments: 10,
          fluteDepth: 0.16,
          fluteFreq: 6,
          seed: sc.s,
        };
        const mesh = new THREE.Mesh(buildFlutedButteGeometry(pSpec), monumentMat);
        mesh.position.set(sc.ox, 0, sc.oz);
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        group.add(mesh);
        pillars.push({ ox: sc.ox, oz: sc.oz, ...pSpec });
      }
    } else if (type === 'mesa') {
      // Broad flat-topped Monument Valley table mesa (like Sentinel / Mitchell Mesa)
      const mesaSpec = {
        topRadiusX: 66 * scale,
        topRadiusZ: 42 * scale,
        baseRadiusX: 112 * scale,
        baseRadiusZ: 82 * scale,
        height: 104 * scale,
        talusRatio: 0.36,
        radialSegments: 26,
        heightSegments: 11,
        fluteDepth: 0.11,
        fluteFreq: 9,
        seed,
      };
      const mesh = new THREE.Mesh(buildFlutedButteGeometry(mesaSpec), monumentMat);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      pillars.push({ ox: 0, oz: 0, ...mesaSpec });
    } else {
      // Classic Merrick / Castle Butte monolith
      const butteSpec = {
        topRadiusX: 28 * scale,
        topRadiusZ: 24 * scale,
        baseRadiusX: 70 * scale,
        baseRadiusZ: 62 * scale,
        height: 112 * scale,
        talusRatio: 0.38,
        radialSegments: 22,
        heightSegments: 12,
        fluteDepth: 0.14,
        fluteFreq: 8,
        seed,
      };
      const mesh = new THREE.Mesh(buildFlutedButteGeometry(butteSpec), monumentMat);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      pillars.push({ ox: 0, oz: 0, ...butteSpec });
    }

    group.matrixAutoUpdate = false;
    group.updateMatrix();
    monumentsGroup.add(group);

    // Compute bounding radius for fast rejection in sampleHeight
    let maxR = 0;
    for (const p of pillars) {
      const r = Math.hypot(p.ox, p.oz) + Math.max(p.baseRadiusX, p.baseRadiusZ);
      if (r > maxR) maxR = r;
    }
    formationRecords.push({
      x,
      z,
      baseY,
      cosY: Math.cos(-yaw),
      sinY: Math.sin(-yaw),
      boundR: maxR,
      boundRSq: maxR * maxR,
      pillars,
    });
  }

  // 1. Curated signature Monument Valley vista framing the Airwolf Lair & North/East/West valleys
  const heroSpecs = [
    // Iconic West & East Mitten Buttes framing the northern approach right out of the Lair!
    { x: -255, z: -430, type: 'mitten', scale: 1.15, yaw: 0.32, seed: 1.4 },
    { x: 265, z: -520, type: 'mitten', scale: 1.22, yaw: -0.45, seed: 2.9 },
    // Merrick-style grand monolith further up the north valley
    { x: -340, z: -920, type: 'butte', scale: 1.28, yaw: 0.85, seed: 4.2 },
    // Three Sisters spire cluster silhouetted on the northeastern ridge
    { x: 380, z: -840, type: 'spires', scale: 1.12, yaw: -0.25, seed: 5.8 },
    // Broad Sentinel-style flat-topped mesas anchoring the left and right valley horizons
    { x: -560, z: -310, type: 'mesa', scale: 1.18, yaw: 0.22, seed: 7.3 },
    { x: 540, z: -460, type: 'mesa', scale: 1.12, yaw: -0.58, seed: 8.6 },
    // Southern & Western flanks visible when orbiting or flying West/East canyons
    { x: -330, z: 320, type: 'mitten', scale: 1.05, yaw: 1.95, seed: 10.1 },
    { x: 310, z: 270, type: 'butte', scale: 1.1, yaw: -1.1, seed: 11.4 },
    { x: 520, z: 95, type: 'spires', scale: 1.05, yaw: 0.72, seed: 12.8 },
    { x: -520, z: -680, type: 'spires', scale: 1.08, yaw: 1.15, seed: 14.3 },
    // Distant dramatic deep-valley monuments along the north/east/west routes
    { x: 290, z: -1320, type: 'mitten', scale: 1.32, yaw: -0.65, seed: 16.5 },
    { x: -320, z: -1460, type: 'mesa', scale: 1.25, yaw: 0.48, seed: 18.2 },
    { x: 760, z: -480, type: 'butte', scale: 1.22, yaw: -0.3, seed: 20.7 },
    { x: 860, z: 40, type: 'mitten', scale: 1.18, yaw: 2.3, seed: 22.1 },
    { x: -780, z: -180, type: 'butte', scale: 1.24, yaw: 0.65, seed: 24.4 },
    { x: -840, z: 360, type: 'mesa', scale: 1.2, yaw: -0.4, seed: 26.9 },
    { x: 1120, z: -560, type: 'spires', scale: 1.18, yaw: 0.9, seed: 29.3 },
    { x: -1120, z: -460, type: 'mitten', scale: 1.26, yaw: 0.18, seed: 31.6 },
  ];

  const placedCenters = [];
  for (const spec of heroSpecs) {
    const pad = spec.type === 'mesa' ? 95 * spec.scale : 65 * spec.scale;
    if (isClearOfCorridors(spec.x, spec.z, pad)) {
      addFormation(spec);
      placedCenters.push({ x: spec.x, z: spec.z, r: pad + 55 });
    }
  }

  // 2. Outer Monument Valley horizon ring (1200m - 2200m) for rich panoramic silhouettes
  const ringTypes = ['butte', 'mitten', 'mesa', 'spires'];
  for (let i = 0; i < 20; i++) {
    const angle = (i / 20) * Math.PI * 2 + (hash1D(i * 19.7 + 3.1) - 0.5) * 0.22;
    const dist = 1280 + hash1D(i * 31.3 + 9.4) * 860;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    const type = ringTypes[i % ringTypes.length];
    const scale = 1.05 + hash1D(i * 47.1 + 5.2) * 0.45;
    const pad = type === 'mesa' ? 95 * scale : 65 * scale;

    if (!isClearOfCorridors(x, z, pad)) continue;
    let overlaps = false;
    for (const c of placedCenters) {
      if (Math.hypot(x - c.x, z - c.z) < c.r + pad) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    addFormation({
      x,
      z,
      type,
      scale,
      yaw: hash1D(i * 53.9 + 1.8) * Math.PI * 2,
      seed: 40 + i * 3.7,
    });
    placedCenters.push({ x, z, r: pad + 50 });
  }

  // 3. Instanced Monument Valley sagebrush/creosote desert scrub tufts across the valley floor
  const scrubGeo = new THREE.IcosahedronGeometry(0.95, 1);
  const scrubPos = scrubGeo.attributes.position;
  for (let i = 0; i < scrubPos.count; i++) {
    const vx = scrubPos.getX(i);
    const vy = scrubPos.getY(i);
    const vz = scrubPos.getZ(i);
    const lobe = 0.78 + 0.42 * hash2D(Math.round(vx * 9 + 3), Math.round(vz * 9 - 5));
    scrubPos.setXYZ(i, vx * 1.35 * lobe, (vy > 0 ? vy * 0.62 : vy * 0.35) * lobe, vz * 1.25 * lobe);
  }
  scrubGeo.computeVertexNormals();
  const scrubMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0.0,
    flatShading: false,
  });
  if (sunDir) {
    applyMonumentAtmosphericShader(scrubMat, sunDir, { dualFreqDetail: false });
  }

  const SCRUB_MAX = 720;
  const scrubMatrices = [];
  const scrubColors = [];
  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpEuler = new THREE.Euler();
  const cScrubA = new THREE.Color(0x6d6a3c);
  const cScrubB = new THREE.Color(0x887d4a);
  const cScrubC = new THREE.Color(0x5a5e39);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < 1600 && scrubMatrices.length < SCRUB_MAX; i++) {
    const r = 74 + Math.sqrt(hash1D(i * 17.3 + 2.1)) * 1180;
    const a = hash1D(i * 29.7 + 8.4) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;

    // Keep off the immediate dirt tire tracks
    if (z < 60 && Math.abs(x - sampleCanyonCenterX(z)) < 16) continue;
    if (x > 80 && Math.abs(z - sampleEastCanyonZ(x)) < 16) continue;
    if (x < -80 && Math.abs(z - sampleWestCanyonZ(x)) < 16) continue;

    const y = sampleDesertHeight(x, z);
    if (y > 9.5) continue; // Only on the flat valley floor & lower skirts

    const s = 0.65 + hash2D(Math.floor(x), Math.floor(z)) * 1.35;
    tmpPos.set(x, y + 0.18 * s, z);
    tmpEuler.set(0, hash1D(i * 41.1) * Math.PI * 2, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(s * (0.85 + hash1D(i * 61.3) * 0.45), s * (0.7 + hash1D(i * 73.7) * 0.5), s);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    scrubMatrices.push(tmpMat.clone());

    const cPick = hash1D(i * 89.3);
    if (cPick < 0.4) tmpCol.copy(cScrubA);
    else if (cPick < 0.8) tmpCol.copy(cScrubB);
    else tmpCol.copy(cScrubC);
    scrubColors.push(tmpCol.clone());
  }

  if (scrubMatrices.length > 0) {
    const scrubMesh = new THREE.InstancedMesh(scrubGeo, scrubMat, scrubMatrices.length);
    for (let i = 0; i < scrubMatrices.length; i++) {
      scrubMesh.setMatrixAt(i, scrubMatrices[i]);
      scrubMesh.setColorAt(i, scrubColors[i]);
    }
    scrubMesh.instanceMatrix.needsUpdate = true;
    if (scrubMesh.instanceColor) scrubMesh.instanceColor.needsUpdate = true;
    scrubMesh.matrixAutoUpdate = false;
    scrubMesh.updateMatrix();
    monumentsGroup.add(scrubMesh);
  }

  // 4. Instanced red sandstone boulders & talus outcrops around valley margins (with baked base AO)
  const rockGeo = new THREE.IcosahedronGeometry(1.6, 2);
  const rockPos = rockGeo.attributes.position;
  const rockVertColors = new Float32Array(rockPos.count * 3);
  for (let i = 0; i < rockPos.count; i++) {
    const vx = rockPos.getX(i);
    const vy = rockPos.getY(i);
    const vz = rockPos.getZ(i);
    const crag = 0.84 + 0.32 * hash2D(Math.round(vx * 7 + 11), Math.round(vz * 7 - 4));
    const strata = 1.0 + Math.sin(vy * 3.8) * 0.06;
    const ny = (vy > 0.35 ? 0.35 + (vy - 0.35) * 0.5 : vy) * 0.74 * crag;
    rockPos.setXYZ(i, vx * 1.28 * crag * strata, ny, vz * 1.12 * crag * strata);
    const baseAo = 0.74 + 0.26 * smoothstep(-0.95, 0.35, ny);
    rockVertColors[i * 3] = baseAo;
    rockVertColors[i * 3 + 1] = baseAo;
    rockVertColors[i * 3 + 2] = baseAo;
  }
  rockGeo.setAttribute('color', new THREE.BufferAttribute(rockVertColors, 3));
  rockGeo.computeVertexNormals();
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: cliffTex ? cliffTex.map : null,
    normalMap: cliffTex ? cliffTex.normalMap : null,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.93,
    metalness: 0.02,
    flatShading: false,
  });
  if (sunDir) {
    applyMonumentAtmosphericShader(rockMat, sunDir, { dualFreqDetail: false });
  }

  const ROCK_MAX = 190;
  const rockMatrices = [];
  const rockColors = [];
  for (let i = 0; i < 600 && rockMatrices.length < ROCK_MAX; i++) {
    const r = 82 + Math.sqrt(hash1D(i * 23.1 + 14.5)) * 1250;
    const a = hash1D(i * 37.9 + 4.2) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;

    if (z < 60 && Math.abs(x - sampleCanyonCenterX(z)) < 24) continue;
    if (x > 80 && Math.abs(z - sampleEastCanyonZ(x)) < 24) continue;
    if (x < -80 && Math.abs(z - sampleWestCanyonZ(x)) < 24) continue;

    const y = sampleDesertHeight(x, z);
    if (y > 26) continue;

    const s = 0.8 + hash1D(i * 53.3) * 2.4;
    tmpPos.set(x, y + 0.25 * s, z);
    tmpEuler.set(
      (hash1D(i * 11.7) - 0.5) * 0.4,
      hash1D(i * 67.3) * Math.PI * 2,
      (hash1D(i * 19.3) - 0.5) * 0.4
    );
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(s * (0.8 + hash1D(i * 83.1) * 0.6), s * (0.65 + hash1D(i * 91.7) * 0.5), s);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    rockMatrices.push(tmpMat.clone());

    const blend = hash1D(i * 43.9);
    tmpCol.copy(C_TALUS_BASE).lerp(C_CLIFF_RED, blend * 0.7).lerp(C_CLIFF_DARK, (1 - blend) * 0.25);
    rockColors.push(tmpCol.clone());
  }

  if (rockMatrices.length > 0) {
    const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, rockMatrices.length);
    for (let i = 0; i < rockMatrices.length; i++) {
      rockMesh.setMatrixAt(i, rockMatrices[i]);
      rockMesh.setColorAt(i, rockColors[i]);
    }
    rockMesh.instanceMatrix.needsUpdate = true;
    if (rockMesh.instanceColor) rockMesh.instanceColor.needsUpdate = true;
    rockMesh.matrixAutoUpdate = false;
    rockMesh.updateMatrix();
    monumentsGroup.add(rockMesh);
  }

  /**
   * Returns the highest Monument Valley formation elevation at world (x, z),
   * or -Infinity if (x, z) is outside all formations.
   */
  function sampleHeight(x, z) {
    let maxY = -Infinity;
    for (let i = 0; i < formationRecords.length; i++) {
      const f = formationRecords[i];
      const dx = x - f.x;
      const dz = z - f.z;
      if (dx * dx + dz * dz >= f.boundRSq) continue;

      // Rotate into formation local space
      const lx = dx * f.cosY - dz * f.sinY;
      const lz = dx * f.sinY + dz * f.cosY;

      for (let j = 0; j < f.pillars.length; j++) {
        const p = f.pillars[j];
        const h = samplePillarHeight(lx - p.ox, lz - p.oz, p);
        if (h > 0) {
          const worldY = f.baseY + h;
          if (worldY > maxY) maxY = worldY;
        }
      }
    }
    return maxY;
  }

  return {
    group: monumentsGroup,
    sampleHeight,
  };
}
