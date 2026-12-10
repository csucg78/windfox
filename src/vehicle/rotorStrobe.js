import * as THREE from 'three';
import { NOMINAL_ROTOR_RPM } from '../core/constants.js';

const SHARED_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const MAIN_FRAGMENT_SHADER = /* glsl */ `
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
  float folded = abs(mod(angle - uBladeAngleOffset + PI * 0.5, PI) - PI * 0.5);
  float halfWedge = max(uWedgeAngle * 0.5, 0.001);
  float u = clamp(folded / halfWedge, 0.0, 1.0);

  float angularMask = 0.5 + 0.5 * cos(u * PI);
  float radialMask = smoothstep(uInnerRadius, uInnerRadius + 0.02, r)
                   * (1.0 - smoothstep(0.985, 1.0, r));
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
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const TAIL_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

#define PI 3.14159265359

varying vec2 vUv;

uniform float uDiscOpacity;
uniform float uFullness;
uniform float uBladePhase;
uniform float uSpokePhase;
uniform vec3 uWhiteColor;
uniform vec3 uTipColor;
uniform vec3 uDarkColor;
uniform vec3 uSpokeColor;

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);

  if (r > 1.0) {
    discard;
  }

  float angle = atan(p.y, p.x);

  float innerDisc = 1.0 - smoothstep(0.63, 0.70, r);
  float hubSoft = mix(0.92, 1.0, smoothstep(0.04, 0.16, r));
  float innerEdgeGlow = exp(-pow((r - 0.64) / 0.05, 2.0)) * 0.12;
  float innerWeight = (0.76 * innerDisc * hubSoft) + innerEdgeGlow * innerDisc;

  float darkBand = smoothstep(0.67, 0.72, r) * (1.0 - smoothstep(0.85, 0.90, r));
  float darkWeight = 0.10 * darkBand;

  float spoke1 = 0.5 + 0.5 * cos(angle * 16.0 - uSpokePhase);
  float spoke2 = 0.5 + 0.5 * cos(angle * 32.0 + uSpokePhase * 1.65);
  float spokes = pow(spoke1, 2.2) * 0.82 + pow(spoke2, 2.0) * 0.18;
  float spokeBand = smoothstep(0.65, 0.70, r) * (1.0 - smoothstep(0.89, 0.95, r));
  float spokeWeight = 0.36 * spokeBand * spokes;

  float outerRing = smoothstep(0.865, 0.905, r) * (1.0 - smoothstep(0.96, 1.0, r));
  float outerWeight = 0.78 * outerRing * mix(0.88, 1.05, spokes);

  float bladeWave = 0.5 + 0.5 * cos(2.0 * (angle - uBladePhase));
  float strobeMod = mix(0.92, 1.07, bladeWave);

  float folded = abs(mod(angle - uBladePhase + PI * 0.5, PI) - PI * 0.5);
  float wedgeHalf = 0.55;
  float wedgeMask = 0.5 + 0.5 * cos(clamp(folded / wedgeHalf, 0.0, 1.0) * PI);
  float angularEnvelope = mix(wedgeMask, 1.0, uFullness);

  vec3 whiteLit = uWhiteColor * 1.38;
  vec3 tipLit = uTipColor * 1.42;
  vec3 spokeLit = uSpokeColor * 1.28;
  vec3 darkLit = uDarkColor;

  float totalWeight = innerWeight + darkWeight + spokeWeight + outerWeight;
  vec3 finalColor = (
    whiteLit * innerWeight +
    darkLit * darkWeight +
    spokeLit * spokeWeight +
    tipLit * outerWeight
  ) / max(totalWeight, 0.0001);

  float alpha = clamp(totalWeight * strobeMod * angularEnvelope * uDiscOpacity, 0.0, 1.0);

  if (alpha <= 0.001) {
    discard;
  }

  gl_FragColor = vec4(finalColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const TWO_PI = Math.PI * 2;

/**
 * Shared base class for 35mm 24fps rotor blur-disc & solid-blade cross-fading.
 */
class BaseRotorStrobe {
  constructor({
    name,
    radius,
    crossFadeStartRpm,
    crossFadeEndRpm,
    filmFps = 24,
    discrete24fps = true,
    fragmentShader,
    uniforms,
    planeAxis = 'xz',
    solidBlades = null,
  }) {
    this.radius = radius;
    this.crossFadeStartRpm = crossFadeStartRpm;
    this.crossFadeEndRpm = crossFadeEndRpm;
    this.filmFps = filmFps;
    this.discrete24fps = discrete24fps;

    this.group = new THREE.Group();
    this.group.name = name;

    this.material = new THREE.ShaderMaterial({
      vertexShader: SHARED_VERTEX_SHADER,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms,
    });

    this.geometry = new THREE.PlaneGeometry(radius * 2, radius * 2);
    if (planeAxis === 'xz') {
      this.geometry.rotateX(-Math.PI / 2);
    } else {
      this.geometry.rotateY(Math.PI / 2);
    }

    this.blurDisc = new THREE.Mesh(this.geometry, this.material);
    this.blurDisc.name = `${name}BlurDisc`;
    this.blurDisc.renderOrder = 2;
    this.blurDisc.visible = false;
    this.group.add(this.blurDisc);

    this.solidBlades = null;
    this._solidMaterialCache = [];
    if (solidBlades) {
      this.setSolidBlades(solidBlades);
    }

    this._solidAngle = 0;
    this._frameAccum = 0;
  }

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

  setSolidOpacity(opacity) {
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
   * Public hook used when rotor blades detach during a crash: hides the blur disc
   * and restores full solid blade opacity for debris ragdoll rendering.
   */
  setDetached(detached) {
    if (detached) {
      this.blurDisc.visible = false;
      this.group.visible = false;
      if (this.solidBlades) {
        this.solidBlades.visible = true;
      }
      this.setSolidOpacity(1.0);
    } else {
      this.group.visible = true;
    }
  }

  hideBlurDisc() {
    this.blurDisc.visible = false;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * 1980s 35mm film-accurate main rotor visual effect (24 fps / 180° shutter).
 */
export class MainRotorStrobe extends BaseRotorStrobe {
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

    const fullWedgeAngleRad = THREE.MathUtils.degToRad(fullWedgeAngleDeg);

    super({
      name: 'MainRotorStrobe',
      radius,
      crossFadeStartRpm,
      crossFadeEndRpm,
      filmFps,
      discrete24fps,
      fragmentShader: MAIN_FRAGMENT_SHADER,
      planeAxis: 'xz',
      solidBlades,
      uniforms: {
        uWedgeAngle: { value: fullWedgeAngleRad },
        uMaxOpacity: { value: maxOpacity },
        uDiscOpacity: { value: 0.0 },
        uInnerRadius: { value: innerRadius },
        uTipRange: { value: new THREE.Vector2(tipRange[0], tipRange[1]) },
        uBaseColor: { value: new THREE.Color(baseColor) },
        uTipColor: { value: new THREE.Color(tipColor) },
        uBladeAngleOffset: { value: bladeAngleOffset },
      },
    });

    this.minWedgeAngleRad = THREE.MathUtils.degToRad(minWedgeAngleDeg);
    this.fullWedgeAngleRad = fullWedgeAngleRad;
    this._strobeAngle = 0;
  }

  update(dt, rpm = NOMINAL_ROTOR_RPM) {
    const safeRpm = Math.max(0, rpm);
    const trueRadPerSec = (safeRpm / 60) * TWO_PI;
    this._solidAngle = (this._solidAngle + trueRadPerSec * dt) % TWO_PI;

    const startRpm = this.crossFadeStartRpm;
    const endRpm = this.crossFadeEndRpm;

    if (safeRpm < startRpm) {
      if (this.solidBlades) {
        this.solidBlades.visible = true;
        this.solidBlades.rotation.y = this._solidAngle;
        this.setSolidOpacity(1.0);
      }
      this.blurDisc.visible = false;
      this.material.uniforms.uDiscOpacity.value = 0.0;
      this._strobeAngle = this._solidAngle;
      this._frameAccum = 0;
      return;
    }

    const bladePassFreq = (safeRpm / 60) * 2;
    const halfHarmonicHz = this.filmFps * 0.5;
    const apparentRadPerSec = (bladePassFreq - halfHarmonicHz) * Math.PI;

    if (this.discrete24fps) {
      const frameStep = 1 / this.filmFps;
      this._frameAccum += dt;
      while (this._frameAccum >= frameStep) {
        this._frameAccum -= frameStep;
        this._strobeAngle = (this._strobeAngle + apparentRadPerSec * frameStep) % TWO_PI;
      }
    } else {
      this._frameAccum = 0;
      this._strobeAngle = (this._strobeAngle + apparentRadPerSec * dt) % TWO_PI;
    }

    this.blurDisc.visible = true;
    this.blurDisc.rotation.y = this._strobeAngle;

    if (safeRpm <= endRpm) {
      const t = (safeRpm - startRpm) / Math.max(1e-5, endRpm - startRpm);
      if (this.solidBlades) {
        this.solidBlades.visible = true;
        this.solidBlades.rotation.y = this._solidAngle;
        this.setSolidOpacity(1.0 - t);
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
}

/**
 * 1980s 35mm film-accurate spinning tail rotor blur disc for Airwolf (Bell 222).
 */
export class TailRotorStrobe extends BaseRotorStrobe {
  constructor(options = {}) {
    const {
      radius = 1.01,
      tailGearRatio = 5.6,
      nominalMainRpm = NOMINAL_ROTOR_RPM,
      crossFadeStartRpm = 35,
      crossFadeEndRpm = 110,
      filmFps = 24,
      discrete24fps = true,
      whiteColor = 0xf3f1ed,
      tipColor = 0xfaf8f5,
      darkColor = 0x1b1f26,
      spokeColor = 0xdbe0e7,
      solidBlades = null,
    } = options;

    super({
      name: 'TailRotorStrobe',
      radius,
      crossFadeStartRpm,
      crossFadeEndRpm,
      filmFps,
      discrete24fps,
      fragmentShader: TAIL_FRAGMENT_SHADER,
      planeAxis: 'yz',
      solidBlades,
      uniforms: {
        uDiscOpacity: { value: 0.0 },
        uFullness: { value: 0.0 },
        uBladePhase: { value: 0.0 },
        uSpokePhase: { value: 0.0 },
        uWhiteColor: { value: new THREE.Color(whiteColor) },
        uTipColor: { value: new THREE.Color(tipColor) },
        uDarkColor: { value: new THREE.Color(darkColor) },
        uSpokeColor: { value: new THREE.Color(spokeColor) },
      },
    });

    this.tailGearRatio = tailGearRatio;
    this.nominalMainRpm = nominalMainRpm;

    this.hubGroup = new THREE.Group();
    this.hubGroup.name = 'TailRotorHubGroup';
    this.hubGroup.visible = false;

    this._shaftGeometry = new THREE.CylinderGeometry(0.034, 0.04, 0.22, 12);
    this._shaftGeometry.rotateZ(Math.PI / 2);
    this._shaftMaterial = new THREE.MeshStandardMaterial({
      color: 0x343a42,
      metalness: 0.6,
      roughness: 0.4,
    });
    const shaftMesh = new THREE.Mesh(this._shaftGeometry, this._shaftMaterial);
    shaftMesh.position.x = -0.095;
    this.hubGroup.add(shaftMesh);

    this._hubCapGeometry = new THREE.CylinderGeometry(0.042, 0.062, 0.048, 16);
    this._hubCapGeometry.rotateZ(Math.PI / 2);
    this._hubCapMaterial = new THREE.MeshStandardMaterial({
      color: 0x8c949e,
      metalness: 0.5,
      roughness: 0.38,
    });
    const hubCapMesh = new THREE.Mesh(this._hubCapGeometry, this._hubCapMaterial);
    hubCapMesh.position.x = 0.022;
    this.hubGroup.add(hubCapMesh);

    this.group.add(this.hubGroup);

    this._bladePhase = 0;
    this._spokePhase = 0;
  }

  update(dt, mainRotorRpm = NOMINAL_ROTOR_RPM) {
    const safeRpm = Math.max(0, mainRotorRpm);
    const tailRpm = safeRpm * this.tailGearRatio;
    const trueRadPerSec = (tailRpm / 60) * TWO_PI;
    this._solidAngle = (this._solidAngle + trueRadPerSec * dt) % TWO_PI;

    const startRpm = this.crossFadeStartRpm;
    const endRpm = this.crossFadeEndRpm;

    if (safeRpm < startRpm) {
      if (this.solidBlades) {
        this.solidBlades.visible = true;
        this.solidBlades.rotation.x = this._solidAngle;
        this.setSolidOpacity(1.0);
      }
      this.blurDisc.visible = false;
      this.hubGroup.visible = false;
      this.material.uniforms.uDiscOpacity.value = 0.0;
      this.material.uniforms.uFullness.value = 0.0;
      this._bladePhase = this._solidAngle;
      this._frameAccum = 0;
      return;
    }

    const rpmScale = safeRpm / this.nominalMainRpm;
    const bladeDriftRadPerSec = 9.5 * rpmScale;
    const spokeDriftRadPerSec = -22.0 * rpmScale;

    if (this.discrete24fps) {
      const frameStep = 1 / this.filmFps;
      this._frameAccum += dt;
      while (this._frameAccum >= frameStep) {
        this._frameAccum -= frameStep;
        this._bladePhase = (this._bladePhase + bladeDriftRadPerSec * frameStep) % TWO_PI;
        this._spokePhase = (this._spokePhase + spokeDriftRadPerSec * frameStep) % TWO_PI;
      }
    } else {
      this._frameAccum = 0;
      this._bladePhase = (this._bladePhase + bladeDriftRadPerSec * dt) % TWO_PI;
      this._spokePhase = (this._spokePhase + spokeDriftRadPerSec * dt) % TWO_PI;
    }

    this.material.uniforms.uBladePhase.value = this._bladePhase;
    this.material.uniforms.uSpokePhase.value = this._spokePhase;
    this.blurDisc.visible = true;
    this.hubGroup.visible = true;

    if (safeRpm <= endRpm) {
      const t = (safeRpm - startRpm) / Math.max(1e-5, endRpm - startRpm);
      if (this.solidBlades) {
        this.solidBlades.visible = true;
        this.solidBlades.rotation.x = this._solidAngle;
        this.setSolidOpacity(1.0 - t);
      }
      this.material.uniforms.uDiscOpacity.value = t;
      this.material.uniforms.uFullness.value = t;
    } else {
      if (this.solidBlades) {
        this.solidBlades.visible = false;
      }
      this.material.uniforms.uDiscOpacity.value = 1.0;
      this.material.uniforms.uFullness.value = 1.0;
    }
  }

  dispose() {
    super.dispose();
    this._shaftGeometry.dispose();
    this._shaftMaterial.dispose();
    this._hubCapGeometry.dispose();
    this._hubCapMaterial.dispose();
  }
}
