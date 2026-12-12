import * as THREE from 'three';
import {
  GRAVITY,
  MAX_ALTITUDE_WORLD,
  MAX_TERRAIN_OBSTACLE_Y,
  NOMINAL_ROTOR_RPM,
  THIN_AIR_END_WORLD,
  THIN_AIR_START_WORLD,
  TURBO_BURN_RATE,
  TURBO_RESTOCK_RATE,
  TURBO_SPEED_MPS,
} from '../core/constants.js';
import { AIRWOLF_MODEL_SPEC } from './airwolfModelSpec.js';
import { moveTowards, sampleGroundNormal } from './damageSystem.js';

/**
 * 6-DOF Airwolf flight dynamics controller:
 * - SAS angle-command & full ACRO rate-command modes
 * - Hammerhead / Stall Turn 3-phase aerobatic maneuver
 * - Hold-to-fire Mach-1 turbojets & stratospheric zoom-climb to 89,000 ft ceiling
 * - Ground effect (IGE), ETL, thin-air lift taper (60k–82k ft), and rotor/terrain/Lair collisions
 */
export function createFlightPhysics({
  state,
  damage,
  rotorStrobe,
  tailRotorStrobe,
  modelSpec = AIRWOLF_MODEL_SPEC,
}) {
  const clearance = modelSpec.clearance || AIRWOLF_MODEL_SPEC.clearance;
  const gearDownClearance = clearance.gearDown ?? 1.35;
  const gearUpClearance = clearance.gearUp ?? 2.0;
  const rotorProbeRadius = clearance.rotorProbeRadius ?? 4.6;
  const rotorProbeHeight = clearance.rotorProbeHeight ?? 2.24;
  const localFwd = new THREE.Vector3(0, 0, -1);
  const localUp = new THREE.Vector3(0, 1, 0);
  const localRight = new THREE.Vector3(1, 0, 0);
  const basis = { fwd: localFwd, up: localUp, right: localRight };

  const horizFwd = new THREE.Vector3(0, 0, -1);
  const horizRight = new THREE.Vector3(1, 0, 0);
  const targetEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const targetQuat = new THREE.Quaternion();
  const errQuat = new THREE.Quaternion();
  const angAxis = new THREE.Vector3();
  const angDeltaQuat = new THREE.Quaternion();
  const tmpProbe = new THREE.Vector3();
  const impactNormal = new THREE.Vector3();
  const prevPos = new THREE.Vector3();
  const targetPos = new THREE.Vector3();
  const curPos = new THREE.Vector3();
  const hitScratch = { hit: false, reason: '', nx: 0, ny: 1, nz: 0 };
  const ROTOR_PROBE_RADIUS = Math.max(rotorProbeRadius, 5.2);
  const ROTOR_PROBE_COUNT = 8;
  const ROTOR_PROBE_COS = Array.from({ length: ROTOR_PROBE_COUNT }, (_, i) =>
    Math.cos((i / ROTOR_PROBE_COUNT) * Math.PI * 2)
  );
  const ROTOR_PROBE_SIN = Array.from({ length: ROTOR_PROBE_COUNT }, (_, i) =>
    Math.sin((i / ROTOR_PROBE_COUNT) * Math.PI * 2)
  );
  const rotatedNoseOffset = new THREE.Vector3();
  const rotatedTailOffset = new THREE.Vector3();
  const rotatedRotorOffsets = Array.from({ length: ROTOR_PROBE_COUNT }, () => new THREE.Vector3());
  const stepResult = {
    animDirty: false,
    crashed: false,
    groundY: 0,
    accelFwd: 0,
    flightTime: 0,
  };

  let spinOutTimer = 0;
  let spinOutDir = 1;
  let spinOutSmokeTimer = 0;
  let lastGroundY = 0;
  let lastGroundInit = false;
  let flightTime = 0;
  let lastPoleSign = -1;
  let pitchHoldTimer = 0;
  let rollHoldTimer = 0;
  let lastPitchSign = 0;
  let lastRollSign = 0;
  let hammerheadPhase = null; // 'bleed' | 'pivot' | 'dive' | null
  let hammerheadDir = 0;
  let hammerheadTurned = 0;
  let hammerheadPhaseTimer = 0;
  let hammerheadCooldown = 0;
  let lastAccelFwd = 0;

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

  function triggerTerrainProbeStrike(reason, px, pz, getGroundHeight, curCenterPos) {
    state.position.copy(curCenterPos);
    sampleGroundNormal(getGroundHeight, px, pz, impactNormal);
    damage.triggerCrash(
      reason,
      impactNormal.x,
      impactNormal.y,
      impactNormal.z,
      Math.max(16, state.velocity.length())
    );
  }

  function triggerWorldHit(reason, curCenterPos) {
    state.position.copy(curCenterPos);
    damage.triggerCrash(
      reason,
      hitScratch.nx,
      hitScratch.ny,
      hitScratch.nz,
      Math.max(18, state.velocity.length())
    );
  }

  function reset() {
    spinOutTimer = 0;
    spinOutDir = 1;
    spinOutSmokeTimer = 0;
    lastGroundY = 0;
    lastGroundInit = false;
    flightTime = 0;
    lastPoleSign = -1;
    pitchHoldTimer = 0;
    rollHoldTimer = 0;
    lastPitchSign = 0;
    lastRollSign = 0;
    hammerheadPhase = null;
    hammerheadDir = 0;
    hammerheadTurned = 0;
    hammerheadPhaseTimer = 0;
    hammerheadCooldown = 0;
    lastAccelFwd = 0;
  }

  function step(dt, input, getGroundHeight, lair, world = null) {
    flightTime += dt;
    if (!lastGroundInit) {
      lastGroundY = getGroundHeight(state.position.x, state.position.z);
      lastGroundInit = true;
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
      pitchHoldTimer += dt;
    } else {
      pitchHoldTimer = 0;
      lastPitchSign = pitchSign;
    }
    const rollSign = Math.abs(inStrafe) > 0.05 ? Math.sign(inStrafe) : 0;
    if (rollSign !== 0 && rollSign === lastRollSign) {
      rollHoldTimer += dt;
    } else {
      rollHoldTimer = 0;
      lastRollSign = rollSign;
    }

    const prevGearProgress = state.gearProgress;
    const prevWeaponsProgress = state.weaponsProgress;
    if (!damage.areGearStrutsDetached()) {
      state.gearProgress = moveTowards(state.gearProgress, state.gearDown ? 1 : 0, 1.8 * dt);
    }
    state.weaponsProgress = moveTowards(state.weaponsProgress, state.weaponsOut ? 1 : 0, 2.2 * dt);

    const gearRetracted = !state.gearDown && state.gearProgress <= 0.1;
    if (
      !state.gearSpinOut &&
      input.turboHeld &&
      state.turboFuel > 0 &&
      state.engineRunning &&
      !gearRetracted
    ) {
      state.gearSpinOut = true;
      spinOutTimer = 0;
      spinOutSmokeTimer = 0;
      spinOutDir = Math.random() < 0.5 ? 1 : -1;
      state.damageFlashTimer = 0.32;
      state.scrapeIntensity = 1.0;
      state.scrapePoint.copy(state.position);
      syncBasisVectors();
      damage.detachGearStruts();
      if (state.position.y <= lastGroundY + 2.2) {
        state.velocity.y = Math.max(state.velocity.y, 11.5);
        state.velocity.addScaledVector(localFwd, 24);
        state.velocity.addScaledVector(localRight, spinOutDir * 14);
      }
    }

    if (state.gearSpinOut) {
      spinOutTimer += dt;
      state.turboBlockedByGear = true;
      state.turbo = Boolean(state.turboFuel > 0 && spinOutTimer < 1.15);
    } else {
      state.turboBlockedByGear = false;
      state.turbo = Boolean(
        input.turboHeld && state.turboFuel > 0 && state.engineRunning && gearRetracted
      );
    }
    if (state.turbo) {
      const highAltZoom = state.position.y > 60 && !state.gearSpinOut && Math.abs(inVertical) > 0.1;
      const burnMul = highAltZoom ? 0.18 : 1.0;
      state.turboFuel = Math.max(0, state.turboFuel - TURBO_BURN_RATE * burnMul * dt);
      if (state.turboFuel <= 0) {
        state.turbo = false;
      }
    }

    const animDirty =
      (!damage.areGearStrutsDetached() && state.gearProgress !== prevGearProgress) ||
      state.weaponsProgress !== prevWeaponsProgress;

    // Simulate Bell 222 rotor RPM (348 RPM nominal)
    let targetRpm = 0;
    if (state.engineRunning) {
      targetRpm = NOMINAL_ROTOR_RPM;
      if (inVertical > 0.05) targetRpm -= 14 * inVertical;
      else if (inVertical < -0.05) targetRpm += 6 * -inVertical;
      if (inThrust > 0.05) targetRpm -= 5 * inThrust;
      if (state.turbo) targetRpm += 8;
    }
    const rpmSlew = state.engineRunning && state.rotorRpm > 280 ? 28 : 95;
    state.rotorRpm = moveTowards(state.rotorRpm, targetRpm, rpmSlew * dt);
    const rotorAuthority = THREE.MathUtils.clamp((state.rotorRpm - 140) / 180, 0, 1);

    const stickPitchRate = inThrust !== 0 ? 4.2 : 3.2;
    const stickRollRate = inStrafe !== 0 ? 4.2 : 3.2;
    state.cyclicPitch = THREE.MathUtils.lerp(
      state.cyclicPitch,
      inThrust,
      1 - Math.exp(-stickPitchRate * dt)
    );
    state.cyclicRoll = THREE.MathUtils.lerp(
      state.cyclicRoll,
      inStrafe,
      1 - Math.exp(-stickRollRate * dt)
    );

    syncBasisVectors();

    const floorPreview = lastGroundY + (state.gearDown ? gearDownClearance : gearUpClearance);
    const onGround =
      state.position.y <= floorPreview + 0.15 && state.gearDown && inVertical <= 0;
    const inLairGuard = Boolean(state.inLair);
    if (hammerheadCooldown > 0) {
      hammerheadCooldown = Math.max(0, hammerheadCooldown - dt);
    }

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
      hammerheadDir = inStrafe < 0 ? 1 : -1;
      hammerheadTurned = 0;
      hammerheadPhaseTimer = 0;
    }

    if (
      hammerheadPhase &&
      (state.gearSpinOut ||
        inLairGuard ||
        onGround ||
        (hammerheadPhase === 'dive' && aglPre < 32))
    ) {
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

    const yawMaxRate = state.turbo ? 1.25 : 1.55;
    const weathercockFactor = preVelFwd > 6 ? THREE.MathUtils.smoothstep(preSpeed, 18, 55) : 0;
    const slipAngle = Math.atan2(preVelRight, Math.max(10, preVelFwd));
    const weathercockRate = -slipAngle * 1.15 * weathercockFactor * (1 - 0.65 * Math.abs(inYaw));

    // 6-DOF rotational dynamics
    if (state.gearSpinOut) {
      const spinRamp = THREE.MathUtils.clamp(spinOutTimer / 0.65, 0.25, 1.0);
      const targetPitchRate = -1.65 - 1.2 * spinRamp + Math.cos(spinOutTimer * 14) * 0.8;
      const targetYawRate = spinOutDir * (7.5 + 4.0 * spinRamp);
      const targetRollRate =
        -spinOutDir * (3.2 + 2.2 * spinRamp) + Math.sin(spinOutTimer * 18) * 1.4;
      const spinAlpha = 1 - Math.exp(-5.5 * dt);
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
      const groundLerp = 1 - Math.exp(-10 * dt);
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
      hammerheadPhaseTimer += dt;
      const dampAlpha = 1 - Math.exp(-10.0 * dt);

      if (hammerheadPhase === 'bleed') {
        const pitchErr = Math.max(
          0,
          Math.PI * 0.48 - Math.asin(THREE.MathUtils.clamp(localFwd.y, -1, 1))
        );
        const targetPitchRate = THREE.MathUtils.clamp(pitchErr * 3.8, 0, 2.2);
        state.angularVelocity.x = THREE.MathUtils.lerp(
          state.angularVelocity.x,
          targetPitchRate,
          dampAlpha
        );
        state.angularVelocity.y = THREE.MathUtils.lerp(state.angularVelocity.y, 0, dampAlpha);
        state.angularVelocity.z = THREE.MathUtils.lerp(state.angularVelocity.z, 0, dampAlpha);
        state.velocity.y = Math.max(state.velocity.y - 16.0 * dt, -2.0);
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
          1 - Math.exp(-14.0 * dt)
        );
        hammerheadTurned += Math.abs(state.angularVelocity.y) * dt;

        const apexDamp = Math.exp(-2.8 * dt);
        state.velocity.x *= apexDamp;
        state.velocity.z *= apexDamp;
        if (state.velocity.y > 0) {
          state.velocity.y *= Math.exp(-4.5 * dt);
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
        state.velocity.addScaledVector(localFwd, 22.0 * dt);

        if (
          hammerheadPhaseTimer >= 0.45 ||
          (hammerheadPhaseTimer >= 0.18 && Math.abs(inThrust) > 0.5)
        ) {
          hammerheadPhase = null;
          hammerheadDir = 0;
          hammerheadCooldown = 0.65;
          state.hammerhead = false;
          state.hammerheadDir = 0;
        }
      }
    } else if (fullAcro) {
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
      const targetYawRate = inYaw * yawMaxRate * (0.3 + 0.7 * rotorAuthority) + weathercockRate;
      const pitchAlpha = 1 - Math.exp(-(inThrust !== 0 ? 9.0 : 8.0) * dt);
      const rollAlpha = 1 - Math.exp(-(inStrafe !== 0 ? 10.0 : 8.5) * dt);
      const yawAlpha = 1 - Math.exp(-7.0 * dt);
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
      const loopRamp = analogCyclic
        ? 1.0
        : 0.55 + 0.45 * THREE.MathUtils.smoothstep(pitchHoldTimer, 0.02, 0.18);
      const rollRamp = analogCyclic
        ? 1.0
        : 0.55 + 0.45 * THREE.MathUtils.smoothstep(rollHoldTimer, 0.02, 0.18);
      const targetPitchRate = turboLooping ? -inThrust * 2.15 * loopRamp : 0;
      const targetRollRate = turboRolling ? -inStrafe * 3.4 * rollRamp : 0;
      const targetYawRate = inYaw * yawMaxRate * (0.3 + 0.7 * rotorAuthority) + weathercockRate;
      const pitchAlpha = 1 - Math.exp(-(turboLooping ? 9.5 : 8.5) * dt);
      const rollAlpha = 1 - Math.exp(-(turboRolling ? 10.5 : 8.5) * dt);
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
        1 - Math.exp(-7.0 * dt)
      );
    } else {
      let targetPitchAngle;
      let targetRollAngle;
      const turnSpeedRatio = Math.sqrt(THREE.MathUtils.clamp(preSpeed / 40, 0, 1));
      const strafeRamp = analogCyclic
        ? 1.0
        : 0.35 + 0.65 * THREE.MathUtils.smoothstep(rollHoldTimer, 0.02, 0.26);
      if (state.turbo && !inLairGuard && !state.gearDown) {
        if (Math.abs(inVertical) > 0.1) {
          targetPitchAngle = inVertical > 0 ? 0.78 * inVertical : 0.62 * inVertical;
        } else {
          targetPitchAngle = -0.01 + Math.abs(inYaw) * 0.16 * turnSpeedRatio;
        }
        targetRollAngle = THREE.MathUtils.clamp(inYaw * 0.78, -0.82, 0.82);
      } else {
        const maxPitch = inLairGuard || state.gearDown ? 0.28 : 0.38;
        const maxStrafeRoll = inLairGuard ? 0.26 : state.gearDown ? 0.3 : 0.42;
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
        targetPitchAngle = THREE.MathUtils.clamp(-inThrust * maxPitch + bankPitchPull, -maxPitch, 0.34);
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
      const targetYawRate = inYaw * yawMaxRate * (0.25 + 0.75 * rotorAuthority) + weathercockRate;
      const sasAlpha = 1 - Math.exp(-6.8 * dt);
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
        1 - Math.exp(-6.5 * dt)
      );
    }

    const angSpeed = state.angularVelocity.length();
    if (angSpeed > 1e-5) {
      angAxis.copy(state.angularVelocity).divideScalar(angSpeed);
      angDeltaQuat.setFromAxisAngle(angAxis, angSpeed * dt);
      state.orientation.multiply(angDeltaQuat).normalize();
    }

    syncBasisVectors();

    const velFwd = state.velocity.dot(localFwd);
    const velUp = state.velocity.dot(localUp);
    const velRight = state.velocity.dot(localRight);

    const agl = Math.max(0, state.position.y - lastGroundY);
    const igeFactor =
      !state.landed && agl <= 12.0 ? 1 - THREE.MathUtils.smoothstep(agl, 0, 12.0) : 0;
    const igeBonus = 0.22 * igeFactor;
    const etlBonus = 0.14 * THREE.MathUtils.smoothstep(preSpeed, 8, 22);
    // Thin-air rotor lift taper above 60,000 ft toward 89,000 ft pressurized ceiling
    const altAirFactor =
      1.0 - 0.72 * THREE.MathUtils.smoothstep(state.position.y, THIN_AIR_START_WORLD, THIN_AIR_END_WORLD);

    const collRate = inVertical !== 0 ? 3.2 : 4.0;
    state.collective = THREE.MathUtils.lerp(
      state.collective,
      inVertical,
      1 - Math.exp(-collRate * dt)
    );

    const sasUpright = state.flightMode === 'sas' && localUp.y > 0.35;
    let hoverBase = GRAVITY * rotorAuthority * altAirFactor;
    if (sasUpright) {
      hoverBase *= THREE.MathUtils.clamp(1 / localUp.y, 1.0, 2.1);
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

    const cyclicAuthority = Math.max(0, localUp.y) * rotorAuthority * (onGround ? 0.35 : 1.0);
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

    const fwdDrag = -(0.042 * velFwd + 0.0011 * velFwd * Math.abs(velFwd));
    const turboDragComp = state.turbo ? Math.max(0, -fwdDrag) : 0;
    const turboAccel = state.turbo
      ? turboDragComp + THREE.MathUtils.clamp((TURBO_SPEED_MPS - velFwd) * 1.65, 0, 190)
      : 0;

    // Stratospheric turbo zoom-climb / rapid descent assist up to 89,000 ft service ceiling
    let stratZoomAccelY = 0;
    if (
      state.turbo &&
      !state.gearDown &&
      !inLairGuard &&
      !state.gearSpinOut &&
      sasUpright &&
      !state.acroActive
    ) {
      if (inVertical > 0.1 && state.position.y > 45) {
        const ceilingTaper =
          1.0 - 0.55 * THREE.MathUtils.smoothstep(state.position.y, 6200, MAX_ALTITUDE_WORLD);
        const targetClimbV = 330 * inVertical * ceilingTaper;
        stratZoomAccelY = THREE.MathUtils.clamp((targetClimbV - state.velocity.y) * 2.5, 0, 230);
      } else if (inVertical < -0.1 && state.position.y > 320) {
        const targetDiveV = -310 * Math.abs(inVertical);
        stratZoomAccelY = THREE.MathUtils.clamp((targetDiveV - state.velocity.y) * 2.4, -220, 0);
      }
    }

    const wingBlend =
      state.acroActive || state.turbo ? 1.0 : THREE.MathUtils.smoothstep(preSpeed, 64, 90);
    const wingAccel =
      wingBlend * Math.max(0, velFwd) * (-velUp * 0.0068 + state.angularVelocity.x * 0.072);

    const normalDragBlend = THREE.MathUtils.smoothstep(preSpeed, 15, 45);
    const upLinDrag = THREE.MathUtils.lerp(1.15, 2.2, normalDragBlend);
    const upQuadDrag = 0.02 * normalDragBlend;
    const levelCruiseMask = !state.turbo
      ? 1 - THREE.MathUtils.smoothstep(-state.velocity.y, 6, 18)
      : 0;
    const rotorHForceDrag = levelCruiseMask * Math.max(0, preSpeed - 44) * 1.25;
    const latDrag = -(1.65 * velRight + 0.025 * velRight * Math.abs(velRight));
    let upDrag;
    if (velUp < 0) {
      if (sasUpright && !state.acroActive && inVertical < -0.05) {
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
    lastAccelFwd = accelFwd;
    const accelRight = (useHorizCyclic ? 0 : discRightAccel) + latDrag;
    const accelUp = rotorLiftMag + wingAccel + upDrag;

    state.velocity.y += (stratZoomAccelY - GRAVITY) * dt;
    state.velocity.addScaledVector(localFwd, accelFwd * dt);
    state.velocity.addScaledVector(localRight, accelRight * dt);
    state.velocity.addScaledVector(localUp, accelUp * dt);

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
      state.velocity.y += turnRiseAccel * dt;
    }
    if (useHorizCyclic) {
      horizFwd.set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
      horizRight.set(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
      state.velocity.addScaledVector(horizFwd, discFwdAccel * dt);
      state.velocity.addScaledVector(horizRight, discRightAccel * dt);
    }

    if (rotorHForceDrag > 0 && preSpeed > 1e-3) {
      const hSpeed = Math.hypot(state.velocity.x, state.velocity.z);
      if (hSpeed > 1e-3) {
        const hDrop = Math.min(hSpeed, rotorHForceDrag * dt);
        const hScale = (hSpeed - hDrop) / hSpeed;
        state.velocity.x *= hScale;
        state.velocity.z *= hScale;
      }
    }

    if (!state.gearSpinOut) {
      if (sasUpright && !state.acroActive) {
        if (!state.turbo) {
          const sasVertDamp = Math.abs(inVertical) < 0.05 ? 3.8 : 1.35;
          state.velocity.y *= Math.exp(-sasVertDamp * dt);
        } else if (Math.abs(inVertical) < 0.05) {
          state.velocity.y *= Math.exp(-1.4 * dt);
        }
      } else if (state.flightMode === 'acro' && !state.acroActive) {
        const lairVertDamp = Math.abs(inVertical) < 0.05 ? 2.6 : 1.35;
        state.velocity.y *= Math.exp(-lairVertDamp * dt);
      } else if (state.flightMode === 'acro') {
        state.velocity.y *= Math.exp(-0.04 * dt);
      }
    }

    if (onGround && !state.gearSpinOut) {
      const groundDrag = Math.exp(-4.8 * dt);
      state.velocity.x *= groundDrag;
      state.velocity.z *= groundDrag;
    }

    const feltUpAccel = rotorLiftMag + wingAccel;
    const rawG = onGround ? 1.0 : feltUpAccel / GRAVITY;
    state.gLoad = THREE.MathUtils.clamp(
      THREE.MathUtils.lerp(state.gLoad, rawG, 1 - Math.exp(-14 * dt)),
      -2.5,
      6.0
    );

    prevPos.copy(state.position);
    state.position.addScaledVector(state.velocity, dt);

    if (state.gearSpinOut) {
      spinOutSmokeTimer -= dt;
      if (spinOutSmokeTimer <= 0) {
        spinOutSmokeTimer = 0.08;
        damage.emitSmokeAt(state.position);
      }
      if (Math.sin(spinOutTimer * 26) > 0.35) {
        state.scrapeIntensity = Math.max(state.scrapeIntensity, 0.45);
        state.scrapePoint.copy(state.position);
      }
      damage.stepDetachedParts(dt, getGroundHeight, lair);
    }

    // Lair volcanic chimney wall collision, mesa rim plateau, & exterior cliff impact checks
    if (lair && lair.outerRadius > 0) {
      const dx = state.position.x - lair.centerX;
      const dz = state.position.z - lair.centerZ;
      const radialDist = Math.hypot(dx, dz);
      const gearClearance = state.gearDown ? gearDownClearance : gearUpClearance;
      const mesaTopFloor = lair.rimY + gearClearance;

      if (state.inLair) {
        if (state.position.y < lair.rimY + 1.2) {
          const maxR = Math.max(2.5, lair.getInnerRadius(state.position.y) - 5.0);
          if (radialDist > maxR && radialDist > 1e-4) {
            const nx = dx / radialDist;
            const nz = dz / radialDist;
            state.position.x = lair.centerX + nx * maxR;
            state.position.z = lair.centerZ + nz * maxR;
            const outwardVel = state.velocity.x * nx + state.velocity.z * nz;
            if (outwardVel >= 7.5 || state.gearSpinOut) {
              damage.triggerCrash('CAVERN ROCK IMPACT', -nx, 0.15, -nz, outwardVel);
            } else if (outwardVel > 0) {
              state.velocity.x -= 1.35 * outwardVel * nx;
              state.velocity.z -= 1.35 * outwardVel * nz;
              if (outwardVel > 3.2) {
                state.scrapeIntensity = Math.min(1, outwardVel / 7.5);
                state.scrapePoint.copy(state.position);
              }
            }
          }
        } else {
          state.hasExitedLair = true;
          state.inLair = state.position.y < lair.rimY + 6.0 && radialDist < 16;
        }
      } else if (
        radialDist < lair.outerRadius &&
        radialDist >= 13.5 &&
        prevPos.y >= lair.rimY + 0.35 &&
        state.position.y < mesaTopFloor
      ) {
        const downSpeed = -state.velocity.y;
        const horiz = Math.hypot(state.velocity.x, state.velocity.z);
        const gearReady = state.gearDown && state.gearProgress > 0.75;
        if (
          state.gearSpinOut ||
          (!gearReady && (downSpeed >= 3.0 || horiz >= 7.5)) ||
          downSpeed >= 8.5 ||
          horiz >= 16.0 ||
          localUp.y < 0.82
        ) {
          damage.triggerCrash('MESA RIM IMPACT', 0, 1, 0, Math.max(downSpeed, horiz, 14));
        } else {
          state.position.y = mesaTopFloor;
          if (downSpeed > 3.5) {
            state.velocity.y = downSpeed * 0.25;
            state.scrapeIntensity = Math.min(1, downSpeed / 8.5);
            state.scrapePoint.copy(state.position);
          } else if (state.velocity.y < 0) {
            state.velocity.y = 0;
          }
        }
      } else if (state.position.y < lair.rimY + 1.2 && radialDist < lair.outerRadius && radialDist > 1e-4) {
        const nx = dx / radialDist;
        const nz = dz / radialDist;
        state.position.x = lair.centerX + nx * lair.outerRadius;
        state.position.z = lair.centerZ + nz * lair.outerRadius;
        const inwardSpeed = -(state.velocity.x * nx + state.velocity.z * nz);
        if (inwardSpeed >= 7.5 || state.gearSpinOut) {
          damage.triggerCrash('MESA CLIFF IMPACT', nx, 0.15, nz, inwardSpeed);
        } else if (inwardSpeed > 0) {
          state.velocity.x += 1.35 * inwardSpeed * nx;
          state.velocity.z += 1.35 * inwardSpeed * nz;
          if (inwardSpeed > 3.2) {
            state.scrapeIntensity = Math.min(1, inwardSpeed / 7.5);
            state.scrapePoint.copy(state.position);
          }
        }
      } else if (state.position.y >= lair.rimY + 1.2) {
        state.inLair = state.position.y < lair.rimY + 6.0 && radialDist < 16;
      }
    }

    // Swept sub-step collision checks (world obstacles, water, airframe probes, terrain/slopes)
    const hasCollider = Boolean(world && typeof world.checkCollision === 'function');
    const hasWaterCheck = Boolean(world && typeof world.isWaterAt === 'function');
    const waterY = world && typeof world.waterLevel === 'number' ? world.waterLevel : 0;
    const fuselageClearance = state.gearDown ? gearDownClearance : gearUpClearance;

    targetPos.copy(state.position);
    const minStepY = Math.min(prevPos.y, targetPos.y);
    const highClearAir = !state.inLair && minStepY - 6.5 > MAX_TERRAIN_OBSTACLE_Y;

    let groundAtPos = 0;
    let groundComputedAtPos = false;
    let floorHeight = fuselageClearance;

    if (!highClearAir) {
      const stepDist = prevPos.distanceTo(targetPos);
      const subSteps = Math.min(10, Math.max(1, Math.ceil(stepDist / 2.0)));
      const checkAirframeProbes = !state.inLair && state.hasExitedLair;

      // Pre-rotate nose, tail, and 8-point rotor probe offsets once for this frame's orientation
      if (checkAirframeProbes) {
        rotatedNoseOffset.set(0, 0.15, -5.0).applyQuaternion(state.orientation);
        rotatedTailOffset.set(0, 0.95, 5.8).applyQuaternion(state.orientation);
        for (let i = 0; i < ROTOR_PROBE_COUNT; i++) {
          rotatedRotorOffsets[i]
            .set(
              ROTOR_PROBE_COS[i] * ROTOR_PROBE_RADIUS,
              rotorProbeHeight,
              ROTOR_PROBE_SIN[i] * ROTOR_PROBE_RADIUS
            )
            .applyQuaternion(state.orientation);
        }
      }

      for (let s = 1; s <= subSteps && !state.crashed; s++) {
        const t = s / subSteps;
        curPos.lerpVectors(prevPos, targetPos, t);

        // Broad-phase obstacle check (radius 6.2 covers nose, tail, and rotor ring)
        const nearWorldObstacle =
          !state.inLair &&
          hasCollider &&
          world.checkCollision(curPos.x, curPos.y, curPos.z, 6.2, hitScratch);

        // 1. Solid world obstacles (pine trees, cabin/chimney/dock, granite & sandstone boulders, outcrops)
        if (nearWorldObstacle) {
          if (world.checkCollision(curPos.x, curPos.y, curPos.z, 1.65, hitScratch)) {
            triggerWorldHit(hitScratch.reason, curPos);
            break;
          }
        }

        // 2. Water fuselage impact (helicopter cannot sit/land on deep water)
        if (hasWaterCheck && curPos.y <= waterY + 1.35 && world.isWaterAt(curPos.x, curPos.z)) {
          state.position.set(curPos.x, waterY + 1.2, curPos.z);
          damage.triggerCrash('WATER IMPACT', 0, 1, 0, Math.max(16, state.velocity.length()));
          break;
        }

        // 3. Nose, tail-rotor, and 8-point main-rotor ring probes against obstacles, water & terrain
        if (checkAirframeProbes) {
          // Nose probe
          tmpProbe.copy(curPos).add(rotatedNoseOffset);
          if (nearWorldObstacle && world.checkCollision(tmpProbe.x, tmpProbe.y, tmpProbe.z, 0.75, hitScratch)) {
            triggerWorldHit(hitScratch.reason, curPos);
            break;
          }
          if (hasWaterCheck && tmpProbe.y <= waterY && world.isWaterAt(tmpProbe.x, tmpProbe.z)) {
            state.position.copy(curPos);
            damage.triggerCrash('WATER IMPACT', 0, 1, 0, Math.max(16, state.velocity.length()));
            break;
          }
          if (tmpProbe.y < MAX_TERRAIN_OBSTACLE_Y && getGroundHeight(tmpProbe.x, tmpProbe.z) > tmpProbe.y) {
            triggerTerrainProbeStrike('NOSE TERRAIN IMPACT', tmpProbe.x, tmpProbe.z, getGroundHeight, curPos);
            break;
          }

          // Tail boom / tail rotor probe
          tmpProbe.copy(curPos).add(rotatedTailOffset);
          if (nearWorldObstacle && world.checkCollision(tmpProbe.x, tmpProbe.y, tmpProbe.z, 0.75, hitScratch)) {
            triggerWorldHit('TAIL ROTOR STRIKE', curPos);
            break;
          }
          if (hasWaterCheck && tmpProbe.y <= waterY && world.isWaterAt(tmpProbe.x, tmpProbe.z)) {
            state.position.copy(curPos);
            damage.triggerCrash('WATER IMPACT', 0, 1, 0, Math.max(16, state.velocity.length()));
            break;
          }
          if (tmpProbe.y < MAX_TERRAIN_OBSTACLE_Y && getGroundHeight(tmpProbe.x, tmpProbe.z) > tmpProbe.y) {
            triggerTerrainProbeStrike('TAIL ROTOR STRIKE', tmpProbe.x, tmpProbe.z, getGroundHeight, curPos);
            break;
          }

          // 8-point main rotor disc ring
          let rotorHit = false;
          for (let i = 0; i < ROTOR_PROBE_COUNT; i++) {
            tmpProbe.copy(curPos).add(rotatedRotorOffsets[i]);

            if (nearWorldObstacle && world.checkCollision(tmpProbe.x, tmpProbe.y, tmpProbe.z, 0.4, hitScratch)) {
              triggerWorldHit(`ROTOR STRIKE — ${hitScratch.reason.replace(' IMPACT', '')}`, curPos);
              rotorHit = true;
              break;
            }
            if (hasWaterCheck && tmpProbe.y <= waterY && world.isWaterAt(tmpProbe.x, tmpProbe.z)) {
              state.position.copy(curPos);
              damage.triggerCrash('WATER IMPACT', 0, 1, 0, Math.max(16, state.velocity.length()));
              rotorHit = true;
              break;
            }
            if (tmpProbe.y < MAX_TERRAIN_OBSTACLE_Y && getGroundHeight(tmpProbe.x, tmpProbe.z) > tmpProbe.y) {
              triggerTerrainProbeStrike(
                'ROTOR STRIKE — ROCK WALL',
                tmpProbe.x,
                tmpProbe.z,
                getGroundHeight,
                curPos
              );
              rotorHit = true;
              break;
            }
          }
          if (rotorHit) break;
        }

        // 4. Fuselage terrain / slope impact vs safe gear-down landing
        const groundAtSub = getGroundHeight(curPos.x, curPos.z);
        const subFloor = groundAtSub + fuselageClearance;
        if (s === subSteps) {
          groundAtPos = groundAtSub;
          groundComputedAtPos = true;
        }
        if (curPos.y < subFloor) {
          if (hasWaterCheck && world.isWaterAt(curPos.x, curPos.z)) {
            state.position.set(curPos.x, waterY + 1.2, curPos.z);
            damage.triggerCrash('WATER IMPACT', 0, 1, 0, Math.max(16, state.velocity.length()));
            break;
          }
          sampleGroundNormal(getGroundHeight, curPos.x, curPos.z, impactNormal);
          const normalImpact = -state.velocity.dot(impactNormal);
          const impactHorizSpeed = Math.hypot(state.velocity.x, state.velocity.z);
          const downSpeed = -state.velocity.y;
          const gearReady = state.gearDown && state.gearProgress > 0.75;
          const steepSlope = impactNormal.y < 0.88;

          if (state.gearSpinOut) {
            if (spinOutTimer >= 0.35) {
              state.position.copy(curPos);
              damage.triggerCrash(
                'GEAR-DOWN TURBO SPIN-OUT',
                impactNormal.x,
                impactNormal.y,
                impactNormal.z,
                Math.max(38, normalImpact, downSpeed, impactHorizSpeed)
              );
              break;
            } else {
              state.position.set(curPos.x, subFloor, curPos.z);
              state.velocity.y = Math.max(state.velocity.y, 4.0);
              groundAtPos = groundAtSub;
              groundComputedAtPos = true;
              floorHeight = subFloor;
              break;
            }
          } else if (steepSlope && (normalImpact >= 5.5 || impactHorizSpeed >= 11.0 || downSpeed >= 6.5)) {
            state.position.copy(curPos);
            damage.triggerCrash(
              'TERRAIN / CLIFF IMPACT',
              impactNormal.x,
              impactNormal.y,
              impactNormal.z,
              Math.max(normalImpact, downSpeed, impactHorizSpeed)
            );
            break;
          } else if (!gearReady && (normalImpact >= 3.0 || downSpeed >= 3.2 || impactHorizSpeed >= 7.5 || steepSlope)) {
            state.position.copy(curPos);
            damage.triggerCrash(
              'BELLY IMPACT — GEAR UP',
              impactNormal.x,
              impactNormal.y,
              impactNormal.z,
              Math.max(normalImpact, downSpeed, impactHorizSpeed)
            );
            break;
          } else if (
            downSpeed >= 8.5 ||
            normalImpact >= 9.0 ||
            impactHorizSpeed >= 16.0 ||
            localUp.y < 0.82
          ) {
            state.position.copy(curPos);
            damage.triggerCrash(
              localUp.y < -0.15 ? 'INVERTED GROUND IMPACT' : 'HARD GROUND IMPACT',
              impactNormal.x,
              impactNormal.y,
              impactNormal.z,
              Math.max(normalImpact, downSpeed, impactHorizSpeed)
            );
            break;
          } else {
            state.position.set(curPos.x, subFloor, curPos.z);
            groundAtPos = groundAtSub;
            groundComputedAtPos = true;
            floorHeight = subFloor;
            if (normalImpact > 3.5) {
              state.velocity.addScaledVector(impactNormal, 1.25 * normalImpact);
              state.scrapeIntensity = Math.min(1, normalImpact / 9);
              state.scrapePoint.copy(state.position);
            } else if (state.velocity.y < 0) {
              state.velocity.y = 0;
            }
            break;
          }
        }
      }
    }

    if (!groundComputedAtPos) {
      groundAtPos = getGroundHeight(state.position.x, state.position.z);
    }
    lastGroundY = groundAtPos;
    floorHeight = groundAtPos + fuselageClearance;

    if (state.gearSpinOut && !state.crashed && spinOutTimer >= 2.5) {
      damage.triggerCrash(
        'GEAR-DOWN TURBO SPIN-OUT',
        0,
        1,
        0,
        Math.max(46, state.velocity.length())
      );
    }

    if (state.crashed) {
      stepResult.animDirty = animDirty;
      stepResult.crashed = true;
      stepResult.groundY = groundAtPos;
      stepResult.accelFwd = lastAccelFwd;
      stepResult.flightTime = flightTime;
      return stepResult;
    }

    // Hard altitude ceiling: 89,000 ft pressurized (MAX_ALTITUDE_WORLD = 89000 / 12)
    if (state.position.y > MAX_ALTITUDE_WORLD) {
      state.position.y = MAX_ALTITUDE_WORLD;
      if (state.velocity.y > 0) {
        state.velocity.y = 0;
      }
    }

    const horizSpeed = Math.hypot(state.velocity.x, state.velocity.z);
    const onWater = !highClearAir && hasWaterCheck && world.isWaterAt(state.position.x, state.position.z);
    state.landed =
      !onWater &&
      state.position.y <= floorHeight + 0.15 &&
      state.gearDown &&
      state.gearProgress > 0.8 &&
      inVertical <= 0 &&
      !state.turbo &&
      horizSpeed < 14;

    if (state.landed && state.turboFuel < 1.0) {
      state.turboFuel = Math.min(1.0, state.turboFuel + TURBO_RESTOCK_RATE * dt);
      state.refueling = true;
    } else {
      state.refueling = false;
    }

    if (state.landed && state.hull < state.maxHull) {
      state.hull = Math.min(state.maxHull, state.hull + 18 * dt);
    }

    syncEulerTelemetry();
    state.speed = state.velocity.length();
    state.vsiMps = state.velocity.y;
    state.inGroundEffect = !state.landed && Math.max(0, state.position.y - groundAtPos) <= 12.0;

    stepResult.animDirty = animDirty;
    stepResult.crashed = false;
    stepResult.groundY = groundAtPos;
    stepResult.accelFwd = lastAccelFwd;
    stepResult.flightTime = flightTime;
    return stepResult;
  }

  return {
    basis,
    reset,
    step,
  };
}
