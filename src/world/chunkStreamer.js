import * as THREE from 'three';
import {
  CHUNK_SEGMENTS,
  CHUNK_SIZE,
  MAX_CHUNKS_PER_FRAME,
  VIEW_RADIUS,
} from '../core/constants.js';

/**
 * Pooled, budget-limited terrain chunk streamer shared across all landscapes.
 * Manages chunk mesh pooling, eviction outside VIEW_RADIUS, and nearest-first generation.
 */
export function createChunkStreamer({
  scene,
  name = 'Terrain_Chunks',
  material,
  populateChunk,
  receiveShadow = false,
}) {
  const terrainRoot = new THREE.Group();
  terrainRoot.name = name;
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

    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = Boolean(receiveShadow);
    mesh.matrixAutoUpdate = false;
    terrainRoot.add(mesh);
    allChunkMeshes.push(mesh);
    return mesh;
  }

  function update(playerX, playerZ, immediate = false) {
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
        for (let i = 0; i < pendingQueue.length; i++) {
          const item = pendingQueue[i];
          const ddx = item.cx - pcx;
          const ddz = item.cz - pcz;
          item.distSq = ddx * ddx + ddz * ddz;
        }
        // Sort descending so nearest chunk sits at tail for O(1) pop()
        pendingQueue.sort((a, b) => b.distSq - a.distSq);
      }
    }

    if (!immediate && pendingQueue.length > 0) {
      const budget = Math.min(MAX_CHUNKS_PER_FRAME, pendingQueue.length);
      for (let i = 0; i < budget; i++) {
        const next = pendingQueue.pop();
        pendingKeys.delete(next.key);
        const mesh = acquireChunkMesh();
        populateChunk(mesh, next.cx, next.cz);
        activeChunks.set(next.key, { cx: next.cx, cz: next.cz, mesh });
      }
    }
  }

  function dispose() {
    scene.remove(terrainRoot);
    for (let i = 0; i < allChunkMeshes.length; i++) {
      allChunkMeshes[i].geometry.dispose();
    }
    allChunkMeshes.length = 0;
    activeChunks.clear();
    chunkPool.length = 0;
    pendingQueue.length = 0;
    pendingKeys.clear();
  }

  return {
    root: terrainRoot,
    update,
    dispose,
  };
}
