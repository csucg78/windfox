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

  // 1. Inner luminous milky-white disc
  float innerDisc = 1.0 - smoothstep(0.63, 0.70, r);
  float hubSoft = mix(0.92, 1.0, smoothstep(0.04, 0.16, r));
  float innerEdgeGlow = exp(-pow((r - 0.64) / 0.05, 2.0)) * 0.12;
  float innerWeight = (0.76 * innerDisc * hubSoft) + innerEdgeGlow * innerDisc;

  // 2. Dark translucent middle gap band
  float darkBand = smoothstep(0.67, 0.72, r) * (1.0 - smoothstep(0.85, 0.90, r));
  float darkWeight = 0.10 * darkBand;

  // 3. Radial shutter spokes bridging the dark band
  float spoke1 = 0.5 + 0.5 * cos(angle * 16.0 - uSpokePhase);
  float spoke2 = 0.5 + 0.5 * cos(angle * 32.0 + uSpokePhase * 1.65);
  float spokes = pow(spoke1, 2.2) * 0.82 + pow(spoke2, 2.0) * 0.18;
  float spokeBand = smoothstep(0.65, 0.70, r) * (1.0 - smoothstep(0.89, 0.95, r));
  float spokeWeight = 0.36 * spokeBand * spokes;

  // 4. Bright outer white halo ring
  float outerRing = smoothstep(0.865, 0.905, r) * (1.0 - smoothstep(0.96, 1.0, r));
  float outerWeight = 0.78 * outerRing * mix(0.88, 1.05, spokes);

  // 2-blade strobe modulation and spool-up wedge transition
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

/**
 * 1980s 35mm film-accurate spinning tail rotor blur disc for Airwolf (Bell 222).
 * Renders the concentric three-zone painted rotor blur (luminous milky-white inner
 * disc, dark translucent gap bridged by radial shutter spokes, and bright white
 * outer halo ring) with RPM cross-fade and 24 fps stroboscopic phase stepping.
 */
export class TailRotorStrobeSystem {
  /**
   * @param {Object} [options]
   * @param {number} [options.radius=1.01] Tail rotor disc radius in scene units.
   * @param {number} [options.tailGearRatio=5.6] Tail-to-main rotor RPM multiplier.
   * @param {number} [options.crossFadeStartRpm=35] Main rotor RPM where blur disc begins fading in.
   * @param {number} [options.crossFadeEndRpm=110] Main rotor RPM where solid blades finish fading out.
   * @param {number} [options.filmFps=24] Simulated camera frame rate for stroboscopic cadence.
   * @param {boolean} [options.discrete24fps=true] Step shader phases on 1/filmFps intervals.
   * @param {THREE.ColorRepresentation} [options.whiteColor=0xf3f1ed] Inner milky-white disc color.
   * @param {THREE.ColorRepresentation} [options.tipColor=0xfaf8f5] Outer halo ring color.
   * @param {THREE.ColorRepresentation} [options.darkColor=0x1b1f26] Charcoal translucent band color.
   * @param {THREE.ColorRepresentation} [options.spokeColor=0xdbe0e7] Radial shutter spoke color.
   * @param {THREE.Object3D|null} [options.solidBlades=null] Solid 3D tail rotor mesh/group.
   */
  constructor(options = {}) {
    const {
      radius = 1.01,
      tailGearRatio = 5.6,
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

    this.radius = radius;
    this.tailGearRatio = tailGearRatio;
    this.crossFadeStartRpm = crossFadeStartRpm;
    this.crossFadeEndRpm = crossFadeEndRpm;
    this.filmFps = filmFps;
    this.discrete24fps = discrete24fps;

    this.group = new THREE.Group();
    this.group.name = 'TailRotorStrobeSystem';

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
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

    // YZ plane disc (normal along +X, matching Airwolf_Tail_Rotor_Blades spin axis)
    this.geometry = new THREE.PlaneGeometry(radius * 2, radius * 2);
    this.geometry.rotateY(Math.PI / 2);

    this.blurDisc = new THREE.Mesh(this.geometry, this.material);
    this.blurDisc.name = 'TailRotorStrobeBlurDisc';
    this.blurDisc.renderOrder = 2;
    this.blurDisc.visible = false;
    this.group.add(this.blurDisc);

    // Replacement drive shaft & hub cap visible when solid GLB mesh is faded out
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

    this.solidBlades = null;
    this._solidMaterialCache = [];
    if (solidBlades) {
      this.setSolidBlades(solidBlades);
    }

    this._solidAngle = 0;
    this._bladePhase = 0;
    this._spokePhase = 0;
    this._frameAccum = 0;
  }

  /**
   * Registers (or swaps) the solid 3D tail rotor mesh/group for RPM cross-fading.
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
   * Updates tail rotor blur disc visibility, cross-fade, and 24 fps phase stepping.
   * @param {number} dt Frame delta time in seconds.
   * @param {number} [mainRotorRpm=348] Current main rotor RPM.
   */
  update(dt, mainRotorRpm = 348) {
    const safeRpm = Math.max(0, mainRotorRpm);
    const tailRpm = safeRpm * this.tailGearRatio;
    const trueRadPerSec = (tailRpm / 60) * Math.PI * 2;
    this._solidAngle = (this._solidAngle + trueRadPerSec * dt) % (Math.PI * 2);

    const startRpm = this.crossFadeStartRpm;
    const endRpm = this.crossFadeEndRpm;

    if (safeRpm < startRpm) {
      if (this.solidBlades) {
        this.solidBlades.visible = true;
        this.solidBlades.rotation.x = this._solidAngle;
        this._setSolidOpacity(1.0);
      }
      this.blurDisc.visible = false;
      this.hubGroup.visible = false;
      this.material.uniforms.uDiscOpacity.value = 0.0;
      this.material.uniforms.uFullness.value = 0.0;
      this._bladePhase = this._solidAngle;
      this._frameAccum = 0;
      return;
    }

    const rpmScale = safeRpm / 348;
    const bladeDriftRadPerSec = 9.5 * rpmScale;
    const spokeDriftRadPerSec = -22.0 * rpmScale;

    if (this.discrete24fps) {
      const frameStep = 1 / this.filmFps;
      this._frameAccum += dt;
      while (this._frameAccum >= frameStep) {
        this._frameAccum -= frameStep;
        this._bladePhase = (this._bladePhase + bladeDriftRadPerSec * frameStep) % (Math.PI * 2);
        this._spokePhase = (this._spokePhase + spokeDriftRadPerSec * frameStep) % (Math.PI * 2);
      }
    } else {
      this._frameAccum = 0;
      this._bladePhase = (this._bladePhase + bladeDriftRadPerSec * dt) % (Math.PI * 2);
      this._spokePhase = (this._spokePhase + spokeDriftRadPerSec * dt) % (Math.PI * 2);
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
        this._setSolidOpacity(1.0 - t);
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

  /**
   * Disposes GPU geometry and material resources.
   */
  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    this._shaftGeometry.dispose();
    this._shaftMaterial.dispose();
    this._hubCapGeometry.dispose();
    this._hubCapMaterial.dispose();
  }
}
