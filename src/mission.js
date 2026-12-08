import * as THREE from 'three';
import { sampleCanyonCenterX } from './terrain.js';

const TRUCK_COUNT = 6;
const CHIPS_PER_TRUCK = 8000;
const CANNON_COOLDOWN = 0.09; // ~11 rounds/sec
const MISSILE_COOLDOWN = 0.95;
const CANNON_SPEED = 360;
const MISSILE_SPEED = 210;
const TRUCK_SPEED = 10.5;
const TRUCK_MAX_HP = 100;

const TRUCK_SPAWNS = [
  { z: -240, laneOffset: -7 },
  { z: -295, laneOffset: 8 },
  { z: -350, laneOffset: -8 },
  { z: -405, laneOffset: 7 },
  { z: -460, laneOffset: -6 },
  { z: -515, laneOffset: 8 },
];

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

  // Shared Geometries
  const tracerGeo = new THREE.CylinderGeometry(0.11, 0.11, 3.8, 6);
  tracerGeo.rotateX(Math.PI / 2);
  const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffd36b });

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

  const fireballGeo = new THREE.SphereGeometry(1, 14, 10);
  const shockRingGeo = new THREE.RingGeometry(0.75, 1.0, 28);
  shockRingGeo.rotateX(-Math.PI / 2);
  const chipShardGeo = new THREE.BoxGeometry(0.65, 0.1, 0.95);
  const smokeGeo = new THREE.DodecahedronGeometry(1, 0);
  const flashGeo = new THREE.SphereGeometry(0.45, 6, 6);

  function createArmyTruckMesh() {
    const group = new THREE.Group();

    const oliveMat = new THREE.MeshStandardMaterial({
      color: 0x3f4c2e,
      roughness: 0.78,
      metalness: 0.15,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x262d1e,
      roughness: 0.82,
      metalness: 0.2,
    });
    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x161719,
      roughness: 0.9,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x142228,
      roughness: 0.18,
      metalness: 0.55,
    });
    const crateMat = new THREE.MeshStandardMaterial({
      map: gpuCrateTex,
      emissiveMap: gpuCrateTex,
      emissive: 0x62d94e,
      emissiveIntensity: 0.68,
      roughness: 0.4,
      metalness: 0.2,
    });
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0x76b900 });
    const headLightMat = new THREE.MeshBasicMaterial({ color: 0xffe09a });
    const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });

    // Lower armored chassis frame (oriented forward along -Z)
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.65, 8.2), trimMat);
    chassis.position.set(0, 0.95, 0);
    group.add(chassis);

    // Armored cab nose & cabin (-Z front)
    const hood = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.05, 1.65), oliveMat);
    hood.position.set(0, 1.55, -3.15);
    group.add(hood);

    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.55, 1.65, 1.75), oliveMat);
    cab.position.set(0, 2.05, -1.75);
    group.add(cab);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.62, 0.12), glassMat);
    windshield.position.set(0, 2.32, -2.62);
    group.add(windshield);

    // Rear open-top flatbed & side stake rails
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.25, 4.9), oliveMat);
    bedFloor.position.set(0, 1.38, 1.45);
    group.add(bedFloor);

    const railGeo = new THREE.BoxGeometry(0.14, 0.85, 4.9);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, oliveMat);
      rail.position.set(side * 1.31, 1.9, 1.45);
      group.add(rail);
    }
    const tailgate = new THREE.Mesh(new THREE.BoxGeometry(2.72, 0.72, 0.14), oliveMat);
    tailgate.position.set(0, 1.82, 3.85);
    group.add(tailgate);

    // Contraband GPU crates stacked in cargo bed with glowing green silicon beacons
    const gpuGroup = new THREE.Group();
    const crateGeo = new THREE.BoxGeometry(1.1, 1.05, 1.35);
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

      const ledBar = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.09, 0.16), beaconMat);
      ledBar.position.set(cx, cy + 0.56, cz);
      gpuGroup.add(ledBar);
    }
    group.add(gpuGroup);

    // Headlights & taillights
    const lightGeo = new THREE.BoxGeometry(0.32, 0.18, 0.12);
    for (const side of [-1, 1]) {
      const hl = new THREE.Mesh(lightGeo, headLightMat);
      hl.position.set(side * 0.9, 1.38, -4.02);
      group.add(hl);

      const tl = new THREE.Mesh(lightGeo, tailLightMat);
      tl.position.set(side * 0.96, 1.15, 4.12);
      group.add(tl);
    }

    // 6 rotating tires
    const wheels = [];
    const wheelGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.44, 12);
    wheelGeo.rotateZ(Math.PI / 2);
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
      chassisMaterials: [oliveMat, trimMat, glassMat],
    };
  }

  const trucks = [];
  const projectiles = [];
  const particles = [];

  function spawnSmoke(x, y, z, scale = 1.0, dark = true, life = 1.6) {
    const mat = new THREE.MeshBasicMaterial({
      color: dark ? 0x1e1d1e : 0xb87c52,
      transparent: true,
      opacity: dark ? 0.62 : 0.34,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(smokeGeo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(scale);
    missionRoot.add(mesh);

    particles.push({
      mesh,
      type: 'smoke',
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 3.5,
        3.5 + Math.random() * 4.0,
        (Math.random() - 0.5) * 3.5
      ),
      age: 0,
      maxAge: life,
      startScale: scale,
      endScale: scale * 2.8,
      startOpacity: mat.opacity,
    });
  }

  function spawnMuzzleFlash(pos) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffe48f,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(flashGeo, mat);
    mesh.position.copy(pos);
    missionRoot.add(mesh);
    particles.push({
      mesh,
      type: 'flash',
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 0.06,
      startScale: 1.0,
      endScale: 0.2,
      startOpacity: 0.95,
    });
  }

  function spawnImpactSparks(pos, scale = 1.0) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff9a3c,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(fireballGeo, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(0.8 * scale);
    missionRoot.add(mesh);
    particles.push({
      mesh,
      type: 'flash',
      velocity: new THREE.Vector3(0, 2, 0),
      age: 0,
      maxAge: 0.24,
      startScale: 0.9 * scale,
      endScale: 3.4 * scale,
      startOpacity: 0.95,
    });
    spawnSmoke(pos.x, pos.y + 0.5, pos.z, 1.1 * scale, false, 0.9);
  }

  function spawnTruckExplosion(pos) {
    // 1. Bright fireball core
    const fbMat = new THREE.MeshBasicMaterial({
      color: 0xffa63b,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
    });
    const fb = new THREE.Mesh(fireballGeo, fbMat);
    fb.position.set(pos.x, pos.y + 2.4, pos.z);
    missionRoot.add(fb);
    particles.push({
      mesh: fb,
      type: 'flash',
      velocity: new THREE.Vector3(0, 6.5, 0),
      age: 0,
      maxAge: 0.85,
      startScale: 2.0,
      endScale: 12.5,
      startOpacity: 0.98,
    });

    // 2. Ground shockwave ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffcc66,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(shockRingGeo, ringMat);
    ring.position.set(pos.x, pos.y + 0.6, pos.z);
    missionRoot.add(ring);
    particles.push({
      mesh: ring,
      type: 'flash',
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 0.72,
      startScale: 1.8,
      endScale: 22.0,
      startOpacity: 0.85,
    });

    // 3. Flying illegal GPU silicon chip shards (glowing green) + fiery debris
    for (let i = 0; i < 16; i++) {
      const isChip = i < 10;
      const mat = new THREE.MeshBasicMaterial({
        color: isChip ? 0x4dff91 : 0xff6e2e,
        transparent: true,
        opacity: 1.0,
      });
      const shard = new THREE.Mesh(chipShardGeo, mat);
      shard.position.set(pos.x, pos.y + 2.5, pos.z);
      missionRoot.add(shard);

      const angle = Math.random() * Math.PI * 2;
      const speed = 10 + Math.random() * 20;
      particles.push({
        mesh: shard,
        type: 'debris',
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed,
          14 + Math.random() * 18,
          Math.sin(angle) * speed
        ),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14
        ),
        age: 0,
        maxAge: 1.6 + Math.random() * 0.7,
        startScale: isChip ? 1.1 : 0.8,
        endScale: 0.25,
        startOpacity: 1.0,
      });
    }

    // 4. Heavy smoke plumes
    for (let i = 0; i < 6; i++) {
      spawnSmoke(
        pos.x + (Math.random() - 0.5) * 4,
        pos.y + 2 + i * 0.7,
        pos.z + (Math.random() - 0.5) * 4,
        2.0 + Math.random() * 1.4,
        true,
        2.4
      );
    }
  }

  function initTrucks() {
    for (const t of trucks) {
      missionRoot.remove(t.mesh);
    }
    trucks.length = 0;

    TRUCK_SPAWNS.forEach((cfg, idx) => {
      const built = createArmyTruckMesh();
      const x = sampleCanyonCenterX(cfg.z) + cfg.laneOffset;
      const y = getGroundHeight(x, cfg.z);
      built.group.position.set(x, y, cfg.z);
      missionRoot.add(built.group);

      trucks.push({
        id: idx + 1,
        zProgress: cfg.z,
        laneOffset: cfg.laneOffset,
        speed: TRUCK_SPEED,
        hp: TRUCK_MAX_HP,
        maxHp: TRUCK_MAX_HP,
        destroyed: false,
        mesh: built.group,
        wheels: built.wheels,
        gpuGroup: built.gpuGroup,
        chassisMaterials: built.chassisMaterials,
        smokeTimer: Math.random() * 0.5,
        dustTimer: Math.random() * 0.3,
        position: built.group.position,
      });
    });
  }

  const state = {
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
  };

  let cannonCooldown = 0;
  let missileCooldown = 0;
  let barrelToggle = false;
  let currentLockedTruck = null;
  let convoyActive = false;

  initTrucks();

  function damageTruck(truck, amount, playerPos) {
    if (truck.destroyed) return;
    truck.hp = Math.max(0, truck.hp - amount);
    state.hitMarkerTimer = 0.16;

    if (truck.hp <= 0) {
      truck.destroyed = true;
      truck.speed = 0;
      truck.gpuGroup.visible = false;
      for (const m of truck.chassisMaterials) {
        m.color.setHex(0x181515);
        m.roughness = 0.95;
      }

      spawnTruckExplosion(truck.position);
      const dist = playerPos ? playerPos.distanceTo(truck.position) : 60;
      if (audio && typeof audio.playExplosion === 'function') {
        audio.playExplosion(dist);
      }

      state.destroyedTrucks += 1;
      state.remainingTrucks = Math.max(0, TRUCK_COUNT - state.destroyedTrucks);
      state.chipsVaporized = state.destroyedTrucks * CHIPS_PER_TRUCK;
      state.cameraShake = Math.max(state.cameraShake, clampShakeFromDist(dist));

      if (state.remainingTrucks === 0 && !state.complete) {
        state.complete = true;
        state.killMessage = 'CONVOY ELIMINATED · ALL 48,000 ILLEGAL GPUS VAPORIZED';
        state.killMessageTimer = 4.5;
        if (audio && typeof audio.playMissionComplete === 'function') {
          audio.playMissionComplete();
        }
      } else {
        state.killMessage = `TRUCK VAPORIZED · ${state.remainingTrucks} REMAINING`;
        state.killMessageTimer = 2.6;
      }
    }
  }

  function clampShakeFromDist(dist) {
    return Math.max(0.08, Math.min(0.42, (1 - dist / 400) * 0.42));
  }

  function applySplashDamage(center, radius, maxDamage, playerPos, directTruck = null) {
    for (const truck of trucks) {
      if (truck.destroyed || truck === directTruck) continue;
      const targetCenter = _tmpTarget.set(truck.position.x, truck.position.y + 2.0, truck.position.z);
      const dist = center.distanceTo(targetCenter);
      if (dist <= radius) {
        const dmg = maxDamage * (1 - dist / radius);
        damageTruck(truck, dmg, playerPos);
      }
    }
  }

  function fireCannon(leftPos, rightPos, aimPoint, playerPos) {
    if (cannonCooldown > 0) return false;
    cannonCooldown = CANNON_COOLDOWN;
    barrelToggle = !barrelToggle;

    const muzzlePos = barrelToggle ? leftPos : rightPos;
    const dir = _tmpDir.subVectors(aimPoint, muzzlePos).normalize();
    // Slight realistic 30mm spread
    dir.x += (Math.random() - 0.5) * 0.012;
    dir.y += (Math.random() - 0.5) * 0.012;
    dir.z += (Math.random() - 0.5) * 0.012;
    dir.normalize();

    const mesh = new THREE.Mesh(tracerGeo, tracerMat);
    mesh.position.copy(muzzlePos);
    mesh.lookAt(muzzlePos.x + dir.x * 10, muzzlePos.y + dir.y * 10, muzzlePos.z + dir.z * 10);
    missionRoot.add(mesh);

    projectiles.push({
      type: 'cannon',
      mesh,
      prevPos: muzzlePos.clone(),
      velocity: dir.clone().multiplyScalar(CANNON_SPEED),
      age: 0,
      maxAge: 1.8,
      target: null,
    });

    spawnMuzzleFlash(muzzlePos);
    if (audio && typeof audio.playCannonShot === 'function') {
      audio.playCannonShot();
    }
    return true;
  }

  function fireMissile(ventralPos, aimPoint, lockedTruck, forwardDir) {
    if (missileCooldown > 0) return false;
    missileCooldown = MISSILE_COOLDOWN;

    // Pick explicitly locked target or closest truck inside forward 18-deg cone
    let chosenTarget = lockedTruck && !lockedTruck.destroyed ? lockedTruck : null;
    if (!chosenTarget && forwardDir) {
      let bestDist = 1100;
      for (const truck of trucks) {
        if (truck.destroyed) continue;
        _tmpTarget.set(truck.position.x, truck.position.y + 2.0, truck.position.z).sub(ventralPos);
        const dist = _tmpTarget.length();
        if (dist > bestDist || dist < 1) continue;
        _tmpTarget.divideScalar(dist);
        if (_tmpTarget.dot(forwardDir) > Math.cos((18 * Math.PI) / 180)) {
          bestDist = dist;
          chosenTarget = truck;
        }
      }
    }

    const dir = _tmpDir.subVectors(aimPoint, ventralPos).normalize();
    const missileGroup = new THREE.Group();
    const body = new THREE.Mesh(missileBodyGeo, missileBodyMat);
    const nose = new THREE.Mesh(missileConeGeo, missileConeMat);
    nose.position.z = 1.15;
    const plume = new THREE.Mesh(missilePlumeGeo, missilePlumeMat);
    plume.position.z = -1.5;
    missileGroup.add(body, nose, plume);

    missileGroup.position.copy(ventralPos);
    missileGroup.lookAt(ventralPos.x + dir.x * 10, ventralPos.y + dir.y * 10, ventralPos.z + dir.z * 10);
    missionRoot.add(missileGroup);

    projectiles.push({
      type: 'missile',
      mesh: missileGroup,
      prevPos: ventralPos.clone(),
      velocity: dir.clone().multiplyScalar(MISSILE_SPEED),
      age: 0,
      maxAge: 4.2,
      target: chosenTarget,
      smokeTimer: 0,
    });

    if (audio && typeof audio.playMissileLaunch === 'function') {
      audio.playMissileLaunch();
    }
    return true;
  }

  const _tmpDir = new THREE.Vector3();
  const _tmpTarget = new THREE.Vector3();
  const _tmpAB = new THREE.Vector3();
  const _tmpAP = new THREE.Vector3();
  const _tmpNext = new THREE.Vector3();
  const _camForward = new THREE.Vector3();
  const _projVec = new THREE.Vector3();

  function update(dt, heliState, camera) {
    const clampedDt = Math.min(dt || 0, 0.05);

    if (!state.complete) {
      state.elapsedTime += clampedDt;
    }
    if (cannonCooldown > 0) cannonCooldown = Math.max(0, cannonCooldown - clampedDt);
    if (missileCooldown > 0) missileCooldown = Math.max(0, missileCooldown - clampedDt);
    if (state.hitMarkerTimer > 0) state.hitMarkerTimer = Math.max(0, state.hitMarkerTimer - clampedDt);
    if (state.killMessageTimer > 0) state.killMessageTimer = Math.max(0, state.killMessageTimer - clampedDt);
    if (state.cameraShake > 0) state.cameraShake = Math.max(0, state.cameraShake - clampedDt * 1.1);

    const playerPos = heliState.position;

    if (!convoyActive) {
      if (heliState.hasExitedLair) {
        convoyActive = true;
        if (!state.complete) {
          state.killMessage = 'AIRBORNE — RETRACT GEAR (G) & INTERCEPT 6 GPU SMUGGLING TRUCKS';
          state.killMessageTimer = 5.0;
        }
      } else {
        state.killMessage = "LEVEL 01 // JENSEN'S MISTAKE — HOLD SPACE TO CLIMB OUT OF THE LAIR";
        state.killMessageTimer = Math.max(state.killMessageTimer, 1.0);
      }
    }

    // 1. Update smuggling convoy trucks along the desert canyon
    for (const truck of trucks) {
      if (truck.destroyed) {
        truck.smokeTimer -= clampedDt;
        if (truck.smokeTimer <= 0) {
          truck.smokeTimer = 0.28 + Math.random() * 0.2;
          spawnSmoke(
            truck.position.x + (Math.random() - 0.5) * 1.5,
            truck.position.y + 2.2,
            truck.position.z + (Math.random() - 0.5) * 1.5,
            1.4,
            true,
            2.1
          );
        }
        continue;
      }

      if (convoyActive) {
        truck.zProgress -= truck.speed * clampedDt;
        if (truck.zProgress < -2300) {
          truck.zProgress = -190;
        }
      }

      const nextX = sampleCanyonCenterX(truck.zProgress) + truck.laneOffset;
      const nextY = getGroundHeight(nextX, truck.zProgress);

      const aheadZ = truck.zProgress - 6;
      const aheadX = sampleCanyonCenterX(aheadZ) + truck.laneOffset;
      const dirX = aheadX - nextX;
      const dirZ = aheadZ - truck.zProgress;

      truck.mesh.position.set(nextX, nextY, truck.zProgress);
      truck.mesh.rotation.y = Math.atan2(-dirX, -dirZ);

      // Spin 6 wheels
      if (convoyActive) {
        const wheelSpin = (truck.speed / 0.62) * clampedDt;
        for (const w of truck.wheels) {
          w.rotation.x -= wheelSpin;
        }
      }

      // Dust behind moving convoy or smoke if damaged
      truck.dustTimer -= clampedDt;
      if (truck.dustTimer <= 0) {
        truck.dustTimer = 0.25 + Math.random() * 0.2;
        if (truck.hp < 60) {
          spawnSmoke(nextX, nextY + 2.3, truck.zProgress + 1.5, 1.15, true, 1.4);
        } else if (convoyActive) {
          spawnSmoke(nextX, nextY + 0.6, truck.zProgress + 4.3, 0.75, false, 0.85);
        }
      }
    }

    // 2. Update projectiles & segment-to-sphere collisions
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const proj = projectiles[i];
      proj.age += clampedDt;
      proj.prevPos.copy(proj.mesh.position);

      // Homing guidance for missiles
      if (proj.type === 'missile') {
        if (proj.target && !proj.target.destroyed) {
          _tmpTarget
            .set(proj.target.position.x, proj.target.position.y + 2.0, proj.target.position.z)
            .sub(proj.mesh.position)
            .normalize();
          const curDir = _tmpDir.copy(proj.velocity).normalize();
          curDir.lerp(_tmpTarget, Math.min(1, 2.8 * clampedDt)).normalize();
          proj.velocity.copy(curDir).multiplyScalar(MISSILE_SPEED);
          proj.mesh.lookAt(
            proj.mesh.position.x + curDir.x * 10,
            proj.mesh.position.y + curDir.y * 10,
            proj.mesh.position.z + curDir.z * 10
          );
        }
        proj.smokeTimer -= clampedDt;
        if (proj.smokeTimer <= 0) {
          proj.smokeTimer = 0.04;
          spawnSmoke(proj.mesh.position.x, proj.mesh.position.y, proj.mesh.position.z, 0.42, false, 0.55);
        }
      }

      _tmpNext.copy(proj.mesh.position).addScaledVector(proj.velocity, clampedDt);
      let hit = false;

      // Check intersection against alive smuggling trucks
      const hitRadius = proj.type === 'missile' ? 6.4 : 5.2;
      const hitRadiusSq = hitRadius * hitRadius;
      for (const truck of trucks) {
        if (truck.destroyed) continue;
        _tmpTarget.set(truck.position.x, truck.position.y + 2.0, truck.position.z);
        if (
          closestDistSqSegmentToPoint(proj.prevPos, _tmpNext, _tmpTarget, _tmpAB, _tmpAP) <=
          hitRadiusSq
        ) {
          if (proj.type === 'missile') {
            damageTruck(truck, 120, playerPos);
            applySplashDamage(_tmpTarget, 14, 55, playerPos, truck);
            spawnImpactSparks(_tmpTarget, 2.2);
          } else {
            damageTruck(truck, 34, playerPos);
            applySplashDamage(_tmpTarget, 9, 12, playerPos, truck);
            spawnImpactSparks(_tmpTarget, 1.0);
          }
          hit = true;
          break;
        }
      }

      // Check ground impact
      if (!hit) {
        const groundY = getGroundHeight(_tmpNext.x, _tmpNext.z);
        if (_tmpNext.y <= groundY + 0.35) {
          _tmpNext.y = groundY + 0.35;
          if (proj.type === 'missile') {
            applySplashDamage(_tmpNext, 14, 70, playerPos);
            spawnImpactSparks(_tmpNext, 2.0);
            if (audio && typeof audio.playExplosion === 'function') {
              audio.playExplosion(playerPos.distanceTo(_tmpNext));
            }
          } else {
            applySplashDamage(_tmpNext, 9, 14, playerPos);
            spawnImpactSparks(_tmpNext, 0.85);
          }
          hit = true;
        }
      }

      if (hit || proj.age >= proj.maxAge) {
        missionRoot.remove(proj.mesh);
        projectiles.splice(i, 1);
      } else {
        proj.mesh.position.copy(_tmpNext);
      }
    }

    // 3. Update explosion & smoke particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += clampedDt;
      if (p.age >= p.maxAge) {
        missionRoot.remove(p.mesh);
        p.mesh.material.dispose();
        particles.splice(i, 1);
        continue;
      }
      const t = p.age / p.maxAge;
      if (p.type === 'debris') {
        p.velocity.y -= 28 * clampedDt;
        p.mesh.position.addScaledVector(p.velocity, clampedDt);
        p.mesh.rotation.x += p.rotVel.x * clampedDt;
        p.mesh.rotation.y += p.rotVel.y * clampedDt;
        p.mesh.rotation.z += p.rotVel.z * clampedDt;
        const gy = getGroundHeight(p.mesh.position.x, p.mesh.position.z) + 0.15;
        if (p.mesh.position.y < gy) {
          p.mesh.position.y = gy;
          p.velocity.y = Math.abs(p.velocity.y) * 0.35;
          p.velocity.x *= 0.65;
          p.velocity.z *= 0.65;
        }
      } else {
        p.mesh.position.addScaledVector(p.velocity, clampedDt);
      }
      const s = p.startScale + (p.endScale - p.startScale) * t;
      p.mesh.scale.setScalar(s);
      p.mesh.material.opacity = p.startOpacity * (1 - t);
    }

    // Refresh target lock relative to current camera crosshair
    if (camera) {
      updateTargetLock(camera);
    }
  }

  function updateTargetLock(camera) {
    if (!convoyActive) {
      currentLockedTruck = null;
      return;
    }
    camera.getWorldDirection(_camForward);
    let bestTruck = null;
    let bestDist = 1100;
    const minCos = Math.cos((12 * Math.PI) / 180);

    for (const truck of trucks) {
      if (truck.destroyed) continue;
      _tmpTarget.set(truck.position.x, truck.position.y + 2.0, truck.position.z).sub(camera.position);
      const dist = _tmpTarget.length();
      if (dist > bestDist || dist < 1) continue;
      _tmpTarget.divideScalar(dist);
      if (_tmpTarget.dot(_camForward) >= minCos) {
        bestDist = dist;
        bestTruck = truck;
      }
    }
    currentLockedTruck = bestTruck;
  }

  function getLockedTruck() {
    return currentLockedTruck;
  }

  function getHudState(camera, width, height) {
    if (!convoyActive) {
      currentLockedTruck = null;
      return {
        ...state,
        locked: false,
        markers: [],
      };
    }
    updateTargetLock(camera);
    camera.getWorldDirection(_camForward);

    const markers = [];
    const padX = 36;
    const padY = 44;

    for (const truck of trucks) {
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

      let clampedX = sx;
      let clampedY = sy;
      let edgeAngle = 0;
      if (!onScreen) {
        const cx = width * 0.5;
        const cy = height * 0.5;
        const dx = sx - cx;
        const dy = sy - cy;
        edgeAngle = Math.atan2(dy, dx);
        const maxDx = cx - padX;
        const maxDy = cy - padY;
        const scale = Math.max(Math.abs(dx) / maxDx, Math.abs(dy) / maxDy, 1e-4);
        clampedX = cx + dx / scale;
        clampedY = cy + dy / scale;
      }

      markers.push({
        id: truck.id,
        sx: clampedX,
        sy: clampedY,
        onScreen,
        edgeAngle,
        distMeters: Math.round(dist),
        hpRatio: truck.hp / truck.maxHp,
        isLocked: truck === currentLockedTruck,
      });
    }

    return {
      ...state,
      locked: Boolean(currentLockedTruck),
      markers,
    };
  }

  function reset() {
    for (const proj of projectiles) {
      missionRoot.remove(proj.mesh);
    }
    projectiles.length = 0;

    for (const p of particles) {
      missionRoot.remove(p.mesh);
      p.mesh.material.dispose();
    }
    particles.length = 0;

    currentLockedTruck = null;
    cannonCooldown = 0;
    missileCooldown = 0;
    convoyActive = false;

    state.remainingTrucks = TRUCK_COUNT;
    state.destroyedTrucks = 0;
    state.chipsVaporized = 0;
    state.elapsedTime = 0;
    state.complete = false;
    state.hitMarkerTimer = 0;
    state.cameraShake = 0;
    state.killMessage = "LEVEL 01 // JENSEN'S MISTAKE — HOLD SPACE TO CLIMB OUT OF THE LAIR";
    state.killMessageTimer = 8.0;

    initTrucks();
  }

  function getRadarContacts() {
    if (!convoyActive) {
      return [];
    }
    return trucks.map((truck) => ({
      x: truck.position.x,
      z: truck.position.z,
      destroyed: truck.destroyed,
      isLocked: truck === currentLockedTruck,
    }));
  }

  const briefing = {
    code: 'LEVEL 01',
    title: "JENSEN'S MISTAKE",
    sector: 'MONUMENT CANYON · AIRWOLF LAIR',
    summary:
      'Rogue military haulers are smuggling black-market H200 GPU shipments north through the desert canyon.',
    goals: [
      'Climb straight up out of the Airwolf Lair volcanic chimney (HOLD SPACE)',
      'Retract landing gear (G) to unlock 300 MPH Turbojets (HOLD F)',
      'Intercept and destroy all 6 GPU smuggling army trucks (LMB/J Guns · RMB/K Missiles)',
    ],
  };

  return {
    state,
    briefing,
    fireCannon,
    fireMissile,
    getLockedTruck,
    getHudState,
    getRadarContacts,
    update,
    reset,
  };
}
