import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RotorStrobeSystem } from './RotorStrobeSystem.js';

/**
 * Creates the player-controlled WindFox stealth helicopter (Bell 222A GLB)
 * with 35mm film-accurate main rotor strobe, spinning tail rotor,
 * retractable gear, deployable weapons, and afterburners.
 */
export function createWindFox() {
  const hullPivot = new THREE.Group();
  const group = new THREE.Group();
  group.add(hullPivot);

  // Rotate glTF +Z nose to Three.js -Z forward and center vertically around flight pivot
  const modelContainer = new THREE.Group();
  modelContainer.rotation.y = Math.PI;
  modelContainer.position.y = -1.2;
  hullPivot.add(modelContainer);

  // Main rotor mast pivot (at glTF mast center: x=0, y=3.444, z=2.18)
  const rotorMastPivot = new THREE.Group();
  rotorMastPivot.position.set(0, 3.444, 2.18);
  modelContainer.add(rotorMastPivot);

  // 1980s 35mm 24fps 180-deg shutter main rotor strobe system
  const rotorStrobe = new RotorStrobeSystem({
    radius: 6.07,
    bladeAngleOffset: -1.9714,
    discrete24fps: true,
  });
  rotorMastPivot.add(rotorStrobe.group);

  // Twin rear turbojet afterburner cones (tip pointing rearward along -Z in glTF space)
  const flameGeo = new THREE.ConeGeometry(0.18, 1.7, 14);
  flameGeo.rotateX(-Math.PI / 2);
  const afterburners = [];
  for (const side of [-1, 1]) {
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x3fe0ff,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(side * 0.84, 0.70, -0.85);
    modelContainer.add(flame);
    afterburners.push(flame);
  }

  const state = {
    position: new THREE.Vector3(0, 18, 26),
    velocity: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    roll: 0,
    turbo: false,
    speed: 0,
    gearDown: true,
    gearProgress: 1.0,
    weaponsOut: false,
    weaponsProgress: 0.0,
    engineRunning: true,
    rotorRpm: 348,
    discrete24fps: true,
    modelLoaded: false,
  };

  group.position.copy(state.position);

  let tailRotor = null;
  let mixer = null;
  let gearAction = null;
  let gearClip = null;
  let weaponsAction = null;
  let weaponsClip = null;

  const loader = new GLTFLoader();
  loader.load(
    '/models/windfox.glb',
    (gltf) => {
      const model = gltf.scene;
      const mainRotor = model.getObjectByName('Airwolf_Main_Rotor_Blades') || null;
      tailRotor = model.getObjectByName('Airwolf_Tail_Rotor_Blades') || null;

      mixer = new THREE.AnimationMixer(model);

      gearClip = THREE.AnimationClip.findByName(gltf.animations, 'GearDeploy');
      if (gearClip) {
        gearAction = mixer.clipAction(gearClip);
        gearAction.loop = THREE.LoopOnce;
        gearAction.clampWhenFinished = true;
        gearAction.play();
        gearAction.paused = true;
        gearAction.time = state.gearProgress * gearClip.duration;
      }

      weaponsClip = THREE.AnimationClip.findByName(gltf.animations, 'WeaponsDeploy');
      if (weaponsClip) {
        weaponsAction = mixer.clipAction(weaponsClip);
        weaponsAction.loop = THREE.LoopOnce;
        weaponsAction.clampWhenFinished = true;
        weaponsAction.play();
        weaponsAction.paused = true;
        weaponsAction.time = state.weaponsProgress * weaponsClip.duration;
      }

      mixer.update(0);
      modelContainer.add(model);

      // Reparent solid main rotor blades onto the cyclic mast pivot for cross-fade & tilt
      if (mainRotor) {
        rotorMastPivot.add(mainRotor);
        mainRotor.position.set(0, 0, 0);
        rotorStrobe.setSolidBlades(mainRotor);
      }

      state.modelLoaded = true;
    },
    undefined,
    (err) => {
      console.error('Failed to load /models/windfox.glb:', err);
    }
  );

  const forwardVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();

  function moveTowards(current, target, maxDelta) {
    if (Math.abs(target - current) <= maxDelta) return target;
    return current + Math.sign(target - current) * maxDelta;
  }

  function update(dt, input, getGroundHeight) {
    const clampedDt = Math.min(dt, 0.05);

    if (input.toggleTurbo) {
      state.turbo = !state.turbo;
    }
    if (input.toggleGear) {
      state.gearDown = !state.gearDown;
    }
    if (input.toggleWeapons) {
      state.weaponsOut = !state.weaponsOut;
    }
    if (input.toggleRotorSpool) {
      state.engineRunning = !state.engineRunning;
    }
    if (input.toggleFilmCadence) {
      state.discrete24fps = !state.discrete24fps;
      rotorStrobe.discrete24fps = state.discrete24fps;
    }

    // Interpolate gear & weapons animation progress
    state.gearProgress = moveTowards(state.gearProgress, state.gearDown ? 1 : 0, 1.8 * clampedDt);
    state.weaponsProgress = moveTowards(state.weaponsProgress, state.weaponsOut ? 1 : 0, 2.2 * clampedDt);

    if (mixer) {
      if (gearAction && gearClip) {
        gearAction.time = state.gearProgress * gearClip.duration;
      }
      if (weaponsAction && weaponsClip) {
        weaponsAction.time = state.weaponsProgress * weaponsClip.duration;
      }
      mixer.update(0);
    }

    // Simulate Bell 222 rotor RPM (348 RPM nominal, dipping under collective/thrust load)
    let targetRpm = 0;
    if (state.engineRunning) {
      targetRpm = 348;
      if (input.vertical > 0) targetRpm -= 14;
      else if (input.vertical < 0) targetRpm += 6;
      if (input.thrust > 0) targetRpm -= 5;
      if (state.turbo) targetRpm += 8;
    }
    const rpmSlew = state.engineRunning && state.rotorRpm > 280 ? 28 : 95;
    state.rotorRpm = moveTowards(state.rotorRpm, targetRpm, rpmSlew * clampedDt);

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

    // Arcade air drag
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

    // World bounds
    const worldLimit = 720;
    state.position.x = Math.max(-worldLimit, Math.min(worldLimit, state.position.x));
    state.position.z = Math.max(-worldLimit, Math.min(worldLimit, state.position.z));

    // Ground clearance floor clamp
    const floorHeight = getGroundHeight(state.position.x, state.position.z) + 2.2;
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

    // Attitude tilt from forward/lateral velocity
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

    // Cyclic rotor mast tilt (relative to modelContainer rotated 180 deg)
    rotorMastPivot.rotation.x = THREE.MathUtils.lerp(
      rotorMastPivot.rotation.x,
      input.thrust * 0.045,
      tiltLerp
    );
    rotorMastPivot.rotation.z = THREE.MathUtils.lerp(
      rotorMastPivot.rotation.z,
      input.strafe * 0.045,
      tiltLerp
    );

    // Update 35mm main rotor strobe & tail rotor
    rotorStrobe.update(clampedDt, state.rotorRpm);
    if (tailRotor) {
      tailRotor.rotation.x += 34 * (state.rotorRpm / 348) * clampedDt;
    }

    // Animate rear turbojet afterburner cones
    const pulse = 0.85 + Math.sin(performance.now() * 0.04) * 0.15;
    for (const flame of afterburners) {
      if (state.turbo) {
        flame.scale.set(1.25 * pulse, 1.25 * pulse, 2.35 * pulse);
        flame.material.color.setHex(0xff9b3d);
        flame.material.opacity = 0.88;
      } else {
        const idleScale = 0.35 + Math.max(0, input.thrust) * 0.4;
        flame.scale.set(0.65, 0.65, idleScale * pulse);
        flame.material.color.setHex(0x3fe0ff);
        flame.material.opacity = 0.18 + Math.max(0, input.thrust) * 0.18;
      }
    }

    state.speed = state.velocity.length();
  }

  return {
    group,
    state,
    rotorStrobe,
    update,
  };
}
