import * as THREE from 'three';
import { createRadialShadowTexture } from '../../core/assets.js';

let _cachedVehicleShadowTex = null;

/**
 * Shared soft radial contact shadow mesh for ground vehicles (trucks, Land Rover, pickup).
 */
export function createGroundContactShadow(width, length, opacity = 0.65) {
  if (!_cachedVehicleShadowTex) {
    _cachedVehicleShadowTex = createRadialShadowTexture({
      size: 64,
      innerRadius: 4,
      outerRadius: 30,
      stops: [
        [0, 'rgba(0, 0, 0, 0.85)'],
        [0.6, 'rgba(0, 0, 0, 0.42)'],
        [1, 'rgba(0, 0, 0, 0)'],
      ],
    });
  }
  const geo = new THREE.PlaneGeometry(width, length);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: _cachedVehicleShadowTex,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.08;
  return { mesh, geo, mat };
}

/**
 * Computes terrain pitch & roll angles along a vehicle's heading `yaw`
 * by sampling `getGroundHeight` at front/rear and left/right wheelbases.
 */
export function computeTerrainTilt(x, z, yaw, getGroundHeight, halfLen = 2.6, halfWidth = 1.2) {
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const fwdY = getGroundHeight(x + sinY * halfLen, z + cosY * halfLen);
  const backY = getGroundHeight(x - sinY * halfLen, z - cosY * halfLen);
  const rightY = getGroundHeight(x + cosY * halfWidth, z - sinY * halfWidth);
  const leftY = getGroundHeight(x - cosY * halfWidth, z + sinY * halfWidth);
  return {
    pitch: -Math.atan2(fwdY - backY, halfLen * 2),
    roll: Math.atan2(rightY - leftY, halfWidth * 2),
  };
}

/**
 * Chars a cached list of `{ mat, origColor, origEmissive }` material records
 * to blackened wreckage colors, or restores their original paint.
 */
export function charMaterialRecords(records, charHex = 0x161414) {
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.mat.color) rec.mat.color.setHex(charHex);
    if (rec.mat.emissive) rec.mat.emissive.setHex(0x000000);
  }
}

export function restoreMaterialRecords(records) {
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.mat.color && rec.origColor) rec.mat.color.copy(rec.origColor);
    if (rec.mat.emissive && rec.origEmissive) rec.mat.emissive.copy(rec.origEmissive);
  }
}
