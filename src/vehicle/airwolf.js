import * as THREE from 'three';
import { ASSETS, NOMINAL_ROTOR_RPM } from '../core/constants.js';
import { cloneGltfSceneWithMaterials, disposeObject3D, loadGltfCached } from '../core/assets.js';
import { createCockpitAvionics } from './cockpitAvionics.js';
import { createDamageSystem, sampleGroundNormal } from './damageSystem.js';
import { createFlightPhysics } from './flightPhysics.js';
import { createHelicopterFx } from './helicopterFx.js';
import { MainRotorStrobe, TailRotorStrobe } from './rotorStrobe.js';

/**
 * Creates the player-controlled Airwolf stealth helicopter (Bell 222A GLB)
 * composing 35mm film-accurate rotor strobes, cockpit CRT avionics,
 * outdoor flight FX, breakable ragdoll damage, and 6-DOF flight physics.
 */
export function createAirwolf() {
  const hullPivot = new THREE.Group();
  const group = new THREE.Group();
  group.add(hullPivot);

  const debrisGroup = new THREE.Group();
  debrisGroup.visible = false;

  const groundEffectsGroup = new THREE.Group();

  const modelContainer = new THREE.Group();
  modelContainer.rotation.y = Math.PI;
  modelContainer.position.y = -1.2;
  hullPivot.add(modelContainer);

  // Main & tail rotor strobe pivots
  const rotorMastPivot = new THREE.Group();
  rotorMastPivot.position.set(0, 3.444, 2.18);
  modelContainer.add(rotorMastPivot);

  const rotorStrobe = new MainRotorStrobe({
    radius: 6.07,
    bladeAngleOffset: -1.9714,
    discrete24fps: true,
  });
  rotorMastPivot.add(rotorStrobe.group);

  const tailRotorPivot = new THREE.Group();
  tailRotorPivot.position.set(0.24, 2.22, -6.18);
  modelContainer.add(tailRotorPivot);

  const tailRotorStrobe = new TailRotorStrobe({
    radius: 1.01,
    discrete24fps: true,
  });
  tailRotorPivot.add(tailRotorStrobe.group);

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
    rotorRpm: NOMINAL_ROTOR_RPM,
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
    smokeBurstPositions: [],
  };

  group.position.copy(state.position);

  const fx = createHelicopterFx(group, modelContainer, groundEffectsGroup);
  const cockpit = createCockpitAvionics(modelContainer, state);
  const damage = createDamageSystem({
    group,
    hullPivot,
    modelContainer,
    debrisGroup,
    state,
    rotorStrobe,
    tailRotorStrobe,
    fx,
  });
  const physics = createFlightPhysics({
    state,
    damage,
    rotorStrobe,
    tailRotorStrobe,
  });

  let loadedModel = null;
  let canopyGlazing = null;
  let mixer = null;
  let gearAction = null;
  let gearClip = null;
  let weaponsAction = null;
  let weaponsClip = null;
  let viewMode = 'external';
  let matrixWorldDirty = true;
  let gHeadOffsetY = 0;
  let gHeadOffsetZ = 0;
  let disposed = false;

  function applyViewVisibility() {
    const isCockpit = viewMode === 'cockpit';
    if (loadedModel) {
      loadedModel.visible = true;
    }
    cockpit.setCockpitLightActive(isCockpit);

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

    fx.setAfterburnersVisible(!isCockpit && Boolean(state.turbo) && !state.crashed);
  }

  function setViewMode(mode) {
    viewMode = mode === 'cockpit' ? 'cockpit' : 'external';
    applyViewVisibility();
    if (viewMode === 'cockpit') {
      cockpit.forceRedraw(state);
    }
  }

  loadGltfCached(ASSETS.AIRWOLF_MODEL)
    .then((gltf) => {
      if (disposed) return;
      const model = cloneGltfSceneWithMaterials(gltf.scene);
      const mainRotor = model.getObjectByName('Airwolf_Main_Rotor_Blades') || null;
      const tailRotor = model.getObjectByName('Airwolf_Tail_Rotor_Blades') || null;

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
      modelContainer.add(model);

      if (mainRotor) {
        rotorMastPivot.add(mainRotor);
        mainRotor.position.set(0, 0, 0);
        rotorStrobe.setSolidBlades(mainRotor);
      }

      if (tailRotor) {
        tailRotorPivot.position.copy(tailRotor.position);
        tailRotorStrobe.setSolidBlades(tailRotor);
        tailRotorStrobe.update(0, state.rotorRpm);
      }

      damage.registerModel(model, { mainRotor, tailRotor, canopyGlazing });
      applyViewVisibility();
      state.modelLoaded = true;
    })
    .catch((err) => {
      console.error(`Failed to load ${ASSETS.AIRWOLF_MODEL}:`, err);
      state.modelLoaded = true;
    });

  const tmpHeadUp = new THREE.Vector3();
  const tmpHeadFwd = new THREE.Vector3();
  const freeLookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const freeLookQuat = new THREE.Quaternion();

  function getCockpitCameraTransform(outPos, outQuat, lookYaw = 0, lookPitch = 0) {
    if (matrixWorldDirty) {
      group.updateMatrixWorld(true);
      matrixWorldDirty = false;
    }
    cockpit.eyeAnchor.getWorldPosition(outPos);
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

  const spawnUpAxis = new THREE.Vector3(0, 1, 0);

  function resetToLair(spawn = null) {
    damage.reset();
    fx.reset();
    physics.reset();
    gHeadOffsetY = 0;
    gHeadOffsetZ = 0;
    state.smokeBurstPositions.length = 0;

    if (spawn && spawn.position) {
      state.position.set(spawn.position[0], spawn.position[1], spawn.position[2]);
      state.yaw = spawn.yaw || 0;
      state.orientation.setFromAxisAngle(spawnUpAxis, state.yaw);
      state.inLair = Boolean(spawn.inLair);
      state.hasExitedLair =
        spawn.hasExitedLair !== undefined ? Boolean(spawn.hasExitedLair) : !state.inLair;
    } else {
      state.position.set(0, 1.35, 0);
      state.yaw = 0;
      state.orientation.identity();
      state.inLair = true;
      state.hasExitedLair = false;
    }
    state.velocity.set(0, 0, 0);
    state.angularVelocity.set(0, 0, 0);
    state.flightMode = 'sas';
    state.gLoad = 1.0;
    state.vsiMps = 0;
    state.inverted = false;
    state.inGroundEffect = false;
    state.acroActive = false;
    state.hammerhead = false;
    state.hammerheadDir = 0;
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
    state.refueling = false;
    state.speed = 0;
    state.gearDown = true;
    state.gearProgress = 1.0;
    state.weaponsOut = false;
    state.weaponsProgress = 0.0;
    state.engineRunning = true;
    state.rotorRpm = NOMINAL_ROTOR_RPM;
    state.crashed = false;
    state.hull = 100;
    state.maxHull = 100;
    state.damageFlashTimer = 0;
    state.crashReason = '';
    state.crashSpeedMps = 0;
    state.crashJustHappened = false;
    state.secondaryBlast = false;
    state.scrapeIntensity = 0;

    rotorStrobe.update(0, NOMINAL_ROTOR_RPM);
    tailRotorStrobe.update(0, NOMINAL_ROTOR_RPM);
    applyViewVisibility();

    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    hullPivot.quaternion.copy(state.orientation);
    hullPivot.rotation.set(0, 0, 0);
    rotorMastPivot.rotation.set(0, 0, 0);
    cockpit.forceRedraw(state);

    if (mixer) {
      if (gearAction && gearClip) {
        gearAction.enabled = true;
        gearAction.time = state.gearProgress * gearClip.duration;
      }
      if (weaponsAction && weaponsClip) {
        weaponsAction.time = state.weaponsProgress * weaponsClip.duration;
      }
      mixer.update(0);
    }
    matrixWorldDirty = true;
  }

  function update(dt, input, getGroundHeight, lair = null) {
    const clampedDt = Math.min(dt, 0.05);
    damage.tickCooldown(clampedDt);
    if (state.damageFlashTimer > 0) {
      state.damageFlashTimer = Math.max(0, state.damageFlashTimer - clampedDt);
    }
    state.crashJustHappened = false;
    state.secondaryBlast = false;
    state.scrapeIntensity = 0;
    state.smokeBurstPositions.length = 0;

    if (state.crashed) {
      damage.stepCrashedPhysics(clampedDt, getGroundHeight, lair);
      matrixWorldDirty = true;
      return;
    }

    const res = physics.step(clampedDt, input, getGroundHeight, lair);

    if (mixer && res.animDirty) {
      // Do not overwrite detached gear struts during gear-down spin-out
      if (gearAction && gearClip) {
        if (damage.areGearStrutsDetached()) {
          gearAction.enabled = false;
        } else {
          gearAction.enabled = true;
          gearAction.time = state.gearProgress * gearClip.duration;
        }
      }
      if (weaponsAction && weaponsClip) {
        weaponsAction.time = state.weaponsProgress * weaponsClip.duration;
      }
      mixer.update(0);
    }

    if (res.crashed) {
      matrixWorldDirty = true;
      return;
    }

    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    hullPivot.quaternion.copy(state.orientation);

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

    if (!damage.isMainRotorDetached()) {
      rotorStrobe.update(clampedDt, state.rotorRpm);
    }
    if (!damage.isTailRotorDetached()) {
      tailRotorStrobe.update(clampedDt, state.rotorRpm);
    }

    fx.updateAfterburners(
      viewMode !== 'cockpit' && Boolean(state.turbo) && !state.crashed,
      res.flightTime
    );

    const targetHeadY = THREE.MathUtils.clamp(-(state.gLoad - 1.0) * 0.022, -0.075, 0.055);
    const targetHeadZ = state.turbo
      ? 0.032
      : THREE.MathUtils.clamp(-res.accelFwd * 0.0005, -0.02, 0.02);
    const headLerp = 1 - Math.exp(-10 * clampedDt);
    gHeadOffsetY = THREE.MathUtils.lerp(gHeadOffsetY, targetHeadY, headLerp);
    gHeadOffsetZ = THREE.MathUtils.lerp(gHeadOffsetZ, targetHeadZ, headLerp);

    fx.updateWingTrails(clampedDt, state, physics.basis, viewMode === 'cockpit', !state.landed);
    fx.updateGroundEffects(
      clampedDt,
      state,
      res.groundY,
      getGroundHeight,
      sampleGroundNormal,
      lair
    );
    cockpit.update(clampedDt, state, viewMode === 'cockpit');

    matrixWorldDirty = true;
  }

  function dispose() {
    disposed = true;
    rotorStrobe.dispose();
    tailRotorStrobe.dispose();
    cockpit.dispose();
    fx.dispose();
    if (loadedModel) {
      disposeObject3D(loadedModel, {
        disposeGeometries: false,
        disposeMaterials: true,
        disposeTextures: false,
      });
      loadedModel = null;
    }
    if (mixer) {
      mixer.stopAllAction();
      mixer = null;
    }
  }

  return {
    group,
    debrisGroup,
    groundEffectsGroup,
    state,
    setViewMode,
    getCockpitCameraTransform,
    getWeaponMuzzles,
    applyDamage: damage.applyDamage,
    resetToLair,
    update,
    dispose,
  };
}
