import * as THREE from 'three';
import { createCombatVfx } from '../combat/vfx.js';
import { createWeaponSystem } from '../combat/weapons.js';
import { FEET_PER_WORLD_UNIT } from '../core/constants.js';
import { CHIPS_PER_TRUCK, LEVEL1_CONVOYS, createConvoySystem } from './entities/armyTruck.js';
import { createLandRoverEnemy } from './entities/landRover.js';
import { createSpyBalloon } from './entities/spyBalloon.js';
import { getMissionConfig } from './levels/index.js';

function clampShakeFromDist(dist) {
  return Math.max(0.08, Math.min(0.45, (1 - dist / 450) * 0.45));
}

/**
 * Orchestrates Airwolf missions, combat VFX, player/enemy weapons,
 * objective stages, target damage resolution, and HUD/radar telemetry projection.
 */
export function createMissionManager(scene, getGroundHeight, audio) {
  const missionRoot = new THREE.Group();
  scene.add(missionRoot);

  const onExplosionAudio = (dist) => {
    if (audio && typeof audio.playExplosion === 'function') {
      audio.playExplosion(dist);
    }
  };

  const vfx = createCombatVfx(scene, getGroundHeight, onExplosionAudio);
  const weapons = createWeaponSystem({ scene, getGroundHeight, vfx, audio });
  const convoySystem = createConvoySystem(missionRoot, getGroundHeight, vfx, weapons);
  const landRover = createLandRoverEnemy(missionRoot, getGroundHeight);
  const spyBalloon = createSpyBalloon(missionRoot, getGroundHeight);

  const landRoverTargets = [landRover.state];
  const spyBalloonTargets = [spyBalloon.state];

  let missionMode = 'level1';
  let missionConfig = getMissionConfig('level1');
  let stage = 1;
  let convoyActive = false;

  const state = {
    mode: 'level1',
    stage: 1,
    levelTitle: "MISSION 01 // JENSEN'S MISTAKE",
    missionTitle: "JENSEN'S MISTAKE",
    targetLabel: 'TRUCKS',
    totalTargets: convoySystem.trucks.length,
    remainingTargets: convoySystem.trucks.length,
    destroyedTargets: 0,
    chipsVaporized: 0,
    elapsedTime: 0,
    complete: false,
    hitMarkerTimer: 0,
    killMessage: missionConfig.lairPrompt,
    killMessageTimer: 8.0,
    cameraShake: 0,
  };

  function getActiveTargets() {
    if (missionMode === 'freeflight') return [];
    if (missionMode === 'level2') return landRoverTargets;
    if (missionMode === 'skydrifter') {
      return stage === 1 ? spyBalloonTargets : convoySystem.recoveryTrucks;
    }
    return convoySystem.trucks;
  }

  function resolveTargetLabel() {
    if (missionConfig.targetLabelByStage) {
      return missionConfig.targetLabelByStage[stage] || 'TARGETS';
    }
    return missionConfig.targetLabel || 'TARGETS';
  }

  function handleTargetDamage(target, amount, playerPos) {
    if (target.destroyed) return;
    target.hp = Math.max(0, target.hp - amount);
    state.hitMarkerTimer = 0.16;

    if (target.kind === 'balloon') {
      if (target.hp <= 0) {
        spyBalloon.markDestroyed();
        vfx.spawnBalloonExplosion(target.position);
        const dist = playerPos ? playerPos.distanceTo(target.position) : 80;
        onExplosionAudio(dist);
        state.cameraShake = Math.max(state.cameraShake, clampShakeFromDist(dist * 0.5));
        weapons.clearLock();

        stage = 2;
        state.stage = 2;
        state.targetLabel = resolveTargetLabel();
        state.totalTargets = convoySystem.recoveryTrucks.length;
        state.remainingTargets = convoySystem.recoveryTrucks.length;
        state.destroyedTargets = 0;
        convoySystem.setupRecoveryConvoy();
        state.killMessage = 'BALLOON DOWN! DIVE & INTERCEPT 4-TRUCK RECOVERY CONVOY (F + SHIFT)';
        state.killMessageTimer = 7.5;
      }
      return;
    }

    if (target.kind === 'landrover') {
      if (target.hp <= 0) {
        landRover.markDestroyed();
        vfx.spawnTruckExplosion(target.position, false);
        const dist = playerPos ? playerPos.distanceTo(target.position) : 60;
        onExplosionAudio(dist);
        state.destroyedTargets = 1;
        state.remainingTargets = 0;
        state.cameraShake = Math.max(state.cameraShake, clampShakeFromDist(dist));
        if (!state.complete) {
          state.complete = true;
          state.killMessage = 'LAND ROVER 101 FC DESTROYED · DESERT INTERCEPT COMPLETE';
          state.killMessageTimer = 5.0;
          if (audio && typeof audio.playMissionComplete === 'function') {
            audio.playMissionComplete();
          }
        }
      }
      return;
    }

    // Army truck / AA escort
    convoySystem.alertConvoy(target.convoyId);
    if (target.hp <= 0) {
      convoySystem.markTruckDestroyed(target);
      vfx.spawnTruckExplosion(target.position, target.isAA);
      const dist = playerPos ? playerPos.distanceTo(target.position) : 60;
      onExplosionAudio(dist);

      state.destroyedTargets += 1;
      const expectedTotal =
        missionMode === 'skydrifter'
          ? convoySystem.recoveryTrucks.length
          : convoySystem.trucks.length;
      state.remainingTargets = Math.max(0, expectedTotal - state.destroyedTargets);

      if (missionMode === 'level1') {
        const destroyedHaulers = convoySystem.trucks.reduce(
          (acc, t) => acc + (t.destroyed && !t.isAA ? 1 : 0),
          0
        );
        state.chipsVaporized = destroyedHaulers * CHIPS_PER_TRUCK;
      }

      state.cameraShake = Math.max(state.cameraShake, clampShakeFromDist(dist));

      if (state.remainingTargets === 0 && !state.complete) {
        state.complete = true;
        state.killMessage =
          missionMode === 'skydrifter'
            ? 'SPY BALLOON & RECOVERY CONVOY ELIMINATED · SKY DRIFTER COMPLETE'
            : 'CONVOY ELIMINATED · 32,000 ILLEGAL GPUS VAPORIZED';
        state.killMessageTimer = 5.0;
        if (audio && typeof audio.playMissionComplete === 'function') {
          audio.playMissionComplete();
        }
      } else {
        const prefix = target.isAA
          ? 'AA ESCORT DESTROYED'
          : missionMode === 'skydrifter'
            ? 'RECOVERY TRUCK DESTROYED'
            : `${target.convoyId} TRUCK VAPORIZED`;
        state.killMessage = `${prefix} · ${state.remainingTargets} REMAINING`;
        state.killMessageTimer = 2.6;
      }
    }
  }

  const _splashTarget = new THREE.Vector3();
  function applySplashDamage(center, radius, maxDamage, playerPos, directTarget = null) {
    if (missionMode === 'freeflight') return;
    const targets = getActiveTargets();
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (target.destroyed || target === directTarget) continue;
      const yOff = target.targetYOffset || 2.0;
      _splashTarget.set(target.position.x, target.position.y + yOff, target.position.z);
      const dist = center.distanceTo(_splashTarget);
      const effRadius = target.hitRadius ? radius + target.hitRadius * 0.6 : radius;
      if (dist <= effRadius) {
        const dmg = maxDamage * (1 - dist / effRadius);
        handleTargetDamage(target, dmg, playerPos);
      }
    }
  }

  function fireCannon(leftPos, rightPos, aimPoint) {
    return weapons.fireCannon(leftPos, rightPos, aimPoint, () => {
      state.killMessage = '30MM CHAIN GUNS OVERHEATED — COOLING DOWN';
      state.killMessageTimer = Math.max(state.killMessageTimer, 1.5);
    });
  }

  function fireMissile(ventralPos, aimPoint, lockedTarget, forwardDir) {
    const res = weapons.fireMissile(ventralPos, aimPoint, lockedTarget, forwardDir);
    if (res.shake > 0) {
      state.cameraShake = Math.max(state.cameraShake, res.shake);
    }
    return res.fired;
  }

  function update(dt, heliState, camera, onPlayerHit = null, getMuzzlesFn = null) {
    const clampedDt = Math.min(dt || 0, 0.05);
    const elapsed = state.elapsedTime;

    if (!state.complete) {
      state.elapsedTime += clampedDt;
    }
    if (state.hitMarkerTimer > 0) {
      state.hitMarkerTimer = Math.max(0, state.hitMarkerTimer - clampedDt);
    }
    if (state.killMessageTimer > 0) {
      state.killMessageTimer = Math.max(0, state.killMessageTimer - clampedDt);
    }
    if (state.cameraShake > 0) {
      state.cameraShake = Math.max(0, state.cameraShake - clampedDt * 1.1);
    }

    const playerPos = heliState.position;

    if (!convoyActive) {
      if (heliState.hasExitedLair) {
        convoyActive = true;
        if (!state.complete) {
          state.killMessage = missionConfig.emergePrompt;
          state.killMessageTimer = 6.5;
        }
      } else {
        state.killMessage = missionConfig.lairPrompt;
        state.killMessageTimer = Math.max(state.killMessageTimer, 1.0);
      }
    }

    // Update active mission entities
    if (missionMode === 'skydrifter') {
      spyBalloon.update(clampedDt);
      const sb = spyBalloon.state;
      if (sb.falling || sb.crashedOnGround) {
        sb.smokeTimer -= clampedDt;
        if (sb.smokeTimer <= 0) {
          sb.smokeTimer = sb.falling ? 0.08 : 0.28;
          vfx.spawnSmoke(
            sb.position.x + (Math.random() - 0.5) * 1.6,
            sb.position.y + 1.5,
            sb.position.z + (Math.random() - 0.5) * 1.6,
            sb.falling ? 2.4 : 2.0,
            true,
            sb.falling ? 2.8 : 3.8,
            sb.falling ? 1.2 : 3.2,
            true
          );
        }
      }
    }

    if (missionMode === 'level2') {
      landRover.update(clampedDt);
      const lr = landRover.state;
      const rdx = lr.position.x - playerPos.x;
      const rdz = lr.position.z - playerPos.z;
      const dSq = rdx * rdx + rdz * rdz;
      if (lr.destroyed) {
        if (dSq < 902500) {
          lr.smokeTimer -= clampedDt;
          if (lr.smokeTimer <= 0) {
            lr.smokeTimer = 0.28 + Math.random() * 0.2;
            vfx.spawnSmoke(
              lr.position.x + (Math.random() - 0.5) * 1.2,
              lr.position.y + 1.8,
              lr.position.z + (Math.random() - 0.5) * 1.2,
              1.35,
              true,
              3.2,
              2.5,
              true
            );
          }
        }
      } else if (dSq < 360000) {
        lr.dustTimer -= clampedDt;
        if (lr.dustTimer <= 0) {
          lr.dustTimer = 0.26 + Math.random() * 0.14;
          vfx.spawnSmoke(
            lr.position.x + (Math.random() - 0.5) * 1.2,
            lr.position.y + 0.35,
            lr.position.z + (Math.random() - 0.5) * 1.2,
            0.75,
            false,
            1.6,
            0.55,
            false
          );
        }
      }
    }

    if (convoyActive && missionMode === 'level1') {
      convoySystem.update(
        clampedDt,
        elapsed,
        convoySystem.trucks,
        LEVEL1_CONVOYS.map((c) => c.id),
        heliState
      );
    } else if (convoyActive && missionMode === 'skydrifter' && stage === 2) {
      convoySystem.update(clampedDt, elapsed, convoySystem.recoveryTrucks, ['RECOVERY'], heliState);
    }

    const targets = getActiveTargets();
    weapons.update(clampedDt, {
      heliState,
      camera,
      targets,
      combatActive: convoyActive && missionMode !== 'freeflight',
      onTargetHit: handleTargetDamage,
      onSplashDamage: applySplashDamage,
      onPlayerHit,
      getMuzzlesFn,
    });

    vfx.update(clampedDt, playerPos);
  }

  // Pooled HUD projection & radar contact buffers
  const EMPTY_CONTACTS = [];
  const EMPTY_MARKERS = [];
  const hudMarkers = [];
  const markerPool = Array.from({ length: 12 }, () => ({
    id: 0,
    sx: 0,
    sy: 0,
    onScreen: false,
    edgeAngle: 0,
    distMeters: 0,
    hpRatio: 1,
    isLocked: false,
    isAA: false,
    label: '',
  }));
  const radarContacts = Array.from({ length: 12 }, () => ({
    x: 0,
    z: 0,
    destroyed: false,
    isLocked: false,
    isAA: false,
  }));
  const activeRadarContacts = [];
  const nearestOffscreenByGroup = new Map();
  const _camForward = new THREE.Vector3();
  const _tmpTarget = new THREE.Vector3();
  const _tmpDir = new THREE.Vector3();
  const _projVec = new THREE.Vector3();

  const hudStateResult = {
    mode: state.mode,
    stage: state.stage,
    levelTitle: state.levelTitle,
    missionTitle: state.missionTitle,
    targetLabel: state.targetLabel,
    totalTargets: state.totalTargets,
    remainingTargets: state.remainingTargets,
    destroyedTargets: 0,
    chipsVaporized: 0,
    elapsedTime: 0,
    complete: false,
    hitMarkerTimer: 0,
    killMessage: '',
    killMessageTimer: 0,
    cameraShake: 0,
    gunHeat: 0,
    gunOverheated: false,
    lockProgress: 0,
    locked: false,
    markers: hudMarkers,
  };

  function getHudState(camera, width, height) {
    hudStateResult.mode = missionMode;
    hudStateResult.stage = state.stage;
    hudStateResult.levelTitle = state.levelTitle;
    hudStateResult.missionTitle = state.missionTitle;
    hudStateResult.targetLabel = state.targetLabel;
    hudStateResult.totalTargets = state.totalTargets;
    hudStateResult.remainingTargets = state.remainingTargets;
    hudStateResult.destroyedTargets = state.destroyedTargets;
    hudStateResult.chipsVaporized = state.chipsVaporized;
    hudStateResult.elapsedTime = state.elapsedTime;
    hudStateResult.complete = state.complete;
    hudStateResult.hitMarkerTimer = state.hitMarkerTimer;
    hudStateResult.killMessage = state.killMessage;
    hudStateResult.killMessageTimer = state.killMessageTimer;
    hudStateResult.cameraShake = state.cameraShake;
    hudStateResult.gunHeat = weapons.getGunHeat();
    hudStateResult.gunOverheated = weapons.isGunOverheated();
    hudStateResult.lockProgress = weapons.getLockProgress();

    if (!convoyActive || missionMode === 'freeflight') {
      hudStateResult.locked = false;
      hudStateResult.markers = EMPTY_MARKERS;
      return hudStateResult;
    }

    const lockedTarget = weapons.getLockedTarget();
    const lockingTarget = weapons.getLockingTarget();
    if (lockedTarget && lockedTarget.destroyed) {
      weapons.clearLock();
    }

    camera.getWorldDirection(_camForward);

    let markerCount = 0;
    const padX = 36;
    const padY = 44;
    for (const entry of nearestOffscreenByGroup.values()) {
      entry.active = false;
    }

    const activeTargets = getActiveTargets();
    const maxOnScreenDist = missionMode === 'skydrifter' ? 12000 : 900;

    for (let i = 0; i < activeTargets.length; i++) {
      const target = activeTargets[i];
      if (target.destroyed) continue;
      const yOff = target.targetYOffset || 2.5;
      _tmpTarget.set(target.position.x, target.position.y + yOff, target.position.z);
      const dist = camera.position.distanceTo(_tmpTarget);

      _tmpDir.copy(_tmpTarget).sub(camera.position).normalize();
      const inFront = _tmpDir.dot(_camForward) > 0;

      _projVec.copy(_tmpTarget).project(camera);
      let sx = (_projVec.x * 0.5 + 0.5) * width;
      let sy = (-_projVec.y * 0.5 + 0.5) * height;
      if (!inFront) {
        sx = width - sx;
        sy = height - sy;
      }

      const onScreen =
        inFront && sx >= padX && sx <= width - padX && sy >= padY && sy <= height - padY;

      if (!onScreen) {
        const key = target.convoyId || 'TARGET';
        let bestOff = nearestOffscreenByGroup.get(key);
        if (!bestOff) {
          bestOff = { active: false, target: null, sx: 0, sy: 0, dist: 0, key };
          nearestOffscreenByGroup.set(key, bestOff);
        }
        if (!bestOff.active || dist < bestOff.dist) {
          bestOff.active = true;
          bestOff.target = target;
          bestOff.sx = sx;
          bestOff.sy = sy;
          bestOff.dist = dist;
        }
        continue;
      }

      if (dist > maxOnScreenDist && target !== lockedTarget && target !== lockingTarget) {
        continue;
      }
      if (markerCount >= markerPool.length) break;

      const isLocked = target === lockedTarget;
      const isLocking = !isLocked && target === lockingTarget && hudStateResult.lockProgress > 0.05;
      const distM = Math.round(dist);
      const m = markerPool[markerCount];
      m.id = target.id;
      m.sx = sx;
      m.sy = sy;
      m.onScreen = true;
      m.edgeAngle = 0;
      m.distMeters = distM;
      m.hpRatio = target.hp / target.maxHp;
      m.isLocked = isLocked;
      m.isAA = Boolean(target.isAA);
      m.label = isLocked
        ? `LOCK ${distM}M`
        : isLocking
          ? `LCK ${Math.round(hudStateResult.lockProgress * 100)}%`
          : target.isBalloon
            ? `BALLOON ${Math.round((target.position.y * FEET_PER_WORLD_UNIT) / 1000)}K FT · ${distM}M`
            : target.kind === 'landrover'
              ? `101FC ${distM}M`
              : target.isAA
                ? `AA ${distM}M`
                : `${distM}M`;
      hudMarkers[markerCount] = m;
      markerCount++;
    }

    const cx = width * 0.5;
    const cy = height * 0.5;
    const maxDx = cx - padX;
    const maxDy = cy - padY;
    const maxOffscreenDist = missionMode === 'skydrifter' ? 12000 : 1150;

    for (const entry of nearestOffscreenByGroup.values()) {
      if (!entry.active || entry.dist > maxOffscreenDist) continue;
      if (markerCount >= markerPool.length) break;
      const dx = entry.sx - cx;
      const dy = entry.sy - cy;
      const edgeAngle = Math.atan2(dy, dx);
      const scale = Math.max(Math.abs(dx) / maxDx, Math.abs(dy) / maxDy, 1e-4);
      const distM = Math.round(entry.dist);
      const m = markerPool[markerCount];
      m.id = entry.target.id;
      m.sx = cx + dx / scale;
      m.sy = cy + dy / scale;
      m.onScreen = false;
      m.edgeAngle = edgeAngle;
      m.distMeters = distM;
      m.hpRatio = entry.target.hp / entry.target.maxHp;
      m.isLocked = false;
      m.isAA = Boolean(entry.target.isAA);
      m.label =
        entry.key === 'RECON'
          ? `101FC ${distM}M`
          : entry.key === 'BALLOON'
            ? `BALLOON 93.5K FT · ${distM}M`
            : `${entry.key} ${distM}M`;
      hudMarkers[markerCount] = m;
      markerCount++;
    }

    hudMarkers.length = markerCount;
    hudStateResult.locked = Boolean(weapons.getLockedTarget());
    hudStateResult.markers = hudMarkers;
    return hudStateResult;
  }

  function getRadarContacts() {
    if (!convoyActive || missionMode === 'freeflight') {
      return EMPTY_CONTACTS;
    }
    const targets = getActiveTargets();
    const lockedTarget = weapons.getLockedTarget();
    const count = Math.min(targets.length, radarContacts.length);
    for (let i = 0; i < count; i++) {
      const target = targets[i];
      const entry = radarContacts[i];
      entry.x = target.position.x;
      entry.z = target.position.z;
      entry.destroyed = target.destroyed;
      entry.isLocked = target === lockedTarget;
      entry.isAA = Boolean(target.isAA);
      activeRadarContacts[i] = entry;
    }
    activeRadarContacts.length = count;
    return activeRadarContacts;
  }

  function reset(mode = missionMode) {
    missionConfig = getMissionConfig(mode);
    missionMode = missionConfig.mode;
    stage = 1;
    convoyActive = false;

    vfx.reset();
    weapons.reset();
    hudMarkers.length = 0;

    state.mode = missionMode;
    state.stage = 1;
    state.levelTitle = `${missionConfig.code} // ${missionConfig.title}`;
    state.missionTitle = missionConfig.title;
    state.targetLabel = resolveTargetLabel();
    state.destroyedTargets = 0;
    state.chipsVaporized = 0;
    state.elapsedTime = 0;
    state.complete = false;
    state.hitMarkerTimer = 0;
    state.cameraShake = 0;
    state.killMessage = missionConfig.lairPrompt;
    state.killMessageTimer = missionMode === 'freeflight' ? 6.5 : 8.0;

    convoySystem.hideAll();
    landRover.setVisible(false);
    spyBalloon.setVisible(false);

    if (missionMode === 'freeflight') {
      state.totalTargets = 0;
      state.remainingTargets = 0;
    } else if (missionMode === 'skydrifter') {
      state.totalTargets = 1;
      state.remainingTargets = 1;
      spyBalloon.reset();
      spyBalloon.setVisible(true);
    } else if (missionMode === 'level2') {
      state.totalTargets = 1;
      state.remainingTargets = 1;
      landRover.reset();
      landRover.setVisible(true);
    } else {
      convoySystem.setupLevel1Convoy();
      state.totalTargets = convoySystem.trucks.length;
      state.remainingTargets = convoySystem.trucks.length;
    }
  }

  function spawnCrashExplosion(pos) {
    vfx.spawnCrashExplosion(pos);
    state.cameraShake = Math.max(state.cameraShake, 0.55);
  }

  function spawnCollisionSparks(pos, intensity = 0.6) {
    vfx.spawnCollisionSparks(pos, intensity);
    state.cameraShake = Math.max(state.cameraShake, 0.08 + intensity * 0.16);
  }

  function spawnWreckSmoke(pos) {
    vfx.spawnWreckSmoke(pos);
  }

  function raycastTargets(origin, dir, maxDist = 760, hitRadius = 5.0) {
    if (!convoyActive || missionMode === 'freeflight') return -1;
    return weapons.raycastTargets(origin, dir, getActiveTargets(), maxDist, hitRadius);
  }

  function dispose() {
    vfx.dispose();
    weapons.dispose();
    convoySystem.dispose();
    landRover.dispose();
    spyBalloon.dispose();
    scene.remove(missionRoot);
  }

  reset('level1');

  return {
    state,
    vfx,
    canFireCannon: weapons.canFireCannon,
    isGunOverheated: weapons.isGunOverheated,
    syncCannonTriggerReleased: weapons.syncCannonTriggerReleased,
    raycastTargets,
    fireCannon,
    fireMissile,
    spawnCrashExplosion,
    spawnCollisionSparks,
    spawnWreckSmoke,
    getLockedTarget: weapons.getLockedTarget,
    getHudState,
    getRadarContacts,
    update,
    reset,
    dispose,
  };
}
