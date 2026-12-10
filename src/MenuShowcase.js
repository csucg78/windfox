import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const AUTO_ROTATE_SPEED = 0.11; // rad/s (~57s per full 360° orbit — unhurried, readable showcase)
const DEFAULT_PITCH = 0.22; // Slight heroic top-down 3/4 angle
const MIN_PITCH = -0.35;
const MAX_PITCH = 0.85;
const DRAG_CLICK_THRESHOLD_PX = 6;
const SVG_NS = 'http://www.w3.org/2000/svg';
const CALLOUT_CHAR_INTERVAL_SEC = 0.042; // ~24 chars/sec — crisp, readable terminal cadence
const CALLOUT_HOLD_AFTER_TYPE_SEC = 3.0; // Extra reading pause after typing finishes before next call-out

/**
 * Curated Airwolf / Bell 222A technical call-outs anchored to actual named
 * meshes inside windfox.glb, dynamically surfaced as each subsystem rotates
 * toward the viewer.
 */
const AIRWOLF_CALLOUTS = [
  {
    id: 'flir-nose',
    meshName: 'Airwolf_Nose_FLIR_Dome',
    fallbackLocal: [0, -0.35, 5.2],
    title: 'FLIR & X-BAND NOSE',
    tag: 'ASPJ STEALTH',
    detail: 'Thermal imaging dome, X-band terrain radar & ASPJ lock-jammer',
  },
  {
    id: 'canopy',
    meshName: 'Airwolf_Canopy_Glazing',
    fallbackLocal: [0, 0.55, 2.8],
    title: 'PRESSURIZED COCKPIT',
    tag: '89,000 FT',
    detail: 'Bulletproof canopy · 89,000 ft pressurized ceiling · voice avionics',
  },
  {
    id: 'guns-stbd',
    meshName: 'Airwolf_Sponson_Weapon_Rig_Stbd',
    fallbackLocal: [1.55, -0.5, 0.5],
    title: 'SPONSON CHAIN GUNS',
    tag: '4×.50 + 2×30MM',
    detail: 'Retractable wing-root 30mm cannons & quad .50 BMG guns (40 rps)',
  },
  {
    id: 'guns-port',
    meshName: 'Airwolf_Sponson_Weapon_Rig_Port',
    fallbackLocal: [-1.55, -0.5, 0.5],
    title: 'SPONSON CHAIN GUNS',
    tag: '4×.50 + 2×30MM',
    detail: 'Retractable wing-root 30mm cannons & quad .50 BMG guns (40 rps)',
  },
  {
    id: 'adf-pod',
    meshName: 'Airwolf_Ventral_ADF_Pod',
    fallbackLocal: [0, -1.05, 0.6],
    title: 'VENTRAL ADF POD',
    tag: 'ORDNANCE BAY',
    detail: 'All-Directional Firing bay · Sidewinder, Maverick, Bullpup & Hellfire',
    alwaysBonus: 0.18,
  },
  {
    id: 'turbo-intakes',
    meshName: 'Airwolf_Cheek_Jet_Intakes',
    fallbackLocal: [0.95, 0.15, 0.2],
    title: 'AUX TURBOJET INTAKES',
    tag: 'MACH 2 MAX',
    detail: 'Supersonic thruster pods · 300 kt cruise · Mach 1+ / Mach 2 boost',
  },
  {
    id: 'turbo-exhaust',
    meshName: 'Airwolf_Rear_Turbojet_Nozzles',
    fallbackLocal: [0.7, 0.1, -2.2],
    title: 'THRUSTERS & SUNBURST',
    tag: 'IR FLARES',
    detail: 'Twin turbojet afterburners + Sunburst IR flare & chaff dispensers',
  },
  {
    id: 'main-rotor',
    meshName: 'Airwolf_Main_Rotor_Hub_and_Mast',
    fallbackLocal: [0, 1.85, 0],
    title: 'WHISPER-MODE ROTOR',
    tag: '40 FT DIA',
    detail: 'Acoustic-stealth 40 ft rotor · twin Lycoming LTS101 turboshafts',
    alwaysBonus: 0.22,
  },
  {
    id: 'stealth-hull',
    meshName: 'Airwolf_MidCabin_Side_Fairings',
    fallbackLocal: [-0.9, -0.1, -0.6],
    title: 'PHANTOM GRAY HULL',
    tag: '90% RAM',
    detail: 'Bell 222A (N3176S) · DuPont 5031X · 90% radar-absorbent armor',
  },
  {
    id: 'dorsal-intake',
    meshName: 'Airwolf_Dorsal_Intake_Tunnels',
    fallbackLocal: [0, 1.05, -0.9],
    title: 'DORSAL TURBINE BAY',
    tag: '1,450 MI',
    detail: 'Armored intake grates · 1,450 mi long-range + mid-air refueling',
  },
  {
    id: 'tail-rotor',
    meshName: 'Airwolf_Tail_Rotor_Blades',
    fallbackLocal: [0.24, 0.9, -6.1],
    title: 'ANTI-TORQUE TAIL',
    tag: 'NODA-MATIC',
    detail: 'Low-noise tail rotor · Bell Noda-Matic vibration isolation system',
    alwaysBonus: 0.15,
  },
];

/**
 * Interactive 3D turntable showcase of the WindFox / Bell 222A helicopter
 * rendered on a transparent WebGL layer over the animated menu CRT grid.
 */
export class MenuShowcase {
  /**
   * @param {HTMLCanvasElement|null} canvas
   * @param {{
   *   modelUrl?: string,
   *   onRequestClose?: () => void,
   *   onTypeChar?: (ch: string) => void,
   *   calloutsSvg?: SVGSVGElement|null,
   *   calloutsCards?: HTMLElement|null
   * }} [options]
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.modelUrl = options.modelUrl || './models/windfox.glb';
    this.onRequestClose = typeof options.onRequestClose === 'function' ? options.onRequestClose : null;
    this.onTypeChar = typeof options.onTypeChar === 'function' ? options.onTypeChar : null;
    this.calloutsSvg = options.calloutsSvg || null;
    this.calloutsCards = options.calloutsCards || null;

    this.active = false;
    this.loadingMode = false;
    this.width = typeof window !== 'undefined' ? window.innerWidth : 1280;
    this.height = typeof window !== 'undefined' ? window.innerHeight : 720;
    this.time = 0;

    this.yaw = -0.68; // Sleek front-quarter initial angle
    this.pitch = DEFAULT_PITCH;
    this.baseDistance = 15.5;

    this._initialized = false;
    this._loading = false;
    this._loaded = false;
    this._disposed = false;

    this.renderer = null;
    this.scene = null;
    this.camera = null;

    this.turntable = null;
    this.modelPivot = null;
    this.mainRotor = null;
    this.tailRotor = null;
    this._vectorUniforms = [];
    this._vectorGeometries = [];
    this._vectorMaterials = [];
    this._holoRing = null;

    this._callouts = [];
    this._activeCallout = null;
    this._recentCalloutIds = [];
    this._typingCallout = null;
    this._typeAccum = 0;
    this._tmpWorldPos = new THREE.Vector3();
    this._tmpCamPos = new THREE.Vector3();
    this._tmpCenterCamPos = new THREE.Vector3();
    this._tmpProj = new THREE.Vector3();

    // Pointer drag-to-orbit vs click-to-close tracking
    this._pointerDown = false;
    this._pointerId = null;
    this._dragMoved = false;
    this._downX = 0;
    this._downY = 0;
    this._lastX = 0;
    this._lastY = 0;

    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);

    if (this.canvas) {
      this.canvas.addEventListener('pointerdown', this._onPointerDown);
      this.canvas.addEventListener('pointermove', this._onPointerMove);
      this.canvas.addEventListener('pointerup', this._onPointerUp);
      this.canvas.addEventListener('pointercancel', this._onPointerUp);
    }
  }

  _initWebGL() {
    if (this._initialized || !this.canvas || this._disposed) return;
    this._initialized = true;

    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(36, Math.max(1, this.width) / Math.max(1, this.height), 0.1, 120);
    this.camera = camera;

    this.turntable = new THREE.Group();
    scene.add(this.turntable);

    this.modelPivot = new THREE.Group();
    this.turntable.add(this.modelPivot);

    this.resize(this.width, this.height);
    this._loadModel();
  }

  _createVectorCoreMaterial(rimHex, rimStrength = 0.55, opacity = 0.94) {
    const uniforms = {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color(0x0c0703) },
      uRimColor: { value: new THREE.Color(rimHex) },
      uRimStrength: { value: rimStrength },
      uOpacity: { value: opacity },
    };
    this._vectorUniforms.push(uniforms);

    const mat = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: 1.2,
      polygonOffsetUnits: 1.6,
      vertexShader: /* glsl */ `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec3 vWorldPos;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          vec4 mvPos = viewMatrix * worldPos;
          vViewPos = -mvPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uBaseColor;
        uniform vec3 uRimColor;
        uniform float uRimStrength;
        uniform float uOpacity;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalView);
          vec3 V = normalize(vViewPos);
          float ndotv = abs(dot(N, V));
          float fresnel = pow(1.0 - ndotv, 2.35);

          // Authentic CRT raster scanlines, subtle phosphor flicker & vertical radar sweep
          float scan = 0.78 + 0.22 * sin(gl_FragCoord.y * 2.15);
          float flicker = 0.965 + 0.035 * sin(uTime * 42.0);
          float sweepY = mod(uTime * 1.15, 8.0) - 4.0;
          float sweepBand = exp(-pow((vWorldPos.y - sweepY) * 2.2, 2.0)) * 0.34;

          vec3 col = uBaseColor + uRimColor * (fresnel * uRimStrength + sweepBand);
          col *= scan * flicker;
          gl_FragColor = vec4(col, uOpacity);
        }
      `,
    });
    this._vectorMaterials.push(mat);
    return mat;
  }

  _classifyPart(mesh) {
    let cur = mesh;
    while (cur) {
      const n = cur.name || '';
      if (n.includes('Weapon_Rig') || n.includes('ADF_Pod')) return 'weapon';
      if (n.includes('FLIR') || n.includes('Camera')) return 'sensor';
      if (n.includes('Canopy')) return 'canopy';
      if (n.includes('Rotor_Blades') || n.includes('Rotor_Hub')) return 'rotor';
      cur = cur.parent;
    }
    return 'hull';
  }

  _applyVectorStyle(model, size) {
    // High-contrast 1980s P3 Amber-Gold CRT phosphor palette against the cyan-teal grid
    const coreMats = {
      hull: this._createVectorCoreMaterial(0xff9e2c, 0.62, 0.94),
      canopy: this._createVectorCoreMaterial(0xffdf8c, 0.82, 0.7),
      weapon: this._createVectorCoreMaterial(0xff5232, 0.75, 0.92),
      sensor: this._createVectorCoreMaterial(0x4dff91, 0.72, 0.92),
      rotor: this._createVectorCoreMaterial(0xffbe55, 0.65, 0.88),
    };

    const edgeMats = {
      hull: new THREE.LineBasicMaterial({ color: 0xffc65c, transparent: true, opacity: 0.96 }),
      canopy: new THREE.LineBasicMaterial({ color: 0xffebb3, transparent: true, opacity: 0.98 }),
      weapon: new THREE.LineBasicMaterial({ color: 0xff623b, transparent: true, opacity: 0.98 }),
      sensor: new THREE.LineBasicMaterial({ color: 0x4dff91, transparent: true, opacity: 0.98 }),
      rotor: new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.94 }),
    };

    const subWireMat = new THREE.LineBasicMaterial({
      color: 0xff9426,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });

    Object.values(edgeMats).forEach((m) => this._vectorMaterials.push(m));
    this._vectorMaterials.push(subWireMat);

    const meshes = [];
    model.traverse((node) => {
      if (node.isMesh && node.geometry) {
        meshes.push(node);
      }
    });

    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      const kind = this._classifyPart(mesh);
      mesh.material = coreMats[kind];

      // Crisp structural vector edge lines
      const threshold = kind === 'rotor' ? 18 : 13;
      const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, threshold);
      this._vectorGeometries.push(edgesGeo);
      const edgesLines = new THREE.LineSegments(edgesGeo, edgeMats[kind]);
      edgesLines.renderOrder = 2;
      mesh.add(edgesLines);

      // Faint CAD wireframe grid on main fuselage/cowlings for 1980s vector feel
      if (kind === 'hull' || kind === 'canopy') {
        const wireGeo = new THREE.WireframeGeometry(mesh.geometry);
        this._vectorGeometries.push(wireGeo);
        const wireLines = new THREE.LineSegments(wireGeo, subWireMat);
        wireLines.renderOrder = 1;
        mesh.add(wireLines);
      }
    }

    // Add a subtle tactical vector compass ring beneath the helicopter
    this._buildHoloRing(Math.max(size.x, size.z) * 0.52, -size.y * 0.56);
  }

  _buildHoloRing(radius, yPos) {
    if (!this.turntable) return;
    const ringGroup = new THREE.Group();
    ringGroup.position.y = yPos;

    const ringPositions = [];
    const segs = 72;
    const pushCircle = (r) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        ringPositions.push(Math.cos(a0) * r, 0, Math.sin(a0) * r);
        ringPositions.push(Math.cos(a1) * r, 0, Math.sin(a1) * r);
      }
    };

    pushCircle(radius);
    pushCircle(radius * 0.72);

    // 24 radial degree ticks around the outer perimeter
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const isMajor = i % 6 === 0;
      const rIn = radius * (isMajor ? 0.88 : 0.94);
      const rOut = radius * (isMajor ? 1.07 : 1.03);
      ringPositions.push(Math.cos(a) * rIn, 0, Math.sin(a) * rIn);
      ringPositions.push(Math.cos(a) * rOut, 0, Math.sin(a) * rOut);
    }

    const ringGeo = new THREE.BufferGeometry();
    ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(ringPositions, 3));
    const ringMat = new THREE.LineBasicMaterial({
      color: 0xffa436,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    this._vectorGeometries.push(ringGeo);
    this._vectorMaterials.push(ringMat);

    const ringLines = new THREE.LineSegments(ringGeo, ringMat);
    ringGroup.add(ringLines);
    this.turntable.add(ringGroup);
    this._holoRing = ringGroup;
  }

  _loadModel() {
    if (this._loading || this._loaded || this._disposed) return;
    this._loading = true;

    const loader = new GLTFLoader();
    loader.load(
      this.modelUrl,
      (gltf) => {
        if (this._disposed || !this.modelPivot) return;
        const model = gltf.scene;

        // Retract landing gear if animation clip is present, or leave sleek flight stance
        if (gltf.animations && gltf.animations.length > 0) {
          const mixer = new THREE.AnimationMixer(model);
          const gearClip = THREE.AnimationClip.findByName(gltf.animations, 'GearDeploy');
          if (gearClip) {
            const action = mixer.clipAction(gearClip);
            action.loop = THREE.LoopOnce;
            action.clampWhenFinished = true;
            action.play();
            action.paused = true;
            action.time = 0; // Retracted sleek silhouette
            mixer.update(0);
          }
        }

        // Center model around its visual bounding box
        const box = new THREE.Box3().setFromObject(model);
        const center = new THREE.Vector3();
        const size = new THREE.Vector3();
        box.getCenter(center);
        box.getSize(size);

        model.position.set(-center.x, -center.y, -center.z);
        this.modelPivot.add(model);

        this.mainRotor = model.getObjectByName('Airwolf_Main_Rotor_Blades') || null;
        this.tailRotor = model.getObjectByName('Airwolf_Tail_Rotor_Blades') || null;

        // Compute comfortable framing distance based on bounding sphere
        const maxDim = Math.max(size.x, size.y, size.z, 10);
        this.baseDistance = maxDim * 1.32;
        this._initCallouts(model);
        this._applyVectorStyle(model, size);
        this._loaded = true;
        this._loading = false;
        this._updateCamera();
      },
      undefined,
      (err) => {
        this._loading = false;
        console.error('Failed to load showcase helicopter model:', err);
      }
    );
  }

  _updateCamera() {
    if (!this.camera) return;
    const aspect = Math.max(0.45, this.width / Math.max(1, this.height));
    // Pull back slightly on narrow portrait screens so rotor tips stay in frame
    const aspectBoost = aspect < 1.15 ? 1.15 / aspect : 1;
    const dist = this.baseDistance * Math.min(2.1, aspectBoost);

    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    const lookY = this.loadingMode ? -0.9 : 0;
    this.camera.position.set(0, dist * sinP + lookY * 0.35, dist * cosP);
    this.camera.lookAt(0, lookY, 0);
  }

  _handlePointerDown(event) {
    if (!this.active) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    this._pointerDown = true;
    this._pointerId = event.pointerId;
    this._dragMoved = false;
    this._downX = event.clientX;
    this._downY = event.clientY;
    this._lastX = event.clientX;
    this._lastY = event.clientY;
    if (this.canvas && typeof this.canvas.setPointerCapture === 'function') {
      try {
        this.canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failures
      }
    }
  }

  _handlePointerMove(event) {
    if (!this._pointerDown || event.pointerId !== this._pointerId) return;
    const dx = event.clientX - this._lastX;
    const dy = event.clientY - this._lastY;
    this._lastX = event.clientX;
    this._lastY = event.clientY;

    if (!this._dragMoved) {
      const totalDist = Math.hypot(event.clientX - this._downX, event.clientY - this._downY);
      if (totalDist >= DRAG_CLICK_THRESHOLD_PX) {
        this._dragMoved = true;
      }
    }

    if (this._dragMoved) {
      this.yaw += dx * 0.0085;
      this.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, this.pitch + dy * 0.0065));
      this._updateCamera();
    }
  }

  _handlePointerUp(event) {
    if (!this._pointerDown || event.pointerId !== this._pointerId) return;
    const wasClick = !this._dragMoved && event.type === 'pointerup';
    this._pointerDown = false;
    this._pointerId = null;
    this._dragMoved = false;
    if (this.canvas && typeof this.canvas.releasePointerCapture === 'function') {
      try {
        this.canvas.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore
      }
    }
    if (wasClick && this.active && this.onRequestClose) {
      this.onRequestClose();
    }
  }

  _initCallouts(model) {
    if (!this.calloutsSvg || !this.calloutsCards || typeof document === 'undefined') return;
    this._clearCallouts();

    model.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const partCenter = new THREE.Vector3();

    for (let i = 0; i < AIRWOLF_CALLOUTS.length; i++) {
      const spec = AIRWOLF_CALLOUTS[i];
      const obj = model.getObjectByName(spec.meshName);
      let anchorLocal;
      if (obj) {
        box.setFromObject(obj);
        if (!box.isEmpty()) {
          box.getCenter(partCenter);
          anchorLocal = partCenter.clone();
        }
      }
      if (!anchorLocal) {
        anchorLocal = new THREE.Vector3(
          spec.fallbackLocal[0],
          spec.fallbackLocal[1],
          spec.fallbackLocal[2]
        );
      }

      const g = document.createElementNS(SVG_NS, 'g');
      g.style.opacity = '0';

      const glowPath = document.createElementNS(SVG_NS, 'path');
      glowPath.setAttribute('class', 'callout-line-glow');

      const linePath = document.createElementNS(SVG_NS, 'path');
      linePath.setAttribute('class', 'callout-line');

      const ring = document.createElementNS(SVG_NS, 'circle');
      ring.setAttribute('class', 'callout-anchor-ring');
      ring.setAttribute('r', '5.5');

      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('class', 'callout-anchor-dot');
      dot.setAttribute('r', '2.2');

      g.appendChild(glowPath);
      g.appendChild(linePath);
      g.appendChild(ring);
      g.appendChild(dot);
      this.calloutsSvg.appendChild(g);

      const card = document.createElement('div');
      card.className = 'callout-card';
      const head = document.createElement('div');
      head.className = 'callout-head';
      const titleEl = document.createElement('span');
      titleEl.className = 'callout-title';
      const tagEl = document.createElement('span');
      tagEl.className = 'callout-tag';
      tagEl.textContent = spec.tag;
      tagEl.style.opacity = '0';
      head.appendChild(titleEl);
      head.appendChild(tagEl);

      const detailEl = document.createElement('div');
      detailEl.className = 'callout-detail';
      card.appendChild(head);
      card.appendChild(detailEl);
      this.calloutsCards.appendChild(card);

      this._callouts.push({
        spec,
        anchorLocal,
        g,
        glowPath,
        linePath,
        ring,
        dot,
        card,
        titleEl,
        tagEl,
        detailEl,
        alpha: 0,
        selected: false,
        holdTime: 0,
        doneTime: 0,
        typedCount: 0,
        totalChars: spec.title.length + spec.detail.length,
        side: 'right',
        ax: 0,
        ay: 0,
        cardY: null,
        score: -999,
      });
    }
  }

  _clearCallouts() {
    if (this.calloutsSvg) {
      this.calloutsSvg.innerHTML = '';
    }
    if (this.calloutsCards) {
      this.calloutsCards.innerHTML = '';
    }
    this._callouts.length = 0;
  }

  _resetCalloutTyping(c) {
    c.typedCount = 0;
    c.titleEl.textContent = '';
    c.detailEl.textContent = '';
    c.tagEl.style.opacity = '0';
    c.titleEl.classList.remove('is-typing');
    c.detailEl.classList.remove('is-typing');
    if (this._typingCallout === c) {
      this._typingCallout = null;
    }
  }

  _hideCalloutsImmediate() {
    this._activeCallout = null;
    this._recentCalloutIds.length = 0;
    this._typingCallout = null;
    this._typeAccum = 0;
    for (let i = 0; i < this._callouts.length; i++) {
      const c = this._callouts[i];
      c.alpha = 0;
      c.selected = false;
      c.holdTime = 0;
      c.doneTime = 0;
      c.cardY = null;
      this._resetCalloutTyping(c);
      c.g.style.opacity = '0';
      c.card.style.opacity = '0';
    }
  }

  _stepCalloutTypewriter(dt) {
    // Release active typer if it finished or was deselected
    if (
      this._typingCallout &&
      (!this._typingCallout.selected || this._typingCallout.typedCount >= this._typingCallout.totalChars)
    ) {
      this._typingCallout.titleEl.classList.remove('is-typing');
      this._typingCallout.detailEl.classList.remove('is-typing');
      this._typingCallout = null;
    }

    // Pick next visible call-out that still has characters to type
    if (!this._typingCallout) {
      let best = null;
      for (let i = 0; i < this._callouts.length; i++) {
        const c = this._callouts[i];
        if (!c.selected || c.alpha < 0.25 || c.typedCount >= c.totalChars) continue;
        if (!best || c.holdTime > best.holdTime) {
          best = c;
        }
      }
      if (best) {
        this._typingCallout = best;
        this._typeAccum = CALLOUT_CHAR_INTERVAL_SEC; // Type first character right away
      }
    }

    const active = this._typingCallout;
    if (!active) return;

    this._typeAccum += dt;
    while (this._typeAccum >= CALLOUT_CHAR_INTERVAL_SEC && active.typedCount < active.totalChars) {
      this._typeAccum -= CALLOUT_CHAR_INTERVAL_SEC;
      const titleLen = active.spec.title.length;
      const idx = active.typedCount++;
      let ch;
      if (idx < titleLen) {
        ch = active.spec.title[idx];
        active.titleEl.textContent = active.spec.title.slice(0, idx + 1);
        active.titleEl.classList.add('is-typing');
        active.detailEl.classList.remove('is-typing');
        if (idx + 1 === titleLen) {
          active.tagEl.style.opacity = '1';
        }
      } else {
        const detailIdx = idx - titleLen;
        ch = active.spec.detail[detailIdx];
        active.titleEl.classList.remove('is-typing');
        active.detailEl.textContent = active.spec.detail.slice(0, detailIdx + 1);
        active.detailEl.classList.add('is-typing');
      }
      if (this.onTypeChar && ch) {
        this.onTypeChar(ch);
      }
    }

    if (active.typedCount >= active.totalChars) {
      active.titleEl.classList.remove('is-typing');
      active.detailEl.classList.remove('is-typing');
      this._typingCallout = null;
    }
  }

  _updateCallouts(dt) {
    if (!this._loaded || !this.modelPivot || !this.camera || this._callouts.length === 0) return;
    const w = this.width;
    const h = this.height;
    if (w < 360 || h < 280) return;

    this.turntable.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);

    const cx = w * 0.5;
    const isCompact = w < 760;
    const cardW = isCompact ? 186 : 248;
    const marginX = isCompact ? 12 : Math.max(22, Math.min(48, w * 0.036));
    const topBound = isCompact ? 42 : 52;
    const bottomBound = this.loadingMode
      ? Math.max(topBound + 40, h - (isCompact ? 168 : 186))
      : Math.max(topBound + 40, h - (isCompact ? 78 : 88));

    // Helicopter center in camera space (negative Z is in front of camera)
    this._tmpCenterCamPos.set(0, 0, 0).applyMatrix4(this.modelPivot.matrixWorld);
    this._tmpCenterCamPos.applyMatrix4(this.camera.matrixWorldInverse);
    const centerCamZ = this._tmpCenterCamPos.z;
    const depthScale = Math.max(2.5, this.baseDistance * 0.28);

    const candidates = [];

    for (let i = 0; i < this._callouts.length; i++) {
      const c = this._callouts[i];
      this._tmpWorldPos.copy(c.anchorLocal).applyMatrix4(this.modelPivot.matrixWorld);

      this._tmpCamPos.copy(this._tmpWorldPos).applyMatrix4(this.camera.matrixWorldInverse);
      const facing = (this._tmpCamPos.z - centerCamZ) / depthScale;

      this._tmpProj.copy(this._tmpWorldPos).project(this.camera);
      const ax = (this._tmpProj.x * 0.5 + 0.5) * w;
      const ay = (-this._tmpProj.y * 0.5 + 0.5) * h;
      c.ax = ax;
      c.ay = ay;

      const inBounds =
        this._tmpProj.z > -1 &&
        this._tmpProj.z < 1 &&
        ax > marginX + cardW * 0.35 &&
        ax < w - marginX - cardW * 0.35 &&
        ay > 28 &&
        ay < bottomBound + 34;

      const bonus = c.spec.alwaysBonus || 0;
      const edgeSpread = Math.min(0.25, Math.abs(this._tmpProj.x) * 0.35);
      // Penalize recently shown call-outs so we cycle cleanly through all Airwolf systems
      const recentIdx = this._recentCalloutIds.indexOf(c.spec.title);
      const recentPenalty = recentIdx >= 0 ? 1.8 - recentIdx * 0.2 : 0;
      c.score = inBounds ? facing + bonus + edgeSpread - recentPenalty : -999;

      if (c.alpha < 0.08) {
        c.side = ax < cx ? 'left' : 'right';
      }

      if (inBounds) {
        candidates.push(c);
      }
    }

    // Strict single-callout spotlight: hold active callout until typing + reading pause complete
    if (this._activeCallout) {
      const cur = this._activeCallout;
      cur.holdTime += dt;
      const finishedTyping = cur.typedCount >= cur.totalChars;
      if (finishedTyping) {
        cur.doneTime += dt;
      }
      const offscreen = cur.score <= -900;
      if (offscreen || (finishedTyping && cur.doneTime >= CALLOUT_HOLD_AFTER_TYPE_SEC)) {
        cur.selected = false;
        this._activeCallout = null;
      }
    }

    // Wait until any previous call-out has faded out before activating the next one
    const anyStillVisible = this._callouts.some((c) => c.alpha > 0.08);
    if (!this._activeCallout && !anyStillVisible && candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score);
      const next = candidates[0];
      if (next && next.score > -2.5) {
        this._activeCallout = next;
        next.selected = true;
        next.holdTime = 0;
        next.doneTime = 0;
        next.side = next.ax < cx ? 'left' : 'right';
        // Record in recent ring buffer so all subsystems get a turn
        const prevIdx = this._recentCalloutIds.indexOf(next.spec.title);
        if (prevIdx >= 0) this._recentCalloutIds.splice(prevIdx, 1);
        this._recentCalloutIds.unshift(next.spec.title);
        if (this._recentCalloutIds.length > 6) {
          this._recentCalloutIds.pop();
        }
      }
    }

    const fadeRate = Math.min(1, dt * 4.5);
    const smoothY = 1 - Math.exp(-9.5 * dt);

    for (let i = 0; i < this._callouts.length; i++) {
      const c = this._callouts[i];
      const targetAlpha = c.selected ? 1 : 0;
      c.alpha += (targetAlpha - c.alpha) * fadeRate;
      if (c.alpha < 0.01 && targetAlpha === 0) {
        c.alpha = 0;
        c.holdTime = 0;
        c.doneTime = 0;
        c.cardY = null;
        this._resetCalloutTyping(c);
        c.g.style.opacity = '0';
        c.card.style.opacity = '0';
        continue;
      }

      const isLeft = c.side === 'left';
      const targetY = Math.max(topBound, Math.min(bottomBound, c.ay));
      if (c.cardY === null) {
        c.cardY = targetY;
      } else {
        c.cardY += (targetY - c.cardY) * smoothY;
      }

      const cardLeft = isLeft ? marginX : w - marginX - cardW;
      const edgeX = isLeft ? cardLeft + cardW : cardLeft;
      const ey = c.cardY;
      const dy = Math.abs(ey - c.ay);
      const diag = Math.min(54, Math.max(18, dy * 0.72));
      const ex = isLeft
        ? Math.max(edgeX + 14, Math.min(c.ax, c.ax - diag))
        : Math.min(edgeX - 14, Math.max(c.ax, c.ax + diag));

      const d = `M ${c.ax.toFixed(1)} ${c.ay.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)} L ${edgeX.toFixed(1)} ${ey.toFixed(1)}`;
      c.glowPath.setAttribute('d', d);
      c.linePath.setAttribute('d', d);
      c.ring.setAttribute('cx', c.ax.toFixed(1));
      c.ring.setAttribute('cy', c.ay.toFixed(1));
      c.dot.setAttribute('cx', c.ax.toFixed(1));
      c.dot.setAttribute('cy', c.ay.toFixed(1));

      const alphaStr = c.alpha.toFixed(3);
      c.g.style.opacity = alphaStr;

      c.card.classList.toggle('is-left', isLeft);
      c.card.classList.toggle('is-right', !isLeft);
      c.card.style.opacity = alphaStr;
      c.card.style.transform = `translate3d(${cardLeft.toFixed(1)}px, ${(ey - 28).toFixed(1)}px, 0)`;
    }

    this._stepCalloutTypewriter(dt);
  }

  setLoadingMode(enabled) {
    const next = Boolean(enabled);
    if (this.loadingMode === next) return;
    this.loadingMode = next;
    this._updateCamera();
  }

  setActive(active) {
    const next = Boolean(active);
    if (this.active === next) return;
    this.active = next;
    if (next) {
      this._initWebGL();
      this.pitch = DEFAULT_PITCH;
      this.resize(this.width, this.height);
    } else {
      this._pointerDown = false;
      this._pointerId = null;
      this._dragMoved = false;
      this._hideCalloutsImmediate();
    }
  }

  isActive() {
    return this.active;
  }

  resize(width, height) {
    this.width = Math.max(1, width || 1);
    this.height = Math.max(1, height || 1);
    if (!this.renderer || !this.camera) return;
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height, false);
    this._updateCamera();
  }

  update(dt = 0) {
    if (!this.active || !this.renderer || !this.scene || !this.camera) return;
    const clampedDt = Math.min(Math.max(dt || 0, 0), 0.05);
    this.time += clampedDt;

    if (!this._pointerDown) {
      this.yaw += clampedDt * AUTO_ROTATE_SPEED;
    }

    if (this.turntable) {
      this.turntable.rotation.y = this.yaw;
      // Subtle airborne hover float & gentle bank breath
      this.turntable.position.y = Math.sin(this.time * 1.25) * 0.14;
      this.turntable.rotation.z = Math.sin(this.time * 0.85) * 0.025;
      this.turntable.rotation.x = Math.cos(this.time * 0.7) * 0.018;
    }

    // Advance CRT scanline / radar sweep shader uniform
    for (let i = 0; i < this._vectorUniforms.length; i++) {
      this._vectorUniforms[i].uTime.value = this.time;
    }

    // Smooth steady display rotation for main & tail rotors
    if (this.mainRotor) {
      this.mainRotor.rotation.y -= clampedDt * 2.6;
    }
    if (this.tailRotor) {
      this.tailRotor.rotation.x += clampedDt * 9.5;
    }
    if (this._holoRing) {
      this._holoRing.rotation.y = -this.time * 0.06;
    }

    this.renderer.render(this.scene, this.camera);
    this._updateCallouts(clampedDt);
  }

  dispose() {
    this._disposed = true;
    this.active = false;
    this._clearCallouts();
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this._onPointerDown);
      this.canvas.removeEventListener('pointermove', this._onPointerMove);
      this.canvas.removeEventListener('pointerup', this._onPointerUp);
      this.canvas.removeEventListener('pointercancel', this._onPointerUp);
    }
    for (let i = 0; i < this._vectorGeometries.length; i++) {
      this._vectorGeometries[i].dispose();
    }
    this._vectorGeometries.length = 0;
    for (let i = 0; i < this._vectorMaterials.length; i++) {
      this._vectorMaterials[i].dispose();
    }
    this._vectorMaterials.length = 0;
    this._vectorUniforms.length = 0;
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
