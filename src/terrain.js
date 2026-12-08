import * as THREE from 'three';

const CHUNK_SIZE = 320;
const CHUNK_SEGMENTS = 32;
const VIEW_RADIUS = 4; // 9x9 grid = 2880m x 2880m around player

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

/**
 * Infinite deterministic Monument Valley / desert canyon heightfield.
 * Keeps an open central valley around (0, 0) for the Lair helipad and
 * transitions seamlessly into infinite canyons, basins, and stepped red-rock mesas.
 */
export function sampleDesertHeight(x, z) {
  const distFromCenter = Math.hypot(x, z);
  const centerClearance = smoothstep(55, 180, distFromCenter);

  // Takeoff & convoy canyon corridor extending north (-Z), blending into infinite desert basins
  const canyonBend = sampleCanyonCenterX(z);
  const canyonDist = Math.abs(x - canyonBend);
  const localCanyonWalls = smoothstep(42, 165, canyonDist);
  const canyonFade =
    z < 0 ? 1 - smoothstep(1800, 2600, -z) : 1 - smoothstep(450, 900, distFromCenter);

  // Infinite wide desert basins & canyon corridors
  const basinNoise = fbm(x * 0.0018 + 31.7, z * 0.0018 - 19.4, 3);
  const infiniteBasin = smoothstep(0.38, 0.58, basinNoise);
  const canyonMask = infiniteBasin + (localCanyonWalls - infiniteBasin) * canyonFade;

  // Rolling desert floor dunes
  const floorDunes = (fbm(x * 0.012 + 11.3, z * 0.012 - 4.7, 3) - 0.5) * 8;

  // Stepped flat-topped red-rock mesas & buttes
  const mesaRaw = fbm(x * 0.0055 - 3.2, z * 0.0055 + 7.9, 4);
  const mesaMask = smoothstep(0.45, 0.62, mesaRaw);
  const mesaStep = Math.floor(mesaMask * 3.5 + 0.2) / 3.5;
  const mesaHeight = (mesaMask * 0.65 + mesaStep * 0.35) * 82;

  // Fine rocky ridges along slopes
  const detail = (fbm(x * 0.035 + 2.1, z * 0.035 + 5.4, 2) - 0.5) * 4.5;

  return floorDunes * 0.45 + centerClearance * canyonMask * (mesaHeight + detail);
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

function createLairHelipad(groundY) {
  const padGroup = new THREE.Group();
  padGroup.position.set(0, groundY + 0.15, 0);

  const padGeo = new THREE.CylinderGeometry(14, 15.5, 0.7, 16);
  const padMat = new THREE.MeshStandardMaterial({
    color: 0x383a40,
    roughness: 0.85,
    metalness: 0.15,
  });
  const pad = new THREE.Mesh(padGeo, padMat);
  pad.receiveShadow = true;
  padGroup.add(pad);

  const ringGeo = new THREE.RingGeometry(10.2, 11.4, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffb84d });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.37;
  padGroup.add(ring);

  const barMat = new THREE.MeshBasicMaterial({ color: 0xffb84d });
  const barGeo = new THREE.BoxGeometry(1.1, 0.06, 8);
  const barOffsets = [
    { x: -3.4, rotZ: 0.18 },
    { x: -1.1, rotZ: -0.18 },
    { x: 1.1, rotZ: 0.18 },
    { x: 3.4, rotZ: -0.18 },
  ];
  for (const b of barOffsets) {
    const bar = new THREE.Mesh(barGeo, barMat);
    bar.position.set(b.x, 0.37, 0);
    bar.rotation.y = b.rotZ;
    padGroup.add(bar);
  }

  const beaconGeo = new THREE.SphereGeometry(0.45, 8, 8);
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x4dff91 });
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.set(Math.cos(angle) * 13.6, 0.5, Math.sin(angle) * 13.6);
    padGroup.add(beacon);
  }

  return padGroup;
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
    mesh.receiveShadow = true;
    terrainRoot.add(mesh);
    return mesh;
  }

  function populateChunk(mesh, cx, cz) {
    const offsetX = cx * CHUNK_SIZE;
    const offsetZ = cz * CHUNK_SIZE;
    mesh.position.set(offsetX, 0, offsetZ);

    const pos = mesh.geometry.attributes.position;
    const col = mesh.geometry.attributes.color;
    const colors = col.array;

    for (let i = 0; i < pos.count; i++) {
      const wx = offsetX + pos.getX(i);
      const wz = offsetZ + pos.getZ(i);
      const y = sampleDesertHeight(wx, wz);
      pos.setY(i, y);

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
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
  }

  function updateChunks(playerX, playerZ) {
    const pcx = Math.floor(playerX / CHUNK_SIZE + 0.5);
    const pcz = Math.floor(playerZ / CHUNK_SIZE + 0.5);

    if (pcx === lastChunkX && pcz === lastChunkZ) {
      return;
    }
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

    // Stream missing chunks around player
    for (let dz = -VIEW_RADIUS; dz <= VIEW_RADIUS; dz++) {
      for (let dx = -VIEW_RADIUS; dx <= VIEW_RADIUS; dx++) {
        const cx = pcx + dx;
        const cz = pcz + dz;
        const key = `${cx},${cz}`;
        if (!activeChunks.has(key)) {
          const mesh = acquireChunkMesh();
          populateChunk(mesh, cx, cz);
          activeChunks.set(key, { cx, cz, mesh });
        }
      }
    }
  }

  // Initial chunk grid around origin & Lair helipad
  updateChunks(0, 0);
  const originY = sampleDesertHeight(0, 0);
  scene.add(createLairHelipad(originY));

  return {
    getGroundHeight(x, z) {
      return sampleDesertHeight(x, z);
    },
    update(playerPos) {
      skyGroup.position.set(playerPos.x, 0, playerPos.z);
      updateChunks(playerPos.x, playerPos.z);
    },
  };
}
