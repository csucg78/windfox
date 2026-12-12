import { ASSETS } from '../core/constants.js';
import { smoothstep } from '../world/worldUtils.js';

const ZOOM_DURATION = 1.3;
const HOLD_DURATION = 0.55;
const DOCK_DURATION = 0.55;
const DRIFT_RAMP_DURATION = 0.8;
const LOGO_WAIT_CAP = 0.4;
const SPRITE_PAD = 48;

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Animated 1980s Airwolf tilted cyan-teal phosphor CRT vector grid
 * with the opening sequence optical pull-back and counter-roll logo reveal.
 */
export class MenuGrid {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.time = 0;
    this.cellSize = 74;
    this.tiltAngle = 0.132;
    this._bgGradient = null;

    this.logoSrc = options.logoSrc || ASSETS.AIRWOLF_LOGO;
    this.dockTargetEl = options.dockTargetEl || null;
    this.onPhaseChange =
      typeof options.onPhaseChange === 'function' ? options.onPhaseChange : null;

    this.phase = 'settled';
    this.introTime = 0;
    this.waitTime = 0;
    this.driftX = 0;
    this.driftY = 0;
    this.sweepTime = 0;

    this._logoImg = null;
    this._logoLoaded = false;
    this._logoSprite = null;
    this._logoW = 800;
    this._logoH = 150;
    this._dockRect = null;
    this._gridTilePattern = null;
    this._gridTileSize = 0;

    this._loadLogo();

    if (this.canvas && typeof window !== 'undefined') {
      this.resize(window.innerWidth, window.innerHeight);
    }
  }

  _loadLogo() {
    if (typeof Image === 'undefined' || !this.logoSrc) return;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        this._logoW = img.naturalWidth;
        this._logoH = img.naturalHeight;
        this._bakeLogoSprite(img);
        this._logoLoaded = true;
      }
    };
    img.onerror = () => {
      this._logoLoaded = false;
    };
    img.src = this.logoSrc;
    this._logoImg = img;
  }

  _bakeLogoSprite(img) {
    if (typeof document === 'undefined') return;
    const pad = SPRITE_PAD;
    const offscreen = document.createElement('canvas');
    offscreen.width = img.naturalWidth + pad * 2;
    offscreen.height = img.naturalHeight + pad * 2;
    const octx = offscreen.getContext('2d');
    if (!octx) return;

    octx.save();
    octx.filter = 'brightness(1.12) saturate(1.18)';
    octx.shadowColor = 'rgba(255, 28, 24, 0.46)';
    octx.shadowBlur = 18;
    octx.drawImage(img, pad, pad, img.naturalWidth, img.naturalHeight);
    octx.restore();

    this._logoSprite = offscreen;
  }

  _setPhase(nextPhase) {
    if (this.phase === nextPhase) return;
    this.phase = nextPhase;
    if (nextPhase === 'dock') {
      this._refreshDockRect();
    }
    if (this.onPhaseChange) this.onPhaseChange(nextPhase);
  }

  _refreshDockRect() {
    if (!this.dockTargetEl) {
      this._dockRect = null;
      return;
    }
    const rect = this.dockTargetEl.getBoundingClientRect();
    this._dockRect =
      rect.width > 0 && rect.height > 0
        ? { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5, w: rect.width }
        : null;
  }

  _ensureGridTilePattern(cellSize) {
    const rounded = Math.max(32, Math.round(cellSize));
    if (this._gridTilePattern && this._gridTileSize === rounded) {
      return this._gridTilePattern;
    }
    if (typeof document === 'undefined' || !this.ctx) return null;
    const tile = document.createElement('canvas');
    tile.width = rounded;
    tile.height = rounded;
    const tctx = tile.getContext('2d');
    if (!tctx) return null;

    tctx.globalCompositeOperation = 'lighter';
    tctx.beginPath();
    // Draw horizontal & vertical lines on both edges of the tile so glow wraps seamlessly
    for (const edge of [0, rounded]) {
      tctx.moveTo(edge, 0);
      tctx.lineTo(edge, rounded);
      tctx.moveTo(0, edge);
      tctx.lineTo(rounded, edge);
    }

    tctx.strokeStyle = 'rgba(42, 156, 188, 0.08)';
    tctx.lineWidth = 11.5;
    tctx.stroke();

    tctx.strokeStyle = 'rgba(58, 178, 210, 0.15)';
    tctx.lineWidth = 6.2;
    tctx.stroke();

    tctx.strokeStyle = 'rgba(82, 198, 224, 0.28)';
    tctx.lineWidth = 2.8;
    tctx.stroke();

    tctx.strokeStyle = 'rgba(128, 224, 242, 0.54)';
    tctx.lineWidth = 1.4;
    tctx.stroke();

    this._gridTileSize = rounded;
    this._gridTilePattern = this.ctx.createPattern(tile, 'repeat');
    return this._gridTilePattern;
  }

  playIntro() {
    this.introTime = 0;
    this.waitTime = 0;
    this.driftX = 0;
    this.driftY = 0;
    this.sweepTime = 0;
    this.phase = 'zoom';
    if (this.onPhaseChange) this.onPhaseChange('zoom');
  }

  skipIntro() {
    this.introTime = ZOOM_DURATION + HOLD_DURATION + DOCK_DURATION + DRIFT_RAMP_DURATION;
    this.waitTime = LOGO_WAIT_CAP;
    this._setPhase('settled');
  }

  isIntroActive() {
    return this.phase === 'zoom' || this.phase === 'hold';
  }

  isAnimatingIntro() {
    return this.phase !== 'settled';
  }

  getPhase() {
    return this.phase;
  }

  resize(width, height) {
    if (!this.canvas || !this.ctx) return;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const maxR = Math.hypot(cx, cy) * 1.05;
    const grad = this.ctx.createRadialGradient(cx, cy, maxR * 0.12, cx, cy, maxR);
    grad.addColorStop(0, '#0d1115');
    grad.addColorStop(0.62, '#080b0e');
    grad.addColorStop(1, '#050709');
    this._bgGradient = grad;
    this._gridTilePattern = null;
    this._gridTileSize = 0;
    this._refreshDockRect();
  }

  update(dt = 0) {
    if (!this.ctx || this.width <= 0 || this.height <= 0) return;
    const clampedDt = Math.min(Math.max(dt || 0, 0), 0.05);
    this.time += clampedDt;

    if (this.phase !== 'settled') {
      if (this._logoLoaded || this.waitTime >= LOGO_WAIT_CAP) {
        this.introTime += clampedDt;
      } else {
        this.waitTime += clampedDt;
      }

      if (this.introTime < ZOOM_DURATION) {
        this._setPhase('zoom');
      } else if (this.introTime < ZOOM_DURATION + HOLD_DURATION) {
        this._setPhase('hold');
      } else if (this.introTime < ZOOM_DURATION + HOLD_DURATION + DOCK_DURATION) {
        this._setPhase('dock');
      } else {
        this._setPhase('settled');
      }
    }

    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;

    const baseCell = Math.max(58, Math.min(82, Math.min(w, h) * 0.092));
    this.cellSize = baseCell;

    let zoomScale = 1;
    let cameraRoll = 0;
    if (this.phase === 'zoom') {
      const u = Math.min(1, Math.max(0, this.introTime / ZOOM_DURATION));
      const z = 0.108 + 0.892 * (0.42 * u + 0.58 * u * u);
      zoomScale = 1 / z;
      cameraRoll = 0.541 * Math.pow(1 - u, 1.12);
    }

    const gridAngle = this.tiltAngle + cameraRoll;
    const effectiveCell = baseCell * zoomScale;

    let driftFactor = 1;
    if (this.phase !== 'settled') {
      const driftStart = ZOOM_DURATION + HOLD_DURATION;
      driftFactor =
        this.introTime <= driftStart
          ? 0
          : smoothstep(driftStart, driftStart + DRIFT_RAMP_DURATION, this.introTime);
    }

    this.driftX = (this.driftX + clampedDt * 8.5 * driftFactor) % effectiveCell;
    this.driftY = (this.driftY + clampedDt * 4.5 * driftFactor) % effectiveCell;

    if (driftFactor > 0.05) {
      this.sweepTime += clampedDt;
    }

    ctx.fillStyle = this._bgGradient || '#080b0e';
    ctx.fillRect(0, 0, w, h);

    const spanRadius = Math.hypot(w, h) * 0.58 + effectiveCell * 2;
    const halfSpanX = spanRadius;
    const halfSpanY = spanRadius;

    const startX = -Math.ceil(halfSpanX / effectiveCell) * effectiveCell + this.driftX;
    const endX = Math.ceil(halfSpanX / effectiveCell) * effectiveCell + effectiveCell;
    const startY = -Math.ceil(halfSpanY / effectiveCell) * effectiveCell + this.driftY;
    const endY = Math.ceil(halfSpanY / effectiveCell) * effectiveCell + effectiveCell;

    const lineScale = 1 + (Math.sqrt(zoomScale) - 1) * 0.58;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(gridAngle);
    ctx.globalCompositeOperation = 'lighter';

    // In settled state (zoomScale === 1), stamp a pre-baked CRT phosphor cell pattern in 1 fill
    const tilePattern = this.phase === 'settled' ? this._ensureGridTilePattern(effectiveCell) : null;
    if (tilePattern) {
      ctx.save();
      ctx.translate(this.driftX, this.driftY);
      ctx.fillStyle = tilePattern;
      ctx.fillRect(
        -halfSpanX - effectiveCell,
        -halfSpanY - effectiveCell,
        (halfSpanX + effectiveCell) * 2,
        (halfSpanY + effectiveCell) * 2
      );
      ctx.restore();
    } else {
      ctx.beginPath();
      for (let x = startX; x <= endX; x += effectiveCell) {
        ctx.moveTo(x, -halfSpanY);
        ctx.lineTo(x, halfSpanY);
      }
      for (let y = startY; y <= endY; y += effectiveCell) {
        ctx.moveTo(-halfSpanX, y);
        ctx.lineTo(halfSpanX, y);
      }

      ctx.strokeStyle = 'rgba(42, 156, 188, 0.08)';
      ctx.lineWidth = 11.5 * lineScale;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(58, 178, 210, 0.15)';
      ctx.lineWidth = 6.2 * lineScale;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(82, 198, 224, 0.28)';
      ctx.lineWidth = 2.8 * lineScale;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(128, 224, 242, 0.54)';
      ctx.lineWidth = 1.4 * lineScale;
      ctx.stroke();
    }

    let sweepPos = null;
    if (this.phase === 'hold') {
      const holdU = Math.min(1, Math.max(0, (this.introTime - ZOOM_DURATION) / HOLD_DURATION));
      sweepPos = (holdU - 0.5) * (halfSpanX + halfSpanY) * 1.4;
    } else if (driftFactor > 0.05) {
      const sweepCycle = (this.sweepTime % 6.5) / 6.5;
      sweepPos = (sweepCycle - 0.5) * (halfSpanX + halfSpanY) * 2.2;
    }

    if (sweepPos !== null) {
      const sweepWidth = effectiveCell * 2.4;
      ctx.beginPath();
      let hasPulse = false;
      for (let x = startX; x <= endX; x += effectiveCell) {
        if (Math.abs(x - sweepPos) < sweepWidth) {
          hasPulse = true;
          ctx.moveTo(x, -halfSpanY);
          ctx.lineTo(x, halfSpanY);
        }
      }
      for (let y = startY; y <= endY; y += effectiveCell) {
        if (Math.abs(y * 1.1 - sweepPos * 0.7) < sweepWidth) {
          hasPulse = true;
          ctx.moveTo(-halfSpanX, y);
          ctx.lineTo(halfSpanX, y);
        }
      }
      if (hasPulse) {
        ctx.strokeStyle = 'rgba(130, 224, 245, 0.16)';
        ctx.lineWidth = 3.2 * lineScale;
        ctx.stroke();

        ctx.strokeStyle = 'rgba(165, 238, 255, 0.24)';
        ctx.lineWidth = 1.4 * lineScale;
        ctx.stroke();

        const glintR = 2.2 * lineScale;
        ctx.beginPath();
        for (let x = startX; x <= endX; x += effectiveCell) {
          if (Math.abs(x - sweepPos) >= sweepWidth) continue;
          for (let y = startY; y <= endY; y += effectiveCell) {
            if (Math.abs(y * 1.1 - sweepPos * 0.7) < sweepWidth) {
              ctx.moveTo(x + glintR, y);
              ctx.arc(x, y, glintR, 0, Math.PI * 2);
            }
          }
        }
        ctx.fillStyle = 'rgba(165, 238, 255, 0.24)';
        ctx.fill();
      }
    }

    ctx.restore();

    if (this.phase !== 'settled' && this._logoSprite) {
      const heroW = Math.min(w * 0.56, 720);
      let drawX = cx;
      let drawY = cy;
      let drawW = heroW * zoomScale;
      const drawRoll = cameraRoll;

      if (this.phase === 'dock') {
        const dockU = easeInOutCubic(
          Math.min(1, Math.max(0, (this.introTime - ZOOM_DURATION - HOLD_DURATION) / DOCK_DURATION))
        );
        let targetX = cx;
        let targetY = Math.max(72, h * 0.14);
        let targetW = Math.min(420, w * 0.76);

        if (this._dockRect) {
          targetX = this._dockRect.x;
          targetY = this._dockRect.y;
          targetW = this._dockRect.w;
        }

        drawX = cx + (targetX - cx) * dockU;
        drawY = cy + (targetY - cy) * dockU;
        drawW = heroW + (targetW - heroW) * dockU;
      }

      const scale = drawW / this._logoW;
      const spriteDrawW = this._logoSprite.width * scale;
      const spriteDrawH = this._logoSprite.height * scale;

      ctx.save();
      ctx.translate(drawX, drawY);
      if (drawRoll !== 0) ctx.rotate(drawRoll);
      ctx.drawImage(
        this._logoSprite,
        -spriteDrawW * 0.5,
        -spriteDrawH * 0.5,
        spriteDrawW,
        spriteDrawH
      );
      ctx.restore();
    }
  }

  dispose() {
    this._logoSprite = null;
    this._logoImg = null;
    this._bgGradient = null;
    this._gridTilePattern = null;
    this._dockRect = null;
  }
}
