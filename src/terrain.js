import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const CHUNK_SIZE = 320;
const CHUNK_SEGMENTS = 32;
const VIEW_RADIUS = 4; // 9x9 grid = 2880m x 2880m around player
const MAX_CHUNKS_PER_FRAME = 2;

function hash2D(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;

  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x, z, octaves = 4) {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;

  for (let i = 0; i < octaves; i++) {
    value += amplitude * valueNoise(x * frequency, z * frequency);
    frequency *= 2.04;
    amplitude *= 0.5;
  }

  return value;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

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
 * Keeps an open central valley around (0, 0) for the Lair helipad and
 * carves North, East, and West smuggling canyon corridors through red-rock mesas.
 */
export function sampleDesertHeight(x, z) {
  const distFromCenter = Math.hypot(x, z);
  const centerClearance = smoothstep(58, 130, distFromCenter);

  // North, East, and West smuggling canyon corridors
  const northWall = smoothstep(42, 165, Math.abs(x - sampleCanyonCenterX(z)));
  const northFade =
    z < 0 ? 1 - smoothstep(1800, 2600, -z) : 1 - smoothstep(450, 900, distFromCenter);

  const eastWall = smoothstep(38, 150, Math.abs(z - sampleEastCanyonZ(x)));
  const eastFade =
    x > 80 ? smoothstep(80, 220, x) * (1 - smoothstep(1900, 2600, x)) : 0;

  const westWall = smoothstep(38, 150, Math.abs(z - sampleWestCanyonZ(x)));
  const westFade =
    x < -80 ? smoothstep(80, 220, -x) * (1 - smoothstep(1900, 2600, -x)) : 0;

  // Infinite wide desert basins & canyon corridors
  const basinNoise = fbm(x * 0.0018 + 31.7, z * 0.0018 - 19.4, 3);
  const infiniteBasin = smoothstep(0.38, 0.58, basinNoise);

  const corridorCut = Math.max(
    (1 - northWall) * northFade,
    (1 - eastWall) * eastFade,
    (1 - westWall) * westFade
  );
  const wallBlend = Math.max(northFade, eastFade, westFade);
  const canyonMask = infiniteBasin + ((1 - corridorCut) - infiniteBasin) * wallBlend;

  // Rolling desert floor dunes
  const floorDunes = (fbm(x * 0.012 + 11.3, z * 0.012 - 4.7, 3) - 0.5) * 8;

  // Stepped flat-topped red-rock mesas & buttes
  const mesaRaw = fbm(x * 0.0055 - 3.2, z * 0.0055 + 7.9, 4);
  const mesaMask = smoothstep(0.45, 0.62, mesaRaw);
  const mesaStep = Math.floor(mesaMask * 3.5 + 0.2) / 3.5;
  const mesaHeight = (mesaMask * 0.65 + mesaStep * 0.35) * 82;

  // Fine rocky ridges along slopes
  const detail = (fbm(x * 0.035 + 2.1, z * 0.035 + 5.4, 2) - 0.5) * 4.5;

  return (
    floorDunes * 0.45 * smoothstep(52, 95, distFromCenter) +
    centerClearance * canyonMask * (mesaHeight + detail)
  );
}

function createSkyTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0.0, '#120c29');
  grad.addColorStop(0.28, '#2d154a');
  grad.addColorStop(0.46, '#7a2554');
  grad.addColorStop(0.56, '#d95343');
  grad.addColorStop(0.64, '#ff9c47');
  grad.addColorStop(0.72, '#ffd07a');
  grad.addColorStop(1.0, '#3a1d19');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const LAIR_SCALE = 1.35;
const LAIR_RIM_Y = 36 * LAIR_SCALE; // 48.6m chimney rim height
const LAIR_OUTER_RADIUS = 74;

function createAirwolfLair(scene) {
  const lairGroup = new THREE.Group();
  scene.add(lairGroup);

  // Painted landing pad ring & corner markers on the cavern floor (y = 0)
  const ringGeo = new THREE.RingGeometry(5.5, 6.2, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffb84d,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.06;
  ring.matrixAutoUpdate = false;
  ring.updateMatrix();
  lairGroup.add(ring);

  const tickGeo = new THREE.BoxGeometry(0.45, 0.04, 1.4);
  const tickMat = new THREE.MeshBasicMaterial({ color: 0x4dff91 });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const tick = new THREE.Mesh(tickGeo, tickMat);
    tick.position.set(Math.sin(a) * 6.5, 0.06, Math.cos(a) * 6.5);
    tick.rotation.y = a;
    tick.matrixAutoUpdate = false;
    tick.updateMatrix();
    lairGroup.add(tick);
  }

  // Dramatic Lair interior lighting: golden skylight chimney shaft + halogen work tripods
  const shaftLight = new THREE.PointLight(0xffcb82, 3.2, 62, 1.4);
  shaftLight.position.set(0, 26, 0);
  lairGroup.add(shaftLight);

  const workLightA = new THREE.PointLight(0xffe1b0, 2.2, 36, 1.5);
  workLightA.position.set(-14, 3.5, 11);
  lairGroup.add(workLightA);

  const workLightB = new THREE.PointLight(0xffe1b0, 2.2, 36, 1.5);
  workLightB.position.set(14, 3.5, -11);
  lairGroup.add(workLightB);

  const lairInfo = {
    group: lairGroup,
    centerX: 0,
    centerZ: 0,
    floorY: 0,
    rimY: LAIR_RIM_Y,
    outerRadius: LAIR_OUTER_RADIUS,
    loaded: false,
    getInnerRadius(y) {
      if (y <= 10) return 24.0;
      const t = Math.max(0, Math.min(1, (y - 10) / 14));
      return 24.0 + (12.4 - 24.0) * t;
    },
    isInside(pos) {
      return Math.hypot(pos.x, pos.z) < 42 && pos.y < 50.0;
    },
  };

  const gltfLoader = new GLTFLoader();
  gltfLoader.load(
    '/models/airwolf_lair.glb',
    (gltf) => {
      const model = gltf.scene;
      model.scale.setScalar(LAIR_SCALE);
      // Align Blender cavern floor (Z = -0.32) flush with world y = 0
      model.position.set(0, 0.32 * LAIR_SCALE, 0);

      model.traverse((child) => {
        if (!child.isMesh) return;

        if (child.name === 'Lair_Chimney_Sunbeam_Volume') {
          child.material = new THREE.MeshBasicMaterial({
            color: 0xffc670,
            transparent: true,
            opacity: 0.11,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          return;
        }

        if (child.name === 'Lair_Cavern_Floor_Disc') {
          child.scale.set(0.84, 1, 0.84);
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m) {
              m.polygonOffset = true;
              m.polygonOffsetFactor = -1;
              m.polygonOffsetUnits = -1;
              m.needsUpdate = true;
            }
          }
          return;
        }

        if (
          child.name === 'Lair_Cavern_Interior_Shell' ||
          child.name === 'Lair_Exterior_Mesa_Cliff' ||
          child.name === 'Lair_Mesa_Chimney_Rim'
        ) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m) {
              m.side = THREE.DoubleSide;
              m.needsUpdate = true;
            }
          }
        }
      });

      lairGroup.add(model);
      lairGroup.updateMatrixWorld(true);
      model.traverse((c) => {
        c.matrixAutoUpdate = false;
      });
      lairGroup.matrixAutoUpdate = false;
      lairGroup.updateMatrix();
      lairInfo.loaded = true;
    },
    undefined,
    (err) => {
      console.error('Failed to load /models/airwolf_lair.glb:', err);
      lairInfo.loaded = true;
    }
  );

  return lairInfo;
}

/**
 * Builds the infinite chunk-streamed desert canyon world, horizon-locked
 * sunset sky dome, sun disc, fog, and Lair helipad.
 */
export function createDesertWorld(scene) {
  scene.fog = new THREE.FogExp2(0x8c3e3c, 0.00145);

  // Horizon-locked sky & sun group
  const skyGroup = new THREE.Group();
  scene.add(skyGroup);

  const skyGeo = new THREE.SphereGeometry(1600, 32, 24);
  const skyMat = new THREE.MeshBasicMaterial({
    map: createSkyTexture(),
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyGroup.add(skyDome);

  const sunGeo = new THREE.CircleGeometry(96, 48);
  const sunMat = new THREE.MeshBasicMaterial({
    color: 0xffbe5c,
    fog: false,
  });
  const sunDisc = new THREE.Mesh(sunGeo, sunMat);
  sunDisc.position.set(220, 190, -1250);
  sunDisc.lookAt(0, 50, 0);
  skyGroup.add(sunDisc);

  // Shared terrain material
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.04,
    flatShading: true,
  });

  const cValley = new THREE.Color(0xc27b43);
  const cSlope = new THREE.Color(0xa6492c);
  const cCliff = new THREE.Color(0x7d2c24);
  const cMesaTop = new THREE.Color(0xd18a52);
  const scratch = new THREE.Color();

  const terrainRoot = new THREE.Group();
  scene.add(terrainRoot);

  const activeChunks = new Map();
  const chunkPool = [];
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
        scratch.copy(cValley).lerp(cSlope, smoothstep(0, 6, y));
      } else if (y < 32) {
        scratch.copy(cSlope).lerp(cCliff, smoothstep(6, 32, y));
      } else if (y < 52) {
        scratch.copy(cCliff).lerp(cMesaTop, smoothstep(32, 52, y));
      } else {
        scratch.copy(cMesaTop);
      }

      const tint = (hash2D(Math.round(wx), Math.round(wz)) - 0.5) * 0.06;
      colors[i * 3] = Math.min(1, Math.max(0, scratch.r + tint));
      colors[i * 3 + 1] = Math.min(1, Math.max(0, scratch.g + tint * 0.7));
      colors[i * 3 + 2] = Math.min(1, Math.max(0, scratch.b + tint * 0.5));
    }

    pos.needsUpdate = true;
    col.needsUpdate = true;
    mesh.geometry.computeBoundingSphere();
  }

  function updateChunks(playerX, playerZ, immediate = false) {
    const pcx = Math.floor(playerX / CHUNK_SIZE + 0.5);
    const pcz = Math.floor(playerZ / CHUNK_SIZE + 0.5);

    if (pcx !== lastChunkX || pcz !== lastChunkZ) {
      lastChunkX = pcx;
      lastChunkZ = pcz;

      // Recycle out-of-range chunks into pool
      for (const [key, entry] of activeChunks.entries()) {
        if (
          Math.abs(entry.cx - pcx) > VIEW_RADIUS ||
          Math.abs(entry.cz - pcz) > VIEW_RADIUS
        ) {
          entry.mesh.visible = false;
          chunkPool.push(entry.mesh);
          activeChunks.delete(key);
        }
      }

      // Prune out-of-range queued chunks
      for (let i = pendingQueue.length - 1; i >= 0; i--) {
        const item = pendingQueue[i];
        if (Math.abs(item.cx - pcx) > VIEW_RADIUS || Math.abs(item.cz - pcz) > VIEW_RADIUS) {
          pendingKeys.delete(item.key);
          pendingQueue.splice(i, 1);
        }
      }

      // Queue or immediately build missing chunks around player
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

  // Initial chunk grid around origin & authentic Airwolf Lair volcanic cavern
  updateChunks(0, 0, true);
  const lair = createAirwolfLair(scene);

  return {
    lair,
    getGroundHeight(x, z) {
      return sampleDesertHeight(x, z);
    },
    update(playerPos) {
      skyGroup.position.set(playerPos.x, 0, playerPos.z);
      updateChunks(playerPos.x, playerPos.z, false);
    },
  };
}
