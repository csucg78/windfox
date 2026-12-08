import * as THREE from 'three';

function buildWindFoxModel() {
  const root = new THREE.Group();

  const blackHullMat = new THREE.MeshStandardMaterial({
    color: 0x14171f,
    roughness: 0.28,
    metalness: 0.65,
  });

  const pearlBellyMat = new THREE.MeshStandardMaterial({
    color: 0xe6ebf2,
    roughness: 0.35,
    metalness: 0.25,
  });

  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0x102838,
    roughness: 0.12,
    metalness: 0.85,
  });

  const gunmetalMat = new THREE.MeshStandardMaterial({
    color: 0x2f3542,
    roughness: 0.45,
    metalness: 0.8,
  });

  // Main sleek upper fuselage (Airwolf-inspired Bell 222 silhouette)
  const upperHullGeo = new THREE.CylinderGeometry(0.92, 1.05, 5.8, 12);
  upperHullGeo.rotateX(Math.PI / 2);
  upperHullGeo.scale(1.12, 0.88, 1);
  const upperHull = new THREE.Mesh(upperHullGeo, blackHullMat);
  upperHull.position.set(0, 0.35, 0.1);
  root.add(upperHull);

  // Streamlined nose cone
  const noseGeo = new THREE.ConeGeometry(0.98, 3.1, 12);
  noseGeo.rotateX(-Math.PI / 2);
  noseGeo.scale(1.06, 0.72, 1);
  const nose = new THREE.Mesh(noseGeo, blackHullMat);
  nose.position.set(0, 0.12, -4.25);
  root.add(nose);

  // Pearl-white underbelly fairing
  const bellyGeo = new THREE.BoxGeometry(1.65, 0.55, 5.4);
  const belly = new THREE.Mesh(bellyGeo, pearlBellyMat);
  belly.position.set(0, -0.35, -0.15);
  root.add(belly);

  const bellyNoseGeo = new THREE.ConeGeometry(0.84, 2.7, 10);
  bellyNoseGeo.rotateX(-Math.PI / 2);
  bellyNoseGeo.scale(1.0, 0.45, 1);
  const bellyNose = new THREE.Mesh(bellyNoseGeo, pearlBellyMat);
  bellyNose.position.set(0, -0.25, -4.0);
  root.add(bellyNose);

  // Tinted panoramic cockpit canopy
  const canopyGeo = new THREE.SphereGeometry(0.86, 14, 10);
  canopyGeo.scale(0.95, 0.7, 1.9);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.set(0, 0.58, -2.0);
  root.add(canopy);

  // Twin swept side sponsons + retractable weapon pods
  const sponsonGeo = new THREE.BoxGeometry(1.35, 0.38, 2.5);
  const podGeo = new THREE.CylinderGeometry(0.24, 0.24, 2.2, 10);
  podGeo.rotateX(Math.PI / 2);
  const barrelGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.3, 8);
  barrelGeo.rotateX(Math.PI / 2);

  for (const side of [-1, 1]) {
    const sponson = new THREE.Mesh(sponsonGeo, pearlBellyMat);
    sponson.position.set(side * 1.45, -0.18, -0.35);
    sponson.rotation.z = side * -0.14;
    root.add(sponson);

    const pod = new THREE.Mesh(podGeo, blackHullMat);
    pod.position.set(side * 1.88, -0.26, -0.4);
    root.add(pod);

    const cannon = new THREE.Mesh(barrelGeo, gunmetalMat);
    cannon.position.set(side * 1.88, -0.26, -1.8);
    root.add(cannon);
  }

  // Twin dorsal turbine nacelles + animated afterburner exhaust cones
  const nacelleGeo = new THREE.CylinderGeometry(0.36, 0.42, 2.9, 10);
  nacelleGeo.rotateX(Math.PI / 2);
  const flameGeo = new THREE.ConeGeometry(0.28, 1.9, 12);
  flameGeo.rotateX(Math.PI / 2);

  const afterburners = [];
  for (const side of [-1, 1]) {
    const nacelle = new THREE.Mesh(nacelleGeo, blackHullMat);
    nacelle.position.set(side * 0.65, 1.08, 0.65);
    root.add(nacelle);

    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x3fe0ff,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(side * 0.65, 1.08, 2.9);
    root.add(flame);
    afterburners.push(flame);
  }

  // Tapered tail boom
  const tailBoomGeo = new THREE.CylinderGeometry(0.22, 0.56, 5.4, 10);
  tailBoomGeo.rotateX(Math.PI / 2);
  const tailBoom = new THREE.Mesh(tailBoomGeo, blackHullMat);
  tailBoom.position.set(0, 0.35, 5.2);
  root.add(tailBoom);

  // Horizontal stabilizer fins
  const hStabGeo = new THREE.BoxGeometry(2.6, 0.1, 0.72);
  const hStab = new THREE.Mesh(hStabGeo, blackHullMat);
  hStab.position.set(0, 0.36, 6.7);
  root.add(hStab);

  // Swept vertical tail fin
  const vFinGeo = new THREE.BoxGeometry(0.16, 1.75, 1.05);
  const vFin = new THREE.Mesh(vFinGeo, blackHullMat);
  vFin.position.set(0, 1.05, 7.6);
  vFin.rotation.x = 0.28;
  root.add(vFin);

  // Tail rotor assembly
  const tailRotorGroup = new THREE.Group();
  tailRotorGroup.position.set(0.22, 1.1, 7.75);
  const tailBladeGeo = new THREE.BoxGeometry(0.05, 1.45, 0.16);
  const tailBladeA = new THREE.Mesh(tailBladeGeo, gunmetalMat);
  const tailBladeB = new THREE.Mesh(tailBladeGeo, gunmetalMat);
  tailBladeB.rotation.x = Math.PI / 2;
  tailRotorGroup.add(tailBladeA, tailBladeB);
  root.add(tailRotorGroup);

  // Main rotor mast + twin sweeping blades + rotor blur disc
  const mastGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.75, 10);
  const mast = new THREE.Mesh(mastGeo, gunmetalMat);
  mast.position.set(0, 1.45, -0.2);
  root.add(mast);

  const mainRotorGroup = new THREE.Group();
  mainRotorGroup.position.set(0, 1.82, -0.2);

  const mainBladeGeo = new THREE.BoxGeometry(11.4, 0.06, 0.34);
  const mainBlade = new THREE.Mesh(mainBladeGeo, gunmetalMat);
  mainRotorGroup.add(mainBlade);

  const blurDiscGeo = new THREE.CircleGeometry(5.6, 32);
  blurDiscGeo.rotateX(-Math.PI / 2);
  const blurDiscMat = new THREE.MeshBasicMaterial({
    color: 0xaab7c4,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const blurDisc = new THREE.Mesh(blurDiscGeo, blurDiscMat);
  mainRotorGroup.add(blurDisc);

  root.add(mainRotorGroup);

  return {
    root,
    mainRotorGroup,
    tailRotorGroup,
    afterburners,
  };
}

/**
 * Creates the player-controlled WindFox stealth helicopter and arcade flight controller.
 */
export function createWindFox() {
  const { root, mainRotorGroup, tailRotorGroup, afterburners } = buildWindFoxModel();

  const hullPivot = new THREE.Group();
  hullPivot.add(root);

  const group = new THREE.Group();
  group.add(hullPivot);

  const state = {
    position: new THREE.Vector3(0, 18, 26),
    velocity: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    roll: 0,
    turbo: false,
    speed: 0,
  };

  group.position.copy(state.position);

  const forwardVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();

  function update(dt, input, getGroundHeight) {
    const clampedDt = Math.min(dt, 0.05);

    if (input.toggleTurbo) {
      state.turbo = !state.turbo;
    }

    // Yaw control
    const yawRate = state.turbo ? 1.45 : 1.95;
    state.yaw += input.yaw * yawRate * clampedDt;

    // Heading basis vectors (-Z is forward in Three.js)
    forwardVec.set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
    rightVec.set(Math.cos(state.yaw), 0, -Math.sin(state.yaw));

    // Thrust acceleration
    const thrustAccel = state.turbo ? 165 : 78;
    const strafeAccel = state.turbo ? 70 : 48;
    const verticalAccel = state.turbo ? 72 : 52;

    state.velocity.addScaledVector(forwardVec, input.thrust * thrustAccel * clampedDt);
    state.velocity.addScaledVector(rightVec, input.strafe * strafeAccel * clampedDt);
    state.velocity.y += input.vertical * verticalAccel * clampedDt;

    // Arcade air drag (exponential damping keeps top speed crisp and responsive)
    const horizDrag = state.turbo ? 1.05 : 1.55;
    const vertDrag = 3.2;
    const horizFactor = Math.exp(-horizDrag * clampedDt);
    state.velocity.x *= horizFactor;
    state.velocity.z *= horizFactor;
    state.velocity.y *= Math.exp(-vertDrag * clampedDt);

    // Clamp horizontal top speed
    const maxHorizSpeed = state.turbo ? 145 : 60;
    const horizSpeed = Math.hypot(state.velocity.x, state.velocity.z);
    if (horizSpeed > maxHorizSpeed) {
      const scale = maxHorizSpeed / horizSpeed;
      state.velocity.x *= scale;
      state.velocity.z *= scale;
    }

    // Integrate position
    state.position.addScaledVector(state.velocity, clampedDt);

    // Keep within desert world boundaries
    const worldLimit = 720;
    state.position.x = Math.max(-worldLimit, Math.min(worldLimit, state.position.x));
    state.position.z = Math.max(-worldLimit, Math.min(worldLimit, state.position.z));

    // Ground clearance floor clamp
    const floorHeight = getGroundHeight(state.position.x, state.position.z) + 3.5;
    if (state.position.y < floorHeight) {
      state.position.y = floorHeight;
      if (state.velocity.y < 0) {
        state.velocity.y = 0;
      }
    }

    // Ceiling limit
    const maxAltitude = 320;
    if (state.position.y > maxAltitude) {
      state.position.y = maxAltitude;
      if (state.velocity.y > 0) {
        state.velocity.y = 0;
      }
    }

    // Compute forward & lateral velocity for visual attitude tilt
    const forwardSpeed = state.velocity.dot(forwardVec);
    const rightSpeed = state.velocity.dot(rightVec);

    const targetPitch =
      -THREE.MathUtils.clamp(forwardSpeed / (state.turbo ? 140 : 65), -1, 1) *
        (state.turbo ? 0.34 : 0.24) -
      input.thrust * 0.08;
    const targetRoll =
      -input.yaw * 0.36 -
      THREE.MathUtils.clamp(rightSpeed / 45, -1, 1) * 0.32;

    const tiltLerp = 1 - Math.exp(-7.5 * clampedDt);
    state.pitch = THREE.MathUtils.lerp(state.pitch, targetPitch, tiltLerp);
    state.roll = THREE.MathUtils.lerp(state.roll, targetRoll, tiltLerp);

    group.position.copy(state.position);
    group.rotation.set(0, state.yaw, 0);
    hullPivot.rotation.set(state.pitch, 0, state.roll);

    // Animate rotors
    const mainRotorSpeed = state.turbo ? 38 : 24;
    mainRotorGroup.rotation.y += mainRotorSpeed * clampedDt;
    tailRotorGroup.rotation.x += 34 * clampedDt;

    // Animate afterburner cones
    const pulse = 0.85 + Math.sin(performance.now() * 0.04) * 0.15;
    for (const flame of afterburners) {
      if (state.turbo) {
        flame.scale.set(1.25 * pulse, 1.25 * pulse, 2.2 * pulse);
        flame.material.color.setHex(0xff9b3d);
        flame.material.opacity = 0.88;
      } else {
        const idleScale = 0.45 + Math.max(0, input.thrust) * 0.45;
        flame.scale.set(0.7, 0.7, idleScale * pulse);
        flame.material.color.setHex(0x3fe0ff);
        flame.material.opacity = 0.22 + Math.max(0, input.thrust) * 0.2;
      }
    }

    state.speed = state.velocity.length();
  }

  return {
    group,
    state,
    update,
  };
}
