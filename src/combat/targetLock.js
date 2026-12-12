import * as THREE from 'three';

const LOCK_COS_DEFAULT = Math.cos((11 * Math.PI) / 180);
const LOCK_COS_BALLOON = Math.cos((16 * Math.PI) / 180);

/**
 * Decoupled TADS target-lock tracker and forward gun-bore target raycaster.
 */
export function createTargetLockTracker(audio) {
  let lockingTarget = null;
  let currentLockedTarget = null;
  let lockProgress = 0;
  let lockToneTimer = 0;

  const _camForward = new THREE.Vector3();
  const _tmpTarget = new THREE.Vector3();

  function tickCooldown(dt) {
    if (lockToneTimer > 0) lockToneTimer -= dt;
  }

  function update(camera, dt, targets, lockAllowed) {
    if (!lockAllowed || !camera || !targets || targets.length === 0) {
      lockingTarget = null;
      currentLockedTarget = null;
      lockProgress = 0;
      return;
    }

    camera.getWorldDirection(_camForward);
    let bestTarget = null;
    let bestScore = Infinity;

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (target.destroyed || target.nonLockable) continue;
      const yOff = target.targetYOffset || 2.0;
      _tmpTarget
        .set(target.position.x, target.position.y + yOff, target.position.z)
        .sub(camera.position);
      const maxLockDist = target.isBalloon ? 2400 : 1350;
      const distSq = _tmpTarget.lengthSq();
      if (distSq > maxLockDist * maxLockDist || distSq < 1) continue;
      const dist = Math.sqrt(distSq);
      _tmpTarget.divideScalar(dist);
      const cosAngle = _tmpTarget.dot(_camForward);
      const targetMinCos = target.isBalloon ? LOCK_COS_BALLOON : LOCK_COS_DEFAULT;
      if (cosAngle >= targetMinCos) {
        const anglePenalty = (1 - cosAngle) * 3000;
        const score = dist + anglePenalty;
        if (score < bestScore) {
          bestScore = score;
          bestTarget = target;
        }
      }
    }

    if (!bestTarget) {
      lockingTarget = null;
      currentLockedTarget = null;
      lockProgress = 0;
      return;
    }

    if (bestTarget !== lockingTarget) {
      lockingTarget = bestTarget;
      currentLockedTarget = null;
      lockProgress = 0.05;
    } else {
      const prevLocked = lockProgress >= 1;
      lockProgress = Math.min(1, lockProgress + dt / 0.55);
      if (lockProgress >= 1) {
        currentLockedTarget = lockingTarget;
        if (!prevLocked && audio && typeof audio.playLockTone === 'function') {
          audio.playLockTone(true);
        }
      } else if (lockToneTimer <= 0) {
        lockToneTimer = 0.22;
        if (audio && typeof audio.playLockTone === 'function') {
          audio.playLockTone(false);
        }
      }
    }
  }

  function raycastTargets(origin, dir, targets, maxDist = 760, hitRadius = 5.0) {
    if (!targets || targets.length === 0) return -1;
    let bestT = Infinity;
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (target.destroyed || target.nonLockable) continue;
      const yOff = target.targetYOffset || 1.8;
      const effR = target.hitRadius ? Math.max(hitRadius, target.hitRadius) : hitRadius;
      const ocX = target.position.x - origin.x;
      const ocY = target.position.y + yOff - origin.y;
      const ocZ = target.position.z - origin.z;
      const proj = ocX * dir.x + ocY * dir.y + ocZ * dir.z;
      if (proj < 12 || proj > maxDist || proj >= bestT) continue;
      const dSq = ocX * ocX + ocY * ocY + ocZ * ocZ - proj * proj;
      if (dSq <= effR * effR) {
        bestT = proj;
      }
    }
    return bestT < Infinity ? bestT : -1;
  }

  function clear() {
    lockingTarget = null;
    currentLockedTarget = null;
    lockProgress = 0;
    lockToneTimer = 0;
  }

  return {
    tickCooldown,
    update,
    raycastTargets,
    clear,
    getLockProgress: () => lockProgress,
    getLockedTarget: () => currentLockedTarget,
    getLockingTarget: () => lockingTarget,
  };
}
