import * as THREE from 'three';
import { createRadialShadowTexture } from '../core/assets.js';
import { patchAerialFogShader } from './aerialFog.js';
import { buildNormalMapFromHeightfield, hash2D, smoothstep, tileNoise } from './worldUtils.js';

/**
 * Scales BoxGeometry UVs proportionally to real-world meters so river stones,
 * timber planks, and cedar shakes maintain uniform density across varied wall sizes.
 */
function scaleBoxUVs(geo, sx, sy, sz, tileMeters = 2.6) {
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

/**
 * Scales Plane / Extrude / ShapeGeometry UVs from world-unit coordinates.
 */
function scaleWorldPlanarUVs(geo, tileMeters = 2.6) {
  const uvAttr = geo.attributes.uv;
  if (!uvAttr) return geo;
  const inv = 1 / tileMeters;
  for (let i = 0; i < uvAttr.count; i++) {
    uvAttr.setXY(i, uvAttr.getX(i) * inv, uvAttr.getY(i) * inv);
  }
  uvAttr.needsUpdate = true;
  return geo;
}

/**
 * Tileable 512x512 coursed San Jacinto river-stone & granite fieldstone masonry
 * albedo + Sobel normal map + mineral roughness map.
 */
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

  // Build 10 horizontal courses with staggered stone widths per course
  const courses = 10;
  const courseStones = new Array(courses);
  for (let c = 0; c < courses; c++) {
    const count = 4 + Math.floor(hash2D(c * 7, 13) * 3); // 4..6 stones wide per tile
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
        // Warm Sierra taupe-granite
        baseR = 128;
        baseG = 116;
        baseB = 98;
      } else if (pick < 0.52) {
        // Cool mountain slate grey
        baseR = 96;
        baseG = 101;
        baseB = 106;
      } else if (pick < 0.78) {
        // Salt-and-pepper granite
        baseR = 126;
        baseG = 124;
        baseB = 119;
      } else {
        // Deep weathered ironstone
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

      const h = stoneMask * (0.28 + 0.58 * pillow) + (fine * 0.55 + speckle * 0.45) * (0.07 + 0.11 * stoneMask);
      heights[py * size + px] = h;

      // Muted sandy-grey mortar so masonry blends realistically without harsh contrast
      const mortarR = 86 + fine * 14;
      const mortarG = 83 + fine * 13;
      const mortarB = 78 + fine * 12;

      const grainShade = 0.84 + fine * 0.22 + (speckle - 0.5) * 0.18 - (1 - pillow) * 0.12;
      let outR = mortarR + (stone.r * grainShade - mortarR) * stoneMask;
      let outG = mortarG + (stone.g * grainShade - mortarG) * stoneMask;
      let outB = mortarB + (stone.b * grainShade - mortarB) * stoneMask;

      // Subtle forest lichen/moss tint along stone joints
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

/**
 * Tileable 512x512 weathered hand-split cedar shake shingle texture + normal & roughness maps.
 */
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

/**
 * Tileable 256x256 weathered dark cedar plank texture + normal map.
 */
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

/**
 * 256x256 warm cabin interior backdrop with hearth glow, curtains & beam silhouettes.
 */
function createWarmWindowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Deep cozy room glow centered low (hearth / table lamp)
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

  // Subtle interior ceiling timber rafter shadows
  ctx.fillStyle = 'rgba(26, 10, 5, 0.52)';
  ctx.fillRect(0, 0, size, 26);
  ctx.fillRect(size * 0.48, 0, 10, size * 0.45);

  // Draped fabric curtains framing left and right edges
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

/**
 * Soft multi-lobed Gaussian translucent smoke puff sprite texture.
 */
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

/**
 * Builds a BoxGeometry with real-world UV scaling and vertical foundation/eave AO vertex colors.
 */
function createAoStoneBoxGeometry(sx, sy, sz, tileMeters = 2.6) {
  const geo = new THREE.BoxGeometry(sx, sy, sz, 1, 6, 1);
  scaleBoxUVs(geo, sx, sy, sz, tileMeters);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const halfH = sy * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const yNorm = (pos.getY(i) + halfH) / sy; // 0 = base, 1 = eave top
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

/**
 * Builds Stringfellow Hawke's detailed stone-wall mountain cabin, veranda,
 * roof dormer, attached woodshed, rain barrel, tapered fireplace chimney with
 * volumetric smoke sprites, planked boat pier, dock bench, and rowboat.
 */
export function buildHawkeCabinAndDock(
  scene,
  aerialFogUniforms,
  { sampleLakeHeight, lakeCenterX, lakeCenterZ }
) {
  const cabinRoot = new THREE.Group();
  cabinRoot.name = 'Hawke_Lakeside_Cabin';
  scene.add(cabinRoot);

  const disposables = [];
  const track = (item) => {
    disposables.push(item);
    return item;
  };
  const makeBox = (sx, sy, sz, tileMeters = 0) => {
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    if (tileMeters > 0) scaleBoxUVs(geo, sx, sy, sz, tileMeters);
    return track(geo);
  };
  const patchMat = (mat, key = 'lake-cabin-fog-v3') => {
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (shader) => {
      patchAerialFogShader(shader, aerialFogUniforms);
    };
    return mat;
  };

  // Shared procedural PBR textures & materials
  const fieldstone = createFieldstoneTextures();
  track(fieldstone.map);
  track(fieldstone.normalMap);
  track(fieldstone.roughnessMap);

  const cedarShake = createCedarShakeTextures();
  track(cedarShake.map);
  track(cedarShake.normalMap);
  track(cedarShake.roughnessMap);

  const timberPlank = createTimberPlankTextures();
  track(timberPlank.map);
  track(timberPlank.normalMap);

  const windowTex = createWarmWindowTexture();
  track(windowTex);

  const smokeWispTex = createSmokeWispTexture();
  track(smokeWispTex);

  const stoneWallMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        map: fieldstone.map,
        normalMap: fieldstone.normalMap,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughnessMap: fieldstone.roughnessMap,
        roughness: 0.94,
        metalness: 0.03,
      })
    ),
    'lake-cabin-stone-v2'
  );

  // Separate material with vertexColors:true solely for the vertical-AO main masonry walls
  const wallAoStoneMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: fieldstone.map,
        normalMap: fieldstone.normalMap,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughnessMap: fieldstone.roughnessMap,
        roughness: 0.94,
        metalness: 0.03,
      })
    ),
    'lake-cabin-stoneao-v2'
  );

  const mortarLedgeMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x6b6862,
        normalMap: fieldstone.normalMap,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughness: 0.94,
        metalness: 0.03,
      })
    ),
    'lake-cabin-ledge-v2'
  );

  const chimneySootMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x3b3835,
        normalMap: fieldstone.normalMap,
        normalScale: new THREE.Vector2(0.7, 0.7),
        roughness: 0.96,
        metalness: 0.04,
      })
    ),
    'lake-cabin-soot-v2'
  );

  const quoinStoneMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        normalMap: fieldstone.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughness: 0.9,
        metalness: 0.04,
      })
    ),
    'lake-cabin-quoin-v2'
  );

  const roofShakeMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        map: cedarShake.map,
        normalMap: cedarShake.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughnessMap: cedarShake.roughnessMap,
        roughness: 0.9,
        metalness: 0.04,
      })
    ),
    'lake-cabin-shake-v2'
  );

  const timberMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0xb29072,
        map: timberPlank.map,
        normalMap: timberPlank.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughness: 0.86,
        metalness: 0.04,
      })
    ),
    'lake-cabin-timber-v2'
  );

  const darkTimberMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x674e38,
        map: timberPlank.map,
        normalMap: timberPlank.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughness: 0.88,
        metalness: 0.04,
      })
    ),
    'lake-cabin-darktimber-v2'
  );

  const wetTimberMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x26291e,
        roughness: 0.55,
        metalness: 0.08,
      })
    ),
    'lake-cabin-wettimber-v2'
  );

  const ironMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x25272b,
        roughness: 0.5,
        metalness: 0.74,
      })
    ),
    'lake-cabin-iron-v2'
  );

  const copperMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x5c3e32,
        roughness: 0.56,
        metalness: 0.58,
      })
    ),
    'lake-cabin-copper-v2'
  );

  const glowWindowMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        map: windowTex,
        emissive: 0xffa63c,
        emissiveMap: windowTex,
        emissiveIntensity: 1.05,
        roughness: 0.35,
        metalness: 0.05,
      })
    ),
    'lake-cabin-window-v2'
  );

  const glassPaneMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x9fc2dc,
      transparent: true,
      opacity: 0.22,
      roughness: 0.06,
      metalness: 0.38,
      envMapIntensity: 1.85,
      depthWrite: false,
    })
  );

  const lanternGlassMat = track(new THREE.MeshBasicMaterial({ color: 0xffe098 }));

  const brassMat = patchMat(
    track(new THREE.MeshStandardMaterial({ color: 0xc29842, roughness: 0.32, metalness: 0.85 })),
    'lake-cabin-brass-v2'
  );

  const ropeMat = patchMat(
    track(new THREE.MeshStandardMaterial({ color: 0x9b8662, roughness: 0.94, metalness: 0.02 })),
    'lake-cabin-rope-v2'
  );

  const boatWoodMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x9b6b48,
        map: timberPlank.map,
        normalMap: timberPlank.normalMap,
        normalScale: new THREE.Vector2(0.7, 0.7),
        roughness: 0.68,
        metalness: 0.06,
      })
    ),
    'lake-cabin-boat-v2'
  );

  const boatInteriorMat = patchMat(
    track(new THREE.MeshStandardMaterial({ color: 0x3b281a, roughness: 0.9, metalness: 0.03 })),
    'lake-cabin-boatint-v2'
  );

  // Place Hawke's stone cabin near the northwest edge of the grassy clearing facing Lake Hemet
  const cabinX = -26;
  const cabinZ = -18;
  const cabinBaseY = Math.max(1.8, sampleLakeHeight(cabinX, cabinZ));
  const cabinYaw = Math.atan2(-(lakeCenterX - cabinX), -(lakeCenterZ - cabinZ));

  const cabinGroup = new THREE.Group();
  cabinGroup.position.set(cabinX, cabinBaseY, cabinZ);
  cabinGroup.rotation.y = cabinYaw;
  cabinRoot.add(cabinGroup);

  const bodyW = 10.2;
  const bodyD = 7.0;
  const wallBotY = 0.8;
  const wallH = 3.6;
  const wallTopY = wallBotY + wallH; // 4.4
  const gableRise = 2.85;
  const ridgeY = wallTopY + gableRise; // 7.25

  // 1. Stepped River-Stone Foundation, Grounded Shadow Apron & Stone Terrace Curb
  const cabinShadowGeo = track(new THREE.PlaneGeometry(17.5, 16.0));
  cabinShadowGeo.rotateX(-Math.PI / 2);
  const cabinShadowTex = track(
    createRadialShadowTexture({
      size: 128,
      innerRadius: 20,
      outerRadius: 62,
      stops: [
        [0, 'rgba(6, 10, 6, 0.58)'],
        [0.62, 'rgba(8, 12, 8, 0.28)'],
        [1, 'rgba(8, 12, 8, 0.0)'],
      ],
    })
  );
  const cabinShadowMat = patchMat(
    track(
      new THREE.MeshBasicMaterial({
        map: cabinShadowTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    ),
    'lake-cabin-shadow-v2'
  );
  const cabinShadow = new THREE.Mesh(cabinShadowGeo, cabinShadowMat);
  cabinShadow.position.set(0.3, 0.14, -1.1);
  cabinGroup.add(cabinShadow);

  const foundMesh = new THREE.Mesh(makeBox(10.8, 1.8, 7.6, 2.2), stoneWallMat);
  foundMesh.position.y = 0.0;
  foundMesh.castShadow = true;
  foundMesh.receiveShadow = true;
  cabinGroup.add(foundMesh);

  const capLedge = new THREE.Mesh(makeBox(10.62, 0.18, 7.42, 3.0), mortarLedgeMat);
  capLedge.position.y = 0.84;
  capLedge.receiveShadow = true;
  cabinGroup.add(capLedge);

  // Low dry-stacked stone terrace curbs flanking the porch stair entrance
  for (const sx of [-1, 1]) {
    const curb = new THREE.Mesh(makeBox(3.6, 0.42, 0.52, 2.0), stoneWallMat);
    curb.position.set(sx * 3.25, 0.22, -7.25);
    curb.receiveShadow = true;
    cabinGroup.add(curb);
  }

  // 2. Main Fieldstone Masonry Walls with Vertical Foundation & Eave AO
  const wallAoGeo = track(createAoStoneBoxGeometry(bodyW, wallH, bodyD, 2.4));
  const wallMesh = new THREE.Mesh(wallAoGeo, wallAoStoneMat);
  wallMesh.position.y = wallBotY + wallH * 0.5;
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  cabinGroup.add(wallMesh);

  // 3. Solid Cedar-Plank Triangular Gable Walls, Log Purlins, Corbels & Exposed Trusses
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-bodyW * 0.5, 0);
  gableShape.lineTo(bodyW * 0.5, 0);
  gableShape.lineTo(0, gableRise);
  gableShape.closePath();

  const gableGeo = track(
    scaleWorldPlanarUVs(
      new THREE.ExtrudeGeometry(gableShape, {
        depth: bodyD - 0.08,
        bevelEnabled: false,
      }),
      2.6
    )
  );
  gableGeo.translate(0, 0, -(bodyD - 0.08) * 0.5);
  const gableMesh = new THREE.Mesh(gableGeo, timberMat);
  gableMesh.position.y = wallTopY;
  gableMesh.castShadow = true;
  gableMesh.receiveShadow = true;
  cabinGroup.add(gableMesh);

  // Timber eaves plate beams
  const eaveBeamGeo = makeBox(0.28, 0.26, bodyD + 1.65, 2.5);
  for (const sx of [-1, 1]) {
    const beam = new THREE.Mesh(eaveBeamGeo, darkTimberMat);
    beam.position.set(sx * (bodyW * 0.5 + 0.04), wallTopY - 0.08, 0);
    beam.castShadow = true;
    cabinGroup.add(beam);
  }

  // Cantilevered round peeled-log ridge & mid-slope purlins projecting past both gables
  const purlinLen = bodyD + 1.95;
  const purlinGeo = track(new THREE.CylinderGeometry(0.14, 0.16, purlinLen, 8));
  purlinGeo.rotateX(Math.PI * 0.5);
  const ridgePurlin = new THREE.Mesh(purlinGeo, darkTimberMat);
  ridgePurlin.position.set(0, ridgeY - 0.08, 0);
  cabinGroup.add(ridgePurlin);

  for (const sx of [-1, 1]) {
    const midPurlin = new THREE.Mesh(purlinGeo, darkTimberMat);
    midPurlin.position.set(sx * 2.55, wallTopY + 1.38, 0);
    cabinGroup.add(midPurlin);
  }

  // Exposed gable timber trusses + angled gable corbel brackets
  const tieBeamGeo = makeBox(bodyW + 0.3, 0.26, 0.24, 2.5);
  const collarBeamGeo = makeBox(5.2, 0.2, 0.22, 2.5);
  const kingPostGeo = makeBox(0.22, gableRise - 0.15, 0.22, 2.5);
  const strutGeo = makeBox(2.05, 0.16, 0.18, 2.5);
  const corbelGeo = makeBox(0.16, 0.18, 0.85, 2.0);

  for (const gz of [-bodyD * 0.5 - 0.06, bodyD * 0.5 + 0.06]) {
    const zSign = Math.sign(gz);
    const tie = new THREE.Mesh(tieBeamGeo, darkTimberMat);
    tie.position.set(0, wallTopY + 0.06, gz);
    const collar = new THREE.Mesh(collarBeamGeo, darkTimberMat);
    collar.position.set(0, wallTopY + 1.45, gz);
    const king = new THREE.Mesh(kingPostGeo, darkTimberMat);
    king.position.set(0, wallTopY + gableRise * 0.5, gz);
    cabinGroup.add(tie, collar, king);

    for (const sx of [-1, 1]) {
      const strut = new THREE.Mesh(strutGeo, darkTimberMat);
      strut.position.set(sx * 0.95, wallTopY + 0.85, gz);
      strut.rotation.z = sx * 0.68;
      cabinGroup.add(strut);

      const corbel = new THREE.Mesh(corbelGeo, darkTimberMat);
      corbel.position.set(sx * 2.55, wallTopY + 1.05, gz + zSign * 0.32);
      corbel.rotation.x = zSign * 0.62;
      cabinGroup.add(corbel);
    }
  }

  // 4. Overhanging Hand-Split Cedar Shake Pitched Roof, Rafter Tails, Rain Gutters & Dormer
  const roofPitch = Math.atan2(gableRise, bodyW * 0.5);
  const roofSlopeLen = Math.hypot(bodyW * 0.5, gableRise) + 0.88;
  const roofSpanZ = bodyD + 1.72;
  const roofThick = 0.24;
  const roofGeo = makeBox(roofSlopeLen, roofThick, roofSpanZ, 2.1);

  const cosP = Math.cos(roofPitch);
  const sinP = Math.sin(roofPitch);
  const slopeMid = roofSlopeLen * 0.5 - 0.08;
  const slopeCenterOffsetX = cosP * slopeMid + sinP * (roofThick * 0.5);
  const slopeCenterY = ridgeY - sinP * slopeMid + cosP * (roofThick * 0.5);

  for (const sx of [-1, 1]) {
    const roofHalf = new THREE.Mesh(roofGeo, roofShakeMat);
    roofHalf.position.set(sx * slopeCenterOffsetX, slopeCenterY, 0);
    roofHalf.rotation.z = -sx * roofPitch;
    roofHalf.castShadow = true;
    roofHalf.receiveShadow = true;
    cabinGroup.add(roofHalf);
  }

  // Ridge cap beam & bargeboard trim
  const ridgeCap = new THREE.Mesh(makeBox(0.46, 0.26, roofSpanZ + 0.14, 2.4), darkTimberMat);
  ridgeCap.position.set(0, ridgeY + 0.14, 0);
  ridgeCap.castShadow = true;
  cabinGroup.add(ridgeCap);

  const bargeGeo = makeBox(roofSlopeLen + 0.08, 0.3, 0.16, 2.5);
  for (const gz of [-roofSpanZ * 0.5 + 0.08, roofSpanZ * 0.5 - 0.08]) {
    for (const sx of [-1, 1]) {
      const barge = new THREE.Mesh(bargeGeo, darkTimberMat);
      barge.position.set(sx * slopeCenterOffsetX, slopeCenterY - 0.04, gz);
      barge.rotation.z = -sx * roofPitch;
      cabinGroup.add(barge);
    }
  }

  // Exposed timber rafter tails under both eaves (InstancedMesh)
  const rafterTailGeo = makeBox(0.95, 0.14, 0.13, 2.2);
  const rafterCountPerSide = 11;
  const rafterInst = new THREE.InstancedMesh(rafterTailGeo, darkTimberMat, rafterCountPerSide * 2);
  const dummy = new THREE.Object3D();
  let rIdx = 0;
  for (const sx of [-1, 1]) {
    for (let i = 0; i < rafterCountPerSide; i++) {
      const rz = -roofSpanZ * 0.46 + (i / (rafterCountPerSide - 1)) * (roofSpanZ * 0.92);
      const rx = sx * (bodyW * 0.5 + 0.34);
      const ry = wallTopY - Math.tan(roofPitch) * 0.34 - 0.03;
      dummy.position.set(rx, ry, rz);
      dummy.rotation.set(0, 0, -sx * roofPitch);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      rafterInst.setMatrixAt(rIdx++, dummy.matrix);
    }
  }
  rafterInst.instanceMatrix.needsUpdate = true;
  rafterInst.castShadow = true;
  cabinGroup.add(rafterInst);

  // Dark copper/iron eave rain gutters, downspout & stave rain barrel on west wall
  const eaveEdgeX = cosP * (roofSlopeLen - 0.12);
  const eaveEdgeY = ridgeY - sinP * (roofSlopeLen - 0.12);
  const westGutter = new THREE.Mesh(makeBox(0.14, 0.12, roofSpanZ), copperMat);
  westGutter.position.set(-eaveEdgeX - 0.04, eaveEdgeY - 0.04, 0);
  cabinGroup.add(westGutter);

  // East gutters flanking the stone chimney
  for (const [gz, glen] of [
    [-2.92, 2.85],
    [2.92, 2.85],
  ]) {
    const eastGutter = new THREE.Mesh(makeBox(0.14, 0.12, glen), copperMat);
    eastGutter.position.set(eaveEdgeX + 0.04, eaveEdgeY - 0.04, gz);
    cabinGroup.add(eastGutter);
  }

  // West corner downspout feeding into a wooden stave rain barrel
  const downspout = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.055, 0.055, 2.55, 6)),
    copperMat
  );
  downspout.position.set(-bodyW * 0.5 - 0.22, 2.72, bodyD * 0.5 - 0.15);
  const barrelBody = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.42, 0.38, 1.05, 10)),
    timberMat
  );
  barrelBody.position.set(-bodyW * 0.5 - 0.52, 1.38, bodyD * 0.5 - 0.15);
  barrelBody.castShadow = true;
  const hoopGeo = track(new THREE.CylinderGeometry(0.43, 0.43, 0.06, 10));
  for (const hy of [1.1, 1.4, 1.72]) {
    const hoop = new THREE.Mesh(hoopGeo, ironMat);
    hoop.position.set(-bodyW * 0.5 - 0.52, hy, bodyD * 0.5 - 0.15);
    cabinGroup.add(hoop);
  }
  cabinGroup.add(downspout, barrelBody);

  // Pitched Cedar Roof Dormer on the west/lakeside (-X) roof slope
  const dormerGroup = new THREE.Group();
  dormerGroup.position.set(-2.45, 5.15, -0.25);
  cabinGroup.add(dormerGroup);

  const dormerBox = new THREE.Mesh(makeBox(2.2, 1.35, 1.85, 2.2), timberMat);
  dormerBox.position.set(0.2, 0.68, 0);
  dormerBox.castShadow = true;
  dormerGroup.add(dormerBox);

  const dPitch = 0.48;
  const dRoofSlope = makeBox(2.55, 0.14, 1.35, 1.8);
  for (const sz of [-1, 1]) {
    const dHalf = new THREE.Mesh(dRoofSlope, roofShakeMat);
    dHalf.position.set(0.08, 1.56, sz * 0.55);
    dHalf.rotation.x = sz * dPitch;
    dHalf.castShadow = true;
    dormerGroup.add(dHalf);
  }
  const dGableShape = new THREE.Shape();
  dGableShape.moveTo(-0.92, 0);
  dGableShape.lineTo(0.92, 0);
  dGableShape.lineTo(0, 0.52);
  dGableShape.closePath();
  const dGableGeo = track(
    scaleWorldPlanarUVs(
      new THREE.ExtrudeGeometry(dGableShape, { depth: 2.18, bevelEnabled: false }),
      2.0
    )
  );
  dGableGeo.rotateY(Math.PI * 0.5);
  dGableGeo.translate(-0.88, 1.34, 0);
  const dGableMesh = new THREE.Mesh(dGableGeo, timberMat);
  dormerGroup.add(dGableMesh);

  // Dormer recessed 2x2 glowing window looking out over the hillside & shore
  const dWinPane = new THREE.Mesh(makeBox(0.08, 0.78, 1.02), glowWindowMat);
  dWinPane.position.set(-0.92, 0.78, 0);
  const dWinGlass = new THREE.Mesh(makeBox(0.03, 0.76, 1.0), glassPaneMat);
  dWinGlass.position.set(-0.96, 0.78, 0);
  const dWinFrameTop = new THREE.Mesh(makeBox(0.16, 0.12, 1.24, 1.8), darkTimberMat);
  dWinFrameTop.position.set(-0.94, 1.2, 0);
  const dWinFrameBot = new THREE.Mesh(makeBox(0.2, 0.1, 1.26, 1.8), darkTimberMat);
  dWinFrameBot.position.set(-0.96, 0.36, 0);
  const dMullionV = new THREE.Mesh(makeBox(0.06, 0.78, 0.05), darkTimberMat);
  dMullionV.position.set(-0.97, 0.78, 0);
  const dMullionH = new THREE.Mesh(makeBox(0.06, 0.05, 1.02), darkTimberMat);
  dMullionH.position.set(-0.97, 0.78, 0);
  dormerGroup.add(dWinPane, dWinGlass, dWinFrameTop, dWinFrameBot, dMullionV, dMullionH);

  // 5. Tapered River-Stone Fireplace Chimney with Flashing, Soot Cap & East Woodshed Lean-To
  const chimneyX = bodyW * 0.5 + 0.45;
  const chHearth = new THREE.Mesh(makeBox(2.1, 1.05, 2.85, 2.2), stoneWallMat);
  chHearth.position.set(chimneyX + 0.04, 0.35, 0);
  chHearth.castShadow = true;
  chHearth.receiveShadow = true;

  const chBase = new THREE.Mesh(makeBox(1.85, 3.4, 2.6, 2.2), stoneWallMat);
  chBase.position.set(chimneyX, 1.55, 0);
  chBase.castShadow = true;
  chBase.receiveShadow = true;

  const chShoulderLedge = new THREE.Mesh(makeBox(2.04, 0.18, 2.78, 2.5), mortarLedgeMat);
  chShoulderLedge.position.set(chimneyX, 3.28, 0);

  const chMid = new THREE.Mesh(makeBox(1.45, 2.7, 1.95, 2.2), stoneWallMat);
  chMid.position.set(chimneyX - 0.08, 4.65, 0);
  chMid.castShadow = true;
  chMid.receiveShadow = true;

  // Copper roof flashing collar around chimney at roof eave intersection
  const chFlashing = new THREE.Mesh(makeBox(1.62, 0.24, 2.12), copperMat);
  chFlashing.position.set(chimneyX - 0.08, 4.42, 0);

  const chUpperLedge = new THREE.Mesh(makeBox(1.62, 0.16, 2.12, 2.5), mortarLedgeMat);
  chUpperLedge.position.set(chimneyX - 0.08, 6.02, 0);

  const chStack = new THREE.Mesh(makeBox(1.15, 2.7, 1.42, 2.2), stoneWallMat);
  chStack.position.set(chimneyX - 0.12, 7.38, 0);
  chStack.castShadow = true;
  chStack.receiveShadow = true;

  // Darker soot-weathered crown & clay/iron flue cap
  const chCrown = new THREE.Mesh(makeBox(1.38, 0.22, 1.65, 2.5), chimneySootMat);
  chCrown.position.set(chimneyX - 0.12, 8.76, 0);

  const chFlue = new THREE.Mesh(makeBox(0.68, 0.42, 0.78), ironMat);
  chFlue.position.set(chimneyX - 0.12, 8.98, 0);

  const sparkCap = new THREE.Mesh(makeBox(0.98, 0.06, 1.08), ironMat);
  sparkCap.position.set(chimneyX - 0.12, 9.42, 0);

  const sparkPostGeo = track(new THREE.CylinderGeometry(0.025, 0.025, 0.36, 5));
  for (const px of [-0.36, 0.36]) {
    for (const pz of [-0.42, 0.42]) {
      const sp = new THREE.Mesh(sparkPostGeo, ironMat);
      sp.position.set(chimneyX - 0.12 + px, 9.22, pz);
      cabinGroup.add(sp);
    }
  }
  cabinGroup.add(
    chHearth,
    chBase,
    chShoulderLedge,
    chMid,
    chFlashing,
    chUpperLedge,
    chStack,
    chCrown,
    chFlue,
    sparkCap
  );

  // Attached Timber Woodshed Lean-To tucked against east stone wall (x = +5.1..+6.8, z = +1.45..+3.45)
  const shedGroup = new THREE.Group();
  shedGroup.position.set(bodyW * 0.5, 0.85, 2.45);
  cabinGroup.add(shedGroup);

  const shedDeck = new THREE.Mesh(makeBox(1.8, 0.16, 2.1, 2.0), darkTimberMat);
  shedDeck.position.set(0.88, 0.04, 0);
  shedDeck.receiveShadow = true;
  const shedRoof = new THREE.Mesh(makeBox(2.05, 0.14, 2.35, 2.0), roofShakeMat);
  shedRoof.position.set(0.88, 2.38, 0);
  shedRoof.rotation.z = -0.28;
  shedRoof.castShadow = true;
  shedGroup.add(shedDeck, shedRoof);

  const shedPostGeo = makeBox(0.14, 2.15, 0.14, 1.8);
  for (const sz of [-0.92, 0.92]) {
    const sp = new THREE.Mesh(shedPostGeo, darkTimberMat);
    sp.position.set(1.68, 1.08, sz);
    shedGroup.add(sp);
  }

  // Round wood chopping stump + embedded forged-iron axe right outside woodshed
  const stump = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.32, 0.38, 0.62, 8)),
    timberMat
  );
  stump.position.set(2.25, 0.25, -0.45);
  stump.castShadow = true;
  const axeHandle = new THREE.Mesh(makeBox(0.06, 0.72, 0.06, 1.5), timberMat);
  axeHandle.position.set(2.25, 0.78, -0.45);
  axeHandle.rotation.z = -0.52;
  const axeHead = new THREE.Mesh(makeBox(0.24, 0.14, 0.05), ironMat);
  axeHead.position.set(2.14, 0.58, -0.45);
  axeHead.rotation.z = -0.52;
  shedGroup.add(stump, axeHandle, axeHead);

  // 6. Chiseled Architectural Stone Corner Quoins & Foundation Cobbles (InstancedMesh)
  const quoinBoxGeo = makeBox(0.76, 0.36, 0.44, 2.0);
  const quoinTransforms = [];
  const quoinColors = [];
  const pushQuoin = (x, y, z, sx, sy, sz, rotY, seed) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    quoinTransforms.push(dummy.matrix.clone());

    const shade = 0.56 + hash2D(seed, 71) * 0.24;
    const warm = (hash2D(seed, 97) - 0.5) * 0.06;
    quoinColors.push(new THREE.Color(shade + warm, shade, shade - warm * 0.5));
  };

  let stoneSeed = 1;
  // Clean alternating long/short dressed granite quoins up all 4 stone corners
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let tier = 0; tier < 8; tier++) {
        const qy = 1.08 + tier * 0.43;
        const rot = tier % 2 === 0 ? 0 : Math.PI * 0.5;
        pushQuoin(
          sx * (bodyW * 0.5 - 0.14),
          qy,
          sz * (bodyD * 0.5 - 0.14),
          1.0,
          1.0,
          1.0,
          rot,
          stoneSeed++
        );
      }
    }
  }
  const quoinInst = new THREE.InstancedMesh(quoinBoxGeo, quoinStoneMat, quoinTransforms.length);
  for (let i = 0; i < quoinTransforms.length; i++) {
    quoinInst.setMatrixAt(i, quoinTransforms[i]);
    quoinInst.setColorAt(i, quoinColors[i]);
  }
  quoinInst.instanceMatrix.needsUpdate = true;
  if (quoinInst.instanceColor) quoinInst.instanceColor.needsUpdate = true;
  quoinInst.castShadow = true;
  quoinInst.receiveShadow = true;
  cabinGroup.add(quoinInst);

  // Subtle mossy foundation skirt cobbles tucked cleanly around ground line
  const skirtGeo = track(new THREE.DodecahedronGeometry(0.28, 0));
  const skirtMats = [];
  const skirtCols = [];
  for (let i = 0; i < 28; i++) {
    const ang = (i / 28) * Math.PI * 2;
    const rx = Math.cos(ang) * 5.45;
    const rz = Math.sin(ang) * 3.85;
    if (rz < -3.4 && Math.abs(rx) < 1.35) continue;
    dummy.position.set(rx, 0.12, rz);
    dummy.rotation.set(0, hash2D(i, 23) * Math.PI, 0);
    dummy.scale.set(
      0.85 + hash2D(i, 13) * 0.65,
      0.55 + hash2D(i, 17) * 0.35,
      0.75 + hash2D(i, 29) * 0.55
    );
    dummy.updateMatrix();
    skirtMats.push(dummy.matrix.clone());
    const s = 0.44 + hash2D(i, 41) * 0.24;
    skirtCols.push(new THREE.Color(s, s * 1.01, s * 0.94));
  }
  const skirtInst = new THREE.InstancedMesh(skirtGeo, quoinStoneMat, skirtMats.length);
  for (let i = 0; i < skirtMats.length; i++) {
    skirtInst.setMatrixAt(i, skirtMats[i]);
    skirtInst.setColorAt(i, skirtCols[i]);
  }
  skirtInst.instanceMatrix.needsUpdate = true;
  if (skirtInst.instanceColor) skirtInst.instanceColor.needsUpdate = true;
  skirtInst.receiveShadow = true;
  cabinGroup.add(skirtInst);

  // 7. Deep Recessed Multi-Pane Windows + Glossy Sky Glass + Louvered Shutters
  function addFramedWindow({
    x,
    y,
    z,
    w,
    h,
    rotY = 0,
    cols = 3,
    rows = 2,
    shutters = false,
    sill = true,
  }) {
    const wg = new THREE.Group();
    wg.position.set(x, y, z);
    wg.rotation.y = rotY;
    cabinGroup.add(wg);

    // Deep dark timber reveal box + warm hearth interior + glossy outer sky-reflecting glass
    const revealBack = new THREE.Mesh(makeBox(w + 0.14, h + 0.14, 0.08, 1.8), darkTimberMat);
    revealBack.position.z = 0.02;
    const pane = new THREE.Mesh(makeBox(w, h, 0.04), glowWindowMat);
    pane.position.z = 0.065;
    const glass = new THREE.Mesh(makeBox(w, h, 0.02), glassPaneMat);
    glass.position.z = 0.095;
    wg.add(revealBack, pane, glass);

    const frameTop = new THREE.Mesh(makeBox(w + 0.36, 0.18, 0.24, 2.0), darkTimberMat);
    frameTop.position.set(0, h * 0.5 + 0.09, 0.11);
    const frameBot = new THREE.Mesh(makeBox(w + 0.28, 0.12, 0.22, 2.0), darkTimberMat);
    frameBot.position.set(0, -h * 0.5 - 0.04, 0.1);
    const sidePostGeo = makeBox(0.14, h + 0.16, 0.22, 2.0);
    const frameL = new THREE.Mesh(sidePostGeo, darkTimberMat);
    frameL.position.set(-w * 0.5 - 0.07, 0, 0.1);
    const frameR = new THREE.Mesh(sidePostGeo, darkTimberMat);
    frameR.position.set(w * 0.5 + 0.07, 0, 0.1);
    wg.add(frameTop, frameBot, frameL, frameR);

    if (sill) {
      const stoneSill = new THREE.Mesh(makeBox(w + 0.44, 0.14, 0.3, 2.5), mortarLedgeMat);
      stoneSill.position.set(0, -h * 0.5 - 0.15, 0.14);
      stoneSill.castShadow = true;
      wg.add(stoneSill);
    }

    // Timber muntin grid in front of glossy glass pane
    const vBarGeo = makeBox(0.055, h, 0.045, 1.5);
    for (let c = 1; c < cols; c++) {
      const bx = -w * 0.5 + (c / cols) * w;
      const bar = new THREE.Mesh(vBarGeo, darkTimberMat);
      bar.position.set(bx, 0, 0.115);
      wg.add(bar);
    }
    const hBarGeo = makeBox(w, 0.055, 0.045, 1.5);
    for (let r = 1; r < rows; r++) {
      const by = -h * 0.5 + (r / rows) * h;
      const bar = new THREE.Mesh(hBarGeo, darkTimberMat);
      bar.position.set(0, by, 0.115);
      wg.add(bar);
    }

    if (shutters) {
      const shutW = w * 0.4;
      const shutPanelGeo = makeBox(shutW, h + 0.04, 0.06, 1.8);
      const slatGeo = makeBox(shutW - 0.1, 0.04, 0.03, 1.4);
      for (const sx of [-1, 1]) {
        const shGroup = new THREE.Group();
        shGroup.position.set(sx * (w * 0.5 + 0.15 + shutW * 0.5), 0, 0.1);
        shGroup.rotation.y = sx * -0.14; // Slightly angled open shutters for natural depth
        const sh = new THREE.Mesh(shutPanelGeo, timberMat);
        sh.castShadow = true;
        shGroup.add(sh);

        for (let l = -2; l <= 2; l++) {
          const slat = new THREE.Mesh(slatGeo, darkTimberMat);
          slat.position.set(0, l * (h * 0.16), 0.035);
          shGroup.add(slat);
        }
        wg.add(shGroup);
      }
    }
  }

  // Front lakeside elevation (-Z faces lake -> rotY = Math.PI)
  addFramedWindow({
    x: -2.95,
    y: 2.6,
    z: -bodyD * 0.5,
    w: 2.05,
    h: 1.45,
    rotY: Math.PI,
    cols: 3,
    rows: 2,
    shutters: true,
  });
  addFramedWindow({
    x: 2.95,
    y: 2.6,
    z: -bodyD * 0.5,
    w: 2.05,
    h: 1.45,
    rotY: Math.PI,
    cols: 3,
    rows: 2,
    shutters: true,
  });
  addFramedWindow({
    x: 0,
    y: 5.25,
    z: -bodyD * 0.5 + 0.03,
    w: 1.35,
    h: 1.05,
    rotY: Math.PI,
    cols: 2,
    rows: 2,
    shutters: false,
    sill: false,
  });

  // West elevation (-X, rotY = -Math.PI/2)
  addFramedWindow({
    x: -bodyW * 0.5,
    y: 2.6,
    z: -1.65,
    w: 1.45,
    h: 1.35,
    rotY: -Math.PI * 0.5,
    cols: 2,
    rows: 2,
    shutters: true,
  });
  addFramedWindow({
    x: -bodyW * 0.5,
    y: 2.6,
    z: 1.65,
    w: 1.45,
    h: 1.35,
    rotY: -Math.PI * 0.5,
    cols: 2,
    rows: 2,
    shutters: true,
  });

  // Rear elevation (+Z, rotY = 0)
  addFramedWindow({
    x: -2.6,
    y: 2.6,
    z: bodyD * 0.5,
    w: 1.75,
    h: 1.35,
    rotY: 0,
    cols: 3,
    rows: 2,
    shutters: true,
  });
  addFramedWindow({
    x: 2.6,
    y: 2.6,
    z: bodyD * 0.5,
    w: 1.75,
    h: 1.35,
    rotY: 0,
    cols: 3,
    rows: 2,
    shutters: true,
  });
  addFramedWindow({
    x: 0,
    y: 5.25,
    z: bodyD * 0.5 - 0.03,
    w: 1.2,
    h: 0.95,
    rotY: 0,
    cols: 2,
    rows: 2,
    shutters: false,
    sill: false,
  });

  // Planked Cedar Front Door + Z-brace + Iron Strap Hinges + Stone Step
  const doorGroup = new THREE.Group();
  doorGroup.position.set(0, 2.08, -bodyD * 0.5);
  cabinGroup.add(doorGroup);

  const doorPanel = new THREE.Mesh(makeBox(1.26, 2.28, 0.1, 1.8), timberMat);
  doorPanel.position.z = -0.05;
  const doorHeader = new THREE.Mesh(makeBox(1.66, 0.22, 0.24, 2.0), darkTimberMat);
  doorHeader.position.set(0, 1.2, -0.1);
  const doorJambGeo = makeBox(0.14, 2.34, 0.22, 2.0);
  const doorJambL = new THREE.Mesh(doorJambGeo, darkTimberMat);
  doorJambL.position.set(-0.7, 0.02, -0.1);
  const doorJambR = new THREE.Mesh(doorJambGeo, darkTimberMat);
  doorJambR.position.set(0.7, 0.02, -0.1);
  const strapGeo = makeBox(0.68, 0.08, 0.04);
  const strapTop = new THREE.Mesh(strapGeo, ironMat);
  strapTop.position.set(-0.22, 0.68, -0.12);
  const strapBot = new THREE.Mesh(strapGeo, ironMat);
  strapBot.position.set(-0.22, -0.68, -0.12);
  const doorHandle = new THREE.Mesh(makeBox(0.08, 0.22, 0.09), ironMat);
  doorHandle.position.set(0.46, -0.05, -0.14);
  doorGroup.add(doorPanel, doorHeader, doorJambL, doorJambR, strapTop, strapBot, doorHandle);

  // Wall-mounted Wrought-Iron Porch Lantern + Warm Flickering PointLight
  const lanternGroup = new THREE.Group();
  lanternGroup.position.set(1.08, 2.86, -bodyD * 0.5 - 0.12);
  cabinGroup.add(lanternGroup);
  const lanternArm = new THREE.Mesh(makeBox(0.06, 0.06, 0.28), ironMat);
  lanternArm.position.set(0, 0.12, -0.1);
  const lanternCap = new THREE.Mesh(makeBox(0.24, 0.06, 0.24), ironMat);
  lanternCap.position.set(0, 0.04, -0.22);
  const lanternBulb = new THREE.Mesh(makeBox(0.16, 0.22, 0.16), lanternGlassMat);
  lanternBulb.position.set(0, -0.09, -0.22);
  const porchLight = new THREE.PointLight(0xffaa48, 2.8, 19, 1.7);
  porchLight.position.set(0, -0.12, -0.45);
  lanternGroup.add(lanternArm, lanternCap, lanternBulb, porchLight);

  // 8. Detailed Lakeside Veranda, Stone Piers, Railings, Adirondack Chairs, Table & Firewood
  const porchW = 10.2;
  const porchD = 3.1;
  const porchZCenter = -bodyD * 0.5 - porchD * 0.5;
  const deckY = 0.86;

  const porchDeck = new THREE.Mesh(makeBox(porchW, 0.24, porchD, 2.2), darkTimberMat);
  porchDeck.position.set(0, deckY, porchZCenter);
  porchDeck.castShadow = true;
  porchDeck.receiveShadow = true;
  cabinGroup.add(porchDeck);

  const postXs = [-4.65, -1.65, 1.65, 4.65];
  const porchFrontZ = -bodyD * 0.5 - porchD + 0.24;
  const stonePierGeo = makeBox(0.66, 1.1, 0.66, 2.2);
  const columnGeo = track(new THREE.CylinderGeometry(0.14, 0.17, 2.48, 8));
  const braceGeo = makeBox(0.12, 0.72, 0.12, 1.8);

  const porchRoofSpanZ = 3.45;
  const porchDrop = 0.78;
  const porchPitch = Math.atan2(porchDrop, porchRoofSpanZ);
  const porchHeaderY = 3.16;

  for (const px of postXs) {
    const pier = new THREE.Mesh(stonePierGeo, stoneWallMat);
    pier.position.set(px, 0.28, porchFrontZ);
    pier.castShadow = true;
    pier.receiveShadow = true;

    const col = new THREE.Mesh(columnGeo, darkTimberMat);
    col.position.set(px, deckY + 1.24, porchFrontZ);
    col.castShadow = true;
    cabinGroup.add(pier, col);

    if (px === -4.65 || px === 4.65) {
      const sign = px < 0 ? 1 : -1;
      const brace = new THREE.Mesh(braceGeo, darkTimberMat);
      brace.position.set(px + sign * 0.3, porchHeaderY - 0.24, porchFrontZ);
      brace.rotation.z = sign * 0.78;
      cabinGroup.add(brace);
    }
  }

  const porchHeader = new THREE.Mesh(makeBox(porchW + 0.4, 0.22, 0.22, 2.5), darkTimberMat);
  porchHeader.position.set(0, porchHeaderY + 0.08, porchFrontZ);
  cabinGroup.add(porchHeader);

  const porchRoofSlopeLen = Math.hypot(porchRoofSpanZ, porchDrop);
  const porchRoof = new THREE.Mesh(
    makeBox(porchW + 0.9, 0.18, porchRoofSlopeLen, 2.1),
    roofShakeMat
  );
  porchRoof.position.set(0, 3.64, -bodyD * 0.5 - porchD * 0.5 - 0.12);
  porchRoof.rotation.x = -porchPitch;
  porchRoof.castShadow = true;
  porchRoof.receiveShadow = true;
  cabinGroup.add(porchRoof);

  // Timber veranda railings + balusters
  const railTopH = deckY + 0.95;
  const railBotH = deckY + 0.22;
  const frontSegW = 2.86;
  for (const sx of [-1, 1]) {
    const rx = sx * (1.65 + frontSegW * 0.5 + 0.08);
    const topRail = new THREE.Mesh(makeBox(frontSegW, 0.1, 0.12, 2.0), darkTimberMat);
    topRail.position.set(rx, railTopH, porchFrontZ);
    const botRail = new THREE.Mesh(makeBox(frontSegW, 0.08, 0.1, 2.0), darkTimberMat);
    botRail.position.set(rx, railBotH, porchFrontZ);
    cabinGroup.add(topRail, botRail);
  }
  const sideRailLen = porchD - 0.35;
  for (const sx of [-1, 1]) {
    const rx = sx * 4.65;
    const rz = -bodyD * 0.5 - porchD * 0.5 + 0.08;
    const topRail = new THREE.Mesh(makeBox(0.12, 0.1, sideRailLen, 2.0), darkTimberMat);
    topRail.position.set(rx, railTopH, rz);
    const botRail = new THREE.Mesh(makeBox(0.1, 0.08, sideRailLen, 2.0), darkTimberMat);
    botRail.position.set(rx, railBotH, rz);
    cabinGroup.add(topRail, botRail);
  }

  const balusterGeo = makeBox(0.07, 0.72, 0.07, 1.5);
  const balPositions = [];
  for (const sx of [-1, 1]) {
    for (let k = 1; k <= 6; k++) {
      balPositions.push([sx * (1.65 + (k / 7) * 3.0), deckY + 0.58, porchFrontZ]);
    }
    for (let k = 1; k <= 5; k++) {
      balPositions.push([
        sx * 4.65,
        deckY + 0.58,
        -bodyD * 0.5 - (k / 6) * (porchD - 0.3),
      ]);
    }
  }
  const balInst = new THREE.InstancedMesh(balusterGeo, darkTimberMat, balPositions.length);
  for (let i = 0; i < balPositions.length; i++) {
    const [bx, by, bz] = balPositions[i];
    dummy.position.set(bx, by, bz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    balInst.setMatrixAt(i, dummy.matrix);
  }
  balInst.instanceMatrix.needsUpdate = true;
  cabinGroup.add(balInst);

  // Porch 3-step timber stairs descending to flagstone landing
  for (let s = 0; s < 3; s++) {
    const step = new THREE.Mesh(makeBox(2.4, 0.16, 0.42, 2.0), darkTimberMat);
    step.position.set(0, deckY - 0.22 * (s + 1), porchFrontZ - 0.32 - s * 0.38);
    step.receiveShadow = true;
    cabinGroup.add(step);
  }

  // Pair of Adirondack cedar chairs + small side table & brass oil lamp on the veranda
  function addAdirondackChair(cx, cz, yaw) {
    const cg = new THREE.Group();
    cg.position.set(cx, deckY + 0.12, cz);
    cg.rotation.y = yaw;
    const seat = new THREE.Mesh(makeBox(0.72, 0.08, 0.56, 1.5), timberMat);
    seat.position.set(0, 0.32, 0);
    seat.rotation.x = 0.12;
    const back = new THREE.Mesh(makeBox(0.68, 0.78, 0.08, 1.5), timberMat);
    back.position.set(0, 0.66, 0.26);
    back.rotation.x = -0.28;
    const armGeo = makeBox(0.14, 0.06, 0.68, 1.5);
    const armL = new THREE.Mesh(armGeo, timberMat);
    armL.position.set(-0.36, 0.54, 0.02);
    const armR = new THREE.Mesh(armGeo, timberMat);
    armR.position.set(0.36, 0.54, 0.02);
    const legGeo = makeBox(0.08, 0.54, 0.1, 1.5);
    for (const lx of [-0.32, 0.32]) {
      const leg = new THREE.Mesh(legGeo, darkTimberMat);
      leg.position.set(lx, 0.27, -0.18);
      cg.add(leg);
    }
    cg.add(seat, back, armL, armR);
    cabinGroup.add(cg);
  }
  addAdirondackChair(-3.7, porchZCenter - 0.2, 0.18);
  addAdirondackChair(-2.2, porchZCenter - 0.25, -0.14);

  const sideTable = new THREE.Mesh(makeBox(0.56, 0.48, 0.56, 1.5), darkTimberMat);
  sideTable.position.set(-2.95, deckY + 0.36, porchZCenter - 0.18);
  const lampBase = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.09, 0.12, 0.08, 8)),
    brassMat
  );
  lampBase.position.set(-2.95, deckY + 0.64, porchZCenter - 0.18);
  const lampGlobe = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.06, 0.08, 0.18, 8)),
    lanternGlassMat
  );
  lampGlobe.position.set(-2.95, deckY + 0.76, porchZCenter - 0.18);
  cabinGroup.add(sideTable, lampBase, lampGlobe);

  // Coiled rope hanging on front porch post
  const ropeCoil = new THREE.Mesh(track(new THREE.TorusGeometry(0.19, 0.045, 6, 14)), ropeMat);
  ropeCoil.position.set(1.65, deckY + 1.32, porchFrontZ - 0.16);
  cabinGroup.add(ropeCoil);

  // Sheltered Firewood Stack along the east porch & woodshed (shared InstancedMesh)
  const logRackBase = new THREE.Mesh(makeBox(1.65, 0.1, 0.65, 1.8), darkTimberMat);
  logRackBase.position.set(3.55, deckY + 0.16, -bodyD * 0.5 - 0.42);
  cabinGroup.add(logRackBase);

  const firewoodGeo = track(new THREE.CylinderGeometry(0.085, 0.095, 0.56, 6));
  firewoodGeo.rotateX(Math.PI * 0.5);
  const firewoodMats = [];
  for (let row = 0; row < 3; row++) {
    const count = 8 - (row % 2);
    for (let c = 0; c < count; c++) {
      dummy.position.set(
        2.88 + c * 0.19 + (row % 2) * 0.09,
        deckY + 0.28 + row * 0.15,
        -bodyD * 0.5 - 0.42
      );
      dummy.rotation.set(0, (hash2D(firewoodMats.length, 9) - 0.5) * 0.12, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      firewoodMats.push(dummy.matrix.clone());
    }
  }
  // Additional stacked firewood inside the east woodshed lean-to
  for (let row = 0; row < 4; row++) {
    for (let c = 0; c < 6; c++) {
      dummy.position.set(
        bodyW * 0.5 + 0.35 + (row % 2) * 0.06,
        1.04 + row * 0.15,
        1.78 + c * 0.21
      );
      dummy.rotation.set(0, Math.PI * 0.5 + (hash2D(c + row, 15) - 0.5) * 0.1, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      firewoodMats.push(dummy.matrix.clone());
    }
  }
  const firewoodInst = new THREE.InstancedMesh(firewoodGeo, timberMat, firewoodMats.length);
  for (let i = 0; i < firewoodMats.length; i++) {
    firewoodInst.setMatrixAt(i, firewoodMats[i]);
  }
  firewoodInst.instanceMatrix.needsUpdate = true;
  cabinGroup.add(firewoodInst);

  // 9. Flagstone Stepping-Stone Path connecting cabin stairs to the Lake Hemet pier
  const fwdX = -Math.sin(cabinYaw);
  const fwdZ = -Math.cos(cabinYaw);
  const paverGeo = track(new THREE.CylinderGeometry(0.62, 0.68, 0.14, 7));
  const paverCount = 7;
  const paverInst = new THREE.InstancedMesh(paverGeo, quoinStoneMat, paverCount);
  for (let i = 0; i < paverCount; i++) {
    const distFromCabin = 7.9 + i * 1.12;
    const wobble = Math.sin(i * 1.4) * 0.35;
    const wx = cabinX + fwdX * distFromCabin + Math.cos(cabinYaw) * wobble;
    const wz = cabinZ + fwdZ * distFromCabin - Math.sin(cabinYaw) * wobble;
    const wy = Math.max(0.42, sampleLakeHeight(wx, wz));
    dummy.position.set(wx, wy + 0.02, wz);
    dummy.rotation.set(0, hash2D(i, 77) * Math.PI, 0);
    dummy.scale.set(1.0 + hash2D(i, 12) * 0.35, 1, 0.72 + hash2D(i, 34) * 0.28);
    dummy.updateMatrix();
    paverInst.setMatrixAt(i, dummy.matrix);
    const gs = 0.56 + hash2D(i, 51) * 0.22;
    paverInst.setColorAt(i, new THREE.Color(gs, gs * 0.99, gs * 0.95));
  }
  paverInst.instanceMatrix.needsUpdate = true;
  if (paverInst.instanceColor) paverInst.instanceColor.needsUpdate = true;
  paverInst.receiveShadow = true;
  cabinRoot.add(paverInst);

  // 10. Planked Timber Boat Pier with X-Bracing, Waterline Algae, Tackle Chest & Rowboat
  const pierGroup = new THREE.Group();
  const pierStartX = cabinX + fwdX * 14.2;
  const pierStartZ = cabinZ + fwdZ * 14.2;
  pierGroup.position.set(pierStartX, 0.72, pierStartZ);
  pierGroup.rotation.y = cabinYaw;
  cabinRoot.add(pierGroup);

  const stringerGeo = makeBox(0.24, 0.28, 24.0, 2.5);
  for (const px of [-1.25, 1.25]) {
    const stringer = new THREE.Mesh(stringerGeo, darkTimberMat);
    stringer.position.set(px, -0.14, -10.0);
    pierGroup.add(stringer);
  }

  const plankCount = 48;
  const deckPlankGeo = makeBox(3.28, 0.12, 0.42, 2.2);
  const deckPlankInst = new THREE.InstancedMesh(deckPlankGeo, timberMat, plankCount);
  for (let i = 0; i < plankCount; i++) {
    const pz = 1.6 - i * 0.495;
    dummy.position.set(0, 0.04, pz);
    dummy.rotation.set(0, (hash2D(i, 11) - 0.5) * 0.015, 0);
    dummy.scale.set(0.98 + hash2D(i, 19) * 0.04, 1, 1);
    dummy.updateMatrix();
    deckPlankInst.setMatrixAt(i, dummy.matrix);
    const shade = 0.76 + hash2D(i, 29) * 0.24;
    deckPlankInst.setColorAt(i, new THREE.Color(shade, shade * 0.96, shade * 0.91));
  }
  deckPlankInst.instanceMatrix.needsUpdate = true;
  if (deckPlankInst.instanceColor) deckPlankInst.instanceColor.needsUpdate = true;
  deckPlankInst.receiveShadow = true;
  pierGroup.add(deckPlankInst);

  // Pilings with iron collars, waterline algae sleeves & diagonal timber X-bracing
  const pilingGeo = track(new THREE.CylinderGeometry(0.17, 0.19, 5.2, 7));
  const wetSleeveGeo = track(new THREE.CylinderGeometry(0.195, 0.2, 0.68, 7));
  const collarGeo = track(new THREE.CylinderGeometry(0.19, 0.19, 0.14, 7));
  const xBraceGeo = makeBox(0.1, 0.12, 4.15, 2.0);
  const cleatGeo = makeBox(0.12, 0.1, 0.34);

  let prevPilingZ = null;
  for (let pz = -1; pz >= -21; pz -= 4.0) {
    for (const px of [-1.42, 1.42]) {
      const piling = new THREE.Mesh(pilingGeo, darkTimberMat);
      piling.position.set(px, -1.95, pz);
      const wetSleeve = new THREE.Mesh(wetSleeveGeo, wetTimberMat);
      wetSleeve.position.set(px, -0.72, pz); // Sits right around WATER_LEVEL = 0 (-0.72 local)
      const collar = new THREE.Mesh(collarGeo, ironMat);
      collar.position.set(px, 0.45, pz);
      pierGroup.add(piling, wetSleeve, collar);

      if (prevPilingZ !== null && pz <= -9) {
        const brace = new THREE.Mesh(xBraceGeo, darkTimberMat);
        brace.position.set(px, -0.58, (pz + prevPilingZ) * 0.5);
        brace.rotation.x = pz % 8 === -1 ? 0.18 : -0.18;
        pierGroup.add(brace);
      }
    }
    if (pz <= -9) {
      const cleat = new THREE.Mesh(cleatGeo, ironMat);
      cleat.position.set(1.42, 0.14, pz + 0.8);
      pierGroup.add(cleat);
    }
    prevPilingZ = pz;
  }

  // Pier end warm lantern post, tackle chest & Hawke's cello bench
  const dockPost = new THREE.Mesh(makeBox(0.18, 1.7, 0.18, 1.8), darkTimberMat);
  dockPost.position.set(-1.35, 0.85, -21.2);
  const dockLantern = new THREE.Mesh(makeBox(0.22, 0.26, 0.22), lanternGlassMat);
  dockLantern.position.set(-1.35, 1.72, -21.2);
  const dockLight = new THREE.PointLight(0xffb45a, 1.6, 12, 1.8);
  dockLight.position.set(-1.35, 1.72, -21.2);
  pierGroup.add(dockPost, dockLantern, dockLight);

  const tackleChest = new THREE.Mesh(makeBox(0.85, 0.42, 0.52, 1.5), darkTimberMat);
  tackleChest.position.set(-1.05, 0.3, -19.8);
  const dockCoil = new THREE.Mesh(track(new THREE.TorusGeometry(0.22, 0.045, 6, 14)), ropeMat);
  dockCoil.rotation.x = Math.PI * 0.5;
  dockCoil.position.set(1.22, 0.14, -14.8);
  pierGroup.add(tackleChest, dockCoil);

  const benchSeat = new THREE.Mesh(makeBox(1.9, 0.12, 0.56, 1.8), timberMat);
  benchSeat.position.set(0.45, 0.46, -20.5);
  const benchBack = new THREE.Mesh(makeBox(1.9, 0.46, 0.08, 1.8), timberMat);
  benchBack.position.set(0.45, 0.78, -20.22);
  benchBack.rotation.x = -0.15;
  const benchLegGeo = makeBox(0.1, 0.42, 0.48, 1.5);
  for (const bx of [-0.35, 1.25]) {
    const leg = new THREE.Mesh(benchLegGeo, darkTimberMat);
    leg.position.set(bx, 0.25, -20.48);
    pierGroup.add(leg);
  }
  pierGroup.add(benchSeat, benchBack);

  // Tapered Pointed-Bow Wooden Rowboat + Gunwale Trim + Oars with Paddle Blades
  const boatPivot = new THREE.Group();
  boatPivot.position.set(3.05, -0.58, -16.5);
  boatPivot.rotation.y = 0.22;
  pierGroup.add(boatPivot);

  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, 2.05);
  hullShape.quadraticCurveTo(0.82, 0.85, 0.82, -0.4);
  hullShape.quadraticCurveTo(0.76, -1.65, 0.52, -1.95);
  hullShape.lineTo(-0.52, -1.95);
  hullShape.quadraticCurveTo(-0.76, -1.65, -0.82, -0.4);
  hullShape.quadraticCurveTo(-0.82, 0.85, 0, 2.05);

  const hullGeo = track(
    new THREE.ExtrudeGeometry(hullShape, {
      depth: 0.62,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 2,
    })
  );
  hullGeo.rotateX(Math.PI * 0.5);
  hullGeo.translate(0, 0.45, 0);
  const boatHull = new THREE.Mesh(hullGeo, boatWoodMat);
  boatHull.castShadow = true;
  boatPivot.add(boatHull);

  const boatInnerGeo = track(
    new THREE.ExtrudeGeometry(hullShape, { depth: 0.16, bevelEnabled: false })
  );
  boatInnerGeo.rotateX(Math.PI * 0.5);
  boatInnerGeo.scale(0.84, 1, 0.86);
  boatInnerGeo.translate(0, 0.56, 0);
  const boatInner = new THREE.Mesh(boatInnerGeo, boatInteriorMat);
  boatPivot.add(boatInner);

  const thwartGeo = makeBox(1.32, 0.08, 0.34, 1.5);
  for (const tz of [-0.9, 0.25]) {
    const thwart = new THREE.Mesh(thwartGeo, timberMat);
    thwart.position.set(0, 0.61, tz);
    boatPivot.add(thwart);
  }
  const oarShaftGeo = track(new THREE.CylinderGeometry(0.032, 0.032, 2.3, 6));
  oarShaftGeo.rotateX(Math.PI * 0.5);
  const oarBladeGeo = makeBox(0.18, 0.03, 0.55, 1.2);
  for (const ox of [-0.34, 0.34]) {
    const oarGroup = new THREE.Group();
    oarGroup.position.set(ox, 0.67, -0.25);
    oarGroup.rotation.y = ox * 0.22;
    const shaft = new THREE.Mesh(oarShaftGeo, timberMat);
    const blade = new THREE.Mesh(oarBladeGeo, darkTimberMat);
    blade.position.set(0, 0, -1.22);
    oarGroup.add(shaft, blade);
    boatPivot.add(oarGroup);
  }

  const ropeGeo = track(new THREE.CylinderGeometry(0.025, 0.025, 1.85, 5));
  ropeGeo.rotateZ(Math.PI * 0.42);
  const mooringRope = new THREE.Mesh(ropeGeo, ropeMat);
  mooringRope.position.set(2.1, 0.15, -15.4);
  mooringRope.rotation.y = 0.48;
  pierGroup.add(mooringRope);

  // 11. Volumetric Billboard Sprite Smoke Wisps rising smoothly from Chimney Flue
  const smokeBaseX = chimneyX - 0.12;
  const smokeWisps = Array.from({ length: 14 }, (_, idx) => {
    const mat = track(
      new THREE.SpriteMaterial({
        map: smokeWispTex,
        color: 0xdce2e8,
        transparent: true,
        depthWrite: false,
        opacity: 0.24,
      })
    );
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(smokeBaseX, 9.4 + idx * 0.7, 0);
    cabinGroup.add(sprite);
    return {
      sprite,
      mat,
      phase: idx / 14,
      rotSpeed: (hash2D(idx, 17) - 0.5) * 0.35,
      swaySeed: hash2D(idx, 31) * Math.PI * 2,
    };
  });

  const cabinCosY = Math.cos(cabinYaw);
  const cabinSinY = Math.sin(cabinYaw);

  function testLocalBox(lx, ly, lz, minX, maxX, minY, maxY, minZ, maxZ, radius, reason, outHit) {
    const cx = Math.max(minX, Math.min(maxX, lx));
    const cy = Math.max(minY, Math.min(maxY, ly));
    const cz = Math.max(minZ, Math.min(maxZ, lz));
    const dx = lx - cx;
    const dy = ly - cy;
    const dz = lz - cz;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq >= radius * radius) return false;

    let lnx = 0;
    let lny = 1;
    let lnz = 0;
    if (dSq > 1e-6) {
      const d = Math.sqrt(dSq);
      lnx = dx / d;
      lny = dy / d;
      lnz = dz / d;
    } else {
      // Sphere center is inside the AABB: push out along nearest face
      const pMinX = lx - minX;
      const pMaxX = maxX - lx;
      const pMinY = ly - minY;
      const pMaxY = maxY - ly;
      const pMinZ = lz - minZ;
      const pMaxZ = maxZ - lz;
      const best = Math.min(pMinX, pMaxX, pMinY, pMaxY, pMinZ, pMaxZ);
      if (best === pMaxY) {
        lnx = 0; lny = 1; lnz = 0;
      } else if (best === pMinY) {
        lnx = 0; lny = -1; lnz = 0;
      } else if (best === pMinX) {
        lnx = -1; lny = 0; lnz = 0;
      } else if (best === pMaxX) {
        lnx = 1; lny = 0; lnz = 0;
      } else if (best === pMinZ) {
        lnx = 0; lny = 0; lnz = -1;
      } else {
        lnx = 0; lny = 0; lnz = 1;
      }
    }

    outHit.hit = true;
    outHit.reason = reason;
    outHit.nx = lnx * cabinCosY + lnz * cabinSinY;
    outHit.ny = lny;
    outHit.nz = -lnx * cabinSinY + lnz * cabinCosY;
    return true;
  }

  function checkCollision(x, y, z, radius, outHit) {
    const dx = x - cabinX;
    const dz = z - cabinZ;
    const maxR = 42 + radius;
    if (dx * dx + dz * dz > maxR * maxR || y > cabinBaseY + 13 + radius) return false;

    const lx = dx * cabinCosY - dz * cabinSinY;
    const lz = dx * cabinSinY + dz * cabinCosY;
    const ly = y - cabinBaseY;

    // 1. Stone chimney (+X gable wall)
    if (testLocalBox(lx, ly, lz, 4.5, 6.65, 0.0, 9.5, -1.45, 1.45, radius, 'CHIMNEY IMPACT', outHit)) {
      return true;
    }

    // 2. Main stone cabin + pitched cedar-shake gable roof (ridge along Z, slopes along X)
    const roofMaxY =
      wallTopY + Math.max(0, 1 - Math.abs(lx) / (bodyW * 0.5 + 0.55)) * (gableRise + 0.25);
    if (testLocalBox(lx, ly, lz, -5.6, 5.6, 0.0, roofMaxY, -4.36, 4.36, radius, 'CABIN IMPACT', outHit)) {
      return true;
    }

    // 3. East woodshed lean-to
    if (testLocalBox(lx, ly, lz, 5.0, 7.1, 0.0, 3.4, 1.25, 3.65, radius, 'CABIN IMPACT', outHit)) {
      return true;
    }

    // 4. Front lakeside porch & roof (-Z side)
    if (testLocalBox(lx, ly, lz, -5.4, 5.4, 0.0, 4.05, -6.9, -3.5, radius, 'CABIN IMPACT', outHit)) {
      return true;
    }

    // 5. Planked boat pier & pilings extending along local -Z
    const pierLy = y - 0.72;
    if (testLocalBox(lx, pierLy, lz, -1.75, 1.75, -1.2, 0.75, -35.7, -12.4, radius, 'DOCK IMPACT', outHit)) {
      return true;
    }

    return false;
  }

  return {
    checkCollision,
    update(dt, clock) {
      boatPivot.position.y = -0.58 + Math.sin(clock * 1.7) * 0.055;
      boatPivot.rotation.z = Math.cos(clock * 1.35) * 0.038;
      boatPivot.rotation.x = Math.sin(clock * 1.1) * 0.022;

      porchLight.intensity = 2.65 + Math.sin(clock * 7.3) * 0.18 + Math.cos(clock * 13.1) * 0.12;

      for (let i = 0; i < smokeWisps.length; i++) {
        const w = smokeWisps[i];
        w.phase = (w.phase + dt * 0.115) % 1;
        const u = w.phase;
        w.sprite.position.set(
          smokeBaseX + u * 2.8 + Math.sin(clock * 0.8 + w.swaySeed) * (0.25 + u * 0.65),
          9.25 + u * 10.2,
          -u * 1.7 + Math.cos(clock * 0.65 + w.swaySeed) * (0.18 + u * 0.45)
        );
        const s = 1.15 + u * 4.5;
        w.sprite.scale.set(s, s * 0.92, 1);
        w.mat.rotation = clock * w.rotSpeed + w.swaySeed;
        w.mat.opacity = Math.sin(u * Math.PI) * 0.34;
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
