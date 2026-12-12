export const config = {
  id: 'night_exploration',
  mode: 'night_exploration',
  map: 'desert_night',
  playable: true,
  code: 'MISSION 05',
  title: 'NIGHTTIME EXPLORATION',
  sector: 'MONUMENT CANYON · 0200 HRS',
  summary:
    'Night reconnaissance sortie from the Airwolf Lair through the blacked-out Monument Canyon corridors under moonlight and starlight. Engage SLAS (Starlight Amplification System) Night Mode (N) — only operational during night sorties — to amplify ambient starlight a millionfold into 1984 green-phosphor night vision.',
  goals: [
    'Climb out of the Airwolf Lair chimney (HOLD SPACE) into the moonlit night canyon',
    'Navigate between dark sandstone buttes and spires using cockpit CRT avionics & tactical attitude ladder',
    'Press [N] to toggle Airwolf SLAS Night Mode ("turns night into day") — available only on night missions',
    'Toggle External / Cockpit view (TAB) or press ESC to return to Mission Console',
  ],
  badge: 'NIGHT OPS',
  badgeClass: 'badge-ready',
  threat: 'LOW',
  sub: 'MOONLIT CANYON · SLAS NIGHT MODE',
  nextMode: null,
  targetLabel: 'OPTICS',
  retryLabel: 'RELAUNCH FROM LAIR (P)',
  initialToastDuration: 6.5,
  lairPrompt: 'MISSION 05 // NIGHTTIME EXPLORATION — CLIMB OUT OF THE LAIR INTO THE NIGHT CANYON',
  emergePrompt: 'NIGHT CANYON AIRSPACE — PRESS [N] TO ENGAGE SLAS STARLIGHT NIGHT MODE',
};

const EMPTY_TARGETS = [];

export async function createController(ctx) {
  let slasOn = false;

  return {
    reset() {
      slasOn = false;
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
    update(_dt, heliState) {
      slasOn = Boolean(heliState?.slasActive);
    },
    onTargetDamage() {},
    formatOnScreenLabel(_target, distM) {
      return `${distM}M`;
    },
    formatOffScreenLabel(groupKey, _target, distM) {
      return `${groupKey} ${distM}M`;
    },
    fillHudMetrics(out) {
      out.targetCountText = '--';
      out.targetTotalText = slasOn ? 'SLAS' : 'DARK';
      out.statusText = slasOn ? 'SLAS ON' : 'NIGHT  ';
      out.completeSubtitle = '';
      out.completeStats = '';
      out.retryLabel = config.retryLabel;
    },
    dispose() {},
  };
}
