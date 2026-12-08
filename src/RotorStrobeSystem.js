import * as THREE from 'three';

const VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT_SHADER = /* glsl */ `
precision highp float;

#define PI 3.14159265359

varying vec2 vUv;

uniform float uWedgeAngle;
uniform float uMaxOpacity;
uniform float uDiscOpacity;
uniform float uInnerRadius;
uniform vec2 uTipRange;
uniform vec3 uBaseColor;
uniform vec3 uTipColor;
uniform float uBladeAngleOffset;

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);

  if (r < uInnerRadius || r > 1.0) {
    discard;
  }

  float angle = atan(p.y, p.x);

  // Fold polar angle modulo PI so 0 and PI are symmetric opposing wedge centers
  float folded = abs(mod(angle - uBladeAngleOffset + PI * 0.5, PI) - PI * 0.5);
  float halfWedge = max(uWedgeAngle * 0.5, 0.001);
  float u = clamp(folded / halfWedge, 0.0, 1.0);

  // Smooth cosine falloff: peak 1.0 at wedge centerline, 0.0 at leading/trailing edges
  float angularMask = 0.5 + 0.5 * cos(u * PI);

  // Anti-aliased radial mask with hub cutout and outer tip boundary
  float radialMask = smoothstep(uInnerRadius, uInnerRadius + 0.02, r)
                   * (1.0 - smoothstep(0.985, 1.0, r));

  // Subtle pale tip-arc streak confined strictly inside the active wedges
  float tipArc = smoothstep(uTipRange.x - 0.005, uTipRange.x + 0.01, r)
               * (1.0 - smoothstep(uTipRange.y - 0.005, uTipRange.y + 0.005, r));

  vec3 color = mix(uBaseColor, uTipColor, tipArc * 0.78);
  float alpha = clamp(
    angularMask * radialMask * uMaxOpacity * uDiscOpacity * (1.0 + tipArc * 0.3),
    0.0,
    1.0
  );

  if (alpha <= 0.001) {
    discard;
  }

  gl_FragColor = vec4(color, alpha);
}
`;

/**
 * 1980s 35mm film-accurate main rotor visual effect for a two-bladed helicopter.
 * Simulates a 24 fps / 180-degree shutter exposure with opposing blurred bow-tie
 * wedges, RPM cross-fade (solid blades <-> blur disc), and stroboscopic aliasing drift.
 */
export class RotorStrobeSystem {
  /**
   * @param {Object} [options]
   * @param {number} [options.radius=6.07] Main rotor radius in scene units.
   * @param {number} [options.innerRadius=0.08] Normalized inner hub cutout [0..1].
   * @param {[number, number]} [options.tipRange=[0.94, 0.99]] Normalized radius range for pale tip arc.
   * @param {number} [options.minWedgeAngleDeg=6.0] Minimum blur wedge width during cross-fade start (deg).
   * @param {number} [options.fullWedgeAngleDeg=43.5] Full 1/48s shutter blur wedge width at 348 RPM (deg).
   * @param {number} [options.maxOpacity=0.45] Peak alpha at the center of each blur wedge.
   * @param {THREE.ColorRepresentation} [options.baseColor=0x14161a] Matte dark grey/black blade sweep color.
   * @param {THREE.ColorRepresentation} [options.tipColor=0xd2d9e0] Pale tip-arc streak color.
   * @param {number} [options.crossFadeStartRpm=120] RPM where blur disc begins fading in.
   * @param {number} [options.crossFadeEndRpm=220] RPM where solid blades finish fading out.
   * @param {number} [options.filmFps=24] Simulated camera frame rate for stroboscopic aliasing.
   * @param {boolean} [options.discrete24fps=true] Step disc rotation on 1/filmFps intervals.
   * @param {number} [options.bladeAngleOffset=0] Rest angle offset (rad) to match solid blade mesh.
   * @param {THREE.Object3D|null} [options.solidBlades=null] Optional solid 3D rotor blade mesh/group.
   */
  constructor(options = {}) {
    const {
      radius = 6.07,
      innerRadius = 0.08,
      tipRange = [0.94, 0.99],
      minWedgeAngleDeg = 6.0,
      fullWedgeAngleDeg = 43.5,
      maxOpacity = 0.45,
      baseColor = 0x14161a,
      tipColor = 0xd2d9e0,
      crossFadeStartRpm = 120,
      crossFadeEndRpm = 220,
      filmFps = 24,
      discrete24fps = true,
      bladeAngleOffset = 0,
      solidBlades = null,
    } = options;

    this.radius = radius;
    this.minWedgeAngleRad = THREE.MathUtils.degToRad(minWedgeAngleDeg);
    this.fullWedgeAngleRad = THREE.MathUtils.degToRad(fullWedgeAngleDeg);
    this.crossFadeStartRpm = crossFadeStartRpm;
    this.crossFadeEndRpm = crossFadeEndRpm;
    this.filmFps = filmFps;
    this.discrete24fps = discrete24fps;

    this.group = new THREE.Group();
    this.group.name = 'RotorStrobeSystem';

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uWedgeAngle: { value: this.fullWedgeAngleRad },
        uMaxOpacity: { value: maxOpacity },
        uDiscOpacity: { value: 0.0 },
        uInnerRadius: { value: innerRadius },
        uTipRange: { value: new THREE.Vector2(tipRange[0], tipRange[1]) },
        uBaseColor: { value: new THREE.Color(baseColor) },
        uTipColor: { value: new THREE.Color(tipColor) },
        uBladeAngleOffset: { value: bladeAngleOffset },
      },
    });

    this.geometry = new THREE.PlaneGeometry(radius * 2, radius * 2);
    this.geometry.rotateX(-Math.PI / 2);

    this.blurDisc = new THREE.Mesh(this.geometry, this.material);
    this.blurDisc.name = 'RotorStrobeBlurDisc';
    this.blurDisc.renderOrder = 2;
    this.blurDisc.visible = false;
    this.group.add(this.blurDisc);

    this.solidBlades = null;
    this._solidMaterialCache = [];
    if (solidBlades) {
      this.setSolidBlades(solidBlades);
    }

    this._solidAngle = 0;
    this._strobeAngle = 0;
    this._frameAccum = 0;
    this._lastApparentRadPerSec = 0;
  }

  /**
   * Registers (or swaps) the solid 3D blade mesh/group for RPM cross-fading.
   * @param {THREE.Object3D} object3d
   */
  setSolidBlades(object3d) {
    this.solidBlades = object3d;
    this._solidMaterialCache = [];
    if (!object3d) return;

    const seen = new Set();
    object3d.traverse((child) => {
      if (!child.isMesh || !child.material) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (seen.has(mat)) continue;
        seen.add(mat);
        this._solidMaterialCache.push({
          mat,
          transparent: mat.transparent,
          opacity: mat.opacity,
          depthWrite: mat.depthWrite,
        });
      }
    });
  }

  _setSolidOpacity(opacity) {
    for (const entry of this._solidMaterialCache) {
      const targetOpacity = entry.opacity * opacity;
      if (opacity >= 0.999) {
        entry.mat.transparent = entry.transparent;
        entry.mat.opacity = entry.opacity;
        entry.mat.depthWrite = entry.depthWrite;
      } else {
        entry.mat.transparent = true;
        entry.mat.opacity = targetOpacity;
        entry.mat.depthWrite = false;
      }
    }
  }

  /**
   * Updates blade visibility, wedge shader uniforms, and 24 fps stroboscopic drift.
   * @param {number} dt Frame delta time in seconds.
   * @param {number} [rpm=348] Current main rotor RPM.
   */
  update(dt, rpm = 348) {
    const safeRpm = Math.max(0, rpm);
    const trueRadPerSec = (safeRpm / 60) * Math.PI * 2;
    this._solidAngle = (this._solidAngle + trueRadPerSec * dt) % (Math.PI * 2);

    const startRpm = this.crossFadeStartRpm;
    const endRpm = this.crossFadeEndRpm;

    if (safeRpm < startRpm) {
      if (this.solidBlades) {
        this.solidBlades.visible = true;
        this.solidBlades.rotation.y = this._solidAngle;
        this._setSolidOpacity(1.0);
      }
      this.blurDisc.visible = false;
      this.material.uniforms.uDiscOpacity.value = 0.0;
      this._strobeAngle = this._solidAngle;
      this._frameAccum = 0;
      this._lastApparentRadPerSec = trueRadPerSec;
      return;
    }

    // Stroboscopic aliasing against 24 fps (12.0 Hz blade-pass half-harmonic)
    const bladePassFreq = (safeRpm / 60) * 2;
    const halfHarmonicHz = this.filmFps * 0.5;
    const apparentRadPerSec = (bladePassFreq - halfHarmonicHz) * Math.PI;
    this._lastApparentRadPerSec = apparentRadPerSec;

    if (this.discrete24fps) {
      const frameStep = 1 / this.filmFps;
      this._frameAccum += dt;
      while (this._frameAccum >= frameStep) {
        this._frameAccum -= frameStep;
        this._strobeAngle += apparentRadPerSec * frameStep;
      }
    } else {
      this._frameAccum = 0;
      this._strobeAngle += apparentRadPerSec * dt;
    }

    this.blurDisc.visible = true;
    this.blurDisc.rotation.y = this._strobeAngle;

    if (safeRpm <= endRpm) {
      const t = (safeRpm - startRpm) / Math.max(1e-5, endRpm - startRpm);
      if (this.solidBlades) {
        this.solidBlades.visible = true;
        this.solidBlades.rotation.y = this._solidAngle;
        this._setSolidOpacity(1.0 - t);
      }
      this.material.uniforms.uDiscOpacity.value = t;
      this.material.uniforms.uWedgeAngle.value = THREE.MathUtils.lerp(
        this.minWedgeAngleRad,
        this.fullWedgeAngleRad,
        t
      );
    } else {
      if (this.solidBlades) {
        this.solidBlades.visible = false;
      }
      this.material.uniforms.uDiscOpacity.value = 1.0;
      this.material.uniforms.uWedgeAngle.value = this.fullWedgeAngleRad;
    }
  }

  /**
   * Disposes GPU geometry and shader material resources.
   */
  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
