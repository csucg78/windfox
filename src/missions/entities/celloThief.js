import * as THREE from 'three';
import { createRadialShadowTexture } from '../../core/assets.js';
import { getRoadOutwardNormal, sampleLakeRoadXZ } from '../../world/lakeWorld.js';

const CRUISE_SPEED = 20; // ~45 mph fleeing along winding lake highway
const MAX_HP = 100;
const WHEEL_RADIUS = 0.43;
const INITIAL_PROGRESS = 125;

/**
 * Procedural 1980s getaway pickup carrying Stringfellow Hawke's cello in the open bed,
 * plus an animated thief who panics under warning shots and bails into the pine forest
 * when blocked by Airwolf in front of the vehicle.
 */
export function createCelloThiefEntity(parentGroup, getGroundHeight) {
  const root = new THREE.Group();
  root.name = 'Mission_CelloThief_Pickup';
  root.visible = false;
  parentGroup.add(root);

  const thiefGroup = new THREE.Group();
  thiefGroup.name = 'Mission_CelloThief_Runner';
  thiefGroup.visible = false;
  parentGroup.add(thiefGroup);

  const disposables = [];
  const track = (d) => {
    disposables.push(d);
    return d;
  };

  // Ground contact shadow under truck
  const shadowGeo = track(new THREE.PlaneGeometry(3.2, 5.8));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowTex = track(
    createRadialShadowTexture({
      size: 128,
      innerRadius: 16,
      outerRadius: 62,
      stops: [
        [0, 'rgba(8, 10, 8, 0.72)'],
        [0.65, 'rgba(8, 10, 8, 0.38)'],
        [1, 'rgba(8, 10, 8, 0.0)'],
      ],
    })
  );
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.06;
  root.add(contactShadow);

  // Materials (tracked cleanly so markDestroyed / reset swaps colors cleanly)
  const truckMaterials = [];
  const makeTruckMat = (opts) => {
    const m = track(new THREE.MeshStandardMaterial(opts));
    m.userData.origColor = m.color.clone();
    m.userData.origRoughness = m.roughness;
    truckMaterials.push(m);
    return m;
  };

  const burgundyMat = makeTruckMat({ color: 0x7b2227, roughness: 0.42, metalness: 0.35 });
  const silverMat = makeTruckMat({ color: 0xc2c9cf, roughness: 0.38, metalness: 0.42 });
  const glassMat = makeTruckMat({ color: 0x16222c, roughness: 0.18, metalness: 0.55 });
  const trimMat = makeTruckMat({ color: 0x26292e, roughness: 0.72, metalness: 0.25 });
  const chromeMat = makeTruckMat({ color: 0xd8dfe6, roughness: 0.24, metalness: 0.85 });
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x181a1c, roughness: 0.92 }));
  const bedFloorMat = makeTruckMat({ color: 0x222021, roughness: 0.88, metalness: 0.1 });
  const headlightMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfff5d4,
      emissive: 0xffdf9a,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    })
  );
  const brakeLightMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xb81a1a,
      emissive: 0xff2218,
      emissiveIntensity: 0.4,
      roughness: 0.25,
    })
  );

  // Chassis & lower pickup body (truck faces -Z)
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const lowerBodyGeo = track(new THREE.BoxGeometry(2.04, 0.62, 4.9));
  const lowerBody = new THREE.Mesh(lowerBodyGeo, burgundyMat);
  lowerBody.position.set(0, 0.78, 0);
  lowerBody.castShadow = true;
  lowerBody.receiveShadow = true;
  bodyGroup.add(lowerBody);

  // Classic two-tone silver side stripe & bed trim
  const stripeGeo = track(new THREE.BoxGeometry(2.07, 0.22, 4.78));
  const stripeMesh = new THREE.Mesh(stripeGeo, silverMat);
  stripeMesh.position.set(0, 0.78, 0);
  bodyGroup.add(stripeMesh);

  // Hood (-Z front)
  const hoodGeo = track(new THREE.BoxGeometry(1.92, 0.24, 1.55));
  const hood = new THREE.Mesh(hoodGeo, burgundyMat);
  hood.position.set(0, 1.15, -1.62);
  hood.castShadow = true;
  bodyGroup.add(hood);

  // Cab (slightly forward of center)
  const cabGeo = track(new THREE.BoxGeometry(1.88, 0.86, 1.48));
  const cab = new THREE.Mesh(cabGeo, burgundyMat);
  cab.position.set(0, 1.48, -0.25);
  cab.castShadow = true;
  bodyGroup.add(cab);

  const cabRoofGeo = track(new THREE.BoxGeometry(1.82, 0.1, 1.38));
  const cabRoof = new THREE.Mesh(cabRoofGeo, silverMat);
  cabRoof.position.set(0, 1.94, -0.22);
  bodyGroup.add(cabRoof);

  const windshieldGeo = track(new THREE.BoxGeometry(1.74, 0.56, 0.1));
  const windshield = new THREE.Mesh(windshieldGeo, glassMat);
  windshield.position.set(0, 1.5, -0.98);
  windshield.rotation.x = -0.34;
  bodyGroup.add(windshield);

  const rearWindowGeo = track(new THREE.BoxGeometry(1.66, 0.44, 0.08));
  const rearWindow = new THREE.Mesh(rearWindowGeo, glassMat);
  rearWindow.position.set(0, 1.52, 0.48);
  bodyGroup.add(rearWindow);

  // Open rear pickup bed rails + floor + tailgate
  const bedSideGeo = track(new THREE.BoxGeometry(0.14, 0.44, 2.02));
  const bedLeft = new THREE.Mesh(bedSideGeo, burgundyMat);
  bedLeft.position.set(-0.95, 1.24, 1.44);
  const bedRight = new THREE.Mesh(bedSideGeo, burgundyMat);
  bedRight.position.set(0.95, 1.24, 1.44);
  const tailgateGeo = track(new THREE.BoxGeometry(1.94, 0.44, 0.14));
  const tailgate = new THREE.Mesh(tailgateGeo, burgundyMat);
  tailgate.position.set(0, 1.24, 2.38);
  const bedFloorGeo = track(new THREE.BoxGeometry(1.78, 0.08, 1.96));
  const bedFloor = new THREE.Mesh(bedFloorGeo, bedFloorMat);
  bedFloor.position.set(0, 1.07, 1.44);
  bodyGroup.add(bedLeft, bedRight, tailgate, bedFloor);

  // Hinged Driver Door (-X side) swinging open on bailout
  const driverDoorPivot = new THREE.Group();
  driverDoorPivot.position.set(-1.02, 1.0, -0.94);
  bodyGroup.add(driverDoorPivot);
  const doorPanelGeo = track(new THREE.BoxGeometry(0.1, 0.68, 1.15));
  const doorPanel = new THREE.Mesh(doorPanelGeo, burgundyMat);
  doorPanel.position.set(0, 0, 0.57);
  const doorGlassGeo = track(new THREE.BoxGeometry(0.07, 0.42, 0.92));
  const doorGlass = new THREE.Mesh(doorGlassGeo, glassMat);
  doorGlass.position.set(0, 0.5, 0.58);
  driverDoorPivot.add(doorPanel, doorGlass);

  // Chrome bumpers & grille
  const bumperGeo = track(new THREE.BoxGeometry(2.12, 0.2, 0.22));
  const frontBumper = new THREE.Mesh(bumperGeo, chromeMat);
  frontBumper.position.set(0, 0.52, -2.52);
  const rearBumper = new THREE.Mesh(bumperGeo, chromeMat);
  rearBumper.position.set(0, 0.52, 2.52);
  const grilleGeo = track(new THREE.BoxGeometry(1.42, 0.34, 0.1));
  const grille = new THREE.Mesh(grilleGeo, chromeMat);
  grille.position.set(0, 0.88, -2.44);
  bodyGroup.add(frontBumper, rearBumper, grille);

  // Headlights & brake lights
  const lightGeo = track(new THREE.BoxGeometry(0.28, 0.16, 0.08));
  for (const lx of [-0.78, 0.78]) {
    const hl = new THREE.Mesh(lightGeo, headlightMat);
    hl.position.set(lx, 0.88, -2.46);
    const bl = new THREE.Mesh(lightGeo, brakeLightMat);
    bl.position.set(lx, 0.92, 2.46);
    bodyGroup.add(hl, bl);
  }

  // Side rollbar & Stringfellow's mahogany Cello Case visibly resting in the pickup bed!
  const celloCaseGroup = new THREE.Group();
  celloCaseGroup.position.set(0.05, 1.24, 1.44);
  celloCaseGroup.rotation.y = 0.22;
  celloCaseGroup.rotation.x = -0.14;
  bodyGroup.add(celloCaseGroup);

  const celloMat = makeTruckMat({ color: 0x5c2b12, roughness: 0.28, metalness: 0.16 });
  const brassMat = track(new THREE.MeshStandardMaterial({ color: 0xe3ba56, roughness: 0.25, metalness: 0.85 }));

  const lowerBoutGeo = track(new THREE.CylinderGeometry(0.32, 0.34, 0.24, 12));
  const lowerBout = new THREE.Mesh(lowerBoutGeo, celloMat);
  lowerBout.position.set(0, 0, 0.36);
  const upperBoutGeo = track(new THREE.CylinderGeometry(0.24, 0.26, 0.23, 12));
  const upperBout = new THREE.Mesh(upperBoutGeo, celloMat);
  upperBout.position.set(0, 0.01, -0.08);
  const waistGeo = track(new THREE.BoxGeometry(0.34, 0.22, 0.45));
  const waistMesh = new THREE.Mesh(waistGeo, celloMat);
  waistMesh.position.set(0, 0, 0.14);
  const neckCaseGeo = track(new THREE.BoxGeometry(0.16, 0.16, 0.62));
  const neckCase = new THREE.Mesh(neckCaseGeo, celloMat);
  neckCase.position.set(0, 0.02, -0.46);
  const latchGeo = track(new THREE.BoxGeometry(0.05, 0.06, 0.08));
  for (const lz of [-0.18, 0.28]) {
    const latch = new THREE.Mesh(latchGeo, brassMat);
    latch.position.set(-0.27, 0.06, lz);
    celloCaseGroup.add(latch);
  }
  celloCaseGroup.add(lowerBout, upperBout, waistMesh, neckCase);

  // 4 spinning rubber tires + steered front hubs
  const wheelGeo = track(new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.3, 14));
  wheelGeo.rotateZ(Math.PI / 2);
  const hubGeo = track(new THREE.CylinderGeometry(0.22, 0.22, 0.32, 10));
  hubGeo.rotateZ(Math.PI / 2);

  const wheels = [];
  const frontSteerPivots = [];
  const wheelSpecs = [
    { x: -0.96, z: -1.52, front: true },
    { x: 0.96, z: -1.52, front: true },
    { x: -0.96, z: 1.5, front: false },
    { x: 0.96, z: 1.5, front: false },
  ];
  for (const spec of wheelSpecs) {
    const steerPivot = new THREE.Group();
    steerPivot.position.set(spec.x, WHEEL_RADIUS, spec.z);
    bodyGroup.add(steerPivot);

    const wGroup = new THREE.Group();
    const tire = new THREE.Mesh(wheelGeo, tireMat);
    const hub = new THREE.Mesh(hubGeo, chromeMat);
    wGroup.add(tire, hub);
    steerPivot.add(wGroup);

    wheels.push(wGroup);
    if (spec.front) frontSteerPivots.push(steerPivot);
  }

  // Animated 3D Cello Thief Runner (emerges on abandonment & sprints into pine forest)
  const jacketMat = track(new THREE.MeshStandardMaterial({ color: 0x1e2229, roughness: 0.72 }));
  const jeansMat = track(new THREE.MeshStandardMaterial({ color: 0x2a4569, roughness: 0.85 }));
  const skinMat = track(new THREE.MeshStandardMaterial({ color: 0xdcb18c, roughness: 0.78 }));

  const runnerBody = new THREE.Group();
  thiefGroup.add(runnerBody);

  const torsoGeo = track(new THREE.BoxGeometry(0.46, 0.62, 0.26));
  const torso = new THREE.Mesh(torsoGeo, jacketMat);
  torso.position.y = 1.15;
  torso.castShadow = true;
  runnerBody.add(torso);

  const headGeo = track(new THREE.SphereGeometry(0.18, 10, 8));
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.y = 1.66;
  head.castShadow = true;
  runnerBody.add(head);

  const legGeo = track(new THREE.BoxGeometry(0.18, 0.74, 0.2));
  legGeo.translate(0, -0.37, 0);
  const legL = new THREE.Mesh(legGeo, jeansMat);
  legL.position.set(-0.13, 0.84, 0);
  const legR = new THREE.Mesh(legGeo, jeansMat);
  legR.position.set(0.13, 0.84, 0);
  runnerBody.add(legL, legR);

  const armGeo = track(new THREE.BoxGeometry(0.14, 0.56, 0.16));
  armGeo.translate(0, -0.26, 0);
  const armL = new THREE.Mesh(armGeo, jacketMat);
  armL.position.set(-0.32, 1.4, 0);
  const armR = new THREE.Mesh(armGeo, jacketMat);
  armR.position.set(0.32, 1.4, 0);
  runnerBody.add(armL, armR);

  const state = {
    id: 'CELLO_THIEF',
    kind: 'cellothief',
    convoyId: 'THIEF',
    isAA: false,
    nonLockable: true,
    trackNearMiss: true,
    hitRadius: 3.1,
    targetYOffset: 1.5,
    hp: MAX_HP,
    maxHp: MAX_HP,
    destroyed: false,
    phase: 'fleeing',
    intimidation: 0,
    blockTimer: 0,
    abandonTimer: 0,
    speed: CRUISE_SPEED,
    progress: INITIAL_PROGRESS,
    wheelSpin: 0,
    steerAngle: 0,
    prevYaw: 0,
    yawInitialized: false,
    dustTimer: 0,
    smokeTimer: 0,
    position: root.position,
    mesh: root,
    contactShadow,
    runnerPos: thiefGroup.position,
  };

  let swerveTimer = 0;
  let swerveDir = 1;
  let swerveOffset = 0;
  let evasionSign = 1;
  let evasionTimer = 0;
  let doorAngle = 0;
  let runCycle = 0;

  const _posNow = new THREE.Vector3();
  const _posAhead = new THREE.Vector3();
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _truckFwd = new THREE.Vector3();
  const _truckRight = new THREE.Vector3();
  const _toHelo = new THREE.Vector3();
  const _outNormal = { x: 1, z: 0 };

  function placeOnRoad(dt) {
    sampleLakeRoadXZ(state.progress, _posNow);
    sampleLakeRoadXZ(state.progress + 3.5, _posAhead);

    const dx = _posAhead.x - _posNow.x;
    const dz = _posAhead.z - _posNow.z;
    const yaw = Math.atan2(-dx, -dz);

    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    // Apply panic swerve or evasion offset within road width
    let targetLateral = 1.6; // Drive slightly toward outer forest shoulder
    if (swerveTimer > 0) {
      targetLateral += swerveDir * Math.sin((swerveTimer / 0.75) * Math.PI) * 2.5;
    } else if (evasionTimer > 0) {
      targetLateral += evasionSign * 2.4;
    }
    const latAlpha = dt > 0 ? Math.min(1, dt * 6.5) : 1;
    swerveOffset += (targetLateral - swerveOffset) * latAlpha;

    const wx = _posNow.x + rightX * swerveOffset;
    const wz = _posNow.z + rightZ * swerveOffset;
    const groundY = getGroundHeight(wx, wz);
    root.position.set(wx, groundY, wz);

    const hFront = getGroundHeight(wx + fwdX * 1.4, wz + fwdZ * 1.4);
    const hRear = getGroundHeight(wx - fwdX * 1.4, wz - fwdZ * 1.4);
    const hRight = getGroundHeight(wx + rightX * 0.9, wz + rightZ * 0.9);
    const hLeft = getGroundHeight(wx - rightX * 0.9, wz - rightZ * 0.9);

    const pitch = Math.atan2(hFront - hRear, 2.8);
    const roll = Math.atan2(hLeft - hRight, 1.8);
    _euler.set(pitch, yaw, roll, 'YXZ');
    root.quaternion.setFromEuler(_euler);

    if (state.yawInitialized && dt > 1e-4) {
      let dYaw = yaw - state.prevYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const targetSteer = Math.max(-0.42, Math.min(0.42, (dYaw / dt) * 1.15));
      state.steerAngle += (targetSteer - state.steerAngle) * Math.min(1, dt * 6.0);
    }
    state.prevYaw = yaw;
    state.yawInitialized = true;

    for (let i = 0; i < frontSteerPivots.length; i++) {
      frontSteerPivots[i].rotation.y = state.steerAngle;
    }
    for (let i = 0; i < wheels.length; i++) {
      wheels[i].rotation.x = state.wheelSpin;
    }
  }

  function registerWarningShot(impactPos, projType) {
    if (
      !root.visible ||
      state.destroyed ||
      (state.phase !== 'fleeing' && state.phase !== 'blocking')
    ) {
      return { counted: false, justIntimidated: false, pct: Math.round(state.intimidation * 100) };
    }

    const dx = impactPos.x - state.position.x;
    const dy = impactPos.y - (state.position.y + 1.0);
    const dz = impactPos.z - state.position.z;
    const dist = Math.hypot(dx, dy, dz);
    const maxRadius = projType === 'rocket' ? 50 : 38;
    if (dist > maxRadius) {
      return { counted: false, justIntimidated: false, pct: Math.round(state.intimidation * 100) };
    }

    const prev = state.intimidation;
    const boost = projType === 'rocket' ? 0.30 : 0.14;
    state.intimidation = Math.min(1.0, state.intimidation + boost);
    swerveTimer = 0.75;
    swerveDir = Math.random() < 0.5 ? 1 : -1;

    return {
      counted: true,
      justIntimidated: prev < 0.75 && state.intimidation >= 0.75,
      pct: Math.round(state.intimidation * 100),
    };
  }

  function startThiefBailout() {
    state.phase = 'abandoning';
    state.speed = 0;
    state.abandonTimer = 0;
    runCycle = 0;

    _truckFwd.set(0, 0, -1).applyQuaternion(root.quaternion);
    _truckRight.set(1, 0, 0).applyQuaternion(root.quaternion);
    const rx = root.position.x - _truckRight.x * 1.45 + _truckFwd.x * 0.25;
    const rz = root.position.z - _truckRight.z * 1.45 + _truckFwd.z * 0.25;
    const ry = getGroundHeight(rx, rz);

    thiefGroup.position.set(rx, ry, rz);
    getRoadOutwardNormal(rx, rz, _outNormal);
    thiefGroup.rotation.y = Math.atan2(_outNormal.x, _outNormal.z);
    runnerBody.rotation.x = 0.22;
    runnerBody.scale.setScalar(1);
    thiefGroup.visible = true;
  }

  function update(dt, heliState) {
    if (!root.visible || state.destroyed) {
      return { blockedTooEarly: false, justAbandoned: false, justCompleted: false };
    }

    const res = {
      blockedTooEarly: false,
      justAbandoned: false,
      justCompleted: false,
    };

    if (swerveTimer > 0) swerveTimer = Math.max(0, swerveTimer - dt);
    if (evasionTimer > 0) evasionTimer = Math.max(0, evasionTimer - dt);

    if (state.phase === 'fleeing' || state.phase === 'blocking') {
      // Passive low-pass intimidation from hovering close overhead (capped at 45% so shots are needed)
      const heliPos = heliState.position;
      const distToHelo = heliPos.distanceTo(state.position);
      const heloAgl = heliPos.y - getGroundHeight(heliPos.x, heliPos.z);
      if (!heliState.crashed && distToHelo <= 35 && heloAgl <= 22 && state.intimidation < 0.45) {
        state.intimidation = Math.min(0.45, state.intimidation + 0.045 * dt);
      }

      // Check front-blocking cone ahead of the fleeing truck
      _truckFwd.set(0, 0, -1).applyQuaternion(root.quaternion);
      _truckRight.set(1, 0, 0).applyQuaternion(root.quaternion);
      _toHelo.subVectors(heliPos, state.position);
      const fwdDist = _toHelo.dot(_truckFwd);
      const latDist = Math.abs(_toHelo.dot(_truckRight));
      const inFrontCone =
        !heliState.crashed && fwdDist >= 5 && fwdDist <= 88 && latDist <= 25 && heloAgl <= 30;

      if (inFrontCone) {
        if (state.intimidation >= 0.75) {
          state.phase = 'blocking';
          state.blockTimer += dt;
          state.speed = Math.max(0, state.speed - 28 * dt);
          if (state.blockTimer >= 1.0) {
            startThiefBailout();
            res.justAbandoned = true;
          }
        } else {
          state.phase = 'fleeing';
          state.blockTimer = 0;
          evasionSign = _toHelo.dot(_truckRight) >= 0 ? -1 : 1;
          evasionTimer = 0.6;
          res.blockedTooEarly = true;
        }
      } else {
        state.phase = 'fleeing';
        state.blockTimer = Math.max(0, state.blockTimer - dt * 1.5);
        const fleeTargetSpeed = CRUISE_SPEED + state.intimidation * 4.5;
        state.speed += (fleeTargetSpeed - state.speed) * Math.min(1, dt * 2.2);
      }

      brakeLightMat.emissiveIntensity = state.phase === 'blocking' ? 1.85 : 0.45;
      state.progress += state.speed * dt;
      state.wheelSpin -= (state.speed * dt) / WHEEL_RADIUS;
      placeOnRoad(dt);
    } else if (state.phase === 'abandoning') {
      // Driver door swings open outward and brake lights glow as truck sits stopped
      doorAngle = Math.min(1.18, doorAngle + dt * 4.5);
      driverDoorPivot.rotation.y = -doorAngle;
      brakeLightMat.emissiveIntensity = 1.4;

      state.abandonTimer += dt;
      runCycle += dt * 13.5;

      // Sprint outward away from road/lake directly into the pine forest
      getRoadOutwardNormal(thiefGroup.position.x, thiefGroup.position.z, _outNormal);
      const sprintSpeed = 10.5;
      thiefGroup.position.x += _outNormal.x * sprintSpeed * dt;
      thiefGroup.position.z += _outNormal.z * sprintSpeed * dt;
      thiefGroup.position.y = getGroundHeight(thiefGroup.position.x, thiefGroup.position.z);
      thiefGroup.rotation.y = Math.atan2(_outNormal.x, _outNormal.z);

      const swing = Math.sin(runCycle) * 0.85;
      legL.rotation.x = swing;
      legR.rotation.x = -swing;
      armL.rotation.x = -swing * 0.85;
      armR.rotation.x = swing * 0.85;

      if (state.abandonTimer > 2.0) {
        const fade = Math.max(0.05, 1 - (state.abandonTimer - 2.0) / 0.6);
        runnerBody.scale.setScalar(fade);
      }
      if (state.abandonTimer >= 2.6) {
        state.phase = 'fled';
        thiefGroup.visible = false;
        res.justCompleted = true;
      }
    }

    return res;
  }

  function reset() {
    state.hp = MAX_HP;
    state.destroyed = false;
    state.phase = 'fleeing';
    state.intimidation = 0;
    state.blockTimer = 0;
    state.abandonTimer = 0;
    state.speed = CRUISE_SPEED;
    state.progress = INITIAL_PROGRESS;
    state.wheelSpin = 0;
    state.steerAngle = 0;
    state.yawInitialized = false;
    state.dustTimer = 0;
    state.smokeTimer = 0;

    swerveTimer = 0;
    swerveDir = 1;
    swerveOffset = 1.6;
    evasionTimer = 0;
    doorAngle = 0;
    runCycle = 0;
    driverDoorPivot.rotation.y = 0;
    brakeLightMat.emissiveIntensity = 0.45;
    thiefGroup.visible = false;
    runnerBody.scale.setScalar(1);
    contactShadow.scale.set(1, 1, 1);

    for (let i = 0; i < truckMaterials.length; i++) {
      const m = truckMaterials[i];
      m.color.copy(m.userData.origColor);
      m.roughness = m.userData.origRoughness;
    }
    placeOnRoad(0);
  }

  function markDestroyed() {
    state.destroyed = true;
    state.phase = 'destroyed';
    state.speed = 0;
    thiefGroup.visible = false;
    brakeLightMat.emissiveIntensity = 0;
    for (let i = 0; i < truckMaterials.length; i++) {
      const m = truckMaterials[i];
      m.color.setHex(0x1b1817);
      m.roughness = 0.95;
    }
  }

  function setVisible(visible) {
    root.visible = Boolean(visible);
    if (!visible) {
      thiefGroup.visible = false;
    }
  }

  function dispose() {
    parentGroup.remove(root);
    parentGroup.remove(thiefGroup);
    for (let i = 0; i < disposables.length; i++) {
      disposables[i].dispose();
    }
  }

  reset();

  return {
    state,
    registerWarningShot,
    update,
    reset,
    markDestroyed,
    setVisible,
    dispose,
  };
}
