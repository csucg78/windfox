import * as THREE from 'three';
import { applyAerialPerspectiveFog } from '../aerialFog.js';
import { buildNormalMapFromHeightfield, hash2D, smoothstep, tileNoise } from '../worldUtils.js';
import { LAKE_ROAD_LEN, sampleLakeMeshHeight, sampleLakeRoadXZ } from './lakeTerrainMath.js';

let _cachedRoadAsphaltMap = null;
let _cachedAlpineTerrainTextures = null;

function getRoadAsphaltTexture() {
  if (_cachedRoadAsphaltMap) return _cachedRoadAsphaltMap;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const idx = (py * size + px) * 4;
      const n = hash2D(px >> 1, py >> 1);
      const tone = n > 0.72 ? 46 + Math.floor(hash2D(px, py) * 28) : 58;
      d[idx] = tone;
      d[idx + 1] = tone + 1;
      d[idx + 2] = tone + 3;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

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

  ctx.fillStyle = 'rgba(218, 222, 214, 0.45)';
  ctx.fillRect(28, 0, 3, size);
  ctx.fillRect(size - 31, 0, 3, size);

  ctx.fillStyle = 'rgba(224, 178, 62, 0.85)';
  for (let y = 14; y < size; y += 64) {
    ctx.fillRect(size * 0.5 - 2.5, y, 5, 34);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  _cachedRoadAsphaltMap = map;
  return map;
}

export function getAlpineTerrainTextures() {
  if (_cachedAlpineTerrainTextures) return _cachedAlpineTerrainTextures;
  const size = 256;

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

  _cachedAlpineTerrainTextures = {
    floor: { map: floorMap, normalMap: floorNormalMap },
    rock: { map: rockMap, normalMap: rockNormalMap },
  };
  return _cachedAlpineTerrainTextures;
}

export function buildScenicLakeRoad(scene, aerialFogUniforms) {
  const roadTex = getRoadAsphaltTexture();
  const roadMat = applyAerialPerspectiveFog(
    new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: 0.92,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    aerialFogUniforms
  );

  const segments = 256;
  const halfW = 5.6;
  const positions = new Float32Array((segments + 1) * 2 * 3);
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
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const roadMesh = new THREE.Mesh(geo, roadMat);
  roadMesh.name = 'Lake_Shoreline_Road';
  roadMesh.matrixAutoUpdate = false;
  roadMesh.updateMatrix();
  scene.add(roadMesh);

  return {
    dispose() {
      scene.remove(roadMesh);
      geo.dispose();
      roadMat.dispose();
    },
  };
}
