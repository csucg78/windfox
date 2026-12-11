import { FEET_PER_WORLD_UNIT } from '../../core/constants.js';

export const config = {
  id: 'skydrifter',
  mode: 'skydrifter',
  map: 'desert',
  playable: true,
  code: 'MISSION 02',
  title: 'SKY DRIFTER',
  sector: 'STRATOSPHERE · 93,500 FT · ABOVE CEILING',
  summary:
    "A high-altitude foreign reconnaissance balloon is drifting across Monument Valley at 93,500 ft — 4,500 ft above Airwolf's 89,000 ft pressurized ceiling. Retract gear, turbo zoom-climb (HOLD F + SPACE) to the ceiling, pitch up for TADS missile lock, launch AGM missiles up past your ceiling to down it, then dive to wipe out the ground recovery convoy.",
  goals: [
    'Climb out of the Lair (HOLD SPACE), retract gear (G), and hold F + SPACE to zoom-climb to 89,000 ft',
    'Pitch up at the ceiling to lock onto the spy balloon at 93,500 ft and fire AGM Missiles (RMB/K) up into it',
    'Dive back to the northern canyon (HOLD F + SHIFT) and destroy the 4-truck recovery convoy',
  ],
  badge: 'READY',
  badgeClass: 'badge-ready',
  threat: 'HIGH',
  sub: '93,500 FT · ABOVE CEILING + RECOVERY',
  nextMode: 'level2',
  targetLabelByStage: { 1: 'BALLOON', 2: 'CONVOY' },
  retryLabel: 'RELAUNCH FROM LAIR (P)',
  lairPrompt: 'MISSION 02 // SKY DRIFTER — HOLD SPACE TO CLIMB OUT OF THE LAIR',
  emergePrompt:
    'SPY BALLOON AT 93,500 FT (ABOVE 89K CEILING) — ZOOM-CLIMB (F+SPACE) & LOCK AGM MISSILE',
};

const MARKER_RANGES = { onScreen: 12000, offScreen: 12000 };

export async function createController(ctx) {
  const [{ createConvoySystem }, { createSpyBalloon }] = await Promise.all([
    import('../entities/armyTruck.js'),
    import('../entities/spyBalloon.js'),
  ]);

  const convoySystem = createConvoySystem(
    ctx.missionRoot,
    ctx.getGroundHeight,
    ctx.vfx,
    ctx.weapons
  );
  const spyBalloon = createSpyBalloon(ctx.missionRoot, ctx.getGroundHeight);
  const balloonTargets = [spyBalloon.state];
  const recoveryIds = ['RECOVERY'];
  let stage = 1;

  return {
    reset() {
      stage = 1;
      ctx.state.stage = 1;
      convoySystem.hideAll();
      spyBalloon.reset();
      spyBalloon.setVisible(true);
      ctx.state.totalTargets = 1;
      ctx.state.remainingTargets = 1;
      ctx.state.targetLabel = config.targetLabelByStage[1];
    },
    getTargets() {
      return stage === 1 ? balloonTargets : convoySystem.recoveryTrucks;
    },
    isCombatActive() {
      return true;
    },
    getMarkerRanges() {
      return MARKER_RANGES;
    },
    update(dt, heliState, elapsed, emerged) {
      spyBalloon.update(dt);
      const sb = spyBalloon.state;
      if (sb.falling || sb.crashedOnGround) {
        sb.smokeTimer -= dt;
        if (sb.smokeTimer <= 0) {
          sb.smokeTimer = sb.falling ? 0.08 : 0.28;
          ctx.vfx.spawnSmoke(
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

      if (emerged && stage === 2) {
        convoySystem.update(dt, elapsed, convoySystem.recoveryTrucks, recoveryIds, heliState);
      }
    },
    onTargetDamage(target, amount, playerPos) {
      target.hp = Math.max(0, target.hp - amount);

      if (target.kind === 'balloon') {
        if (target.hp > 0) return;
        spyBalloon.markDestroyed();
        ctx.vfx.spawnBalloonExplosion(target.position);
        const dist = playerPos ? playerPos.distanceTo(target.position) : 80;
        ctx.onExplosionAudio(dist);
        ctx.addCameraShakeFromDist(dist, 0.5);
        ctx.weapons.clearLock();

        stage = 2;
        ctx.state.stage = 2;
        ctx.state.targetLabel = config.targetLabelByStage[2];
        ctx.state.totalTargets = convoySystem.recoveryTrucks.length;
        ctx.state.remainingTargets = convoySystem.recoveryTrucks.length;
        ctx.state.destroyedTargets = 0;
        convoySystem.setupRecoveryConvoy();
        ctx.showToast(
          'BALLOON DOWN! DIVE & INTERCEPT 4-TRUCK RECOVERY CONVOY (F + SHIFT)',
          7.5
        );
        return;
      }

      convoySystem.alertConvoy(target.convoyId);
      if (target.hp > 0) return;

      convoySystem.markTruckDestroyed(target);
      ctx.vfx.spawnTruckExplosion(target.position, target.isAA);
      const dist = playerPos ? playerPos.distanceTo(target.position) : 60;
      ctx.onExplosionAudio(dist);
      ctx.addCameraShakeFromDist(dist);

      ctx.state.destroyedTargets += 1;
      ctx.state.remainingTargets = Math.max(
        0,
        convoySystem.recoveryTrucks.length - ctx.state.destroyedTargets
      );

      if (ctx.state.remainingTargets === 0) {
        ctx.notifyComplete('SPY BALLOON & RECOVERY CONVOY ELIMINATED · SKY DRIFTER COMPLETE');
      } else {
        const prefix = target.isAA ? 'AA ESCORT DESTROYED' : 'RECOVERY TRUCK DESTROYED';
        ctx.showToast(`${prefix} · ${ctx.state.remainingTargets} REMAINING`, 2.6);
      }
    },
    formatOnScreenLabel(target, distM) {
      if (target.isBalloon) {
        return `BALLOON ${Math.round((target.position.y * FEET_PER_WORLD_UNIT) / 1000)}K FT · ${distM}M`;
      }
      return target.isAA ? `AA ${distM}M` : `${distM}M`;
    },
    formatOffScreenLabel(groupKey, _target, distM) {
      return groupKey === 'BALLOON' ? `BALLOON 93.5K FT · ${distM}M` : `${groupKey} ${distM}M`;
    },
    fillHudMetrics(out, { state, locked, formatTime }) {
      out.targetCountText = String(state.remainingTargets).padStart(2, '0');
      out.targetTotalText = `/ ${state.totalTargets}`;
      out.statusText = state.complete ? 'CLEARED' : locked ? 'LOCKED ' : 'HUNTING';
      out.completeSubtitle = 'SPY BALLOON & RECOVERY CONVOY ELIMINATED';
      out.completeStats = state.complete
        ? `BALLOON + 4 RECOVERY TRUCKS DESTROYED · TIME: ${formatTime(state.elapsedTime)}`
        : '';
      out.retryLabel = config.retryLabel;
    },
    dispose() {
      spyBalloon.dispose();
      convoySystem.dispose();
    },
  };
}
