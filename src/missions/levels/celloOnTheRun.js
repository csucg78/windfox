export const config = {
  id: 'cello',
  mode: 'cello',
  map: 'lake',
  playable: true,
  code: 'MISSION 04',
  title: 'CELLO ON THE RUN',
  sector: "LAKE HEMET · HAWKE'S CABIN",
  summary:
    "Someone has stolen Stringfellow Hawke's priceless cello from his lakeside cabin! Launch from the cabin clearing, pursue the getaway pickup along the forest shoreline road, rattle the thief with warning shots around the truck (do NOT shoot the vehicle!), then swoop low ahead of the hood to block the road and force him into the woods.",
  goals: [
    'Take off from Hawke’s lakeside cabin clearing & chase the fleeing pickup along the shore road',
    'Intimidate the thief by firing warning bursts around the truck (keep the vehicle intact!)',
    'Once panicked (75%+ FEAR), hover low in front of the truck to block the road until he flees',
  ],
  badge: 'READY',
  badgeClass: 'badge-ready',
  threat: 'LOW',
  sub: "ALPINE LAKE · RECOVER HAWKE'S CELLO",
  nextMode: null,
  targetLabel: 'PANIC',
  retryLabel: 'RETRY MISSION (P)',
  lairPrompt: 'MISSION 04 // CELLO ON THE RUN — LIFT OFF & PURSUE THE GETAWAY PICKUP',
  emergePrompt:
    "CELLO THIEF FLEEING ALONG LAKE ROAD — FIRE WARNING SHOTS AROUND TRUCK (DON'T HIT IT!), THEN BLOCK ROAD",
};

export async function createController(ctx) {
  const { createCelloThiefEntity } = await import('../entities/celloThief.js');
  const celloThief = createCelloThiefEntity(ctx.missionRoot, ctx.getGroundHeight);
  const targets = [celloThief.state];
  let lastWarningToastTime = -10;
  let lastBlockWarnTime = -10;
  let integrity = 100;

  return {
    reset() {
      lastWarningToastTime = -10;
      lastBlockWarnTime = -10;
      integrity = 100;
      celloThief.reset();
      celloThief.setVisible(true);
      ctx.state.totalTargets = 100;
      ctx.state.remainingTargets = 0;
      ctx.state.targetLabel = config.targetLabel;
    },
    getTargets() {
      return targets;
    },
    isCombatActive() {
      return true;
    },
    shouldIgnoreSplash(_target, radius) {
      // Ignore 30mm cannon ground-splash on the cello pickup so warning shots don't chip it
      return radius <= 7;
    },
    onNearImpact(impactPos, projType) {
      const warnRes = celloThief.registerWarningShot(impactPos, projType);
      if (!warnRes.counted) return;

      if (warnRes.justIntimidated) {
        ctx.showToast(
          'THIEF PANICKED! SWOOP LOW IN FRONT OF THE TRUCK TO BLOCK THE ROAD!',
          6.5
        );
        lastWarningToastTime = ctx.state.elapsedTime;
      } else if (
        celloThief.state.intimidation < 0.75 &&
        ctx.state.elapsedTime - lastWarningToastTime >= 2.2
      ) {
        ctx.showToast('WARNING SHOTS EFFECTIVE — THIEF IS PANICKING!', 2.6);
        lastWarningToastTime = ctx.state.elapsedTime;
      }
    },
    onTargetDamage(target, amount, playerPos) {
      target.hp = Math.max(0, target.hp - amount);
      integrity = Math.max(0, Math.round((target.hp / target.maxHp) * 100));
      if (ctx.state.complete || ctx.state.failed) return;

      if (target.hp <= 0) {
        celloThief.markDestroyed();
        ctx.vfx.spawnTruckExplosion(target.position, false);
        const dist = playerPos ? playerPos.distanceTo(target.position) : 60;
        ctx.onExplosionAudio(dist);
        ctx.addCameraShakeFromDist(dist);
        ctx.notifyFailed(
          "STRINGFELLOW'S CELLO DESTROYED — DO NOT SHOOT THE VEHICLE",
          'MISSION FAILED — CELLO DESTROYED'
        );
      } else {
        ctx.showToast("WATCH YOUR FIRE! YOU'RE DAMAGING STRINGFELLOW'S CELLO!", 3.2);
      }
    },
    update(dt, heliState) {
      const res = celloThief.update(dt, heliState);
      const ct = celloThief.state;
      const playerPos = heliState.position;
      integrity = Math.max(0, Math.round((ct.hp / ct.maxHp) * 100));

      const rdx = ct.position.x - playerPos.x;
      const rdz = ct.position.z - playerPos.z;
      const dSq = rdx * rdx + rdz * rdz;

      if (ct.destroyed) {
        if (dSq < 902500) {
          ct.smokeTimer -= dt;
          if (ct.smokeTimer <= 0) {
            ct.smokeTimer = 0.28 + Math.random() * 0.2;
            ctx.vfx.spawnSmoke(
              ct.position.x + (Math.random() - 0.5) * 1.2,
              ct.position.y + 1.8,
              ct.position.z + (Math.random() - 0.5) * 1.2,
              1.35,
              true,
              3.2,
              2.5,
              true
            );
          }
        }
      } else if (ct.speed > 4 && dSq < 360000) {
        ct.dustTimer -= dt;
        if (ct.dustTimer <= 0) {
          ct.dustTimer = ct.phase === 'blocking' ? 0.14 : 0.24;
          ctx.vfx.spawnSmoke(
            ct.position.x + (Math.random() - 0.5) * 1.1,
            ct.position.y + 0.35,
            ct.position.z + (Math.random() - 0.5) * 1.1,
            ct.phase === 'blocking' ? 1.05 : 0.72,
            false,
            1.45,
            0.55,
            false
          );
        }
      }

      if (
        res.blockedTooEarly &&
        !ctx.state.complete &&
        !ctx.state.failed &&
        ctx.state.elapsedTime - lastBlockWarnTime >= 2.6
      ) {
        lastBlockWarnTime = ctx.state.elapsedTime;
        ctx.showToast(
          "HE'S NOT SCARED ENOUGH! FIRE WARNING SHOTS AROUND THE TRUCK FIRST!",
          3.2
        );
      }
      if (res.justAbandoned && !ctx.state.failed) {
        ctx.showToast('THIEF ABANDONED THE TRUCK AND FLED INTO THE FOREST!', 4.0);
      }
      if (res.justCompleted && !ctx.state.complete && !ctx.state.failed) {
        ctx.state.remainingTargets = 0;
        ctx.state.destroyedTargets = 1;
        ctx.notifyComplete("THIEF FLED INTO THE FOREST · STRINGFELLOW'S CELLO RECOVERED!");
      }
    },
    formatOnScreenLabel(target, distM) {
      if (target.phase === 'abandoning') return 'BAILING OUT!';
      if (target.phase === 'blocking') return `STOPPING! ${distM}M`;
      if (target.intimidation >= 0.75) return `BLOCK ROAD! ${distM}M`;
      return `THIEF ${Math.round(target.intimidation * 100)}% · ${distM}M`;
    },
    formatOffScreenLabel(_groupKey, target, distM) {
      if (target.phase === 'abandoning') return 'BAILING OUT!';
      if (target.intimidation >= 0.75) return `BLOCK ROAD! ${distM}M`;
      return `THIEF ${Math.round(target.intimidation * 100)}% · ${distM}M`;
    },
    fillHudMetrics(out, { state, formatTime }) {
      const ct = celloThief.state;
      out.targetCountText = String(Math.min(99, Math.round((ct.intimidation || 0) * 100))).padStart(
        2,
        '0'
      );
      out.targetTotalText = '%';
      out.statusText = state.complete
        ? 'FLED   '
        : ct.phase === 'abandoning'
          ? 'BAILING'
          : ct.phase === 'blocking'
            ? 'STOPPNG'
            : (ct.intimidation || 0) >= 0.75
              ? 'BLOCK! '
              : 'CHASE  ';
      out.completeSubtitle = "STRINGFELLOW'S CELLO RECOVERED INTACT";
      out.completeStats = state.complete
        ? `THIEF FLED INTO FOREST · CELLO INTEGRITY: ${integrity}% · TIME: ${formatTime(state.elapsedTime)}`
        : '';
      out.retryLabel = config.retryLabel;
    },
    dispose() {
      celloThief.dispose();
    },
  };
}
