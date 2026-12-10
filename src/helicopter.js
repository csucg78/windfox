import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RotorStrobeSystem } from './RotorStrobeSystem.js';
import { TailRotorStrobeSystem } from './TailRotorStrobeSystem.js';

const MPH_PER_MPS = 2.236936;
const TURBO_SPEED_MPS = 300 / MPH_PER_MPS; // ~134.112 m/s (300 mph)
const CRUISE_MAX_SPEED_MPS = 190 / MPH_PER_MPS; // ~84.938 m/s (190 mph)
const TURBO_BURN_RATE = 0.1; // 10s total boost reserve
const TURBO_RESTOCK_RATE = 0.6; // ~1.7s refill when landed
const GRAVITY = 16.5; // m/s² stylized world gravity
const TRAIL_POINTS = 20;

const GEAR_STRUT_NAMES = new Set([
  'Airwolf_Main_Gear_Strut_Port',
  'Airwolf_Main_Gear_Strut_Stbd',
  'Airwolf_Nose_Gear_Strut',
]);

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

  // World-space outdoor ground effects (AGL-attenuated contact shadow + <18m rotor downwash dust ring)
  const groundEffectsGroup = new THREE.Group();

  const createHeliShadowTexture = () => {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Soft outer rotor-disc shadow penumbra
    const outer = ctx.createRadialGradient(cx, cy, 4, cx, cy, cx);
    outer.addColorStop(0.0, 'rgba(24, 12, 8, 0.52)');
    outer.addColorStop(0.42, 'rgba(28, 14, 9, 0.28)');
    outer.addColorStop(0.75, 'rgba(32, 16, 10, 0.11)');
    outer.addColorStop(1.0, 'rgba(32, 16, 10, 0.0)');
    ctx.fillStyle = outer;
    ctx.fillRect(0, 0, size, size);

    // Darker elongated fuselage core shadow
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(0.36, 0.78);
    const core = ctx.createRadialGradient(0, 0, 2, 0, 0, cx * 0.78);
    core.addColorStop(0.0, 'rgba(14, 7, 5, 0.78)');
    core.addColorStop(0.55, 'rgba(18, 9, 6, 0.38)');
    core.addColorStop(1.0, 'rgba(18, 9, 6, 0.0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, cx * 0.78, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  const contactShadowGeo = new THREE.PlaneGeometry(14.5, 16.5);
  contactShadowGeo.rotateX(-Math.PI / 2);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: createHeliShadowTexture(),
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const contactShadowMesh = new THREE.Mesh(contactShadowGeo, contactShadowMat);
  contactShadowMesh.visible = false;
  contactShadowMesh.renderOrder = 1;
  groundEffectsGroup.add(contactShadowMesh);

  // Lightweight animated procedural desert sand downwash ring (1 draw call, zero particle churn)
  const downwashGeo = new THREE.PlaneGeometry(24, 24);
  downwashGeo.rotateX(-Math.PI / 2);
  const downwashUniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 0 },
  };
  const downwashMat = new THREE.ShaderMaterial({
    uniforms: downwashUniforms,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoisePeriodic(vec2 p, float periodX) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float ix0 = mod(i.x, periodX);
        float ix1 = mod(i.x + 1.0, periodX);
        float a = hash21(vec2(ix0, i.y));
        float b = hash21(vec2(ix1, i.y));
        float c = hash21(vec2(ix0, i.y + 1.0));
        float d = hash21(vec2(ix1, i.y + 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r >= 1.0) discard;

        // Periodic angular coordinate [0, 1) eliminates any atan(-PI..PI) radial seam
        float angleNorm = atan(p.y, p.x) * 0.15915494 + 0.5;
        // Outward-scrolling swirling sand plumes driven by rotor vortex
        vec2 swirlA = vec2(angleNorm * 14.0 - uTime * 2.4, r * 6.5 - uTime * 3.8);
        vec2 swirlB = vec2(angleNorm * 24.0 + uTime * 1.6, r * 10.5 - uTime * 5.2);
        float n = vnoisePeriodic(swirlA, 14.0) * 0.62 + vnoisePeriodic(swirlB, 24.0) * 0.38;

        // Hollow calm eye under rotor hub -> dense billowing sand ring -> wispy outer dispersal
        float innerMask = smoothstep(0.14, 0.42, r);
        float outerMask = 1.0 - smoothstep(0.56, 1.0, r);
        float ring = innerMask * outerMask;
        float wisps = smoothstep(0.26, 0.84, n);
        float alpha = ring * (0.42 + 0.58 * wisps) * uIntensity * 0.58;
        if (alpha < 0.005) discard;

        // Warm sunset-lit Monument Valley sand ochre dust
        vec3 dustCol = mix(vec3(0.68, 0.36, 0.22), vec3(0.92, 0.66, 0.42), n);
        gl_FragColor = vec4(dustCol, alpha);
      }
    `,
  });
  const downwashMesh = new THREE.Mesh(downwashGeo, downwashMat);
  downwashMesh.visible = false;
  downwashMesh.renderOrder = 2;
  groundEffectsGroup.add(downwashMesh);

  const groundEffectUp = new THREE.Vector3(0, 1, 0);
  const groundSlopeNormal = new THREE.Vector3(0, 1, 0);
  const groundSlopeQuat = new THREE.Quaternion();
  const groundYawQuat = new THREE.Quaternion();
  let downwashClock = 0;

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

  // Tail rotor strobe pivot (at glTF tail rotor hub: x=0.24, y=2.22, z=-6.18)
  const tailRotorPivot = new THREE.Group();
  tailRotorPivot.position.set(0.24, 2.22, -6.18);
  modelContainer.add(tailRotorPivot);

  const tailRotorStrobe = new TailRotorStrobeSystem({
    radius: 1.01,
    discrete24fps: true,
  });
  tailRotorPivot.add(tailRotorStrobe.group);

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
    flame.visible = false;
    modelContainer.add(flame);
    afterburners.push(flame);
  }

  const state = {
    position: new THREE.Vector3(0, 1.35, 0),
    velocity: new THREE.Vector3(),
    orientation: new THREE.Quaternion(),
    angularVelocity: new THREE.Vector3(),
    flightMode: 'sas',
    gLoad: 1.0,
    vsiMps: 0,
    inverted: false,
    inGroundEffect: false,
    acroActive: false,
    hammerhead: false,
    hammerheadDir: 0,
    hammerheadJustStarted: false,
    yaw: 0,
    yawVelocity: 0,
    pitch: 0,
    roll: 0,
    cyclicPitch: 0,
    cyclicRoll: 0,
    collective: 0,
    turbo: false,
    turboBlockedByGear: false,
    gearSpinOut: false,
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
  const localFwd = new THREE.Vector3(0, 0, -1);
  const localUp = new THREE.Vector3(0, 1, 0);
  const localRight = new THREE.Vector3(1, 0, 0);
  const horizFwd = new THREE.Vector3(0, 0, -1);
  const horizRight = new THREE.Vector3(1, 0, 0);
  const targetEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const targetQuat = new THREE.Quaternion();
  const errQuat = new THREE.Quaternion();
  const angAxis = new THREE.Vector3();
  const angDeltaQuat = new THREE.Quaternion();
  const tmpProbe = new THREE.Vector3();
  const tmpHeadUp = new THREE.Vector3();
  const tmpHeadFwd = new THREE.Vector3();
  const tmpTipPos = new THREE.Vector3();
  const tmpTrailTangent = new THREE.Vector3();
  const tmpTrailWidthDir = new THREE.Vector3();
  let mainRotorObj = null;
  let mainRotorDetached = false;
  let tailRotorDetached = false;
  let secondaryBroken = false;
  let bounceSfxCooldown = 0;
  let spinOutTimer = 0;
  let spinOutDir = 1;
  let spinOutSmokeTimer = 0;
  let lastGroundY = 0;
  let flightTime = 0;
  let lastPoleSign = -1;
  let gHeadOffsetY = 0;
  let gHeadOffsetZ = 0;
  let podCtx = null;
  let podTex = null;
  let podCrtTimer = 0;
  let pitchHoldTimer = 0;
  let rollHoldTimer = 0;
  let lastPitchSign = 0;
  let lastRollSign = 0;
  let hammerheadPhase = null; // 'bleed' | 'pivot' | 'dive' | null
  let hammerheadDir = 0; // +1 = left (Q), -1 = right (E)
  let hammerheadTurned = 0;
  let hammerheadPhaseTimer = 0;
  let hammerheadCooldown = 0;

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
        child.castShadow = true;
        child.receiveShadow = true;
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

      // Keep tailRotor under model so breakableParts registration continues to find it
      if (tailRotor) {
        tailRotorPivot.position.copy(tailRotor.position);
        tailRotorStrobe.setSolidBlades(tailRotor);
        tailRotorStrobe.update(0, state.rotorRpm);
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

  function drawPodCrt(ctx, w, h) {
    const isAcro = state.flightMode === 'acro' || state.acroActive;
    const isTurbo = state.turbo;
    const primaryCol = isTurbo ? '#ffb84d' : isAcro ? '#63f5ff' : '#4dff91';

    ctx.fillStyle = '#050a0d';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = isTurbo ? '#9e6a1e' : isAcro ? '#2a7c8a' : '#2d8a55';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, w - 12, h - 12);

    // Left live Artificial Horizon CRT
    const vx = 18;
    const vy = 16;
    const vw = 154;
    const vh = h - 32;
    const vcx = vx + vw * 0.5;
    const vcy = vy + vh * 0.5;

    ctx.save();
    ctx.beginPath();
    ctx.rect(vx, vy, vw, vh);
    ctx.clip();

    ctx.fillStyle = '#03140b';
    ctx.fillRect(vx, vy, vw, vh);

    // Horizon sphere rotated by bank and shifted by pitch
    ctx.save();
    ctx.translate(vcx, vcy);
    ctx.rotate(state.roll);
    ctx.translate(0, THREE.MathUtils.clamp(state.pitch * 36, -34, 34));

    ctx.fillStyle = state.inverted ? '#1c0b09' : '#042214';
    ctx.fillRect(-140, -140, 280, 140);
    ctx.fillStyle = '#1b1307';
    ctx.fillRect(-140, 0, 280, 140);

    // Horizon line
    ctx.strokeStyle = primaryCol;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-110, 0);
    ctx.lineTo(110, 0);
    ctx.stroke();

    // Pitch ladder rungs (+15, +30, -15, -30)
    ctx.lineWidth = 1.4;
    for (let deg = 15; deg <= 45; deg += 15) {
      const py = (deg * Math.PI) / 180 * 36;
      const rw = deg === 30 ? 28 : 18;
      ctx.strokeStyle = primaryCol;
      ctx.beginPath();
      ctx.moveTo(-rw, -py);
      ctx.lineTo(rw, -py);
      ctx.stroke();

      ctx.strokeStyle = '#ffb84d';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(-rw, py);
      ctx.lineTo(rw, py);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // Fixed aircraft waterline symbol
    ctx.strokeStyle = '#ffb84d';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(vcx - 22, vcy);
    ctx.lineTo(vcx - 7, vcy);
    ctx.lineTo(vcx, vcy + 5);
    ctx.lineTo(vcx + 7, vcy);
    ctx.lineTo(vcx + 22, vcy);
    ctx.stroke();

    if (state.inverted) {
      ctx.fillStyle = '#ff574d';
      ctx.font = 'bold 11px monospace';
      ctx.fillText('INV', vx + 6, vy + 14);
    }
    ctx.restore();

    ctx.strokeStyle = primaryCol;
    ctx.lineWidth = 2;
    ctx.strokeRect(vx, vy, vw, vh);

    // Center tactical status readout (Mode, Envelope, G-Load, RPM)
    ctx.fillStyle = isAcro ? '#ffb84d' : '#4dff91';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(
      state.flightMode === 'acro' ? 'MODE: ACRO' : 'MODE: SAS ',
      190,
      38
    );

    ctx.fillStyle = isTurbo ? '#ff9b3d' : state.acroActive ? '#63f5ff' : '#8efcc0';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(
      isTurbo ? 'TURBOJET BURN' : state.acroActive ? '6-DOF UNLOCK' : 'BELL 222A NAV',
      190,
      64
    );

    const gVal = THREE.MathUtils.clamp(state.gLoad, -2.5, 6.0);
    const highG = gVal >= 3.0 || gVal <= -0.4;
    ctx.fillStyle = highG ? '#ff6b57' : '#8efcc0';
    ctx.font = 'bold 12px monospace';
    const gSign = gVal >= 0 ? '+' : '';
    ctx.fillText(
      `G ${gSign}${gVal.toFixed(1)} · ${Math.round(state.rotorRpm)} RPM`,
      190,
      92
    );

    // Right status bar matrix (G-load, Speed, Fuel, RPM, Climb, Authority)
    const gNorm = THREE.MathUtils.clamp((gVal + 1.0) / 5.5, 0.08, 1);
    const spdNorm = THREE.MathUtils.clamp(state.speed / TURBO_SPEED_MPS, 0.06, 1);
    const rpmNorm = THREE.MathUtils.clamp(state.rotorRpm / 360, 0.05, 1);
    const fuelNorm = THREE.MathUtils.clamp(state.turboFuel, 0.04, 1);
    const vsiNorm = THREE.MathUtils.clamp(0.5 + state.vsiMps / 45, 0.06, 1);
    const acroNorm = state.acroActive ? 1.0 : 0.35;
    const barVals = [gNorm, spdNorm, fuelNorm, rpmNorm, vsiNorm, acroNorm];
    for (let i = 0; i < 6; i++) {
      const bx = 368 + i * 20;
      const maxH = 72;
      const barH = Math.round(maxH * barVals[i]);
      ctx.fillStyle = 'rgba(77, 255, 145, 0.14)';
      ctx.fillRect(bx, 28, 12, maxH);
      ctx.fillStyle = i === 0 && highG ? '#ff6b57' : i < 4 ? primaryCol : '#ffb84d';
      ctx.fillRect(bx, 28 + (maxH - barH), 12, barH);
    }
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
    podTex = createCrtTexture(512, 128, (ctx, w, h) => {
      podCtx = ctx;
      drawPodCrt(ctx, w, h);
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

  // Pre-allocated sponson-tip condensation / vortex streak ribbons (zero per-frame allocations)
  const wingTrails = [-1, 1].map((sideSign) => {
    const positions = new Float32Array(TRAIL_POINTS * 2 * 3);
    const indices = [];
    for (let i = 0; i < TRAIL_POINTS - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setIndex(indices);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xeaf6ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    group.add(mesh);

    return {
      sideSign,
      samples: Array.from({ length: TRAIL_POINTS }, () => new THREE.Vector3()),
      positions,
      posAttr,
      mat,
      mesh,
    };
  });
  let trailSampleTimer = 0;
  let trailSampleCount = 0;
  let trailOpacity = 0;

  function resetWingTrails() {
    trailSampleTimer = 0;
    trailSampleCount = 0;
    trailOpacity = 0;
    for (let s = 0; s < wingTrails.length; s++) {
      wingTrails[s].mat.opacity = 0;
      wingTrails[s].mesh.visible = false;
    }
  }

  function updateWingTrails(dt, active) {
    const gStreak = THREE.MathUtils.smoothstep(state.gLoad, 2.2, 3.8);
    const turboStreak =
      state.turbo && state.speed > 75
        ? THREE.MathUtils.smoothstep(state.speed, 75, 115) * 0.72
        : 0;
    const targetOp = active
      ? Math.max(gStreak, turboStreak) * (viewMode === 'cockpit' ? 0.35 : 0.62)
      : 0;
    const rate = targetOp > trailOpacity ? 9.0 : 5.5;
    trailOpacity = THREE.MathUtils.lerp(trailOpacity, targetOp, 1 - Math.exp(-rate * dt));

    if (trailOpacity <= 0.015) {
      if (trailSampleCount > 0) {
        resetWingTrails();
      }
      return;
    }

    trailSampleTimer += dt;
    const shift = trailSampleTimer >= 0.016;
    if (shift) {
      trailSampleTimer %= 0.016;
    }

    for (let s = 0; s < wingTrails.length; s++) {
      const tr = wingTrails[s];
      tmpTipPos
        .copy(state.position)
        .addScaledVector(localRight, tr.sideSign * 1.88)
        .addScaledVector(localUp, -0.52)
        .addScaledVector(localFwd, 0.45);

      if (trailSampleCount === 0) {
        for (let i = 0; i < TRAIL_POINTS; i++) {
          tr.samples[i].copy(tmpTipPos);
        }
      } else {
        if (shift) {
          for (let i = TRAIL_POINTS - 1; i >= 1; i--) {
            tr.samples[i].copy(tr.samples[i - 1]);
          }
        }
        tr.samples[0].copy(tmpTipPos);
      }

      const arr = tr.positions;
      for (let i = 0; i < TRAIL_POINTS; i++) {
        const cur = tr.samples[i];
        if (i < TRAIL_POINTS - 1) {
          tmpTrailTangent.subVectors(cur, tr.samples[i + 1]);
        } else {
          tmpTrailTangent.subVectors(tr.samples[i - 1], cur);
        }
        if (tmpTrailTangent.lengthSq() < 1e-6) {
          tmpTrailTangent.copy(localFwd);
        }
        tmpTrailWidthDir.crossVectors(tmpTrailTangent, localUp);
        if (tmpTrailWidthDir.lengthSq() < 1e-6) {
          tmpTrailWidthDir.copy(localRight);
        } else {
          tmpTrailWidthDir.normalize();
        }
        const hw = 0.11 * (1 - i / (TRAIL_POINTS - 1)) + 0.004;
        const rx = cur.x - state.position.x;
        const ry = cur.y - state.position.y;
        const rz = cur.z - state.position.z;
        const dx = tmpTrailWidthDir.x * hw;
        const dy = tmpTrailWidthDir.y * hw;
        const dz = tmpTrailWidthDir.z * hw;
        const idx = i * 6;
        arr[idx] = rx - dx;
        arr[idx + 1] = ry - dy;
        arr[idx + 2] = rz - dz;
        arr[idx + 3] = rx + dx;
        arr[idx + 4] = ry + dy;
        arr[idx + 5] = rz + dz;
      }

      tr.posAttr.needsUpdate = true;
      tr.mat.opacity = trailOpacity;
      tr.mesh.visible = true;
    }
    if (trailSampleCount === 0) {
      trailSampleCount = 1;
    }
  }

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
      flame.visible = !isCockpit && Boolean(state.turbo) && !state.crashed;
    }
  }

  function setViewMode(mode) {
    viewMode = mode === 'cockpit' ? 'cockpit' : 'external';
    applyViewVisibility();
    if (viewMode === 'cockpit' && podCtx && podTex) {
      podCrtTimer = 0;
      drawPodCrt(podCtx, 512, 128);
      podTex.needsUpdate = true;
    }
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
    tmpHeadUp.set(0, 1, 0).applyQuaternion(outQuat);
    tmpHeadFwd.set(0, 0, -1).applyQuaternion(outQuat);
    outPos.addScaledVector(tmpHeadUp, gHeadOffsetY);
    outPos.addScaledVector(tmpHeadFwd, gHeadOffsetZ);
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
      tailRotorStrobe.group.visible = false;
      tailRotor.visible = true;
      tailRotorStrobe._setSolidOpacity(1.0);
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

  function detachGearStruts() {
    debrisGroup.visible = true;
    group.updateMatrixWorld(true);
    const speed = Math.max(38, state.velocity.length());
    for (let i = 0; i < breakableParts.length; i++) {
      const part = breakableParts[i];
      if (!part.detached && GEAR_STRUT_NAMES.has(part.obj.name)) {
        detachPart(part, 0, -0.4, 0, speed, state.velocity);
      }
    }
  }

  function triggerCrash(reason, normalX, normalY, normalZ, impactSpeed) {
    if (state.crashed) return;
    if (state.gearSpinOut) {
      reason = 'GEAR-DOWN TURBO SPIN-OUT';
    }
    state.crashed = true;
    state.crashJustHappened = true;
    state.secondaryBlast = false;
    state.crashReason = reason;
    state.crashSpeedMps = Math.max(impactSpeed, state.velocity.length());
    state.crashSmokeTimer = 0;
    state.engineRunning = false;
    state.turbo = false;
    state.turboBlockedByGear = false;
    state.gearSpinOut = false;
    state.landed = false;
    state.refueling = false;
    bounceSfxCooldown = 0;

    // Snapshot world orientation into quaternion before switching to 6-DOF ragdoll tumble
    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    crashQuat.copy(state.orientation);
    hullPivot.quaternion.copy(crashQuat);
    resetWingTrails();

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
    contactShadowMesh.visible = false;
    contactShadowMat.opacity = 0;
    downwashMesh.visible = false;
    downwashUniforms.uIntensity.value = 0;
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
    contactShadowMesh.visible = false;
    contactShadowMat.opacity = 0;
    downwashMesh.visible = false;
    downwashUniforms.uIntensity.value = 0;
    downwashUniforms.uTime.value = 0;
    downwashClock = 0;
    mainRotorDetached = false;
    tailRotorDetached = false;
    tailRotorStrobe.group.visible = true;
    secondaryBroken = false;
    bounceSfxCooldown = 0;
    spinOutTimer = 0;
    spinOutDir = 1;
    spinOutSmokeTimer = 0;
    lastGroundY = 0;
    flightTime = 0;
    lastPoleSign = -1;
    gHeadOffsetY = 0;
    gHeadOffsetZ = 0;
    podCrtTimer = 0;
    pitchHoldTimer = 0;
    rollHoldTimer = 0;
    lastPitchSign = 0;
    lastRollSign = 0;
    hammerheadPhase = null;
    hammerheadDir = 0;
    hammerheadTurned = 0;
    hammerheadPhaseTimer = 0;
    hammerheadCooldown = 0;
    resetWingTrails();
    state.smokeBurstPositions.length = 0;

    state.position.set(0, 1.35, 0);
    state.velocity.set(0, 0, 0);
    state.orientation.identity();
    state.angularVelocity.set(0, 0, 0);
    state.flightMode = 'sas';
    state.gLoad = 1.0;
    state.vsiMps = 0;
    state.inverted = false;
    state.inGroundEffect = false;
    state.acroActive = false;
    state.hammerhead = false;
    state.hammerheadDir = 0;
    state.hammerheadJustStarted = false;
    state.yaw = 0;
    state.yawVelocity = 0;
    state.pitch = 0;
    state.roll = 0;
    state.cyclicPitch = 0;
    state.cyclicRoll = 0;
    state.collective = 0;
    state.turbo = false;
    state.turboBlockedByGear = false;
    state.gearSpinOut = false;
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
    tailRotorStrobe.update(0, 348);
    applyViewVisibility();

    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    hullPivot.quaternion.identity();
    hullPivot.rotation.set(0, 0, 0);
    rotorMastPivot.rotation.set(0, 0, 0);
    if (podCtx && podTex) {
      drawPodCrt(podCtx, 512, 128);
      podTex.needsUpdate = true;
    }
    if (mixer) {
      if (gearAction && gearClip) gearAction.time = state.gearProgress * gearClip.duration;
      if (weaponsAction && weaponsClip) weaponsAction.time = state.weaponsProgress * weaponsClip.duration;
      mixer.update(0);
    }
    matrixWorldDirty = true;
  }

  function stepDetachedParts(clampedDt, getGroundHeight, lair) {
    let smokeCount = state.smokeBurstPositions.length;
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

  function stepCrashedPhysics(clampedDt, getGroundHeight, lair) {
    bounceSfxCooldown = Math.max(0, bounceSfxCooldown - clampedDt);
    state.smokeBurstPositions.length = 0;

    state.rotorRpm = moveTowards(state.rotorRpm, 0, 420 * clampedDt);
    rotorStrobe.blurDisc.visible = false;
    if (!mainRotorDetached) {
      rotorStrobe.update(clampedDt, state.rotorRpm);
    }
    if (!tailRotorDetached) {
      tailRotorStrobe.update(clampedDt, state.rotorRpm);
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
    state.speed = state.velocity.length();
    state.vsiMps = state.velocity.y;
    state.gLoad = 0;
    state.inGroundEffect = false;
    state.acroActive = false;
    matrixWorldDirty = true;

    // 6-DOF ragdoll simulation for every detached structural piece
    stepDetachedParts(clampedDt, getGroundHeight, lair);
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

  function syncBasisVectors() {
    localFwd.set(0, 0, -1).applyQuaternion(state.orientation);
    localUp.set(0, 1, 0).applyQuaternion(state.orientation);
    localRight.set(1, 0, 0).applyQuaternion(state.orientation);
  }

  function syncEulerTelemetry() {
    state.pitch = Math.asin(THREE.MathUtils.clamp(localFwd.y, -1, 1));
    state.roll = Math.atan2(localRight.y, localUp.y);

    const fx = localFwd.x;
    const fz = localFwd.z;
    const fHoriz = Math.hypot(fx, fz);
    const ux = localUp.x;
    const uz = localUp.z;
    const uHoriz = Math.hypot(ux, uz);
    const absFy = Math.abs(localFwd.y);

    let hx = fx;
    let hz = fz;
    if (absFy > 0.88 && uHoriz > 1e-4) {
      const t = THREE.MathUtils.smoothstep(absFy, 0.88, 0.985);
      if (fHoriz > 0.12) {
        lastPoleSign = fx * ux + fz * uz >= 0 ? 1 : -1;
      }
      const fux = fHoriz > 1e-4 ? fx / fHoriz : 0;
      const fuz = fHoriz > 1e-4 ? fz / fHoriz : 0;
      const uux = (ux / uHoriz) * lastPoleSign;
      const uuz = (uz / uHoriz) * lastPoleSign;
      hx = THREE.MathUtils.lerp(fux, uux, t);
      hz = THREE.MathUtils.lerp(fuz, uuz, t);
    } else if (fHoriz > 1e-4) {
      lastPoleSign = fx * ux + fz * uz >= 0 ? 1 : -1;
    }

    state.yaw = Math.atan2(-hx, -hz);
    state.yawVelocity = state.angularVelocity.y;
    state.inverted = localUp.y < -0.15;
  }

  function update(dt, input, getGroundHeight, lair = null) {
    const clampedDt = Math.min(dt, 0.05);
    flightTime += clampedDt;
    bounceSfxCooldown = Math.max(0, bounceSfxCooldown - clampedDt);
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

    if (input.toggleFlightMode) {
      state.flightMode = state.flightMode === 'sas' ? 'acro' : 'sas';
    }
    if (input.toggleGear && !state.gearSpinOut) {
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
      tailRotorStrobe.discrete24fps = state.discrete24fps;
    }

    const inThrust = THREE.MathUtils.clamp(input.thrust || 0, -1, 1);
    const inStrafe = THREE.MathUtils.clamp(input.strafe || 0, -1, 1);
    const inYaw = THREE.MathUtils.clamp(input.yaw || 0, -1, 1);
    const inVertical = THREE.MathUtils.clamp(input.vertical || 0, -1, 1);
    const acroHold = Boolean(input.acroHold);
    const analogCyclic = Boolean(input.analogCyclic);

    const pitchSign = Math.abs(inThrust) > 0.05 ? Math.sign(inThrust) : 0;
    if (pitchSign !== 0 && pitchSign === lastPitchSign) {
      pitchHoldTimer += clampedDt;
    } else {
      pitchHoldTimer = 0;
      lastPitchSign = pitchSign;
    }
    const rollSign = Math.abs(inStrafe) > 0.05 ? Math.sign(inStrafe) : 0;
    if (rollSign !== 0 && rollSign === lastRollSign) {
      rollHoldTimer += clampedDt;
    } else {
      rollHoldTimer = 0;
      lastRollSign = rollSign;
    }

    // Interpolate gear & weapons animation progress (skip mixer work when stationary)
    const prevGearProgress = state.gearProgress;
    const prevWeaponsProgress = state.weaponsProgress;
    state.gearProgress = moveTowards(state.gearProgress, state.gearDown ? 1 : 0, 1.8 * clampedDt);
    state.weaponsProgress = moveTowards(state.weaponsProgress, state.weaponsOut ? 1 : 0, 2.2 * clampedDt);

    // Engaging turbojets with landing gear down shears struts & causes an irrecoverable spin-out
    const gearRetracted = !state.gearDown && state.gearProgress <= 0.1;
    if (!state.gearSpinOut && input.turboHeld && state.turboFuel > 0 && state.engineRunning && !gearRetracted) {
      state.gearSpinOut = true;
      spinOutTimer = 0;
      spinOutSmokeTimer = 0;
      spinOutDir = Math.random() < 0.5 ? 1 : -1;
      state.damageFlashTimer = 0.32;
      state.scrapeIntensity = 1.0;
      state.scrapePoint.copy(state.position);
      syncBasisVectors();
      detachGearStruts();
      if (state.position.y <= lastGroundY + 2.2) {
        state.velocity.y = Math.max(state.velocity.y, 11.5);
        state.velocity.addScaledVector(localFwd, 24);
        state.velocity.addScaledVector(localRight, spinOutDir * 14);
      }
    }

    if (state.gearSpinOut) {
      spinOutTimer += clampedDt;
      state.turboBlockedByGear = true;
      state.turbo = Boolean(state.turboFuel > 0 && spinOutTimer < 1.15);
    } else {
      state.turboBlockedByGear = false;
      state.turbo = Boolean(
        input.turboHeld && state.turboFuel > 0 && state.engineRunning && gearRetracted
      );
    }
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
      if (inVertical > 0.05) targetRpm -= 14 * inVertical;
      else if (inVertical < -0.05) targetRpm += 6 * -inVertical;
      if (inThrust > 0.05) targetRpm -= 5 * inThrust;
      if (state.turbo) targetRpm += 8;
    }
    const rpmSlew = state.engineRunning && state.rotorRpm > 280 ? 28 : 95;
    state.rotorRpm = moveTowards(state.rotorRpm, targetRpm, rpmSlew * clampedDt);
    const rotorAuthority = THREE.MathUtils.clamp((state.rotorRpm - 140) / 180, 0, 1);

    // Smooth cyclic stick deflections for mast tilt & swashplate responsiveness
    const stickPitchRate = inThrust !== 0 ? 4.2 : 3.2;
    const stickRollRate = inStrafe !== 0 ? 4.2 : 3.2;
    state.cyclicPitch = THREE.MathUtils.lerp(
      state.cyclicPitch,
      inThrust,
      1 - Math.exp(-stickPitchRate * clampedDt)
    );
    state.cyclicRoll = THREE.MathUtils.lerp(
      state.cyclicRoll,
      inStrafe,
      1 - Math.exp(-stickRollRate * clampedDt)
    );

    syncBasisVectors();

    const floorPreview = lastGroundY + (state.gearDown ? 1.35 : 2.0);
    const onGround =
      state.position.y <= floorPreview + 0.15 && state.gearDown && inVertical <= 0;
    const inLairGuard = Boolean(state.inLair);
    state.hammerheadJustStarted = false;
    if (hammerheadCooldown > 0) {
      hammerheadCooldown = Math.max(0, hammerheadCooldown - clampedDt);
    }

    // Trigger Hammerhead / Stall Turn when climbing near-vertical and deploying Q (left) or E (right)
    const aglPre = Math.max(0, state.position.y - lastGroundY);
    if (
      !hammerheadPhase &&
      hammerheadCooldown <= 0 &&
      !onGround &&
      !inLairGuard &&
      !state.gearDown &&
      !state.gearSpinOut &&
      aglPre > 26 &&
      localFwd.y > 0.72 &&
      Math.abs(inStrafe) > 0.12
    ) {
      hammerheadPhase = state.velocity.y > 16 ? 'bleed' : 'pivot';
      hammerheadDir = inStrafe < 0 ? 1 : -1; // Q = left yaw pivot (+Y), E = right yaw pivot (-Y)
      hammerheadTurned = 0;
      hammerheadPhaseTimer = 0;
      state.hammerheadJustStarted = true;
    }

    // Safety abort if low to terrain or spinning out
    if (hammerheadPhase && (state.gearSpinOut || inLairGuard || onGround || (hammerheadPhase === 'dive' && aglPre < 32))) {
      hammerheadPhase = null;
      hammerheadDir = 0;
      hammerheadCooldown = 0.5;
    }

    const hammerheadActive = Boolean(hammerheadPhase);
    state.hammerhead = hammerheadActive;
    state.hammerheadDir = hammerheadDir;

    const fullAcro =
      !inLairGuard &&
      !state.gearSpinOut &&
      !hammerheadActive &&
      (state.flightMode === 'acro' || (!state.gearDown && acroHold));
    const turboLooping =
      !inLairGuard &&
      !state.gearSpinOut &&
      !hammerheadActive &&
      state.flightMode === 'sas' &&
      state.turbo &&
      !state.gearDown &&
      !acroHold &&
      inThrust < -0.12;
    const turboRolling =
      !inLairGuard &&
      !state.gearSpinOut &&
      !hammerheadActive &&
      state.flightMode === 'sas' &&
      state.turbo &&
      !state.gearDown &&
      !acroHold &&
      Math.abs(inStrafe) > 0.12;
    state.acroActive = fullAcro || turboLooping || turboRolling || hammerheadActive;

    const preSpeed = state.velocity.length();
    const preVelFwd = state.velocity.dot(localFwd);
    const preVelRight = state.velocity.dot(localRight);

    // Tail-fin aerodynamic weathercocking above ~18 m/s (reduces side-slip in turns)
    const yawMaxRate = state.turbo ? 1.25 : 1.55;
    const weathercockFactor =
      preVelFwd > 6 ? THREE.MathUtils.smoothstep(preSpeed, 18, 55) : 0;
    const slipAngle = Math.atan2(preVelRight, Math.max(10, preVelFwd));
    const weathercockRate =
      -slipAngle * 1.15 * weathercockFactor * (1 - 0.65 * Math.abs(inYaw));

    // 6-DOF rotational dynamics (body-local angularVelocity: x=pitch, y=yaw, z=roll)
    if (state.gearSpinOut) {
      const spinRamp = THREE.MathUtils.clamp(spinOutTimer / 0.65, 0.25, 1.0);
      const targetPitchRate = -1.65 - 1.2 * spinRamp + Math.cos(spinOutTimer * 14) * 0.8;
      const targetYawRate = spinOutDir * (7.5 + 4.0 * spinRamp);
      const targetRollRate =
        -spinOutDir * (3.2 + 2.2 * spinRamp) + Math.sin(spinOutTimer * 18) * 1.4;
      const spinAlpha = 1 - Math.exp(-5.5 * clampedDt);
      state.angularVelocity.x = THREE.MathUtils.lerp(
        state.angularVelocity.x,
        targetPitchRate,
        spinAlpha
      );
      state.angularVelocity.y = THREE.MathUtils.lerp(
        state.angularVelocity.y,
        targetYawRate,
        spinAlpha
      );
      state.angularVelocity.z = THREE.MathUtils.lerp(
        state.angularVelocity.z,
        targetRollRate,
        spinAlpha
      );
    } else if (onGround) {
      targetEuler.set(0, state.yaw, 0, 'YXZ');
      targetQuat.setFromEuler(targetEuler);
      errQuat.copy(state.orientation).invert().multiply(targetQuat);
      if (errQuat.w < 0) {
        errQuat.set(-errQuat.x, -errQuat.y, -errQuat.z, -errQuat.w);
      }
      const sinHalf = Math.sqrt(Math.max(0, 1 - errQuat.w * errQuat.w));
      const errAngle = 2 * Math.acos(THREE.MathUtils.clamp(errQuat.w, -1, 1));
      let errX = 0;
      let errZ = 0;
      if (sinHalf > 1e-4 && errAngle > 1e-4) {
        errX = (errQuat.x / sinHalf) * errAngle;
        errZ = (errQuat.z / sinHalf) * errAngle;
      }
      const groundLerp = 1 - Math.exp(-10 * clampedDt);
      state.angularVelocity.x = THREE.MathUtils.lerp(
        state.angularVelocity.x,
        THREE.MathUtils.clamp(errX * 6.0, -2.0, 2.0),
        groundLerp
      );
      state.angularVelocity.z = THREE.MathUtils.lerp(
        state.angularVelocity.z,
        THREE.MathUtils.clamp(errZ * 6.0, -2.0, 2.0),
        groundLerp
      );
      state.angularVelocity.y = THREE.MathUtils.lerp(
        state.angularVelocity.y,
        inYaw * 1.15 * rotorAuthority,
        groundLerp
      );
    } else if (hammerheadActive) {
      // Hammerhead / Stall Turn:
      // 1) 'bleed': hold near-vertical climb while upward momentum bleeds off toward apex
      // 2) 'pivot': crisp 180° tail-rotor yaw cartwheel around body-local Y axis at the apex
      // 3) 'dive': hold clean vertical dive along the reciprocal path before handing back control
      hammerheadPhaseTimer += clampedDt;
      const dampAlpha = 1 - Math.exp(-10.0 * clampedDt);

      if (hammerheadPhase === 'bleed') {
        const pitchErr = Math.max(0, Math.PI * 0.48 - Math.asin(THREE.MathUtils.clamp(localFwd.y, -1, 1)));
        const targetPitchRate = THREE.MathUtils.clamp(pitchErr * 3.8, 0, 2.2);
        state.angularVelocity.x = THREE.MathUtils.lerp(state.angularVelocity.x, targetPitchRate, dampAlpha);
        state.angularVelocity.y = THREE.MathUtils.lerp(state.angularVelocity.y, 0, dampAlpha);
        state.angularVelocity.z = THREE.MathUtils.lerp(state.angularVelocity.z, 0, dampAlpha);
        state.velocity.y = Math.max(state.velocity.y - 16.0 * clampedDt, -2.0);
        if (state.velocity.y <= 13.5 || hammerheadPhaseTimer >= 0.8) {
          hammerheadPhase = 'pivot';
          hammerheadPhaseTimer = 0;
          hammerheadTurned = 0;
        }
      } else if (hammerheadPhase === 'pivot') {
        const progress = THREE.MathUtils.clamp(hammerheadTurned / Math.PI, 0, 1);
        const bell = Math.sin(progress * Math.PI);
        const pivotRate = 1.45 + 2.35 * bell;
        const targetYawRate = hammerheadDir * pivotRate;
        state.angularVelocity.x = THREE.MathUtils.lerp(state.angularVelocity.x, 0, dampAlpha);
        state.angularVelocity.z = THREE.MathUtils.lerp(state.angularVelocity.z, 0, dampAlpha);
        state.angularVelocity.y = THREE.MathUtils.lerp(
          state.angularVelocity.y,
          targetYawRate,
          1 - Math.exp(-14.0 * clampedDt)
        );
        hammerheadTurned += Math.abs(state.angularVelocity.y) * clampedDt;

        // Damp lateral & remaining upward drift at the apex so Airwolf pivots cleanly on its wingtip
        const apexDamp = Math.exp(-2.8 * clampedDt);
        state.velocity.x *= apexDamp;
        state.velocity.z *= apexDamp;
        if (state.velocity.y > 0) {
          state.velocity.y *= Math.exp(-4.5 * clampedDt);
        }

        if (hammerheadTurned >= Math.PI * 0.985 || hammerheadPhaseTimer >= 1.8) {
          hammerheadPhase = 'dive';
          hammerheadPhaseTimer = 0;
          state.angularVelocity.set(0, 0, 0);
        }
      } else if (hammerheadPhase === 'dive') {
        state.angularVelocity.x = THREE.MathUtils.lerp(state.angularVelocity.x, 0, dampAlpha);
        state.angularVelocity.y = THREE.MathUtils.lerp(state.angularVelocity.y, 0, dampAlpha);
        state.angularVelocity.z = THREE.MathUtils.lerp(state.angularVelocity.z, 0, dampAlpha);
        state.velocity.addScaledVector(localFwd, 22.0 * clampedDt);

        if (hammerheadPhaseTimer >= 0.45 || (hammerheadPhaseTimer >= 0.18 && Math.abs(inThrust) > 0.5)) {
          hammerheadPhase = null;
          hammerheadDir = 0;
          hammerheadCooldown = 0.65;
          state.hammerhead = false;
          state.hammerheadDir = 0;
        }
      }
    } else if (fullAcro) {
      // Full manual 6-DOF rate-command cyclic (precision tap-vs-hold ramp for keyboard, curved response for analog)
      const pitchRamp = analogCyclic
        ? 1.0
        : 0.28 + 0.72 * THREE.MathUtils.smoothstep(pitchHoldTimer, 0.04, 0.34);
      const rollRamp = analogCyclic
        ? 1.0
        : 0.28 + 0.72 * THREE.MathUtils.smoothstep(rollHoldTimer, 0.04, 0.34);
      const shapedThrust = analogCyclic
        ? Math.sign(inThrust) * (0.35 * Math.abs(inThrust) + 0.65 * inThrust * inThrust)
        : inThrust * pitchRamp;
      const shapedStrafe = analogCyclic
        ? Math.sign(inStrafe) * (0.35 * Math.abs(inStrafe) + 0.65 * inStrafe * inStrafe)
        : inStrafe * rollRamp;
      const targetPitchRate = -shapedThrust * (state.turbo ? 1.95 : 2.15);
      const targetRollRate = -shapedStrafe * 3.0;
      const targetYawRate =
        inYaw * yawMaxRate * (0.3 + 0.7 * rotorAuthority) + weathercockRate;
      const pitchAlpha = 1 - Math.exp(-(inThrust !== 0 ? 9.0 : 8.0) * clampedDt);
      const rollAlpha = 1 - Math.exp(-(inStrafe !== 0 ? 10.0 : 8.5) * clampedDt);
      const yawAlpha = 1 - Math.exp(-7.0 * clampedDt);
      state.angularVelocity.x = THREE.MathUtils.lerp(
        state.angularVelocity.x,
        targetPitchRate,
        pitchAlpha
      );
      state.angularVelocity.z = THREE.MathUtils.lerp(
        state.angularVelocity.z,
        targetRollRate,
        rollAlpha
      );
      state.angularVelocity.y = THREE.MathUtils.lerp(
        state.angularVelocity.y,
        targetYawRate,
        yawAlpha
      );
    } else if (turboLooping || turboRolling) {
      // SAS Turbo aerobatics: F+S pulls a 360° loop, F+Q/E executes a 360° barrel roll
      const loopRamp = analogCyclic
        ? 1.0
        : 0.55 + 0.45 * THREE.MathUtils.smoothstep(pitchHoldTimer, 0.02, 0.18);
      const rollRamp = analogCyclic
        ? 1.0
        : 0.55 + 0.45 * THREE.MathUtils.smoothstep(rollHoldTimer, 0.02, 0.18);
      const targetPitchRate = turboLooping ? -inThrust * 2.15 * loopRamp : 0;
      const targetRollRate = turboRolling ? -inStrafe * 3.4 * rollRamp : 0;
      const targetYawRate =
        inYaw * yawMaxRate * (0.3 + 0.7 * rotorAuthority) + weathercockRate;
      const pitchAlpha = 1 - Math.exp(-(turboLooping ? 9.5 : 8.5) * clampedDt);
      const rollAlpha = 1 - Math.exp(-(turboRolling ? 10.5 : 8.5) * clampedDt);
      state.angularVelocity.x = THREE.MathUtils.lerp(
        state.angularVelocity.x,
        targetPitchRate,
        pitchAlpha
      );
      state.angularVelocity.z = THREE.MathUtils.lerp(
        state.angularVelocity.z,
        targetRollRate,
        rollAlpha
      );
      state.angularVelocity.y = THREE.MathUtils.lerp(
        state.angularVelocity.y,
        targetYawRate,
        1 - Math.exp(-7.0 * clampedDt)
      );
    } else {
      // SAS angle-command & auto-level (includes F/W+F level Turbo cruise, F+Space/Shift zoom/dive, and upright recovery)
      let targetPitchAngle;
      let targetRollAngle;
      const turnSpeedRatio = Math.sqrt(THREE.MathUtils.clamp(preSpeed / 40, 0, 1));
      const strafeRamp = analogCyclic
        ? 1.0
        : 0.35 + 0.65 * THREE.MathUtils.smoothstep(rollHoldTimer, 0.02, 0.26);
      if (state.turbo && !inLairGuard && !state.gearDown) {
        if (Math.abs(inVertical) > 0.1) {
          targetPitchAngle = inVertical > 0 ? 0.56 * inVertical : 0.48 * inVertical;
        } else {
          // Subtle nose-up pull into high-speed banked turns
          targetPitchAngle = -0.01 + Math.abs(inYaw) * 0.16 * turnSpeedRatio;
        }
        targetRollAngle = THREE.MathUtils.clamp(inYaw * 0.78, -0.82, 0.82);
      } else {
        const maxPitch = inLairGuard || state.gearDown ? 0.28 : 0.38;
        const maxStrafeRoll = inLairGuard ? 0.26 : state.gearDown ? 0.30 : 0.42;
        const maxTotalRoll = inLairGuard ? 0.32 : state.gearDown ? 0.38 : 0.66;
        const coordBank =
          !onGround && !inLairGuard
            ? inYaw * (state.gearDown ? 0.28 : 0.58) * (0.22 + 0.78 * turnSpeedRatio)
            : 0;
        const strafeBank = -inStrafe * strafeRamp * maxStrafeRoll;
        targetRollAngle = THREE.MathUtils.clamp(
          strafeBank + coordBank,
          -maxTotalRoll,
          maxTotalRoll
        );
        const bankPitchPull =
          !onGround && !inLairGuard && Math.abs(inYaw) > 0.05
            ? Math.abs(coordBank) * 0.22 * turnSpeedRatio
            : 0;
        targetPitchAngle = THREE.MathUtils.clamp(
          -inThrust * maxPitch + bankPitchPull,
          -maxPitch,
          0.34
        );
      }

      targetEuler.set(targetPitchAngle, state.yaw, targetRollAngle, 'YXZ');
      targetQuat.setFromEuler(targetEuler);
      errQuat.copy(state.orientation).invert().multiply(targetQuat);
      if (errQuat.w < 0) {
        errQuat.set(-errQuat.x, -errQuat.y, -errQuat.z, -errQuat.w);
      }
      const sinHalf = Math.sqrt(Math.max(0, 1 - errQuat.w * errQuat.w));
      const errAngle = 2 * Math.acos(THREE.MathUtils.clamp(errQuat.w, -1, 1));
      let errX = 0;
      let errZ = 0;
      if (sinHalf > 1e-4 && errAngle > 1e-4) {
        errX = (errQuat.x / sinHalf) * errAngle;
        errZ = (errQuat.z / sinHalf) * errAngle;
      }

      const targetPitchRate = THREE.MathUtils.clamp(errX * 4.4, -3.2, 3.2);
      const targetRollRate = THREE.MathUtils.clamp(errZ * 4.0, -3.0, 3.0);
      const targetYawRate =
        inYaw * yawMaxRate * (0.25 + 0.75 * rotorAuthority) + weathercockRate;
      const sasAlpha = 1 - Math.exp(-6.8 * clampedDt);
      state.angularVelocity.x = THREE.MathUtils.lerp(
        state.angularVelocity.x,
        targetPitchRate,
        sasAlpha
      );
      state.angularVelocity.z = THREE.MathUtils.lerp(
        state.angularVelocity.z,
        targetRollRate,
        sasAlpha
      );
      state.angularVelocity.y = THREE.MathUtils.lerp(
        state.angularVelocity.y,
        targetYawRate,
        1 - Math.exp(-6.5 * clampedDt)
      );
    }

    // Integrate body-local angular velocity into world-space orientation quaternion
    const angSpeed = state.angularVelocity.length();
    if (angSpeed > 1e-5) {
      angAxis.copy(state.angularVelocity).divideScalar(angSpeed);
      angDeltaQuat.setFromAxisAngle(angAxis, angSpeed * clampedDt);
      state.orientation.multiply(angDeltaQuat).normalize();
    }

    // Refresh basis vectors after rotation integration
    syncBasisVectors();

    // Body-axis velocity projections & aerodynamic factors (IGE, ETL, thin-air ceiling)
    const velFwd = state.velocity.dot(localFwd);
    const velUp = state.velocity.dot(localUp);
    const velRight = state.velocity.dot(localRight);

    const agl = Math.max(0, state.position.y - lastGroundY);
    const igeFactor =
      !state.landed && agl <= 12.0 ? 1 - THREE.MathUtils.smoothstep(agl, 0, 12.0) : 0;
    const igeBonus = 0.22 * igeFactor;
    const etlBonus = 0.14 * THREE.MathUtils.smoothstep(preSpeed, 8, 22);
    const altAirFactor =
      1.0 - 0.72 * THREE.MathUtils.smoothstep(state.position.y, 5000, 6833);

    // Smooth collective spool
    const collRate = inVertical !== 0 ? 3.2 : 4.0;
    state.collective = THREE.MathUtils.lerp(
      state.collective,
      inVertical,
      1 - Math.exp(-collRate * clampedDt)
    );

    // Main rotor lift along localUp with SAS bank compensation, IGE, ETL & loop unload
    const sasUpright = state.flightMode === 'sas' && localUp.y > 0.35;
    let hoverBase = GRAVITY * rotorAuthority * altAirFactor;
    if (sasUpright) {
      hoverBase *= THREE.MathUtils.clamp(1 / localUp.y, 1.0, 2.1);
      // In calm SAS hover, apply IGE cushion when climbing or settling (without fighting active Shift descent)
      const activeVert = inVertical > 0.05 || (inVertical >= -0.05 && state.velocity.y < -0.5);
      if (activeVert) {
        hoverBase *= 1 + igeBonus;
      }
      if (inVertical >= -0.05) {
        hoverBase *= 1 + etlBonus * (Math.abs(inVertical) > 0.05 ? 1.0 : 0.35);
      }
    } else {
      hoverBase *= (1 + igeBonus) * (1 + etlBonus);
    }

    let collAccel =
      (state.collective >= 0 ? 23.5 : 22.0) *
      state.collective *
      rotorAuthority *
      (1 + igeBonus * 0.5) *
      (1 + etlBonus * 0.4) *
      altAirFactor;

    // Over-the-top / inverted loop assist: smoothly unload rotor when vertical/inverted
    if (localUp.y < 0.25) {
      const invertUnload = 1 - THREE.MathUtils.smoothstep(localUp.y, -0.2, 0.25);
      hoverBase *= 1 - invertUnload;
      if (state.flightMode === 'sas' || inVertical >= 0) {
        collAccel *= 1 - invertUnload;
      }
    }
    let rotorLiftMag = hoverBase + collAccel;
    if (state.gearSpinOut) {
      rotorLiftMag *= Math.max(0.08, 1 - spinOutTimer * 0.95);
    }

    // Swashplate cyclic disc lead in upright flight (altitude-neutral horizontal thrust in SAS cruise)
    const cyclicAuthority =
      Math.max(0, localUp.y) * rotorAuthority * (onGround ? 0.35 : 1.0);
    const useHorizCyclic = sasUpright && !state.acroActive && !state.turbo;
    const discFwdAccel = useHorizCyclic
      ? state.cyclicPitch * 22.0 * cyclicAuthority
      : !state.turbo
        ? state.cyclicPitch * 6.5 * cyclicAuthority
        : 0;
    const discRightAccel = useHorizCyclic
      ? state.cyclicRoll * 16.0 * cyclicAuthority
      : !state.turbo
        ? state.cyclicRoll * 9.5 * cyclicAuthority
        : 0;

    // Twin Turbojets strictly along localFwd up to 300 mph in any 3D direction
    const turboAccel = state.turbo
      ? THREE.MathUtils.clamp((TURBO_SPEED_MPS - velFwd) * 2.8, 0, 145)
      : 0;

    // Sponson/wing centripetal lift for crisp ~3.5-4.5G, ~110-145 m loops (engages in acro/high-speed/flare)
    const wingBlend =
      state.acroActive || state.turbo
        ? 1.0
        : THREE.MathUtils.smoothstep(preSpeed, 64, 90);
    const wingAccel =
      wingBlend *
      Math.max(0, velFwd) *
      (-velUp * 0.0068 + state.angularVelocity.x * 0.072);

    // Anisotropic drag (low forward drag for ~95 m/s free dives, crisp lateral & flare drag)
    const normalDragBlend = THREE.MathUtils.smoothstep(preSpeed, 15, 45);
    const upLinDrag = THREE.MathUtils.lerp(1.15, 2.2, normalDragBlend);
    const upQuadDrag = 0.02 * normalDragBlend;
    const levelCruiseMask = !state.turbo
      ? 1 - THREE.MathUtils.smoothstep(-state.velocity.y, 6, 18)
      : 0;
    const rotorHForceDrag =
      levelCruiseMask * Math.max(0, preSpeed - 44) * 1.25;
    const fwdDrag = -(0.042 * velFwd + 0.0011 * velFwd * Math.abs(velFwd));
    const latDrag = -(1.65 * velRight + 0.025 * velRight * Math.abs(velRight));
    let upDrag;
    if (velUp < 0) {
      if (sasUpright && !state.acroActive && inVertical < -0.05) {
        // Light aerodynamic drag during active SAS descent so it isn't double-damped with sasVertDamp
        upDrag = -0.18 * velUp;
      } else {
        upDrag = -(upLinDrag * velUp + upQuadDrag * velUp * Math.abs(velUp));
      }
    } else if (state.acroActive || !sasUpright) {
      upDrag = -(0.85 * velUp + 0.01 * velUp * Math.abs(velUp));
    } else {
      upDrag = 0;
    }

    const accelFwd = turboAccel + (useHorizCyclic ? 0 : discFwdAccel) + fwdDrag;
    const accelRight = (useHorizCyclic ? 0 : discRightAccel) + latDrag;
    const accelUp = rotorLiftMag + wingAccel + upDrag;

    // Apply gravity + body-axis (and altitude-neutral SAS horizontal) accelerations
    state.velocity.y -= GRAVITY * clampedDt;
    state.velocity.addScaledVector(localFwd, accelFwd * clampedDt);
    state.velocity.addScaledVector(localRight, accelRight * clampedDt);
    state.velocity.addScaledVector(localUp, accelUp * clampedDt);

    // Realistic banked-turn cyclic zoom-up: helicopter rises smoothly during coordinated A/D turns at speed
    if (
      sasUpright &&
      !onGround &&
      !inLairGuard &&
      !state.gearSpinOut &&
      inVertical >= -0.05 &&
      Math.abs(inYaw) > 0.05 &&
      preSpeed > 8
    ) {
      const turnBankMag = Math.min(1, Math.abs(state.roll) / 0.58);
      const turnRiseSpeed = THREE.MathUtils.clamp((preSpeed - 8) / 32, 0, 1);
      const turnRiseAccel =
        turnBankMag *
        turnRiseSpeed *
        (state.turbo ? 10.0 : 9.5) *
        rotorAuthority *
        altAirFactor;
      state.velocity.y += turnRiseAccel * clampedDt;
    }
    if (useHorizCyclic) {
      horizFwd.set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
      horizRight.set(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
      state.velocity.addScaledVector(horizFwd, discFwdAccel * clampedDt);
      state.velocity.addScaledVector(horizRight, discRightAccel * clampedDt);
    }

    if (rotorHForceDrag > 0 && preSpeed > 1e-3) {
      const hSpeed = Math.hypot(state.velocity.x, state.velocity.z);
      if (hSpeed > 1e-3) {
        const hDrop = Math.min(hSpeed, rotorHForceDrag * clampedDt);
        const hScale = (hSpeed - hDrop) / hSpeed;
        state.velocity.x *= hScale;
        state.velocity.z *= hScale;
      }
    }

    // SAS Vertical Assist & light ACRO vertical damping (disabled during spin-out)
    if (!state.gearSpinOut) {
      if (sasUpright && !state.acroActive) {
        if (!state.turbo) {
          const sasVertDamp = Math.abs(inVertical) < 0.05 ? 3.8 : 1.35;
          state.velocity.y *= Math.exp(-sasVertDamp * clampedDt);
        } else if (Math.abs(inVertical) < 0.05) {
          state.velocity.y *= Math.exp(-1.4 * clampedDt);
        }
      } else if (state.flightMode === 'acro' && !state.acroActive) {
        const lairVertDamp = Math.abs(inVertical) < 0.05 ? 2.6 : 1.35;
        state.velocity.y *= Math.exp(-lairVertDamp * clampedDt);
      } else if (state.flightMode === 'acro') {
        state.velocity.y *= Math.exp(-0.04 * clampedDt);
      }
    }

    if (onGround && !state.gearSpinOut) {
      const groundDrag = Math.exp(-4.8 * clampedDt);
      state.velocity.x *= groundDrag;
      state.velocity.z *= groundDrag;
    }

    // Felt G-load along rotor/vertical axis (1.0 in level hover, clamped [-2.5, +6.0])
    const feltUpAccel = rotorLiftMag + wingAccel;
    const rawG = onGround ? 1.0 : feltUpAccel / GRAVITY;
    state.gLoad = THREE.MathUtils.clamp(
      THREE.MathUtils.lerp(state.gLoad, rawG, 1 - Math.exp(-14 * clampedDt)),
      -2.5,
      6.0
    );

    // Integrate position (infinite world — no horizontal bounds)
    state.position.addScaledVector(state.velocity, clampedDt);

    if (state.gearSpinOut) {
      spinOutSmokeTimer -= clampedDt;
      if (spinOutSmokeTimer <= 0 && state.smokeBurstPositions.length < smokePosPool.length) {
        spinOutSmokeTimer = 0.08;
        const idx = state.smokeBurstPositions.length;
        smokePosPool[idx].copy(state.position);
        state.smokeBurstPositions.push(smokePosPool[idx]);
      }
      if (Math.sin(spinOutTimer * 26) > 0.35) {
        state.scrapeIntensity = Math.max(state.scrapeIntensity, 0.45);
        state.scrapePoint.copy(state.position);
      }
      stepDetachedParts(clampedDt, getGroundHeight, lair);
    }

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
            if (outwardVel >= 10.0 || state.gearSpinOut) {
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
          if (inwardSpeed >= 10.5 || state.gearSpinOut) {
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
        state.inLair = state.position.y < lair.rimY + 6.0 && radialDist < 16;
      }
    }

    // 3D Rotor-tip rock strike check transformed around mast (0, 2.24, 0) by orientation
    if (!state.crashed && !state.inLair && state.hasExitedLair) {
      const probeR = 4.6;
      tmpProbe.set(0, 2.24, -probeR).applyQuaternion(state.orientation).add(state.position);
      if (!checkRotorProbe(tmpProbe.x, tmpProbe.z, tmpProbe.y, getGroundHeight)) {
        tmpProbe.set(0, 2.24, probeR).applyQuaternion(state.orientation).add(state.position);
        if (!checkRotorProbe(tmpProbe.x, tmpProbe.z, tmpProbe.y, getGroundHeight)) {
          tmpProbe.set(probeR, 2.24, 0).applyQuaternion(state.orientation).add(state.position);
          if (!checkRotorProbe(tmpProbe.x, tmpProbe.z, tmpProbe.y, getGroundHeight)) {
            tmpProbe.set(-probeR, 2.24, 0).applyQuaternion(state.orientation).add(state.position);
            checkRotorProbe(tmpProbe.x, tmpProbe.z, tmpProbe.y, getGroundHeight);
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

      if (state.gearSpinOut) {
        if (spinOutTimer >= 0.35) {
          triggerCrash(
            'GEAR-DOWN TURBO SPIN-OUT',
            impactNormal.x,
            impactNormal.y,
            impactNormal.z,
            Math.max(38, normalImpact, downSpeed, impactHorizSpeed)
          );
        } else {
          state.position.y = floorHeight;
          state.velocity.y = Math.max(state.velocity.y, 4.0);
        }
      } else if (steepSlope && (normalImpact >= 9.0 || impactHorizSpeed >= 18.0)) {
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
        localUp.y < 0.74
      ) {
        triggerCrash(
          localUp.y < -0.15 ? 'INVERTED GROUND IMPACT' : 'HARD GROUND IMPACT',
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

    if (state.gearSpinOut && !state.crashed && spinOutTimer >= 2.5) {
      triggerCrash(
        'GEAR-DOWN TURBO SPIN-OUT',
        0,
        1,
        0,
        Math.max(46, state.velocity.length())
      );
    }

    if (state.crashed) {
      return;
    }

    // Hard altitude ceiling: 89,000 ft pressurized (at 12 ft/unit; thin-air lift taper 60k-82k ft)
    const maxAltitude = 89000 / 12;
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
      inVertical <= 0 &&
      !state.turbo &&
      horizSpeed < 14;

    if (state.landed && state.turboFuel < 1.0) {
      state.turboFuel = Math.min(1.0, state.turboFuel + TURBO_RESTOCK_RATE * clampedDt);
      state.refueling = true;
    } else {
      state.refueling = false;
    }

    // Sync backwards-compatible telemetry fields & 6-DOF hull transform
    syncEulerTelemetry();
    state.speed = state.velocity.length();
    state.vsiMps = state.velocity.y;
    state.inGroundEffect = !state.landed && Math.max(0, state.position.y - groundAtPos) <= 12.0;

    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    hullPivot.quaternion.copy(state.orientation);

    // Cyclic rotor mast tilt (relative to modelContainer rotated 180 deg)
    const tiltLerp = 1 - Math.exp(-8.0 * clampedDt);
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
    if (!tailRotorDetached) {
      tailRotorStrobe.update(clampedDt, state.rotorRpm);
    }

    // Animate rear turbojet afterburner cones (only visible while turbojets are firing)
    const showAfterburners = viewMode !== 'cockpit' && Boolean(state.turbo) && !state.crashed;
    if (showAfterburners) {
      const pulse = 0.85 + Math.sin(flightTime * 40) * 0.15;
      for (let i = 0; i < afterburners.length; i++) {
        const flame = afterburners[i];
        flame.visible = true;
        flame.scale.set(1.25 * pulse, 1.25 * pulse, 2.35 * pulse);
        flame.material.color.setHex(0xff9b3d);
        flame.material.opacity = 0.9;
      }
    } else {
      for (let i = 0; i < afterburners.length; i++) {
        afterburners[i].visible = false;
      }
    }

    // Subtle cockpit G-force head lag/offset
    const targetHeadY = THREE.MathUtils.clamp(-(state.gLoad - 1.0) * 0.022, -0.075, 0.055);
    const targetHeadZ = state.turbo ? 0.032 : THREE.MathUtils.clamp(-accelFwd * 0.0005, -0.02, 0.02);
    const headLerp = 1 - Math.exp(-10 * clampedDt);
    gHeadOffsetY = THREE.MathUtils.lerp(gHeadOffsetY, targetHeadY, headLerp);
    gHeadOffsetZ = THREE.MathUtils.lerp(gHeadOffsetZ, targetHeadZ, headLerp);

    // High-G / high-speed sponson condensation streak ribbons
    updateWingTrails(clampedDt, !state.landed);

    // Outdoor AGL-attenuated contact shadow + <18m rotor downwash desert dust ring
    const groundAgl = Math.max(0, state.position.y - lastGroundY);
    const aglClearance = Math.max(0, groundAgl - 1.35);
    let lairOutdoorMask = 1.0;
    if (state.inLair) {
      lairOutdoorMask = 0.0;
    } else if (lair) {
      // Smoothly suppress outdoor ground decals over the hollow Lair volcano footprint
      const lairDist = Math.hypot(
        state.position.x - lair.centerX,
        state.position.z - lair.centerZ
      );
      lairOutdoorMask = THREE.MathUtils.smoothstep(lairDist, 46, 66);
    }

    if (!state.crashed && lairOutdoorMask > 0.005 && aglClearance < 48) {
      sampleGroundNormal(getGroundHeight, state.position.x, state.position.z, groundSlopeNormal);
      groundSlopeQuat.setFromUnitVectors(groundEffectUp, groundSlopeNormal);
      const slopeLift = (1 - groundSlopeNormal.y) * 1.15;

      // Grounded hull/rotor contact shadow (attenuates & softens with altitude)
      const shadowT = THREE.MathUtils.smoothstep(aglClearance, 0, 48);
      const shadowOpacity = (1 - shadowT) * 0.66 * lairOutdoorMask;
      if (shadowOpacity > 0.005) {
        contactShadowMesh.visible = true;
        contactShadowMesh.position.set(
          state.position.x,
          lastGroundY + 0.14 + slopeLift * 0.65,
          state.position.z
        );
        groundYawQuat.setFromAxisAngle(groundEffectUp, state.yaw);
        contactShadowMesh.quaternion.copy(groundSlopeQuat).multiply(groundYawQuat);
        const sScale = 1.0 + shadowT * 0.82;
        contactShadowMesh.scale.set(sScale, 1, sScale);
        contactShadowMat.opacity = shadowOpacity;
      } else {
        contactShadowMesh.visible = false;
      }

      // Swirling desert sand downwash ring when flying below ~18m AGL over open sand
      const rpmFactor = THREE.MathUtils.smoothstep(state.rotorRpm, 95, 320);
      const collectiveFactor =
        0.68 + 0.48 * THREE.MathUtils.clamp((state.collective + 0.35) / 1.35, 0, 1);
      const proxFactor = 1 - THREE.MathUtils.smoothstep(aglClearance, 0.0, 18.0);
      const dwIntensity = Math.min(1.0, proxFactor * rpmFactor * collectiveFactor * lairOutdoorMask);
      if (aglClearance < 18 && dwIntensity > 0.015) {
        const swirlSpeed = 0.65 + 0.85 * proxFactor * rpmFactor * collectiveFactor;
        downwashClock += clampedDt * swirlSpeed;
        downwashUniforms.uTime.value = downwashClock;
        downwashUniforms.uIntensity.value = dwIntensity;
        downwashMesh.visible = true;
        downwashMesh.position.set(
          state.position.x,
          lastGroundY + 0.22 + slopeLift,
          state.position.z
        );
        downwashMesh.quaternion.copy(groundSlopeQuat);
        const dScale = 0.78 + proxFactor * (0.36 + 0.14 * collectiveFactor);
        downwashMesh.scale.set(dScale, 1, dScale);
      } else {
        downwashMesh.visible = false;
        downwashUniforms.uIntensity.value = 0;
      }
    } else {
      contactShadowMesh.visible = false;
      contactShadowMat.opacity = 0;
      downwashMesh.visible = false;
      downwashUniforms.uIntensity.value = 0;
    }

    // Live 20 Hz cockpit glare-shield Artificial Horizon CRT update
    if (viewMode === 'cockpit' && podCtx && podTex) {
      podCrtTimer += clampedDt;
      if (podCrtTimer >= 0.05) {
        podCrtTimer %= 0.05;
        drawPodCrt(podCtx, 512, 128);
        podTex.needsUpdate = true;
      }
    }

    if (state.landed && state.hull < state.maxHull) {
      state.hull = Math.min(state.maxHull, state.hull + 18 * clampedDt);
    }
    matrixWorldDirty = true;
  }

  return {
    group,
    debrisGroup,
    groundEffectsGroup,
    state,
    rotorStrobe,
    tailRotorStrobe,
    setViewMode,
    getCockpitCameraTransform,
    getWeaponMuzzles,
    applyDamage,
    resetToLair,
    update,
  };
}
