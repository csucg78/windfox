import * as THREE from 'three';
import { createRadialShadowTexture } from '../core/assets.js';
import { patchAerialFogShader } from './aerialFog.js';
import { buildNormalMapFromHeightfield, fbm, hash2D, smoothstep, tileNoise } from './worldUtils.js';

/**
 * Tileable 256x256 Ponderosa & Jeffrey pine fissured bark texture + normal map.
 */
function createPineBarkTextures() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const heights = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      // Vertical bark plates with wavy dark longitudinal fissures
      const fissureWave = tileNoise(u, v, 6, 18, 5) * 0.45 + tileNoise(u, v, 14, 42, 13) * 0.35;
      const platePattern = Math.sin((u * 10 + fissureWave * 1.4) * Math.PI * 2) * 0.5 + 0.5;
      const plateMask = smoothstep(0.16, 0.42, platePattern);
      const scalePlate = tileNoise(u, v, 18, 10, 29);
      const roughGrain = tileNoise(u, v, 48, 96, 37);

      const h = plateMask * (0.45 + 0.35 * scalePlate) + roughGrain * 0.18;
      heights[py * size + px] = h;

      // Warm cinnamon/reddish Ponderosa plates vs deep umber crevices
      const ridgeR = 114 + scalePlate * 36;
      const ridgeG = 74 + scalePlate * 24;
      const ridgeB = 48 + scalePlate * 16;

      const creviceR = 36 + roughGrain * 16;
      const creviceG = 25 + roughGrain * 12;
      const creviceB = 18 + roughGrain * 10;

      const shade = 0.8 + roughGrain * 0.38;
      const outR = (creviceR + (ridgeR - creviceR) * plateMask) * shade;
      const outG = (creviceG + (ridgeG - creviceG) * plateMask) * shade;
      const outB = (creviceB + (ridgeB - creviceB) * plateMask) * shade;

      const idx = (py * size + px) * 4;
      data[idx] = Math.min(255, Math.max(0, Math.round(outR)));
      data[idx + 1] = Math.min(255, Math.max(0, Math.round(outG)));
      data[idx + 2] = Math.min(255, Math.max(0, Math.round(outB)));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1.5, 3.0);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const normalMap = buildNormalMapFromHeightfield(heights, size, 3.2);
  normalMap.repeat.set(1.5, 3.0);
  return { map, normalMap };
}

/**
 * Tileable 256x256 layered pine-needle spray texture + normal map.
 */
function createPineNeedleTextures() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const heights = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      // Layered radiating needle spray noise at multiple frequencies
      const sprayMacro = tileNoise(u, v, 8, 12, 11);
      const needleFine = tileNoise(u + v * 0.35, v, 44, 64, 23);
      const needleCross = tileNoise(u - v * 0.35, v, 48, 56, 41);
      const tufts = Math.max(needleFine, needleCross * 0.92);
      const depthMask = smoothstep(0.22, 0.84, sprayMacro * 0.55 + tufts * 0.45);

      heights[py * size + px] = depthMask * 0.72 + tufts * 0.28;

      // Neutral white-lit tinted needles so vertex AO + instanceColor drive final hues cleanly
      const baseTone = 148 + depthMask * 98 + (tufts - 0.5) * 32;
      const gBoost = 1.06 + (sprayMacro - 0.5) * 0.08;
      const idx = (py * size + px) * 4;
      data[idx] = Math.min(255, Math.max(0, Math.round(baseTone * 0.92)));
      data[idx + 1] = Math.min(255, Math.max(0, Math.round(baseTone * gBoost)));
      data[idx + 2] = Math.min(255, Math.max(0, Math.round(baseTone * 0.88)));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const normalMap = buildNormalMapFromHeightfield(heights, size, 2.6);
  return { map, normalMap };
}

/**
 * Tileable 128x128 Sierra granite & moss texture + normal map for forest boulders.
 */
function createGraniteBoulderTextures() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const heights = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const macro = tileNoise(u, v, 6, 6, 3);
      const speckle = tileNoise(u, v, 32, 32, 17);
      const crack = tileNoise(u, v, 10, 10, 59);
      const crackShadow = smoothstep(0.28, 0.45, crack);
      const moss = smoothstep(0.62, 0.86, tileNoise(u, v, 7, 7, 71));

      heights[py * size + px] = macro * 0.55 + speckle * 0.3 + crackShadow * 0.15;

      const base = (128 + macro * 54 + (speckle - 0.5) * 44) * (0.68 + 0.32 * crackShadow);
      let r = base * 1.01;
      let g = base * 0.99;
      let b = base * 0.95;

      // Subtle green-olive Sierra lichen in crevices
      r = r + (74 - r) * moss * 0.38;
      g = g + (92 - g) * moss * 0.38;
      b = b + (62 - b) * moss * 0.38;

      const idx = (py * size + px) * 4;
      data[idx] = Math.min(255, Math.max(0, Math.round(r)));
      data[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
      data[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const normalMap = buildNormalMapFromHeightfield(heights, size, 2.4);
  return { map, normalMap };
}

/**
 * Builds a tapered pine trunk with a flared root collar and slight natural bend.
 */
function createPineTrunkGeometry({ height = 14.5, baseRadius = 0.48, topRadius = 0.08, seed = 1 }) {
  const radialSegs = 7;
  const heightSegs = 5;
  const positions = [];
  const uvs = [];
  const indices = [];

  const bendX = (hash2D(seed, 11) - 0.5) * 0.28;
  const bendZ = (hash2D(seed, 23) - 0.5) * 0.28;

  for (let iy = 0; iy <= heightSegs; iy++) {
    const t = iy / heightSegs;
    const y = t * height;
    const rootFlare = t < 0.22 ? Math.pow(1 - t / 0.22, 1.8) * baseRadius * 0.45 : 0;
    const r = THREE.MathUtils.lerp(baseRadius, topRadius, Math.pow(t, 0.85)) + rootFlare;
    const offX = Math.sin(t * Math.PI * 0.85) * bendX;
    const offZ = Math.sin(t * Math.PI * 0.85) * bendZ;

    for (let ix = 0; ix <= radialSegs; ix++) {
      const ang = (ix / radialSegs) * Math.PI * 2;
      const flute = t < 0.2 ? 1 + Math.sin(ang * 4.0) * 0.08 * (1 - t / 0.2) : 1;
      positions.push(
        offX + Math.cos(ang) * r * flute,
        y,
        offZ - Math.sin(ang) * r * flute
      );
      uvs.push(ix / radialSegs, t * (height / 6.0));
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix + 1;
      const d = (iy + 1) * stride + ix;
      // Ring iy is lower than iy+1, so swap winding relative to top-down order:
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single merged multi-whorl pine canopy geometry with:
 * - Staggered, fluted star-shaped bough tips & recessed notches
 * - Closed dark undersides (Ring 3) so low flybys show thick full foliage
 * - Baked vertex AO shading (dark inner/underside boughs, bright sunlit crown tips)
 * - Foliage-blended normals for natural pine mass lighting
 */
function createSculptedPineCanopyGeometry(tiers, { seed = 1, boughCount = 7 } = {}) {
  const radialSegs = boughCount * 2; // Alternating outer bough tip & recessed inner notch
  const stride = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const colors = [];
  const ringTypes = []; // 0 = apex, 1 = shoulder, 2 = rim, 3 = underside tuck
  const indices = [];

  let vertexCursor = 0;
  const tierCount = tiers.length;

  for (let tIdx = 0; tIdx < tierCount; tIdx++) {
    const tier = tiers[tIdx];
    const crownT = tierCount > 1 ? tIdx / (tierCount - 1) : 1;
    const baseRot = tIdx * 0.49 + hash2D(seed + tIdx * 7, 19) * 0.6;

    // 4 rings per bough whorl: inner apex -> arched shoulder -> fluted rim -> closed dark underside
    const r0 = tier.radius * 0.08;
    const r1 = tier.radius * 0.56;
    const r2 = tier.radius;
    const r3 = Math.max(0.14, tier.radius * 0.18);

    const y0 = tier.baseY + tier.height;
    const y1 = tier.baseY + tier.height * 0.46;
    const y2 = tier.baseY;
    const y3 = tier.baseY + Math.min(0.45, tier.height * 0.14);

    const ringDefs = [
      { r: r0, y: y0, fluteDepth: 0.0, droop: 0.0, ao: 0.66 + crownT * 0.24, type: 0, vUv: 0.0 },
      { r: r1, y: y1, fluteDepth: 0.18, droop: 0.06, ao: 0.8 + crownT * 0.22, type: 1, vUv: 0.55 },
      { r: r2, y: y2, fluteDepth: 0.34, droop: 0.28, ao: 0.94 + crownT * 0.2, type: 2, vUv: 1.15 },
      { r: r3, y: y3, fluteDepth: 0.05, droop: 0.0, ao: 0.36 + crownT * 0.1, type: 3, vUv: 0.25 },
    ];

    const ringStart = vertexCursor;

    for (let rIdx = 0; rIdx < ringDefs.length; rIdx++) {
      const ring = ringDefs[rIdx];
      for (let k = 0; k <= radialSegs; k++) {
        const wrapK = k % radialSegs;
        const isTip = (wrapK & 1) === 0;
        const boughIdx = wrapK >> 1;

        const angJitter = (hash2D(seed + tIdx * 31, boughIdx * 7 + 3) - 0.5) * 0.12;
        const ang = baseRot + (wrapK / radialSegs) * Math.PI * 2 + angJitter * (rIdx > 0 ? 1 : 0);

        const lenJitter = 0.84 + hash2D(seed + tIdx * 17, boughIdx * 11 + 5) * 0.32;
        const notchFactor = isTip ? 1.0 : 1.0 - ring.fluteDepth;
        const rad = ring.r * notchFactor * (rIdx === 0 || rIdx === 3 ? 1.0 : lenJitter);

        const boughDroop =
          isTip && rIdx > 0
            ? ring.droop * (0.55 + hash2D(seed + tIdx * 13, boughIdx * 19) * 0.7) * tier.radius * 0.12
            : 0;
        const py = ring.y - boughDroop;

        positions.push(Math.cos(ang) * rad, py, -Math.sin(ang) * rad);
        uvs.push((wrapK / radialSegs) * 2.4, ring.vUv * 1.4);

        const aoVal = isTip ? ring.ao : ring.ao * 0.72;
        colors.push(aoVal, aoVal, aoVal);
        ringTypes.push(ring.type);
        vertexCursor++;
      }
    }

    // Quad strips linking Ring 0->1, Ring 1->2, and Ring 2->3 (closed underside)
    for (let rIdx = 0; rIdx < 3; rIdx++) {
      const topRow = ringStart + rIdx * stride;
      const botRow = ringStart + (rIdx + 1) * stride;
      for (let k = 0; k < radialSegs; k++) {
        const a = topRow + k;
        const b = topRow + k + 1;
        const c = botRow + k + 1;
        const d = botRow + k;
        indices.push(a, d, b, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Foliage-blend upper-surface normals toward soft outward-upward dome for richer volumetric light
  const posAttr = geo.attributes.position;
  const normAttr = geo.attributes.normal;
  const tmpSoft = new THREE.Vector3();
  const tmpGeom = new THREE.Vector3();
  for (let i = 0; i < posAttr.count; i++) {
    if (ringTypes[i] === 3) continue; // Keep underside facing downward for deep self-shadow
    const vx = posAttr.getX(i);
    const vy = posAttr.getY(i);
    const vz = posAttr.getZ(i);
    tmpGeom.fromBufferAttribute(normAttr, i);
    tmpSoft.set(vx, vy * 0.35 + 1.8, vz).normalize();
    tmpGeom.lerp(tmpSoft, 0.48).normalize();
    normAttr.setXYZ(i, tmpGeom.x, tmpGeom.y, tmpGeom.z);
  }
  normAttr.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Generates an organically displaced granite boulder geometry.
 */
function createGraniteBoulderGeometry() {
  const geo = new THREE.IcosahedronGeometry(1.3, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = fbm(x * 1.4 + 3.7, z * 1.4 - 2.1, 2);
    const radialScale = 0.78 + n * 0.44;
    const flatBase = y < 0 ? y * 0.68 : y * (0.85 + n * 0.3);
    pos.setXYZ(i, x * radialScale, flatBase, z * radialScale);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds the dense, multi-species San Jacinto alpine pine forest & granite boulders
 * framing Lake Hemet, the scenic shoreline road, and Hawke's lakeside cabin.
 */
export function buildAlpinePineForest(
  scene,
  aerialFogUniforms,
  {
    sampleLakeMeshHeight,
    distToLakeRoad,
    lakeCenterX,
    lakeCenterZ,
    clearingX,
    clearingZ,
    cabinX = -26,
    cabinZ = -18,
  }
) {
  const forestRoot = new THREE.Group();
  forestRoot.name = 'SanJacinto_Pine_Forest';
  scene.add(forestRoot);

  const disposables = [];
  const track = (item) => {
    disposables.push(item);
    return item;
  };
  const patchMatFog = (mat, key) => {
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (shader) => {
      patchAerialFogShader(shader, aerialFogUniforms);
    };
    return mat;
  };

  // Procedural PBR textures & shared forest materials
  const barkTex = createPineBarkTextures();
  track(barkTex.map);
  track(barkTex.normalMap);

  const needleTex = createPineNeedleTextures();
  track(needleTex.map);
  track(needleTex.normalMap);

  const boulderTex = createGraniteBoulderTextures();
  track(boulderTex.map);
  track(boulderTex.normalMap);

  const trunkMat = patchMatFog(
    track(
      new THREE.MeshStandardMaterial({
        color: 0xc29e82,
        map: barkTex.map,
        normalMap: barkTex.normalMap,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughness: 0.94,
        metalness: 0.02,
      })
    ),
    'lake-pine-bark-v2'
  );

  const foliageMat = patchMatFog(
    track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: needleTex.map,
        normalMap: needleTex.normalMap,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughness: 0.88,
        metalness: 0.02,
        flatShading: false,
      })
    ),
    'lake-pine-foliage-v2'
  );

  const boulderMat = patchMatFog(
    track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: boulderTex.map,
        normalMap: boulderTex.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughness: 0.94,
        metalness: 0.04,
        flatShading: false,
      })
    ),
    'lake-boulder-v2'
  );

  // Archetype A: Tall San Jacinto Ponderosa Pine (open lower trunk + 6 tiered bough whorls)
  const ponderosaTrunkGeo = track(
    createPineTrunkGeometry({ height: 14.5, baseRadius: 0.52, topRadius: 0.08, seed: 3 })
  );
  const ponderosaCanopyGeo = track(
    createSculptedPineCanopyGeometry(
      [
        { baseY: 4.4, height: 3.4, radius: 3.55 },
        { baseY: 6.8, height: 3.3, radius: 3.1 },
        { baseY: 9.1, height: 3.1, radius: 2.55 },
        { baseY: 11.4, height: 2.9, radius: 2.0 },
        { baseY: 13.6, height: 2.7, radius: 1.45 },
        { baseY: 15.6, height: 3.2, radius: 0.9 },
      ],
      { seed: 7, boughCount: 7 }
    )
  );

  // Archetype B: Full Alpine Spruce / White Fir (broad low skirts + 6 lush whorls)
  const spruceTrunkGeo = track(
    createPineTrunkGeometry({ height: 12.2, baseRadius: 0.44, topRadius: 0.07, seed: 19 })
  );
  const spruceCanopyGeo = track(
    createSculptedPineCanopyGeometry(
      [
        { baseY: 2.2, height: 3.5, radius: 3.9 },
        { baseY: 4.5, height: 3.4, radius: 3.3 },
        { baseY: 6.7, height: 3.2, radius: 2.7 },
        { baseY: 8.8, height: 3.0, radius: 2.1 },
        { baseY: 10.9, height: 2.8, radius: 1.48 },
        { baseY: 12.8, height: 3.0, radius: 0.88 },
      ],
      { seed: 23, boughCount: 7 }
    )
  );

  // Understory Pine Saplings & Low Alpine Bushes
  const saplingTrunkGeo = track(
    createPineTrunkGeometry({ height: 2.4, baseRadius: 0.18, topRadius: 0.05, seed: 41 })
  );
  const saplingCanopyGeo = track(
    createSculptedPineCanopyGeometry(
      [
        { baseY: 0.4, height: 1.65, radius: 2.05 },
        { baseY: 1.35, height: 1.45, radius: 1.48 },
        { baseY: 2.25, height: 1.45, radius: 0.85 },
      ],
      { seed: 53, boughCount: 6 }
    )
  );

  const boulderGeo = track(createGraniteBoulderGeometry());

  // Sightline corridor direction from cabin front porch out onto Lake Hemet pier
  const sightDx = lakeCenterX - cabinX;
  const sightDz = lakeCenterZ - cabinZ;
  const sightLen = Math.hypot(sightDx, sightDz) || 1;
  const sightFwdX = sightDx / sightLen;
  const sightFwdZ = sightDz / sightLen;

  function isInCabinLakeCorridor(x, z) {
    const rx = x - cabinX;
    const rz = z - cabinZ;
    const along = rx * sightFwdX + rz * sightFwdZ;
    if (along < -6 || along > 28) return false;
    const perp = Math.abs(-rx * sightFwdZ + rz * sightFwdX);
    return perp < 9.5;
  }

  // Spatial hash grid for dense, non-overlapping grove placement
  const HASH_CELL = 6.5;
  const gridMap = new Map();
  function canPlaceWithSpacing(x, z, minSpacing) {
    const minSq = minSpacing * minSpacing;
    const cx = Math.floor(x / HASH_CELL);
    const cz = Math.floor(z / HASH_CELL);
    const span = Math.ceil(minSpacing / HASH_CELL);
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        const key = `${cx + dx},${cz + dz}`;
        const bucket = gridMap.get(key);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 2) {
          const ddx = x - bucket[i];
          const ddz = z - bucket[i + 1];
          if (ddx * ddx + ddz * ddz < minSq) return false;
        }
      }
    }
    return true;
  }
  function recordPlacement(x, z) {
    const cx = Math.floor(x / HASH_CELL);
    const cz = Math.floor(z / HASH_CELL);
    const key = `${cx},${cz}`;
    let bucket = gridMap.get(key);
    if (!bucket) {
      bucket = [];
      gridMap.set(key, bucket);
    }
    bucket.push(x, z);
  }

  // Multi-species alpine evergreen color palette
  const PALETTE_SWATCHES = [
    new THREE.Color(0x284b2b), // Ponderosa pine green
    new THREE.Color(0x234739), // Blue-tinted Jeffrey spruce
    new THREE.Color(0x35562c), // Sunlit warm Sierra pine
    new THREE.Color(0x1f3c25), // Deep shaded fir
  ];

  function pickPineColor(seedA, seedB) {
    const idx = Math.floor(hash2D(seedA, seedB) * PALETTE_SWATCHES.length) % PALETTE_SWATCHES.length;
    const col = PALETTE_SWATCHES[idx].clone();
    const shade = 0.8 + hash2D(seedB + 11, seedA + 5) * 0.42;
    col.multiplyScalar(shade);
    col.r = Math.min(1, col.r + hash2D(seedA, 13) * 0.035);
    col.g = Math.min(1, col.g + hash2D(seedB, 17) * 0.045);
    return col;
  }

  const ponderosaMatrices = [];
  const ponderosaColors = [];
  const spruceMatrices = [];
  const spruceColors = [];
  const treeShadowMatrices = [];
  const COL_CELL = 16;
  const colHash = new Map();
  function addCollider(entry) {
    const cx = Math.floor(entry.x / COL_CELL);
    const cz = Math.floor(entry.z / COL_CELL);
    const key = `${cx},${cz}`;
    let bucket = colHash.get(key);
    if (!bucket) {
      bucket = [];
      colHash.set(key, bucket);
    }
    bucket.push(entry);
  }
  const dummy = new THREE.Object3D();
  const shadowObj = new THREE.Object3D();
  const _upVec = new THREE.Vector3(0, 1, 0);
  const _slopeNormal = new THREE.Vector3();

  // Pass 1: Dense inner shoreline & foothill groves (~2,150 pines)
  const targetInner = 2150;
  const maxInnerAttempts = 18000;
  let innerPlaced = 0;

  for (let i = 0; i < maxInnerAttempts && innerPlaced < targetInner; i++) {
    const rAngle = hash2D(i * 1.17, 19.7) * Math.PI * 2;
    const rDist = 112 + Math.pow(hash2D(i * 2.31, 41.3), 0.86) * 355;
    const x = lakeCenterX + Math.cos(rAngle) * rDist;
    const z = lakeCenterZ + Math.sin(rAngle) * rDist * 1.14;

    const h = sampleLakeMeshHeight(x, z);
    if (h < 1.5 || h > 92) continue;
    if (Math.hypot(x - clearingX, z - clearingZ) < 34) continue;
    if (Math.hypot(x - cabinX, z - cabinZ) < 15.5) continue;
    if (isInCabinLakeCorridor(x, z)) continue;
    if (distToLakeRoad(x, z) < 10.6) continue;

    // Grove density modulation creates lush clustered stands + small natural alpine glades
    const groveNoise = fbm(x * 0.0075 + 4.2, z * 0.0075 - 9.1, 2);
    if (groveNoise < 0.34 && hash2D(i, 91) > 0.25) continue;

    const minSpacing = groveNoise > 0.56 ? 5.2 : 6.4;
    if (!canPlaceWithSpacing(x, z, minSpacing)) continue;
    recordPlacement(x, z);

    const scaleXZ = 0.72 + hash2D(i * 3.17, 5.3) * 0.76;
    const scaleY = 0.76 + hash2D(i * 4.71, 9.1) * 0.82;
    const yaw = hash2D(i * 5.9, 1.7) * Math.PI * 2;
    const leanX = (hash2D(i, 61) - 0.5) * 0.06;
    const leanZ = (hash2D(i, 73) - 0.5) * 0.06;

    dummy.position.set(x, h - 0.55, z);
    dummy.rotation.set(leanX, yaw, leanZ);
    dummy.scale.set(scaleXZ, scaleY, scaleXZ);
    dummy.updateMatrix();

    // Record slope-aligned soft radial ground shadow under shoreline & foothill pines
    const hR = sampleLakeMeshHeight(x + 1.5, z);
    const hL = sampleLakeMeshHeight(x - 1.5, z);
    const hF = sampleLakeMeshHeight(x, z + 1.5);
    const hB = sampleLakeMeshHeight(x, z - 1.5);
    _slopeNormal.set(hL - hR, 3.0, hB - hF).normalize();
    shadowObj.position.set(x, h + 0.14, z);
    shadowObj.quaternion.setFromUnitVectors(_upVec, _slopeNormal);
    shadowObj.scale.set(scaleXZ * 1.15, 1, scaleXZ * 1.15);
    shadowObj.updateMatrix();
    treeShadowMatrices.push(shadowObj.matrix.clone());

    const col = pickPineColor(i * 3.1, i * 7.3);
    const isPonderosa = hash2D(i * 2.7, 33.1) < 0.54;
    if (isPonderosa) {
      ponderosaMatrices.push(dummy.matrix.clone());
      ponderosaColors.push(col);
    } else {
      spruceMatrices.push(dummy.matrix.clone());
      spruceColors.push(col);
    }
    addCollider({
      kind: 'tree',
      x,
      z,
      baseY: h - 0.55,
      trunkR: (isPonderosa ? 0.55 : 0.48) * scaleXZ,
      skirtY: (isPonderosa ? 4.4 : 2.2) * scaleY,
      crownR: (isPonderosa ? 2.45 : 2.65) * scaleXZ,
      topY: (isPonderosa ? 18.6 : 15.6) * scaleY,
    });
    innerPlaced++;
  }

  // Pass 2: Outer San Jacinto ridge & mountain timberline (~1,150 pines)
  const targetOuter = 1150;
  const maxOuterAttempts = 12000;
  let outerPlaced = 0;

  for (let i = 0; i < maxOuterAttempts && outerPlaced < targetOuter; i++) {
    const seed = i + 25000;
    const rAngle = hash2D(seed * 1.29, 27.1) * Math.PI * 2;
    const rDist = 445 + Math.pow(hash2D(seed * 2.13, 53.7), 0.78) * 510;
    const x = lakeCenterX + Math.cos(rAngle) * rDist;
    const z = lakeCenterZ + Math.sin(rAngle) * rDist * 1.12;

    const h = sampleLakeMeshHeight(x, z);
    if (h < 2.2 || h > 108) continue;
    if (distToLakeRoad(x, z) < 11.2) continue;
    if (!canPlaceWithSpacing(x, z, 9.5)) continue;
    recordPlacement(x, z);

    const timberlineShrink = 1 - smoothstep(72, 108, h) * 0.34;
    const scaleXZ = (0.78 + hash2D(seed * 3.1, 7.9) * 0.72) * timberlineShrink;
    const scaleY = (0.82 + hash2D(seed * 4.3, 11.2) * 0.85) * timberlineShrink;
    const yaw = hash2D(seed * 5.7, 2.3) * Math.PI * 2;

    dummy.position.set(x, h - 0.65, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(scaleXZ, scaleY, scaleXZ);
    dummy.updateMatrix();

    const col = pickPineColor(seed * 2.9, seed * 5.1);
    const isPonderosa = hash2D(seed * 1.9, 44.7) < 0.56;
    if (isPonderosa) {
      ponderosaMatrices.push(dummy.matrix.clone());
      ponderosaColors.push(col);
    } else {
      spruceMatrices.push(dummy.matrix.clone());
      spruceColors.push(col);
    }
    addCollider({
      kind: 'tree',
      x,
      z,
      baseY: h - 0.65,
      trunkR: (isPonderosa ? 0.55 : 0.48) * scaleXZ,
      skirtY: (isPonderosa ? 4.4 : 2.2) * scaleY,
      crownR: (isPonderosa ? 2.45 : 2.65) * scaleXZ,
      topY: (isPonderosa ? 18.6 : 15.6) * scaleY,
    });
    outerPlaced++;
  }

  // Pass 3: Understory saplings & low alpine shrubs (~1,050 framing roadsides, shore & groves)
  const saplingMatrices = [];
  const saplingColors = [];
  const targetSaplings = 1050;
  for (let i = 0; i < 6500 && saplingMatrices.length < targetSaplings; i++) {
    const seed = i + 50000;
    const rAngle = hash2D(seed * 1.43, 61.7) * Math.PI * 2;
    const rDist = 115 + Math.pow(hash2D(seed * 2.71, 17.3), 0.78) * 520;
    const x = lakeCenterX + Math.cos(rAngle) * rDist;
    const z = lakeCenterZ + Math.sin(rAngle) * rDist * 1.12;

    const h = sampleLakeMeshHeight(x, z);
    if (h < 1.2 || h > 85) continue;
    if (Math.hypot(x - clearingX, z - clearingZ) < 31.5) continue;
    if (Math.hypot(x - cabinX, z - cabinZ) < 14.5) continue;
    if (isInCabinLakeCorridor(x, z)) continue;
    if (distToLakeRoad(x, z) < 8.4) continue;

    const scaleXZ = 0.65 + hash2D(seed, 31) * 0.72;
    const scaleY = 0.62 + hash2D(seed, 47) * 0.75;
    dummy.position.set(x, h - 0.25, z);
    dummy.rotation.set(
      (hash2D(seed, 19) - 0.5) * 0.08,
      hash2D(seed, 53) * Math.PI * 2,
      (hash2D(seed, 29) - 0.5) * 0.08
    );
    dummy.scale.set(scaleXZ, scaleY, scaleXZ);
    dummy.updateMatrix();
    saplingMatrices.push(dummy.matrix.clone());

    const col = pickPineColor(seed * 3.7, seed * 6.1);
    col.multiplyScalar(1.06); // Young sapling needles catch slightly warmer light
    saplingColors.push(col);
  }

  function addTreeInstancedPair(trunkGeo, canopyGeo, matrices, colors) {
    if (matrices.length === 0) return;
    const trunkInst = track(new THREE.InstancedMesh(trunkGeo, trunkMat, matrices.length));
    const canopyInst = track(new THREE.InstancedMesh(canopyGeo, foliageMat, matrices.length));
    for (let i = 0; i < matrices.length; i++) {
      trunkInst.setMatrixAt(i, matrices[i]);
      canopyInst.setMatrixAt(i, matrices[i]);
      canopyInst.setColorAt(i, colors[i]);
    }
    for (const inst of [trunkInst, canopyInst]) {
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.castShadow = true;
      inst.receiveShadow = true;
      inst.matrixAutoUpdate = false;
      inst.updateMatrix();
      forestRoot.add(inst);
    }
  }

  addTreeInstancedPair(ponderosaTrunkGeo, ponderosaCanopyGeo, ponderosaMatrices, ponderosaColors);
  addTreeInstancedPair(spruceTrunkGeo, spruceCanopyGeo, spruceMatrices, spruceColors);
  addTreeInstancedPair(saplingTrunkGeo, saplingCanopyGeo, saplingMatrices, saplingColors);

  // Grounded radial contact shadows for inner shoreline & foothill pines (1 draw call)
  if (treeShadowMatrices.length > 0) {
    const treeShadowGeo = track(new THREE.PlaneGeometry(7.2, 7.2));
    treeShadowGeo.rotateX(-Math.PI / 2);
    const treeShadowTex = track(
      createRadialShadowTexture({
        size: 128,
        innerRadius: 12,
        outerRadius: 62,
        stops: [
          [0, 'rgba(6, 12, 7, 0.54)'],
          [0.55, 'rgba(8, 14, 9, 0.28)'],
          [1, 'rgba(8, 14, 9, 0.0)'],
        ],
      })
    );
    const treeShadowMat = patchMatFog(
      track(
        new THREE.MeshBasicMaterial({
          map: treeShadowTex,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        })
      ),
      'lake-pine-shadow-v1'
    );
    const treeShadowInst = track(
      new THREE.InstancedMesh(treeShadowGeo, treeShadowMat, treeShadowMatrices.length)
    );
    for (let i = 0; i < treeShadowMatrices.length; i++) {
      treeShadowInst.setMatrixAt(i, treeShadowMatrices[i]);
    }
    treeShadowInst.instanceMatrix.needsUpdate = true;
    treeShadowInst.matrixAutoUpdate = false;
    treeShadowInst.updateMatrix();
    forestRoot.add(treeShadowInst);
  }

  // Pass 4: Mossy Sierra granite shoreline boulders & ridge outcrops (~220)
  const boulderMatrices = [];
  const boulderColors = [];
  const targetBoulders = 220;
  for (let i = 0; i < 1600 && boulderMatrices.length < targetBoulders; i++) {
    const rAngle = hash2D(i * 1.9, 83.2) * Math.PI * 2;
    const rDist = 172 + Math.pow(hash2D(i * 3.7, 61.1), 0.85) * 520;
    const x = lakeCenterX + Math.cos(rAngle) * rDist;
    const z = lakeCenterZ + Math.sin(rAngle) * rDist * 1.1;

    const h = sampleLakeMeshHeight(x, z);
    if (h < -0.4 || h > 92) continue;
    if (Math.hypot(x - clearingX, z - clearingZ) < 30) continue;
    if (Math.hypot(x - cabinX, z - cabinZ) < 16) continue;
    if (isInCabinLakeCorridor(x, z)) continue;
    if (distToLakeRoad(x, z) < 9.5) continue;

    dummy.position.set(x, h - 0.12, z);
    dummy.rotation.set(
      (hash2D(i, 12) - 0.5) * 0.45,
      hash2D(i, 24) * Math.PI * 2,
      (hash2D(i, 36) - 0.5) * 0.45
    );
    const sx = 0.85 + hash2D(i, 48) * 1.9;
    const sy = 0.52 + hash2D(i, 60) * 1.15;
    const sz = 0.85 + hash2D(i, 72) * 1.8;
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boulderMatrices.push(dummy.matrix.clone());
    addCollider({
      kind: 'boulder',
      x,
      y: h + sy * 0.28,
      z,
      rx: sx * 1.25,
      ry: sy * 1.15,
      rz: sz * 1.25,
    });

    const gShade = 0.44 + hash2D(i, 84) * 0.26;
    boulderColors.push(new THREE.Color(gShade, gShade * 0.99, gShade * 0.94));
  }

  const boulderInst = track(new THREE.InstancedMesh(boulderGeo, boulderMat, boulderMatrices.length));
  for (let i = 0; i < boulderMatrices.length; i++) {
    boulderInst.setMatrixAt(i, boulderMatrices[i]);
    boulderInst.setColorAt(i, boulderColors[i]);
  }
  boulderInst.instanceMatrix.needsUpdate = true;
  if (boulderInst.instanceColor) boulderInst.instanceColor.needsUpdate = true;
  boulderInst.castShadow = true;
  boulderInst.receiveShadow = true;
  boulderInst.matrixAutoUpdate = false;
  boulderInst.updateMatrix();
  forestRoot.add(boulderInst);

  function checkCollision(x, y, z, radius, outHit) {
    const cx = Math.floor(x / COL_CELL);
    const cz = Math.floor(z / COL_CELL);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = colHash.get(`${cx + dx},${cz + dz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const c = bucket[i];
          if (c.kind === 'tree') {
            if (y + radius < c.baseY || y - radius > c.baseY + c.topY) continue;
            const localY = y - c.baseY;
            let effR;
            if (localY < c.skirtY) {
              effR = c.trunkR;
            } else {
              const t = Math.max(0, Math.min(1, (localY - c.skirtY) / Math.max(0.5, c.topY - c.skirtY)));
              effR = c.crownR * (1 - t) + 0.35 * t;
            }
            const rx = x - c.x;
            const rz = z - c.z;
            const hitR = effR + radius;
            const dSq = rx * rx + rz * rz;
            if (dSq < hitR * hitR) {
              const d = Math.sqrt(dSq);
              outHit.hit = true;
              outHit.reason = 'TREE IMPACT';
              if (d > 1e-4) {
                const nLen = Math.hypot(rx / d, 0.25, rz / d);
                outHit.nx = rx / d / nLen;
                outHit.ny = 0.25 / nLen;
                outHit.nz = rz / d / nLen;
              } else {
                outHit.nx = 0;
                outHit.ny = 1;
                outHit.nz = 0;
              }
              return true;
            }
          } else {
            const rx = c.rx + radius;
            const ry = c.ry + radius;
            const rz = c.rz + radius;
            const bx = x - c.x;
            const by = y - c.y;
            const bz = z - c.z;
            const ex = bx / rx;
            const ey = by / ry;
            const ez = bz / rz;
            if (ex * ex + ey * ey + ez * ez < 1.0) {
              const gx = bx / (rx * rx);
              const gy = by / (ry * ry);
              const gz = bz / (rz * rz);
              const gLen = Math.hypot(gx, gy, gz);
              outHit.hit = true;
              outHit.reason = 'BOULDER IMPACT';
              if (gLen > 1e-4) {
                outHit.nx = gx / gLen;
                outHit.ny = gy / gLen;
                outHit.nz = gz / gLen;
              } else {
                outHit.nx = 0;
                outHit.ny = 1;
                outHit.nz = 0;
              }
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  return {
    checkCollision,
    dispose() {
      scene.remove(forestRoot);
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
    },
  };
}
