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
 * Tileable 256x256 San Jacinto river-stone & granite fieldstone masonry
 * albedo + Sobel tangent-space normal map.
 */
function createFieldstoneTextures() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const heights = new Float32Array(size * size);

  const cols = 7;
  const rows = 8;
  const cells = new Array(cols * rows);
  for (let ry = 0; ry < rows; ry++) {
    for (let cx = 0; cx < cols; cx++) {
      const idx = ry * cols + cx;
      const stagger = (ry & 1) * 0.48;
      const jx = (hash2D(cx + 11, ry * 3 + 7) - 0.5) * 0.44;
      const jy = (hash2D(cx * 5 + 19, ry + 23) - 0.5) * 0.36;
      const px = ((cx + stagger + 0.5 + jx) / cols + 1) % 1;
      const py = ((ry + 0.5 + jy) / rows + 1) % 1;

      const palettePick = hash2D(cx * 17 + 3, ry * 29 + 5);
      let baseR = 122;
      let baseG = 117;
      let baseB = 109;
      if (palettePick < 0.24) {
        // Warm Sierra granite / tan-ochre cobble
        baseR = 148 + (palettePick / 0.24) * 20;
        baseG = 126 + (palettePick / 0.24) * 18;
        baseB = 100 + (palettePick / 0.24) * 14;
      } else if (palettePick < 0.52) {
        // Cool slate blue-grey river stone
        baseR = 96;
        baseG = 103;
        baseB = 112;
      } else if (palettePick < 0.78) {
        // Light salt-and-pepper granite
        baseR = 144;
        baseG = 142;
        baseB = 136;
      } else {
        // Deep ironstone / charcoal cobble
        baseR = 76;
        baseG = 72;
        baseB = 69;
      }
      const shade = 0.85 + hash2D(cx * 31, ry * 13) * 0.28;
      cells[idx] = {
        px,
        py,
        gx: cx,
        gy: ry,
        r: baseR * shade,
        g: baseG * shade,
        b: baseB * shade,
        scaleX: 0.88 + hash2D(cx + 41, ry) * 0.24,
        scaleY: 0.92 + hash2D(cx, ry + 53) * 0.24,
      };
    }
  }

  for (let py = 0; py < size; py++) {
    const v = py / size;
    const baseRow = Math.floor(v * rows);
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const baseCol = Math.floor(u * cols);

      let d1 = 999;
      let d2 = 999;
      let bestCell = null;

      for (let oy = -1; oy <= 1; oy++) {
        const ry = ((baseRow + oy) % rows + rows) % rows;
        for (let ox = -1; ox <= 1; ox++) {
          const cx = ((baseCol + ox) % cols + cols) % cols;
          const cell = cells[ry * cols + cx];
          let du = u - cell.px;
          let dv = v - cell.py;
          if (du > 0.5) du -= 1;
          if (du < -0.5) du += 1;
          if (dv > 0.5) dv -= 1;
          if (dv < -0.5) dv += 1;

          // Slightly anisotropic stone metrics matching flat coursed cobbles
          const dx = du * cols * 0.86 * cell.scaleX;
          const dy = dv * rows * 1.12 * cell.scaleY;
          const dist = Math.hypot(dx, dy);
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
            bestCell = cell;
          } else if (dist < d2) {
            d2 = dist;
          }
        }
      }

      const warp = (tileNoise(u, v, 24, 24, 9) - 0.5) * 0.095;
      const edgeGap = d2 - d1 + warp;
      const stoneMask = smoothstep(0.055, 0.165, edgeGap);

      const grain = tileNoise(u, v, 36, 36, 4) * 0.5 + tileNoise(u, v, 72, 72, 12) * 0.5;
      const mossMask =
        smoothstep(0.58, 0.85, tileNoise(u, v, 8, 8, 21)) * (1 - stoneMask * 0.7);

      // Stone pillow bevel + speckled mineral bump
      const crown = Math.pow(smoothstep(0.06, 0.52, edgeGap), 0.72);
      const h = stoneMask * (0.28 + 0.62 * crown) + grain * (0.08 + 0.1 * stoneMask);
      heights[py * size + px] = h;

      // Sandy charcoal-grey recessed mortar
      const mortarR = 72 + grain * 24;
      const mortarG = 69 + grain * 22;
      const mortarB = 64 + grain * 20;

      // Speckled granite stone interior with slight edge ambient darkening
      const stoneShade = 0.82 + grain * 0.34 - (1 - crown) * 0.14;
      const sr = bestCell.r * stoneShade;
      const sg = bestCell.g * stoneShade;
      const sb = bestCell.b * stoneShade;

      let outR = mortarR + (sr - mortarR) * stoneMask;
      let outG = mortarG + (sg - mortarG) * stoneMask;
      let outB = mortarB + (sb - mortarB) * stoneMask;

      // Subtle forest lichen/moss tint in mortar crevices
      outR = outR + (56 - outR) * mossMask * 0.35;
      outG = outG + (72 - outG) * mossMask * 0.35;
      outB = outB + (44 - outB) * mossMask * 0.35;

      const pidx = (py * size + px) * 4;
      data[pidx] = Math.min(255, Math.max(0, Math.round(outR)));
      data[pidx + 1] = Math.min(255, Math.max(0, Math.round(outG)));
      data[pidx + 2] = Math.min(255, Math.max(0, Math.round(outB)));
      data[pidx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const normalMap = buildNormalMapFromHeightfield(heights, size, 3.6);
  return { map, normalMap };
}

/**
 * Tileable 256x256 weathered hand-split cedar shake shingle texture + normal map.
 */
function createCedarShakeTextures() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const heights = new Float32Array(size * size);

  const courses = 10;
  for (let py = 0; py < size; py++) {
    const v = py / size;
    const coursePos = v * courses;
    const courseIdx = Math.floor(coursePos);
    const courseLocalY = coursePos - courseIdx; // 0 = top tuck, 1 = thick butt edge

    // Overlap shadow right beneath previous shingle lip
    const courseShadow = smoothstep(0.0, 0.22, courseLocalY);
    const slopeStep = 0.22 + 0.72 * courseLocalY;

    const shinglesPerCourse = 8;
    const stagger = (courseIdx % 2) * 0.52 + (hash2D(courseIdx, 19) - 0.5) * 0.24;

    for (let px = 0; px < size; px++) {
      const u = px / size;
      const shPos = ((u * shinglesPerCourse + stagger) % shinglesPerCourse + shinglesPerCourse) % shinglesPerCourse;
      const shIdx = Math.floor(shPos);
      const shLocalX = shPos - shIdx;

      const splitGap = Math.min(shLocalX, 1 - shLocalX);
      const seamMask = smoothstep(0.025, 0.08, splitGap);

      const woodVar = hash2D(shIdx + 7, courseIdx * 13 + 3);
      const silverTint = smoothstep(0.65, 1.0, woodVar);
      const grain = tileNoise(u, v, 64, 16, 17);

      heights[py * size + px] = slopeStep * seamMask + grain * 0.14;

      const baseR = 62 + woodVar * 26 + silverTint * 16;
      const baseG = 48 + woodVar * 20 + silverTint * 20;
      const baseB = 38 + woodVar * 16 + silverTint * 24;
      const shade = (0.58 + 0.42 * courseShadow) * (0.42 + 0.58 * seamMask) * (0.82 + grain * 0.34);

      const pidx = (py * size + px) * 4;
      data[pidx] = Math.min(255, Math.max(0, Math.round(baseR * shade)));
      data[pidx + 1] = Math.min(255, Math.max(0, Math.round(baseG * shade)));
      data[pidx + 2] = Math.min(255, Math.max(0, Math.round(baseB * shade)));
      data[pidx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const normalMap = buildNormalMapFromHeightfield(heights, size, 2.8);
  return { map, normalMap };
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
      data[pidx + 1] = Math.min(255, Math.max(0, Math.round(84 * shade)));
      data[pidx + 2] = Math.min(255, Math.max(0, Math.round(56 * shade)));
      data[pidx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const normalMap = buildNormalMapFromHeightfield(heights, size, 1.8);
  return { map, normalMap };
}

/**
 * Radial cozy amber hearth-light gradient so cabin windows look warm and recessed.
 */
function createWarmWindowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.56,
    4,
    size * 0.5,
    size * 0.52,
    size * 0.62
  );
  grad.addColorStop(0.0, '#fff2c2');
  grad.addColorStop(0.32, '#ffbc5a');
  grad.addColorStop(0.68, '#bd5e22');
  grad.addColorStop(1.0, '#3e1b0d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle curtain drape shadow along upper & side inner edges
  ctx.fillStyle = 'rgba(28, 12, 6, 0.38)';
  ctx.fillRect(0, 0, size, 12);
  ctx.fillRect(0, 0, 10, size);
  ctx.fillRect(size - 10, 0, 10, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds Stringfellow Hawke's detailed stone-wall mountain cabin, veranda,
 * tapered river-stone fireplace chimney, planked boat pier, dock bench,
 * and tapered wooden rowboat along Lake Hemet.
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
  const patchMat = (mat, key = 'lake-cabin-fog-v2') => {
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

  const cedarShake = createCedarShakeTextures();
  track(cedarShake.map);
  track(cedarShake.normalMap);

  const timberPlank = createTimberPlankTextures();
  track(timberPlank.map);
  track(timberPlank.normalMap);

  const windowTex = createWarmWindowTexture();
  track(windowTex);

  const stoneWallMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        map: fieldstone.map,
        normalMap: fieldstone.normalMap,
        normalScale: new THREE.Vector2(1.35, 1.35),
        roughness: 0.92,
        metalness: 0.03,
      })
    ),
    'lake-cabin-stone-v1'
  );

  const mortarLedgeMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x6f6c66,
        normalMap: fieldstone.normalMap,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughness: 0.94,
        metalness: 0.03,
      })
    ),
    'lake-cabin-ledge-v1'
  );

  const quoinStoneMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.92,
        metalness: 0.04,
        flatShading: true,
      })
    ),
    'lake-cabin-quoin-v1'
  );

  const roofShakeMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        map: cedarShake.map,
        normalMap: cedarShake.normalMap,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughness: 0.88,
        metalness: 0.04,
      })
    ),
    'lake-cabin-shake-v1'
  );

  const timberMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0xb69577,
        map: timberPlank.map,
        normalMap: timberPlank.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughness: 0.86,
        metalness: 0.04,
      })
    ),
    'lake-cabin-timber-v1'
  );

  const darkTimberMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x6f553f,
        map: timberPlank.map,
        normalMap: timberPlank.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughness: 0.88,
        metalness: 0.04,
      })
    ),
    'lake-cabin-darktimber-v1'
  );

  const ironMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x25272b,
        roughness: 0.52,
        metalness: 0.72,
      })
    ),
    'lake-cabin-iron-v1'
  );

  const glowWindowMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        map: windowTex,
        emissive: 0xffa83e,
        emissiveMap: windowTex,
        emissiveIntensity: 1.15,
        roughness: 0.18,
        metalness: 0.1,
      })
    ),
    'lake-cabin-window-v1'
  );

  const lanternGlassMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xffdf94,
    })
  );

  const boatWoodMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x9b6b48,
        map: timberPlank.map,
        normalMap: timberPlank.normalMap,
        normalScale: new THREE.Vector2(0.7, 0.7),
        roughness: 0.72,
        metalness: 0.06,
      })
    ),
    'lake-cabin-boat-v1'
  );

  const boatInteriorMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        color: 0x3b281a,
        roughness: 0.9,
        metalness: 0.03,
      })
    ),
    'lake-cabin-boatint-v1'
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

  // 1. Heavy Stepped River-Stone Foundation & Grounded Contact Shadow Apron
  const cabinShadowGeo = track(new THREE.PlaneGeometry(16.0, 14.5));
  cabinShadowGeo.rotateX(-Math.PI / 2);
  const cabinShadowTex = track(
    createRadialShadowTexture({
      size: 128,
      innerRadius: 18,
      outerRadius: 62,
      stops: [
        [0, 'rgba(8, 12, 8, 0.56)'],
        [0.6, 'rgba(8, 12, 8, 0.28)'],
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
    'lake-cabin-shadow-v1'
  );
  const cabinShadow = new THREE.Mesh(cabinShadowGeo, cabinShadowMat);
  cabinShadow.position.set(0, 0.14, -1.25);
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

  // 2. Main Fieldstone Cabin Walls (UVs scaled proportionally in world meters)
  const wallMesh = new THREE.Mesh(makeBox(bodyW, wallH, bodyD, 2.4), stoneWallMat);
  wallMesh.position.y = wallBotY + wallH * 0.5;
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  cabinGroup.add(wallMesh);

  // 3. Solid Cedar-Plank Triangular Gable Walls + Exposed Truss Framing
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

  // Timber eaves plate beams & cantilevered ridge beam
  const eaveBeamGeo = makeBox(0.28, 0.26, bodyD + 1.65, 2.5);
  for (const sx of [-1, 1]) {
    const beam = new THREE.Mesh(eaveBeamGeo, darkTimberMat);
    beam.position.set(sx * (bodyW * 0.5 + 0.04), wallTopY - 0.08, 0);
    beam.castShadow = true;
    cabinGroup.add(beam);
  }
  const ridgePole = new THREE.Mesh(makeBox(0.28, 0.34, bodyD + 1.9, 2.5), darkTimberMat);
  ridgePole.position.set(0, ridgeY - 0.08, 0);
  cabinGroup.add(ridgePole);

  // Exposed gable timber trusses (front -Z & back +Z)
  const tieBeamGeo = makeBox(bodyW + 0.3, 0.26, 0.24, 2.5);
  const collarBeamGeo = makeBox(5.2, 0.2, 0.22, 2.5);
  const kingPostGeo = makeBox(0.22, gableRise - 0.15, 0.22, 2.5);
  const strutLen = 2.05;
  const strutGeo = makeBox(strutLen, 0.16, 0.18, 2.5);

  for (const gz of [-bodyD * 0.5 - 0.06, bodyD * 0.5 + 0.06]) {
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
    }
  }

  // 4. Overhanging Hand-Split Cedar Shake Pitched Roof + Bargeboards + Rafter Tails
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

  // Ridge cap beam & bargeboard trim along front and back gables
  const ridgeCap = new THREE.Mesh(makeBox(0.46, 0.26, roofSpanZ + 0.14, 2.4), darkTimberMat);
  ridgeCap.position.set(0, ridgeY + 0.14, 0);
  ridgeCap.castShadow = true;
  cabinGroup.add(ridgeCap);

  const bargeGeo = makeBox(roofSlopeLen + 0.08, 0.3, 0.16, 2.5);
  for (const gz of [-roofSpanZ * 0.5 + 0.08, roofSpanZ * 0.5 - 0.08]) {
    for (const sx of [-1, 1]) {
      const barge = new THREE.Mesh(bargeGeo, darkTimberMat);
      barge.position.set(
        sx * slopeCenterOffsetX,
        slopeCenterY - 0.04,
        gz
      );
      barge.rotation.z = -sx * roofPitch;
      cabinGroup.add(barge);
    }
  }

  // Exposed timber rafter tails under both eaves (InstancedMesh)
  const rafterTailGeo = makeBox(0.95, 0.14, 0.13, 2.2);
  const rafterCountPerSide = 11;
  const rafterInst = new THREE.InstancedMesh(
    rafterTailGeo,
    darkTimberMat,
    rafterCountPerSide * 2
  );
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

  // 5. Tapered River-Stone Fireplace Chimney on East Gable (+X)
  const chimneyX = bodyW * 0.5 + 0.45;
  const chBase = new THREE.Mesh(makeBox(1.85, 3.6, 2.65, 2.2), stoneWallMat);
  chBase.position.set(chimneyX, 1.45, 0);
  chBase.castShadow = true;
  chBase.receiveShadow = true;

  const chShoulderLedge = new THREE.Mesh(makeBox(2.02, 0.18, 2.82, 2.5), mortarLedgeMat);
  chShoulderLedge.position.set(chimneyX, 3.28, 0);

  const chMid = new THREE.Mesh(makeBox(1.45, 2.7, 1.95, 2.2), stoneWallMat);
  chMid.position.set(chimneyX - 0.08, 4.65, 0);
  chMid.castShadow = true;
  chMid.receiveShadow = true;

  const chUpperLedge = new THREE.Mesh(makeBox(1.62, 0.16, 2.12, 2.5), mortarLedgeMat);
  chUpperLedge.position.set(chimneyX - 0.08, 6.02, 0);

  const chStack = new THREE.Mesh(makeBox(1.15, 2.7, 1.42, 2.2), stoneWallMat);
  chStack.position.set(chimneyX - 0.12, 7.38, 0);
  chStack.castShadow = true;
  chStack.receiveShadow = true;

  const chCrown = new THREE.Mesh(makeBox(1.38, 0.2, 1.65, 2.5), mortarLedgeMat);
  chCrown.position.set(chimneyX - 0.12, 8.76, 0);

  const chFlue = new THREE.Mesh(makeBox(0.68, 0.42, 0.78), ironMat);
  chFlue.position.set(chimneyX - 0.12, 8.98, 0);

  const sparkCap = new THREE.Mesh(makeBox(0.95, 0.06, 1.05), ironMat);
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
    chBase,
    chShoulderLedge,
    chMid,
    chUpperLedge,
    chStack,
    chCrown,
    chFlue,
    sparkCap
  );

  // 6. Protruding 3D Corner Stone Quoins & Foundation Cobbles (InstancedMesh)
  const quoinGeo = track(new THREE.DodecahedronGeometry(0.32, 0));
  const quoinTransforms = [];
  const quoinColors = [];
  const pushStone = (x, y, z, sx, sy, sz, rotY, seed) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(
      (hash2D(seed, 11) - 0.5) * 0.12,
      rotY + (hash2D(seed, 23) - 0.5) * 0.22,
      (hash2D(seed, 37) - 0.5) * 0.12
    );
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    quoinTransforms.push(dummy.matrix.clone());

    const shade = 0.56 + hash2D(seed, 71) * 0.34;
    const warm = (hash2D(seed, 97) - 0.5) * 0.08;
    quoinColors.push(new THREE.Color(shade + warm, shade, shade - warm * 0.6));
  };

  let stoneSeed = 1;
  // Alternating corner quoins along all 4 cabin corners
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let tier = 0; tier < 7; tier++) {
        const qy = 1.05 + tier * 0.48;
        const longX = tier % 2 === 0;
        const qW = longX ? 0.85 : 0.52;
        const qD = longX ? 0.52 : 0.85;
        pushStone(
          sx * (bodyW * 0.5 - 0.14),
          qy,
          sz * (bodyD * 0.5 - 0.14),
          qW,
          0.42,
          qD,
          0,
          stoneSeed++
        );
      }
    }
  }
  // Natural granite cobbles tucked around foundation perimeter & chimney base
  for (let i = 0; i < 36; i++) {
    const ang = (i / 36) * Math.PI * 2;
    const rx = Math.cos(ang) * 5.45;
    const rz = Math.sin(ang) * 3.85;
    if (rz < -3.4 && Math.abs(rx) < 1.35) continue; // Keep front stair opening clear
    pushStone(
      rx,
      0.18 + hash2D(i, 5) * 0.18,
      rz,
      0.65 + hash2D(i, 13) * 0.65,
      0.42 + hash2D(i, 17) * 0.35,
      0.6 + hash2D(i, 29) * 0.55,
      ang,
      stoneSeed++
    );
  }

  const quoinInst = new THREE.InstancedMesh(quoinGeo, quoinStoneMat, quoinTransforms.length);
  for (let i = 0; i < quoinTransforms.length; i++) {
    quoinInst.setMatrixAt(i, quoinTransforms[i]);
    quoinInst.setColorAt(i, quoinColors[i]);
  }
  quoinInst.instanceMatrix.needsUpdate = true;
  if (quoinInst.instanceColor) quoinInst.instanceColor.needsUpdate = true;
  quoinInst.castShadow = true;
  quoinInst.receiveShadow = true;
  cabinGroup.add(quoinInst);

  // 7. Recessed Multi-Pane Windows with Heavy Timber Lintels, Stone Sills & Shutters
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

    // Outer casing box (sits proud of the stone wall so pane & muntins never Z-fight)
    const pane = new THREE.Mesh(makeBox(w, h, 0.08), glowWindowMat);
    pane.position.z = 0.05;
    wg.add(pane);

    const frameTop = new THREE.Mesh(makeBox(w + 0.34, 0.18, 0.2, 2.0), darkTimberMat);
    frameTop.position.set(0, h * 0.5 + 0.08, 0.09);
    const frameBot = new THREE.Mesh(makeBox(w + 0.26, 0.12, 0.18, 2.0), darkTimberMat);
    frameBot.position.set(0, -h * 0.5 - 0.04, 0.08);
    const sidePostGeo = makeBox(0.13, h + 0.14, 0.18, 2.0);
    const frameL = new THREE.Mesh(sidePostGeo, darkTimberMat);
    frameL.position.set(-w * 0.5 - 0.06, 0, 0.08);
    const frameR = new THREE.Mesh(sidePostGeo, darkTimberMat);
    frameR.position.set(w * 0.5 + 0.06, 0, 0.08);
    wg.add(frameTop, frameBot, frameL, frameR);

    if (sill) {
      const stoneSill = new THREE.Mesh(makeBox(w + 0.42, 0.14, 0.28, 2.5), mortarLedgeMat);
      stoneSill.position.set(0, -h * 0.5 - 0.14, 0.12);
      stoneSill.castShadow = true;
      wg.add(stoneSill);
    }

    // Muntin grid inside the window frame
    const vBarGeo = makeBox(0.055, h, 0.05, 1.5);
    for (let c = 1; c < cols; c++) {
      const bx = -w * 0.5 + (c / cols) * w;
      const bar = new THREE.Mesh(vBarGeo, darkTimberMat);
      bar.position.set(bx, 0, 0.1);
      wg.add(bar);
    }
    const hBarGeo = makeBox(w, 0.055, 0.05, 1.5);
    for (let r = 1; r < rows; r++) {
      const by = -h * 0.5 + (r / rows) * h;
      const bar = new THREE.Mesh(hBarGeo, darkTimberMat);
      bar.position.set(0, by, 0.1);
      wg.add(bar);
    }

    if (shutters) {
      const shutW = w * 0.42;
      const shutGeo = makeBox(shutW, h + 0.06, 0.07, 1.8);
      for (const sx of [-1, 1]) {
        const sh = new THREE.Mesh(shutGeo, timberMat);
        sh.position.set(sx * (w * 0.5 + 0.14 + shutW * 0.5), 0, 0.09);
        sh.castShadow = true;
        wg.add(sh);
      }
    }
  }

  // Front lakeside elevation (-Z faces lake, so outward local face normal is -Z -> rotY = Math.PI)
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
  // Front upper loft gable window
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

  // Planked Cedar Front Door + Frame + Iron Strap Hinges + Threshold
  const doorGroup = new THREE.Group();
  doorGroup.position.set(0, 2.08, -bodyD * 0.5);
  cabinGroup.add(doorGroup);

  const doorPanel = new THREE.Mesh(makeBox(1.26, 2.28, 0.1, 1.8), timberMat);
  doorPanel.position.z = -0.05;
  const doorHeader = new THREE.Mesh(makeBox(1.66, 0.22, 0.22, 2.0), darkTimberMat);
  doorHeader.position.set(0, 1.2, -0.1);
  const doorJambGeo = makeBox(0.14, 2.34, 0.2, 2.0);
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
  const porchLight = new THREE.PointLight(0xffac4d, 2.6, 17, 1.75);
  porchLight.position.set(0, -0.12, -0.35);
  lanternGroup.add(lanternArm, lanternCap, lanternBulb, porchLight);

  // 8. Detailed Lakeside Veranda, Stone Pier Bases, Railings, Knee Braces, Stairs & Firewood
  const porchW = 10.2;
  const porchD = 3.1;
  const porchZCenter = -bodyD * 0.5 - porchD * 0.5; // -5.05
  const deckY = 0.86;

  // Porch deck + stone under-piers
  const porchDeck = new THREE.Mesh(makeBox(porchW, 0.24, porchD, 2.2), darkTimberMat);
  porchDeck.position.set(0, deckY, porchZCenter);
  porchDeck.castShadow = true;
  porchDeck.receiveShadow = true;
  cabinGroup.add(porchDeck);

  const postXs = [-4.65, -1.65, 1.65, 4.65];
  const porchFrontZ = -bodyD * 0.5 - porchD + 0.24; // -6.36
  const stonePierGeo = makeBox(0.66, 1.1, 0.66, 2.2);
  const columnGeo = track(new THREE.CylinderGeometry(0.14, 0.17, 2.48, 8));
  const braceGeo = makeBox(0.12, 0.72, 0.12, 1.8);

  // Porch shed roof: slopes downward toward lake (-Z -> -rotation.x!)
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

    // Corner diagonal knee-braces up into the porch header beam
    if (px === -4.65 || px === 4.65) {
      const sign = px < 0 ? 1 : -1;
      const brace = new THREE.Mesh(braceGeo, darkTimberMat);
      brace.position.set(px + sign * 0.3, porchHeaderY - 0.24, porchFrontZ);
      brace.rotation.z = sign * 0.78;
      cabinGroup.add(brace);
    }
  }

  // Porch front header beam + sloped cedar-shake shed roof + porch rafters
  const porchHeader = new THREE.Mesh(makeBox(porchW + 0.4, 0.22, 0.22, 2.5), darkTimberMat);
  porchHeader.position.set(0, porchHeaderY + 0.08, porchFrontZ);
  cabinGroup.add(porchHeader);

  const porchRoofSlopeLen = Math.hypot(porchRoofSpanZ, porchDrop);
  const porchRoof = new THREE.Mesh(
    makeBox(porchW + 0.9, 0.18, porchRoofSlopeLen, 2.1),
    roofShakeMat
  );
  porchRoof.position.set(0, 3.64, -bodyD * 0.5 - porchD * 0.5 - 0.12);
  // Negative rotation around +X tilts local -Z downward toward Lake Hemet
  porchRoof.rotation.x = -porchPitch;
  porchRoof.castShadow = true;
  porchRoof.receiveShadow = true;
  cabinGroup.add(porchRoof);

  // Timber veranda railings + balusters (leaving central stair opening)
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

  // Porch balusters (InstancedMesh)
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

  // Porch 3-step timber stairs descending toward Lake Hemet dock
  for (let s = 0; s < 3; s++) {
    const step = new THREE.Mesh(makeBox(2.4, 0.16, 0.42, 2.0), darkTimberMat);
    step.position.set(0, deckY - 0.22 * (s + 1), porchFrontZ - 0.32 - s * 0.38);
    step.receiveShadow = true;
    cabinGroup.add(step);
  }

  // Rustic cedar chair sitting on the left front porch overlooking the water
  const porchBenchSeat = new THREE.Mesh(makeBox(1.55, 0.12, 0.58, 1.8), timberMat);
  porchBenchSeat.position.set(-3.1, deckY + 0.46, porchZCenter - 0.25);
  const porchBenchBack = new THREE.Mesh(makeBox(1.55, 0.55, 0.1, 1.8), timberMat);
  porchBenchBack.position.set(-3.1, deckY + 0.78, porchZCenter + 0.02);
  porchBenchBack.rotation.x = -0.14;
  cabinGroup.add(porchBenchSeat, porchBenchBack);

  // Sheltered Firewood Stack along the east porch / cabin wall
  const logRackBase = new THREE.Mesh(makeBox(1.65, 0.1, 0.65, 1.8), darkTimberMat);
  logRackBase.position.set(3.55, deckY + 0.16, -bodyD * 0.5 - 0.42);
  cabinGroup.add(logRackBase);

  const firewoodGeo = track(new THREE.CylinderGeometry(0.085, 0.095, 0.56, 6));
  firewoodGeo.rotateX(Math.PI * 0.5);
  const firewoodInst = new THREE.InstancedMesh(firewoodGeo, timberMat, 22);
  let fwIdx = 0;
  for (let row = 0; row < 3 && fwIdx < 22; row++) {
    const count = 8 - (row % 2);
    for (let c = 0; c < count && fwIdx < 22; c++) {
      dummy.position.set(
        2.88 + c * 0.19 + (row % 2) * 0.09,
        deckY + 0.28 + row * 0.15,
        -bodyD * 0.5 - 0.42
      );
      dummy.rotation.set(0, (hash2D(fwIdx, 9) - 0.5) * 0.12, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      firewoodInst.setMatrixAt(fwIdx++, dummy.matrix);
    }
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
    const gs = 0.58 + hash2D(i, 51) * 0.24;
    paverInst.setColorAt(i, new THREE.Color(gs, gs * 0.99, gs * 0.96));
  }
  paverInst.instanceMatrix.needsUpdate = true;
  if (paverInst.instanceColor) paverInst.instanceColor.needsUpdate = true;
  paverInst.receiveShadow = true;
  cabinRoot.add(paverInst);

  // 10. Planked Timber Boat Pier, Bollards, Pier Lantern, Cello Dock Bench & Tapered Rowboat
  const pierGroup = new THREE.Group();
  const pierStartX = cabinX + fwdX * 14.2;
  const pierStartZ = cabinZ + fwdZ * 14.2;
  pierGroup.position.set(pierStartX, 0.72, pierStartZ);
  pierGroup.rotation.y = cabinYaw;
  cabinRoot.add(pierGroup);

  // Twin longitudinal stringer beams under deck planks
  const stringerGeo = makeBox(0.24, 0.28, 24.0, 2.5);
  for (const px of [-1.25, 1.25]) {
    const stringer = new THREE.Mesh(stringerGeo, darkTimberMat);
    stringer.position.set(px, -0.14, -10.0);
    pierGroup.add(stringer);
  }

  // 48 Individual weathered timber deck planks (InstancedMesh)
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
    const shade = 0.78 + hash2D(i, 29) * 0.26;
    deckPlankInst.setColorAt(i, new THREE.Color(shade, shade * 0.96, shade * 0.92));
  }
  deckPlankInst.instanceMatrix.needsUpdate = true;
  if (deckPlankInst.instanceColor) deckPlankInst.instanceColor.needsUpdate = true;
  deckPlankInst.receiveShadow = true;
  pierGroup.add(deckPlankInst);

  // Heavy cylindrical pier pilings with forged iron collars
  const pilingGeo = track(new THREE.CylinderGeometry(0.17, 0.19, 5.2, 7));
  const collarGeo = track(new THREE.CylinderGeometry(0.19, 0.19, 0.14, 7));
  for (let pz = -1; pz >= -21; pz -= 4.0) {
    for (const px of [-1.42, 1.42]) {
      const piling = new THREE.Mesh(pilingGeo, darkTimberMat);
      piling.position.set(px, -1.95, pz);
      const collar = new THREE.Mesh(collarGeo, ironMat);
      collar.position.set(px, 0.45, pz);
      pierGroup.add(piling, collar);
    }
  }

  // Pier end warm lantern post + timber bench (Hawke's cello spot)
  const dockPost = new THREE.Mesh(makeBox(0.18, 1.7, 0.18, 1.8), darkTimberMat);
  dockPost.position.set(-1.35, 0.85, -21.2);
  const dockLantern = new THREE.Mesh(makeBox(0.22, 0.26, 0.22), lanternGlassMat);
  dockLantern.position.set(-1.35, 1.72, -21.2);
  const dockLight = new THREE.PointLight(0xffb45a, 1.6, 11, 1.8);
  dockLight.position.set(-1.35, 1.72, -21.2);
  pierGroup.add(dockPost, dockLantern, dockLight);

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

  // Tapered Pointed-Bow Wooden Rowboat + Thwart Seats + Oars
  const boatPivot = new THREE.Group();
  boatPivot.position.set(3.05, -0.58, -16.5);
  boatPivot.rotation.y = 0.22;
  pierGroup.add(boatPivot);

  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, 2.05); // Bow point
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

  // Hollow interior deck insert + thwart bench seats + wooden oars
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
  for (const ox of [-0.34, 0.34]) {
    const oar = new THREE.Mesh(oarShaftGeo, timberMat);
    oar.position.set(ox, 0.67, -0.25);
    oar.rotation.y = ox * 0.22;
    boatPivot.add(oar);
  }

  // Mooring rope connecting pier piling to boat bow
  const ropeGeo = track(new THREE.CylinderGeometry(0.025, 0.025, 1.85, 5));
  ropeGeo.rotateZ(Math.PI * 0.42);
  const mooringRope = new THREE.Mesh(ropeGeo, mortarLedgeMat);
  mooringRope.position.set(2.1, 0.15, -15.4);
  mooringRope.rotation.y = 0.48;
  pierGroup.add(mooringRope);

  // 11. Rising Woodsmoke Puffs from the River-Stone Chimney Flue
  const smokeMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xd8dce2,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    })
  );
  const smokeGeo = track(new THREE.IcosahedronGeometry(0.68, 1));
  const smokeBaseX = chimneyX - 0.12;
  const smokePuffs = Array.from({ length: 7 }, (_, idx) => {
    const m = new THREE.Mesh(smokeGeo, smokeMat);
    m.position.set(smokeBaseX, 9.5 + idx * 1.35, 0);
    cabinGroup.add(m);
    return { mesh: m, phase: idx / 7 };
  });

  return {
    update(dt, clock) {
      boatPivot.position.y = -0.58 + Math.sin(clock * 1.7) * 0.055;
      boatPivot.rotation.z = Math.cos(clock * 1.35) * 0.038;
      boatPivot.rotation.x = Math.sin(clock * 1.1) * 0.022;

      // Subtle warm hearth-lantern flicker
      porchLight.intensity = 2.45 + Math.sin(clock * 7.3) * 0.18 + Math.cos(clock * 13.1) * 0.12;

      for (let i = 0; i < smokePuffs.length; i++) {
        const p = smokePuffs[i];
        p.phase = (p.phase + dt * 0.15) % 1;
        const u = p.phase;
        p.mesh.position.set(
          smokeBaseX + u * 2.4 + Math.sin(clock * 0.9 + i) * 0.25 * u,
          9.45 + u * 9.0,
          -u * 1.5
        );
        p.mesh.scale.setScalar(0.5 + u * 1.85);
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
