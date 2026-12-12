/**
 * Pooled, dirty-checked 2D screen-space target bracket / offscreen chevron
 * manager for the Airwolf HUD (GPU scaleX health bars, zero per-frame DOM thrash).
 */
export class HudTargetMarkers {
  constructor(containerEl) {
    this._containerEl = containerEl || null;
    this._markerNodes = new Map();
    this._markerNodeList = [];
    this._activeMarkerIds = new Set();
  }

  _getNode(id) {
    let entry = this._markerNodes.get(id);
    if (entry) return entry;

    const el = document.createElement('div');
    el.className = 'target-marker';
    el.innerHTML =
      '<div class="target-diamond"></div>' +
      '<div class="target-chevron"></div>' +
      '<div class="target-tag"></div>' +
      '<div class="target-hp"><div class="target-hp-fill"></div></div>';
    if (this._containerEl) {
      this._containerEl.appendChild(el);
    }

    entry = {
      id,
      el,
      chevron: el.querySelector('.target-chevron'),
      tag: el.querySelector('.target-tag'),
      hpFill: el.querySelector('.target-hp-fill'),
      lastDisplay: '',
      lastTransform: '',
      lastTag: '',
      lastHpTransform: '',
      lastLocked: false,
      lastAA: false,
      lastOffscreen: false,
      lastChevronRot: '',
    };
    this._markerNodes.set(id, entry);
    this._markerNodeList.push(entry);
    return entry;
  }

  update(markers) {
    this._activeMarkerIds.clear();
    for (let i = 0; i < markers.length; i++) {
      const m = markers[i];
      this._activeMarkerIds.add(m.id);
      const node = this._getNode(m.id);
      if (node.lastDisplay !== 'block') {
        node.lastDisplay = 'block';
        node.el.style.display = 'block';
      }
      const transformStr = `translate3d(${m.sx.toFixed(1)}px, ${m.sy.toFixed(1)}px, 0)`;
      if (transformStr !== node.lastTransform) {
        node.lastTransform = transformStr;
        node.el.style.transform = transformStr;
      }
      if (m.isLocked !== node.lastLocked) {
        node.lastLocked = m.isLocked;
        node.el.classList.toggle('is-locked', m.isLocked);
      }
      const isAA = Boolean(m.isAA);
      if (isAA !== node.lastAA) {
        node.lastAA = isAA;
        node.el.classList.toggle('is-aa', isAA);
      }
      const offscreen = !m.onScreen;
      if (offscreen !== node.lastOffscreen) {
        node.lastOffscreen = offscreen;
        node.el.classList.toggle('is-offscreen', offscreen);
      }
      if (offscreen) {
        const deg = ((m.edgeAngle * 180) / Math.PI + 45).toFixed(1);
        const rotStr = `rotate(${deg}deg)`;
        if (rotStr !== node.lastChevronRot) {
          node.lastChevronRot = rotStr;
          node.chevron.style.transform = rotStr;
        }
      }
      const tagStr = m.label || (m.isLocked ? `LOCK ${m.distMeters}M` : `${m.distMeters}M`);
      if (tagStr !== node.lastTag) {
        node.lastTag = tagStr;
        node.tag.textContent = tagStr;
      }
      const hpScale = Math.max(0, Math.min(1, Math.round(m.hpRatio * 100) * 0.01));
      const hpStr = `scaleX(${hpScale})`;
      if (hpStr !== node.lastHpTransform) {
        node.lastHpTransform = hpStr;
        node.hpFill.style.transform = hpStr;
      }
    }

    for (let i = 0; i < this._markerNodeList.length; i++) {
      const node = this._markerNodeList[i];
      if (!this._activeMarkerIds.has(node.id) && node.lastDisplay !== 'none') {
        node.lastDisplay = 'none';
        node.el.style.display = 'none';
      }
    }
  }

  dispose() {
    this._markerNodes.clear();
    this._markerNodeList.length = 0;
    this._activeMarkerIds.clear();
    if (this._containerEl) {
      this._containerEl.innerHTML = '';
    }
  }
}
