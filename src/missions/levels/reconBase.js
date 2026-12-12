const EMPTY_TARGETS = [];

/**
 * Shared controller factory for non-combat reconnaissance / exploration sorties
 * (Free Flight Canyon Recon and Nighttime Exploration).
 */
export function createReconController(ctx, config, { onUpdate = null, getHudTexts = null } = {}) {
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
    update(dt, heliState) {
      if (onUpdate) onUpdate(dt, heliState);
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
      if (getHudTexts) {
        const texts = getHudTexts();
        out.targetTotalText = texts.targetTotalText;
        out.statusText = texts.statusText;
      } else {
        out.targetTotalText = 'RECON';
        out.statusText = 'RECON  ';
      }
      out.completeSubtitle = '';
      out.completeStats = '';
      out.retryLabel = config.retryLabel;
    },
    dispose() {},
  };
}
