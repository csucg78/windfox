import * as THREE from 'three';
import { sampleCanyonCenterX, sampleEastCanyonZ, sampleWestCanyonZ } from './terrain.js';

const TRUCK_COUNT = 6;
const HAULER_COUNT = 4;
const CHIPS_PER_TRUCK = 8000;
const CANNON_COOLDOWN = 0.1035; // ~9.66 rounds/sec (580 RPM), synced to chaingun burst audio
const MISSILE_COOLDOWN = 1.25;
const SALVO_COOLDOWN = 1.05;
const CANNON_SPEED = 360;
const MISSILE_SPEED = 230;
const ROCKET_SPEED = 195;
const ENEMY_FLAK_SPEED = 290;
const HAULER_MAX_HP = 160;
const AA_MAX_HP = 280;

const CONVOYS = [
  {
    id: 'ALPHA',
    axis: 'z',
    dir: -1,
    baseSpeed: 16.5,
    loopStart: -1050,
    loopEnd: -2450,
    spawns: [
      { progress: -1420, laneOffset: -7, isAA: true },
      { progress: -1485, laneOffset: 8, isAA: false },
      { progress: -1550, laneOffset: -8, isAA: false },
      { progress: -1615, laneOffset: 7, isAA: false },
      { progress: -1680, laneOffset: -6, isAA: false },
      { progress: -1745, laneOffset: 7, isAA: true },
    ],
  },
];

function sampleConvoyXZ(convoy, progress, laneOffset, outVec) {
  if (convoy.axis === 'z') {
    outVec.x = sampleCanyonCenterX(progress) + laneOffset;
    outVec.z = progress;
  } else if (convoy.id === 'BRAVO') {
    outVec.x = progress;
    outVec.z = sampleEastCanyonZ(progress) + laneOffset;
  } else {
    outVec.x = progress;
    outVec.z = sampleWestCanyonZ(progress) + laneOffset;
  }
}

function createGpuCrateTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#111c14';
  ctx.fillRect(0, 0, 128, 128);

  // Crate frame & diagonal hazard stencil
  ctx.strokeStyle = '#2e4a34';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 120, 120);

  // Glowing Nvidia-green illegal GPU silicon stripes & wafer grid
  ctx.fillStyle = '#76b900';
  ctx.fillRect(16, 18, 96, 18);
  ctx.fillStyle = '#4dff91';
  ctx.fillRect(16, 44, 96, 6);

  ctx.fillStyle = '#071009';
  ctx.fillRect(18, 58, 92, 46);
  ctx.strokeStyle = '#76b900';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 58, 92, 46);

  ctx.fillStyle = '#4dff91';
  ctx.font = 'bold 14px monospace';
  ctx.fillText('H200 // GPU', 24, 79);
  ctx.fillStyle = '#ffb84d';
  ctx.font = 'bold 11px monospace';
  ctx.fillText('CONTRABAND', 28, 96);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function closestDistSqSegmentToPoint(a, b, p, scratchAB, scratchAP) {
  scratchAB.subVectors(b, a);
  const lenSq = scratchAB.lengthSq();
  if (lenSq < 1e-6) {
    return a.distanceToSquared(p);
  }
  scratchAP.subVectors(p, a);
  const t = Math.max(0, Math.min(1, scratchAP.dot(scratchAB) / lenSq));
  const cx = a.x + scratchAB.x * t;
  const cy = a.y + scratchAB.y * t;
  const cz = a.z + scratchAB.z * t;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const dz = p.z - cz;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Creates Level 1: "Jensen's Mistake" — intercept & destroy 6 army trucks
 * smuggling illegal GPU chips through the desert canyon.
 */
export function createLevel1Mission(scene, getGroundHeight, audio) {
  const missionRoot = new THREE.Group();
  scene.add(missionRoot);

  const gpuCrateTex = createGpuCrateTexture();

  // Shared Geometries & Projectile Materials
  const tracerGeo = new THREE.CylinderGeometry(0.11, 0.11, 3.8, 6);
  tracerGeo.rotateX(Math.PI / 2);
  const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffd36b });
  const flakGeo = new THREE.CylinderGeometry(0.15, 0.15, 4.4, 6);
  flakGeo.rotateX(Math.PI / 2);
  const flakMat = new THREE.MeshBasicMaterial({ color: 0xff4c29 });

  const missileBodyGeo = new THREE.CylinderGeometry(0.14, 0.16, 1.9, 8);
  missileBodyGeo.rotateX(Math.PI / 2);
  const missileConeGeo = new THREE.ConeGeometry(0.15, 0.45, 8);
  missileConeGeo.rotateX(-Math.PI / 2);
  const missileBodyMat = new THREE.MeshStandardMaterial({
    color: 0xe6e9ed,
    roughness: 0.35,
    metalness: 0.45,
  });
  const missileConeMat = new THREE.MeshBasicMaterial({ color: 0xff4938 });
  const missilePlumeGeo = new THREE.ConeGeometry(0.2, 1.35, 8);
  missilePlumeGeo.rotateX(Math.PI / 2);
  const missilePlumeMat = new THREE.MeshBasicMaterial({
    color: 0xff9f38,
    transparent: true,
    opacity: 0.88,
  });

  const rocketBodyGeo = new THREE.CylinderGeometry(0.09, 0.1, 1.35, 7);
  rocketBodyGeo.rotateX(Math.PI / 2);
  const rocketConeGeo = new THREE.ConeGeometry(0.1, 0.32, 7);
  rocketConeGeo.rotateX(-Math.PI / 2);
  const rocketBodyMat = new THREE.MeshStandardMaterial({
    color: 0xc2c8cc,
    roughness: 0.4,
    metalness: 0.35,
  });
  const rocketConeMat = new THREE.MeshBasicMaterial({ color: 0xffb84d });

  function spriteHash(ix, iy, seed) {
    const n = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123;
    return n - Math.floor(n);
  }

  function spriteNoise(x, y, seed) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = spriteHash(ix, iy, seed);
    const b = spriteHash(ix + 1, iy, seed);
    const c = spriteHash(ix, iy + 1, seed);
    const d = spriteHash(ix + 1, iy + 1, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  function spriteFbm(x, y, seed) {
    let v = 0;
    let amp = 0.52;
    let freq = 1;
    for (let i = 0; i < 4; i++) {
      v += amp * spriteNoise(x * freq, y * freq, seed + i * 19.3);
      freq *= 2.05;
      amp *= 0.5;
    }
    return v;
  }

  function createCloudSpriteTexture(mode = 'smoke', seed = 1.0) {
    const size = mode === 'glow' ? 128 : 192;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const cx = size * 0.5;
    const cy = size * 0.5;

    if (mode === 'glow') {
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx);
      grad.addColorStop(0.0, 'rgba(255, 255, 245, 1.0)');
      grad.addColorStop(0.22, 'rgba(255, 232, 165, 0.92)');
      grad.addColorStop(0.5, 'rgba(255, 138, 42, 0.42)');
      grad.addColorStop(0.78, 'rgba(255, 64, 16, 0.10)');
      grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    } else {
      // Pixel-level 4-octave FBM billowing cloud with directional 3D sunset shading & wispy eroded edges
      const img = ctx.createImageData(size, size);
      const data = img.data;
      const density = new Float32Array(size * size);
      const freq = mode === 'fire' ? 4.8 : 4.2;

      for (let py = 0; py < size; py++) {
        const ny = (py / size) * 2 - 1;
        for (let px = 0; px < size; px++) {
          const nx = (px / size) * 2 - 1;
          const r = Math.hypot(nx, ny);
          if (r >= 1.0) {
            density[py * size + px] = 0;
            continue;
          }
          // Domain-warped FBM for organic cauliflower curls & wispy edges
          const wx = nx * freq + seed * 3.1;
          const wy = ny * freq - seed * 2.7;
          const warpX = (spriteFbm(wx * 0.65, wy * 0.65, seed + 5.2) - 0.5) * 1.15;
          const warpY = (spriteFbm(wx * 0.65 + 4.1, wy * 0.65 - 3.3, seed + 9.8) - 0.5) * 1.15;
          const n = spriteFbm(wx + warpX, wy + warpY, seed);

          // Soft radial silhouette eroded organically by turbulent FBM
          const radial = Math.max(0, 1 - r * r);
          const edgeErode = Math.max(0, Math.min(1, (radial * 1.18 + (n - 0.48) * 0.82) * 1.15));
          // Smoothstep edge so wisps dissolve cleanly with zero circular rim
          const d = edgeErode * edgeErode * (3 - 2 * edgeErode) * Math.min(1, (1 - r) * 3.8);
          density[py * size + px] = d;
        }
      }

      // Compute directional top-right lighting from FBM heightfield gradients for volumetric depth
      for (let py = 0; py < size; py++) {
        const y0 = Math.max(0, py - 2);
        const y1 = Math.min(size - 1, py + 2);
        const ny = (py / size) * 2 - 1;
        for (let px = 0; px < size; px++) {
          const idx = py * size + px;
          const d = density[idx];
          if (d <= 0.002) continue;

          const x0 = Math.max(0, px - 2);
          const x1 = Math.min(size - 1, px + 2);
          const gx = (density[py * size + x1] - density[py * size + x0]) * 2.6;
          const gy = (density[y1 * size + px] - density[y0 * size + px]) * 2.6;

          // Sunlit highlight from upper-right + gentle spherical dome shading
          const nx = (px / size) * 2 - 1;
          const sunDot = Math.max(-1, Math.min(1, -gx * 0.65 + gy * 0.75 + (nx * 0.35 - ny * 0.55) * 0.5));
          const shade = 0.5 + 0.5 * sunDot;

          let rCol;
          let gCol;
          let bCol;
          let alpha;
          if (mode === 'fire') {
            const heat = Math.min(1, d * 0.85 + shade * 0.35);
            rCol = Math.round(255 * Math.min(1, 0.78 + heat * 0.28));
            gCol = Math.round(255 * Math.min(1, 0.58 + heat * 0.44));
            bCol = Math.round(255 * Math.min(1, 0.35 + heat * 0.58));
            alpha = Math.min(1, d * 1.15);
          } else {
            const lit = 0.42 + shade * 0.58;
            const rimWarm = Math.max(0, shade - 0.55) * 0.32;
            rCol = Math.round(255 * Math.min(1, lit * 1.02 + rimWarm));
            gCol = Math.round(255 * Math.min(1, lit * 0.96 + rimWarm * 0.62));
            bCol = Math.round(255 * Math.min(1, lit * 0.93 + rimWarm * 0.35));
            alpha = Math.min(1, Math.pow(d, 0.85) * 0.92);
          }

          const o = idx * 4;
          data[o] = rCol;
          data[o + 1] = gCol;
          data[o + 2] = bCol;
          data[o + 3] = Math.round(alpha * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const fireCloudTex = createCloudSpriteTexture('fire', 3.7);
  const smokeCloudTextures = [
    createCloudSpriteTexture('smoke', 1.3),
    createCloudSpriteTexture('smoke', 7.9),
    createCloudSpriteTexture('smoke', 15.4),
  ];
  const blastGlowTex = createCloudSpriteTexture('glow', 1.0);

  const fireballGeo = new THREE.SphereGeometry(1, 14, 10);
  const shockRingGeo = new THREE.RingGeometry(0.72, 1.0, 32);
  shockRingGeo.rotateX(-Math.PI / 2);
  const craterGeo = new THREE.CircleGeometry(1, 20);
  craterGeo.rotateX(-Math.PI / 2);
  const chipShardGeo = new THREE.BoxGeometry(0.65, 0.1, 0.95);
  const chunkDebrisGeo = new THREE.BoxGeometry(1.15, 0.72, 1.45);
  const plateDebrisGeo = new THREE.BoxGeometry(1.55, 0.14, 1.05);
  const sparkStreakGeo = new THREE.BoxGeometry(0.16, 0.16, 1.65);
  const flashGeo = new THREE.SphereGeometry(0.45, 6, 6);

  // 2 Pooled Dynamic Blast PointLights (zero shader recompiles — fixed light count)
  const blastLights = Array.from({ length: 2 }, () => {
    const light = new THREE.PointLight(0xffaa44, 0, 95, 1.5);
    missionRoot.add(light);
    return { light, age: 1, maxAge: 0.3, peak: 0 };
  });

  function triggerBlastLight(pos, peak = 22, maxAge = 0.32) {
    let slot = blastLights[0];
    if (blastLights[1].light.intensity < slot.light.intensity) {
      slot = blastLights[1];
    }
    slot.light.position.set(pos.x, pos.y + 3.5, pos.z);
    slot.light.intensity = peak;
    slot.peak = peak;
    slot.age = 0;
    slot.maxAge = maxAge;
  }

  // Shared Army Truck Geometries & Non-Charring Materials
  const chassisGeo = new THREE.BoxGeometry(2.65, 0.65, 8.2);
  const hoodGeo = new THREE.BoxGeometry(2.45, 1.05, 1.65);
  const cabGeo = new THREE.BoxGeometry(2.55, 1.65, 1.75);
  const windshieldGeo = new THREE.BoxGeometry(2.2, 0.62, 0.12);
  const bedFloorGeo = new THREE.BoxGeometry(2.75, 0.25, 4.9);
  const railGeo = new THREE.BoxGeometry(0.14, 0.85, 4.9);
  const tailgateGeo = new THREE.BoxGeometry(2.72, 0.72, 0.14);
  const crateGeo = new THREE.BoxGeometry(1.1, 1.05, 1.35);
  const ledBarGeo = new THREE.BoxGeometry(0.92, 0.09, 0.16);
  const lightGeo = new THREE.BoxGeometry(0.32, 0.18, 0.12);
  const wheelGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.44, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const turretBaseGeo = new THREE.CylinderGeometry(1.05, 1.18, 0.65, 10);
  const turretBarrelGeo = new THREE.CylinderGeometry(0.08, 0.1, 2.7, 6);
  turretBarrelGeo.rotateX(Math.PI / 2);
  const aaStripeGeo = new THREE.BoxGeometry(2.58, 0.22, 0.45);

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x161719,
    roughness: 0.9,
  });
  const crateMat = new THREE.MeshStandardMaterial({
    map: gpuCrateTex,
    emissiveMap: gpuCrateTex,
    emissive: 0x62d94e,
    emissiveIntensity: 0.68,
    roughness: 0.4,
    metalness: 0.2,
  });
  const gunmetalMat = new THREE.MeshStandardMaterial({
    color: 0x2b3036,
    roughness: 0.42,
    metalness: 0.65,
  });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x76b900 });
  const aaBeaconMat = new THREE.MeshBasicMaterial({ color: 0xffb84d });

  // Soft alpha-blended ground contact shadow decal shared across convoy trucks (0 shadow-map cost)
  const truckShadowCanvas = document.createElement('canvas');
  truckShadowCanvas.width = 128;
  truckShadowCanvas.height = 128;
  const tsCtx = truckShadowCanvas.getContext('2d');
  tsCtx.save();
  tsCtx.translate(64, 64);
  tsCtx.scale(0.56, 0.94);
  const tsGrad = tsCtx.createRadialGradient(0, 0, 8, 0, 0, 62);
  tsGrad.addColorStop(0.0, 'rgba(14, 7, 5, 0.82)');
  tsGrad.addColorStop(0.58, 'rgba(18, 9, 6, 0.52)');
  tsGrad.addColorStop(0.84, 'rgba(22, 11, 7, 0.18)');
  tsGrad.addColorStop(1.0, 'rgba(22, 11, 7, 0.0)');
  tsCtx.fillStyle = tsGrad;
  tsCtx.beginPath();
  tsCtx.arc(0, 0, 62, 0, Math.PI * 2);
  tsCtx.fill();
  tsCtx.restore();
  const truckShadowTex = new THREE.CanvasTexture(truckShadowCanvas);
  truckShadowTex.colorSpace = THREE.SRGBColorSpace;
  const truckShadowGeo = new THREE.PlaneGeometry(5.0, 10.6);
  truckShadowGeo.rotateX(-Math.PI / 2);
  const truckShadowMat = new THREE.MeshBasicMaterial({
    map: truckShadowTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const truckShadowWreckMat = new THREE.MeshBasicMaterial({
    map: truckShadowTex,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const _truckUp = new THREE.Vector3(0, 1, 0);
  const _truckLocalNormal = new THREE.Vector3(0, 1, 0);

  function alignTruckShadowToSlope(contactShadow, x, z, yaw) {
    const eps = 2.2;
    const hL = getGroundHeight(x - eps, z);
    const hR = getGroundHeight(x + eps, z);
    const hD = getGroundHeight(x, z - eps);
    const hU = getGroundHeight(x, z + eps);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hD - hU;
    const invLen = 1 / (Math.hypot(nx, ny, nz) || 1);
    const wx = nx * invLen;
    const wy = ny * invLen;
    const wz = nz * invLen;
    // Rotate world terrain normal into truck-local frame (undo truck yaw) so the decal matches slope & yaw
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    _truckLocalNormal.set(wx * cosY - wz * sinY, wy, wx * sinY + wz * cosY).normalize();
    contactShadow.quaternion.setFromUnitVectors(_truckUp, _truckLocalNormal);
    contactShadow.position.y = 0.09 + (1 - wy) * 0.45;
  }
  const headLightMat = new THREE.MeshBasicMaterial({ color: 0xffe09a });
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });

  function createArmyTruckMesh(isAA = false) {
    const group = new THREE.Group();

    const origColors = [isAA ? 0x4b422b : 0x3f4c2e, 0x262d1e, 0x142228];
    const origRoughness = [0.78, 0.82, 0.18];

    // Per-truck hull materials so destroyed trucks char black individually
    const oliveMat = new THREE.MeshStandardMaterial({
      color: origColors[0],
      roughness: origRoughness[0],
      metalness: 0.15,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: origColors[1],
      roughness: origRoughness[1],
      metalness: 0.2,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: origColors[2],
      roughness: origRoughness[2],
      metalness: 0.55,
    });

    const staticMeshes = [];
    const freezeStatic = (m) => {
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      staticMeshes.push(m);
    };

    // Lower armored chassis frame (oriented forward along -Z)
    const chassis = new THREE.Mesh(chassisGeo, trimMat);
    chassis.position.set(0, 0.95, 0);
    group.add(chassis);
    freezeStatic(chassis);

    // Armored cab nose & cabin (-Z front)
    const hood = new THREE.Mesh(hoodGeo, oliveMat);
    hood.position.set(0, 1.55, -3.15);
    group.add(hood);
    freezeStatic(hood);

    const cab = new THREE.Mesh(cabGeo, oliveMat);
    cab.position.set(0, 2.05, -1.75);
    group.add(cab);
    freezeStatic(cab);

    const windshield = new THREE.Mesh(windshieldGeo, glassMat);
    windshield.position.set(0, 2.32, -2.62);
    group.add(windshield);
    freezeStatic(windshield);

    // Rear open-top flatbed & side stake rails
    const bedFloor = new THREE.Mesh(bedFloorGeo, oliveMat);
    bedFloor.position.set(0, 1.38, 1.45);
    group.add(bedFloor);
    freezeStatic(bedFloor);

    const contactShadow = new THREE.Mesh(truckShadowGeo, truckShadowMat);
    contactShadow.position.set(0, 0.09, 0.25);
    contactShadow.renderOrder = 1;
    group.add(contactShadow);

    const wreckHideParts = [hood, cab, windshield];
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, oliveMat);
      rail.position.set(side * 1.31, 1.9, 1.45);
      group.add(rail);
      freezeStatic(rail);
      wreckHideParts.push(rail);
    }
    const tailgate = new THREE.Mesh(tailgateGeo, oliveMat);
    tailgate.position.set(0, 1.82, 3.85);
    group.add(tailgate);
    freezeStatic(tailgate);
    wreckHideParts.push(tailgate);

    const gpuGroup = new THREE.Group();
    let turretYawGroup = null;
    let turretPitchGroup = null;

    if (isAA) {
      const aaStripe = new THREE.Mesh(aaStripeGeo, aaBeaconMat);
      aaStripe.position.set(0, 2.52, -1.75);
      group.add(aaStripe);
      freezeStatic(aaStripe);
      wreckHideParts.push(aaStripe);

      turretYawGroup = new THREE.Group();
      turretYawGroup.position.set(0, 1.75, 1.45);
      const tBase = new THREE.Mesh(turretBaseGeo, trimMat);
      turretYawGroup.add(tBase);
      freezeStatic(tBase);

      turretPitchGroup = new THREE.Group();
      turretPitchGroup.position.set(0, 0.38, 0);
      turretPitchGroup.rotation.x = 0.35;
      for (const side of [-0.32, 0.32]) {
        const barrel = new THREE.Mesh(turretBarrelGeo, gunmetalMat);
        barrel.position.set(side, 0, -1.25);
        turretPitchGroup.add(barrel);
        freezeStatic(barrel);
      }
      turretYawGroup.add(turretPitchGroup);
      group.add(turretYawGroup);
      wreckHideParts.push(turretYawGroup);
    } else {
      // Contraband GPU crates stacked in cargo bed with glowing green silicon beacons
      const crateOffsets = [
        [-0.58, 2.02, 0.45],
        [0.58, 2.02, 0.45],
        [-0.58, 2.02, 2.15],
        [0.58, 2.02, 2.15],
        [0.0, 3.04, 1.25],
      ];
      for (const [cx, cy, cz] of crateOffsets) {
        const crate = new THREE.Mesh(crateGeo, crateMat);
        crate.position.set(cx, cy, cz);
        gpuGroup.add(crate);
        freezeStatic(crate);

        const ledBar = new THREE.Mesh(ledBarGeo, beaconMat);
        ledBar.position.set(cx, cy + 0.56, cz);
        gpuGroup.add(ledBar);
        freezeStatic(ledBar);
      }
      group.add(gpuGroup);
    }

    // Headlights & taillights
    for (const side of [-1, 1]) {
      const hl = new THREE.Mesh(lightGeo, headLightMat);
      hl.position.set(side * 0.9, 1.38, -4.02);
      group.add(hl);
      freezeStatic(hl);

      const tl = new THREE.Mesh(lightGeo, tailLightMat);
      tl.position.set(side * 0.96, 1.15, 4.12);
      group.add(tl);
      freezeStatic(tl);
    }

    // 6 rotating tires
    const wheels = [];
    for (const wz of [-2.85, 0.55, 2.55]) {
      for (const side of [-1, 1]) {
        const wheel = new THREE.Mesh(wheelGeo, tireMat);
        wheel.position.set(side * 1.32, 0.62, wz);
        group.add(wheel);
        wheels.push(wheel);
      }
    }

    return {
      group,
      wheels,
      gpuGroup,
      turretYawGroup,
      turretPitchGroup,
      wreckHideParts,
      contactShadow,
      chassisMaterials: [oliveMat, trimMat, glassMat],
      origColors,
      origRoughness,
    };
  }

  const trucks = [];
  const activeProjectiles = [];
  const activeParticles = [];
  const cookOffs = [];
  const convoyAlert = new Map();

  // Pre-allocated Particle Pools (zero per-frame mesh/material/vector churn)
  function createParticlePool(
    count,
    geo,
    defaultColor,
    { side = THREE.FrontSide, depthWrite = false, polygonOffset = false, additive = false } = {}
  ) {
    const pool = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: defaultColor,
        transparent: true,
        opacity: 1,
        side,
        depthWrite,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        polygonOffset,
        polygonOffsetFactor: polygonOffset ? -3 : 0,
        polygonOffsetUnits: polygonOffset ? -3 : 0,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      missionRoot.add(mesh);
      pool.push({
        mesh,
        mat,
        isSprite: false,
        type: 'smoke',
        blackbody: false,
        easeOut: false,
        fadeIn: false,
        drag: 0,
        spinSpeed: 0,
        bounce: 0.35,
        trailsSmoke: false,
        trailsFire: false,
        trailTimer: 0,
        scaleAxis: new THREE.Vector3(1, 1, 1),
        velocity: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        startScale: 1,
        endScale: 1,
        startOpacity: 1,
        active: false,
      });
    }
    return pool;
  }

  function createSpriteParticlePool(count, maps, defaultColor, { additive = false } = {}) {
    const mapList = Array.isArray(maps) ? maps : [maps];
    const pool = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: mapList[i % mapList.length],
        color: defaultColor,
        transparent: true,
        opacity: 1,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      missionRoot.add(sprite);
      pool.push({
        mesh: sprite,
        mat,
        isSprite: true,
        type: 'smoke',
        blackbody: false,
        smokeDark: false,
        emberLit: false,
        easeOut: false,
        fadeIn: false,
        drag: 0,
        spinSpeed: 0,
        bounce: 0.35,
        trailsSmoke: false,
        trailsFire: false,
        trailTimer: 0,
        scaleAxis: new THREE.Vector3(1, 1, 1),
        velocity: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        startScale: 1,
        endScale: 1,
        startOpacity: 1,
        active: false,
      });
    }
    return pool;
  }

  const smokePool = createSpriteParticlePool(200, smokeCloudTextures, 0x262122);
  const fireCloudPool = createSpriteParticlePool(84, fireCloudTex, 0xffaa38);
  const blastGlowPool = createSpriteParticlePool(20, blastGlowTex, 0xfff3c8, { additive: true });
  const flashPool = createParticlePool(28, flashGeo, 0xffe48f, { depthWrite: false, additive: true });
  const fireballPool = createParticlePool(24, fireballGeo, 0xff9a3c, { depthWrite: false });
  const shockRingPool = createParticlePool(20, shockRingGeo, 0xffcc66, {
    side: THREE.DoubleSide,
    depthWrite: false,
    additive: true,
  });
  const sparkPool = createParticlePool(130, sparkStreakGeo, 0xffb84a, {
    depthWrite: false,
    additive: true,
  });
  const shardPool = createParticlePool(110, chipShardGeo, 0x4dff91, { depthWrite: true });
  const truckDebrisPool = createParticlePool(80, chunkDebrisGeo, 0x2a2d24, { depthWrite: true });
  const plateDebrisPool = createParticlePool(64, plateDebrisGeo, 0x30332a, { depthWrite: true });
  const wheelDebrisPool = createParticlePool(32, wheelGeo, 0x161719, { depthWrite: true });
  const craterPool = Array.from({ length: 24 }, () => {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x171210,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const mesh = new THREE.Mesh(craterGeo, mat);
    mesh.visible = false;
    missionRoot.add(mesh);
    return { mesh, mat };
  });
  let craterCursor = 0;

  const bbHot = new THREE.Color(0xfff4c2);
  const bbMid = new THREE.Color(0xff9b28);
  const bbOrange = new THREE.Color(0xff4210);
  const bbCoal = new THREE.Color(0x28100a);
  const smokeEmberCol = new THREE.Color(0x63351d);
  const smokeSootCol = new THREE.Color(0x231e20);
  const smokeHazeCol = new THREE.Color(0x6b5349);
  const dustStartCol = new THREE.Color(0xdca06d);
  const dustEndCol = new THREE.Color(0xb47952);

  function spawnScorchCrater(x, z, radius = 4.5) {
    const c = craterPool[craterCursor];
    craterCursor = (craterCursor + 1) % craterPool.length;
    const gy = getGroundHeight(x, z) + 0.1;
    c.mesh.position.set(x, gy, z);
    c.mesh.scale.setScalar(radius);
    c.mesh.visible = true;
  }

  function spawnFromPool(
    pool,
    type,
    x,
    y,
    z,
    colorHex,
    opacity,
    scale,
    endScale,
    maxAge,
    blackbody = false
  ) {
    let p = null;
    let oldest = pool[0];
    let maxFrac = -1;
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i];
      if (!item.active) {
        p = item;
        break;
      }
      const frac = item.age / item.maxAge;
      if (frac > maxFrac) {
        maxFrac = frac;
        oldest = item;
      }
    }
    if (!p) {
      p = oldest;
    } else {
      p.active = true;
      activeParticles.push(p);
    }

    p.type = type;
    p.blackbody = blackbody;
    p.easeOut = false;
    p.fadeIn = false;
    p.drag = 0;
    p.spinSpeed = 0;
    p.bounce = 0.35;
    p.trailsSmoke = false;
    p.trailsFire = false;
    p.trailTimer = 0;
    if (p.scaleAxis) p.scaleAxis.set(1, 1, 1);
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = scale;
    p.endScale = endScale;
    p.startOpacity = opacity;
    p.mat.color.setHex(colorHex);
    p.mat.opacity = opacity;
    p.mesh.position.set(x, y, z);
    if (p.isSprite) {
      p.mat.rotation = Math.random() * Math.PI * 2;
    } else {
      p.mesh.rotation.set(0, 0, 0);
    }
    p.mesh.scale.setScalar(scale);
    p.mesh.visible = true;
    return p;
  }

  // Pre-allocated Projectile Pools
  const cannonPool = Array.from({ length: 42 }, () => {
    const mesh = new THREE.Mesh(tracerGeo, tracerMat);
    mesh.visible = false;
    missionRoot.add(mesh);
    return {
      type: 'cannon',
      mesh,
      prevPos: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 1.8,
      target: null,
      smokeTimer: 0,
      active: false,
    };
  });

  const enemyFlakPool = Array.from({ length: 36 }, () => {
    const mesh = new THREE.Mesh(flakGeo, flakMat);
    mesh.visible = false;
    missionRoot.add(mesh);
    return {
      type: 'enemy',
      mesh,
      prevPos: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 2.8,
      target: null,
      smokeTimer: 0,
      active: false,
    };
  });

  const rocketPool = Array.from({ length: 20 }, () => {
    const rocketGroup = new THREE.Group();
    const body = new THREE.Mesh(rocketBodyGeo, rocketBodyMat);
    const nose = new THREE.Mesh(rocketConeGeo, rocketConeMat);
    nose.position.z = 0.82;
    const plume = new THREE.Mesh(missilePlumeGeo, missilePlumeMat);
    plume.scale.setScalar(0.65);
    plume.position.z = -1.05;
    rocketGroup.add(body, nose, plume);
    rocketGroup.visible = false;
    missionRoot.add(rocketGroup);
    return {
      type: 'rocket',
      mesh: rocketGroup,
      prevPos: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 3.0,
      target: null,
      smokeTimer: 0,
      active: false,
    };
  });

  const missilePool = Array.from({ length: 10 }, () => {
    const missileGroup = new THREE.Group();
    const body = new THREE.Mesh(missileBodyGeo, missileBodyMat);
    const nose = new THREE.Mesh(missileConeGeo, missileConeMat);
    nose.position.z = 1.15;
    const plume = new THREE.Mesh(missilePlumeGeo, missilePlumeMat);
    plume.position.z = -1.5;
    missileGroup.add(body, nose, plume);
    missileGroup.visible = false;
    missionRoot.add(missileGroup);
    return {
      type: 'missile',
      mesh: missileGroup,
      plume,
      prevPos: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 4.5,
      target: null,
      smokeTimer: 0,
      active: false,
    };
  });

  function acquireProjectile(pool) {
    let proj = null;
    let oldest = pool[0];
    let maxFrac = -1;
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i];
      if (!item.active) {
        proj = item;
        break;
      }
      const frac = item.age / item.maxAge;
      if (frac > maxFrac) {
        maxFrac = frac;
        oldest = item;
      }
    }
    if (!proj) {
      proj = oldest;
    } else {
      proj.active = true;
      activeProjectiles.push(proj);
    }
    return proj;
  }

  function spawnSmoke(x, y, z, scale = 1.0, dark = true, life = 1.6, vyBoost = 0, emberLit = false) {
    const p = spawnFromPool(
      smokePool,
      'smoke',
      x,
      y,
      z,
      dark ? (emberLit ? 0x63351d : 0x231e20) : 0xdca06d,
      dark ? 0.84 : 0.48,
      scale * 2.4,
      scale * 7.6,
      life
    );
    p.smokeDark = dark;
    p.emberLit = dark && emberLit;
    p.easeOut = true;
    p.fadeIn = true;
    p.drag = 0.65;
    p.spinSpeed = (Math.random() - 0.5) * 0.72;
    p.velocity.set(
      (Math.random() - 0.5) * 3.8,
      3.8 + Math.random() * 4.8 + vyBoost,
      (Math.random() - 0.5) * 3.8
    );
    return p;
  }

  function spawnBlastSparks(pos, count = 24, speedScale = 1.0) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (14 + Math.random() * 28) * speedScale;
      const vy = (10 + Math.random() * 24) * speedScale;
      const sp = spawnFromPool(
        sparkPool,
        'spark',
        pos.x + (Math.random() - 0.5) * 1.6,
        pos.y + 1.5 + Math.random() * 1.4,
        pos.z + (Math.random() - 0.5) * 1.6,
        i % 3 === 0 ? 0xfff5c0 : 0xff9a2e,
        0.98,
        0.85 + Math.random() * 0.65,
        0.2,
        0.65 + Math.random() * 0.75,
        true
      );
      sp.velocity.set(Math.cos(ang) * spd, vy, Math.sin(ang) * spd);
    }
  }

  function spawnMuzzleFlash(pos) {
    const p = spawnFromPool(
      flashPool,
      'flash',
      pos.x,
      pos.y,
      pos.z,
      0xffe48f,
      0.95,
      1.0,
      0.2,
      0.06
    );
    p.velocity.set(0, 0, 0);
  }

  function spawnImpactSparks(pos, scale = 1.0) {
    const fb = spawnFromPool(
      fireballPool,
      'flash',
      pos.x,
      pos.y,
      pos.z,
      0xfff4c2,
      0.95,
      0.9 * scale,
      3.6 * scale,
      0.28,
      true
    );
    fb.velocity.set(0, 2.2, 0);
    spawnSmoke(pos.x, pos.y + 0.5, pos.z, 1.15 * scale, false, 0.95, scale * 2.5);
  }

  function spawnSandGeyser(pos, scale = 1.0) {
    for (let i = 0; i < 4; i++) {
      spawnSmoke(
        pos.x + (Math.random() - 0.5) * 2.2,
        pos.y + 0.4 + i * 0.9,
        pos.z + (Math.random() - 0.5) * 2.2,
        1.1 * scale,
        false,
        1.25 + Math.random() * 0.4,
        (7 + i * 2.8) * scale
      );
    }
    triggerBlastLight(pos, 16 * scale, 0.24);
  }

  function spawnTruckExplosion(pos, isAA = false) {
    // Per-explosion randomized blast profile so no two detonations look the same
    const blastScale = 0.82 + Math.random() * 0.56;
    const blowoutAng = Math.random() * Math.PI * 2;
    const blowoutDirX = Math.cos(blowoutAng);
    const blowoutDirZ = Math.sin(blowoutAng);
    const leanX = (Math.random() - 0.5) * 6.5 + blowoutDirX * 2.5;
    const leanZ = (Math.random() - 0.5) * 6.5 + blowoutDirZ * 2.5;

    triggerBlastLight(pos, 36 + Math.random() * 18, 0.38 + Math.random() * 0.22);
    spawnScorchCrater(pos.x, pos.z, (5.2 + Math.random() * 2.4) * blastScale);

    // 1. Blinding white-hot additive ignition flash core
    const glow = spawnFromPool(
      blastGlowPool,
      'flash',
      pos.x + (Math.random() - 0.5) * 1.2,
      pos.y + 2.2 + Math.random() * 1.2,
      pos.z + (Math.random() - 0.5) * 1.2,
      0xfff6d2,
      1.0,
      (5.5 + Math.random() * 3.0) * blastScale,
      (28.0 + Math.random() * 14.0) * blastScale,
      0.22 + Math.random() * 0.14
    );
    glow.easeOut = true;
    glow.velocity.set(leanX * 0.25, 2.5 + Math.random() * 2.5, leanZ * 0.25);

    // 2. Asymmetric billowing multi-lobe turbulent blackbody fireball
    const lobeCount = 7 + Math.floor(Math.random() * 6);
    for (let i = 0; i < lobeCount; i++) {
      const ang = (i / lobeCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.85;
      const bias = 1 + Math.max(0, Math.cos(ang - blowoutAng)) * 0.65;
      const dist = (0.6 + Math.random() * 3.2) * bias;
      const ox = Math.cos(ang) * dist;
      const oz = Math.sin(ang) * dist;
      const fb = spawnFromPool(
        fireCloudPool,
        'fire',
        pos.x + ox,
        pos.y + 1.5 + Math.random() * 2.4,
        pos.z + oz,
        0xfff4c2,
        0.92 + Math.random() * 0.07,
        (3.5 + Math.random() * 3.2) * blastScale,
        (13.5 + Math.random() * 10.5) * blastScale * (0.85 + bias * 0.18),
        0.72 + Math.random() * 0.68,
        true
      );
      fb.easeOut = true;
      fb.drag = 1.8 + Math.random() * 1.3;
      fb.spinSpeed = (Math.random() - 0.5) * 3.0;
      fb.velocity.set(
        ox * (3.6 + Math.random() * 3.2),
        (5.0 + Math.random() * 11.0) * blastScale,
        oz * (3.6 + Math.random() * 3.2)
      );
    }

    // Rising leaning fiery mushroom stem & thermal crown
    const stemCount = 4 + Math.floor(Math.random() * 4);
    for (let i = 0; i < stemCount; i++) {
      const ox = (Math.random() - 0.5) * 2.8;
      const oz = (Math.random() - 0.5) * 2.8;
      const stem = spawnFromPool(
        fireCloudPool,
        'fire',
        pos.x + ox,
        pos.y + 2.0 + i * (1.2 + Math.random() * 0.9),
        pos.z + oz,
        0xfff4c2,
        0.94,
        (3.8 + i * 0.6 + Math.random() * 1.4) * blastScale,
        (15.0 + Math.random() * 9.0) * blastScale,
        0.92 + i * 0.14 + Math.random() * 0.35,
        true
      );
      stem.easeOut = true;
      stem.drag = 1.2 + Math.random() * 0.6;
      stem.spinSpeed = (Math.random() - 0.5) * 2.4;
      stem.velocity.set(
        leanX * (0.35 + i * 0.14) + ox * 1.2,
        (11.5 + i * 3.8 + Math.random() * 5.0) * blastScale,
        leanZ * (0.35 + i * 0.14) + oz * 1.2
      );
    }

    // 3. Dual ground shockwave rings (randomized speed & radius)
    const innerRing = spawnFromPool(
      shockRingPool,
      'flash',
      pos.x,
      pos.y + 0.65,
      pos.z,
      0xffe08a,
      0.88 + Math.random() * 0.1,
      2.2,
      (24.0 + Math.random() * 12.0) * blastScale,
      0.38 + Math.random() * 0.18
    );
    innerRing.easeOut = true;
    innerRing.velocity.set(0, 0, 0);

    const outerRing = spawnFromPool(
      shockRingPool,
      'flash',
      pos.x,
      pos.y + 0.45,
      pos.z,
      0xd99258,
      0.52 + Math.random() * 0.16,
      2.8,
      (34.0 + Math.random() * 14.0) * blastScale,
      0.72 + Math.random() * 0.32
    );
    outerRing.easeOut = true;
    outerRing.velocity.set(0, 0, 0);

    // 4. High-velocity blazing spark & ember streaks
    spawnBlastSparks(pos, 20 + Math.floor(Math.random() * 16), blastScale);

    // 5. Flying truck tires/wheels chucked high & bouncing across the desert
    const wheelCount = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < wheelCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const highArc = Math.random() < 0.55;
      const speed = (highArc ? 9 + Math.random() * 15 : 16 + Math.random() * 20) * blastScale;
      const vy = (highArc ? 20 + Math.random() * 18 : 11 + Math.random() * 12) * blastScale;
      const w = spawnFromPool(
        wheelDebrisPool,
        'debris',
        pos.x + Math.cos(ang) * (0.8 + Math.random() * 1.6),
        pos.y + 1.0 + Math.random() * 1.2,
        pos.z + Math.sin(ang) * (0.8 + Math.random() * 1.6),
        0x151618,
        1.0,
        1.05 + Math.random() * 0.25,
        0.95,
        3.4 + Math.random() * 1.6
      );
      w.bounce = 0.48 + Math.random() * 0.18;
      w.trailsSmoke = i < 2;
      w.trailTimer = Math.random() * 0.08;
      w.velocity.set(Math.cos(ang) * speed, vy, Math.sin(ang) * speed);
      w.rotVel.set(
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 18
      );
    }

    // 6. Twisted armor / hood / tailgate metal plates cartwheeling out
    const plateCount = 6 + Math.floor(Math.random() * 5);
    const hullColors = isAA
      ? [0x3a3425, 0x26241f, 0x453b28, 0x1d1b18]
      : [0x2f3822, 0x22281c, 0x3c3424, 0x1a1c19];
    for (let i = 0; i < plateCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const bias = 1 + Math.max(0, Math.cos(ang - blowoutAng)) * 0.5;
      const speed = (10 + Math.random() * 24) * bias * blastScale;
      const vy = (12 + Math.random() * 24) * blastScale;
      const plate = spawnFromPool(
        plateDebrisPool,
        'debris',
        pos.x + (Math.random() - 0.5) * 2.4,
        pos.y + 1.4 + Math.random() * 1.8,
        pos.z + (Math.random() - 0.5) * 2.4,
        hullColors[i % hullColors.length],
        1.0,
        0.75 + Math.random() * 0.65,
        0.65,
        3.0 + Math.random() * 1.5
      );
      plate.scaleAxis.set(
        0.7 + Math.random() * 0.8,
        0.8 + Math.random() * 0.6,
        0.7 + Math.random() * 0.9
      );
      plate.bounce = 0.28 + Math.random() * 0.25;
      plate.trailsSmoke = i < 3;
      plate.trailsFire = i === 0;
      plate.trailTimer = Math.random() * 0.06;
      plate.velocity.set(Math.cos(ang) * speed, vy, Math.sin(ang) * speed);
      plate.rotVel.set(
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20
      );
    }

    // 7. Heavy tumbling structural wreckage chunks (varied non-uniform shapes, some smoking/flaming)
    const chunkCount = 9 + Math.floor(Math.random() * 6);
    for (let i = 0; i < chunkCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const mortar = Math.random() < 0.35;
      const speed = (mortar ? 5 + Math.random() * 12 : 11 + Math.random() * 22) * blastScale;
      const vy = (mortar ? 24 + Math.random() * 16 : 12 + Math.random() * 16) * blastScale;
      const chunk = spawnFromPool(
        truckDebrisPool,
        'debris',
        pos.x + (Math.random() - 0.5) * 2.6,
        pos.y + 1.5 + Math.random() * 1.6,
        pos.z + (Math.random() - 0.5) * 2.6,
        hullColors[Math.floor(Math.random() * hullColors.length)],
        1.0,
        0.65 + Math.random() * 0.75,
        0.55,
        3.0 + Math.random() * 1.8
      );
      chunk.scaleAxis.set(
        0.55 + Math.random() * 1.0,
        0.5 + Math.random() * 0.9,
        0.6 + Math.random() * 1.1
      );
      chunk.bounce = 0.26 + Math.random() * 0.28;
      chunk.trailsSmoke = i < 5;
      chunk.trailsFire = i < 2;
      chunk.trailTimer = Math.random() * 0.06;
      chunk.velocity.set(Math.cos(ang) * speed, vy, Math.sin(ang) * speed);
      chunk.rotVel.set(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16
      );
    }

    // 8. Flying illegal GPU silicon chip shards (glowing green) + fiery shrapnel
    const shardCount = 14 + Math.floor(Math.random() * 12);
    for (let i = 0; i < shardCount; i++) {
      const isChip = !isAA && i < Math.floor(shardCount * 0.55);
      const angle = Math.random() * Math.PI * 2;
      const speed = (10 + Math.random() * 28) * blastScale;
      const shard = spawnFromPool(
        shardPool,
        'debris',
        pos.x + (Math.random() - 0.5) * 1.8,
        pos.y + 2.0 + Math.random() * 1.6,
        pos.z + (Math.random() - 0.5) * 1.8,
        isChip ? 0x4dff91 : Math.random() < 0.5 ? 0xff7a28 : 0xffbe3b,
        1.0,
        isChip ? 0.95 + Math.random() * 0.45 : 0.6 + Math.random() * 0.6,
        0.25,
        1.8 + Math.random() * 1.3
      );
      shard.bounce = 0.35 + Math.random() * 0.25;
      shard.velocity.set(
        Math.cos(angle) * speed,
        (14 + Math.random() * 24) * blastScale,
        Math.sin(angle) * speed
      );
      shard.rotVel.set(
        (Math.random() - 0.5) * 22,
        (Math.random() - 0.5) * 22,
        (Math.random() - 0.5) * 22
      );
    }

    // 9. Towering oily black billowing smoke column + kicked-up desert sand collar
    const smokeCount = 9 + Math.floor(Math.random() * 6);
    for (let i = 0; i < smokeCount; i++) {
      const sm = spawnSmoke(
        pos.x + (Math.random() - 0.5) * 5.8,
        pos.y + 2.0 + i * (1.1 + Math.random() * 0.7),
        pos.z + (Math.random() - 0.5) * 5.8,
        (2.0 + Math.random() * 2.1) * blastScale,
        true,
        3.8 + Math.random() * 2.2,
        (4.2 + i * 1.25 + Math.random() * 3.0) * blastScale,
        i < 4
      );
      sm.velocity.x += leanX * 0.45;
      sm.velocity.z += leanZ * 0.45;
    }
    const dustCount = 4 + Math.floor(Math.random() * 4);
    for (let i = 0; i < dustCount; i++) {
      const ang = (i / dustCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.8;
      const dust = spawnSmoke(
        pos.x + Math.cos(ang) * (2.5 + Math.random() * 2.5),
        pos.y + 1.0 + Math.random() * 0.8,
        pos.z + Math.sin(ang) * (2.5 + Math.random() * 2.5),
        (1.7 + Math.random() * 1.3) * blastScale,
        false,
        2.0 + Math.random() * 1.2,
        0.5
      );
      const dSpd = (8 + Math.random() * 9) * blastScale;
      dust.velocity.x = Math.cos(ang) * dSpd;
      dust.velocity.z = Math.sin(ang) * dSpd;
      dust.velocity.y = 1.6 + Math.random() * 3.2;
      dust.drag = 1.4 + Math.random() * 0.6;
    }

    // 10. 1 to 3 staggered random secondary fuel/ammo cook-offs
    const cookCount = 1 + Math.floor(Math.random() * 3);
    let delay = 0.25 + Math.random() * 0.35;
    for (let c = 0; c < cookCount && cookOffs.length < 10; c++) {
      cookOffs.push({
        pos: new THREE.Vector3(
          pos.x + (Math.random() - 0.5) * 4.5,
          pos.y,
          pos.z + (Math.random() - 0.5) * 4.5
        ),
        timer: delay,
        isAA,
        scale: 0.65 + Math.random() * 0.55,
      });
      delay += 0.28 + Math.random() * 0.52;
    }
  }

  function initTrucks() {
    convoyAlert.clear();

    const reuse = trucks.length === TRUCK_COUNT;
    const tmpPos = { x: 0, z: 0 };
    const tmpAhead = { x: 0, z: 0 };
    let nextId = 1;
    let truckIdx = 0;

    for (const convoy of CONVOYS) {
      convoyAlert.set(convoy.id, 0);
      for (const cfg of convoy.spawns) {
        sampleConvoyXZ(convoy, cfg.progress, cfg.laneOffset, tmpPos);
        const nextY = getGroundHeight(tmpPos.x, tmpPos.z);
        sampleConvoyXZ(convoy, cfg.progress + convoy.dir * 6, cfg.laneOffset, tmpAhead);
        const dirX = tmpAhead.x - tmpPos.x;
        const dirZ = tmpAhead.z - tmpPos.z;
        const yaw = Math.atan2(-dirX, -dirZ);
        const maxHp = cfg.isAA ? AA_MAX_HP : HAULER_MAX_HP;

        if (reuse) {
          const truck = trucks[truckIdx++];
          truck.progress = cfg.progress;
          truck.laneOffset = cfg.laneOffset;
          truck.speed = convoy.baseSpeed;
          truck.hp = maxHp;
          truck.maxHp = maxHp;
          truck.destroyed = false;
          truck.smokeTimer = Math.random() * 0.5;
          truck.dustTimer = Math.random() * 0.3;
          truck.aaCooldown = 1.0 + Math.random() * 1.2;
          truck.aaBurstRemaining = 0;
          truck.aaBurstTimer = 0;

          truck.gpuGroup.visible = true;
          for (let p = 0; p < truck.wreckHideParts.length; p++) {
            truck.wreckHideParts[p].visible = true;
          }
          for (let w = 0; w < truck.wheels.length; w++) {
            truck.wheels[w].visible = true;
            truck.wheels[w].rotation.x = 0;
          }
          if (truck.turretYawGroup) {
            truck.turretYawGroup.rotation.y = 0;
          }
          if (truck.turretPitchGroup) {
            truck.turretPitchGroup.rotation.x = 0.35;
          }
          for (let m = 0; m < truck.chassisMaterials.length; m++) {
            truck.chassisMaterials[m].color.setHex(truck.origColors[m]);
            truck.chassisMaterials[m].roughness = truck.origRoughness[m];
          }
          truck.mesh.position.set(tmpPos.x, nextY, tmpPos.z);
          truck.mesh.rotation.y = yaw;
          truck.wreckFade = 0;
          truck.contactShadow.material = truckShadowMat;
          truck.contactShadow.scale.set(1, 1, 1);
          truck.contactShadow.visible = true;
          alignTruckShadowToSlope(truck.contactShadow, tmpPos.x, tmpPos.z, yaw);
        } else {
          const built = createArmyTruckMesh(cfg.isAA);
          built.group.position.set(tmpPos.x, nextY, tmpPos.z);
          built.group.rotation.y = yaw;
          alignTruckShadowToSlope(built.contactShadow, tmpPos.x, tmpPos.z, yaw);
          missionRoot.add(built.group);

          trucks.push({
            id: nextId++,
            convoyId: convoy.id,
            convoy,
            isAA: cfg.isAA,
            progress: cfg.progress,
            laneOffset: cfg.laneOffset,
            speed: convoy.baseSpeed,
            hp: maxHp,
            maxHp,
            destroyed: false,
            wreckFade: 0,
            mesh: built.group,
            wheels: built.wheels,
            gpuGroup: built.gpuGroup,
            turretYawGroup: built.turretYawGroup,
            turretPitchGroup: built.turretPitchGroup,
            wreckHideParts: built.wreckHideParts,
            contactShadow: built.contactShadow,
            chassisMaterials: built.chassisMaterials,
            origColors: built.origColors,
            origRoughness: built.origRoughness,
            smokeTimer: Math.random() * 0.5,
            dustTimer: Math.random() * 0.3,
            aaCooldown: 1.0 + Math.random() * 1.2,
            aaBurstRemaining: 0,
            aaBurstTimer: 0,
            position: built.group.position,
          });
        }
      }
    }
  }

  let missionMode = 'level1';

  const state = {
    mode: 'level1',
    levelTitle: "LEVEL 01 // JENSEN'S MISTAKE",
    totalTrucks: TRUCK_COUNT,
    remainingTrucks: TRUCK_COUNT,
    destroyedTrucks: 0,
    chipsVaporized: 0,
    elapsedTime: 0,
    complete: false,
    hitMarkerTimer: 0,
    killMessage: "LEVEL 01 // JENSEN'S MISTAKE — HOLD SPACE TO CLIMB OUT OF THE LAIR",
    killMessageTimer: 8.0,
    cameraShake: 0,
    gunHeat: 0,
    gunOverheated: false,
    lockProgress: 0,
  };

  let cannonCooldown = 0;
  let missileCooldown = 0;
  let salvoCooldown = 0;
  let salvoRemaining = 0;
  let salvoTimer = 0;
  let salvoTubeIdx = 0;
  let lockToneTimer = 0;
  const salvoAimPoint = new THREE.Vector3();
  const salvoForward = new THREE.Vector3();
  let barrelToggle = false;
  let lockingTruck = null;
  let currentLockedTruck = null;
  let convoyActive = false;

  initTrucks();

  function damageTruck(truck, amount, playerPos) {
    if (truck.destroyed) return;
    truck.hp = Math.max(0, truck.hp - amount);
    state.hitMarkerTimer = 0.16;
    convoyAlert.set(truck.convoyId, 1.0);

    if (truck.hp <= 0) {
      truck.destroyed = true;
      truck.wreckFade = 0;
      truck.speed = 0;
      truck.aaBurstRemaining = 0;
      truck.gpuGroup.visible = false;
      for (const part of truck.wreckHideParts) {
        part.visible = false;
      }
      for (const w of truck.wheels) {
        w.visible = false;
      }
      for (const m of truck.chassisMaterials) {
        m.color.setHex(0x181515);
        m.roughness = 0.95;
      }

      spawnTruckExplosion(truck.position, truck.isAA);
      const dist = playerPos ? playerPos.distanceTo(truck.position) : 60;
      if (audio && typeof audio.playExplosion === 'function') {
        audio.playExplosion(dist);
      }

      state.destroyedTrucks += 1;
      state.remainingTrucks = Math.max(0, TRUCK_COUNT - state.destroyedTrucks);
      const destroyedHaulers = trucks.reduce(
        (acc, t) => acc + (t.destroyed && !t.isAA ? 1 : 0),
        0
      );
      state.chipsVaporized = destroyedHaulers * CHIPS_PER_TRUCK;
      state.cameraShake = Math.max(state.cameraShake, clampShakeFromDist(dist));

      if (state.remainingTrucks === 0 && !state.complete) {
        state.complete = true;
        state.killMessage = 'ALL 3 CONVOYS ELIMINATED · 96,000 ILLEGAL GPUS VAPORIZED';
        state.killMessageTimer = 5.0;
        if (audio && typeof audio.playMissionComplete === 'function') {
          audio.playMissionComplete();
        }
      } else {
        const prefix = truck.isAA ? 'AA ESCORT DESTROYED' : `${truck.convoyId} TRUCK VAPORIZED`;
        state.killMessage = `${prefix} · ${state.remainingTrucks} REMAINING`;
        state.killMessageTimer = 2.6;
      }
    }
  }

  function clampShakeFromDist(dist) {
    return Math.max(0.08, Math.min(0.45, (1 - dist / 450) * 0.45));
  }

  function applySplashDamage(center, radius, maxDamage, playerPos, directTruck = null) {
    if (missionMode === 'freeflight') return;
    for (let i = 0; i < trucks.length; i++) {
      const truck = trucks[i];
      if (truck.destroyed || truck === directTruck) continue;
      _splashTarget.set(truck.position.x, truck.position.y + 2.0, truck.position.z);
      const dist = center.distanceTo(_splashTarget);
      if (dist <= radius) {
        const dmg = maxDamage * (1 - dist / radius);
        damageTruck(truck, dmg, playerPos);
      }
    }
  }

  function fireCannon(leftPos, rightPos, aimPoint) {
    if (cannonCooldown > 0 || state.gunOverheated) return false;
    // Preserve sub-frame remainder during sustained bursts so bullet cadence stays locked to audio
    cannonCooldown = Math.max(-CANNON_COOLDOWN * 0.5, cannonCooldown) + CANNON_COOLDOWN;
    barrelToggle = !barrelToggle;

    state.gunHeat = Math.min(1, state.gunHeat + 0.053);
    if (state.gunHeat >= 1) {
      state.gunOverheated = true;
      state.killMessage = '30MM CHAIN GUNS OVERHEATED — COOLING DOWN';
      state.killMessageTimer = Math.max(state.killMessageTimer, 1.5);
    }

    const muzzlePos = barrelToggle ? leftPos : rightPos;
    const dir = _tmpDir.subVectors(aimPoint, muzzlePos).normalize();
    const spread = 0.0045 + state.gunHeat * 0.018;
    dir.x += (Math.random() - 0.5) * spread;
    dir.y += (Math.random() - 0.5) * spread;
    dir.z += (Math.random() - 0.5) * spread;
    dir.normalize();

    const proj = acquireProjectile(cannonPool);
    proj.mesh.position.copy(muzzlePos);
    proj.mesh.lookAt(muzzlePos.x + dir.x * 10, muzzlePos.y + dir.y * 10, muzzlePos.z + dir.z * 10);
    proj.mesh.visible = true;
    proj.prevPos.copy(muzzlePos);
    proj.velocity.copy(dir).multiplyScalar(CANNON_SPEED);
    proj.age = 0;
    proj.maxAge = 2.2;
    proj.target = null;

    spawnMuzzleFlash(muzzlePos);
    if (audio && typeof audio.playCannonShot === 'function') {
      audio.playCannonShot();
    }
    return true;
  }

  function launchUnguidedRocket(launchPos, aimPt, forwardDir) {
    const dir = _tmpDir.subVectors(aimPt, launchPos);
    if (dir.lengthSq() < 1) {
      dir.copy(forwardDir);
    } else {
      dir.normalize();
    }
    dir.x += (Math.random() - 0.5) * 0.024;
    dir.y += (Math.random() - 0.5) * 0.018;
    dir.z += (Math.random() - 0.5) * 0.024;
    dir.normalize();

    const proj = acquireProjectile(rocketPool);
    proj.mesh.position.copy(launchPos);
    proj.mesh.lookAt(launchPos.x + dir.x * 10, launchPos.y + dir.y * 10, launchPos.z + dir.z * 10);
    proj.mesh.visible = true;
    proj.prevPos.copy(launchPos);
    proj.velocity.copy(dir).multiplyScalar(ROCKET_SPEED);
    proj.age = 0;
    proj.maxAge = 3.0;
    proj.target = null;
    proj.smokeTimer = 0;

    spawnMuzzleFlash(launchPos);
    if (audio && typeof audio.playRocketShot === 'function') {
      audio.playRocketShot();
    }
  }

  function fireMissile(ventralPos, aimPoint, lockedTruck, forwardDir) {
    // Guided AGM Missile when TADS has solid lock; otherwise rippled 4-rocket Hydra salvo
    const chosenTarget =
      lockedTruck && !lockedTruck.destroyed
        ? lockedTruck
        : currentLockedTruck && !currentLockedTruck.destroyed
          ? currentLockedTruck
          : null;

    if (chosenTarget) {
      if (missileCooldown > 0) return false;
      missileCooldown = MISSILE_COOLDOWN;

      const dir = _tmpDir.subVectors(aimPoint, ventralPos).normalize();
      const proj = acquireProjectile(missilePool);
      proj.mesh.position.copy(ventralPos);
      proj.mesh.lookAt(ventralPos.x + dir.x * 10, ventralPos.y + dir.y * 10, ventralPos.z + dir.z * 10);
      proj.mesh.visible = true;
      proj.plume.visible = false;
      proj.prevPos.copy(ventralPos);
      // Drop from ventral ADF pod before motor ignition
      proj.velocity.copy(dir).multiplyScalar(85);
      proj.velocity.y -= 7.5;
      proj.age = 0;
      proj.maxAge = 4.5;
      proj.target = chosenTarget;
      proj.smokeTimer = 0;

      if (audio && typeof audio.playMissileLaunch === 'function') {
        audio.playMissileLaunch();
      }
      return true;
    }

    if (salvoCooldown > 0 || salvoRemaining > 0) return false;
    salvoCooldown = SALVO_COOLDOWN;
    salvoRemaining = 4;
    salvoTimer = 0;
    salvoTubeIdx = 0;
    salvoAimPoint.copy(aimPoint);
    if (forwardDir) {
      salvoForward.copy(forwardDir);
    } else {
      salvoForward.subVectors(aimPoint, ventralPos).normalize();
    }
    launchUnguidedRocket(ventralPos, aimPoint, salvoForward);
    salvoRemaining -= 1;
    salvoTubeIdx += 1;
    salvoTimer = 0.085;
    state.cameraShake = Math.max(state.cameraShake, 0.09);
    return true;
  }

  const _tmpDir = new THREE.Vector3();
  const _tmpTarget = new THREE.Vector3();
  const _splashTarget = new THREE.Vector3();
  const _tmpAB = new THREE.Vector3();
  const _tmpAP = new THREE.Vector3();
  const _tmpNext = new THREE.Vector3();
  const _camForward = new THREE.Vector3();
  const _projVec = new THREE.Vector3();
  const _roadPos = { x: 0, z: 0 };
  const _roadAhead = { x: 0, z: 0 };
  const _salvoLeft = new THREE.Vector3();
  const _salvoRight = new THREE.Vector3();
  const _salvoVentral = new THREE.Vector3();
  const _salvoFwd = new THREE.Vector3();

  function update(dt, heliState, camera, onPlayerHit = null, getMuzzlesFn = null) {
    const clampedDt = Math.min(dt || 0, 0.05);
    const elapsed = state.elapsedTime;

    if (!state.complete) {
      state.elapsedTime += clampedDt;
    }
    if (cannonCooldown > -CANNON_COOLDOWN) {
      cannonCooldown = Math.max(-CANNON_COOLDOWN, cannonCooldown - clampedDt);
    }
    if (missileCooldown > 0) missileCooldown = Math.max(0, missileCooldown - clampedDt);
    if (salvoCooldown > 0) salvoCooldown = Math.max(0, salvoCooldown - clampedDt);
    if (lockToneTimer > 0) lockToneTimer = Math.max(0, lockToneTimer - clampedDt);
    if (state.hitMarkerTimer > 0) state.hitMarkerTimer = Math.max(0, state.hitMarkerTimer - clampedDt);
    if (state.killMessageTimer > 0) state.killMessageTimer = Math.max(0, state.killMessageTimer - clampedDt);
    if (state.cameraShake > 0) state.cameraShake = Math.max(0, state.cameraShake - clampedDt * 1.1);

    // Gun heat dissipation
    if (state.gunHeat > 0) {
      state.gunHeat = Math.max(0, state.gunHeat - 0.42 * clampedDt);
      if (state.gunOverheated && state.gunHeat <= 0.35) {
        state.gunOverheated = false;
      }
    }

    // Rippled unguided Hydra rocket salvo execution
    if (salvoRemaining > 0 && !heliState.crashed) {
      salvoTimer -= clampedDt;
      if (salvoTimer <= 0) {
        salvoTimer = 0.085;
        let launchPos = heliState.position;
        let fwd = salvoForward;
        if (typeof getMuzzlesFn === 'function') {
          getMuzzlesFn(_salvoLeft, _salvoRight, _salvoVentral, _salvoFwd);
          launchPos = salvoTubeIdx % 2 === 0 ? _salvoLeft : _salvoRight;
          fwd = _salvoFwd;
        }
        launchUnguidedRocket(launchPos, salvoAimPoint, fwd);
        salvoRemaining -= 1;
        salvoTubeIdx += 1;
      }
    } else if (heliState.crashed) {
      salvoRemaining = 0;
    }

    // Update blast PointLights
    for (let i = 0; i < blastLights.length; i++) {
      const bl = blastLights[i];
      if (bl.light.intensity > 0) {
        bl.age += clampedDt;
        const frac = Math.min(1, bl.age / bl.maxAge);
        bl.light.intensity = bl.peak * (1 - frac) * (1 - frac);
      }
    }

    // Delayed secondary fuel/ammo cook-off explosions
    for (let i = cookOffs.length - 1; i >= 0; i--) {
      const co = cookOffs[i];
      co.timer -= clampedDt;
      if (co.timer <= 0) {
        const sc = co.scale || 1.0;
        triggerBlastLight(co.pos, 26 * sc, 0.34);
        const coGlow = spawnFromPool(
          blastGlowPool,
          'flash',
          co.pos.x,
          co.pos.y + 2.0,
          co.pos.z,
          0xfff3c8,
          0.95,
          4.5 * sc,
          22.0 * sc,
          0.2 + Math.random() * 0.08
        );
        coGlow.easeOut = true;
        coGlow.velocity.set(0, 2.5, 0);

        const coLobes = 3 + Math.floor(Math.random() * 4);
        for (let j = 0; j < coLobes; j++) {
          const ox = (Math.random() - 0.5) * 3.4;
          const oz = (Math.random() - 0.5) * 3.4;
          const fb = spawnFromPool(
            fireCloudPool,
            'fire',
            co.pos.x + ox,
            co.pos.y + 1.5 + j * 0.55,
            co.pos.z + oz,
            0xfff4c2,
            0.94,
            (3.2 + Math.random() * 2.0) * sc,
            (12.0 + Math.random() * 6.5) * sc,
            0.65 + Math.random() * 0.4,
            true
          );
          fb.easeOut = true;
          fb.drag = 1.7 + Math.random() * 0.6;
          fb.spinSpeed = (Math.random() - 0.5) * 2.4;
          fb.velocity.set(ox * 3.0, (8.5 + Math.random() * 8.5) * sc, oz * 3.0);
        }
        spawnBlastSparks(co.pos, 10 + Math.floor(Math.random() * 12), 0.85 * sc);
        for (let j = 0; j < 3; j++) {
          spawnSmoke(
            co.pos.x + (Math.random() - 0.5) * 3.4,
            co.pos.y + 2.2 + j * 1.1,
            co.pos.z + (Math.random() - 0.5) * 3.4,
            (1.6 + Math.random() * 1.2) * sc,
            true,
            2.6 + Math.random() * 1.0,
            3.8 * sc
          );
        }
        // Chuck out extra flaming metal plates & chunks on secondary cook-off
        const extraChunks = 2 + Math.floor(Math.random() * 3);
        for (let j = 0; j < extraChunks; j++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = (9 + Math.random() * 18) * sc;
          const c = spawnFromPool(
            j % 2 === 0 ? plateDebrisPool : truckDebrisPool,
            'debris',
            co.pos.x,
            co.pos.y + 1.6,
            co.pos.z,
            co.isAA ? 0x353023 : 0x2a3120,
            1.0,
            (0.65 + Math.random() * 0.55) * sc,
            0.55,
            2.6 + Math.random() * 1.2
          );
          c.trailsSmoke = true;
          c.trailsFire = j === 0;
          c.bounce = 0.3 + Math.random() * 0.25;
          c.velocity.set(Math.cos(ang) * spd, (14 + Math.random() * 16) * sc, Math.sin(ang) * spd);
          c.rotVel.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
        }
        for (let j = 0; j < 7; j++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = (8 + Math.random() * 16) * sc;
          const shard = spawnFromPool(
            shardPool,
            'debris',
            co.pos.x,
            co.pos.y + 1.8,
            co.pos.z,
            co.isAA ? 0xff9a3c : 0x4dff91,
            1.0,
            0.9,
            0.25,
            1.2 + Math.random() * 0.5
          );
          shard.velocity.set(Math.cos(ang) * spd, 12 + Math.random() * 14, Math.sin(ang) * spd);
          shard.rotVel.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
        }
        if (audio && typeof audio.playExplosion === 'function') {
          audio.playExplosion(heliState.position.distanceTo(co.pos));
        }
        cookOffs.splice(i, 1);
      }
    }

    const playerPos = heliState.position;

    if (!convoyActive) {
      if (heliState.hasExitedLair) {
        convoyActive = true;
        if (!state.complete) {
          state.killMessage =
            missionMode === 'freeflight'
              ? 'FREE FLIGHT // CANYON RECON — WEAPONS HOT · PRESS ESC FOR MENU'
              : '3 CONVOYS DETECTED (ALPHA · BRAVO · GAMMA) — WATCH FOR AA ESCORTS';
          state.killMessageTimer = 5.5;
        }
      } else {
        state.killMessage =
          missionMode === 'freeflight'
            ? 'FREE FLIGHT // CANYON RECON — HOLD SPACE TO CLIMB OUT OF THE LAIR'
            : "LEVEL 01 // JENSEN'S MISTAKE — HOLD SPACE TO CLIMB OUT OF THE LAIR";
        state.killMessageTimer = Math.max(state.killMessageTimer, 1.0);
      }
    }

    // Decay convoy panic alerts & update all 3 convoys (skip in freeflight or inside Lair)
    if (convoyActive && missionMode !== 'freeflight') {
      for (let c = 0; c < CONVOYS.length; c++) {
        const cid = CONVOYS[c].id;
        const al = convoyAlert.get(cid) || 0;
        if (al > 0) {
          convoyAlert.set(cid, Math.max(0, al - clampedDt / 18));
        }
      }

      // 1. Update all 3 convoys & AA escort turrets
      for (let tIdx = 0; tIdx < trucks.length; tIdx++) {
        const truck = trucks[tIdx];
        if (truck.destroyed) {
          if (truck.wreckFade < 1.0) {
            truck.wreckFade = Math.min(1.0, truck.wreckFade + clampedDt / 0.65);
            const sx = 1.0 - truck.wreckFade * 0.24;
            const sz = 1.0 - truck.wreckFade * 0.28;
            truck.contactShadow.scale.set(sx, 1, sz);
            if (truck.wreckFade >= 0.35 && truck.contactShadow.material !== truckShadowWreckMat) {
              truck.contactShadow.material = truckShadowWreckMat;
            }
          }
          const rdx = truck.position.x - playerPos.x;
          const rdz = truck.position.z - playerPos.z;
          if (rdx * rdx + rdz * rdz < 902500) {
            truck.smokeTimer -= clampedDt;
            if (truck.smokeTimer <= 0) {
              truck.smokeTimer = 0.26 + Math.random() * 0.2;
              spawnSmoke(
                truck.position.x + (Math.random() - 0.5) * 1.8,
                truck.position.y + 2.0,
                truck.position.z + (Math.random() - 0.5) * 1.8,
                1.55,
                true,
                3.6,
                2.8,
                true
              );
              // Live flickering wreckage flame
              const flame = spawnFromPool(
                fireCloudPool,
                'fire',
                truck.position.x + (Math.random() - 0.5) * 1.4,
                truck.position.y + 1.35,
                truck.position.z + (Math.random() - 0.5) * 1.4,
                0xffb23a,
                0.85,
                2.2 + Math.random() * 1.0,
                4.8 + Math.random() * 1.8,
                0.55 + Math.random() * 0.25,
                true
              );
              flame.easeOut = true;
              flame.drag = 1.2;
              flame.spinSpeed = (Math.random() - 0.5) * 2.5;
              flame.velocity.set((Math.random() - 0.5) * 1.4, 4.2 + Math.random() * 2.5, (Math.random() - 0.5) * 1.4);
            }
          }
          continue;
        }

        const convoy = truck.convoy;
        const alert = convoyAlert.get(convoy.id) || 0;
        const effSpeed = convoy.baseSpeed * (1 + alert * 0.35);
        truck.speed = effSpeed;

        truck.progress += convoy.dir * effSpeed * clampedDt;
        if (
          (convoy.dir < 0 && truck.progress < convoy.loopEnd) ||
          (convoy.dir > 0 && truck.progress > convoy.loopEnd)
        ) {
          truck.progress = convoy.loopStart;
        }

        const weave = alert > 0.05 ? Math.sin(elapsed * 1.1 + truck.id) * 6.0 * alert : 0;
        const effLane = truck.laneOffset + weave;

        sampleConvoyXZ(convoy, truck.progress, effLane, _roadPos);
        const nextY = getGroundHeight(_roadPos.x, _roadPos.z);

        sampleConvoyXZ(convoy, truck.progress + convoy.dir * 6, effLane, _roadAhead);
        const dirX = _roadAhead.x - _roadPos.x;
        const dirZ = _roadAhead.z - _roadPos.z;
        const truckYaw = Math.atan2(-dirX, -dirZ);

        truck.mesh.position.set(_roadPos.x, nextY, _roadPos.z);
        truck.mesh.rotation.y = truckYaw;
        alignTruckShadowToSlope(truck.contactShadow, _roadPos.x, _roadPos.z, truckYaw);

        // Spin 6 wheels
        const wheelSpin = (effSpeed / 0.62) * clampedDt;
        for (let w = 0; w < truck.wheels.length; w++) {
          truck.wheels[w].rotation.x -= wheelSpin;
        }

        const rdx = _roadPos.x - playerPos.x;
        const rdz = _roadPos.z - playerPos.z;
        const pDistSq = rdx * rdx + rdz * rdz;

        // AA Gun-Truck turret tracking & rapid 5-round predictive flak bursts
        if (
          truck.isAA &&
          truck.turretYawGroup &&
          heliState.hasExitedLair &&
          !heliState.crashed
        ) {
          const dx = playerPos.x - _roadPos.x;
          const dy = playerPos.y + 0.4 - (nextY + 2.2);
          const dz = playerPos.z - _roadPos.z;
          const horizSq = dx * dx + dz * dz;
          const distSq = horizSq + dy * dy;

          if (distSq < 562500 && distSq > 324) {
            const dist = Math.sqrt(distSq);
            const horizDist = Math.sqrt(horizSq);
            const targetWorldYaw = Math.atan2(-dx, -dz);
            truck.turretYawGroup.rotation.y = targetWorldYaw - truckYaw;
            if (truck.turretPitchGroup) {
              truck.turretPitchGroup.rotation.x = THREE.MathUtils.clamp(
                Math.atan2(dy, horizDist),
                0.05,
                1.15
              );
            }

            if (truck.aaBurstRemaining > 0) {
              truck.aaBurstTimer -= clampedDt;
              if (truck.aaBurstTimer <= 0) {
                truck.aaBurstTimer = 0.085;
                truck.aaBurstRemaining -= 1;

                const tFlight = dist / ENEMY_FLAK_SPEED;
                const vel = heliState.velocity;
                _tmpTarget.set(
                  playerPos.x + vel.x * tFlight * 0.78,
                  playerPos.y + vel.y * tFlight * 0.65,
                  playerPos.z + vel.z * tFlight * 0.78
                );
                const muzzleX = _roadPos.x;
                const muzzleY = nextY + 2.55;
                const muzzleZ = _roadPos.z;
                _tmpDir.set(_tmpTarget.x - muzzleX, _tmpTarget.y - muzzleY, _tmpTarget.z - muzzleZ).normalize();
                _tmpDir.x += (Math.random() - 0.5) * 0.032;
                _tmpDir.y += (Math.random() - 0.5) * 0.026;
                _tmpDir.z += (Math.random() - 0.5) * 0.032;
                _tmpDir.normalize();

                const flak = acquireProjectile(enemyFlakPool);
                flak.mesh.position.set(muzzleX, muzzleY, muzzleZ);
                flak.mesh.lookAt(
                  muzzleX + _tmpDir.x * 10,
                  muzzleY + _tmpDir.y * 10,
                  muzzleZ + _tmpDir.z * 10
                );
                flak.mesh.visible = true;
                flak.prevPos.set(muzzleX, muzzleY, muzzleZ);
                flak.velocity.copy(_tmpDir).multiplyScalar(ENEMY_FLAK_SPEED);
                flak.age = 0;
                flak.maxAge = 2.9;
                flak.target = null;

                spawnMuzzleFlash(flak.mesh.position);
              }
            } else {
              truck.aaCooldown -= clampedDt;
              if (truck.aaCooldown <= 0) {
                truck.aaCooldown = 1.05 + Math.random() * 0.45;
                truck.aaBurstRemaining = 5;
                truck.aaBurstTimer = 0;
              }
            }
          }
        }

        // Dust behind moving convoy or dark smoke if damaged (distance-gated)
        if (pDistSq < 422500) {
          truck.dustTimer -= clampedDt;
          if (truck.dustTimer <= 0) {
            truck.dustTimer = 0.25 + Math.random() * 0.2;
            const dLen = Math.hypot(dirX, dirZ) || 1;
            if (truck.hp < truck.maxHp * 0.5) {
              spawnSmoke(_roadPos.x, nextY + 2.3, _roadPos.z, 1.15, true, 1.4);
            } else {
              spawnSmoke(
                _roadPos.x - (dirX / dLen) * 4.3,
                nextY + 0.6,
                _roadPos.z - (dirZ / dLen) * 4.3,
                0.75,
                false,
                0.85
              );
            }
          }
        }
      }
    }

    // 2. Update pooled projectiles (player guns/rockets/missiles + enemy AA flak)
    for (let i = activeProjectiles.length - 1; i >= 0; i--) {
      const proj = activeProjectiles[i];
      proj.age += clampedDt;
      proj.prevPos.copy(proj.mesh.position);

      if (proj.type === 'missile') {
        if (proj.age >= 0.15) {
          proj.plume.visible = true;
          if (proj.target && !proj.target.destroyed) {
            _tmpTarget
              .set(proj.target.position.x, proj.target.position.y + 2.0, proj.target.position.z)
              .sub(proj.mesh.position)
              .normalize();
            const curDir = _tmpDir.copy(proj.velocity).normalize();
            curDir.lerp(_tmpTarget, Math.min(1, 3.6 * clampedDt)).normalize();
            proj.velocity.copy(curDir).multiplyScalar(MISSILE_SPEED);
            proj.mesh.lookAt(
              proj.mesh.position.x + curDir.x * 10,
              proj.mesh.position.y + curDir.y * 10,
              proj.mesh.position.z + curDir.z * 10
            );
          } else {
            const curSpd = proj.velocity.length();
            if (curSpd < MISSILE_SPEED) {
              proj.velocity.multiplyScalar(MISSILE_SPEED / Math.max(1, curSpd));
            }
          }
        }
        proj.smokeTimer -= clampedDt;
        if (proj.smokeTimer <= 0) {
          proj.smokeTimer = 0.035;
          spawnSmoke(proj.mesh.position.x, proj.mesh.position.y, proj.mesh.position.z, 0.45, false, 0.6);
        }
      } else if (proj.type === 'rocket') {
        proj.velocity.y -= 9.0 * clampedDt;
        proj.mesh.lookAt(
          proj.mesh.position.x + proj.velocity.x,
          proj.mesh.position.y + proj.velocity.y,
          proj.mesh.position.z + proj.velocity.z
        );
        proj.smokeTimer -= clampedDt;
        if (proj.smokeTimer <= 0) {
          proj.smokeTimer = 0.04;
          spawnSmoke(proj.mesh.position.x, proj.mesh.position.y, proj.mesh.position.z, 0.5, false, 0.65);
        }
      }

      _tmpNext.copy(proj.mesh.position).addScaledVector(proj.velocity, clampedDt);
      let hit = false;

      if (proj.type === 'enemy') {
        if (!heliState.crashed) {
          if (
            closestDistSqSegmentToPoint(proj.prevPos, _tmpNext, playerPos, _tmpAB, _tmpAP) <=
            4.8 * 4.8
          ) {
            if (typeof onPlayerHit === 'function') {
              onPlayerHit(14, _tmpNext, 'SHOT DOWN — AA FLAK');
            }
            spawnImpactSparks(_tmpNext, 1.25);
            hit = true;
          }
        }
      } else if (missionMode !== 'freeflight') {
        // Player ordnance vs trucks
        const hitRadius = proj.type === 'missile' ? 6.4 : proj.type === 'rocket' ? 5.8 : 4.8;
        const hitRadiusSq = hitRadius * hitRadius;
        for (let t = 0; t < trucks.length; t++) {
          const truck = trucks[t];
          if (truck.destroyed) continue;
          _tmpTarget.set(truck.position.x, truck.position.y + 2.0, truck.position.z);
          if (
            closestDistSqSegmentToPoint(proj.prevPos, _tmpNext, _tmpTarget, _tmpAB, _tmpAP) <=
            hitRadiusSq
          ) {
            if (proj.type === 'missile') {
              damageTruck(truck, 220, playerPos);
              applySplashDamage(_tmpTarget, 18, 95, playerPos, truck);
              triggerBlastLight(_tmpTarget, 22, 0.3);
              spawnImpactSparks(_tmpTarget, 2.5);
            } else if (proj.type === 'rocket') {
              damageTruck(truck, 78, playerPos);
              applySplashDamage(_tmpTarget, 12, 52, playerPos, truck);
              triggerBlastLight(_tmpTarget, 18, 0.25);
              spawnImpactSparks(_tmpTarget, 1.8);
              if (audio && typeof audio.playExplosion === 'function') {
                audio.playExplosion(playerPos.distanceTo(_tmpTarget));
              }
            } else {
              damageTruck(truck, 36, playerPos);
              applySplashDamage(_tmpTarget, 6, 14, playerPos, truck);
              spawnImpactSparks(_tmpTarget, 0.95);
            }
            hit = true;
            break;
          }
        }
      }

      // Check ground impact (short-circuit above max mesa height)
      if (!hit && _tmpNext.y < 94) {
        const groundY = getGroundHeight(_tmpNext.x, _tmpNext.z);
        if (_tmpNext.y <= groundY + 0.35) {
          _tmpNext.y = groundY + 0.35;
          if (proj.type === 'missile') {
            applySplashDamage(_tmpNext, 18, 95, playerPos);
            spawnScorchCrater(_tmpNext.x, _tmpNext.z, 3.8);
            spawnImpactSparks(_tmpNext, 2.2);
            spawnSandGeyser(_tmpNext, 1.25);
            if (audio && typeof audio.playExplosion === 'function') {
              audio.playExplosion(playerPos.distanceTo(_tmpNext));
            }
          } else if (proj.type === 'rocket') {
            applySplashDamage(_tmpNext, 12, 52, playerPos);
            spawnScorchCrater(_tmpNext.x, _tmpNext.z, 2.6);
            spawnImpactSparks(_tmpNext, 1.5);
            spawnSandGeyser(_tmpNext, 1.0);
            if (audio && typeof audio.playExplosion === 'function') {
              audio.playExplosion(playerPos.distanceTo(_tmpNext));
            }
          } else {
            if (proj.type === 'cannon') {
              applySplashDamage(_tmpNext, 6, 14, playerPos);
            }
            spawnImpactSparks(_tmpNext, 0.75);
          }
          hit = true;
        }
      }

      if (hit || proj.age >= proj.maxAge) {
        proj.active = false;
        proj.mesh.visible = false;
        const lastProj = activeProjectiles.pop();
        if (i < activeProjectiles.length) {
          activeProjectiles[i] = lastProj;
        }
      } else {
        proj.mesh.position.copy(_tmpNext);
      }
    }

    // 3. Update pooled explosion, blackbody fireball, & smoke particles
    for (let i = activeParticles.length - 1; i >= 0; i--) {
      const p = activeParticles[i];
      p.age += clampedDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        const lastP = activeParticles.pop();
        if (i < activeParticles.length) {
          activeParticles[i] = lastP;
        }
        continue;
      }
      const t = p.age / p.maxAge;
      if (p.blackbody) {
        if (t < 0.22) {
          p.mat.color.copy(bbHot).lerp(bbMid, t / 0.22);
        } else if (t < 0.58) {
          p.mat.color.copy(bbMid).lerp(bbOrange, (t - 0.22) / 0.36);
        } else {
          p.mat.color.copy(bbOrange).lerp(bbCoal, (t - 0.58) / 0.42);
        }
      } else if (p.type === 'smoke') {
        if (p.smokeDark) {
          if (p.emberLit && t < 0.22) {
            p.mat.color.copy(smokeEmberCol).lerp(smokeSootCol, t / 0.22);
          } else {
            const hazeT = Math.max(0, (t - 0.38) / 0.62);
            p.mat.color.copy(smokeSootCol).lerp(smokeHazeCol, hazeT * 0.85);
          }
        } else {
          p.mat.color.copy(dustStartCol).lerp(dustEndCol, t);
        }
      }
      if (p.drag > 0) {
        const damp = Math.exp(-p.drag * clampedDt);
        p.velocity.x *= damp;
        p.velocity.z *= damp;
        if (p.type === 'fire' || p.type === 'smoke') {
          p.velocity.y *= Math.exp(-p.drag * 0.38 * clampedDt);
        }
      }
      if (p.type === 'smoke') {
        // Gentle Monument Valley crosswind curling rising plumes across the desert
        p.velocity.x += (3.2 - p.velocity.x) * Math.min(1, 0.35 * clampedDt);
        p.velocity.z += (-1.6 - p.velocity.z) * Math.min(1, 0.35 * clampedDt);
      }
      if (p.type === 'debris' || p.type === 'spark') {
        p.velocity.y -= (p.type === 'spark' ? 32 : 28) * clampedDt;
        p.mesh.position.addScaledVector(p.velocity, clampedDt);
        if (p.type === 'spark') {
          _tmpNext.copy(p.mesh.position).add(p.velocity);
          p.mesh.lookAt(_tmpNext);
        } else {
          p.mesh.rotation.x += p.rotVel.x * clampedDt;
          p.mesh.rotation.y += p.rotVel.y * clampedDt;
          p.mesh.rotation.z += p.rotVel.z * clampedDt;
          // Emit trailing smoke & flame puffs behind flying burning wreckage chunks
          if (p.trailsSmoke && t < 0.72) {
            p.trailTimer -= clampedDt;
            if (p.trailTimer <= 0) {
              p.trailTimer = 0.055 + Math.random() * 0.04;
              spawnSmoke(
                p.mesh.position.x,
                p.mesh.position.y,
                p.mesh.position.z,
                0.55 + (1 - t) * 0.35,
                true,
                0.85 + Math.random() * 0.4,
                0.5
              );
              if (p.trailsFire && t < 0.45) {
                const tf = spawnFromPool(
                  fireCloudPool,
                  'fire',
                  p.mesh.position.x,
                  p.mesh.position.y,
                  p.mesh.position.z,
                  0xffa832,
                  0.8,
                  1.1,
                  2.6,
                  0.28,
                  true
                );
                tf.easeOut = true;
                tf.velocity.set(0, 1.5, 0);
              }
            }
          }
        }
        if (p.mesh.position.y < 160) {
          const gy = getGroundHeight(p.mesh.position.x, p.mesh.position.z) + 0.15;
          if (p.mesh.position.y < gy) {
            p.mesh.position.y = gy;
            const bounce = p.bounce || 0.35;
            p.velocity.y = Math.abs(p.velocity.y) * (p.type === 'spark' ? 0.42 : bounce);
            p.velocity.x *= 0.68;
            p.velocity.z *= 0.68;
            if (p.type === 'debris') {
              p.rotVel.x += (Math.random() - 0.5) * 6;
              p.rotVel.z += (Math.random() - 0.5) * 6;
            }
          }
        }
      } else {
        p.mesh.position.addScaledVector(p.velocity, clampedDt);
        if (p.isSprite && p.spinSpeed !== 0) {
          p.mat.rotation += p.spinSpeed * clampedDt;
        }
      }
      const scaleT = p.easeOut ? 1 - Math.pow(1 - t, 3) : t;
      const s = p.startScale + (p.endScale - p.startScale) * scaleT;
      if (p.scaleAxis && !p.isSprite) {
        p.mesh.scale.set(s * p.scaleAxis.x, s * p.scaleAxis.y, s * p.scaleAxis.z);
      } else {
        p.mesh.scale.setScalar(s);
      }
      const fadeInMul = p.fadeIn ? Math.min(1, t / 0.14) : 1;
      const fadeOutMul =
        p.type === 'fire'
          ? Math.pow(1 - t, 1.35)
          : p.type === 'smoke'
            ? Math.pow(1 - t, 1.55)
            : 1 - t;
      p.mat.opacity = p.startOpacity * fadeInMul * fadeOutMul;
    }

    // Refresh TADS target lock acquisition
    if (camera) {
      updateTargetLock(camera, clampedDt);
    }
  }

  function updateTargetLock(camera, dt = 0.016) {
    if (!convoyActive || missionMode === 'freeflight') {
      lockingTruck = null;
      currentLockedTruck = null;
      state.lockProgress = 0;
      return;
    }
    camera.getWorldDirection(_camForward);
    let bestTruck = null;
    let bestScore = Infinity;
    const minCos = Math.cos((11 * Math.PI) / 180);

    for (let i = 0; i < trucks.length; i++) {
      const truck = trucks[i];
      if (truck.destroyed) continue;
      _tmpTarget.set(truck.position.x, truck.position.y + 2.0, truck.position.z).sub(camera.position);
      const dist = _tmpTarget.length();
      if (dist > 1350 || dist < 1) continue;
      _tmpTarget.divideScalar(dist);
      const cosAngle = _tmpTarget.dot(_camForward);
      if (cosAngle >= minCos) {
        const anglePenalty = (1 - cosAngle) * 3000;
        const score = dist + anglePenalty;
        if (score < bestScore) {
          bestScore = score;
          bestTruck = truck;
        }
      }
    }

    if (!bestTruck) {
      lockingTruck = null;
      currentLockedTruck = null;
      state.lockProgress = 0;
      return;
    }

    if (bestTruck !== lockingTruck) {
      lockingTruck = bestTruck;
      currentLockedTruck = null;
      state.lockProgress = 0.05;
    } else {
      const prevLocked = state.lockProgress >= 1;
      state.lockProgress = Math.min(1, state.lockProgress + dt / 0.55);
      if (state.lockProgress >= 1) {
        currentLockedTruck = lockingTruck;
        if (!prevLocked && audio && typeof audio.playLockTone === 'function') {
          audio.playLockTone(true);
        }
      } else if (lockToneTimer <= 0) {
        lockToneTimer = 0.22;
        if (audio && typeof audio.playLockTone === 'function') {
          audio.playLockTone(false);
        }
      }
    }
  }

  function getLockedTruck() {
    return currentLockedTruck;
  }

  const EMPTY_CONTACTS = [];
  const EMPTY_MARKERS = [];
  const hudMarkers = [];
  const markerPool = Array.from({ length: TRUCK_COUNT }, () => ({
    id: 0,
    sx: 0,
    sy: 0,
    onScreen: false,
    edgeAngle: 0,
    distMeters: 0,
    hpRatio: 1,
    isLocked: false,
    isAA: false,
    label: '',
  }));
  const radarContacts = Array.from({ length: TRUCK_COUNT }, () => ({
    x: 0,
    z: 0,
    destroyed: false,
    isLocked: false,
    isAA: false,
  }));
  const nearestOffscreenByConvoy = {
    ALPHA: { active: false, truck: null, sx: 0, sy: 0, dist: 0 },
    BRAVO: { active: false, truck: null, sx: 0, sy: 0, dist: 0 },
    GAMMA: { active: false, truck: null, sx: 0, sy: 0, dist: 0 },
  };
  const hudStateResult = {
    mode: state.mode,
    levelTitle: state.levelTitle,
    totalTrucks: TRUCK_COUNT,
    remainingTrucks: TRUCK_COUNT,
    destroyedTrucks: 0,
    chipsVaporized: 0,
    elapsedTime: 0,
    complete: false,
    hitMarkerTimer: 0,
    killMessage: '',
    killMessageTimer: 0,
    cameraShake: 0,
    gunHeat: 0,
    gunOverheated: false,
    lockProgress: 0,
    locked: false,
    markers: hudMarkers,
  };

  function getHudState(camera, width, height) {
    hudStateResult.mode = missionMode;
    if (!convoyActive || missionMode === 'freeflight') {
      currentLockedTruck = null;
      hudStateResult.totalTrucks = state.totalTrucks;
      hudStateResult.remainingTrucks = state.remainingTrucks;
      hudStateResult.destroyedTrucks = state.destroyedTrucks;
      hudStateResult.chipsVaporized = state.chipsVaporized;
      hudStateResult.elapsedTime = state.elapsedTime;
      hudStateResult.complete = state.complete;
      hudStateResult.hitMarkerTimer = state.hitMarkerTimer;
      hudStateResult.killMessage = state.killMessage;
      hudStateResult.killMessageTimer = state.killMessageTimer;
      hudStateResult.cameraShake = state.cameraShake;
      hudStateResult.gunHeat = state.gunHeat;
      hudStateResult.gunOverheated = state.gunOverheated;
      hudStateResult.lockProgress = state.lockProgress;
      hudStateResult.locked = false;
      hudStateResult.markers = EMPTY_MARKERS;
      return hudStateResult;
    }

    if (currentLockedTruck && currentLockedTruck.destroyed) {
      currentLockedTruck = null;
      lockingTruck = null;
      state.lockProgress = 0;
    }
    camera.getWorldDirection(_camForward);

    let markerCount = 0;
    const padX = 36;
    const padY = 44;
    for (let c = 0; c < CONVOYS.length; c++) {
      nearestOffscreenByConvoy[CONVOYS[c].id].active = false;
    }

    for (let i = 0; i < trucks.length; i++) {
      const truck = trucks[i];
      if (truck.destroyed) continue;
      _tmpTarget.set(truck.position.x, truck.position.y + 2.5, truck.position.z);
      const dist = camera.position.distanceTo(_tmpTarget);

      _tmpDir.copy(_tmpTarget).sub(camera.position).normalize();
      const inFront = _tmpDir.dot(_camForward) > 0;

      _projVec.copy(_tmpTarget).project(camera);
      let sx = (_projVec.x * 0.5 + 0.5) * width;
      let sy = (-_projVec.y * 0.5 + 0.5) * height;
      if (!inFront) {
        sx = width - sx;
        sy = height - sy;
      }

      const onScreen =
        inFront && sx >= padX && sx <= width - padX && sy >= padY && sy <= height - padY;

      if (!onScreen) {
        const bestOff = nearestOffscreenByConvoy[truck.convoyId];
        if (!bestOff.active || dist < bestOff.dist) {
          bestOff.active = true;
          bestOff.truck = truck;
          bestOff.sx = sx;
          bestOff.sy = sy;
          bestOff.dist = dist;
        }
        continue;
      }

      if (dist > 900 && truck !== currentLockedTruck && truck !== lockingTruck) {
        continue;
      }

      const isLocked = truck === currentLockedTruck;
      const isLocking = !isLocked && truck === lockingTruck && state.lockProgress > 0.05;
      const distM = Math.round(dist);
      const m = markerPool[markerCount];
      m.id = truck.id;
      m.sx = sx;
      m.sy = sy;
      m.onScreen = true;
      m.edgeAngle = 0;
      m.distMeters = distM;
      m.hpRatio = truck.hp / truck.maxHp;
      m.isLocked = isLocked;
      m.isAA = truck.isAA;
      m.label = isLocked
        ? `LOCK ${distM}M`
        : isLocking
          ? `LCK ${Math.round(state.lockProgress * 100)}%`
          : truck.isAA
            ? `AA ${distM}M`
            : `${distM}M`;
      hudMarkers[markerCount] = m;
      markerCount++;
    }

    // Add at most 1 nearest off-screen directional chevron per active convoy
    const cx = width * 0.5;
    const cy = height * 0.5;
    const maxDx = cx - padX;
    const maxDy = cy - padY;
    for (let c = 0; c < CONVOYS.length; c++) {
      const convoyId = CONVOYS[c].id;
      const entry = nearestOffscreenByConvoy[convoyId];
      if (!entry.active || entry.dist > 1150) continue;
      const dx = entry.sx - cx;
      const dy = entry.sy - cy;
      const edgeAngle = Math.atan2(dy, dx);
      const scale = Math.max(Math.abs(dx) / maxDx, Math.abs(dy) / maxDy, 1e-4);
      const distM = Math.round(entry.dist);
      const m = markerPool[markerCount];
      m.id = entry.truck.id;
      m.sx = cx + dx / scale;
      m.sy = cy + dy / scale;
      m.onScreen = false;
      m.edgeAngle = edgeAngle;
      m.distMeters = distM;
      m.hpRatio = entry.truck.hp / entry.truck.maxHp;
      m.isLocked = false;
      m.isAA = entry.truck.isAA;
      m.label = `${convoyId} ${distM}M`;
      hudMarkers[markerCount] = m;
      markerCount++;
    }

    hudMarkers.length = markerCount;

    hudStateResult.totalTrucks = state.totalTrucks;
    hudStateResult.remainingTrucks = state.remainingTrucks;
    hudStateResult.destroyedTrucks = state.destroyedTrucks;
    hudStateResult.chipsVaporized = state.chipsVaporized;
    hudStateResult.elapsedTime = state.elapsedTime;
    hudStateResult.complete = state.complete;
    hudStateResult.hitMarkerTimer = state.hitMarkerTimer;
    hudStateResult.killMessage = state.killMessage;
    hudStateResult.killMessageTimer = state.killMessageTimer;
    hudStateResult.cameraShake = state.cameraShake;
    hudStateResult.gunHeat = state.gunHeat;
    hudStateResult.gunOverheated = state.gunOverheated;
    hudStateResult.lockProgress = state.lockProgress;
    hudStateResult.locked = Boolean(currentLockedTruck);
    hudStateResult.markers = hudMarkers;
    return hudStateResult;
  }

  function reset(mode = missionMode) {
    missionMode = mode === 'freeflight' ? 'freeflight' : 'level1';
    state.mode = missionMode;

    for (let i = 0; i < activeProjectiles.length; i++) {
      const proj = activeProjectiles[i];
      proj.active = false;
      proj.mesh.visible = false;
    }
    activeProjectiles.length = 0;

    for (let i = 0; i < activeParticles.length; i++) {
      const p = activeParticles[i];
      p.active = false;
      p.mesh.visible = false;
    }
    activeParticles.length = 0;

    for (let i = 0; i < craterPool.length; i++) {
      craterPool[i].mesh.visible = false;
    }
    for (let i = 0; i < blastLights.length; i++) {
      blastLights[i].light.intensity = 0;
    }
    cookOffs.length = 0;

    lockingTruck = null;
    currentLockedTruck = null;
    cannonCooldown = 0;
    missileCooldown = 0;
    salvoCooldown = 0;
    salvoRemaining = 0;
    convoyActive = false;

    state.destroyedTrucks = 0;
    state.chipsVaporized = 0;
    state.elapsedTime = 0;
    state.complete = false;
    state.hitMarkerTimer = 0;
    state.cameraShake = 0;
    state.gunHeat = 0;
    state.gunOverheated = false;
    state.lockProgress = 0;

    if (missionMode === 'freeflight') {
      state.levelTitle = 'FREE FLIGHT // CANYON RECON';
      state.totalTrucks = 0;
      state.remainingTrucks = 0;
      state.killMessage = 'FREE FLIGHT // CANYON RECON — CLIMB OUT OF THE LAIR (HOLD SPACE)';
      state.killMessageTimer = 6.5;
      for (let i = 0; i < trucks.length; i++) {
        trucks[i].mesh.visible = false;
      }
    } else {
      state.levelTitle = "LEVEL 01 // JENSEN'S MISTAKE";
      state.totalTrucks = TRUCK_COUNT;
      state.remainingTrucks = TRUCK_COUNT;
      state.killMessage = "LEVEL 01 // JENSEN'S MISTAKE — HOLD SPACE TO CLIMB OUT OF THE LAIR";
      state.killMessageTimer = 8.0;
      initTrucks();
      for (let i = 0; i < trucks.length; i++) {
        trucks[i].mesh.visible = true;
      }
    }
  }

  function getRadarContacts() {
    if (!convoyActive || missionMode === 'freeflight') {
      return EMPTY_CONTACTS;
    }
    for (let i = 0; i < trucks.length; i++) {
      const truck = trucks[i];
      const entry = radarContacts[i];
      entry.x = truck.position.x;
      entry.z = truck.position.z;
      entry.destroyed = truck.destroyed;
      entry.isLocked = truck === currentLockedTruck;
      entry.isAA = truck.isAA;
    }
    return radarContacts;
  }

  const briefing = {
    code: 'LEVEL 01',
    title: "JENSEN'S MISTAKE",
    sector: 'MONUMENT CANYON · AIRWOLF LAIR',
    summary:
      'A heavily guarded smuggling convoy (ALPHA) is moving deep through the northern canyon hauling 32,000 black-market H200 GPUs under heavy dual AA gun-truck escort.',
    goals: [
      'Climb out of the Airwolf Lair chimney (HOLD SPACE) & retract landing gear (G)',
      'Search the outer northern canyon to locate and destroy the 6-truck convoy (4 haulers + 2 heavy AA escorts)',
      'LMB/J: 30mm Chain Guns · RMB/K: Hydra Rocket Salvo (Free-Aim) or AGM Missile (Locked)',
    ],
  };

  function spawnCrashExplosion(pos) {
    triggerBlastLight(pos, 26, 0.42);
    const fb = spawnFromPool(
      fireballPool,
      'flash',
      pos.x,
      pos.y + 1.5,
      pos.z,
      0xfff4c2,
      0.98,
      2.4,
      15.0,
      0.95,
      true
    );
    fb.velocity.set(0, 5.5, 0);

    const ring = spawnFromPool(
      shockRingPool,
      'flash',
      pos.x,
      pos.y + 0.5,
      pos.z,
      0xffb84d,
      0.88,
      2.0,
      24.0,
      0.78
    );
    ring.velocity.set(0, 0, 0);

    for (let i = 0; i < 14; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 10 + Math.random() * 20;
      const shard = spawnFromPool(
        shardPool,
        'debris',
        pos.x,
        pos.y + 1.8,
        pos.z,
        i % 3 === 0 ? 0xff7033 : 0x262628,
        1.0,
        0.95,
        0.3,
        1.6 + Math.random() * 0.7
      );
      shard.velocity.set(
        Math.cos(angle) * speed,
        12 + Math.random() * 18,
        Math.sin(angle) * speed
      );
      shard.rotVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
    }

    for (let i = 0; i < 6; i++) {
      spawnSmoke(
        pos.x + (Math.random() - 0.5) * 3.5,
        pos.y + 1.4 + i * 0.65,
        pos.z + (Math.random() - 0.5) * 3.5,
        2.0 + Math.random() * 1.3,
        true,
        2.4
      );
    }

    state.cameraShake = Math.max(state.cameraShake, 0.55);
  }

  function spawnCollisionSparks(pos, intensity = 0.6) {
    spawnImpactSparks(pos, 0.7 + intensity * 0.9);
    state.cameraShake = Math.max(state.cameraShake, 0.08 + intensity * 0.16);
  }

  function spawnWreckSmoke(pos) {
    spawnSmoke(
      pos.x + (Math.random() - 0.5) * 1.2,
      pos.y + 0.8,
      pos.z + (Math.random() - 0.5) * 1.2,
      1.35,
      true,
      2.0
    );
  }

  function canFireCannon() {
    return cannonCooldown <= 0 && !state.gunOverheated;
  }

  function isGunOverheated() {
    return state.gunOverheated;
  }

  function syncCannonTriggerReleased() {
    if (cannonCooldown < 0) {
      cannonCooldown = 0;
    }
  }

  function raycastTrucks(origin, dir, maxDist = 760, hitRadius = 5.0) {
    if (!convoyActive || missionMode === 'freeflight') return -1;
    let bestT = Infinity;
    const rSq = hitRadius * hitRadius;
    for (let i = 0; i < trucks.length; i++) {
      const truck = trucks[i];
      if (truck.destroyed) continue;
      const ocX = truck.position.x - origin.x;
      const ocY = truck.position.y + 1.8 - origin.y;
      const ocZ = truck.position.z - origin.z;
      const proj = ocX * dir.x + ocY * dir.y + ocZ * dir.z;
      if (proj < 12 || proj > maxDist || proj >= bestT) continue;
      const dSq = ocX * ocX + ocY * ocY + ocZ * ocZ - proj * proj;
      if (dSq <= rSq) {
        bestT = proj;
      }
    }
    return bestT < Infinity ? bestT : -1;
  }

  return {
    state,
    briefing,
    canFireCannon,
    isGunOverheated,
    syncCannonTriggerReleased,
    raycastTrucks,
    fireCannon,
    fireMissile,
    spawnCrashExplosion,
    spawnCollisionSparks,
    spawnWreckSmoke,
    getLockedTruck,
    getHudState,
    getRadarContacts,
    update,
    reset,
  };
}
