import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const sharedGltfLoader = new GLTFLoader();
const gltfCache = new Map();

/**
 * Loads a GLB/GLTF asset once and caches the parsed GLTF promise so multiple
 * consumers (e.g., MenuShowcase and the player helicopter) avoid duplicate
 * network fetches and GLB parses.
 *
 * Callers that mutate materials or reparent nodes should clone `gltf.scene`
 * via `gltf.scene.clone(true)` (and clone materials if mutating them).
 */
export function loadGltfCached(url) {
  let promise = gltfCache.get(url);
  if (!promise) {
    promise = new Promise((resolve, reject) => {
      sharedGltfLoader.load(
        url,
        (gltf) => resolve(gltf),
        undefined,
        (err) => {
          gltfCache.delete(url);
          reject(err);
        }
      );
    });
    gltfCache.set(url, promise);
  }
  return promise;
}

/**
 * Clones a cached GLTF scene graph with independent material instances so
 * callers can safely tint, char, fade, or swap materials without corrupting
 * the cached template or another scene's meshes.
 */
export function cloneGltfSceneWithMaterials(sourceScene) {
  const cloned = sourceScene.clone(true);
  cloned.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => (m && typeof m.clone === 'function' ? m.clone() : m));
    } else if (typeof obj.material.clone === 'function') {
      obj.material = obj.material.clone();
    }
  });
  return cloned;
}

/**
 * Creates a soft radial-gradient ground contact shadow CanvasTexture.
 */
export function createRadialShadowTexture({
  size = 128,
  innerRadius = 14,
  outerRadius = 60,
  stops = [
    [0, 'rgba(10, 7, 5, 0.72)'],
    [0.6, 'rgba(10, 7, 5, 0.42)'],
    [1, 'rgba(10, 7, 5, 0.0)'],
  ],
  scaleX = 1,
  scaleY = 1,
} = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const half = size * 0.5;
  ctx.save();
  if (scaleX !== 1 || scaleY !== 1) {
    ctx.translate(half, half);
    ctx.scale(scaleX, scaleY);
    ctx.translate(-half, -half);
  }
  const grad = ctx.createRadialGradient(half, half, innerRadius, half, half, outerRadius);
  for (let i = 0; i < stops.length; i++) {
    grad.addColorStop(stops[i][0], stops[i][1]);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
  return new THREE.CanvasTexture(canvas);
}

/**
 * Disposes a Three.js material and optionally its attached textures.
 */
export function disposeMaterial(mat, { disposeTextures = false } = {}) {
  if (!mat) return;
  if (Array.isArray(mat)) {
    for (let i = 0; i < mat.length; i++) {
      disposeMaterial(mat[i], { disposeTextures });
    }
    return;
  }
  if (disposeTextures) {
    const texKeys = [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'emissiveMap',
      'aoMap',
      'alphaMap',
      'bumpMap',
    ];
    for (let i = 0; i < texKeys.length; i++) {
      const tex = mat[texKeys[i]];
      if (tex && typeof tex.dispose === 'function') {
        tex.dispose();
      }
    }
  }
  if (typeof mat.dispose === 'function') {
    mat.dispose();
  }
}

/**
 * Recursively disposes geometries and materials inside an Object3D subtree.
 * Set `disposeGeometries: false` when the geometries are shared with a cached GLTF.
 */
export function disposeObject3D(
  root,
  { disposeGeometries = true, disposeMaterials = true, disposeTextures = false } = {}
) {
  if (!root) return;
  const seenGeo = new Set();
  const seenMat = new Set();
  root.traverse((obj) => {
    if (disposeGeometries && obj.geometry && !seenGeo.has(obj.geometry)) {
      seenGeo.add(obj.geometry);
      obj.geometry.dispose();
    }
    if (disposeMaterials && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (m && !seenMat.has(m)) {
          seenMat.add(m);
          disposeMaterial(m, { disposeTextures });
        }
      }
    }
  });
}
