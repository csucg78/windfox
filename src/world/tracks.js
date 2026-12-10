import * as THREE from 'three';
import { CELL_SIZE, LANE_OFFSET_LEFT, LANE_OFFSET_RIGHT } from '../core/constants.js';
import { disposeObject3D } from '../core/assets.js';
import { applyAerialPerspectiveFog } from './aerialFog.js';
import { createSeededRandom, hash2D, tileNoise } from './worldUtils.js';

const TRACK_WIDTH = 24;
const CROSS_SEGMENTS = 10; // Fine cross-section conforming to terrain grid triangles
const STEP_LENGTH = 6;
const TRACK_LIFT = 0.14;

/**
 * Evaluates the exact rendered terrain mesh height at (x, z) by barycentrically
 * interpolating the CELL_SIZE x CELL_SIZE PlaneGeometry triangle containing (x, z).
 */
function sampleRenderedTerrainHeight(x, z, sampleHeight) {
  const gx = Math.floor(x / CELL_SIZE);
  const gz = Math.floor(z / CELL_SIZE);
  const x0 = gx * CELL_SIZE;
  const z0 = gz * CELL_SIZE;
  const x1 = x0 + CELL_SIZE;
  const z1 = z0 + CELL_SIZE;

  const fx = (x - x0) / CELL_SIZE;
  const fz = (z - z0) / CELL_SIZE;

  const h01 = sampleHeight(x0, z1);
  const h10 = sampleHeight(x1, z0);

  if (fx + fz <= 1) {
    const h00 = sampleHeight(x0, z0);
    return h00 + fx * (h10 - h00) + fz * (h01 - h00);
  }
  const h11 = sampleHeight(x1, z1);
  return h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
}

function createRoughTrackTexture() {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  // Axle half-width ~1.15m around LANE_OFFSET_LEFT and LANE_OFFSET_RIGHT
  const rutCenters = [
    LANE_OFFSET_LEFT - 1.15,
    LANE_OFFSET_LEFT + 1.15,
    LANE_OFFSET_RIGHT - 1.15,
    LANE_OFFSET_RIGHT + 1.15,
  ];

  for (let py = 0; py < h; py++) {
    const v = py / h;
    const meanderA =
      Math.sin(v * Math.PI * 2) * 0.34 + Math.sin(v * Math.PI * 4 + 1.1) * 0.16;
    const meanderB =
      Math.sin(v * Math.PI * 2 + 2.3) * 0.32 + Math.cos(v * Math.PI * 4 - 0.7) * 0.15;
    const washboard = Math.sin(v * Math.PI * 2 * 26) * 0.5 + 0.5;

    for (let px = 0; px < w; px++) {
      const u = px / w;
      const meters = (u - 0.5) * TRACK_WIDTH;

      const nCoarse = tileNoise(u, v, 8, 8);
      const nMid = tileNoise(u, v, 24, 24);
      const nFine = tileNoise(u, v, 64, 64);
      const grain = hash2D(px + 17, py + 53);
      const sandDrift = tileNoise(u + v * 0.25, v, 6, 4);

      let rut = 0;
      let shoulder = 0;
      for (let r = 0; r < rutCenters.length; r++) {
        const shift = r < 2 ? meanderA : meanderB;
        const d = Math.abs(meters - (rutCenters[r] + shift));
        const core = Math.exp(-(d * d) / (2 * 0.42 * 0.42));
        const ridge = Math.exp(-((d - 0.78) * (d - 0.78)) / (2 * 0.32 * 0.32));
        rut = Math.max(rut, core);
        shoulder = Math.max(shoulder, ridge);
      }

      const distLaneL = Math.abs(meters - (LANE_OFFSET_LEFT + meanderA));
      const distLaneR = Math.abs(meters - (LANE_OFFSET_RIGHT + meanderB));
      const laneBedL = Math.exp(-(distLaneL * distLaneL) / (2 * 2.55 * 2.55));
      const laneBedR = Math.exp(-(distLaneR * distLaneR) / (2 * 2.55 * 2.55));
      const laneBed = Math.max(laneBedL, laneBedR);

      const centerMask = Math.exp(-(meters * meters) / (2 * 7.8 * 7.8)) * 0.34;
      const edgeNoise = (nCoarse - 0.5) * 2.8 + (nMid - 0.5) * 1.1;
      const outerEdge =
        1 - THREE.MathUtils.smoothstep(Math.abs(meters) + edgeNoise, 8.8, 11.4);

      let alpha = Math.max(laneBed * 0.86, centerMask, rut * 0.96);
      alpha *= outerEdge;
      const driftCut = THREE.MathUtils.smoothstep(sandDrift, 0.62, 0.92) * 0.48;
      alpha = THREE.MathUtils.clamp(alpha * (1 - driftCut) + rut * 0.28 * outerEdge, 0, 0.95);

      let cr = 148;
      let cg = 88;
      let cb = 48;

      const bermBoost = shoulder * (1 - rut) * 0.55;
      cr += bermBoost * 46;
      cg += bermBoost * 34;
      cb += bermBoost * 20;

      const rutDark = rut * (0.58 + washboard * 0.14 + (nMid - 0.5) * 0.12);
      cr *= 1 - rutDark * 0.56;
      cg *= 1 - rutDark * 0.60;
      cb *= 1 - rutDark * 0.62;

      const speck = (nFine - 0.5) * 24 + (grain - 0.5) * 18;
      cr = THREE.MathUtils.clamp(cr + speck, 28, 225);
      cg = THREE.MathUtils.clamp(cg + speck * 0.8, 18, 175);
      cb = THREE.MathUtils.clamp(cb + speck * 0.6, 12, 125);

      const idx = (py * w + px) * 4;
      data[idx] = cr;
      data[idx + 1] = cg;
      data[idx + 2] = cb;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);

  const rand = createSeededRandom(19840415);
  ctx.fillStyle = 'rgba(54, 27, 14, 0.28)';
  for (let i = 0; i < 420; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const rw = 1 + rand() * 3.5;
    const rh = 1 + rand() * 2.5;
    ctx.fillRect(x, y, rw, rh);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function buildRouteRibbonGeometry(route, sampleHeight) {
  const dir = route.end >= route.start ? 1 : -1;
  const totalLen = Math.abs(route.end - route.start);
  const steps = Math.ceil(totalLen / STEP_LENGTH);
  const cols = CROSS_SEGMENTS + 1;

  const vertCount = (steps + 1) * cols;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const fades = new Float32Array(vertCount);
  const indices = [];

  let vAccum = 0;
  let prevCx = 0;
  let prevCz = 0;

  for (let s = 0; s <= steps; s++) {
    const p = route.start + dir * Math.min(totalLen, s * STEP_LENGTH);
    const pNext = p + dir * 4;

    const c0 = route.sampleCenter(p);
    const c1 = route.sampleCenter(pNext);

    if (s > 0) {
      vAccum += Math.hypot(c0.x - prevCx, c0.z - prevCz);
    }
    prevCx = c0.x;
    prevCz = c0.z;

    const rightX = route.axis === 'z' ? 1 : 0;
    const rightZ = route.axis === 'z' ? 0 : 1;

    const distFromStart = s * STEP_LENGTH;
    const distFromEnd = totalLen - distFromStart;
    const endFade =
      THREE.MathUtils.smoothstep(distFromStart, 0, 55) *
      THREE.MathUtils.smoothstep(distFromEnd, 0, 70);

    const vCoord = vAccum / 32;

    for (let c = 0; c <= CROSS_SEGMENTS; c++) {
      const u = c / CROSS_SEGMENTS;
      const offset = (u - 0.5) * TRACK_WIDTH;
      const wx = c0.x + rightX * offset;
      const wz = c0.z + rightZ * offset;
      const wy = sampleRenderedTerrainHeight(wx, wz, sampleHeight) + TRACK_LIFT;

      const vi = s * cols + c;
      positions[vi * 3] = wx;
      positions[vi * 3 + 1] = wy;
      positions[vi * 3 + 2] = wz;

      const eps = 2.0;
      const hx = sampleHeight(wx + eps, wz) - sampleHeight(wx - eps, wz);
      const hz = sampleHeight(wx, wz + eps) - sampleHeight(wx, wz - eps);
      const nx = -hx;
      const ny = 2 * eps;
      const nz = -hz;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      normals[vi * 3] = nx / nLen;
      normals[vi * 3 + 1] = ny / nLen;
      normals[vi * 3 + 2] = nz / nLen;

      uvs[vi * 2] = u;
      uvs[vi * 2 + 1] = vCoord;
      fades[vi] = endFade;
    }

    if (s < steps) {
      const flipWinding = (c1.x - c0.x) * rightZ - (c1.z - c0.z) * rightX < 0;
      for (let c = 0; c < CROSS_SEGMENTS; c++) {
        const i00 = s * cols + c;
        const i01 = i00 + 1;
        const i10 = (s + 1) * cols + c;
        const i11 = i10 + 1;
        if (flipWinding) {
          indices.push(i00, i10, i01, i01, i10, i11);
        } else {
          indices.push(i00, i01, i10, i01, i11, i10);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aTrackFade', new THREE.BufferAttribute(fades, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Creates rough, rutted desert convoy tracks following the canyon smuggling routes.
 */
export function createDesertVehicleTracks(
  scene,
  sampleHeight,
  sampleCanyonCenterX,
  sampleEastCanyonZ,
  sampleWestCanyonZ,
  aerialFogUniforms = null
) {
  const trackGroup = new THREE.Group();
  scene.add(trackGroup);

  const trackTex = createRoughTrackTexture();
  const trackMat = new THREE.MeshStandardMaterial({
    map: trackTex,
    transparent: true,
    opacity: 0.92,
    roughness: 0.96,
    metalness: 0.01,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
  });

  trackMat.customProgramCacheKey = () => 'mv-tracks-fade-v1';
  trackMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aTrackFade;\nvarying float vTrackFade;'
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTrackFade = aTrackFade;');

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTrackFade;')
      .replace(
        '#include <map_fragment>',
        '#include <map_fragment>\ndiffuseColor.a *= vTrackFade;'
      );
  };
  if (aerialFogUniforms) {
    applyAerialPerspectiveFog(trackMat, aerialFogUniforms);
  }

  const routes = [
    {
      id: 'ALPHA',
      axis: 'z',
      start: -185,
      end: -2680,
      sampleCenter: (z) => ({ x: sampleCanyonCenterX(z), z }),
    },
    {
      id: 'BRAVO',
      axis: 'x',
      start: 195,
      end: 2270,
      sampleCenter: (x) => ({ x, z: sampleEastCanyonZ(x) }),
    },
    {
      id: 'GAMMA',
      axis: 'x',
      start: -195,
      end: -2270,
      sampleCenter: (x) => ({ x, z: sampleWestCanyonZ(x) }),
    },
  ];

  for (const route of routes) {
    const geo = buildRouteRibbonGeometry(route, sampleHeight);
    const mesh = new THREE.Mesh(geo, trackMat);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.renderOrder = 1;
    trackGroup.add(mesh);
  }

  trackGroup.matrixAutoUpdate = false;
  trackGroup.updateMatrix();

  return {
    group: trackGroup,
    dispose() {
      scene.remove(trackGroup);
      disposeObject3D(trackGroup, {
        disposeGeometries: true,
        disposeMaterials: true,
        disposeTextures: true,
      });
    },
  };
}
