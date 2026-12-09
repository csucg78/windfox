/**
 * 1980s Airwolf CRT Tactical Heading Compass Tape & Heading-Up Circular Radar.
 * Pure Canvas 2D with HiDPI scaling and zero external assets.
 */

const COMPASS_WIDTH = 240;
const COMPASS_HEIGHT = 34;
const COMPASS_HALF_SPAN_DEG = 75;
const RADAR_SIZE = 172;
const DEFAULT_HELIPAD = { x: 0, z: 0 };
const EMPTY_RADAR_CONTACTS = [];
const RADAR_RING_FRACS = [1 / 3, 2 / 3];
const CARDINALS = [
  ['N', 0],
  ['E', 90],
  ['S', 180],
  ['W', 270],
];

const COMPASS_LABELS = new Map([
  [0, 'N'],
  [45, 'NE'],
  [90, 'E'],
  [135, 'SE'],
  [180, 'S'],
  [225, 'SW'],
  [270, 'W'],
  [315, 'NW'],
]);

function normalizeDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

function shortestAngleDiffDeg(targetDeg, originDeg) {
  let diff = normalizeDeg(targetDeg) - normalizeDeg(originDeg);
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return diff;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export class TacticalRadar {
  constructor(compassCanvas, radarCanvas, options = {}) {
    this.compassCanvas = compassCanvas;
    this.radarCanvas = radarCanvas;
    this.rangeMeters = options.rangeMeters ?? 1400;
    this.sweepAngle = 0;
    this.dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.compassCtx = this._setupCanvas(this.compassCanvas, COMPASS_WIDTH, COMPASS_HEIGHT);
    this.radarCtx = this._setupCanvas(this.radarCanvas, RADAR_SIZE, RADAR_SIZE);
    this._proj = { px: 0, py: 0 };

    if (this.compassCtx) {
      this._fadeLeft = this.compassCtx.createLinearGradient(0, 0, 22, 0);
      this._fadeLeft.addColorStop(0, 'rgba(2, 8, 5, 0.92)');
      this._fadeLeft.addColorStop(1, 'rgba(2, 8, 5, 0)');

      this._fadeRight = this.compassCtx.createLinearGradient(COMPASS_WIDTH - 22, 0, COMPASS_WIDTH, 0);
      this._fadeRight.addColorStop(0, 'rgba(2, 8, 5, 0)');
      this._fadeRight.addColorStop(1, 'rgba(2, 8, 5, 0.92)');
    } else {
      this._fadeLeft = null;
      this._fadeRight = null;
    }
  }

  _setupCanvas(canvas, cssWidth, cssHeight) {
    if (!canvas) return null;
    canvas.width = Math.round(cssWidth * this.dpr);
    canvas.height = Math.round(cssHeight * this.dpr);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    return ctx;
  }

  update(dt, heliState, contacts = EMPTY_RADAR_CONTACTS, helipadPos = DEFAULT_HELIPAD, showRadar = true) {
    if (!heliState) return;
    const clampedDt = clamp(dt || 0, 0, 0.05);
    this.sweepAngle = (this.sweepAngle + 1.85 * clampedDt) % (Math.PI * 2);

    const isTurbo = Boolean(heliState.turbo);
    const primary = isTurbo ? '#ffb84d' : '#4dff91';
    const primaryDim = isTurbo ? 'rgba(255, 184, 77, 0.32)' : 'rgba(77, 255, 145, 0.28)';
    const primaryGlow = isTurbo ? 'rgba(255, 184, 77, 0.14)' : 'rgba(77, 255, 145, 0.12)';
    const yaw = Number.isFinite(heliState.yaw) ? heliState.yaw : 0;
    const headingDeg = normalizeDeg((-yaw * 180) / Math.PI);

    if (this.compassCtx) {
      this._drawCompass(
        this.compassCtx,
        heliState,
        headingDeg,
        contacts,
        helipadPos,
        primary,
        primaryDim
      );
    }

    if (showRadar && this.radarCtx) {
      this._drawRadar(
        this.radarCtx,
        heliState,
        contacts,
        helipadPos,
        primary,
        primaryDim,
        primaryGlow
      );
    }
  }

  _drawCompass(ctx, heliState, headingDeg, contacts, helipadPos, primary, primaryDim) {
    const w = COMPASS_WIDTH;
    const h = COMPASS_HEIGHT;
    const cx = w * 0.5;
    const pxPerDeg = (w * 0.5) / COMPASS_HALF_SPAN_DEG;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(2, 8, 5, 0.85)';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = primaryDim;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

    // Baseline
    ctx.beginPath();
    ctx.moveTo(0, h - 1);
    ctx.lineTo(w, h - 1);
    ctx.stroke();

    // Degree ticks across +-75 deg around current heading (batched into 2 strokes)
    const startTick = Math.floor((headingDeg - COMPASS_HALF_SPAN_DEG) / 5) * 5;
    const endTick = Math.ceil((headingDeg + COMPASS_HALF_SPAN_DEG) / 5) * 5;

    ctx.strokeStyle = primaryDim;
    ctx.beginPath();
    for (let rawDeg = startTick; rawDeg <= endTick; rawDeg += 5) {
      const normDeg = normalizeDeg(rawDeg);
      if (normDeg % 15 === 0) continue;
      const x = cx + (rawDeg - headingDeg) * pxPerDeg;
      if (x < -8 || x > w + 8) continue;
      ctx.moveTo(x, h - 5);
      ctx.lineTo(x, h);
    }
    ctx.stroke();

    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.strokeStyle = primary;
    ctx.beginPath();
    for (let rawDeg = startTick; rawDeg <= endTick; rawDeg += 5) {
      const normDeg = normalizeDeg(rawDeg);
      if (normDeg % 15 !== 0) continue;
      const x = cx + (rawDeg - headingDeg) * pxPerDeg;
      if (x < -8 || x > w + 8) continue;
      ctx.moveTo(x, h - 10);
      ctx.lineTo(x, h);
      const label = COMPASS_LABELS.get(normDeg) ?? String(normDeg).padStart(3, '0');
      ctx.fillStyle = COMPASS_LABELS.has(normDeg) ? '#ffe09e' : primary;
      ctx.fillText(label, x, 9);
    }
    ctx.stroke();

    // Lair Helipad bearing diamond along upper rim
    if (helipadPos) {
      const hdx = helipadPos.x - heliState.position.x;
      const hdz = helipadPos.z - heliState.position.z;
      if (hdx * hdx + hdz * hdz > 64) {
        const helipadBearing = normalizeDeg((Math.atan2(hdx, -hdz) * 180) / Math.PI);
        const rel = clamp(
          shortestAngleDiffDeg(helipadBearing, headingDeg),
          -COMPASS_HALF_SPAN_DEG + 4,
          COMPASS_HALF_SPAN_DEG - 4
        );
        const hx = cx + rel * pxPerDeg;
        ctx.fillStyle = '#4dff91';
        ctx.beginPath();
        ctx.moveTo(hx, 2);
        ctx.lineTo(hx + 3.5, 5.5);
        ctx.lineTo(hx, 9);
        ctx.lineTo(hx - 3.5, 5.5);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Alive convoy truck bearing carets along top edge
    for (const c of contacts) {
      if (c.destroyed) continue;
      const dx = c.x - heliState.position.x;
      const dz = c.z - heliState.position.z;
      const bearing = normalizeDeg((Math.atan2(dx, -dz) * 180) / Math.PI);
      const rel = clamp(
        shortestAngleDiffDeg(bearing, headingDeg),
        -COMPASS_HALF_SPAN_DEG + 4,
        COMPASS_HALF_SPAN_DEG - 4
      );
      const tx = cx + rel * pxPerDeg;
      ctx.fillStyle = c.isLocked ? '#ffb84d' : '#ff6b57';
      ctx.beginPath();
      ctx.moveTo(tx, 7);
      ctx.lineTo(tx - 3.5, 2);
      ctx.lineTo(tx + 3.5, 2);
      ctx.closePath();
      ctx.fill();
    }

    // Fixed top-center lubber pointer (downward triangle)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, 8);
    ctx.lineTo(cx - 4.5, 1.5);
    ctx.lineTo(cx + 4.5, 1.5);
    ctx.closePath();
    ctx.fill();

    // Cached side edge fade masks
    if (this._fadeLeft) {
      ctx.fillStyle = this._fadeLeft;
      ctx.fillRect(1, 1, 22, h - 2);
    }
    if (this._fadeRight) {
      ctx.fillStyle = this._fadeRight;
      ctx.fillRect(w - 22, 1, 21, h - 2);
    }

    // Crisp inverted flight warning badge on top-left corner of compass tape
    if (heliState.inverted) {
      const bx = 5;
      const by = 3;
      const bw = 24;
      const bh = 11;
      ctx.fillStyle = 'rgba(34, 8, 6, 0.92)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = '#ff6b57';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      ctx.fillStyle = '#ff8c78';
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('INV', bx + bw * 0.5, by + bh * 0.5 + 0.5);
    }
  }

  _projectLocal(heliState, cosY, sinY, radius, cx, cy, wx, wz) {
    const dx = wx - heliState.position.x;
    const dz = wz - heliState.position.z;
    const localRight = dx * cosY - dz * sinY;
    const localForward = -dx * sinY - dz * cosY;
    let nx = localRight / this.rangeMeters;
    let ny = localForward / this.rangeMeters;
    const mag = Math.hypot(nx, ny);
    if (mag > 0.95) {
      nx = (nx / mag) * 0.95;
      ny = (ny / mag) * 0.95;
    }
    this._proj.px = cx + nx * radius;
    this._proj.py = cy - ny * radius;
  }

  _drawRadar(ctx, heliState, contacts, helipadPos, primary, primaryDim, primaryGlow) {
    const size = RADAR_SIZE;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const radius = size * 0.5 - 14;

    ctx.clearRect(0, 0, size, size);

    // Circular CRT background
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(2, 8, 5, 0.88)';
    ctx.fill();
    ctx.clip();

    // Phosphor rotating sweep trail (~36 deg wedge)
    const sweepStart = this.sweepAngle - Math.PI / 2;
    const wedgeSpan = (36 * Math.PI) / 180;
    for (let step = 0; step < 6; step++) {
      const frac = 1 - step / 6;
      const a0 = sweepStart - (step + 1) * (wedgeSpan / 6);
      const a1 = sweepStart - step * (wedgeSpan / 6);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, a0, a1);
      ctx.closePath();
      ctx.fillStyle = primaryGlow;
      ctx.globalAlpha = frac * 0.75;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Bright leading sweep ray
    ctx.strokeStyle = primary;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweepStart) * radius, cy + Math.sin(sweepStart) * radius);
    ctx.stroke();

    // Range rings (300m, 600m) + crosshairs
    ctx.strokeStyle = primaryDim;
    ctx.lineWidth = 1;
    for (let i = 0; i < RADAR_RING_FRACS.length; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius * RADAR_RING_FRACS[i], 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();

    const yaw = Number.isFinite(heliState.yaw) ? heliState.yaw : 0;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    // Lair Helipad ("H")
    if (helipadPos) {
      this._projectLocal(heliState, cosY, sinY, radius, cx, cy, helipadPos.x, helipadPos.z);
      const { px, py } = this._proj;
      ctx.fillStyle = 'rgba(4, 18, 10, 0.9)';
      ctx.strokeStyle = primary;
      ctx.lineWidth = 1;
      ctx.fillRect(px - 5, py - 5, 10, 10);
      ctx.strokeRect(px - 5, py - 5, 10, 10);
      ctx.fillStyle = primary;
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('H', px, py + 0.5);
    }

    // Contacts: batch destroyed X wrecks in one path, then draw active haulers & AA gun-trucks
    ctx.strokeStyle = 'rgba(180, 130, 110, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    let hasDestroyed = false;
    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      if (!c.destroyed) continue;
      hasDestroyed = true;
      this._projectLocal(heliState, cosY, sinY, radius, cx, cy, c.x, c.z);
      const { px, py } = this._proj;
      ctx.moveTo(px - 2.5, py - 2.5);
      ctx.lineTo(px + 2.5, py + 2.5);
      ctx.moveTo(px + 2.5, py - 2.5);
      ctx.lineTo(px - 2.5, py + 2.5);
    }
    if (hasDestroyed) {
      ctx.stroke();
    }

    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      if (c.destroyed) continue;
      this._projectLocal(heliState, cosY, sinY, radius, cx, cy, c.x, c.z);
      const { px, py } = this._proj;

      if (c.isAA) {
        ctx.fillStyle = c.isLocked ? '#ffe082' : '#ffb84d';
        ctx.beginPath();
        ctx.moveTo(px, py - 4.2);
        ctx.lineTo(px + 3.8, py + 3.0);
        ctx.lineTo(px - 3.8, py + 3.0);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = c.isLocked ? '#ffb84d' : '#ff5a47';
        ctx.beginPath();
        ctx.arc(px, py, c.isLocked ? 3.5 : 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      if (c.isLocked) {
        ctx.strokeStyle = '#ffb84d';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(px, py, 6.2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Center WindFox heading chevron
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 5.5);
    ctx.lineTo(cx + 4, cy + 4);
    ctx.lineTo(cx, cy + 2);
    ctx.lineTo(cx - 4, cy + 4);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    // Outer perimeter ring
    ctx.strokeStyle = primary;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Rotating N / E / S / W markers around perimeter (heading-up aligned)
    const headingDeg = (-yaw * 180) / Math.PI;
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < CARDINALS.length; i++) {
      const [label, worldDeg] = CARDINALS[i];
      const relRad = ((worldDeg - headingDeg) * Math.PI) / 180;
      const angle = relRad - Math.PI / 2;
      const lx = cx + Math.cos(angle) * (radius + 8.5);
      const ly = cy + Math.sin(angle) * (radius + 8.5);
      ctx.fillStyle = label === 'N' ? '#ffe09e' : primary;
      ctx.fillText(label, lx, ly);
    }
  }
}
