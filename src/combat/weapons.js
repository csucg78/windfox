import * as THREE from 'three';
import { MAX_TERRAIN_OBSTACLE_Y } from '../core/constants.js';

export const CANNON_COOLDOWN = 0.1035; // ~9.66 rounds/sec (580 RPM)
export const MISSILE_COOLDOWN = 1.25;
export const SALVO_COOLDOWN = 1.05;
export const CANNON_SPEED = 360;
export const MISSILE_SPEED = 230;
export const ROCKET_SPEED = 195;
export const ENEMY_FLAK_SPEED = 290;

function closestDistSqSegmentToPoint(a, b, p, scratchAB, scratchAP) {
  scratchAB.subVectors(b, a);
  const lenSq = scratchAB.lengthSq();
  if (lenSq < 1e-6) {
    return a.distanceToSquared(p);
  }
  scratchAP.subVectors(p, a);
  const t = Math.max(0, Math.min(1, scratchAP.dot(scratchAB) / lenSq));
  const cx = a.x + scratchAB.x * t;
  const cy = a.y + scratchAB.y * t;
  const cz = a.z + scratchAB.z * t;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const dz = p.z - cz;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Decoupled weapon, ballistics, and TADS target-lock engine.
 * Operates against any array of generic targetable objects:
 * `{ id, position, hp, maxHp, destroyed, hitRadius?, targetYOffset?, isBalloon?, isAA? }`.
 */
export function createWeaponSystem({ scene, getGroundHeight, vfx, audio }) {
  const weaponsRoot = new THREE.Group();
  scene.add(weaponsRoot);

  const tracerGeo = new THREE.CylinderGeometry(0.11, 0.11, 3.8, 6);
  tracerGeo.rotateX(Math.PI / 2);
  const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffd36b });
  const flakGeo = new THREE.CylinderGeometry(0.15, 0.15, 4.4, 6);
  flakGeo.rotateX(Math.PI / 2);
  const flakMat = new THREE.MeshBasicMaterial({ color: 0xff4c29 });

  const missileBodyGeo = new THREE.CylinderGeometry(0.14, 0.16, 1.9, 8);
  missileBodyGeo.rotateX(Math.PI / 2);
  const missileConeGeo = new THREE.ConeGeometry(0.15, 0.45, 8);
  missileConeGeo.rotateX(-Math.PI / 2);
  const missileBodyMat = new THREE.MeshStandardMaterial({
    color: 0xe6e9ed,
    roughness: 0.35,
    metalness: 0.45,
  });
  const missileConeMat = new THREE.MeshBasicMaterial({ color: 0xff4938 });
  const missilePlumeGeo = new THREE.ConeGeometry(0.2, 1.35, 8);
  missilePlumeGeo.rotateX(Math.PI / 2);
  const missilePlumeMat = new THREE.MeshBasicMaterial({
    color: 0xff9f38,
    transparent: true,
    opacity: 0.88,
  });

  const rocketBodyGeo = new THREE.CylinderGeometry(0.09, 0.1, 1.35, 7);
  rocketBodyGeo.rotateX(Math.PI / 2);
  const rocketConeGeo = new THREE.ConeGeometry(0.1, 0.32, 7);
  rocketConeGeo.rotateX(-Math.PI / 2);
  const rocketBodyMat = new THREE.MeshStandardMaterial({
    color: 0xc2c8cc,
    roughness: 0.4,
    metalness: 0.35,
  });
  const rocketConeMat = new THREE.MeshBasicMaterial({ color: 0xffb84d });

  const activeProjectiles = [];

  const cannonPool = Array.from({ length: 42 }, () => {
    const mesh = new THREE.Mesh(tracerGeo, tracerMat);
    mesh.visible = false;
    weaponsRoot.add(mesh);
    return {
      type: 'cannon',
      mesh,
      prevPos: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 1.8,
      target: null,
      smokeTimer: 0,
      active: false,
    };
  });

  const enemyFlakPool = Array.from({ length: 36 }, () => {
    const mesh = new THREE.Mesh(flakGeo, flakMat);
    mesh.visible = false;
    weaponsRoot.add(mesh);
    return {
      type: 'enemy',
      mesh,
      prevPos: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 2.8,
      target: null,
      smokeTimer: 0,
      active: false,
    };
  });

  const rocketPool = Array.from({ length: 20 }, () => {
    const rocketGroup = new THREE.Group();
    const body = new THREE.Mesh(rocketBodyGeo, rocketBodyMat);
    const nose = new THREE.Mesh(rocketConeGeo, rocketConeMat);
    nose.position.z = 0.82;
    const plume = new THREE.Mesh(missilePlumeGeo, missilePlumeMat);
    plume.scale.setScalar(0.65);
    plume.position.z = -1.05;
    rocketGroup.add(body, nose, plume);
    rocketGroup.visible = false;
    weaponsRoot.add(rocketGroup);
    return {
      type: 'rocket',
      mesh: rocketGroup,
      prevPos: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 3.0,
      target: null,
      smokeTimer: 0,
      active: false,
    };
  });

  const missilePool = Array.from({ length: 10 }, () => {
    const missileGroup = new THREE.Group();
    const body = new THREE.Mesh(missileBodyGeo, missileBodyMat);
    const nose = new THREE.Mesh(missileConeGeo, missileConeMat);
    nose.position.z = 1.15;
    const plume = new THREE.Mesh(missilePlumeGeo, missilePlumeMat);
    plume.position.z = -1.5;
    missileGroup.add(body, nose, plume);
    missileGroup.visible = false;
    weaponsRoot.add(missileGroup);
    return {
      type: 'missile',
      mesh: missileGroup,
      plume,
      prevPos: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      age: 0,
      maxAge: 4.5,
      target: null,
      smokeTimer: 0,
      active: false,
    };
  });

  function acquireProjectile(pool) {
    let proj = null;
    let oldest = pool[0];
    let maxFrac = -1;
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i];
      if (!item.active) {
        proj = item;
        break;
      }
      const frac = item.age / item.maxAge;
      if (frac > maxFrac) {
        maxFrac = frac;
        oldest = item;
      }
    }
    if (!proj) {
      proj = oldest;
    } else {
      proj.active = true;
      activeProjectiles.push(proj);
    }
    return proj;
  }

  let gunHeat = 0;
  let gunOverheated = false;
  let lockProgress = 0;
  let cannonCooldown = 0;
  let missileCooldown = 0;
  let salvoCooldown = 0;
  let salvoRemaining = 0;
  let salvoTimer = 0;
  let salvoTubeIdx = 0;
  let lockToneTimer = 0;
  let barrelToggle = false;
  let lockingTarget = null;
  let currentLockedTarget = null;

  const salvoAimPoint = new THREE.Vector3();
  const salvoForward = new THREE.Vector3();
  const _tmpDir = new THREE.Vector3();
  const _tmpTarget = new THREE.Vector3();
  const _tmpAB = new THREE.Vector3();
  const _tmpAP = new THREE.Vector3();
  const _tmpNext = new THREE.Vector3();
  const _camForward = new THREE.Vector3();
  const _salvoLeft = new THREE.Vector3();
  const _salvoRight = new THREE.Vector3();
  const _salvoVentral = new THREE.Vector3();
  const _salvoFwd = new THREE.Vector3();

  function fireCannon(leftPos, rightPos, aimPoint, onOverheat = null) {
    if (cannonCooldown > 0 || gunOverheated) return false;
    cannonCooldown = Math.max(-CANNON_COOLDOWN * 0.5, cannonCooldown) + CANNON_COOLDOWN;
    barrelToggle = !barrelToggle;

    gunHeat = Math.min(1, gunHeat + 0.053);
    if (gunHeat >= 1) {
      gunOverheated = true;
      if (onOverheat) onOverheat();
    }

    const muzzlePos = barrelToggle ? leftPos : rightPos;
    const dir = _tmpDir.subVectors(aimPoint, muzzlePos).normalize();
    const spread = 0.0045 + gunHeat * 0.018;
    dir.x += (Math.random() - 0.5) * spread;
    dir.y += (Math.random() - 0.5) * spread;
    dir.z += (Math.random() - 0.5) * spread;
    dir.normalize();

    const proj = acquireProjectile(cannonPool);
    proj.mesh.position.copy(muzzlePos);
    proj.mesh.lookAt(muzzlePos.x + dir.x * 10, muzzlePos.y + dir.y * 10, muzzlePos.z + dir.z * 10);
    proj.mesh.visible = true;
    proj.prevPos.copy(muzzlePos);
    proj.velocity.copy(dir).multiplyScalar(CANNON_SPEED);
    proj.age = 0;
    proj.maxAge = 2.2;
    proj.target = null;
    proj.nearMissNotified = false;

    vfx.spawnMuzzleFlash(muzzlePos);
    if (audio && typeof audio.playCannonShot === 'function') {
      audio.playCannonShot();
    }
    return true;
  }

  function launchUnguidedRocket(launchPos, aimPt, forwardDir) {
    const dir = _tmpDir.subVectors(aimPt, launchPos);
    if (dir.lengthSq() < 1) {
      dir.copy(forwardDir);
    } else {
      dir.normalize();
    }
    dir.x += (Math.random() - 0.5) * 0.024;
    dir.y += (Math.random() - 0.5) * 0.018;
    dir.z += (Math.random() - 0.5) * 0.024;
    dir.normalize();

    const proj = acquireProjectile(rocketPool);
    proj.mesh.position.copy(launchPos);
    proj.mesh.lookAt(launchPos.x + dir.x * 10, launchPos.y + dir.y * 10, launchPos.z + dir.z * 10);
    proj.mesh.visible = true;
    proj.prevPos.copy(launchPos);
    proj.velocity.copy(dir).multiplyScalar(ROCKET_SPEED);
    proj.age = 0;
    proj.maxAge = 3.0;
    proj.target = null;
    proj.smokeTimer = 0;
    proj.nearMissNotified = false;

    vfx.spawnMuzzleFlash(launchPos);
    if (audio && typeof audio.playRocketShot === 'function') {
      audio.playRocketShot();
    }
  }

  function fireMissile(ventralPos, aimPoint, lockedTarget, forwardDir) {
    const chosenTarget =
      lockedTarget && !lockedTarget.destroyed
        ? lockedTarget
        : currentLockedTarget && !currentLockedTarget.destroyed
          ? currentLockedTarget
          : null;

    if (chosenTarget) {
      if (missileCooldown > 0) return { fired: false, shake: 0 };
      missileCooldown = MISSILE_COOLDOWN;

      const dir = _tmpDir.subVectors(aimPoint, ventralPos).normalize();
      const proj = acquireProjectile(missilePool);
      proj.mesh.position.copy(ventralPos);
      proj.mesh.lookAt(
        ventralPos.x + dir.x * 10,
        ventralPos.y + dir.y * 10,
        ventralPos.z + dir.z * 10
      );
      proj.mesh.visible = true;
      proj.plume.visible = false;
      proj.prevPos.copy(ventralPos);
      proj.velocity.copy(dir).multiplyScalar(85);
      proj.velocity.y -= 7.5;
      proj.age = 0;
      proj.maxAge = chosenTarget.isBalloon ? 7.5 : 4.5;
      proj.target = chosenTarget;
      proj.smokeTimer = 0;

      if (audio && typeof audio.playMissileLaunch === 'function') {
        audio.playMissileLaunch();
      }
      return { fired: true, shake: 0 };
    }

    if (salvoCooldown > 0 || salvoRemaining > 0) return { fired: false, shake: 0 };
    salvoCooldown = SALVO_COOLDOWN;
    salvoRemaining = 4;
    salvoTimer = 0;
    salvoTubeIdx = 0;
    salvoAimPoint.copy(aimPoint);
    if (forwardDir) {
      salvoForward.copy(forwardDir);
    } else {
      salvoForward.subVectors(aimPoint, ventralPos).normalize();
    }
    launchUnguidedRocket(ventralPos, aimPoint, salvoForward);
    salvoRemaining -= 1;
    salvoTubeIdx += 1;
    salvoTimer = 0.085;
    return { fired: true, shake: 0.09 };
  }

  function fireEnemyFlak(muzzleX, muzzleY, muzzleZ, dirX, dirY, dirZ) {
    const flak = acquireProjectile(enemyFlakPool);
    flak.mesh.position.set(muzzleX, muzzleY, muzzleZ);
    flak.mesh.lookAt(muzzleX + dirX * 10, muzzleY + dirY * 10, muzzleZ + dirZ * 10);
    flak.mesh.visible = true;
    flak.prevPos.set(muzzleX, muzzleY, muzzleZ);
    flak.velocity.set(dirX, dirY, dirZ).multiplyScalar(ENEMY_FLAK_SPEED);
    flak.age = 0;
    flak.maxAge = 2.9;
    flak.target = null;
    vfx.spawnMuzzleFlash(flak.mesh.position);
  }

  function updateTargetLock(camera, dt, targets, lockAllowed) {
    if (!lockAllowed || !camera || !targets || targets.length === 0) {
      lockingTarget = null;
      currentLockedTarget = null;
      lockProgress = 0;
      return;
    }

    camera.getWorldDirection(_camForward);
    let bestTarget = null;
    let bestScore = Infinity;
    const minCos = Math.cos((11 * Math.PI) / 180);

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (target.destroyed || target.nonLockable) continue;
      const yOff = target.targetYOffset || 2.0;
      _tmpTarget
        .set(target.position.x, target.position.y + yOff, target.position.z)
        .sub(camera.position);
      const dist = _tmpTarget.length();
      const maxLockDist = target.isBalloon ? 2400 : 1350;
      if (dist > maxLockDist || dist < 1) continue;
      _tmpTarget.divideScalar(dist);
      const cosAngle = _tmpTarget.dot(_camForward);
      const targetMinCos = target.isBalloon ? Math.cos((16 * Math.PI) / 180) : minCos;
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

  function clearLock() {
    lockingTarget = null;
    currentLockedTarget = null;
    lockProgress = 0;
  }

  function update(
    dt,
    {
      heliState,
      camera,
      targets,
      combatActive,
      onTargetHit,
      onSplashDamage,
      onNearImpact = null,
      onPlayerHit,
      getMuzzlesFn,
    }
  ) {
    if (cannonCooldown > -CANNON_COOLDOWN) {
      cannonCooldown = Math.max(-CANNON_COOLDOWN, cannonCooldown - dt);
    }
    if (missileCooldown > 0) missileCooldown = Math.max(0, missileCooldown - dt);
    if (salvoCooldown > 0) salvoCooldown = Math.max(0, salvoCooldown - dt);
    if (lockToneTimer > 0) lockToneTimer = Math.max(0, lockToneTimer - dt);

    if (gunHeat > 0) {
      gunHeat = Math.max(0, gunHeat - 0.42 * dt);
      if (gunOverheated && gunHeat <= 0.35) {
        gunOverheated = false;
      }
    }

    if (salvoRemaining > 0 && !heliState.crashed) {
      salvoTimer -= dt;
      if (salvoTimer <= 0) {
        salvoTimer = 0.085;
        let launchPos = heliState.position;
        let fwd = salvoForward;
        if (typeof getMuzzlesFn === 'function') {
          getMuzzlesFn(_salvoLeft, _salvoRight, _salvoVentral, _salvoFwd);
          launchPos = salvoTubeIdx % 2 === 0 ? _salvoLeft : _salvoRight;
          fwd = _salvoFwd;
        }
        launchUnguidedRocket(launchPos, salvoAimPoint, fwd);
        salvoRemaining -= 1;
        salvoTubeIdx += 1;
      }
    } else if (heliState.crashed) {
      salvoRemaining = 0;
    }

    const playerPos = heliState.position;

    for (let i = activeProjectiles.length - 1; i >= 0; i--) {
      const proj = activeProjectiles[i];
      proj.age += dt;
      proj.prevPos.copy(proj.mesh.position);

      if (proj.type === 'missile') {
        if (proj.age >= 0.15) {
          proj.plume.visible = true;
          if (proj.target && !proj.target.destroyed) {
            const tgtYOff = proj.target.targetYOffset || 2.0;
            _tmpTarget
              .set(
                proj.target.position.x,
                proj.target.position.y + tgtYOff,
                proj.target.position.z
              )
              .sub(proj.mesh.position)
              .normalize();
            const curDir = _tmpDir.copy(proj.velocity).normalize();
            curDir.lerp(_tmpTarget, Math.min(1, 3.6 * dt)).normalize();
            proj.velocity.copy(curDir).multiplyScalar(MISSILE_SPEED);
            proj.mesh.lookAt(
              proj.mesh.position.x + curDir.x * 10,
              proj.mesh.position.y + curDir.y * 10,
              proj.mesh.position.z + curDir.z * 10
            );
          } else {
            const curSpd = proj.velocity.length();
            if (curSpd < MISSILE_SPEED) {
              proj.velocity.multiplyScalar(MISSILE_SPEED / Math.max(1, curSpd));
            }
          }
        }
        proj.smokeTimer -= dt;
        if (proj.smokeTimer <= 0) {
          proj.smokeTimer = 0.035;
          vfx.spawnSmoke(
            proj.mesh.position.x,
            proj.mesh.position.y,
            proj.mesh.position.z,
            0.45,
            false,
            0.6
          );
        }
      } else if (proj.type === 'rocket') {
        proj.velocity.y -= 9.0 * dt;
        proj.mesh.lookAt(
          proj.mesh.position.x + proj.velocity.x,
          proj.mesh.position.y + proj.velocity.y,
          proj.mesh.position.z + proj.velocity.z
        );
        proj.smokeTimer -= dt;
        if (proj.smokeTimer <= 0) {
          proj.smokeTimer = 0.04;
          vfx.spawnSmoke(
            proj.mesh.position.x,
            proj.mesh.position.y,
            proj.mesh.position.z,
            0.5,
            false,
            0.65
          );
        }
      }

      _tmpNext.copy(proj.mesh.position).addScaledVector(proj.velocity, dt);
      let hit = false;

      if (proj.type === 'enemy') {
        if (!heliState.crashed) {
          if (
            closestDistSqSegmentToPoint(proj.prevPos, _tmpNext, playerPos, _tmpAB, _tmpAP) <=
            4.8 * 4.8
          ) {
            if (typeof onPlayerHit === 'function') {
              onPlayerHit(14, _tmpNext, 'SHOT DOWN — AA FLAK');
            }
            vfx.spawnImpactSparks(_tmpNext, 1.25);
            hit = true;
          }
        }
      } else if (combatActive && targets && targets.length > 0) {
        const baseHitRadius = proj.type === 'missile' ? 6.4 : proj.type === 'rocket' ? 5.8 : 4.8;
        for (let t = 0; t < targets.length; t++) {
          const target = targets[t];
          if (target.destroyed) continue;
          const effR = target.hitRadius ? Math.max(baseHitRadius, target.hitRadius) : baseHitRadius;
          const yOff = target.targetYOffset || 2.0;
          _tmpTarget.set(target.position.x, target.position.y + yOff, target.position.z);
          if (
            closestDistSqSegmentToPoint(proj.prevPos, _tmpNext, _tmpTarget, _tmpAB, _tmpAP) <=
            effR * effR
          ) {
            if (proj.type === 'missile') {
              if (onTargetHit) onTargetHit(target, 220, playerPos);
              if (onSplashDamage) onSplashDamage(_tmpTarget, 18, 95, playerPos, target);
              vfx.triggerBlastLight(_tmpTarget, 22, 0.3);
              vfx.spawnImpactSparks(_tmpTarget, 2.5);
            } else if (proj.type === 'rocket') {
              if (onTargetHit) onTargetHit(target, 78, playerPos);
              if (onSplashDamage) onSplashDamage(_tmpTarget, 12, 52, playerPos, target);
              vfx.triggerBlastLight(_tmpTarget, 18, 0.25);
              vfx.spawnImpactSparks(_tmpTarget, 1.8);
              if (audio && typeof audio.playExplosion === 'function') {
                audio.playExplosion(playerPos.distanceTo(_tmpTarget));
              }
            } else {
              if (onTargetHit) onTargetHit(target, 36, playerPos);
              if (onSplashDamage) onSplashDamage(_tmpTarget, 6, 14, playerPos, target);
              vfx.spawnImpactSparks(_tmpTarget, 0.95);
            }
            hit = true;
            break;
          }
        }
        if (!hit && proj.type === 'cannon' && onNearImpact && !proj.nearMissNotified) {
          for (let t = 0; t < targets.length; t++) {
            const target = targets[t];
            if (!target.trackNearMiss || target.destroyed) continue;
            const yOff = target.targetYOffset || 1.5;
            _tmpTarget.set(target.position.x, target.position.y + yOff, target.position.z);
            if (
              closestDistSqSegmentToPoint(proj.prevPos, _tmpNext, _tmpTarget, _tmpAB, _tmpAP) <=
              16 * 16
            ) {
              proj.nearMissNotified = true;
              onNearImpact(_tmpNext, proj.type, playerPos);
              break;
            }
          }
        }
      }

      // Check ground / 3D monument impact (uses MAX_TERRAIN_OBSTACLE_Y = 175m, covering 155m monuments)
      if (!hit && _tmpNext.y < MAX_TERRAIN_OBSTACLE_Y) {
        const groundY = getGroundHeight(_tmpNext.x, _tmpNext.z);
        if (_tmpNext.y <= groundY + 0.35) {
          _tmpNext.y = groundY + 0.35;
          if (proj.type === 'missile') {
            if (onSplashDamage) onSplashDamage(_tmpNext, 18, 95, playerPos, null);
            vfx.spawnScorchCrater(_tmpNext.x, _tmpNext.z, 3.8);
            vfx.spawnImpactSparks(_tmpNext, 2.2);
            vfx.spawnSandGeyser(_tmpNext, 1.25);
            if (audio && typeof audio.playExplosion === 'function') {
              audio.playExplosion(playerPos.distanceTo(_tmpNext));
            }
          } else if (proj.type === 'rocket') {
            if (onSplashDamage) onSplashDamage(_tmpNext, 12, 52, playerPos, null);
            if (onNearImpact && !proj.nearMissNotified) {
              proj.nearMissNotified = true;
              onNearImpact(_tmpNext, proj.type, playerPos);
            }
            vfx.spawnScorchCrater(_tmpNext.x, _tmpNext.z, 2.6);
            vfx.spawnImpactSparks(_tmpNext, 1.5);
            vfx.spawnSandGeyser(_tmpNext, 1.0);
            if (audio && typeof audio.playExplosion === 'function') {
              audio.playExplosion(playerPos.distanceTo(_tmpNext));
            }
          } else {
            if (proj.type === 'cannon' && onSplashDamage) {
              onSplashDamage(_tmpNext, 6, 14, playerPos, null);
            }
            if (proj.type === 'cannon' && onNearImpact && !proj.nearMissNotified) {
              proj.nearMissNotified = true;
              onNearImpact(_tmpNext, proj.type, playerPos);
            }
            vfx.spawnImpactSparks(_tmpNext, 0.75);
          }
          hit = true;
        }
      }

      if (hit || proj.age >= proj.maxAge) {
        proj.active = false;
        proj.mesh.visible = false;
        const lastProj = activeProjectiles.pop();
        if (i < activeProjectiles.length) {
          activeProjectiles[i] = lastProj;
        }
      } else {
        proj.mesh.position.copy(_tmpNext);
      }
    }

    updateTargetLock(camera, dt, targets, combatActive);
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

  function reset() {
    for (let i = 0; i < activeProjectiles.length; i++) {
      const proj = activeProjectiles[i];
      proj.active = false;
      proj.mesh.visible = false;
    }
    activeProjectiles.length = 0;
    lockingTarget = null;
    currentLockedTarget = null;
    cannonCooldown = 0;
    missileCooldown = 0;
    salvoCooldown = 0;
    salvoRemaining = 0;
    salvoTimer = 0;
    salvoTubeIdx = 0;
    lockToneTimer = 0;
    barrelToggle = false;
    gunHeat = 0;
    gunOverheated = false;
    lockProgress = 0;
  }

  function dispose() {
    reset();
    scene.remove(weaponsRoot);
    tracerGeo.dispose();
    tracerMat.dispose();
    flakGeo.dispose();
    flakMat.dispose();
    missileBodyGeo.dispose();
    missileConeGeo.dispose();
    missileBodyMat.dispose();
    missileConeMat.dispose();
    missilePlumeGeo.dispose();
    missilePlumeMat.dispose();
    rocketBodyGeo.dispose();
    rocketConeGeo.dispose();
    rocketBodyMat.dispose();
    rocketConeMat.dispose();
  }

  return {
    fireCannon,
    fireMissile,
    fireEnemyFlak,
    canFireCannon: () => cannonCooldown <= 0 && !gunOverheated,
    isGunOverheated: () => gunOverheated,
    syncCannonTriggerReleased() {
      if (cannonCooldown < 0) cannonCooldown = 0;
    },
    getGunHeat: () => gunHeat,
    getLockProgress: () => lockProgress,
    getLockedTarget: () => currentLockedTarget,
    getLockingTarget: () => lockingTarget,
    clearLock,
    raycastTargets,
    update,
    reset,
    dispose,
  };
}
