/**
 * Subtly animated 1980s Airwolf tilted cyan-teal phosphor CRT vector grid
 * for the tactical loading and mission-select menu backdrop.
 */
export class MenuGrid {
  /**
   * @param {HTMLCanvasElement|null} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.time = 0;
    this.cellSize = 74;
    this.tiltAngle = 0.132;
    this._bgGradient = null;

    if (this.canvas && typeof window !== 'undefined') {
      this.resize(window.innerWidth, window.innerHeight);
    }
  }

  /**
   * Updates HiDPI backing buffer and caches radial CRT vignette gradient.
   * @param {number} width
   * @param {number} height
   */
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
    grad.addColorStop(0, '#12161b');
    grad.addColorStop(0.62, '#0d1014');
    grad.addColorStop(1, '#090b0e');
    this._bgGradient = grad;
  }

  /**
   * Advances drift & phosphor pulse and redraws the tilted grid.
   * @param {number} dt Frame delta in seconds.
   */
  update(dt = 0) {
    if (!this.ctx || this.width <= 0 || this.height <= 0) return;
    const clampedDt = Math.min(Math.max(dt || 0, 0), 0.05);
    this.time += clampedDt;

    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const cell = this.cellSize;

    // Matte dark charcoal CRT backdrop with subtle radial edge falloff
    ctx.fillStyle = this._bgGradient || '#101418';
    ctx.fillRect(0, 0, w, h);

    // Oversized bounds in tilted space so rotated grid covers all corners seamlessly
    const cosA = Math.cos(this.tiltAngle);
    const sinA = Math.sin(this.tiltAngle);
    const halfSpanX = (w * cosA + h * sinA) * 0.55 + cell * 2;
    const halfSpanY = (h * cosA + w * sinA) * 0.55 + cell * 2;

    const driftX = (this.time * 8.5) % cell;
    const driftY = (this.time * 4.5) % cell;
    const startX = -Math.ceil(halfSpanX / cell) * cell + driftX;
    const endX = Math.ceil(halfSpanX / cell) * cell + cell;
    const startY = -Math.ceil(halfSpanY / cell) * cell + driftY;
    const endY = Math.ceil(halfSpanY / cell) * cell + cell;

    // Periodic gentle phosphor sweep band (~6.5s cycle)
    const sweepCycle = (this.time % 6.5) / 6.5;
    const sweepPos = (sweepCycle - 0.5) * (halfSpanX + halfSpanY) * 2.2;
    const sweepWidth = cell * 2.4;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.tiltAngle);

    // Build all grid lines once into a path for 2-pass batched stroke
    ctx.beginPath();
    for (let x = startX; x <= endX; x += cell) {
      ctx.moveTo(x, -halfSpanY);
      ctx.lineTo(x, halfSpanY);
    }
    for (let y = startY; y <= endY; y += cell) {
      ctx.moveTo(-halfSpanX, y);
      ctx.lineTo(halfSpanX, y);
    }

    // Pass 1: soft cyan-teal phosphor bloom
    ctx.strokeStyle = 'rgba(52, 148, 178, 0.24)';
    ctx.lineWidth = 3.4;
    ctx.stroke();

    // Pass 2: crisp inner cyan-teal core
    ctx.strokeStyle = 'rgba(88, 186, 212, 0.64)';
    ctx.lineWidth = 1.15;
    ctx.stroke();

    // Pass 3: subtle traveling phosphor pulse & intersection glints
    ctx.beginPath();
    let hasPulse = false;
    for (let x = startX; x <= endX; x += cell) {
      if (Math.abs(x - sweepPos) < sweepWidth) {
        hasPulse = true;
        ctx.moveTo(x, -halfSpanY);
        ctx.lineTo(x, halfSpanY);
      }
    }
    for (let y = startY; y <= endY; y += cell) {
      if (Math.abs(y * 1.1 - sweepPos * 0.7) < sweepWidth) {
        hasPulse = true;
        ctx.moveTo(-halfSpanX, y);
        ctx.lineTo(halfSpanX, y);
      }
    }
    if (hasPulse) {
      ctx.strokeStyle = 'rgba(130, 224, 245, 0.22)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = 'rgba(165, 238, 255, 0.34)';
      for (let x = startX; x <= endX; x += cell) {
        if (Math.abs(x - sweepPos) >= sweepWidth) continue;
        for (let y = startY; y <= endY; y += cell) {
          if (Math.abs(y * 1.1 - sweepPos * 0.7) < sweepWidth) {
            ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
          }
        }
      }
    }

    ctx.restore();
  }
}
