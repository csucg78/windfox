export const config = {
  id: 'level1',
  mode: 'level1',
  map: 'desert',
  playable: true,
  code: 'MISSION 01',
  title: "JENSEN'S MISTAKE",
  sector: 'MONUMENT CANYON · INTERCEPT CORRIDOR',
  summary:
    'A heavily guarded smuggling convoy (ALPHA) is moving deep through the northern canyon hauling 32,000 black-market H200 GPUs under heavy dual AA gun-truck escort.',
  goals: [
    'Climb out of the Airwolf Lair chimney (HOLD SPACE) & retract landing gear (G)',
    'Search the outer northern canyon to locate and destroy the 6-truck convoy (4 haulers + 2 heavy AA escorts)',
    'LMB/J: 30mm Chain Guns · RMB/K: Hydra Rocket Salvo (Free-Aim) or AGM Missile (Locked)',
  ],
  badge: 'READY',
  badgeClass: 'badge-ready',
  threat: 'HIGH',
  sub: 'NORTHERN CANYON · 1 CONVOY (6 TARGETS)',
  nextMode: 'skydrifter',
  targetLabel: 'TRUCKS',
  retryLabel: 'RELAUNCH FROM LAIR (P)',
  lairPrompt: "MISSION 01 // JENSEN'S MISTAKE — HOLD SPACE TO CLIMB OUT OF THE LAIR",
  emergePrompt: 'CONVOY ALPHA DETECTED IN NORTHERN CANYON — WATCH FOR AA ESCORTS',
};

export async function createController(ctx) {
  const { CHIPS_PER_TRUCK, LEVEL1_CONVOYS, createConvoySystem } = await import(
    '../entities/armyTruck.js'
  );
  const convoySystem = createConvoySystem(
    ctx.missionRoot,
    ctx.getGroundHeight,
    ctx.vfx,
    ctx.weapons
  );
  const convoyIds = LEVEL1_CONVOYS.map((c) => c.id);
  let chipsVaporized = 0;

  return {
    reset() {
      convoySystem.setupLevel1Convoy();
      chipsVaporized = 0;
      ctx.state.chipsVaporized = 0;
      ctx.state.totalTargets = convoySystem.trucks.length;
      ctx.state.remainingTargets = convoySystem.trucks.length;
      ctx.state.targetLabel = config.targetLabel;
    },
    getTargets() {
      return convoySystem.trucks;
    },
    isCombatActive() {
      return true;
    },
    update(dt, heliState, elapsed, emerged) {
      if (emerged) {
        convoySystem.update(dt, elapsed, convoySystem.trucks, convoyIds, heliState);
      }
    },
    onTargetDamage(target, amount, playerPos) {
      target.hp = Math.max(0, target.hp - amount);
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
        convoySystem.trucks.length - ctx.state.destroyedTargets
      );

      let destroyedHaulers = 0;
      for (let i = 0; i < convoySystem.trucks.length; i++) {
        const t = convoySystem.trucks[i];
        if (t.destroyed && !t.isAA) destroyedHaulers += 1;
      }
      chipsVaporized = destroyedHaulers * CHIPS_PER_TRUCK;
      ctx.state.chipsVaporized = chipsVaporized;

      if (ctx.state.remainingTargets === 0) {
        ctx.notifyComplete('CONVOY ELIMINATED · 32,000 ILLEGAL GPUS VAPORIZED');
      } else {
        const prefix = target.isAA ? 'AA ESCORT DESTROYED' : `${target.convoyId} TRUCK VAPORIZED`;
        ctx.showToast(`${prefix} · ${ctx.state.remainingTargets} REMAINING`, 2.6);
      }
    },
    formatOnScreenLabel(target, distM) {
      return target.isAA ? `AA ${distM}M` : `${distM}M`;
    },
    formatOffScreenLabel(groupKey, _target, distM) {
      return `${groupKey} ${distM}M`;
    },
    fillHudMetrics(out, { state, locked, formatTime }) {
      out.targetCountText = String(state.remainingTargets).padStart(2, '0');
      out.targetTotalText = `/ ${state.totalTargets}`;
      out.statusText = state.complete ? 'CLEARED' : locked ? 'LOCKED ' : 'HUNTING';
      out.completeSubtitle = 'CONVOY DESTROYED';
      out.completeStats = state.complete
        ? `ILLEGAL GPUS VAPORIZED: ${chipsVaporized.toLocaleString()} · TIME: ${formatTime(state.elapsedTime)}`
        : '';
      out.retryLabel = config.retryLabel;
    },
    dispose() {
      convoySystem.dispose();
    },
  };
}
