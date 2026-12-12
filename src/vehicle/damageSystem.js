import * as THREE from 'three';
import { AIRWOLF_MODEL_SPEC } from './airwolfModelSpec.js';
import { resolveNode } from './airwolfModelAdapter.js';

export const GEAR_STRUT_NAMES = new Set(AIRWOLF_MODEL_SPEC.damage.gearStrutNames);
export const BREAKABLE_SPECS = AIRWOLF_MODEL_SPEC.damage.breakableParts;

export function moveTowards(current, target, maxDelta) {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

export function sampleGroundNormal(getGroundHeight, x, z, outNormal) {
  const eps = 1.5;
  const hL = getGroundHeight(x - eps, z);
  const hR = getGroundHeight(x + eps, z);
  const hD = getGroundHeight(x, z - eps);
  const hU = getGroundHeight(x, z + eps);
  outNormal.set(-(hR - hL) / (2 * eps), 1, -(hU - hD) / (2 * eps)).normalize();
  return outNormal;
}

/**
 * Manages structural breakable parts, 6-DOF ragdoll crash physics,
 * gear-strut shearing, hull charring, and pooled wreck smoke emission.
 */
export function createDamageSystem({
  group,
  hullPivot,
  modelContainer,
  debrisGroup,
  state,
  rotorStrobe,
  tailRotorStrobe,
  fx,
  modelSpec = AIRWOLF_MODEL_SPEC,
}) {
  const damageCfg = modelSpec.damage || AIRWOLF_MODEL_SPEC.damage;
  const breakableSpecs = damageCfg.breakableParts || BREAKABLE_SPECS;
  const gearStrutNameSet = new Set([
    ...(damageCfg.gearStrutNames || []),
    ...(modelSpec.parts?.gearStruts || []),
  ]);
  const crashedFloorOffset = modelSpec.clearance?.crashed ?? 1.15;

  const breakableParts = [];
  const hullMaterialBackups = [];
  const smokePosPool = Array.from({ length: 12 }, () => new THREE.Vector3());

  const crashAngVel = new THREE.Vector3();
  const crashQuat = new THREE.Quaternion();
  const impactNormal = new THREE.Vector3();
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

  let mainRotorObj = null;
  let tailRotorObj = null;
  let mainRotorDetached = false;
  let tailRotorDetached = false;
  let gearStrutsDetached = false;
  let secondaryBroken = false;
  let bounceSfxCooldown = 0;
  let wreckSmokeTimer = 0;

  function integrateRagdollQuat(quat, angVel, dt) {
    const angSpeed = angVel.length();
    if (angSpeed > 1e-4) {
      tmpAxis.copy(angVel).divideScalar(angSpeed);
      deltaQuat.setFromAxisAngle(tmpAxis, angSpeed * dt);
      quat.premultiply(deltaQuat).normalize();
    }
  }

  function registerBreakableNode(obj, spec) {
    if (!obj || !obj.parent) return;

    tmpBox.setFromObject(obj);
    tmpBox.getCenter(tmpWorldCom);
    tmpBox.getSize(tmpSize);
    tmpInvWorld.copy(obj.matrixWorld).invert();
    const localCom = tmpWorldCom.clone().applyMatrix4(tmpInvWorld);
    const halfExtent = Math.max(tmpSize.x, tmpSize.y, tmpSize.z) * 0.42;
    const radius = Math.max(
      0.28,
      Math.min(1.8, Number.isFinite(halfExtent) ? halfExtent : 0.6)
    );

    const pivot = new THREE.Group();
    pivot.visible = false;
    debrisGroup.add(pivot);

    breakableParts.push({
      name: spec.name || obj.name,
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
      tier: spec.tier ?? 0,
      restitution: spec.restitution ?? 0.38,
      smokes: Boolean(spec.smokes),
      blastScale: spec.blastScale ?? 1.2,
      smokeTimer: Math.random() * 0.25,
    });
  }

  /**
   * Registers hull materials and all breakable sub-assemblies defined in `modelSpec`.
   * Searches `modelContainer` (not only `model`) so reparented nodes like
   * `Airwolf_Main_Rotor_Blades` under `rotorMastPivot` are properly registered.
   */
  function registerModel(model, { mainRotor, tailRotor, canopyGlazing = null, canopyMeshes = null }) {
    mainRotorObj = mainRotor;
    tailRotorObj = tailRotor;

    const canopySet = new Set();
    const canopyRoots = canopyMeshes && canopyMeshes.length > 0
      ? canopyMeshes
      : canopyGlazing
        ? [canopyGlazing]
        : [];
    for (let i = 0; i < canopyRoots.length; i++) {
      canopyRoots[i].traverse((node) => canopySet.add(node));
    }

    hullMaterialBackups.length = 0;
    const seenMats = new Set();
    model.traverse((child) => {
      if (!child.isMesh || !child.material) return;
      child.castShadow = true;
      child.receiveShadow = true;
      if (canopySet.has(child)) return;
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

    for (let i = 0; i < breakableParts.length; i++) {
      debrisGroup.remove(breakableParts[i].pivot);
    }
    breakableParts.length = 0;

    group.updateMatrixWorld(true);
    const registeredNodes = new Set();

    for (let i = 0; i < breakableSpecs.length; i++) {
      const spec = breakableSpecs[i];
      const candidates = spec.aliases ? [spec.name, ...spec.aliases] : [spec.name];
      // Search full modelContainer so reparented main rotor blades are found
      const obj = resolveNode(modelContainer, candidates);
      if (!obj || !obj.parent || registeredNodes.has(obj)) continue;
      registeredNodes.add(obj);
      registerBreakableNode(obj, spec);
    }

    // Graceful fallback if a replacement Blender model uses brand-new mesh names
    const autoFallback = damageCfg.autoFallback;
    if (breakableParts.length === 0 && autoFallback?.enabled) {
      const excludePatterns = autoFallback.excludePatterns || [];
      const candidates = [...model.children];
      if (mainRotorObj && !candidates.includes(mainRotorObj)) {
        candidates.push(mainRotorObj);
      }
      for (let i = 0; i < candidates.length; i++) {
        const obj = candidates[i];
        if (!obj || !obj.parent || registeredNodes.has(obj)) continue;
        const name = obj.name || '';
        if (excludePatterns.some((pat) => name.includes(pat))) continue;
        const hasMesh = obj.isMesh || obj.children.some((c) => c.isMesh);
        if (!hasMesh) continue;
        registeredNodes.add(obj);
        registerBreakableNode(obj, {
          name,
          tier: obj === mainRotorObj || obj === tailRotorObj ? 0 : 1,
          restitution: 0.38,
          smokes: obj === mainRotorObj,
          blastScale: 1.2,
        });
      }
    }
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
      rotorStrobe.setDetached(true);
    } else if (part.obj === tailRotorObj) {
      tailRotorDetached = true;
      tailRotorStrobe.setDetached(true);
    }

    tmpOutDir.subVectors(tmpWorldCom, state.position);
    if (tmpOutDir.lengthSq() < 1e-4) {
      const a = Math.random() * Math.PI * 2;
      tmpOutDir.set(Math.cos(a), 0.35, Math.sin(a));
    } else {
      tmpOutDir.normalize();
    }

    const inherit = 0.65 + Math.random() * 0.3;
    const radialBurst =
      (5.0 + Math.random() * 9.0 + Math.min(8, impactSpeed * 0.16)) * part.blastScale;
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
    gearStrutsDetached = true;
    debrisGroup.visible = true;
    group.updateMatrixWorld(true);
    const speed = Math.max(38, state.velocity.length());
    for (let i = 0; i < breakableParts.length; i++) {
      const part = breakableParts[i];
      if (!part.detached && gearStrutNameSet.has(part.obj.name)) {
        detachPart(part, 0, -0.4, 0, speed, state.velocity);
      }
    }
  }

  function emitSmokeAt(pos) {
    const idx = state.smokeBurstPositions.length;
    if (idx < smokePosPool.length) {
      smokePosPool[idx].copy(pos);
      state.smokeBurstPositions.push(smokePosPool[idx]);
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
    wreckSmokeTimer = 0;
    state.engineRunning = false;
    state.turbo = false;
    state.slasActive = false;
    state.turboBlockedByGear = false;
    state.gearSpinOut = false;
    state.landed = false;
    state.refueling = false;
    bounceSfxCooldown = 0;

    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    crashQuat.copy(state.orientation);
    hullPivot.quaternion.copy(crashQuat);
    fx.resetWingTrails();

    const nLen = Math.hypot(normalX, normalY, normalZ) || 1;
    const ux = normalX / nLen;
    const uy = normalY / nLen;
    const uz = normalZ / nLen;

    const preCrashSpeed = state.crashSpeedMps;
    tmpTanVel.copy(state.velocity);

    debrisGroup.visible = true;
    fx.hideGroundEffects();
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

    state.velocity.y = Math.min(
      18,
      Math.max(state.velocity.y, 4.5 + Math.min(8, impactSpeed * 0.2))
    );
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
    fx.setAfterburnersVisible(false);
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

  function stepDetachedParts(dt, getGroundHeight, lair) {
    const airDrag = Math.exp(-0.16 * dt);
    const lcx = lair?.centerX ?? 0;
    const lcz = lair?.centerZ ?? 0;

    for (let i = 0; i < breakableParts.length; i++) {
      const part = breakableParts[i];
      if (!part.detached) continue;

      part.velocity.y -= 26 * dt;
      part.velocity.multiplyScalar(airDrag);
      part.pivot.position.addScaledVector(part.velocity, dt);
      integrateRagdollQuat(part.pivot.quaternion, part.angVel, dt);

      if (lair && lair.outerRadius > 0 && part.pivot.position.y < lair.rimY + 1.2) {
        const dx = part.pivot.position.x - lcx;
        const dz = part.pivot.position.z - lcz;
        const pr = Math.hypot(dx, dz);
        if (state.inLair) {
          const maxR = Math.max(2.5, lair.getInnerRadius(part.pivot.position.y) - part.radius);
          if (pr > maxR && pr > 1e-4) {
            const nx = dx / pr;
            const nz = dz / pr;
            part.pivot.position.x = lcx + nx * maxR;
            part.pivot.position.z = lcz + nz * maxR;
            const outV = part.velocity.x * nx + part.velocity.z * nz;
            if (outV > 0) {
              part.velocity.x -= 1.42 * outV * nx;
              part.velocity.z -= 1.42 * outV * nz;
            }
          }
        } else if (pr < lair.outerRadius - part.radius && pr > 1e-4) {
          const nx = dx / pr;
          const nz = dz / pr;
          part.pivot.position.x = lcx + nx * lair.outerRadius;
          part.pivot.position.z = lcz + nz * lair.outerRadius;
          const inV = part.velocity.x * nx + part.velocity.z * nz;
          if (inV < 0) {
            part.velocity.x -= 1.42 * inV * nx;
            part.velocity.z -= 1.42 * inV * nz;
          }
        }
      }

      const partFloorY =
        getGroundHeight(part.pivot.position.x, part.pivot.position.z) + part.radius;
      if (part.pivot.position.y < partFloorY) {
        part.pivot.position.y = partFloorY;
        sampleGroundNormal(
          getGroundHeight,
          part.pivot.position.x,
          part.pivot.position.z,
          impactNormal
        );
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
          part.velocity.x += impactNormal.x * (1 - impactNormal.y) * 14 * dt;
          part.velocity.z += impactNormal.z * (1 - impactNormal.y) * 14 * dt;
          const groundDrag = Math.exp(-2.6 * dt);
          part.velocity.x *= groundDrag;
          part.velocity.z *= groundDrag;

          tmpTorque.crossVectors(impactNormal, part.velocity);
          part.angVel.lerp(
            tmpTorque.multiplyScalar(1 / Math.max(0.35, part.radius)),
            1 - Math.exp(-3.5 * dt)
          );
          part.angVel.multiplyScalar(Math.exp(-3.4 * dt));
        }
      }

      if (part.smokes) {
        part.smokeTimer -= dt;
        if (part.smokeTimer <= 0) {
          part.smokeTimer = 0.24 + Math.random() * 0.14;
          emitSmokeAt(part.pivot.position);
        }
      }
    }
  }

  function stepCrashedPhysics(dt, getGroundHeight, lair) {
    bounceSfxCooldown = Math.max(0, bounceSfxCooldown - dt);
    state.smokeBurstPositions.length = 0;

    state.rotorRpm = moveTowards(state.rotorRpm, 0, 420 * dt);
    rotorStrobe.hideBlurDisc();
    if (!mainRotorDetached) {
      rotorStrobe.update(dt, state.rotorRpm);
    }
    if (!tailRotorDetached) {
      tailRotorStrobe.update(dt, state.rotorRpm);
    }

    state.velocity.y -= 26 * dt;
    state.position.addScaledVector(state.velocity, dt);
    integrateRagdollQuat(crashQuat, crashAngVel, dt);

    if (lair && lair.outerRadius > 0 && state.position.y < lair.rimY + 1.2) {
      const lcx = lair.centerX ?? 0;
      const lcz = lair.centerZ ?? 0;
      const dx = state.position.x - lcx;
      const dz = state.position.z - lcz;
      const radialDist = Math.hypot(dx, dz);
      if (state.inLair) {
        const maxR = Math.max(2.5, lair.getInnerRadius(state.position.y) - 4.2);
        if (radialDist > maxR && radialDist > 1e-4) {
          const nx = dx / radialDist;
          const nz = dz / radialDist;
          state.position.x = lcx + nx * maxR;
          state.position.z = lcz + nz * maxR;
          const outwardVel = state.velocity.x * nx + state.velocity.z * nz;
          if (outwardVel > 0) {
            state.velocity.x -= 1.3 * outwardVel * nx;
            state.velocity.z -= 1.3 * outwardVel * nz;
          }
        }
      } else if (radialDist < lair.outerRadius && radialDist > 1e-4) {
        const nx = dx / radialDist;
        const nz = dz / radialDist;
        state.position.x = lcx + nx * lair.outerRadius;
        state.position.z = lcz + nz * lair.outerRadius;
        const inwardVel = state.velocity.x * nx + state.velocity.z * nz;
        if (inwardVel < 0) {
          state.velocity.x -= 1.3 * inwardVel * nx;
          state.velocity.z -= 1.3 * inwardVel * nz;
        }
      }
    }

    const crashFloorY = getGroundHeight(state.position.x, state.position.z) + crashedFloorOffset;
    if (state.position.y < crashFloorY) {
      state.position.y = crashFloorY;
      sampleGroundNormal(getGroundHeight, state.position.x, state.position.z, impactNormal);
      const vn = -state.velocity.dot(impactNormal);
      if (vn > 3.5) {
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
          detachByMaxTier(
            1,
            impactNormal.x,
            impactNormal.y,
            impactNormal.z,
            Math.max(18, vn),
            state.velocity
          );
          state.secondaryBlast = true;
        }
      } else {
        if (vn > 0) {
          state.velocity.addScaledVector(impactNormal, vn);
        }
        const slideFriction = Math.exp(-3.4 * dt);
        state.velocity.x *= slideFriction;
        state.velocity.z *= slideFriction;
        crashAngVel.multiplyScalar(Math.exp(-4.8 * dt));
      }
    }

    // Periodic fuselage wreck smoke managed internally (no external mutation of state)
    wreckSmokeTimer -= dt;
    if (wreckSmokeTimer <= 0) {
      wreckSmokeTimer = 0.18;
      emitSmokeAt(state.position);
    }

    group.position.copy(state.position);
    group.rotation.set(0, 0, 0);
    hullPivot.quaternion.copy(crashQuat);
    state.speed = state.velocity.length();
    state.vsiMps = state.velocity.y;
    state.gLoad = 0;
    state.inGroundEffect = false;
    state.acroActive = false;

    stepDetachedParts(dt, getGroundHeight, lair);
  }

  function reset() {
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
    gearStrutsDetached = false;
    secondaryBroken = false;
    bounceSfxCooldown = 0;
    wreckSmokeTimer = 0;
    crashAngVel.set(0, 0, 0);
    crashQuat.identity();

    rotorStrobe.setDetached(false);
    tailRotorStrobe.setDetached(false);

    for (let i = 0; i < hullMaterialBackups.length; i++) {
      const b = hullMaterialBackups[i];
      b.mat.color.copy(b.color);
      b.mat.roughness = b.roughness;
    }
  }

  return {
    registerModel,
    detachGearStruts,
    triggerCrash,
    applyDamage,
    stepDetachedParts,
    stepCrashedPhysics,
    emitSmokeAt,
    reset,
    tickCooldown(dt) {
      bounceSfxCooldown = Math.max(0, bounceSfxCooldown - dt);
    },
    isMainRotorDetached: () => mainRotorDetached,
    isTailRotorDetached: () => tailRotorDetached,
    areGearStrutsDetached: () => gearStrutsDetached,
  };
}
