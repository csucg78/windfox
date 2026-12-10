import * as THREE from 'three';
import {
  CHUNK_SEGMENTS,
  CHUNK_SIZE,
  MAX_CHUNKS_PER_FRAME,
  VIEW_RADIUS,
} from '../core/constants.js';
import { createAerialFogUniforms, patchAerialFogShader } from './aerialFog.js';
import { createAirwolfLair } from './lair.js';
import { createMonumentValleyScenery } from './monuments.js';
import { SUN_DIRECTION, createSunsetSkyDome } from './sky.js';
import { createDesertVehicleTracks } from './tracks.js';
import { createDesertTumbleweeds } from './tumbleweeds.js';
import {
  MV_PALETTE,
  createDesertSurfaceTextures,
  fbm,
  hash2D,
  smoothstep,
} from './worldUtils.js';

export { SUN_DIRECTION };

/**
 * Deterministic X centerline of the desert smuggling canyon road.
 */
export function sampleCanyonCenterX(z) {
  return Math.sin(z * 0.008) * 65 + Math.cos(z * 0.0035) * 40;
}

export function sampleEastCanyonZ(x) {
  return -210 + Math.sin(x * 0.007) * 75 + Math.cos(x * 0.0032) * 45;
}

export function sampleWestCanyonZ(x) {
  return 70 + Math.sin(x * 0.0065) * 80 - Math.cos(x * 0.003) * 50;
}

/**
 * Infinite deterministic Monument Valley / desert canyon heightfield.
 */
export function sampleDesertHeight(x, z) {
  const distFromCenter = Math.hypot(x, z);
  const centerClearance = smoothstep(58, 130, distFromCenter);

  const northDist = Math.abs(x - sampleCanyonCenterX(z));
  const northWall = smoothstep(48, 172, northDist);
  const northFade =
    z < 0 ? 1 - smoothstep(2750, 3400, -z) : 1 - smoothstep(450, 900, distFromCenter);

  const eastFade =
    x > 80 ? smoothstep(80, 220, x) * (1 - smoothstep(2550, 3200, x)) : 0;
  const eastDist = eastFade > 0 ? Math.abs(z - sampleEastCanyonZ(x)) : 9999;
  const eastWall = eastFade > 0 ? smoothstep(44, 156, eastDist) : 1;

  const westFade =
    x < -80 ? smoothstep(80, 220, -x) * (1 - smoothstep(2550, 3200, -x)) : 0;
  const westDist = westFade > 0 ? Math.abs(z - sampleWestCanyonZ(x)) : 9999;
  const westWall = westFade > 0 ? smoothstep(44, 156, westDist) : 1;

  const corridorCut = Math.max(
    (1 - northWall) * northFade,
    (1 - eastWall) * eastFade,
    (1 - westWall) * westFade
  );
  const wallBlend = Math.max(northFade, eastFade, westFade);
  let canyonMask = 1 - corridorCut;
  if (wallBlend < 1) {
    const basinNoise = fbm(x * 0.0018 + 31.7, z * 0.0018 - 19.4, 3);
    const infiniteBasin = smoothstep(0.38, 0.58, basinNoise);
    canyonMask = infiniteBasin + (canyonMask - infiniteBasin) * wallBlend;
  }

  const roadMinDist = Math.min(
    z < 40 && z > -2800 ? northDist : 9999,
    eastFade > 0.5 ? eastDist : 9999,
    westFade > 0.5 ? westDist : 9999
  );
  const roadGrade = smoothstep(14, 34, roadMinDist);

  const floorDunes = (fbm(x * 0.011 + 11.3, z * 0.011 - 4.7, 3) - 0.5) * 6.5;
  const floorTerm =
    floorDunes * 0.32 * smoothstep(52, 95, distFromCenter) * (0.18 + 0.82 * roadGrade);

  if (centerClearance <= 0 || canyonMask <= 0) {
    return floorTerm;
  }

  const mesaRaw = fbm(x * 0.0052 - 3.2, z * 0.0052 + 7.9, 4);
  const mesaMask = smoothstep(0.47, 0.63, mesaRaw);
  const talusCliff =
    mesaMask < 0.35
      ? Math.pow(mesaMask / 0.35, 1.45) * 0.28
      : mesaMask < 0.72
        ? 0.28 + smoothstep(0.35, 0.72, mesaMask) * 0.64
        : 0.92 + ((mesaMask - 0.72) / 0.28) * 0.08;
  const mesaStep = Math.floor(talusCliff * 4.0 + 0.15) / 4.0;
  const mesaHeight = (talusCliff * 0.74 + mesaStep * 0.26) * 94;

  const detail = (fbm(x * 0.035 + 2.1, z * 0.035 + 5.4, 2) - 0.5) * 4.2;

  return floorTerm + centerClearance * canyonMask * (mesaHeight + detail);
}

/**
 * Builds the infinite chunk-streamed Monument Valley desert world,
 * horizon-locked sunset sky dome, Airwolf Lair, 3D monuments, dirt tracks,
 * and desert tumbleweeds.
 */
export function createDesertWorld(scene) {
  const sky = createSunsetSkyDome(scene, 0x9a463d);
  const surfaceTextures = createDesertSurfaceTextures();
  const aerialFogUniforms = createAerialFogUniforms(SUN_DIRECTION);

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: surfaceTextures.sand.map,
    normalMap: surfaceTextures.sand.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 0.92,
    metalness: 0.03,
    flatShading: false,
  });
  terrainMat.customProgramCacheKey = () => 'mv-terrain-triplanar-v2';
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCliffMap = { value: surfaceTextures.cliff.map };
    shader.uniforms.uCliffNormalMap = { value: surfaceTextures.cliff.normalMap };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vMvWorldPos;
varying vec3 vMvWorldNormal;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 mvWp = modelMatrix * vec4( transformed, 1.0 );
vMvWorldPos = mvWp.xyz;
vMvWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uCliffMap;
uniform sampler2D uCliffNormalMap;
varying vec3 vMvWorldPos;
varying vec3 vMvWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec3 mvWN = normalize( vMvWorldNormal );
  float mvCliffBlend = 1.0 - smoothstep( 0.64, 0.80, abs( mvWN.y ) );

  vec2 mvSandMicroUv = vMvWorldPos.xz * 0.028;
  vec2 mvSandMacroUv = mvSandMicroUv * 0.17 + vec2( 0.37, 0.21 );
  vec4 mvSandCol = mix( texture2D( map, mvSandMicroUv ), texture2D( map, mvSandMacroUv ), 0.42 );

  vec2 mvWallXMicro = vec2( vMvWorldPos.z, vMvWorldPos.y ) * 0.030;
  vec2 mvWallZMicro = vec2( vMvWorldPos.x, vMvWorldPos.y ) * 0.030;
  float mvWX = pow( abs( mvWN.x ), 3.0 );
  float mvWZ = pow( abs( mvWN.z ), 3.0 );
  float mvWSum = max( mvWX + mvWZ, 0.0001 );
  mvWX /= mvWSum;
  mvWZ /= mvWSum;

  vec4 mvCliffX = mix(
    texture2D( uCliffMap, mvWallXMicro ),
    texture2D( uCliffMap, mvWallXMicro * 0.17 + vec2( 0.29, 0.13 ) ),
    0.40
  );
  vec4 mvCliffZ = mix(
    texture2D( uCliffMap, mvWallZMicro ),
    texture2D( uCliffMap, mvWallZMicro * 0.17 + vec2( 0.53, 0.19 ) ),
    0.40
  );
  vec4 mvCliffCol = mvCliffX * mvWX + mvCliffZ * mvWZ;

  diffuseColor *= mix( mvSandCol, mvCliffCol, mvCliffBlend );
#endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#if defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 mvNWorld = normalize( vMvWorldNormal );
  float mvNCliffBlend = 1.0 - smoothstep( 0.64, 0.80, abs( mvNWorld.y ) );

  vec2 mvSNMicroUv = vMvWorldPos.xz * 0.028;
  vec3 mvSNMicro = texture2D( normalMap, mvSNMicroUv ).xyz * 2.0 - 1.0;
  vec3 mvSNMacro = texture2D( normalMap, mvSNMicroUv * 0.17 + vec2( 0.37, 0.21 ) ).xyz * 2.0 - 1.0;
  vec2 mvSNXY = ( mvSNMicro.xy * 0.68 + mvSNMacro.xy * 0.32 ) * normalScale;
  vec3 mvSandWorldN = normalize( mvNWorld + vec3( mvSNXY.x, 0.0, mvSNXY.y ) * 0.55 );

  vec2 mvCNXUv = vec2( vMvWorldPos.z, vMvWorldPos.y ) * 0.030;
  vec2 mvCNZUv = vec2( vMvWorldPos.x, vMvWorldPos.y ) * 0.030;
  float mvNWX = pow( abs( mvNWorld.x ), 3.0 );
  float mvNWZ = pow( abs( mvNWorld.z ), 3.0 );
  float mvNWSum = max( mvNWX + mvNWZ, 0.0001 );
  mvNWX /= mvNWSum;
  mvNWZ /= mvNWSum;

  vec3 mvCNX = mix(
    texture2D( uCliffNormalMap, mvCNXUv ).xyz * 2.0 - 1.0,
    texture2D( uCliffNormalMap, mvCNXUv * 0.17 + vec2( 0.29, 0.13 ) ).xyz * 2.0 - 1.0,
    0.34
  );
  vec3 mvCNZ = mix(
    texture2D( uCliffNormalMap, mvCNZUv ).xyz * 2.0 - 1.0,
    texture2D( uCliffNormalMap, mvCNZUv * 0.17 + vec2( 0.53, 0.19 ) ).xyz * 2.0 - 1.0,
    0.34
  );
  vec3 mvCliffWorldNX = normalize( mvNWorld + vec3( 0.0, mvCNX.y, -mvCNX.x * sign( mvNWorld.x + 0.0001 ) ) * normalScale.x * 0.65 );
  vec3 mvCliffWorldNZ = normalize( mvNWorld + vec3( mvCNZ.x * sign( mvNWorld.z + 0.0001 ), mvCNZ.y, 0.0 ) * normalScale.x * 0.65 );
  vec3 mvCliffWorldN = normalize( mvCliffWorldNX * mvNWX + mvCliffWorldNZ * mvNWZ );

  vec3 mvBlendedWorldN = normalize( mix( mvSandWorldN, mvCliffWorldN, mvNCliffBlend ) );
  normal = normalize( ( viewMatrix * vec4( mvBlendedWorldN, 0.0 ) ).xyz );
#endif`
      );

    patchAerialFogShader(shader, aerialFogUniforms, { worldPosVar: 'vMvWorldPos' });
  };

  const scratch = new THREE.Color();

  const terrainRoot = new THREE.Group();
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

    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.matrixAutoUpdate = false;
    terrainRoot.add(mesh);
    allChunkMeshes.push(mesh);
    return mesh;
  }

  function populateChunk(mesh, cx, cz) {
    const offsetX = cx * CHUNK_SIZE;
    const offsetZ = cz * CHUNK_SIZE;
    mesh.position.set(offsetX, 0, offsetZ);
    mesh.updateMatrix();

    const pos = mesh.geometry.attributes.position;
    const col = mesh.geometry.attributes.color;
    const colors = col.array;

    for (let i = 0; i < pos.count; i++) {
      const wx = offsetX + pos.getX(i);
      const wz = offsetZ + pos.getZ(i);
      const y = sampleDesertHeight(wx, wz);
      const distFromLair = Math.hypot(wx, wz);
      const lairSink = (1 - smoothstep(52, 68, distFromLair)) * 2.2;
      pos.setY(i, y - lairSink);

      if (y < 6) {
        const scrubPatch = smoothstep(0.38, 0.72, fbm(wx * 0.0095 + 7.4, wz * 0.0095 - 5.1, 2));
        scratch.copy(MV_PALETTE.SAND).lerp(MV_PALETTE.SCRUB, scrubPatch * 0.62);
        scratch.lerp(MV_PALETTE.TALUS, smoothstep(1.2, 6, y));
      } else if (y < 26) {
        const t = smoothstep(6, 26, y);
        scratch.copy(MV_PALETTE.TALUS).lerp(MV_PALETTE.CLIFF_RED, t * 0.75);
        const strata = Math.sin(y * 0.42) * 0.5 + 0.5;
        scratch.lerp(MV_PALETTE.CLIFF_DARK, (1 - strata) * 0.28);
      } else if (y < 76) {
        const strataA = Math.sin(y * 0.34 + 1.2) * 0.5 + 0.5;
        const strataB = Math.sin(y * 0.85 - 0.6) * 0.5 + 0.5;
        const strata = strataA * 0.65 + strataB * 0.35;
        scratch.copy(MV_PALETTE.CLIFF_RED);
        if (strata > 0.6) {
          scratch.lerp(MV_PALETTE.CLIFF_BUFF, (strata - 0.6) * 1.4);
        } else if (strata < 0.35) {
          scratch.lerp(MV_PALETTE.CLIFF_DARK, (0.35 - strata) * 1.65);
        }
        scratch.lerp(MV_PALETTE.CAPROCK, smoothstep(62, 76, y) * 0.6);
      } else {
        scratch.copy(MV_PALETTE.CAPROCK);
      }

      const tint = (hash2D(Math.round(wx), Math.round(wz)) - 0.5) * 0.06;
      colors[i * 3] = Math.min(1, Math.max(0, scratch.r + tint));
      colors[i * 3 + 1] = Math.min(1, Math.max(0, scratch.g + tint * 0.7));
      colors[i * 3 + 2] = Math.min(1, Math.max(0, scratch.b + tint * 0.5));
    }

    pos.needsUpdate = true;
    col.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
  }

  function updateChunks(playerX, playerZ, immediate = false) {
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
        pendingQueue.sort((a, b) => a.distSq - b.distSq);
      }
    }

    if (!immediate && pendingQueue.length > 0) {
      const budget = Math.min(MAX_CHUNKS_PER_FRAME, pendingQueue.length);
      for (let i = 0; i < budget; i++) {
        const next = pendingQueue.shift();
        pendingKeys.delete(next.key);
        const mesh = acquireChunkMesh();
        populateChunk(mesh, next.cx, next.cz);
        activeChunks.set(next.key, { cx: next.cx, cz: next.cz, mesh });
      }
    }
  }

  updateChunks(0, 0, true);
  const lair = createAirwolfLair(scene, sampleDesertHeight, surfaceTextures, aerialFogUniforms);
  const monuments = createMonumentValleyScenery(
    scene,
    sampleDesertHeight,
    sampleCanyonCenterX,
    sampleEastCanyonZ,
    sampleWestCanyonZ,
    surfaceTextures,
    aerialFogUniforms
  );

  function getGroundHeight(x, z) {
    const baseH = sampleDesertHeight(x, z);
    const monH = monuments.sampleHeight(x, z);
    return monH > baseH ? monH : baseH;
  }

  const tracks = createDesertVehicleTracks(
    scene,
    sampleDesertHeight,
    sampleCanyonCenterX,
    sampleEastCanyonZ,
    sampleWestCanyonZ,
    aerialFogUniforms
  );
  // Pass composite getGroundHeight so tumbleweeds deflect off 3D monuments as well as mesas
  const tumbleweeds = createDesertTumbleweeds(scene, getGroundHeight);

  return {
    lair,
    aerialFogUniforms,
    setAerialFogMix(mix) {
      aerialFogUniforms.uAerialMix.value = Math.max(0, Math.min(1, mix));
    },
    getGroundHeight,
    update(dt, playerPos) {
      sky.update(dt, playerPos);
      updateChunks(playerPos.x, playerPos.z, false);
      tumbleweeds.update(dt, playerPos);
    },
    dispose() {
      sky.dispose();
      lair.dispose();
      monuments.dispose();
      tracks.dispose();
      tumbleweeds.dispose();
      scene.remove(terrainRoot);
      for (let i = 0; i < allChunkMeshes.length; i++) {
        allChunkMeshes[i].geometry.dispose();
      }
      terrainMat.dispose();
      surfaceTextures.dispose();
      activeChunks.clear();
      chunkPool.length = 0;
      pendingQueue.length = 0;
      pendingKeys.clear();
    },
  };
}
