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
    position: new THREE.Vector3(0, 1.35, 0),
    velocity: new THREE.Vector3(),
    yaw: 0,
    yawVelocity: 0,
    pitch: 0,
    roll: 0,
    cyclicPitch: 0,
    cyclicRoll: 0,
    collective: 0,
    turbo: false,
    turboBlockedByGear: false,
    turboFuel: 1.0,
    landed: true,
    inLair: true,
    hasExitedLair: false,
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
    crashed: false,
    crashReason: '',
    crashSpeedMps: 0,
    crashJustHappened: false,
    scrapeIntensity: 0,
    scrapePoint: new THREE.Vector3(),
    crashSmokeTimer: 0,
  };

  const crashAngVel = new THREE.Vector3();
  const impactNormal = new THREE.Vector3();
  const hullMaterialBackups = [];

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
      canopyGlazing = model.getObjectByName('Airwolf_Canopy_Glazing') || null;
      const seenMats = new Set();
      model.traverse((child) => {
        if (!child.isMesh || !child.material) return;
        if (child === canopyGlazing || child.name === 'Airwolf_Canopy_Glazing') return;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (m && !seenMats.has(m) && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) {
            seenMats.add(m);
            hullMaterialBackups.push({
              mat: m,
              color: m.color.clone(),
              roughness: m.roughness,
            });
          }
        }
      });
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

  // Anchor & flush 1980s CRT avionics faceplates mounted inside the real Blender cockpit
  const cockpitEyeAnchor = new THREE.Object3D();
  cockpitEyeAnchor.position.set(-0.36, 1.5, 3.86);
  modelContainer.add(cockpitEyeAnchor);

  const cockpitLight = new THREE.PointLight(0x9ec4b8, 0, 3.2);
  cockpitLight.position.set(0, 1.62, 3.95);
  modelContainer.add(cockpitLight);

  function createCrtTexture(width, height, drawFn) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    drawFn(ctx, width, height);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function createCockpitAvionicsOverlay() {
    const overlay = new THREE.Group();

    // 1. Main Instrument Panel CRT Faceplate (flush on Blender face 78: Y=-4.54)
    const mainDashTex = createCrtTexture(512, 160, (ctx, w, h) => {
      ctx.fillStyle = '#070b0f';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#1d2a33';
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, w - 8, h - 8);

      // Left TACAN / Terrain Vector CRT
      ctx.fillStyle = '#03120a';
      ctx.fillRect(14, 12, 152, 110);
      ctx.strokeStyle = '#2d8a55';
      ctx.lineWidth = 2;
      ctx.strokeRect(14, 12, 152, 110);
      ctx.fillStyle = '#4dff91';
      ctx.font = 'bold 10px monospace';
      ctx.fillText('TACAN // HORIZON', 22, 26);
      const rcx = 90;
      const rcy = 72;
      ctx.strokeStyle = 'rgba(77, 255, 145, 0.35)';
      ctx.lineWidth = 1;
      for (const r of [14, 28, 40]) {
        ctx.beginPath();
        ctx.arc(rcx, rcy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = '#4dff91';
      ctx.beginPath();
      ctx.moveTo(28, rcy);
      ctx.lineTo(152, rcy);
      ctx.moveTo(rcx, 34);
      ctx.lineTo(rcx, 112);
      ctx.stroke();
      ctx.strokeStyle = '#ffb84d';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(18, 108);
      ctx.lineTo(52, 86);
      ctx.lineTo(90, 96);
      ctx.lineTo(126, 78);
      ctx.lineTo(160, 104);
      ctx.stroke();

      // Center Backlit Gauges (AI, HSI, TORQ, VSI)
      const gauges = [
        [218, 44, 'AI'],
        [286, 44, 'HSI'],
        [218, 98, 'TORQ'],
        [286, 98, 'VSI'],
      ];
      for (const [gx, gy, lbl] of gauges) {
        ctx.fillStyle = '#060a0d';
        ctx.beginPath();
        ctx.arc(gx, gy, 21, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#3c4f5c';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = '#4dff91';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx + 11, gy - 9);
        ctx.stroke();
        ctx.fillStyle = '#a8ffd0';
        ctx.font = '8px monospace';
        ctx.fillText(lbl, gx - 10, gy + 14);
      }

      // Right TURBO // SYS MON CRT
      ctx.fillStyle = '#03120a';
      ctx.fillRect(344, 12, 154, 110);
      ctx.strokeStyle = '#2d8a55';
      ctx.lineWidth = 2;
      ctx.strokeRect(344, 12, 154, 110);
      ctx.fillStyle = '#4dff91';
      ctx.font = 'bold 10px monospace';
      ctx.fillText('TURBO // SYS MON', 352, 26);
      const labels = ['N1', 'N2', 'EGT', 'RPM', 'J1', 'J2'];
      const vals = [0.78, 0.8, 0.56, 0.9, 0.48, 0.49];
      for (let i = 0; i < labels.length; i++) {
        const bx = 354 + i * 22;
        const barH = 56;
        const fillH = Math.round(barH * vals[i]);
        ctx.fillStyle = 'rgba(77, 255, 145, 0.14)';
        ctx.fillRect(bx, 34, 13, barH);
        ctx.fillStyle = i >= 4 ? '#ffb84d' : '#4dff91';
        ctx.fillRect(bx, 34 + (barH - fillH), 13, fillH);
        ctx.fillStyle = '#8efcc0';
        ctx.font = '9px monospace';
        ctx.fillText(labels[i], bx, 102);
      }
      ctx.fillStyle = '#4dff91';
      ctx.font = '9px monospace';
      ctx.fillText('MACH-1 READY', 354, 116);

      // Bottom annunciators
      const leds = [
        ['MASTER', '#ffb84d'],
        ['ROTOR', '#4dff91'],
        ['HYD OK', '#4dff91'],
        ['GEN 1/2', '#4dff91'],
        ['ADF', '#4dff91'],
        ['TURBO', '#ff6b57'],
      ];
      leds.forEach(([txt, col], idx) => {
        const lx = 18 + idx * 80;
        ctx.fillStyle = '#04080a';
        ctx.fillRect(lx, 132, 70, 18);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(lx, 132, 70, 18);
        ctx.fillStyle = col;
        ctx.font = 'bold 9px monospace';
        ctx.fillText(txt, lx + 10, 144);
      });
    });

    const mainDashMat = new THREE.MeshStandardMaterial({
      map: mainDashTex,
      emissiveMap: mainDashTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      roughness: 0.32,
      metalness: 0.15,
    });
    const mainDashMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.16, 0.29), mainDashMat);
    mainDashMesh.position.set(0, 1.0, 4.532);
    mainDashMesh.rotation.y = Math.PI;
    overlay.add(mainDashMesh);

    // 2. Upper Center Glare-Shield Pod CRT (flush on Blender face 82: Y=-4.47)
    const podTex = createCrtTexture(512, 128, (ctx, w, h) => {
      ctx.fillStyle = '#050a0d';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#2d8a55';
      ctx.lineWidth = 4;
      ctx.strokeRect(6, 6, w - 12, h - 12);

      // Left pitch/roll horizon CRT
      ctx.fillStyle = '#03140b';
      ctx.fillRect(18, 16, 154, h - 32);
      ctx.strokeStyle = '#4dff91';
      ctx.lineWidth = 2;
      ctx.strokeRect(18, 16, 154, h - 32);
      ctx.beginPath();
      ctx.moveTo(30, h / 2);
      ctx.lineTo(160, h / 2);
      ctx.moveTo(95, 28);
      ctx.lineTo(95, h - 28);
      ctx.stroke();
      ctx.fillStyle = '#ffb84d';
      ctx.font = 'bold 12px monospace';
      ctx.fillText('WINDFOX // MACH-1', 26, 36);

      // Center tactical status readout
      ctx.fillStyle = '#4dff91';
      ctx.font = 'bold 14px monospace';
      ctx.fillText('BELL 222A NAV', 194, 42);
      ctx.fillStyle = '#ffb84d';
      ctx.fillText('TURBOJET ARMED', 194, 68);
      ctx.fillStyle = '#8efcc0';
      ctx.font = '12px monospace';
      ctx.fillText('RPM 348  ·  11.6 HZ', 194, 96);

      // Right status bar matrix
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = i < 4 ? '#4dff91' : '#ffb84d';
        ctx.fillRect(366 + i * 20, 32 + (i % 2) * 12, 12, 62 - (i % 2) * 12);
      }
    });

    const podMat = new THREE.MeshStandardMaterial({
      map: podTex,
      emissiveMap: podTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      roughness: 0.3,
      metalness: 0.15,
    });
    const podMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.115), podMat);
    podMesh.position.set(0, 1.21, 4.462);
    podMesh.rotation.y = Math.PI;
    overlay.add(podMesh);

    // 3. Center Console Pedestal Radio/Keypad Strip (flush on Blender Z=0.94 console)
    const consoleTex = createCrtTexture(128, 384, (ctx, w, h) => {
      ctx.fillStyle = '#070a0e';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#24323d';
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, w - 8, h - 8);

      for (let row = 0; row < 12; row++) {
        const y = 16 + row * 29;
        ctx.fillStyle = '#03110a';
        ctx.fillRect(14, y, w - 28, 20);
        ctx.strokeStyle = row % 4 === 0 ? '#ffb84d' : '#2d8a55';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(14, y, w - 28, 20);
        for (let col = 0; col < 4; col++) {
          ctx.fillStyle = row % 3 === 0 && col === 0 ? '#ffb84d' : '#4dff91';
          ctx.fillRect(20 + col * 22, y + 6, 14, 8);
        }
      }
    });

    const consoleMat = new THREE.MeshStandardMaterial({
      map: consoleTex,
      emissiveMap: consoleTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.72,
      roughness: 0.38,
      metalness: 0.2,
    });
    const consolePivot = new THREE.Group();
    consolePivot.position.set(0, 0.946, 4.14);
    consolePivot.rotation.y = Math.PI;
    const consoleMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.96), consoleMat);
    consoleMesh.rotation.x = -Math.PI / 2;
    consolePivot.add(consoleMesh);
    overlay.add(consolePivot);

    return overlay;
  }

  modelContainer.add(createCockpitAvionicsOverlay());

  let loadedModel = null;
  let canopyGlazing = null;
  let viewMode = 'external';
  let matrixWorldDirty = true;

  function applyViewVisibility() {
    const isCockpit = viewMode === 'cockpit';
    if (loadedModel) {
      loadedModel.visible = true;
    }
    cockpitLight.intensity = isCockpit ? 1.8 : 0;

    if (canopyGlazing && canopyGlazing.material) {
      const mats = Array.isArray(canopyGlazing.material)
        ? canopyGlazing.material
        : [canopyGlazing.material];
      for (const mat of mats) {
        mat.transparent = true;
        mat.depthWrite = false;
        mat.opacity = isCockpit ? 0.08 : 0.52;
        mat.side = isCockpit ? THREE.DoubleSide : THREE.FrontSide;
        mat.needsUpdate = true;
      }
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
    if (matrixWorldDirty) {
      group.updateMatrixWorld(true);
      matrixWorldDirty = false;
    }
    cockpitEyeAnchor.getWorldPosition(outPos);
    hullPivot.getWorldQuaternion(outQuat);
    if (lookYaw !== 0 || lookPitch !== 0) {
      freeLookEuler.set(lookPitch, lookYaw, 0, 'YXZ');
      freeLookQuat.setFromEuler(freeLookEuler);
      outQuat.multiply(freeLookQuat);
    }
  }

  const localLeftMuzzle = new THREE.Vector3(1.75, 0.68, 1.75);
  const localRightMuzzle = new THREE.Vector3(-1.75, 0.68, 1.75);
  const localVentralMuzzle = new THREE.Vector3(0, 0.42, 3.65);
  const hullWorldQuat = new THREE.Quaternion();

  function getWeaponMuzzles(outLeft, outRight, outVentral, outForward) {
    if (matrixWorldDirty) {
      group.updateMatrixWorld(true);
      matrixWorldDirty = false;
    }
    outLeft.copy(localLeftMuzzle).applyMatrix4(modelContainer.matrixWorld);
    outRight.copy(localRightMuzzle).applyMatrix4(modelContainer.matrixWorld);
    outVentral.copy(localVentralMuzzle).applyMatrix4(modelContainer.matrixWorld);
    hullPivot.getWorldQuaternion(hullWorldQuat);
    outForward.set(0, 0, -1).applyQuaternion(hullWorldQuat).normalize();
  }

  function moveTowards(current, target, maxDelta) {
    if (Math.abs(target - current) <= maxDelta) return target;
    return current + Math.sign(target - current) * maxDelta;
  }

  function sampleGroundNormal(getGroundHeight, x, z, outNormal) {
    const eps = 1.5;
    const hL = getGroundHeight(x - eps, z);
    const hR = getGroundHeight(x + eps, z);
    const hD = getGroundHeight(x, z - eps);
    const hU = getGroundHeight(x, z + eps);
    outNormal.set(-(hR - hL) / (2 * eps), 1, -(hU - hD) / (2 * eps)).normalize();
    return outNormal;
  }

  function triggerCrash(reason, normalX, normalY, normalZ, impactSpeed) {
    if (state.crashed) return;
    state.crashed = true;
    state.crashJustHappened = true;
    state.crashReason = reason;
    state.crashSpeedMps = Math.max(impactSpeed, state.velocity.length());
    state.crashSmokeTimer = 0;
    state.engineRunning = false;
    state.turbo = false;
    state.turboBlockedByGear = false;
    state.landed = false;
    state.refueling = false;

    const nx = normalX;
    const ny = normalY;
    const nz = normalZ;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    const ux = nx / nLen;
    const uy = ny / nLen;
    const uz = nz / nLen;

    const vDotN = state.velocity.x * ux + state.velocity.y * uy + state.velocity.z * uz;
    if (vDotN < 0) {
      const restitution = 0.34;
      state.velocity.x = state.velocity.x * 0.58 - (restitution + 0.58) * vDotN * ux;
      state.velocity.y = state.velocity.y * 0.58 - (restitution + 0.58) * vDotN * uy;
      state.velocity.z = state.velocity.z * 0.58 - (restitution + 0.58) * vDotN * uz;
    } else {
      state.velocity.multiplyScalar(0.55);
    }

    // Add upward tumble pop so crashes in the canyon/caverns break apart dynamically
    state.velocity.y = Math.min(18, Math.max(state.velocity.y, 4.5 + Math.min(8, impactSpeed * 0.2)));
    const totalSpeed = state.velocity.length();
    if (totalSpeed > 48) {
      state.velocity.multiplyScalar(48 / totalSpeed);
    }

    const tumbleScale = THREE.MathUtils.clamp(impactSpeed / 16, 0.85, 1.9);
    const spinSign = Math.random() < 0.5 ? -1 : 1;
    crashAngVel.set(
      (2.2 + Math.random() * 2.0) * tumbleScale * (Math.random() < 0.5 ? 1 : -1),
      (2.4 + Math.random() * 2.6) * tumbleScale * spinSign,
      (3.0 + Math.random() * 2.5) * tumbleScale * -spinSign
    );

    for (let i = 0; i < hullMaterialBackups.length; i++) {
      const b = hullMaterialBackups[i];
      b.mat.color.copy(b.color).multiplyScalar(0.18);
      b.mat.roughness = 0.94;
    }
    for (const flame of afterburners) {
      flame.visible = false;
    }
  }

  function resetToLair() {
    state.position.set(0, 1.35, 0);
    state.velocity.set(0, 0, 0);
    state.yaw = 0;
    state.yawVelocity = 0;
    state.pitch = 0;
    state.roll = 0;
    state.cyclicPitch = 0;
    state.cyclicRoll = 0;
    state.collective = 0;
    state.turbo = false;
    state.turboBlockedByGear = false;
    state.turboFuel = 1.0;
    state.landed = true;
    state.inLair = true;
    state.hasExitedLair = false;
    state.refueling = false;
    state.speed = 0;
    state.gearDown = true;
    state.gearProgress = 1.0;
    state.weaponsOut = false;
    state.weaponsProgress = 0.0;
    state.engineRunning = true;
    state.rotorRpm = 348;
    state.crashed = false;
    state.crashReason = '';
    state.crashSpeedMps = 0;
    state.crashJustHappened = false;
    state.scrapeIntensity = 0;
    state.crashSmokeTimer = 0;
    crashAngVel.set(0, 0, 0);

    for (let i = 0; i < hullMaterialBackups.length; i++) {
      const b = hullMaterialBackups[i];
      b.mat.color.copy(b.color);
      b.mat.roughness = b.roughness;
    }
    applyViewVisibility();

    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    hullPivot.rotation.set(0, 0, 0);
    if (mixer) {
      if (gearAction && gearClip) gearAction.time = state.gearProgress * gearClip.duration;
      if (weaponsAction && weaponsClip) weaponsAction.time = state.weaponsProgress * weaponsClip.duration;
      mixer.update(0);
    }
    matrixWorldDirty = true;
  }

  function update(dt, input, getGroundHeight, lair = null) {
    const clampedDt = Math.min(dt, 0.05);
    state.crashJustHappened = false;
    state.scrapeIntensity = 0;

    if (state.crashed) {
      // Spool rotors down rapidly after impact
      state.rotorRpm = moveTowards(state.rotorRpm, 0, 420 * clampedDt);
      rotorStrobe.update(clampedDt, state.rotorRpm);
      if (tailRotor) {
        tailRotor.rotation.x += 34 * (state.rotorRpm / 348) * clampedDt;
      }

      // Ballistic gravity, tumbling & wall/ground bounce physics
      state.velocity.y -= 26 * clampedDt;
      state.position.addScaledVector(state.velocity, clampedDt);
      state.pitch += crashAngVel.x * clampedDt;
      state.yaw += crashAngVel.y * clampedDt;
      state.roll += crashAngVel.z * clampedDt;

      if (lair && state.position.y < lair.rimY + 1.2) {
        const radialDist = Math.hypot(state.position.x, state.position.z);
        if (state.inLair) {
          const maxR = Math.max(2.5, lair.getInnerRadius(state.position.y) - 4.2);
          if (radialDist > maxR && radialDist > 1e-4) {
            const nx = state.position.x / radialDist;
            const nz = state.position.z / radialDist;
            state.position.x = nx * maxR;
            state.position.z = nz * maxR;
            const outwardVel = state.velocity.x * nx + state.velocity.z * nz;
            if (outwardVel > 0) {
              state.velocity.x -= 1.3 * outwardVel * nx;
              state.velocity.z -= 1.3 * outwardVel * nz;
            }
          }
        } else if (radialDist < lair.outerRadius && radialDist > 1e-4) {
          const nx = state.position.x / radialDist;
          const nz = state.position.z / radialDist;
          state.position.x = nx * lair.outerRadius;
          state.position.z = nz * lair.outerRadius;
          const inwardVel = state.velocity.x * nx + state.velocity.z * nz;
          if (inwardVel < 0) {
            state.velocity.x -= 1.3 * inwardVel * nx;
            state.velocity.z -= 1.3 * inwardVel * nz;
          }
        }
      }

      const crashFloorY = getGroundHeight(state.position.x, state.position.z) + 1.15;
      if (state.position.y < crashFloorY) {
        state.position.y = crashFloorY;
        sampleGroundNormal(getGroundHeight, state.position.x, state.position.z, impactNormal);
        const vn = -state.velocity.dot(impactNormal);
        if (vn > 3.5) {
          state.velocity.addScaledVector(impactNormal, 1.28 * vn);
          state.velocity.multiplyScalar(0.74);
          state.scrapeIntensity = Math.min(1, vn / 18);
          state.scrapePoint.copy(state.position);
          crashAngVel.multiplyScalar(0.78);
        } else {
          if (vn > 0) {
            state.velocity.addScaledVector(impactNormal, vn);
          }
          const slideFriction = Math.exp(-3.4 * clampedDt);
          state.velocity.x *= slideFriction;
          state.velocity.z *= slideFriction;
          crashAngVel.multiplyScalar(Math.exp(-4.8 * clampedDt));
        }
      }

      group.position.copy(state.position);
      group.rotation.set(0, state.yaw, 0);
      hullPivot.rotation.set(state.pitch, 0, state.roll);
      state.speed = Math.hypot(state.velocity.x, state.velocity.z);
      matrixWorldDirty = true;
      return;
    }

    if (input.toggleGear) {
      state.gearDown = !state.gearDown;
    }
    if (input.toggleWeapons) {
      state.weaponsOut = !state.weaponsOut;
    } else if (input.fireCannon || input.fireMissile) {
      state.weaponsOut = true;
    }
    if (input.toggleRotorSpool) {
      state.engineRunning = !state.engineRunning;
    }
    if (input.toggleFilmCadence) {
      state.discrete24fps = !state.discrete24fps;
      rotorStrobe.discrete24fps = state.discrete24fps;
    }

    // Interpolate gear & weapons animation progress (skip mixer work when stationary)
    const prevGearProgress = state.gearProgress;
    const prevWeaponsProgress = state.weaponsProgress;
    state.gearProgress = moveTowards(state.gearProgress, state.gearDown ? 1 : 0, 1.8 * clampedDt);
    state.weaponsProgress = moveTowards(state.weaponsProgress, state.weaponsOut ? 1 : 0, 2.2 * clampedDt);

    // Hold-to-fire turbojets: locked until landing gear is retracted up and boost fuel remains
    const gearRetracted = !state.gearDown && state.gearProgress <= 0.1;
    state.turboBlockedByGear = Boolean(
      input.turboHeld && state.turboFuel > 0 && state.engineRunning && !gearRetracted
    );
    state.turbo = Boolean(
      input.turboHeld && state.turboFuel > 0 && state.engineRunning && gearRetracted
    );
    if (state.turbo) {
      state.turboFuel = Math.max(0, state.turboFuel - TURBO_BURN_RATE * clampedDt);
      if (state.turboFuel <= 0) {
        state.turbo = false;
      }
    }

    if (mixer && (state.gearProgress !== prevGearProgress || state.weaponsProgress !== prevWeaponsProgress)) {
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

    // Rotor lift authority & inertial tail-rotor yaw dynamics
    const rotorAuthority = THREE.MathUtils.clamp((state.rotorRpm - 140) / 180, 0, 1);
    const yawAccel = (state.turbo ? 2.1 : 2.9) * (0.25 + 0.75 * rotorAuthority);
    const yawMaxRate = state.turbo ? 1.0 : 1.3;
    state.yawVelocity += input.yaw * yawAccel * clampedDt;
    state.yawVelocity *= Math.exp(-2.6 * clampedDt);
    state.yawVelocity = THREE.MathUtils.clamp(state.yawVelocity, -yawMaxRate, yawMaxRate);
    state.yaw += state.yawVelocity * clampedDt;

    // Heading basis vectors (-Z is forward in Three.js)
    forwardVec.set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
    rightVec.set(Math.cos(state.yaw), 0, -Math.sin(state.yaw));

    // Smooth collective spool & vertical momentum
    const collRate = input.vertical !== 0 ? 2.6 : 3.2;
    state.collective = THREE.MathUtils.lerp(
      state.collective,
      input.vertical,
      1 - Math.exp(-collRate * clampedDt)
    );
    const verticalAccel = (state.turbo ? 28 : 22) * rotorAuthority;
    state.velocity.y += state.collective * verticalAccel * clampedDt;
    if (rotorAuthority < 0.99) {
      state.velocity.y -= 11.0 * (1 - rotorAuthority) * clampedDt;
    }
    state.velocity.y *= Math.exp(-1.45 * clampedDt);

    // Smooth cyclic stick response & ground contact check
    const floorPreview =
      getGroundHeight(state.position.x, state.position.z) + (state.gearDown ? 1.35 : 2.0);
    const onGround =
      state.position.y <= floorPreview + 0.15 && state.gearDown && input.vertical <= 0;
    const pitchRate = input.thrust !== 0 ? 3.2 : 2.2;
    const rollRate = input.strafe !== 0 ? 3.2 : 2.2;
    state.cyclicPitch = THREE.MathUtils.lerp(
      state.cyclicPitch,
      input.thrust,
      1 - Math.exp(-pitchRate * clampedDt)
    );
    state.cyclicRoll = THREE.MathUtils.lerp(
      state.cyclicRoll,
      input.strafe,
      1 - Math.exp(-rollRate * clampedDt)
    );

    if (state.turbo) {
      // Smooth-surging 300 mph turbojet acceleration while F is held
      const currentFwd = state.velocity.dot(forwardVec);
      const currentLat = state.velocity.dot(rightVec);
      const nextFwd = THREE.MathUtils.lerp(
        currentFwd,
        TURBO_SPEED_MPS,
        1 - Math.exp(-4.2 * clampedDt)
      );
      const nextLat = THREE.MathUtils.clamp(
        currentLat * Math.exp(-2.2 * clampedDt) + state.cyclicRoll * 38 * clampedDt,
        -38,
        38
      );
      state.velocity.x = forwardVec.x * nextFwd + rightVec.x * nextLat;
      state.velocity.z = forwardVec.z * nextFwd + rightVec.z * nextLat;
    } else {
      const preHorizSpeed = Math.hypot(state.velocity.x, state.velocity.z);
      const groundFactor = onGround ? 0.35 : 1.0;
      const thrustAccel = 34 * rotorAuthority * groundFactor;
      const strafeAccel = 24 * rotorAuthority * groundFactor;
      state.velocity.x +=
        (forwardVec.x * state.cyclicPitch * thrustAccel +
          rightVec.x * state.cyclicRoll * strafeAccel) *
        clampedDt;
      state.velocity.z +=
        (forwardVec.z * state.cyclicPitch * thrustAccel +
          rightVec.z * state.cyclicRoll * strafeAccel) *
        clampedDt;

      // Realistic low aerodynamic drag in flight vs wheel friction on deck
      const horizDrag = onGround ? 4.8 : 0.62;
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

    // Lair volcanic chimney wall collision & exterior cliff impact checks
    if (lair) {
      const radialDist = Math.hypot(state.position.x, state.position.z);
      if (state.position.y < lair.rimY + 1.2) {
        if (state.inLair) {
          const maxR = Math.max(2.5, lair.getInnerRadius(state.position.y) - 5.0);
          if (radialDist > maxR && radialDist > 1e-4) {
            const nx = state.position.x / radialDist;
            const nz = state.position.z / radialDist;
            state.position.x = nx * maxR;
            state.position.z = nz * maxR;
            const outwardVel = state.velocity.x * nx + state.velocity.z * nz;
            if (outwardVel >= 10.0) {
              triggerCrash('CAVERN ROCK IMPACT', -nx, 0.15, -nz, outwardVel);
            } else if (outwardVel > 0) {
              state.velocity.x -= 1.35 * outwardVel * nx;
              state.velocity.z -= 1.35 * outwardVel * nz;
              if (outwardVel > 4.0) {
                state.scrapeIntensity = Math.min(1, outwardVel / 10);
                state.scrapePoint.copy(state.position);
              }
            }
          }
        } else if (radialDist < lair.outerRadius && radialDist > 1e-4) {
          const nx = state.position.x / radialDist;
          const nz = state.position.z / radialDist;
          state.position.x = nx * lair.outerRadius;
          state.position.z = nz * lair.outerRadius;
          const inwardSpeed = -(state.velocity.x * nx + state.velocity.z * nz);
          if (inwardSpeed >= 10.5) {
            triggerCrash('MESA CLIFF IMPACT', nx, 0.15, nz, inwardSpeed);
          } else if (inwardSpeed > 0) {
            state.velocity.x += 1.35 * inwardSpeed * nx;
            state.velocity.z += 1.35 * inwardSpeed * nz;
            if (inwardSpeed > 4.0) {
              state.scrapeIntensity = Math.min(1, inwardSpeed / 10.5);
              state.scrapePoint.copy(state.position);
            }
          }
        }
      } else {
        if (state.inLair) {
          state.hasExitedLair = true;
        }
        state.inLair = radialDist < 16;
      }
    }

    // Rotor-tip rock strike check against steep exterior cliffs / mesa walls
    if (!state.crashed && !state.inLair && state.hasExitedLair) {
      const rotorY = state.position.y + 1.85;
      const probeR = 4.6;
      const probes = [
        [state.position.x + forwardVec.x * probeR, state.position.z + forwardVec.z * probeR],
        [state.position.x - forwardVec.x * probeR, state.position.z - forwardVec.z * probeR],
        [state.position.x + rightVec.x * probeR, state.position.z + rightVec.z * probeR],
        [state.position.x - rightVec.x * probeR, state.position.z - rightVec.z * probeR],
      ];
      for (let i = 0; i < probes.length; i++) {
        const px = probes[i][0];
        const pz = probes[i][1];
        if (getGroundHeight(px, pz) > rotorY) {
          sampleGroundNormal(getGroundHeight, px, pz, impactNormal);
          triggerCrash(
            'ROTOR STRIKE — ROCK WALL',
            impactNormal.x,
            impactNormal.y,
            impactNormal.z,
            Math.max(14, state.velocity.length())
          );
          break;
        }
      }
    }

    // Terrain / slope impact vs safe gear-down landing
    const floorHeight = getGroundHeight(state.position.x, state.position.z) + (state.gearDown ? 1.35 : 2.0);
    if (!state.crashed && state.position.y < floorHeight) {
      sampleGroundNormal(getGroundHeight, state.position.x, state.position.z, impactNormal);
      const normalImpact = -state.velocity.dot(impactNormal);
      const impactHorizSpeed = Math.hypot(state.velocity.x, state.velocity.z);
      const downSpeed = -state.velocity.y;
      const gearReady = state.gearDown && state.gearProgress > 0.75;
      const steepSlope = impactNormal.y < 0.86;

      if (steepSlope && (normalImpact >= 9.0 || impactHorizSpeed >= 18.0)) {
        triggerCrash(
          'TERRAIN / CLIFF IMPACT',
          impactNormal.x,
          impactNormal.y,
          impactNormal.z,
          Math.max(normalImpact, impactHorizSpeed)
        );
      } else if (!gearReady && (normalImpact >= 6.0 || impactHorizSpeed >= 13.0)) {
        triggerCrash(
          'BELLY IMPACT — GEAR UP',
          impactNormal.x,
          impactNormal.y,
          impactNormal.z,
          Math.max(normalImpact, impactHorizSpeed)
        );
      } else if (
        downSpeed >= 12.0 ||
        normalImpact >= 13.0 ||
        impactHorizSpeed >= 24.0 ||
        Math.abs(state.roll) > 0.65 ||
        Math.abs(state.pitch) > 0.65
      ) {
        triggerCrash(
          'HARD GROUND IMPACT',
          impactNormal.x,
          impactNormal.y,
          impactNormal.z,
          Math.max(normalImpact, downSpeed, impactHorizSpeed)
        );
      } else {
        state.position.y = floorHeight;
        if (normalImpact > 4.5) {
          state.velocity.addScaledVector(impactNormal, 1.25 * normalImpact);
          state.scrapeIntensity = Math.min(1, normalImpact / 12);
          state.scrapePoint.copy(state.position);
        } else if (state.velocity.y < 0) {
          state.velocity.y = 0;
        }
      }
    }

    if (state.crashed) {
      group.position.copy(state.position);
      group.rotation.set(0, state.yaw, 0);
      hullPivot.rotation.set(state.pitch, 0, state.roll);
      state.speed = Math.hypot(state.velocity.x, state.velocity.z);
      matrixWorldDirty = true;
      return;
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

    // Attitude tilt coupled to cyclic deflection, yaw bank & velocity
    const forwardSpeed = state.velocity.dot(forwardVec);
    const rightSpeed = state.velocity.dot(rightVec);

    const speedPitch = THREE.MathUtils.clamp(
      forwardSpeed / (state.turbo ? TURBO_SPEED_MPS : 65),
      -1,
      1
    );
    const targetPitch = onGround
      ? 0
      : -(state.cyclicPitch * 0.22 + speedPitch * (state.turbo ? 0.24 : 0.1));
    const latRoll = THREE.MathUtils.clamp(rightSpeed / 40, -1, 1);
    const targetRoll = onGround
      ? 0
      : -(state.cyclicRoll * 0.26 + state.yawVelocity * 0.28 + latRoll * 0.14);

    const tiltLerp = 1 - Math.exp(-4.2 * clampedDt);
    state.pitch = THREE.MathUtils.lerp(state.pitch, targetPitch, tiltLerp);
    state.roll = THREE.MathUtils.lerp(state.roll, targetRoll, tiltLerp);

    group.position.copy(state.position);
    group.rotation.set(0, state.yaw, 0);
    hullPivot.rotation.set(state.pitch, 0, state.roll);

    // Cyclic rotor mast tilt (relative to modelContainer rotated 180 deg)
    rotorMastPivot.rotation.x = THREE.MathUtils.lerp(
      rotorMastPivot.rotation.x,
      (state.turbo ? 1 : state.cyclicPitch) * 0.055,
      tiltLerp
    );
    rotorMastPivot.rotation.z = THREE.MathUtils.lerp(
      rotorMastPivot.rotation.z,
      state.cyclicRoll * 0.055,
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
    matrixWorldDirty = true;
  }

  return {
    group,
    state,
    rotorStrobe,
    setViewMode,
    getCockpitCameraTransform,
    getWeaponMuzzles,
    resetToLair,
    update,
  };
}
