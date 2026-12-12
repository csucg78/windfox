import * as THREE from 'three';
import { createAerialFogUniforms, patchAerialFogShader } from './aerialFog.js';

// --- Shared Deterministic Math & Noise ---

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function hash1D(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function hash2D(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function valueNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;

  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm(x, z, octaves = 4) {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;

  for (let i = 0; i < octaves; i++) {
    value += amplitude * valueNoise(x * frequency, z * frequency);
    frequency *= 2.04;
    amplitude *= 0.5;
  }

  return value;
}

function fastHashInt(ix, iy) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function tileNoise(u, v, freqU, freqV, seed = 0) {
  const x = u * freqU;
  const y = v * freqV;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % freqU) + freqU) % freqU;
  const x1 = x0 + 1 === freqU ? 0 : x0 + 1;
  const y0 = ((iy % freqV) + freqV) % freqV;
  const y1 = y0 + 1 === freqV ? 0 : y0 + 1;
  const sx = seed * 17;
  const sy = seed * 31;
  const a = fastHashInt(x0 + sx, y0 + sy);
  const b = fastHashInt(x1 + sx, y0 + sy);
  const c = fastHashInt(x0 + sx, y1 + sy);
  const d = fastHashInt(x1 + sx, y1 + sy);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function createSeededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// --- Shared Monument Valley Sandstone Palette ---

export const MV_PALETTE = {
  SAND: new THREE.Color(0xc8925a),
  SCRUB: new THREE.Color(0x887d4b),
  TALUS: new THREE.Color(0xb05a39),
  TALUS_BASE: new THREE.Color(0xb0613e),
  TALUS_DARK: new THREE.Color(0x843b2a),
  CLIFF_RED: new THREE.Color(0xc4512c),
  CLIFF_BUFF: new THREE.Color(0xdc824e),
  CLIFF_DARK: new THREE.Color(0x6e2722),
  CAPROCK: new THREE.Color(0xd58f57),
  RIM_SHADOW: new THREE.Color(0x4a241d),
};

export function sampleMonumentRockColor(wx, wy, wz, outColor, { darkenInnerRim = false } = {}) {
  const angle = Math.atan2(wz, wx);
  const varnish = Math.sin(angle * 11.0 + 1.4) * 0.5 + 0.5;
  const strataA = Math.sin(wy * 0.34 + 1.2 + Math.sin(angle * 3.0) * 0.45) * 0.5 + 0.5;
  const strataB = Math.sin(wy * 0.85 - 0.6) * 0.5 + 0.5;
  const strata = strataA * 0.65 + strataB * 0.35;

  if (wy < 6.5) {
    const scrubPatch = smoothstep(0.38, 0.72, fbm(wx * 0.0095 + 7.4, wz * 0.0095 - 5.1, 2));
    outColor.copy(MV_PALETTE.SAND).lerp(MV_PALETTE.SCRUB, scrubPatch * 0.58);
    outColor.lerp(MV_PALETTE.TALUS, smoothstep(0.8, 6.5, wy));
  } else if (wy < 22) {
    const t = smoothstep(6.5, 22, wy);
    outColor.copy(MV_PALETTE.TALUS).lerp(MV_PALETTE.CLIFF_RED, t * 0.78);
    outColor.lerp(MV_PALETTE.CLIFF_DARK, (1 - strata) * 0.26);
  } else if (wy < 43) {
    outColor.copy(MV_PALETTE.CLIFF_RED);
    if (strata > 0.6) {
      outColor.lerp(MV_PALETTE.CLIFF_BUFF, (strata - 0.6) * 1.4);
    } else if (strata < 0.35) {
      outColor.lerp(MV_PALETTE.CLIFF_DARK, (0.35 - strata) * 1.6);
    }
    if (varnish > 0.68) {
      outColor.lerp(MV_PALETTE.CLIFF_DARK, (varnish - 0.68) * 0.48);
    }
    outColor.lerp(MV_PALETTE.CAPROCK, smoothstep(35, 43, wy) * 0.55);
  } else {
    outColor.copy(MV_PALETTE.CLIFF_BUFF).lerp(MV_PALETTE.CAPROCK, smoothstep(43, 49, wy));
  }

  if (darkenInnerRim) {
    const r = Math.hypot(wx, wz);
    const innerRim = 1 - smoothstep(12.5, 21.0, r);
    outColor.lerp(MV_PALETTE.RIM_SHADOW, innerRim * 0.62);
  }

  const micro = (hash2D(Math.round(wx * 1.5), Math.round(wz * 1.5)) - 0.5) * 0.05;
  outColor.r = Math.min(1, Math.max(0, outColor.r + micro));
  outColor.g = Math.min(1, Math.max(0, outColor.g + micro * 0.72));
  outColor.b = Math.min(1, Math.max(0, outColor.b + micro * 0.5));
}

// --- Shared Procedural Desert Surface Textures & Atmospheric Shader ---

export function buildNormalMapFromHeightfield(heights, size, strength = 2.6) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const isPow2 = (size & (size - 1)) === 0;
  const mask = size - 1;

  for (let py = 0; py < size; py++) {
    const ym1 = isPow2 ? (py - 1) & mask : (py - 1 + size) % size;
    const yp1 = isPow2 ? (py + 1) & mask : (py + 1) % size;
    const rowM1 = ym1 * size;
    const row0 = py * size;
    const rowP1 = yp1 * size;
    for (let px = 0; px < size; px++) {
      const xm1 = isPow2 ? (px - 1) & mask : (px - 1 + size) % size;
      const xp1 = isPow2 ? (px + 1) & mask : (px + 1) % size;
      const tl = heights[rowM1 + xm1];
      const t = heights[rowM1 + px];
      const tr = heights[rowM1 + xp1];
      const l = heights[row0 + xm1];
      const r = heights[row0 + xp1];
      const bl = heights[rowP1 + xm1];
      const b = heights[rowP1 + px];
      const br = heights[rowP1 + xp1];

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + 1.0);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (row0 + px) * 4;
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
export function applyMonumentAtmosphericShader(
  material,
  fogOrSunDir,
  { dualFreqDetail = true } = {}
) {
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

let _cachedDesertSurfaceTextures = null;

/**
 * Generates (and caches across landscape switches) shared tileable procedural
 * detail albedo + Sobel tangent-space RGB normal maps for Monument Valley.
 */
export function createDesertSurfaceTextures() {
  if (_cachedDesertSurfaceTextures) {
    return _cachedDesertSurfaceTextures;
  }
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
          const crack = tileNoise(u, v, 24, 5, 3);
          const grit = tileNoise(u, v, 48, 48, 7) * 0.6 + tileNoise(u, v, 96, 96, 11) * 0.4;
          heightVal = ledge * 0.56 + crack * 0.24 + grit * 0.2;
          shade = 0.78 + ledge * 0.24 + (grit - 0.5) * 0.16 - (crack < 0.22 ? 0.14 : 0);
        } else {
          const ripplePhase =
            (u * 14 + v * 5 + (tileNoise(u, v, 4, 4, 2) - 0.5) * 1.4) * Math.PI * 2;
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

  const sand = makePair('sand');
  const cliff = makePair('cliff');

  _cachedDesertSurfaceTextures = {
    sand,
    cliff,
    dispose() {
      // Textures are module-cached across desert <-> desert_night switches
    },
  };
  return _cachedDesertSurfaceTextures;
}
