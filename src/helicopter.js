import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RotorStrobeSystem } from './RotorStrobeSystem.js';

const MPH_PER_MPS = 2.236936;
const TURBO_SPEED_MPS = 300 / MPH_PER_MPS; // ~134.112 m/s (300 mph)
const CRUISE_MAX_SPEED_MPS = 190 / MPH_PER_MPS; // ~84.938 m/s (190 mph)
const TURBO_BURN_RATE = 0.1; // 10s total boost reserve
const TURBO_RESTOCK_RATE = 0.6; // ~1.7s refill when landed

const BREAKABLE_SPECS = [
  // Tier 0: outer assemblies that tear free immediately on any crash impact
  { name: 'Airwolf_Main_Rotor_Blades', tier: 0, restitution: 0.46, smokes: true, blastScale: 1.45 },
  { name: 'Airwolf_Tail_Rotor_Blades', tier: 0, restitution: 0.45, smokes: false, blastScale: 1.35 },
  { name: 'Airwolf_Canopy_Glazing', tier: 0, restitution: 0.38, smokes: false, blastScale: 1.3 },
  { name: 'Airwolf_Sponson_Weapon_Rig_Port', tier: 0, restitution: 0.36, smokes: false, blastScale: 1.25 },
  { name: 'Airwolf_Sponson_Weapon_Rig_Stbd', tier: 0, restitution: 0.36, smokes: false, blastScale: 1.25 },
  { name: 'Airwolf_Main_Gear_Strut_Port', tier: 0, restitution: 0.52, smokes: false, blastScale: 1.2 },
  { name: 'Airwolf_Main_Gear_Strut_Stbd', tier: 0, restitution: 0.52, smokes: false, blastScale: 1.2 },
  { name: 'Airwolf_Nose_Gear_Strut', tier: 0, restitution: 0.52, smokes: false, blastScale: 1.25 },
  { name: 'Airwolf_Nose_FLIR_Dome', tier: 0, restitution: 0.42, smokes: false, blastScale: 1.4 },
  { name: 'Airwolf_Starboard_Nose_Camera', tier: 0, restitution: 0.4, smokes: false, blastScale: 1.35 },
  { name: 'Airwolf_Ventral_ADF_Pod', tier: 0, restitution: 0.38, smokes: false, blastScale: 1.15 },
  { name: 'Airwolf_Cheek_Jet_Intakes', tier: 0, restitution: 0.36, smokes: false, blastScale: 1.2 },
  { name: 'Airwolf_LTS101_Exhaust_Hoods', tier: 0, restitution: 0.38, smokes: false, blastScale: 1.3 },
  { name: 'Airwolf_Rear_Turbojet_Exhaust_Beaks', tier: 0, restitution: 0.4, smokes: false, blastScale: 1.35 },
  { name: 'Airwolf_Stabilizer_Endplates', tier: 0, restitution: 0.4, smokes: false, blastScale: 1.3 },
  { name: 'Airwolf_Ventral_Fin', tier: 0, restitution: 0.4, smokes: false, blastScale: 1.25 },
  { name: 'Airwolf_Tail_Skid', tier: 0, restitution: 0.42, smokes: false, blastScale: 1.2 },

  // Tier 1: heavy structural limbs (tear free immediately on high-speed impact, or on first bounce)
  { name: 'Airwolf_Vertical_Fin', tier: 1, restitution: 0.34, smokes: true, blastScale: 1.1 },
  { name: 'Airwolf_Horizontal_Stabilizer', tier: 1, restitution: 0.38, smokes: false, blastScale: 1.15 },
  { name: 'Airwolf_Sponsons', tier: 1, restitution: 0.32, smokes: true, blastScale: 1.0 },
  { name: 'Airwolf_Aft_Turboshaft_Cowling', tier: 1, restitution: 0.34, smokes: true, blastScale: 1.05 },
  { name: 'Airwolf_Forward_Mast_and_Base_Cowling', tier: 1, restitution: 0.34, smokes: false, blastScale: 1.05 },
  { name: 'Airwolf_Main_Rotor_Hub_and_Mast', tier: 1, restitution: 0.36, smokes: false, blastScale: 1.15 },
  { name: 'Airwolf_Rear_Turbojet_Nozzles', tier: 1, restitution: 0.36, smokes: true, blastScale: 1.1 },
  { name: 'Airwolf_Probert_Nose_Spine', tier: 1, restitution: 0.36, smokes: false, blastScale: 1.15 },
  { name: 'Airwolf_MidCabin_Side_Fairings', tier: 1, restitution: 0.34, smokes: false, blastScale: 1.0 },
  { name: 'Airwolf_Dorsal_Intake_Tunnels', tier: 1, restitution: 0.34, smokes: false, blastScale: 1.05 },
];

/**
 * Creates the player-controlled WindFox stealth helicopter (Bell 222A GLB)
 * with 35mm film-accurate main rotor strobe, spinning tail rotor,
 * retractable gear, deployable weapons, and finite hold-to-fire turbojets.
 */
export function createWindFox() {
  const hullPivot = new THREE.Group();
  const group = new THREE.Group();
  group.add(hullPivot);

  const debrisGroup = new THREE.Group();
  debrisGroup.visible = false;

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
    hull: 100,
    maxHull: 100,
    damageFlashTimer: 0,
    crashReason: '',
    crashSpeedMps: 0,
    crashJustHappened: false,
    secondaryBlast: false,
    scrapeIntensity: 0,
    scrapePoint: new THREE.Vector3(),
    crashSmokeTimer: 0,
    smokeBurstPositions: [],
  };

  const crashAngVel = new THREE.Vector3();
  const impactNormal = new THREE.Vector3();
  const hullMaterialBackups = [];
  const breakableParts = [];
  const smokePosPool = Array.from({ length: 12 }, () => new THREE.Vector3());
  const crashQuat = new THREE.Quaternion();
  const deltaQuat = new THREE.Quaternion();
  const crashEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tmpAxis = new THREE.Vector3();
  const tmpTanVel = new THREE.Vector3();
  const tmpTorque = new THREE.Vector3();
  const tmpWorldPos = new THREE.Vector3();
  const tmpWorldQuat = new THREE.Quaternion();
  const tmpWorldScale = new THREE.Vector3();
  const tmpWorldCom = new THREE.Vector3();
  const tmpOutDir = new THREE.Vector3();
  const tmpSize = new THREE.Vector3();
  const tmpBox = new THREE.Box3();
  const tmpInvWorld = new THREE.Matrix4();
  let mainRotorObj = null;
  let mainRotorDetached = false;
  let tailRotorDetached = false;
  let secondaryBroken = false;
  let bounceSfxCooldown = 0;
  let lastGroundY = 0;
  let flightTime = 0;

  group.position.copy(state.position);

  let tailRotor = null;
  let mixer = null;
  let gearAction = null;
  let gearClip = null;
  let weaponsAction = null;
  let weaponsClip = null;

  const loader = new GLTFLoader();
  loader.load(
    './models/windfox.glb',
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
        mainRotorObj = mainRotor;
      }

      // Register breakable structural sub-assemblies with exact local CG & collision radius
      group.updateMatrixWorld(true);
      for (let i = 0; i < BREAKABLE_SPECS.length; i++) {
        const spec = BREAKABLE_SPECS[i];
        const obj = model.getObjectByName(spec.name);
        if (!obj || !obj.parent) continue;

        tmpBox.setFromObject(obj);
        tmpBox.getCenter(tmpWorldCom);
        tmpBox.getSize(tmpSize);
        tmpInvWorld.copy(obj.matrixWorld).invert();
        const localCom = tmpWorldCom.clone().applyMatrix4(tmpInvWorld);
        const halfExtent = Math.max(tmpSize.x, tmpSize.y, tmpSize.z) * 0.42;
        const radius = Math.max(0.28, Math.min(1.8, Number.isFinite(halfExtent) ? halfExtent : 0.6));

        const pivot = new THREE.Group();
        pivot.visible = false;
        debrisGroup.add(pivot);

        breakableParts.push({
          name: spec.name,
          obj,
          origParent: obj.parent,
          origPos: obj.position.clone(),
          origQuat: obj.quaternion.clone(),
          origScale: obj.scale.clone(),
          localCom,
          radius,
          pivot,
          velocity: new THREE.Vector3(),
          angVel: new THREE.Vector3(),
          detached: false,
          tier: spec.tier,
          restitution: spec.restitution,
          smokes: spec.smokes,
          blastScale: spec.blastScale,
          smokeTimer: Math.random() * 0.25,
        });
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

  function detachPart(part, ux, uy, uz, impactSpeed, fuselageVel) {
    if (part.detached) return;
    part.detached = true;

    part.obj.matrixWorld.decompose(tmpWorldPos, tmpWorldQuat, tmpWorldScale);
    tmpWorldCom
      .set(
        part.localCom.x * tmpWorldScale.x,
        part.localCom.y * tmpWorldScale.y,
        part.localCom.z * tmpWorldScale.z
      )
      .applyQuaternion(tmpWorldQuat)
      .add(tmpWorldPos);

    part.pivot.position.copy(tmpWorldCom);
    part.pivot.quaternion.copy(tmpWorldQuat);
    part.pivot.scale.set(1, 1, 1);

    part.pivot.add(part.obj);
    part.obj.position.set(
      -part.localCom.x * tmpWorldScale.x,
      -part.localCom.y * tmpWorldScale.y,
      -part.localCom.z * tmpWorldScale.z
    );
    part.obj.quaternion.identity();
    part.obj.scale.copy(tmpWorldScale);
    part.pivot.visible = true;

    if (part.obj === mainRotorObj) {
      mainRotorDetached = true;
      rotorStrobe.blurDisc.visible = false;
      mainRotorObj.visible = true;
      rotorStrobe._setSolidOpacity(1.0);
    } else if (part.obj === tailRotor) {
      tailRotorDetached = true;
    }

    tmpOutDir.subVectors(tmpWorldCom, state.position);
    if (tmpOutDir.lengthSq() < 1e-4) {
      const a = Math.random() * Math.PI * 2;
      tmpOutDir.set(Math.cos(a), 0.35, Math.sin(a));
    } else {
      tmpOutDir.normalize();
    }

    const inherit = 0.65 + Math.random() * 0.3;
    const radialBurst = (5.0 + Math.random() * 9.0 + Math.min(8, impactSpeed * 0.16)) * part.blastScale;
    const upPop = (4.0 + Math.random() * 8.0) * part.blastScale;
    const normalPush = 2.5 + Math.random() * 4.5;

    part.velocity.set(
      fuselageVel.x * inherit + tmpOutDir.x * radialBurst + ux * normalPush,
      fuselageVel.y * inherit + upPop + Math.max(0, uy) * normalPush,
      fuselageVel.z * inherit + tmpOutDir.z * radialBurst + uz * normalPush
    );

    const speed = part.velocity.length();
    if (speed > 52) {
      part.velocity.multiplyScalar(52 / speed);
    }

    const extraSpin = part.obj === mainRotorObj ? 1.55 : 1.0;
    const spinMin = 3.5;
    const spinSpan = 7.5;
    part.angVel.set(
      (spinMin + Math.random() * spinSpan) * (Math.random() < 0.5 ? -1 : 1) * extraSpin,
      (spinMin + Math.random() * spinSpan) * (Math.random() < 0.5 ? -1 : 1) * extraSpin,
      (spinMin + Math.random() * spinSpan) * (Math.random() < 0.5 ? -1 : 1) * extraSpin
    );
    part.smokeTimer = Math.random() * 0.18;
  }

  function detachByMaxTier(maxTier, ux, uy, uz, impactSpeed, fuselageVel) {
    group.updateMatrixWorld(true);
    for (let i = 0; i < breakableParts.length; i++) {
      const part = breakableParts[i];
      if (!part.detached && part.tier <= maxTier) {
        detachPart(part, ux, uy, uz, impactSpeed, fuselageVel);
      }
    }
  }

  function triggerCrash(reason, normalX, normalY, normalZ, impactSpeed) {
    if (state.crashed) return;
    state.crashed = true;
    state.crashJustHappened = true;
    state.secondaryBlast = false;
    state.crashReason = reason;
    state.crashSpeedMps = Math.max(impactSpeed, state.velocity.length());
    state.crashSmokeTimer = 0;
    state.engineRunning = false;
    state.turbo = false;
    state.turboBlockedByGear = false;
    state.landed = false;
    state.refueling = false;
    bounceSfxCooldown = 0;

    // Snapshot world orientation into quaternion before switching to 6-DOF ragdoll tumble
    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    crashEuler.set(state.pitch, state.yaw, state.roll, 'YXZ');
    crashQuat.setFromEuler(crashEuler);
    hullPivot.quaternion.copy(crashQuat);

    const nx = normalX;
    const ny = normalY;
    const nz = normalZ;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    const ux = nx / nLen;
    const uy = ny / nLen;
    const uz = nz / nLen;

    // Preserve pre-reflection velocity snapshot for debris momentum inheritance
    const preCrashSpeed = state.crashSpeedMps;
    tmpTanVel.copy(state.velocity);

    debrisGroup.visible = true;
    secondaryBroken = preCrashSpeed >= 22.0;
    detachByMaxTier(secondaryBroken ? 1 : 0, ux, uy, uz, preCrashSpeed, tmpTanVel);

    const vDotN = state.velocity.x * ux + state.velocity.y * uy + state.velocity.z * uz;
    if (vDotN < 0) {
      const restitution = 0.34;
      state.velocity.x = state.velocity.x * 0.58 - (restitution + 0.58) * vDotN * ux;
      state.velocity.y = state.velocity.y * 0.58 - (restitution + 0.58) * vDotN * uy;
      state.velocity.z = state.velocity.z * 0.58 - (restitution + 0.58) * vDotN * uz;
    } else {
      state.velocity.multiplyScalar(0.55);
    }

    // Upward tumble pop so crashes break apart dynamically across slopes & rocks
    state.velocity.y = Math.min(18, Math.max(state.velocity.y, 4.5 + Math.min(8, impactSpeed * 0.2)));
    const totalSpeed = state.velocity.length();
    if (totalSpeed > 48) {
      state.velocity.multiplyScalar(48 / totalSpeed);
    }

    const tumbleScale = THREE.MathUtils.clamp(impactSpeed / 16, 0.9, 2.1);
    const spinSign = Math.random() < 0.5 ? -1 : 1;
    crashAngVel.set(
      (2.4 + Math.random() * 2.2) * tumbleScale * (Math.random() < 0.5 ? 1 : -1),
      (2.6 + Math.random() * 2.8) * tumbleScale * spinSign,
      (3.2 + Math.random() * 2.6) * tumbleScale * -spinSign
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

  function integrateRagdollQuat(quat, angVel, dt) {
    const angSpeed = angVel.length();
    if (angSpeed > 1e-4) {
      tmpAxis.copy(angVel).divideScalar(angSpeed);
      deltaQuat.setFromAxisAngle(tmpAxis, angSpeed * dt);
      quat.premultiply(deltaQuat).normalize();
    }
  }

  function applyDamage(amount, hitPoint = null, reason = 'SHOT DOWN — AA FLAK') {
    if (state.crashed || amount <= 0) return;
    state.hull = Math.max(0, state.hull - amount);
    state.damageFlashTimer = 0.28;
    state.scrapeIntensity = Math.max(state.scrapeIntensity, 0.72);
    state.scrapePoint.copy(hitPoint || state.position);
    if (state.hull <= 0) {
      triggerCrash(reason, 0, 1, 0, Math.max(24, state.velocity.length()));
    }
  }

  function resetToLair() {
    for (let i = 0; i < breakableParts.length; i++) {
      const part = breakableParts[i];
      if (part.detached) {
        part.origParent.add(part.obj);
        part.obj.position.copy(part.origPos);
        part.obj.quaternion.copy(part.origQuat);
        part.obj.scale.copy(part.origScale);
        part.pivot.visible = false;
        part.detached = false;
      }
      part.velocity.set(0, 0, 0);
      part.angVel.set(0, 0, 0);
    }
    debrisGroup.visible = false;
    mainRotorDetached = false;
    tailRotorDetached = false;
    secondaryBroken = false;
    bounceSfxCooldown = 0;
    lastGroundY = 0;
    flightTime = 0;
    state.smokeBurstPositions.length = 0;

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
    state.hull = 100;
    state.maxHull = 100;
    state.damageFlashTimer = 0;
    state.crashReason = '';
    state.crashSpeedMps = 0;
    state.crashJustHappened = false;
    state.secondaryBlast = false;
    state.scrapeIntensity = 0;
    state.crashSmokeTimer = 0;
    crashAngVel.set(0, 0, 0);
    crashQuat.identity();

    for (let i = 0; i < hullMaterialBackups.length; i++) {
      const b = hullMaterialBackups[i];
      b.mat.color.copy(b.color);
      b.mat.roughness = b.roughness;
    }
    rotorStrobe.update(0, 348);
    applyViewVisibility();

    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    hullPivot.quaternion.identity();
    hullPivot.rotation.set(0, 0, 0);
    if (mixer) {
      if (gearAction && gearClip) gearAction.time = state.gearProgress * gearClip.duration;
      if (weaponsAction && weaponsClip) weaponsAction.time = state.weaponsProgress * weaponsClip.duration;
      mixer.update(0);
    }
    matrixWorldDirty = true;
  }

  function stepCrashedPhysics(clampedDt, getGroundHeight, lair) {
    bounceSfxCooldown = Math.max(0, bounceSfxCooldown - clampedDt);
    state.smokeBurstPositions.length = 0;
    let smokeCount = 0;

    state.rotorRpm = moveTowards(state.rotorRpm, 0, 420 * clampedDt);
    rotorStrobe.blurDisc.visible = false;
    if (!mainRotorDetached) {
      rotorStrobe.update(clampedDt, state.rotorRpm);
    }
    if (tailRotor && !tailRotorDetached) {
      tailRotor.rotation.x += 34 * (state.rotorRpm / 348) * clampedDt;
    }

    // Core fuselage 6-DOF quaternion ragdoll motion
    state.velocity.y -= 26 * clampedDt;
    state.position.addScaledVector(state.velocity, clampedDt);
    integrateRagdollQuat(crashQuat, crashAngVel, clampedDt);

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
        // Ragdoll ground-contact rolling torque + bounce
        tmpTanVel.copy(state.velocity).addScaledVector(impactNormal, vn);
        tmpTorque.crossVectors(impactNormal, tmpTanVel);
        crashAngVel.addScaledVector(tmpTorque, 0.22);

        state.velocity.addScaledVector(impactNormal, 1.28 * vn);
        state.velocity.multiplyScalar(0.74);
        crashAngVel.multiplyScalar(0.84);
        state.scrapeIntensity = Math.min(1, vn / 18);
        state.scrapePoint.copy(state.position);

        if (!secondaryBroken) {
          secondaryBroken = true;
          group.position.copy(state.position);
          group.rotation.set(0, 0, 0);
          hullPivot.quaternion.copy(crashQuat);
          detachByMaxTier(1, impactNormal.x, impactNormal.y, impactNormal.z, Math.max(18, vn), state.velocity);
          state.secondaryBlast = true;
        }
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
    group.rotation.set(0, 0, 0);
    hullPivot.quaternion.copy(crashQuat);
    state.speed = Math.hypot(state.velocity.x, state.velocity.z);
    matrixWorldDirty = true;

    // 6-DOF ragdoll simulation for every detached structural piece
    const airDrag = Math.exp(-0.16 * clampedDt);
    for (let i = 0; i < breakableParts.length; i++) {
      const part = breakableParts[i];
      if (!part.detached) continue;

      part.velocity.y -= 26 * clampedDt;
      part.velocity.multiplyScalar(airDrag);
      part.pivot.position.addScaledVector(part.velocity, clampedDt);
      integrateRagdollQuat(part.pivot.quaternion, part.angVel, clampedDt);

      // Lair chimney containment / cliff bounce per debris piece
      if (lair && part.pivot.position.y < lair.rimY + 1.2) {
        const pr = Math.hypot(part.pivot.position.x, part.pivot.position.z);
        if (state.inLair) {
          const maxR = Math.max(2.5, lair.getInnerRadius(part.pivot.position.y) - part.radius);
          if (pr > maxR && pr > 1e-4) {
            const nx = part.pivot.position.x / pr;
            const nz = part.pivot.position.z / pr;
            part.pivot.position.x = nx * maxR;
            part.pivot.position.z = nz * maxR;
            const outV = part.velocity.x * nx + part.velocity.z * nz;
            if (outV > 0) {
              part.velocity.x -= 1.42 * outV * nx;
              part.velocity.z -= 1.42 * outV * nz;
            }
          }
        } else if (pr < lair.outerRadius - part.radius && pr > 1e-4) {
          const nx = part.pivot.position.x / pr;
          const nz = part.pivot.position.z / pr;
          part.pivot.position.x = nx * lair.outerRadius;
          part.pivot.position.z = nz * lair.outerRadius;
          const inV = part.velocity.x * nx + part.velocity.z * nz;
          if (inV < 0) {
            part.velocity.x -= 1.42 * inV * nx;
            part.velocity.z -= 1.42 * inV * nz;
          }
        }
      }

      const partFloorY = getGroundHeight(part.pivot.position.x, part.pivot.position.z) + part.radius;
      if (part.pivot.position.y < partFloorY) {
        part.pivot.position.y = partFloorY;
        sampleGroundNormal(getGroundHeight, part.pivot.position.x, part.pivot.position.z, impactNormal);
        const vn = -part.velocity.dot(impactNormal);
        if (vn > 2.2) {
          tmpTanVel.copy(part.velocity).addScaledVector(impactNormal, vn);
          tmpTorque.crossVectors(impactNormal, tmpTanVel);
          part.angVel.addScaledVector(tmpTorque, 0.45);
          part.velocity.addScaledVector(impactNormal, (1 + part.restitution) * vn);
          part.velocity.multiplyScalar(0.78);
          part.angVel.multiplyScalar(0.84);

          if (vn > 7.5 && bounceSfxCooldown <= 0) {
            bounceSfxCooldown = 0.12;
            state.scrapeIntensity = Math.min(1, vn / 18);
            state.scrapePoint.copy(part.pivot.position);
          }
        } else {
          if (vn > 0) {
            part.velocity.addScaledVector(impactNormal, vn);
          }
          // Slope slide & ground roll coupling
          part.velocity.x += impactNormal.x * (1 - impactNormal.y) * 14 * clampedDt;
          part.velocity.z += impactNormal.z * (1 - impactNormal.y) * 14 * clampedDt;
          const groundDrag = Math.exp(-2.6 * clampedDt);
          part.velocity.x *= groundDrag;
          part.velocity.z *= groundDrag;

          tmpTorque.crossVectors(impactNormal, part.velocity);
          part.angVel.lerp(tmpTorque.multiplyScalar(1 / Math.max(0.35, part.radius)), 1 - Math.exp(-3.5 * clampedDt));
          part.angVel.multiplyScalar(Math.exp(-3.4 * clampedDt));
        }
      }

      if (part.smokes && smokeCount < smokePosPool.length) {
        part.smokeTimer -= clampedDt;
        if (part.smokeTimer <= 0) {
          part.smokeTimer = 0.24 + Math.random() * 0.14;
          smokePosPool[smokeCount].copy(part.pivot.position);
          state.smokeBurstPositions.push(smokePosPool[smokeCount]);
          smokeCount++;
        }
      }
    }
  }

  function checkRotorProbe(px, pz, rotorY, getGroundHeight) {
    if (getGroundHeight(px, pz) > rotorY) {
      sampleGroundNormal(getGroundHeight, px, pz, impactNormal);
      triggerCrash(
        'ROTOR STRIKE — ROCK WALL',
        impactNormal.x,
        impactNormal.y,
        impactNormal.z,
        Math.max(14, state.velocity.length())
      );
      return true;
    }
    return false;
  }

  function update(dt, input, getGroundHeight, lair = null) {
    const clampedDt = Math.min(dt, 0.05);
    flightTime += clampedDt;
    if (state.damageFlashTimer > 0) {
      state.damageFlashTimer = Math.max(0, state.damageFlashTimer - clampedDt);
    }
    state.crashJustHappened = false;
    state.secondaryBlast = false;
    state.scrapeIntensity = 0;
    state.smokeBurstPositions.length = 0;

    if (state.crashed) {
      stepCrashedPhysics(clampedDt, getGroundHeight, lair);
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

    // Smooth cyclic stick response & ground contact check (uses cached lastGroundY)
    const floorPreview = lastGroundY + (state.gearDown ? 1.35 : 2.0);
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
      const thrustAccel = (state.cyclicPitch >= 0 ? 45 : 30) * rotorAuthority * groundFactor;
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
      const horizDrag = onGround ? 4.8 : 0.50;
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

    // Rotor-tip rock strike check against steep exterior cliffs / mesa walls (zero allocation)
    if (!state.crashed && !state.inLair && state.hasExitedLair) {
      const rotorY = state.position.y + 1.85;
      const probeR = 4.6;
      const sx = state.position.x;
      const sz = state.position.z;
      const fx = forwardVec.x * probeR;
      const fz = forwardVec.z * probeR;
      const rx = rightVec.x * probeR;
      const rz = rightVec.z * probeR;
      if (!checkRotorProbe(sx + fx, sz + fz, rotorY, getGroundHeight)) {
        if (!checkRotorProbe(sx - fx, sz - fz, rotorY, getGroundHeight)) {
          if (!checkRotorProbe(sx + rx, sz + rz, rotorY, getGroundHeight)) {
            checkRotorProbe(sx - rx, sz - rz, rotorY, getGroundHeight);
          }
        }
      }
    }

    // Terrain / slope impact vs safe gear-down landing
    const groundAtPos = getGroundHeight(state.position.x, state.position.z);
    lastGroundY = groundAtPos;
    const floorHeight = groundAtPos + (state.gearDown ? 1.35 : 2.0);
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
      forwardSpeed / (state.turbo ? TURBO_SPEED_MPS : CRUISE_MAX_SPEED_MPS),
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

    // Animate rear turbojet afterburner cones (skip when hidden in cockpit view)
    if (viewMode !== 'cockpit') {
      const pulse = 0.85 + Math.sin(flightTime * 40) * 0.15;
      for (let i = 0; i < afterburners.length; i++) {
        const flame = afterburners[i];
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
    }

    state.speed = horizSpeed;
    if (state.landed && state.hull < state.maxHull) {
      state.hull = Math.min(state.maxHull, state.hull + 18 * clampedDt);
    }
    matrixWorldDirty = true;
  }

  return {
    group,
    debrisGroup,
    state,
    rotorStrobe,
    setViewMode,
    getCockpitCameraTransform,
    getWeaponMuzzles,
    applyDamage,
    resetToLair,
    update,
  };
}
