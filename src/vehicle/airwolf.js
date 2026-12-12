import * as THREE from 'three';
import { NOMINAL_ROTOR_RPM } from '../core/constants.js';
import { disposeObject3D } from '../core/assets.js';
import { AIRWOLF_MODEL_SPEC, createAirwolfModelSpec } from './airwolfModelSpec.js';
import {
  applyModelContainerTransform,
  loadAirwolfModelRig,
} from './airwolfModelAdapter.js';
import { createCockpitAvionics } from './cockpitAvionics.js';
import { createDamageSystem, sampleGroundNormal } from './damageSystem.js';
import { createFlightPhysics } from './flightPhysics.js';
import { createHelicopterFx } from './helicopterFx.js';
import { MainRotorStrobe, TailRotorStrobe } from './rotorStrobe.js';

/**
 * Creates the player-controlled Airwolf stealth helicopter (Bell 222A GLB)
 * composing 35mm film-accurate rotor strobes, cockpit CRT avionics,
 * outdoor flight FX, breakable ragdoll damage, and 6-DOF flight physics.
 *
 * Pass `{ modelSpec }` or `{ modelUrl }` to load an alternate or updated
 * Blender model spec without modifying gameplay systems.
 */
export function createAirwolf(options = {}) {
  const modelSpec = options.modelSpec
    ? createAirwolfModelSpec(options.modelSpec)
    : options.modelUrl
      ? createAirwolfModelSpec({ url: options.modelUrl })
      : AIRWOLF_MODEL_SPEC;

  const gearDownClearance = modelSpec.clearance.gearDown;
  const mainRotorSpec = modelSpec.rotors.main;
  const tailRotorSpec = modelSpec.rotors.tail;
  const canopyOpacityCfg = modelSpec.cockpit.canopyOpacity;

  const hullPivot = new THREE.Group();
  const group = new THREE.Group();
  group.add(hullPivot);

  const debrisGroup = new THREE.Group();
  debrisGroup.visible = false;

  const groundEffectsGroup = new THREE.Group();

  const modelContainer = new THREE.Group();
  applyModelContainerTransform(modelContainer, modelSpec);
  hullPivot.add(modelContainer);

  // Main & tail rotor strobe pivots (re-aligned automatically when GLB sockets load)
  const mainRotorPos = modelSpec.sockets.mainRotor.position;
  const rotorMastPivot = new THREE.Group();
  rotorMastPivot.position.set(mainRotorPos[0], mainRotorPos[1], mainRotorPos[2]);
  modelContainer.add(rotorMastPivot);

  const rotorStrobe = new MainRotorStrobe({
    radius: mainRotorSpec.radius,
    bladeAngleOffset: mainRotorSpec.bladeAngleOffset,
    discrete24fps: mainRotorSpec.discrete24fps,
  });
  rotorMastPivot.add(rotorStrobe.group);

  const tailRotorPos = modelSpec.sockets.tailRotor.position;
  const tailRotorPivot = new THREE.Group();
  tailRotorPivot.position.set(tailRotorPos[0], tailRotorPos[1], tailRotorPos[2]);
  modelContainer.add(tailRotorPivot);

  const tailRotorStrobe = new TailRotorStrobe({
    radius: tailRotorSpec.radius,
    discrete24fps: tailRotorSpec.discrete24fps,
  });
  tailRotorPivot.add(tailRotorStrobe.group);

  const state = {
    position: new THREE.Vector3(0, gearDownClearance, 0),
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
    slasActive: false,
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

  const fx = createHelicopterFx(group, modelContainer, groundEffectsGroup, modelSpec);
  const cockpit = createCockpitAvionics(modelContainer, state, modelSpec);
  const damage = createDamageSystem({
    group,
    hullPivot,
    modelContainer,
    debrisGroup,
    state,
    rotorStrobe,
    tailRotorStrobe,
    fx,
    modelSpec,
  });
  const physics = createFlightPhysics({
    state,
    damage,
    rotorStrobe,
    tailRotorStrobe,
    modelSpec,
  });

  let loadedModel = null;
  let canopyMeshes = [];
  let animationRig = null;
  let modelReport = null;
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

    const canopyOpacity = isCockpit ? canopyOpacityCfg.cockpit : canopyOpacityCfg.external;
    for (let i = 0; i < canopyMeshes.length; i++) {
      canopyMeshes[i].traverse((node) => {
        if (!node.isMesh || !node.material) return;
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats) {
          const wasTransparent = mat.transparent;
          mat.transparent = true;
          mat.depthWrite = false;
          mat.opacity = canopyOpacity;
          mat.side = isCockpit ? THREE.DoubleSide : THREE.FrontSide;
          if (!wasTransparent) {
            mat.needsUpdate = true;
          }
        }
      });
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

  const muzzlePortPos = modelSpec.sockets.muzzlePort.position;
  const muzzleStbdPos = modelSpec.sockets.muzzleStbd.position;
  const muzzleVentralPos = modelSpec.sockets.muzzleVentral.position;
  const localLeftMuzzle = new THREE.Vector3(muzzlePortPos[0], muzzlePortPos[1], muzzlePortPos[2]);
  const localRightMuzzle = new THREE.Vector3(muzzleStbdPos[0], muzzleStbdPos[1], muzzleStbdPos[2]);
  const localVentralMuzzle = new THREE.Vector3(
    muzzleVentralPos[0],
    muzzleVentralPos[1],
    muzzleVentralPos[2]
  );

  loadAirwolfModelRig(modelSpec, { cloneMaterials: true, logWarnings: true })
    .then((rig) => {
      if (disposed) {
        rig.animationRig.dispose();
        disposeObject3D(rig.model, {
          disposeGeometries: false,
          disposeMaterials: true,
          disposeTextures: false,
        });
        return;
      }

      const { model, parts, sockets, report } = rig;
      animationRig = rig.animationRig;
      modelReport = report;
      loadedModel = model;
      canopyMeshes = parts.canopyMeshes;

      animationRig.setGearEnabled(true);
      animationRig.setGearProgress(state.gearProgress);
      animationRig.setWeaponsProgress(state.weaponsProgress);
      animationRig.update();

      // Bind sockets discovered from Blender Empties (or fallback coordinates)
      if (sockets.mainRotor) {
        rotorMastPivot.position.copy(sockets.mainRotor.position);
      }
      if (sockets.tailRotor) {
        tailRotorPivot.position.copy(sockets.tailRotor.position);
      }
      if (sockets.muzzlePort) localLeftMuzzle.copy(sockets.muzzlePort.position);
      if (sockets.muzzleStbd) localRightMuzzle.copy(sockets.muzzleStbd.position);
      if (sockets.muzzleVentral) localVentralMuzzle.copy(sockets.muzzleVentral.position);
      cockpit.applySockets(sockets);
      fx.applySockets(sockets);

      modelContainer.add(model);

      if (parts.mainRotor) {
        rotorMastPivot.add(parts.mainRotor);
        parts.mainRotor.position.set(0, 0, 0);
        rotorStrobe.setSolidBlades(parts.mainRotor);
      }

      if (parts.tailRotor) {
        tailRotorStrobe.setSolidBlades(parts.tailRotor);
        tailRotorStrobe.update(0, state.rotorRpm);
      }

      damage.registerModel(model, {
        mainRotor: parts.mainRotor,
        tailRotor: parts.tailRotor,
        canopyMeshes,
      });
      applyViewVisibility();
      matrixWorldDirty = true;
      state.modelLoaded = true;
    })
    .catch((err) => {
      console.error(`Failed to load ${modelSpec.url}:`, err);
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
      state.position.set(0, gearDownClearance, 0);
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
    state.slasActive = false;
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
    rotorMastPivot.rotation.set(0, 0, 0);
    cockpit.forceRedraw(state);

    if (animationRig) {
      animationRig.setGearEnabled(true);
      animationRig.setGearProgress(state.gearProgress);
      animationRig.setWeaponsProgress(state.weaponsProgress);
      animationRig.update();
    }
    matrixWorldDirty = true;
  }

  function update(dt, input, getGroundHeight, lair = null, world = null) {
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

    const res = physics.step(clampedDt, input, getGroundHeight, lair, world);

    if (animationRig && res.animDirty) {
      // Do not overwrite detached gear struts during gear-down spin-out
      if (damage.areGearStrutsDetached()) {
        animationRig.setGearEnabled(false);
      } else {
        animationRig.setGearEnabled(true);
        animationRig.setGearProgress(state.gearProgress);
      }
      animationRig.setWeaponsProgress(state.weaponsProgress);
      animationRig.update();
    }

    if (res.crashed) {
      matrixWorldDirty = true;
      return;
    }

    group.position.copy(state.position);
    hullPivot.quaternion.copy(state.orientation);

    const tiltLerp = 1 - Math.exp(-8.0 * clampedDt);
    const tiltMax = mainRotorSpec.cyclicTiltMax;
    rotorMastPivot.rotation.x = THREE.MathUtils.lerp(
      rotorMastPivot.rotation.x,
      (state.turbo ? 1 : state.cyclicPitch) * tiltMax,
      tiltLerp
    );
    rotorMastPivot.rotation.z = THREE.MathUtils.lerp(
      rotorMastPivot.rotation.z,
      state.cyclicRoll * tiltMax,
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
    if (animationRig) {
      animationRig.dispose();
      animationRig = null;
    }
    if (loadedModel) {
      disposeObject3D(loadedModel, {
        disposeGeometries: false,
        disposeMaterials: true,
        disposeTextures: false,
      });
      loadedModel = null;
    }
    canopyMeshes = [];
  }

  return {
    group,
    debrisGroup,
    groundEffectsGroup,
    state,
    modelSpec,
    getModelReport: () => modelReport,
    setViewMode,
    getCockpitCameraTransform,
    getWeaponMuzzles,
    applyDamage: damage.applyDamage,
    resetToLair,
    update,
    dispose,
  };
}
