/**
 * 1980s CRT Phosphor Artificial Horizon / Pitch Ladder & 3D Flight Path Marker.
 * HiDPI Canvas 2D renderer with zero per-frame heap allocations or closures.
 */

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

// Pre-allocated pitch ladder rung table (no per-frame array allocations)
const PITCH_RUNGS = [
  { deg: 90, label: '+90' },
  { deg: 60, label: '+60' },
  { deg: 45, label: '+45' },
  { deg: 30, label: '+30' },
  { deg: 15, label: '+15' },
  { deg: -15, label: '-15' },
  { deg: -30, label: '-30' },
  { deg: -45, label: '-45' },
  { deg: -60, label: '-60' },
  { deg: -90, label: '-90' },
];

const BANK_TICKS_DEG = [-60, -45, -30, -15, 0, 15, 30, 45, 60];
const DASH_NEG = [5, 4];
const DASH_NONE = [];

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export class AttitudeHud {
  /**
   * @param {HTMLCanvasElement|null} canvas
   */
  constructor(canvas) {
    this.canvas = canvas || null;
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.smoothedAlpha = 0.22;
    this.lastHorizonAngle = 0;
    this.lastTimestamp = 0;
    this.hasCleared = false;

    if (typeof window !== 'undefined') {
      this.resize(window.innerWidth || 1280, window.innerHeight || 720);
    }
  }

  /**
   * Resize backing buffer for crisp HiDPI rendering (DPR capped at 2).
   * @param {number} width
   * @param {number} height
   */
  resize(width, height) {
    const w = Math.max(1, Math.round(width || 1));
    const h = Math.max(1, Math.round(height || 1));
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.width = w;
    this.height = h;
    this.dpr = dpr;

    if (this.canvas) {
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (this.canvas.width !== targetW) this.canvas.width = targetW;
      if (this.canvas.height !== targetH) this.canvas.height = targetH;
      if (this.ctx) {
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }
  }

  /**
   * Render artificial horizon, roll bank arc, pitch ladder, and 3D FPM.
   * @param {Object} heliState
   * @param {string} [viewMode='external']
   */
  update(heliState, viewMode = 'external') {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    if (w <= 0 || h <= 0) return;

    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    const dt =
      this.lastTimestamp > 0 && now > this.lastTimestamp
        ? Math.min(0.05, (now - this.lastTimestamp) * 0.001)
        : 1 / 60;
    this.lastTimestamp = now;

    if (!heliState || heliState.crashed || (heliState.inLair && heliState.landed)) {
      if (!this.hasCleared) {
        ctx.clearRect(0, 0, w, h);
        this.hasCleared = true;
      }
      this.smoothedAlpha = 0.22;
      this.lastHorizonAngle = 0;
      return;
    }

    this.hasCleared = false;
    ctx.clearRect(0, 0, w, h);

    // Extract aircraft basis vectors from quaternion orientation (or pitch/roll fallback)
    let fx = 0;
    let fy = 0;
    let fz = -1;
    let ux = 0;
    let uy = 1;
    let uz = 0;
    let rx = 1;
    let ry = 0;
    let rz = 0;

    const q = heliState.orientation;
    if (
      q &&
      Number.isFinite(q.x) &&
      Number.isFinite(q.y) &&
      Number.isFinite(q.z) &&
      Number.isFinite(q.w)
    ) {
      const qLen = Math.hypot(q.x, q.y, q.z, q.w) || 1;
      const invQ = 1 / qLen;
      const qx = q.x * invQ;
      const qy = q.y * invQ;
      const qz = q.z * invQ;
      const qw = q.w * invQ;

      // localRight = (1, 0, 0) rotated by q
      rx = 1 - 2 * (qy * qy + qz * qz);
      ry = 2 * (qx * qy + qw * qz);
      rz = 2 * (qx * qz - qw * qy);

      // localUp = (0, 1, 0) rotated by q
      ux = 2 * (qx * qy - qw * qz);
      uy = 1 - 2 * (qx * qx + qz * qz);
      uz = 2 * (qy * qz + qw * qx);

      // localFwd = (0, 0, -1) rotated by q
      fx = -2 * (qx * qz + qw * qy);
      fy = 2 * (qw * qx - qy * qz);
      fz = 2 * (qx * qx + qy * qy) - 1;
    } else {
      const p = Number.isFinite(heliState.pitch) ? heliState.pitch : 0;
      const r = Number.isFinite(heliState.roll) ? heliState.roll : 0;
      const cp = Math.cos(p);
      const sp = Math.sin(p);
      const cr = Math.cos(r);
      const sr = Math.sin(r);

      fx = 0;
      fy = sp;
      fz = -cp;
      rx = cr;
      ry = sr;
      rz = 0;
      ux = -sr * cp;
      uy = cr * cp;
      uz = sp;
    }

    const pitchRad = Math.asin(clamp(fy, -1, 1));
    const pitchDeg = pitchRad * RAD_TO_DEG;

    const rollDenom = Math.hypot(ry, uy);
    let horizonAngle = this.lastHorizonAngle;
    if (rollDenom > 1e-3) {
      horizonAngle = Math.atan2(ry, uy);
      this.lastHorizonAngle = horizonAngle;
    }

    const inverted = Boolean(heliState.inverted) || uy < -0.15;
    const turbo = Boolean(heliState.turbo);
    const gLoad = Number.isFinite(heliState.gLoad) ? heliState.gLoad : 1.0;
    const extremeG = gLoad >= 3.5 || gLoad <= -0.5;
    const fallbackPitch = Number.isFinite(heliState.pitch) ? heliState.pitch : pitchRad;
    const fallbackRoll = Number.isFinite(heliState.roll) ? heliState.roll : horizonAngle;

    // Smart clutter fade: subtle at calm hover, full clarity during maneuvers/cockpit/acro/turbo
    const activeClutter =
      Math.abs(pitchRad) > 0.21 ||
      Math.abs(fallbackPitch) > 0.21 ||
      Math.abs(horizonAngle) > 0.31 ||
      Math.abs(fallbackRoll) > 0.31 ||
      inverted ||
      turbo ||
      viewMode === 'cockpit' ||
      heliState.flightMode === 'acro' ||
      Boolean(heliState.acroActive);

    const targetAlpha = activeClutter ? 0.84 : 0.22;
    this.smoothedAlpha += (targetAlpha - this.smoothedAlpha) * (1 - Math.exp(-8.5 * dt));

    // 1980s CRT phosphor palette
    let strokeColor = '#4dff91';
    let dimColor = 'rgba(77, 255, 145, 0.52)';
    if (extremeG) {
      strokeColor = '#ff6b57';
      dimColor = 'rgba(255, 107, 87, 0.65)';
    } else if (inverted) {
      strokeColor = '#ff8c42';
      dimColor = 'rgba(255, 140, 66, 0.65)';
    } else if (turbo) {
      strokeColor = '#ffb84d';
      dimColor = 'rgba(255, 184, 77, 0.58)';
    }

    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const ladderR = clamp(minDim * 0.23, 98, 172);
    const bankR = ladderR + 15;
    const pxPerDeg = clamp(minDim * 0.0056, 3.0, 5.2);
    const pxPerRad = pxPerDeg * RAD_TO_DEG;

    ctx.save();
    ctx.globalAlpha = this.smoothedAlpha;
    ctx.strokeStyle = strokeColor;
    ctx.fillStyle = strokeColor;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Roll Bank Arc near top
    this._drawBankArc(ctx, cx, cy, bankR, horizonAngle, strokeColor, dimColor);

    // 2. Clipped Rotating Pitch Ladder + Horizon
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, ladderR, 0, Math.PI * 2);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate(horizonAngle);

    // Horizon line (0 deg) with center reticle gap
    const horizonHalfW = ladderR * 0.84;
    const centerGap = 32;
    ctx.lineWidth = 1.6;
    ctx.setLineDash(DASH_NONE);
    ctx.strokeStyle = strokeColor;
    ctx.beginPath();
    const hy = pitchDeg * pxPerDeg; // -(0 - pitchDeg) * pxPerDeg
    if (Math.abs(hy) <= ladderR + 12) {
      ctx.moveTo(-horizonHalfW, hy);
      ctx.lineTo(-centerGap, hy);
      ctx.moveTo(centerGap, hy);
      ctx.lineTo(horizonHalfW, hy);
      // Small downward horizon end ticks
      ctx.moveTo(-horizonHalfW, hy);
      ctx.lineTo(-horizonHalfW, hy + 6);
      ctx.moveTo(horizonHalfW, hy);
      ctx.lineTo(horizonHalfW, hy + 6);
    }
    ctx.stroke();

    // Pitch rungs (+15..+90 solid, -15..-90 dashed)
    const rungOuter = clamp(ladderR * 0.44, 48, 76);
    const rungInner = 25;
    ctx.font = 'bold 10px "SF Mono", Menlo, Monaco, Consolas, monospace';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < PITCH_RUNGS.length; i++) {
      const rung = PITCH_RUNGS[i];
      const ryPos = -(rung.deg - pitchDeg) * pxPerDeg;
      if (Math.abs(ryPos) > ladderR + 14) continue;

      const isPositive = rung.deg > 0;
      const tickDir = isPositive ? 5 : -5;

      ctx.lineWidth = 1.35;
      ctx.strokeStyle = strokeColor;
      ctx.setLineDash(isPositive ? DASH_NONE : DASH_NEG);
      ctx.beginPath();
      ctx.moveTo(-rungOuter, ryPos);
      ctx.lineTo(-rungInner, ryPos);
      ctx.moveTo(rungInner, ryPos);
      ctx.lineTo(rungOuter, ryPos);
      ctx.stroke();

      // Solid inward ticks pointing toward horizon
      ctx.setLineDash(DASH_NONE);
      ctx.beginPath();
      ctx.moveTo(-rungOuter, ryPos);
      ctx.lineTo(-rungOuter, ryPos + tickDir);
      ctx.moveTo(rungOuter, ryPos);
      ctx.lineTo(rungOuter, ryPos + tickDir);
      ctx.stroke();

      ctx.textAlign = 'right';
      ctx.fillText(rung.label, -rungOuter - 5, ryPos);
      ctx.textAlign = 'left';
      ctx.fillText(rung.label, rungOuter + 5, ryPos);
    }

    ctx.restore();

    // 3. 3D Velocity Vector / Flight Path Marker (when speed > 6 m/s)
    const vel = heliState.velocity;
    const speed = Number.isFinite(heliState.speed) ? heliState.speed : 0;
    if (vel && speed > 6) {
      const vx = vel.x;
      const vy = vel.y;
      const vz = vel.z;
      const vFwd = vx * fx + vy * fy + vz * fz;
      const vRight = vx * rx + vy * ry + vz * rz;
      const vUp = vx * ux + vy * uy + vz * uz;

      const fwdSafe = vFwd > 0.6 ? vFwd : 0.6;
      const angRight = Math.atan2(vRight, fwdSafe);
      const angUp = Math.atan2(vUp, fwdSafe);

      let dx = angRight * pxPerRad;
      let dy = -angUp * pxPerRad;
      const maxFpmR = ladderR - 8;
      const dist = Math.hypot(dx, dy);
      if (dist > maxFpmR && dist > 1e-4) {
        const scale = maxFpmR / dist;
        dx *= scale;
        dy *= scale;
      }

      ctx.save();
      ctx.translate(cx + dx, cy + dy);
      ctx.rotate(horizonAngle);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = strokeColor;
      if (vFwd <= 0.6) {
        ctx.setLineDash(DASH_NEG);
      } else {
        ctx.setLineDash(DASH_NONE);
      }

      // Circle + wings + vertical tail fin
      ctx.beginPath();
      ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
      ctx.moveTo(-14, 0);
      ctx.lineTo(-5.5, 0);
      ctx.moveTo(5.5, 0);
      ctx.lineTo(14, 0);
      ctx.moveTo(0, -5.5);
      ctx.lineTo(0, -11.5);
      ctx.stroke();
      ctx.restore();
    }

    // 4. Inverted flight warning badge
    if (inverted) {
      ctx.save();
      const tagY = cy + 44;
      ctx.globalAlpha = Math.max(this.smoothedAlpha, 0.9);
      ctx.fillStyle = 'rgba(18, 6, 4, 0.78)';
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.4;
      ctx.fillRect(cx - 21, tagY - 9, 42, 18);
      ctx.strokeRect(cx - 21, tagY - 9, 42, 18);

      ctx.fillStyle = strokeColor;
      ctx.font = 'bold 11px "SF Mono", Menlo, Monaco, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('INV', cx, tagY + 0.5);
      ctx.restore();
    }

    ctx.restore();
  }

  _drawBankArc(ctx, cx, cy, radius, horizonAngle, strokeColor, dimColor) {
    const halfSpan = 60 * DEG_TO_RAD;
    const baseAngle = -Math.PI * 0.5;

    ctx.save();
    ctx.lineWidth = 1.15;
    ctx.strokeStyle = dimColor;
    ctx.setLineDash(DASH_NONE);

    // Arc span (-60 deg to +60 deg around top)
    ctx.beginPath();
    ctx.arc(cx, cy, radius, baseAngle - halfSpan, baseAngle + halfSpan);
    ctx.stroke();

    // Tick marks at 0, ±15, ±30, ±45, ±60
    ctx.strokeStyle = strokeColor;
    ctx.beginPath();
    for (let i = 0; i < BANK_TICKS_DEG.length; i++) {
      const deg = BANK_TICKS_DEG[i];
      const ang = baseAngle + deg * DEG_TO_RAD;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      const tickLen = deg === 0 ? 9 : deg % 30 === 0 ? 7 : 4.5;
      ctx.moveTo(cx + cosA * radius, cy + sinA * radius);
      ctx.lineTo(cx + cosA * (radius + tickLen), cy + sinA * (radius + tickLen));
    }
    ctx.stroke();

    // Bank roll pointer triangle inside the arc
    const rawBankAngle = -horizonAngle;
    const maxPointer = 64 * DEG_TO_RAD;
    const clampedBank = clamp(rawBankAngle, -maxPointer, maxPointer);
    const pegged = Math.abs(rawBankAngle) > maxPointer;
    const pAng = baseAngle + clampedBank;
    const cosP = Math.cos(pAng);
    const sinP = Math.sin(pAng);
    const tipX = cx + cosP * (radius - 2);
    const tipY = cy + sinP * (radius - 2);
    const baseDist = radius - 10;
    const perpX = -sinP * 4.5;
    const perpY = cosP * 4.5;
    const bx = cx + cosP * baseDist;
    const by = cy + sinP * baseDist;

    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(bx + perpX, by + perpY);
    ctx.lineTo(bx - perpX, by - perpY);
    ctx.closePath();
    if (pegged) {
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = strokeColor;
      ctx.stroke();
    } else {
      ctx.fillStyle = strokeColor;
      ctx.fill();
    }

    ctx.restore();
  }
}
