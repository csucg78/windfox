export const config = {
  id: 'freeflight',
  mode: 'freeflight',
  map: 'desert',
  playable: true,
  code: 'FREE FLIGHT',
  title: 'CANYON RECON',
  sector: 'MONUMENT CANYON · OPEN AIRSPACE',
  summary:
    'Unrestricted tactical flight sortie from the Airwolf Lair. Test Mach-1 761 MPH turbojet runs, 360° loop-the-loops (Hold F + S), barrel rolls (Hold F + Q/E), Mouse-Cyclic (B), or full ACRO mode (H) with no enemy convoys.',
  goals: [
    'Climb out of the Airwolf Lair chimney (HOLD SPACE) & retract landing gear (G)',
    'Hold F for 761 MPH level Turbo, F + S for a 360° loop-the-loop, or F + Q/E to barrel roll',
    'Press H for full ACRO mode, or B to toggle Mouse-Cyclic virtual flight stick',
    'Toggle External / Cockpit view (TAB) & press ESC to return to Mission Console',
  ],
  badge: 'SANDBOX',
  badgeClass: 'badge-sandbox',
  threat: 'NONE',
  sub: 'OPEN FLIGHT · LAIR & CANYONS',
  nextMode: null,
  targetLabel: 'MODE',
  retryLabel: 'RELAUNCH FROM LAIR (P)',
  initialToastDuration: 6.5,
  lairPrompt: 'FREE FLIGHT // CANYON RECON — CLIMB OUT OF THE LAIR (HOLD SPACE)',
  emergePrompt: 'FREE FLIGHT // CANYON RECON — WEAPONS HOT · PRESS ESC FOR MENU',
};

const EMPTY_TARGETS = [];

export async function createController(ctx) {
  return {
    reset() {
      ctx.state.totalTargets = 0;
      ctx.state.remainingTargets = 0;
      ctx.state.targetLabel = config.targetLabel;
    },
    getTargets() {
      return EMPTY_TARGETS;
    },
    isCombatActive() {
      return false;
    },
    update() {},
    onTargetDamage() {},
    formatOnScreenLabel(_target, distM) {
      return `${distM}M`;
    },
    formatOffScreenLabel(groupKey, _target, distM) {
      return `${groupKey} ${distM}M`;
    },
    fillHudMetrics(out) {
      out.targetCountText = '--';
      out.targetTotalText = 'RECON';
      out.statusText = 'RECON  ';
      out.completeSubtitle = '';
      out.completeStats = '';
      out.retryLabel = config.retryLabel;
    },
    dispose() {},
  };
}
