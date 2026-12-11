export const config = {
  id: 'level2',
  mode: 'level2',
  map: 'desert',
  playable: true,
  code: 'MISSION 03',
  title: 'DESERT INTERCEPT',
  sector: 'NORTHERN CANYON · RECON CORRIDOR',
  summary:
    'A lone enemy 1976 Land Rover 101 FC Radio Body (PYD 443P) is patrolling slowly along the canyon floor just north of the Airwolf Lair. Fly close to inspect the vehicle or engage at will.',
  goals: [
    'Climb out of the Airwolf Lair chimney (HOLD SPACE) & head north into the canyon',
    'Track the 101FC contact on Tactical Radar (~200m north of Lair) and fly alongside to inspect',
    'Vehicle is unarmed for close inspection — engage with Chain Guns (LMB/J) or Missiles (RMB/K) at will',
  ],
  badge: 'READY',
  badgeClass: 'badge-ready',
  threat: 'LOW',
  sub: 'NORTHERN CANYON · 101 FC RADIO BODY',
  nextMode: 'cello',
  targetLabel: 'TARGET',
  retryLabel: 'RELAUNCH FROM LAIR (P)',
  lairPrompt: 'MISSION 03 // DESERT INTERCEPT — HOLD SPACE TO CLIMB OUT OF THE LAIR',
  emergePrompt: '101 FC RADIO BODY SPOTTED NORTH OF LAIR — FLY CLOSE TO INSPECT',
};

export async function createController(ctx) {
  const { createLandRoverEnemy } = await import('../entities/landRover.js');
  const landRover = createLandRoverEnemy(ctx.missionRoot, ctx.getGroundHeight);
  const targets = [landRover.state];

  return {
    reset() {
      landRover.reset();
      landRover.setVisible(true);
      ctx.state.totalTargets = 1;
      ctx.state.remainingTargets = 1;
      ctx.state.targetLabel = config.targetLabel;
    },
    getTargets() {
      return targets;
    },
    isCombatActive() {
      return true;
    },
    update(dt, heliState) {
      landRover.update(dt);
      const lr = landRover.state;
      const playerPos = heliState.position;
      const rdx = lr.position.x - playerPos.x;
      const rdz = lr.position.z - playerPos.z;
      const dSq = rdx * rdx + rdz * rdz;

      if (lr.destroyed) {
        if (dSq < 902500) {
          lr.smokeTimer -= dt;
          if (lr.smokeTimer <= 0) {
            lr.smokeTimer = 0.28 + Math.random() * 0.2;
            ctx.vfx.spawnSmoke(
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
        lr.dustTimer -= dt;
        if (lr.dustTimer <= 0) {
          lr.dustTimer = 0.26 + Math.random() * 0.14;
          ctx.vfx.spawnSmoke(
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
    },
    onTargetDamage(target, amount, playerPos) {
      target.hp = Math.max(0, target.hp - amount);
      if (target.hp > 0) return;

      landRover.markDestroyed();
      ctx.vfx.spawnTruckExplosion(target.position, false);
      const dist = playerPos ? playerPos.distanceTo(target.position) : 60;
      ctx.onExplosionAudio(dist);
      ctx.addCameraShakeFromDist(dist);
      ctx.state.destroyedTargets = 1;
      ctx.state.remainingTargets = 0;
      ctx.notifyComplete('LAND ROVER 101 FC DESTROYED · DESERT INTERCEPT COMPLETE');
    },
    formatOnScreenLabel(_target, distM) {
      return `101FC ${distM}M`;
    },
    formatOffScreenLabel(_groupKey, _target, distM) {
      return `101FC ${distM}M`;
    },
    fillHudMetrics(out, { state, locked, formatTime }) {
      out.targetCountText = String(state.remainingTargets).padStart(2, '0');
      out.targetTotalText = `/ ${state.totalTargets}`;
      out.statusText = state.complete ? 'CLEARED' : locked ? 'LOCKED ' : 'HUNTING';
      out.completeSubtitle = '101 FC RADIO BODY NEUTRALIZED';
      out.completeStats = state.complete
        ? `TARGET NEUTRALIZED: 101 FC RADIO BODY · TIME: ${formatTime(state.elapsedTime)}`
        : '';
      out.retryLabel = config.retryLabel;
    },
    dispose() {
      landRover.dispose();
    },
  };
}
