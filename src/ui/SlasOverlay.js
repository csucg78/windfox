import { clamp } from '../world/worldUtils.js';

const RAD_TO_DEG = 180 / Math.PI;
const FRAME_COL = 'rgba(224, 245, 255, 0.84)';
const FRAME_DIM_COL = 'rgba(205, 236, 252, 0.58)';
const BLUE_CARET = '#3fa4ff';

function formatHeadingMark(deg10) {
  const d = ((deg10 % 360) + 360) % 360;
  if (d === 0) return 'N';
  if (d === 90) return 'E';
  if (d === 180) return 'S';
  if (d === 270) return 'W';
  return String(Math.round(d / 10)).padStart(2, '0');
}

/**
 * 1984 Airwolf SLAS (Starlight Amplification System) CRT Vector Overlay
 * modeled after Season 1 "Proof Through the Night" helmet-view HUD:
 * - Curved 4:3 CRT corner falloff & faint phosphor scanlines
 * - Segmented pale ice-white frame with corner brackets
 * - Top scrolling heading tape + blue upward triangle caret
 * - Upper-left segmented gain indicator box
 * - Open-center 4-way crosshair reticle with circular pips
 * - Right-side 100..-100 graduated scale + blue left-pointing caret
 */
export class SlasOverlay {
  constructor(canvas, width = 0, height = 0) {
    this.canvas = canvas || null;
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.active = false;
    this.warmupTimer = 0;
    this.smoothedVsiNorm = 0;
    this.hasCleared = true;
    this._bgCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this._bgCtx = this._bgCanvas ? this._bgCanvas.getContext('2d') : null;

    if (width > 0 && height > 0) {
      this.resize(width, height);
    } else if (typeof window !== 'undefined') {
      this.resize(window.innerWidth || 1280, window.innerHeight || 720);
    }
  }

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
    this._rebuildStaticBackdrop();
  }

  _rebuildStaticBackdrop() {
    if (!this._bgCanvas || !this._bgCtx) return;
    const w = this.width;
    const h = this.height;
    const dpr = this.dpr;
    if (w <= 0 || h <= 0) return;

    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (this._bgCanvas.width !== targetW) this._bgCanvas.width = targetW;
    if (this._bgCanvas.height !== targetH) this._bgCanvas.height = targetH;

    const bctx = this._bgCtx;
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const outerR = Math.hypot(cx, cy);
    const vig = bctx.createRadialGradient(cx, cy, outerR * 0.48, cx, cy, outerR);
    vig.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(0.76, 'rgba(2, 12, 6, 0.16)');
    vig.addColorStop(1.0, 'rgba(0, 4, 2, 0.62)');
    bctx.fillStyle = vig;
    bctx.fillRect(0, 0, w, h);

    bctx.fillStyle = 'rgba(10, 26, 14, 0.14)';
    for (let y = 0; y < h; y += 3) {
      bctx.fillRect(0, y, w, 1);
    }
  }

  setActive(next) {
    const flag = Boolean(next);
    if (flag === this.active) return;
    this.active = flag;
    if (flag) {
      this.warmupTimer = 0.18;
    } else {
      this.clear();
    }
  }

  clear() {
    if (!this.ctx || this.hasCleared) return;
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.hasCleared = true;
  }

  update(dt, heliState) {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    if (w <= 0 || h <= 0) return;

    if (!this.active || !heliState || heliState.crashed) {
      this.clear();
      return;
    }

    const stepDt = clamp(dt || 1 / 60, 0, 0.05);
    this.hasCleared = false;
    ctx.clearRect(0, 0, w, h);

    if (this.warmupTimer > 0) {
      this.warmupTimer = Math.max(0, this.warmupTimer - stepDt);
    }

    // 1 & 2. Pre-rendered curved CRT vignette + faint phosphor horizontal scanlines
    const cx = w * 0.5;
    const cy = h * 0.5;
    if (this._bgCanvas && this._bgCanvas.width > 0 && this._bgCanvas.height > 0) {
      ctx.drawImage(this._bgCanvas, 0, 0, w, h);
    }

    // Brief phosphor ignition bloom on activation
    if (this.warmupTimer > 0) {
      const flashAlpha = (this.warmupTimer / 0.18) * 0.34;
      ctx.fillStyle = `rgba(170, 255, 185, ${flashAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 3. Segmented pale ice-white 4:3 CRT vector frame inside HUD side panels
    const fw = Math.min(w * 0.56, h * 0.82);
    const fh = Math.min(h * 0.72, fw * 0.74);
    const left = Math.round(cx - fw * 0.5);
    const right = Math.round(cx + fw * 0.5);
    const top = Math.round(cy - fh * 0.5);
    const bot = Math.round(cy + fh * 0.5);
    const bracket = Math.round(Math.min(fw, fh) * 0.085);

    ctx.save();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = FRAME_COL;
    ctx.shadowColor = 'rgba(180, 235, 255, 0.38)';
    ctx.shadowBlur = 4;

    ctx.beginPath();
    // Top-left L-bracket
    ctx.moveTo(left + bracket, top);
    ctx.lineTo(left, top);
    ctx.lineTo(left, top + bracket);
    // Top-right L-bracket
    ctx.moveTo(right - bracket, top);
    ctx.lineTo(right, top);
    ctx.lineTo(right, top + bracket);
    // Bottom-left L-bracket
    ctx.moveTo(left, bot - bracket);
    ctx.lineTo(left, bot);
    ctx.lineTo(left + bracket, bot);
    // Bottom-right L-bracket
    ctx.moveTo(right - bracket, bot);
    ctx.lineTo(right, bot);
    ctx.lineTo(right, bot - bracket);

    // Broken middle border segments around frame perimeter
    const midSegX = fw * 0.24;
    const midSegY = fh * 0.2;
    ctx.moveTo(cx - midSegX, top);
    ctx.lineTo(cx - midSegX * 0.35, top);
    ctx.moveTo(cx + midSegX * 0.35, top);
    ctx.lineTo(cx + midSegX, top);

    ctx.moveTo(cx - midSegX, bot);
    ctx.lineTo(cx + midSegX, bot);

    ctx.moveTo(left, cy - midSegY);
    ctx.lineTo(left, cy + midSegY);
    ctx.moveTo(right, cy - midSegY);
    ctx.lineTo(right, cy + midSegY);
    ctx.stroke();

    // 4. Top graduated heading tape + blue upward triangle caret
    const tapeW = fw * 0.62;
    const tapeLeft = cx - tapeW * 0.5;
    const tapeY = top + Math.round(fh * 0.13);
    const hdgDeg = ((-heliState.yaw * RAD_TO_DEG) % 360 + 360) % 360;
    const pxPerDeg = tapeW / 44; // 44° span inside tape

    ctx.save();
    ctx.beginPath();
    ctx.rect(tapeLeft, top + 6, tapeW, Math.round(fh * 0.18));
    ctx.clip();

    ctx.strokeStyle = FRAME_COL;
    ctx.fillStyle = FRAME_COL;
    ctx.lineWidth = 1.25;
    ctx.font = '600 11px "Orbitron", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    ctx.beginPath();
    ctx.moveTo(tapeLeft, tapeY);
    ctx.lineTo(tapeLeft + tapeW, tapeY);
    const startDeg = Math.floor((hdgDeg - 26) / 2.5) * 2.5;
    const endDeg = hdgDeg + 26;
    for (let d = startDeg; d <= endDeg; d += 2.5) {
      const dx = cx + (d - hdgDeg) * pxPerDeg;
      if (dx < tapeLeft + 4 || dx > tapeLeft + tapeW - 4) continue;
      const roundD = Math.round(d * 10);
      const isMajor = Math.abs(roundD % 100) < 1;
      const isMid = !isMajor && Math.abs(roundD % 50) < 1;
      const tickH = isMajor ? 10 : isMid ? 7 : 4;
      ctx.moveTo(dx, tapeY - tickH);
      ctx.lineTo(dx, tapeY + 2);
      if (isMajor) {
        ctx.fillText(formatHeadingMark(Math.round(d)), dx, tapeY + 6);
      }
    }
    ctx.stroke();
    ctx.restore();

    // Electric-blue upward triangle caret directly below heading tape center
    const caretY = tapeY + 22;
    ctx.fillStyle = BLUE_CARET;
    ctx.shadowColor = 'rgba(63, 164, 255, 0.65)';
    ctx.shadowBlur = 5;
    ctx.beginPath();
    ctx.moveTo(cx, caretY - 6);
    ctx.lineTo(cx - 5, caretY + 3);
    ctx.lineTo(cx + 5, caretY + 3);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 4;
    ctx.shadowColor = 'rgba(180, 235, 255, 0.38)';

    // 5. Upper-left segmented SLAS gain box ([|||||| ])
    const gainX = left + Math.round(fw * 0.085);
    const gainY = tapeY + 12;
    const gainW = 46;
    const gainH = 14;
    ctx.strokeStyle = FRAME_COL;
    ctx.lineWidth = 1.3;
    ctx.strokeRect(gainX, gainY, gainW, gainH);
    const barCount = 7;
    const litBars = 6;
    const barW = 3.5;
    const barGap = 2.2;
    ctx.fillStyle = FRAME_COL;
    for (let i = 0; i < barCount; i++) {
      if (i >= litBars) break;
      ctx.fillRect(gainX + 3.5 + i * (barW + barGap), gainY + 3, barW, gainH - 6);
    }

    // 6. Center open-center 4-way crosshair reticle with circular pips
    const pitchOff = clamp((heliState.pitch || 0) * 18, -14, 14);
    const rollAngle = clamp(heliState.roll || 0, -0.35, 0.35);
    ctx.save();
    ctx.translate(cx, cy + pitchOff);
    ctx.rotate(-rollAngle * 0.25);
    const innerGap = 13;
    const outerArm = Math.min(fw, fh) * 0.115;

    ctx.strokeStyle = FRAME_COL;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    // Horizontal & vertical inward arms leaving an open center gap
    ctx.moveTo(-outerArm, 0);
    ctx.lineTo(-innerGap, 0);
    ctx.moveTo(innerGap, 0);
    ctx.lineTo(outerArm, 0);
    ctx.moveTo(0, -outerArm);
    ctx.lineTo(0, -innerGap);
    ctx.moveTo(0, innerGap);
    ctx.lineTo(0, outerArm);
    ctx.stroke();

    // Small circular pips at the outer tips & inner cardinal points
    ctx.fillStyle = FRAME_COL;
    const pipPts = [
      [-outerArm * 0.72, 0],
      [outerArm * 0.72, 0],
      [0, -outerArm * 0.72],
      [0, outerArm * 0.72],
    ];
    for (let i = 0; i < pipPts.length; i++) {
      ctx.beginPath();
      ctx.arc(pipPts[i][0], pipPts[i][1], 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 7. Right-side vertical scale (100 at top to -100 at bottom) + blue left-pointing caret
    const scaleX = right - Math.round(fw * 0.095);
    const scaleTop = cy - fh * 0.24;
    const scaleBot = cy + fh * 0.24;
    const scaleH = scaleBot - scaleTop;
    const ticks = 10;

    ctx.strokeStyle = FRAME_COL;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(scaleX, scaleTop);
    ctx.lineTo(scaleX, scaleBot);
    for (let i = 0; i <= ticks; i++) {
      const ty = scaleTop + (i / ticks) * scaleH;
      const tickLen = i === 0 || i === ticks || i === ticks * 0.5 ? 11 : 6;
      ctx.moveTo(scaleX - tickLen * 0.5, ty);
      ctx.lineTo(scaleX + tickLen * 0.5, ty);
    }
    ctx.stroke();

    ctx.fillStyle = FRAME_DIM_COL;
    ctx.font = '600 10px "Orbitron", ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('100', scaleX - 10, scaleTop);
    ctx.fillText('-100', scaleX - 10, scaleBot);

    const targetVsiNorm = clamp((heliState.vsiMps || 0) / 45, -1, 1);
    this.smoothedVsiNorm += (targetVsiNorm - this.smoothedVsiNorm) * Math.min(1, stepDt * 8);
    const indY = cy - this.smoothedVsiNorm * (scaleH * 0.48);

    ctx.fillStyle = BLUE_CARET;
    ctx.shadowColor = 'rgba(63, 164, 255, 0.7)';
    ctx.shadowBlur = 5;
    ctx.beginPath();
    ctx.moveTo(scaleX - 10, indY);
    ctx.lineTo(scaleX - 2, indY - 5);
    ctx.lineTo(scaleX - 2, indY + 5);
    ctx.closePath();
    ctx.fill();

    // 8. Bottom-left subtle vector readout
    ctx.shadowBlur = 3;
    ctx.shadowColor = 'rgba(180, 235, 255, 0.35)';
    ctx.fillStyle = FRAME_DIM_COL;
    ctx.font = '600 10px "Orbitron", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('SLAS // STARLIGHT AMP', left + 14, bot - 10);

    ctx.restore();
  }
}
