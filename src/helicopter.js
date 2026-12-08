import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RotorStrobeSystem } from './RotorStrobeSystem.js';

const MPH_PER_MPS = 2.236936;
const TURBO_SPEED_MPS = 300 / MPH_PER_MPS; // ~134.112 m/s (300 mph)
const CRUISE_MAX_SPEED_MPS = 60;
const TURBO_BURN_RATE = 0.1; // 10s total boost reserve
const TURBO_RESTOCK_RATE = 0.6; // ~1.7s refill when landed

/**
 * Creates the player-controlled WindFox stealth helicopter (Bell 222A GLB)
 * with 35mm film-accurate main rotor strobe, spinning tail rotor,
 * retractable gear, deployable weapons, and finite hold-to-fire turbojets.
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
    turboFuel: 1.0,
    landed: false,
    refueling: false,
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
      loadedModel = model;
      modelContainer.add(model);

      // Reparent solid main rotor blades onto the cyclic mast pivot for cross-fade & tilt
      if (mainRotor) {
        rotorMastPivot.add(mainRotor);
        mainRotor.position.set(0, 0, 0);
        rotorStrobe.setSolidBlades(mainRotor);
      }

      applyViewVisibility();
      state.modelLoaded = true;
    },
    undefined,
    (err) => {
      console.error('Failed to load /models/windfox.glb:', err);
    }
  );

  const forwardVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();

  // Procedural 1980s Airwolf Bell 222A cockpit interior (hidden in external view)
  function createCockpitInterior() {
    const cockpit = new THREE.Group();
    // Pilot eye position inside hullPivot (matches glTF cockpit center 0, 1.62, 4.15)
    cockpit.position.set(0, 0.42, -4.15);
    cockpit.visible = false;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x15191f,
      roughness: 0.85,
      metalness: 0.25,
    });
    const glareMat = new THREE.MeshStandardMaterial({
      color: 0x101317,
      roughness: 0.92,
      metalness: 0.1,
    });
    const noseMat = new THREE.MeshStandardMaterial({
      color: 0x14171c,
      roughness: 0.25,
      metalness: 0.65,
    });

    // Procedural 512x256 1980s dual-CRT avionics console texture
    const dashCanvas = document.createElement('canvas');
    dashCanvas.width = 512;
    dashCanvas.height = 256;
    const ctx = dashCanvas.getContext('2d');
    ctx.fillStyle = '#090c10';
    ctx.fillRect(0, 0, 512, 256);

    // Panel framing & bezels
    ctx.strokeStyle = '#1f2b33';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, 500, 244);

    // Left & right phosphor-green vector CRT displays
    function drawCrtScreen(x, y, w, h, title, drawContents) {
      ctx.fillStyle = '#04120b';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#2d8a55';
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, h);

      ctx.fillStyle = '#4dff91';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(title, x + 10, y + 18);
      drawContents(x, y, w, h);
    }

    drawCrtScreen(18, 22, 162, 180, 'TACAN // HORIZON', (x, y, w, h) => {
      const cx = x + w / 2;
      const cy = y + h / 2 + 8;
      ctx.strokeStyle = 'rgba(77, 255, 145, 0.35)';
      ctx.lineWidth = 1.5;
      for (let r = 22; r <= 66; r += 22) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = '#4dff91';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 18, cy);
      ctx.lineTo(x + w - 18, cy);
      ctx.moveTo(cx, y + 32);
      ctx.lineTo(cx, y + h - 16);
      ctx.stroke();
      // Simulated canyon waveform
      ctx.strokeStyle = '#ffb84d';
      ctx.beginPath();
      ctx.moveTo(x + 16, y + h - 26);
      ctx.lineTo(x + 48, y + h - 54);
      ctx.lineTo(cx, y + h - 38);
      ctx.lineTo(x + w - 42, y + h - 62);
      ctx.lineTo(x + w - 16, y + h - 28);
      ctx.stroke();
    });

    drawCrtScreen(332, 22, 162, 180, 'TURBO // SYS MON', (x, y, w, h) => {
      const labels = ['N1', 'N2', 'EGT', 'RPM', 'J1', 'J2'];
      const vals = [0.76, 0.78, 0.58, 0.88, 0.45, 0.46];
      for (let i = 0; i < labels.length; i++) {
        const bx = x + 14 + i * 23;
        const barH = 92;
        const fillH = Math.round(barH * vals[i]);
        ctx.fillStyle = 'rgba(77, 255, 145, 0.14)';
        ctx.fillRect(bx, y + 38, 14, barH);
        ctx.fillStyle = i >= 4 ? '#ffb84d' : '#4dff91';
        ctx.fillRect(bx, y + 38 + (barH - fillH), 14, fillH);
        ctx.fillStyle = '#8efcc0';
        ctx.font = '10px monospace';
        ctx.fillText(labels[i], bx + 1, y + 146);
      }
      ctx.fillStyle = '#4dff91';
      ctx.font = '10px monospace';
      ctx.fillText('MACH-1 READY', x + 14, y + 168);
    });

    // Center analog/LED gauge cluster & annunciators
    const gaugeCenters = [
      [226, 74, 'AI'],
      [286, 74, 'HSI'],
      [226, 146, 'TORQ'],
      [286, 146, 'VSI'],
    ];
    for (const [gx, gy, label] of gaugeCenters) {
      ctx.fillStyle = '#070b0f';
      ctx.beginPath();
      ctx.arc(gx, gy, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#3c4d59';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.strokeStyle = '#4dff91';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + 13, gy - 11);
      ctx.stroke();
      ctx.fillStyle = '#a8ffd0';
      ctx.font = '9px monospace';
      ctx.fillText(label, gx - 11, gy + 16);
    }

    // Bottom annunciator LED strip
    const leds = [
      ['MASTER', '#ffb84d'],
      ['ROTOR', '#4dff91'],
      ['HYD OK', '#4dff91'],
      ['GEN 1/2', '#4dff91'],
      ['ADF', '#4dff91'],
      ['TURBO', '#ff6b57'],
    ];
    leds.forEach(([txt, col], idx) => {
      const lx = 26 + idx * 78;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.fillRect(lx, 214, 68, 22);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(lx, 214, 68, 22);
      ctx.fillStyle = col;
      ctx.font = 'bold 10px monospace';
      ctx.fillText(txt, lx + 8, 229);
    });

    const dashTex = new THREE.CanvasTexture(dashCanvas);
    dashTex.colorSpace = THREE.SRGBColorSpace;
    const dashMat = new THREE.MeshStandardMaterial({
      map: dashTex,
      emissiveMap: dashTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      roughness: 0.35,
      metalness: 0.15,
    });

    // Slender left & right A-pillars framing the wrap-around windshield
    const pillarGeo = new THREE.BoxGeometry(0.055, 0.86, 0.065);
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(pillarGeo, frameMat);
      pillar.position.set(side * 0.64, 0.11, -0.72);
      pillar.rotation.z = side * 0.12;
      pillar.rotation.x = 0.22;
      cockpit.add(pillar);

      // Side sill rails visible during cockpit free-look
      const sill = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 1.15), frameMat);
      sill.position.set(side * 0.76, -0.25, -0.35);
      cockpit.add(sill);
    }

    // Slim upper eyebrow header framing the top canopy rim cleanly
    const eyebrow = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.04, 0.1), frameMat);
    eyebrow.position.set(0, 0.44, -0.72);
    cockpit.add(eyebrow);

    // Sculpted glare shield framing the lower dash cleanly above the bottom HUD bar
    const glareShield = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.035, 0.22), glareMat);
    glareShield.position.set(0, -0.21, -0.85);
    glareShield.rotation.x = 0.1;
    cockpit.add(glareShield);

    // Backlit 1980s CRT avionics panel angled toward the pilot (fully visible above HUD bar)
    const dashPanel = new THREE.Mesh(new THREE.PlaneGeometry(1.22, 0.175), dashMat);
    dashPanel.position.set(0, -0.295, -0.77);
    dashPanel.rotation.x = -0.26;
    cockpit.add(dashPanel);

    // Low center console pedestal shroud
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.36), glareMat);
    pedestal.position.set(0, -0.45, -0.68);
    cockpit.add(pedestal);

    // Tapered gloss-black Bell 222A nose cowling visible over the glare shield
    const noseCowling = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.14, 1.0), noseMat);
    noseCowling.position.set(0, -0.34, -1.44);
    noseCowling.rotation.x = 0.22;
    cockpit.add(noseCowling);

    return cockpit;
  }

  const cockpitGroup = createCockpitInterior();
  hullPivot.add(cockpitGroup);

  let loadedModel = null;
  let viewMode = 'external';

  function applyViewVisibility() {
    const isCockpit = viewMode === 'cockpit';
    cockpitGroup.visible = isCockpit;
    if (loadedModel) {
      loadedModel.visible = !isCockpit;
    }
    for (const flame of afterburners) {
      flame.visible = !isCockpit;
    }
  }

  function setViewMode(mode) {
    viewMode = mode === 'cockpit' ? 'cockpit' : 'external';
    applyViewVisibility();
  }

  const freeLookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const freeLookQuat = new THREE.Quaternion();

  function getCockpitCameraTransform(outPos, outQuat, lookYaw = 0, lookPitch = 0) {
    group.updateMatrixWorld(true);
    cockpitGroup.getWorldPosition(outPos);
    hullPivot.getWorldQuaternion(outQuat);
    if (lookYaw !== 0 || lookPitch !== 0) {
      freeLookEuler.set(lookPitch, lookYaw, 0, 'YXZ');
      freeLookQuat.setFromEuler(freeLookEuler);
      outQuat.multiply(freeLookQuat);
    }
  }

  function moveTowards(current, target, maxDelta) {
    if (Math.abs(target - current) <= maxDelta) return target;
    return current + Math.sign(target - current) * maxDelta;
  }

  function update(dt, input, getGroundHeight) {
    const clampedDt = Math.min(dt, 0.05);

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

    // Hold-to-fire turbojets: only fire while F is held and finite boost fuel remains
    state.turbo = Boolean(input.turboHeld && state.turboFuel > 0 && state.engineRunning);
    if (state.turbo) {
      state.turboFuel = Math.max(0, state.turboFuel - TURBO_BURN_RATE * clampedDt);
      if (state.turboFuel <= 0) {
        state.turbo = false;
      }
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

    // Horizontal & vertical thrust
    const verticalAccel = state.turbo ? 72 : 52;
    state.velocity.y += input.vertical * verticalAccel * clampedDt;
    state.velocity.y *= Math.exp(-3.2 * clampedDt);

    if (state.turbo) {
      // Immediate 300 mph forward surge while F is held
      const currentLat = state.velocity.dot(rightVec);
      const nextLat = THREE.MathUtils.clamp(
        currentLat * Math.exp(-3.5 * clampedDt) + input.strafe * 70 * clampedDt,
        -45,
        45
      );
      state.velocity.x = forwardVec.x * TURBO_SPEED_MPS + rightVec.x * nextLat;
      state.velocity.z = forwardVec.z * TURBO_SPEED_MPS + rightVec.z * nextLat;
    } else {
      const preHorizSpeed = Math.hypot(state.velocity.x, state.velocity.z);
      const thrustAccel = 78;
      const strafeAccel = 48;
      state.velocity.x +=
        (forwardVec.x * input.thrust * thrustAccel + rightVec.x * input.strafe * strafeAccel) *
        clampedDt;
      state.velocity.z +=
        (forwardVec.z * input.thrust * thrustAccel + rightVec.z * input.strafe * strafeAccel) *
        clampedDt;

      // Natural aerodynamic drag (stronger ground friction when touching down)
      const floorPreview = getGroundHeight(state.position.x, state.position.z) + (state.gearDown ? 1.35 : 2.0);
      const onGround = state.position.y <= floorPreview + 0.15 && state.gearDown && input.vertical <= 0;
      const horizDrag = onGround ? 6.0 : 1.55;
      const horizFactor = Math.exp(-horizDrag * clampedDt);
      state.velocity.x *= horizFactor;
      state.velocity.z *= horizFactor;

      // Clamp normal cruise acceleration without snapping down from a fresh 300 mph coast
      if (preHorizSpeed <= CRUISE_MAX_SPEED_MPS + 0.5) {
        const nextHoriz = Math.hypot(state.velocity.x, state.velocity.z);
        if (nextHoriz > CRUISE_MAX_SPEED_MPS) {
          const scale = CRUISE_MAX_SPEED_MPS / nextHoriz;
          state.velocity.x *= scale;
          state.velocity.z *= scale;
        }
      }
    }

    // Integrate position (infinite world — no horizontal bounds)
    state.position.addScaledVector(state.velocity, clampedDt);

    // Ground clearance floor clamp
    const floorHeight = getGroundHeight(state.position.x, state.position.z) + (state.gearDown ? 1.35 : 2.0);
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

    // Landing detection & strict ground-only turboboost restock
    const horizSpeed = Math.hypot(state.velocity.x, state.velocity.z);
    state.landed =
      state.position.y <= floorHeight + 0.15 &&
      state.gearDown &&
      state.gearProgress > 0.8 &&
      input.vertical <= 0 &&
      !state.turbo &&
      horizSpeed < 14;

    if (state.landed && state.turboFuel < 1.0) {
      state.turboFuel = Math.min(1.0, state.turboFuel + TURBO_RESTOCK_RATE * clampedDt);
      state.refueling = true;
    } else {
      state.refueling = false;
    }

    // Attitude tilt from forward/lateral velocity
    const forwardSpeed = state.velocity.dot(forwardVec);
    const rightSpeed = state.velocity.dot(rightVec);

    const targetPitch =
      -THREE.MathUtils.clamp(forwardSpeed / (state.turbo ? TURBO_SPEED_MPS : 65), -1, 1) *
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
      (state.turbo ? 1 : input.thrust) * 0.045,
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

    // Animate rear turbojet afterburner cones (only brightly ignited while F is held & fueled)
    const pulse = 0.85 + Math.sin(performance.now() * 0.04) * 0.15;
    for (const flame of afterburners) {
      if (state.turbo) {
        flame.scale.set(1.25 * pulse, 1.25 * pulse, 2.35 * pulse);
        flame.material.color.setHex(0xff9b3d);
        flame.material.opacity = 0.9;
      } else {
        const idleScale = 0.32 + Math.max(0, input.thrust) * 0.35;
        flame.scale.set(0.6, 0.6, idleScale * pulse);
        flame.material.color.setHex(0x3fe0ff);
        flame.material.opacity = 0.15 + Math.max(0, input.thrust) * 0.15;
      }
    }

    state.speed = horizSpeed;
  }

  return {
    group,
    state,
    rotorStrobe,
    setViewMode,
    getCockpitCameraTransform,
    update,
  };
}
