import * as THREE from 'three';
import { createCombatVfx } from '../combat/vfx.js';
import { createWeaponSystem } from '../combat/weapons.js';
import { createMissionController, getMissionConfig } from './levels/index.js';

const EMPTY_TARGETS = [];
const EMPTY_CONTACTS = [];
const EMPTY_MARKERS = [];
const DEFAULT_MARKER_RANGES = { onScreen: 900, offScreen: 1150 };

function clampShakeFromDist(dist) {
  return Math.max(0.08, Math.min(0.45, (1 - dist / 450) * 0.45));
}

function formatMissionTime(elapsedSec) {
  const totalSec = Math.floor(elapsedSec || 0);
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

/**
 * Orchestrates Airwolf missions, combat VFX, player/enemy weapons,
 * active level controller lifecycle, target damage routing, and HUD/radar telemetry.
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

  let controller = null;
  let missionConfig = getMissionConfig('level1');
  let missionMode = missionConfig.mode;
  let missionActive = false;
  let loadSeq = 0;
  let disposed = false;

  const state = {
    mode: missionMode,
    stage: 1,
    levelTitle: `${missionConfig.code} // ${missionConfig.title}`,
    missionTitle: missionConfig.title,
    targetLabel: missionConfig.targetLabel || 'TARGETS',
    totalTargets: 0,
    remainingTargets: 0,
    destroyedTargets: 0,
    chipsVaporized: 0,
    elapsedTime: 0,
    complete: false,
    failed: false,
    failReason: '',
    hitMarkerTimer: 0,
    killMessage: missionConfig.lairPrompt,
    killMessageTimer: 8.0,
    cameraShake: 0,
  };

  const controllerCtx = {
    missionRoot,
    getGroundHeight,
    vfx,
    weapons,
    state,
    onExplosionAudio,
    addCameraShakeFromDist(dist, distScale = 1) {
      state.cameraShake = Math.max(state.cameraShake, clampShakeFromDist(dist * distScale));
    },
    showToast(message, duration = 3.0) {
      state.killMessage = message;
      state.killMessageTimer = duration;
    },
    notifyComplete(message, duration = 5.0) {
      if (state.complete || state.failed) return;
      state.complete = true;
      state.killMessage = message;
      state.killMessageTimer = duration;
      if (audio && typeof audio.playMissionComplete === 'function') {
        audio.playMissionComplete();
      }
    },
    notifyFailed(reason, message, duration = 5.0) {
      if (state.complete || state.failed) return;
      state.failed = true;
      state.failReason = reason;
      state.killMessage = message;
      state.killMessageTimer = duration;
    },
  };

  function getActiveTargets() {
    return controller ? controller.getTargets() : EMPTY_TARGETS;
  }

  function isCombatActive() {
    return Boolean(controller && controller.isCombatActive());
  }

  function handleTargetDamage(target, amount, playerPos) {
    if (!controller || target.destroyed) return;
    state.hitMarkerTimer = 0.16;
    controller.onTargetDamage(target, amount, playerPos);
  }

  const _splashTarget = new THREE.Vector3();
  function applySplashDamage(center, radius, maxDamage, playerPos, directTarget = null) {
    if (!controller || !isCombatActive()) return;
    const targets = getActiveTargets();
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (target.destroyed || target === directTarget) continue;
      if (controller.shouldIgnoreSplash && controller.shouldIgnoreSplash(target, radius)) {
        continue;
      }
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

  function handleNearImpact(impactPos, projType) {
    if (!controller || !controller.onNearImpact || state.complete || state.failed) return;
    controller.onNearImpact(impactPos, projType);
  }

  function update(dt, heliState, camera, onPlayerHit = null, getMuzzlesFn = null) {
    const clampedDt = Math.min(dt || 0, 0.05);
    const elapsed = state.elapsedTime;

    if (!state.complete && !state.failed) {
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

    if (!missionActive) {
      if (heliState.hasExitedLair) {
        missionActive = true;
        if (!state.complete && !state.failed) {
          state.killMessage = missionConfig.emergePrompt;
          state.killMessageTimer = 6.5;
        }
      } else {
        state.killMessage = missionConfig.lairPrompt;
        state.killMessageTimer = Math.max(state.killMessageTimer, 1.0);
      }
    }

    if (controller) {
      controller.update(clampedDt, heliState, elapsed, missionActive);
    }

    const targets = getActiveTargets();
    weapons.update(clampedDt, {
      heliState,
      camera,
      targets,
      combatActive: missionActive && isCombatActive() && !state.complete && !state.failed,
      onTargetHit: handleTargetDamage,
      onSplashDamage: applySplashDamage,
      onNearImpact: handleNearImpact,
      onPlayerHit,
      getMuzzlesFn,
    });

    vfx.update(clampedDt, playerPos);
  }

  // Pooled HUD projection & radar contact buffers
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

  const hudMetrics = {
    targetCountText: '--',
    targetTotalText: '',
    statusText: 'IN LAIR',
    completeSubtitle: '',
    completeStats: '',
    retryLabel: 'RELAUNCH FROM LAIR (P)',
  };

  const hudMetricCtx = {
    state,
    locked: false,
    formatTime: formatMissionTime,
  };

  const hudStateResult = {
    mode: state.mode,
    stage: state.stage,
    levelTitle: state.levelTitle,
    missionTitle: state.missionTitle,
    targetLabel: state.targetLabel,
    totalTargets: state.totalTargets,
    remainingTargets: state.remainingTargets,
    destroyedTargets: 0,
    elapsedTime: 0,
    complete: false,
    failed: false,
    failReason: '',
    hitMarkerTimer: 0,
    killMessage: '',
    killMessageTimer: 0,
    cameraShake: 0,
    gunHeat: 0,
    gunOverheated: false,
    lockProgress: 0,
    locked: false,
    targetCountText: '--',
    targetTotalText: '',
    statusText: 'IN LAIR',
    completeSubtitle: '',
    completeStats: '',
    retryLabel: 'RELAUNCH FROM LAIR (P)',
    markers: hudMarkers,
  };

  function getHudState(camera, width, height) {
    const lockedTarget =
      missionActive && isCombatActive() ? weapons.getLockedTarget() : null;
    const isLocked = Boolean(lockedTarget && !lockedTarget.destroyed);
    if (lockedTarget && lockedTarget.destroyed) {
      weapons.clearLock();
    }

    hudMetricCtx.locked = isLocked;
    if (controller) {
      controller.fillHudMetrics(hudMetrics, hudMetricCtx);
    }

    hudStateResult.mode = missionMode;
    hudStateResult.stage = state.stage;
    hudStateResult.levelTitle = state.levelTitle;
    hudStateResult.missionTitle = state.missionTitle;
    hudStateResult.targetLabel = state.targetLabel;
    hudStateResult.totalTargets = state.totalTargets;
    hudStateResult.remainingTargets = state.remainingTargets;
    hudStateResult.destroyedTargets = state.destroyedTargets;
    hudStateResult.elapsedTime = state.elapsedTime;
    hudStateResult.complete = state.complete;
    hudStateResult.failed = state.failed;
    hudStateResult.failReason = state.failReason;
    hudStateResult.hitMarkerTimer = state.hitMarkerTimer;
    hudStateResult.killMessage = state.killMessage;
    hudStateResult.killMessageTimer = state.killMessageTimer;
    hudStateResult.cameraShake = state.cameraShake;
    hudStateResult.gunHeat = weapons.getGunHeat();
    hudStateResult.gunOverheated = weapons.isGunOverheated();
    hudStateResult.lockProgress = weapons.getLockProgress();
    hudStateResult.targetCountText = hudMetrics.targetCountText;
    hudStateResult.targetTotalText = hudMetrics.targetTotalText;
    hudStateResult.statusText = hudMetrics.statusText;
    hudStateResult.completeSubtitle = hudMetrics.completeSubtitle;
    hudStateResult.completeStats = hudMetrics.completeStats;
    hudStateResult.retryLabel = hudMetrics.retryLabel;

    if (!missionActive || !isCombatActive() || !controller) {
      hudStateResult.locked = false;
      hudStateResult.markers = EMPTY_MARKERS;
      return hudStateResult;
    }

    const lockingTarget = weapons.getLockingTarget();
    camera.getWorldDirection(_camForward);

    let markerCount = 0;
    const padX = 36;
    const padY = 44;
    for (const entry of nearestOffscreenByGroup.values()) {
      entry.active = false;
    }

    const activeTargets = getActiveTargets();
    const ranges = controller.getMarkerRanges ? controller.getMarkerRanges() : DEFAULT_MARKER_RANGES;

    for (let i = 0; i < activeTargets.length; i++) {
      const target = activeTargets[i];
      if (target.destroyed || target.phase === 'fled') continue;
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

      if (dist > ranges.onScreen && target !== lockedTarget && target !== lockingTarget) {
        continue;
      }
      if (markerCount >= markerPool.length) break;

      const targetLocked = target === lockedTarget;
      const targetLocking =
        !targetLocked && target === lockingTarget && hudStateResult.lockProgress > 0.05;
      const distM = Math.round(dist);
      const m = markerPool[markerCount];
      m.id = target.id;
      m.sx = sx;
      m.sy = sy;
      m.onScreen = true;
      m.edgeAngle = 0;
      m.distMeters = distM;
      m.hpRatio = target.hp / target.maxHp;
      m.isLocked = targetLocked;
      m.isAA = Boolean(target.isAA);
      m.label = targetLocked
        ? `LOCK ${distM}M`
        : targetLocking
          ? `LCK ${Math.round(hudStateResult.lockProgress * 100)}%`
          : controller.formatOnScreenLabel(target, distM);
      hudMarkers[markerCount] = m;
      markerCount++;
    }

    const cx = width * 0.5;
    const cy = height * 0.5;
    const maxDx = cx - padX;
    const maxDy = cy - padY;

    for (const entry of nearestOffscreenByGroup.values()) {
      if (!entry.active || entry.dist > ranges.offScreen) continue;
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
      m.label = controller.formatOffScreenLabel(entry.key, entry.target, distM);
      hudMarkers[markerCount] = m;
      markerCount++;
    }

    hudMarkers.length = markerCount;
    hudStateResult.locked = isLocked;
    hudStateResult.markers = hudMarkers;
    return hudStateResult;
  }

  function getRadarContacts() {
    if (!missionActive || !isCombatActive()) {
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
      entry.destroyed = Boolean(target.destroyed || target.phase === 'fled');
      entry.isLocked = target === lockedTarget;
      entry.isAA = Boolean(target.isAA);
      activeRadarContacts[i] = entry;
    }
    activeRadarContacts.length = count;
    return activeRadarContacts;
  }

  function reset() {
    missionActive = false;

    vfx.reset();
    weapons.reset();
    hudMarkers.length = 0;

    state.mode = missionMode;
    state.stage = 1;
    state.levelTitle = `${missionConfig.code} // ${missionConfig.title}`;
    state.missionTitle = missionConfig.title;
    state.targetLabel = missionConfig.targetLabel || 'TARGETS';
    state.totalTargets = 0;
    state.remainingTargets = 0;
    state.destroyedTargets = 0;
    state.chipsVaporized = 0;
    state.elapsedTime = 0;
    state.complete = false;
    state.failed = false;
    state.failReason = '';
    state.hitMarkerTimer = 0;
    state.cameraShake = 0;
    state.killMessage = missionConfig.lairPrompt;
    state.killMessageTimer = missionConfig.initialToastDuration ?? 8.0;

    if (controller) {
      controller.reset();
    }
  }

  async function loadMission(mode = missionMode) {
    const nextCfg = getMissionConfig(mode);
    if (controller && missionMode === nextCfg.mode) {
      reset();
      return;
    }

    const seq = ++loadSeq;
    if (controller) {
      controller.dispose();
      controller = null;
    }

    const nextController = await createMissionController(nextCfg.mode, controllerCtx);
    if (disposed || seq !== loadSeq) {
      nextController.dispose();
      return;
    }

    missionConfig = nextCfg;
    missionMode = nextCfg.mode;
    controller = nextController;
    reset();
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
    if (!missionActive || !isCombatActive()) return -1;
    return weapons.raycastTargets(origin, dir, getActiveTargets(), maxDist, hitRadius);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    loadSeq += 1;
    if (controller) {
      controller.dispose();
      controller = null;
    }
    vfx.dispose();
    weapons.dispose();
    scene.remove(missionRoot);
  }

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
    showToast: controllerCtx.showToast,
    update,
    loadMission,
    reset,
    dispose,
  };
}
