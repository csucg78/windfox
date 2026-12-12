import * as THREE from 'three';
import { CHUNK_SIZE } from '../core/constants.js';
import { createAerialFogUniforms } from './aerialFog.js';
import { createChunkStreamer } from './chunkStreamer.js';
import { buildHawkeCabinAndDock } from './hawkeCabin.js';
import { buildLakeDetails } from './lakeDetails.js';
import { buildScenicLakeRoad, getAlpineTerrainTextures } from './lake/lakeRoad.js';
import {
  CLEARING_X,
  CLEARING_Z,
  LAKE_CX,
  LAKE_CZ,
  LAKE_ROAD_LEN,
  WATER_LEVEL,
  distToLakeRoad,
  getRoadOutwardNormal,
  sampleLakeHeight,
  sampleLakeMeshHeight,
  sampleLakeRoadXZ,
} from './lake/lakeTerrainMath.js';
import { createLakeWaterSurface } from './lake/lakeWater.js';
import { buildAlpinePineForest } from './pineForest.js';
import { SUN_DIRECTION, createSunsetSkyDome } from './sky.js';
import { patchTriplanarTerrainMaterial } from './terrainShader.js';
import { fbm, hash2D, smoothstep } from './worldUtils.js';

export {
  LAKE_ROAD_LEN,
  WATER_LEVEL,
  distToLakeRoad,
  getRoadOutwardNormal,
  sampleLakeHeight,
  sampleLakeMeshHeight,
  sampleLakeRoadXZ,
};

const LAKE_PALETTE = {
  LAKEBED: new THREE.Color(0x203234),
  SHORE: new THREE.Color(0x766c58),
  MEADOW: new THREE.Color(0x4b6a37),
  PINE_FLOOR: new THREE.Color(0x2c4225),
  GRANITE: new THREE.Color(0x6e716d),
  GRANITE_PEAK: new THREE.Color(0xa6a8a2),
  FROST_CREST: new THREE.Color(0xc2c7cb),
};

/**
 * Creates the Lake Hemet / San Jacinto alpine pine forest world inspired by
 * Stringfellow Hawke's lakeside cabin filming area in Airwolf.
 */
export function createLakeWorld(scene) {
  const sky = createSunsetSkyDome(scene, 0x7e8ea0, { alpine: true });
  const aerialFogUniforms = createAerialFogUniforms(SUN_DIRECTION);
  const terrainTextures = getAlpineTerrainTextures();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: terrainTextures.floor.map,
    normalMap: terrainTextures.floor.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.92,
    metalness: 0.03,
    flatShading: false,
  });
  patchTriplanarTerrainMaterial(terrainMat, {
    cliffMap: terrainTextures.rock.map,
    cliffNormalMap: terrainTextures.rock.normalMap,
    aerialFogUniforms,
    cacheKey: 'lake-terrain-triplanar-v3',
    floorUvScale: 0.034,
    cliffUvScale: 0.032,
    cliffBlendMin: 0.68,
    cliffBlendMax: 0.85,
    floorMacroOffset: [0.41, 0.19],
    cliffXMacroOffset: [0.27, 0.15],
    cliffZMacroOffset: [0.51, 0.23],
    wetShoreline: true,
  });

  const scratch = new THREE.Color();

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
      const y = sampleLakeMeshHeight(wx, wz);
      pos.setY(i, y);

      if (y < 0.15) {
        scratch.copy(LAKE_PALETTE.LAKEBED).lerp(LAKE_PALETTE.SHORE, smoothstep(-3.0, 0.15, y));
      } else if (y < 2.2) {
        scratch.copy(LAKE_PALETTE.SHORE).lerp(LAKE_PALETTE.MEADOW, smoothstep(0.4, 2.2, y));
      } else if (y < 16) {
        const forestMix = smoothstep(2.2, 16, y);
        const groveShade = smoothstep(0.32, 0.72, fbm(wx * 0.0075 + 4.2, wz * 0.0075 - 9.1, 2));
        scratch
          .copy(LAKE_PALETTE.MEADOW)
          .lerp(LAKE_PALETTE.PINE_FLOOR, Math.min(1, forestMix * 0.65 + groveShade * 0.32));
      } else if (y < 52) {
        const graniteMix = smoothstep(20, 52, y);
        scratch.copy(LAKE_PALETTE.PINE_FLOOR).lerp(LAKE_PALETTE.GRANITE, graniteMix * 0.7);
      } else if (y < 145) {
        const peakMix = smoothstep(52, 145, y);
        scratch.copy(LAKE_PALETTE.GRANITE).lerp(LAKE_PALETTE.GRANITE_PEAK, peakMix * 0.85);
      } else {
        const frostMix = smoothstep(145, 225, y);
        scratch.copy(LAKE_PALETTE.GRANITE_PEAK).lerp(LAKE_PALETTE.FROST_CREST, frostMix * 0.75);
      }

      const tint = (hash2D(Math.round(wx), Math.round(wz)) - 0.5) * 0.06;
      colors[i * 3] = Math.min(1, Math.max(0, scratch.r + tint));
      colors[i * 3 + 1] = Math.min(1, Math.max(0, scratch.g + tint * 0.9));
      colors[i * 3 + 2] = Math.min(1, Math.max(0, scratch.b + tint * 0.8));
    }

    pos.needsUpdate = true;
    col.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
  }

  const chunks = createChunkStreamer({
    scene,
    name: 'Lake_Alpine_Terrain',
    material: terrainMat,
    populateChunk,
    receiveShadow: false,
  });

  chunks.update(0, 0, true);

  const water = createLakeWaterSurface(scene, SUN_DIRECTION, new THREE.Color(0x7e8ea0));
  const cabin = buildHawkeCabinAndDock(scene, aerialFogUniforms, {
    sampleLakeHeight,
    lakeCenterX: LAKE_CX,
    lakeCenterZ: LAKE_CZ,
  });
  const road = buildScenicLakeRoad(scene, aerialFogUniforms);
  const forest = buildAlpinePineForest(scene, aerialFogUniforms, {
    sampleLakeMeshHeight,
    distToLakeRoad,
    lakeCenterX: LAKE_CX,
    lakeCenterZ: LAKE_CZ,
    clearingX: CLEARING_X,
    clearingZ: CLEARING_Z,
    cabinX: -26,
    cabinZ: -18,
  });
  const details = buildLakeDetails(scene, aerialFogUniforms, {
    sampleLakeMeshHeight,
    sampleLakeRoadXZ,
    lakeRoadLen: LAKE_ROAD_LEN,
    lakeCenterX: LAKE_CX,
    lakeCenterZ: LAKE_CZ,
    cabinX: -26,
    cabinZ: -18,
    clearingX: CLEARING_X,
    clearingZ: CLEARING_Z,
  });

  const spawnGroundY = sampleLakeHeight(CLEARING_X, CLEARING_Z);
  let worldClock = 0;

  function isWaterAt(x, z) {
    return sampleLakeMeshHeight(x, z) < WATER_LEVEL - 0.12;
  }

  function checkCollision(x, y, z, radius, outHit) {
    if (cabin.checkCollision(x, y, z, radius, outHit)) return true;
    if (forest.checkCollision(x, y, z, radius, outHit)) return true;
    return false;
  }

  return {
    mapId: 'lake',
    isNight: false,
    setSlasMix() {},
    lair: {
      loaded: true,
      centerX: 0,
      centerZ: 0,
      rimY: -100,
      outerRadius: 0,
      getInnerRadius: () => 999,
      setLightingBlend() {},
      dispose() {},
    },
    lighting: {
      hemiSky: 0xbad6f5,
      hemiGround: 0x303b25,
      fogColor: 0x7e8ea0,
      fogDensity: 0.00084,
      sunIntensity: 2.85,
      rimIntensity: 0.92,
    },
    spawn: {
      position: [CLEARING_X, spawnGroundY + 1.35, CLEARING_Z],
      yaw: 0.25,
      inLair: false,
      hasExitedLair: true,
    },
    intro: {
      target: [-40, 12, -55],
      radiusStart: 195,
      radiusEnd: 145,
      heightStart: 76,
      heightEnd: 54,
    },
    aerialFogUniforms,
    setAerialFogMix(mix) {
      aerialFogUniforms.uAerialMix.value = Math.max(0, Math.min(1, mix));
    },
    getGroundHeight: sampleLakeHeight,
    waterLevel: WATER_LEVEL,
    isWaterAt,
    checkCollision,
    update(dt, playerPos) {
      worldClock += dt;
      sky.update(dt, playerPos);
      water.update(worldClock, scene.fog);
      cabin.update(dt, worldClock);
      details.update(dt, worldClock);
      chunks.update(playerPos.x, playerPos.z, false);
    },
    dispose() {
      sky.dispose();
      cabin.dispose();
      road.dispose();
      forest.dispose();
      details.dispose();
      water.dispose();
      chunks.dispose();
      terrainMat.dispose();
    },
  };
}
