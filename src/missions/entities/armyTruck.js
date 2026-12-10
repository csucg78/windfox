import * as THREE from 'three';
import { ENEMY_FLAK_SPEED } from '../../combat/weapons.js';
import { createRadialShadowTexture } from '../../core/assets.js';
import {
  sampleCanyonCenterX,
  sampleEastCanyonZ,
  sampleWestCanyonZ,
} from '../../world/terrain.js';

export const CHIPS_PER_TRUCK = 8000;
export const HAULER_MAX_HP = 160;
export const AA_MAX_HP = 280;

export const LEVEL1_CONVOYS = [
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

export const RECOVERY_CONVOY_CFG = {
  id: 'RECOVERY',
  axis: 'z',
  dir: 1,
  baseSpeed: 21.0,
  loopStart: -2020,
  loopEnd: -1020,
  spawns: [
    { truckIdx: 0, progress: -1780, laneOffset: -7 },
    { truckIdx: 1, progress: -1845, laneOffset: 8 },
    { truckIdx: 2, progress: -1910, laneOffset: -8 },
    { truckIdx: 5, progress: -1975, laneOffset: 7 },
  ],
};

export function sampleConvoyXZ(convoy, progress, laneOffset, outVec) {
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
  ctx.strokeStyle = '#2e4a34';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 120, 120);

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

/**
 * Manages the procedural army truck & AA gun-truck convoy pool,
 * slope-aligned contact shadows, AI route driving, AA predictive flak bursts,
 * wreckage charring, and GPU disposal.
 */
export function createConvoySystem(parentGroup, getGroundHeight, vfx, weapons) {
  const gpuCrateTex = createGpuCrateTexture();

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
  const truckShadowGeo = new THREE.PlaneGeometry(5.0, 10.6);
  truckShadowGeo.rotateX(-Math.PI / 2);

  const sharedGeos = [
    chassisGeo,
    hoodGeo,
    cabGeo,
    windshieldGeo,
    bedFloorGeo,
    railGeo,
    tailgateGeo,
    crateGeo,
    ledBarGeo,
    lightGeo,
    wheelGeo,
    turretBaseGeo,
    turretBarrelGeo,
    aaStripeGeo,
    truckShadowGeo,
  ];

  const tireMat = new THREE.MeshStandardMaterial({ color: 0x161719, roughness: 0.9 });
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
  const headLightMat = new THREE.MeshBasicMaterial({ color: 0xffe09a });
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });

  const truckShadowTex = createRadialShadowTexture({
    size: 128,
    innerRadius: 8,
    outerRadius: 62,
    scaleX: 0.56,
    scaleY: 0.94,
    stops: [
      [0.0, 'rgba(14, 7, 5, 0.82)'],
      [0.58, 'rgba(18, 9, 6, 0.52)'],
      [0.84, 'rgba(22, 11, 7, 0.18)'],
      [1.0, 'rgba(22, 11, 7, 0.0)'],
    ],
  });
  truckShadowTex.colorSpace = THREE.SRGBColorSpace;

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

  const sharedMats = [
    tireMat,
    crateMat,
    gunmetalMat,
    beaconMat,
    aaBeaconMat,
    headLightMat,
    tailLightMat,
    truckShadowMat,
    truckShadowWreckMat,
  ];

  const _truckUp = new THREE.Vector3(0, 1, 0);
  const _truckLocalNormal = new THREE.Vector3(0, 1, 0);
  const _roadPos = { x: 0, z: 0 };
  const _roadAhead = { x: 0, z: 0 };
  const _tmpTarget = new THREE.Vector3();
  const _tmpDir = new THREE.Vector3();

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
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    _truckLocalNormal.set(wx * cosY - wz * sinY, wy, wx * sinY + wz * cosY).normalize();
    contactShadow.quaternion.setFromUnitVectors(_truckUp, _truckLocalNormal);
    contactShadow.position.y = 0.09 + (1 - wy) * 0.45;
  }

  function createArmyTruckMesh(isAA = false) {
    const group = new THREE.Group();
    const origColors = [isAA ? 0x4b422b : 0x3f4c2e, 0x262d1e, 0x142228];
    const origRoughness = [0.78, 0.82, 0.18];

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

    const freezeStatic = (m) => {
      m.matrixAutoUpdate = false;
      m.updateMatrix();
    };

    const chassis = new THREE.Mesh(chassisGeo, trimMat);
    chassis.position.set(0, 0.95, 0);
    group.add(chassis);
    freezeStatic(chassis);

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
  const convoyAlert = new Map();

  // Build the 6 reusable trucks once
  let nextId = 1;
  for (const convoy of LEVEL1_CONVOYS) {
    for (const cfg of convoy.spawns) {
      const built = createArmyTruckMesh(cfg.isAA);
      parentGroup.add(built.group);
      const maxHp = cfg.isAA ? AA_MAX_HP : HAULER_MAX_HP;
      trucks.push({
        id: nextId++,
        kind: 'truck',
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

  const recoveryTrucks = RECOVERY_CONVOY_CFG.spawns.map((s) => trucks[s.truckIdx]);

  function resetTruckVisuals(truck, convoy, progress, laneOffset, showGpuCrates) {
    sampleConvoyXZ(convoy, progress, laneOffset, _roadPos);
    const nextY = getGroundHeight(_roadPos.x, _roadPos.z);
    sampleConvoyXZ(convoy, progress + convoy.dir * 6, laneOffset, _roadAhead);
    const yaw = Math.atan2(-(_roadAhead.x - _roadPos.x), -(_roadAhead.z - _roadPos.z));
    const maxHp = truck.isAA ? AA_MAX_HP : HAULER_MAX_HP;

    truck.convoyId = convoy.id;
    truck.convoy = convoy;
    truck.progress = progress;
    truck.laneOffset = laneOffset;
    truck.speed = convoy.baseSpeed;
    truck.hp = maxHp;
    truck.maxHp = maxHp;
    truck.destroyed = false;
    truck.wreckFade = 0;
    truck.smokeTimer = Math.random() * 0.5;
    truck.dustTimer = Math.random() * 0.3;
    truck.aaCooldown = 1.0 + Math.random() * 1.2;
    truck.aaBurstRemaining = 0;
    truck.aaBurstTimer = 0;

    truck.gpuGroup.visible = showGpuCrates;
    for (let p = 0; p < truck.wreckHideParts.length; p++) {
      truck.wreckHideParts[p].visible = true;
    }
    for (let w = 0; w < truck.wheels.length; w++) {
      truck.wheels[w].visible = true;
      truck.wheels[w].rotation.x = 0;
    }
    if (truck.turretYawGroup) truck.turretYawGroup.rotation.y = 0;
    if (truck.turretPitchGroup) truck.turretPitchGroup.rotation.x = 0.35;
    for (let m = 0; m < truck.chassisMaterials.length; m++) {
      truck.chassisMaterials[m].color.setHex(truck.origColors[m]);
      truck.chassisMaterials[m].roughness = truck.origRoughness[m];
    }

    truck.mesh.position.set(_roadPos.x, nextY, _roadPos.z);
    truck.mesh.rotation.y = yaw;
    truck.contactShadow.material = truckShadowMat;
    truck.contactShadow.scale.set(1, 1, 1);
    truck.contactShadow.visible = true;
    alignTruckShadowToSlope(truck.contactShadow, _roadPos.x, _roadPos.z, yaw);
  }

  function hideAll() {
    convoyAlert.clear();
    for (let i = 0; i < trucks.length; i++) {
      trucks[i].mesh.visible = false;
    }
  }

  function setupLevel1Convoy() {
    convoyAlert.clear();
    let idx = 0;
    for (const convoy of LEVEL1_CONVOYS) {
      convoyAlert.set(convoy.id, 0);
      for (const cfg of convoy.spawns) {
        const truck = trucks[idx++];
        resetTruckVisuals(truck, convoy, cfg.progress, cfg.laneOffset, true);
        truck.mesh.visible = true;
      }
    }
  }

  function setupRecoveryConvoy() {
    hideAll();
    convoyAlert.set(RECOVERY_CONVOY_CFG.id, 0.45);
    for (let i = 0; i < RECOVERY_CONVOY_CFG.spawns.length; i++) {
      const cfg = RECOVERY_CONVOY_CFG.spawns[i];
      const truck = trucks[cfg.truckIdx];
      resetTruckVisuals(truck, RECOVERY_CONVOY_CFG, cfg.progress, cfg.laneOffset, false);
      truck.mesh.visible = true;
    }
  }

  function alertConvoy(convoyId) {
    convoyAlert.set(convoyId, 1.0);
  }

  function markTruckDestroyed(truck) {
    truck.destroyed = true;
    truck.wreckFade = 0;
    truck.speed = 0;
    truck.aaBurstRemaining = 0;
    truck.gpuGroup.visible = false;
    for (let i = 0; i < truck.wreckHideParts.length; i++) {
      truck.wreckHideParts[i].visible = false;
    }
    for (let i = 0; i < truck.wheels.length; i++) {
      truck.wheels[i].visible = false;
    }
    for (let i = 0; i < truck.chassisMaterials.length; i++) {
      truck.chassisMaterials[i].color.setHex(0x181515);
      truck.chassisMaterials[i].roughness = 0.95;
    }
  }

  function update(dt, elapsed, activeTrucks, alertKeys, heliState) {
    const playerPos = heliState.position;

    for (let c = 0; c < alertKeys.length; c++) {
      const cid = alertKeys[c];
      const al = convoyAlert.get(cid) || 0;
      if (al > 0) {
        convoyAlert.set(cid, Math.max(0, al - dt / 18));
      }
    }

    for (let tIdx = 0; tIdx < activeTrucks.length; tIdx++) {
      const truck = activeTrucks[tIdx];
      if (truck.destroyed) {
        if (truck.wreckFade < 1.0) {
          truck.wreckFade = Math.min(1.0, truck.wreckFade + dt / 0.65);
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
          truck.smokeTimer -= dt;
          if (truck.smokeTimer <= 0) {
            truck.smokeTimer = 0.26 + Math.random() * 0.2;
            vfx.spawnSmoke(
              truck.position.x + (Math.random() - 0.5) * 1.8,
              truck.position.y + 2.0,
              truck.position.z + (Math.random() - 0.5) * 1.8,
              1.55,
              true,
              3.6,
              2.8,
              true
            );
            vfx.spawnWreckFlame(
              truck.position.x + (Math.random() - 0.5) * 1.4,
              truck.position.y + 1.35,
              truck.position.z + (Math.random() - 0.5) * 1.4
            );
          }
        }
        continue;
      }

      const convoy = truck.convoy;
      const alert = convoyAlert.get(convoy.id) || 0;
      const effSpeed = convoy.baseSpeed * (1 + alert * 0.35);
      truck.speed = effSpeed;

      truck.progress += convoy.dir * effSpeed * dt;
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

      const wheelSpin = (effSpeed / 0.62) * dt;
      for (let w = 0; w < truck.wheels.length; w++) {
        truck.wheels[w].rotation.x -= wheelSpin;
      }

      const rdx = _roadPos.x - playerPos.x;
      const rdz = _roadPos.z - playerPos.z;
      const pDistSq = rdx * rdx + rdz * rdz;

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
            truck.aaBurstTimer -= dt;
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
              _tmpDir
                .set(_tmpTarget.x - muzzleX, _tmpTarget.y - muzzleY, _tmpTarget.z - muzzleZ)
                .normalize();
              _tmpDir.x += (Math.random() - 0.5) * 0.032;
              _tmpDir.y += (Math.random() - 0.5) * 0.026;
              _tmpDir.z += (Math.random() - 0.5) * 0.032;
              _tmpDir.normalize();

              weapons.fireEnemyFlak(muzzleX, muzzleY, muzzleZ, _tmpDir.x, _tmpDir.y, _tmpDir.z);
            }
          } else {
            truck.aaCooldown -= dt;
            if (truck.aaCooldown <= 0) {
              truck.aaCooldown = 1.05 + Math.random() * 0.45;
              truck.aaBurstRemaining = 5;
              truck.aaBurstTimer = 0;
            }
          }
        }
      }

      if (pDistSq < 422500) {
        truck.dustTimer -= dt;
        if (truck.dustTimer <= 0) {
          truck.dustTimer = 0.25 + Math.random() * 0.2;
          const dLen = Math.hypot(dirX, dirZ) || 1;
          if (truck.hp < truck.maxHp * 0.5) {
            vfx.spawnSmoke(_roadPos.x, nextY + 2.3, _roadPos.z, 1.15, true, 1.4);
          } else {
            vfx.spawnSmoke(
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

  function dispose() {
    for (let i = 0; i < trucks.length; i++) {
      const t = trucks[i];
      parentGroup.remove(t.mesh);
      for (let m = 0; m < t.chassisMaterials.length; m++) {
        t.chassisMaterials[m].dispose();
      }
    }
    for (let i = 0; i < sharedGeos.length; i++) sharedGeos[i].dispose();
    for (let i = 0; i < sharedMats.length; i++) sharedMats[i].dispose();
    gpuCrateTex.dispose();
    truckShadowTex.dispose();
  }

  return {
    trucks,
    recoveryTrucks,
    hideAll,
    setupLevel1Convoy,
    setupRecoveryConvoy,
    alertConvoy,
    markTruckDestroyed,
    update,
    dispose,
  };
}
