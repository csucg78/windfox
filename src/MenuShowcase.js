import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const AUTO_ROTATE_SPEED = 0.42; // rad/s (~15s per full 360° orbit)
const DEFAULT_PITCH = 0.22; // Slight heroic top-down 3/4 angle
const MIN_PITCH = -0.35;
const MAX_PITCH = 0.85;
const DRAG_CLICK_THRESHOLD_PX = 6;

/**
 * Interactive 3D turntable showcase of the WindFox / Bell 222A helicopter
 * rendered on a transparent WebGL layer over the animated menu CRT grid.
 */
export class MenuShowcase {
  /**
   * @param {HTMLCanvasElement|null} canvas
   * @param {{ modelUrl?: string, onRequestClose?: () => void }} [options]
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.modelUrl = options.modelUrl || './models/windfox.glb';
    this.onRequestClose = typeof options.onRequestClose === 'function' ? options.onRequestClose : null;

    this.active = false;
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
    this.pmrem = null;
    this.envRT = null;

    this.turntable = null;
    this.modelPivot = null;
    this.mainRotor = null;
    this.tailRotor = null;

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
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;

    // Studio reflection environment so Airwolf's glossy obsidian hull & canopy gleam
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = 0.85;
    this.pmrem = pmrem;

    const camera = new THREE.PerspectiveCamera(36, Math.max(1, this.width) / Math.max(1, this.height), 0.1, 120);
    this.camera = camera;

    // Dramatic 1980s key + cyan-teal CRT rim + subtle under-bounce lighting
    const hemi = new THREE.HemisphereLight(0xdff5ff, 0x1a3442, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.3);
    keyLight.position.set(10, 14, 12);
    scene.add(keyLight);

    const cyanRim = new THREE.DirectionalLight(0x58c8e8, 2.1);
    cyanRim.position.set(-12, 6, -10);
    scene.add(cyanRim);

    const underFill = new THREE.DirectionalLight(0x6ecae0, 0.65);
    underFill.position.set(0, -10, 4);
    scene.add(underFill);

    this.turntable = new THREE.Group();
    scene.add(this.turntable);

    this.modelPivot = new THREE.Group();
    this.turntable.add(this.modelPivot);

    this.resize(this.width, this.height);
    this._loadModel();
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
    this.camera.position.set(0, dist * sinP, dist * cosP);
    this.camera.lookAt(0, 0, 0);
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

    // Smooth steady display rotation for main & tail rotors
    if (this.mainRotor) {
      this.mainRotor.rotation.y -= clampedDt * 5.2;
    }
    if (this.tailRotor) {
      this.tailRotor.rotation.x += clampedDt * 18.0;
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this._disposed = true;
    this.active = false;
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this._onPointerDown);
      this.canvas.removeEventListener('pointermove', this._onPointerMove);
      this.canvas.removeEventListener('pointerup', this._onPointerUp);
      this.canvas.removeEventListener('pointercancel', this._onPointerUp);
    }
    if (this.envRT) {
      this.envRT.dispose();
      this.envRT = null;
    }
    if (this.pmrem) {
      this.pmrem.dispose();
      this.pmrem = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
