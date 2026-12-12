import * as THREE from 'three';
import { MOON_DIRECTION } from '../sky.js';

export const DEFAULT_LANDSCAPE_ID = 'desert';

/**
 * Declarative Landscape Registry.
 * Adding a new landscape only requires adding an entry here and exporting a
 * createWorld(scene) factory returning the LandscapeWorld contract.
 */
export const LANDSCAPES = {
  desert: {
    id: 'desert',
    name: 'Monument Valley',
    env: {
      stops: [
        [0.0, '#1e1138'],
        [0.4, '#7d2a56'],
        [0.55, '#ff9f4d'],
        [0.7, '#753827'],
        [1.0, '#2b1615'],
      ],
      sunSpotColor: [4.5, 2.3, 0.95],
      sunSpotRadius: 2.6,
    },
    load: async () => (await import('../terrain.js')).createDesertWorld,
  },
  desert_night: {
    id: 'desert_night',
    name: 'Monument Valley · Night',
    isNight: true,
    env: {
      stops: [
        [0.0, '#01030b'],
        [0.4, '#050d22'],
        [0.55, '#0b1936'],
        [0.7, '#050811'],
        [1.0, '#020308'],
      ],
      sunSpotColor: [0.9, 1.15, 1.65],
      sunSpotRadius: 1.8,
    },
    load: async () => (await import('../terrain.js')).createNightDesertWorld,
  },
  lake: {
    id: 'lake',
    name: 'Lake Hemet',
    env: {
      stops: [
        [0.0, '#143264'],
        [0.4, '#3a6796'],
        [0.55, '#f2a858'],
        [0.7, '#344c32'],
        [1.0, '#1a271c'],
      ],
      sunSpotColor: [4.2, 2.5, 1.15],
      sunSpotRadius: 2.6,
    },
    load: async () => (await import('../lakeWorld.js')).createLakeWorld,
  },
};

export function getLandscapeDescriptor(id) {
  return LANDSCAPES[id] || LANDSCAPES[DEFAULT_LANDSCAPE_ID];
}

const DEFAULT_OUTDOOR_LIGHTING = {
  hemiSky: 0xffb884,
  hemiGround: 0x3a1c2d,
  fogColor: 0x9a463d,
  fogDensity: 0.00132,
  sunIntensity: 2.65,
  rimIntensity: 0.88,
};

const LAIR_HEMI_SKY = new THREE.Color(0x1e4478);
const LAIR_HEMI_GND = new THREE.Color(0x020408);
const LAIR_FOG_COLOR = new THREE.Color(0x040914);
const LAIR_FOG_DENSITY = 0.0115;

function buildOutdoorEnvRT(renderer, envDesc, sunDirection) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const skyGeo = new THREE.SphereGeometry(20, 24, 16);
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 16;
  skyCanvas.height = 128;
  const ctx = skyCanvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, skyCanvas.height);
  for (let i = 0; i < envDesc.stops.length; i++) {
    const [offset, color] = envDesc.stops[i];
    grad.addColorStop(offset, color);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, skyCanvas.width, skyCanvas.height);

  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const spotRadius = envDesc.sunSpotRadius || 2.6;
  const [sr, sg, sb] = envDesc.sunSpotColor || [4.5, 2.3, 0.95];
  const sunSpotGeo = new THREE.SphereGeometry(spotRadius, 16, 12);
  const sunSpotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(sr, sg, sb) });
  const sunSpot = new THREE.Mesh(sunSpotGeo, sunSpotMat);
  sunSpot.position.copy(sunDirection).multiplyScalar(18);
  envScene.add(sunSpot);

  const rt = pmrem.fromScene(envScene, 0.04);

  skyGeo.dispose();
  skyMat.dispose();
  skyTex.dispose();
  sunSpotGeo.dispose();
  sunSpotMat.dispose();
  pmrem.dispose();

  return rt;
}

function buildLairEnvRT(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const lairScene = new THREE.Scene();

  const skyGeo = new THREE.SphereGeometry(20, 24, 16);
  const lairCanvas = document.createElement('canvas');
  lairCanvas.width = 16;
  lairCanvas.height = 128;
  const lCtx = lairCanvas.getContext('2d');
  const lGrad = lCtx.createLinearGradient(0, 0, 0, lairCanvas.height);
  lGrad.addColorStop(0.0, '#183760');
  lGrad.addColorStop(0.28, '#0b1c36');
  lGrad.addColorStop(0.52, '#03060c');
  lGrad.addColorStop(0.82, '#040303');
  lGrad.addColorStop(1.0, '#120d08');
  lCtx.fillStyle = lGrad;
  lCtx.fillRect(0, 0, lairCanvas.width, lairCanvas.height);

  const lairTex = new THREE.CanvasTexture(lairCanvas);
  lairTex.colorSpace = THREE.SRGBColorSpace;
  const lairMat = new THREE.MeshBasicMaterial({ map: lairTex, side: THREE.BackSide });
  lairScene.add(new THREE.Mesh(skyGeo, lairMat));

  const lairSpotGeo = new THREE.SphereGeometry(3.2, 16, 12);
  const lairSpotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6.2, 6.8, 7.6) });
  const lairSpot = new THREE.Mesh(lairSpotGeo, lairSpotMat);
  lairSpot.position.set(0, 18, 0);
  lairScene.add(lairSpot);

  const floorBounceGeo = new THREE.SphereGeometry(3.8, 12, 10);
  const floorBounceMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.65, 0.48, 0.3) });
  const floorBounce = new THREE.Mesh(floorBounceGeo, floorBounceMat);
  floorBounce.position.set(0, -18, 0);
  lairScene.add(floorBounce);

  const lairRT = pmrem.fromScene(lairScene, 0.04);

  skyGeo.dispose();
  lairMat.dispose();
  lairTex.dispose();
  lairSpotGeo.dispose();
  lairSpotMat.dispose();
  floorBounceGeo.dispose();
  floorBounceMat.dispose();
  pmrem.dispose();

  return lairRT;
}

const SLAS_HEMI_SKY = new THREE.Color(0x70e07c);
const SLAS_HEMI_GND = new THREE.Color(0x1a4220);
const SLAS_SUN_COLOR = new THREE.Color(0xa8ffb4);
const SLAS_RIM_COLOR = new THREE.Color(0x4cc46a);
const SLAS_FOG_COLOR = new THREE.Color(0x0a2412);
const DEFAULT_SUN_COLOR = 0xffd292;
const DEFAULT_RIM_COLOR = 0x76b0ff;

/**
 * Manages active landscape lifecycle, lazy PMREM environment caching,
 * outdoor-to-lair lighting blends, night SLAS lighting, and ground height queries.
 */
export function createWorldManager({ scene, renderer, sunDirection }) {
  const hemiLight = new THREE.HemisphereLight(0xffb884, 0x3a1c2d, 0.95);
  hemiLight.matrixAutoUpdate = false;
  hemiLight.updateMatrix();
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffd292, 2.65);
  sunLight.position.copy(sunDirection).multiplyScalar(420);
  sunLight.matrixAutoUpdate = false;
  sunLight.updateMatrix();
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0x76b0ff, 0.88);
  rimLight.position.set(-sunDirection.x * 260, 110, -sunDirection.z * 260);
  rimLight.matrixAutoUpdate = false;
  rimLight.updateMatrix();
  scene.add(rimLight);

  let lairRT = null;
  const outdoorEnvRTs = new Map();
  let activeWorld = null;
  let activeId = null;
  let loadSeq = 0;
  let disposed = false;

  const _outHemiSky = new THREE.Color();
  const _outHemiGnd = new THREE.Color();
  const _outSunColor = new THREE.Color();
  const _outRimColor = new THREE.Color();
  const _outFogColor = new THREE.Color();
  let lightClock = 0;
  let slasBlend = 0;

  async function loadLandscape(landscapeId = DEFAULT_LANDSCAPE_ID) {
    const desc = getLandscapeDescriptor(landscapeId);
    if (activeWorld && activeId === desc.id) {
      slasBlend = 0;
      activeWorld.setSlasMix?.(0);
      return { world: activeWorld, changed: false };
    }

    const seq = ++loadSeq;
    const createWorld = await desc.load();
    if (disposed || seq !== loadSeq) {
      return { world: activeWorld, changed: false };
    }

    if (!lairRT) {
      lairRT = buildLairEnvRT(renderer);
      if (!scene.environment) {
        scene.environment = lairRT.texture;
        scene.environmentIntensity = 0.85;
      }
    }
    if (!outdoorEnvRTs.has(desc.id)) {
      outdoorEnvRTs.set(desc.id, buildOutdoorEnvRT(renderer, desc.env, desc.isNight ? MOON_DIRECTION : sunDirection));
    }

    if (activeWorld) {
      activeWorld.dispose();
      activeWorld = null;
    }

    activeWorld = createWorld(scene);
    activeId = desc.id;
    slasBlend = 0;
    const lightDir = activeWorld.isNight ? MOON_DIRECTION : sunDirection;
    sunLight.position.copy(lightDir).multiplyScalar(420);
    sunLight.updateMatrix();
    rimLight.position.set(-lightDir.x * 260, 110, -lightDir.z * 260);
    rimLight.updateMatrix();
    return { world: activeWorld, changed: true };
  }

  function updateLighting(pos, inLair, dt, slasActive = false) {
    if (!activeWorld) return;
    lightClock += dt;

    const targetSlas = activeWorld.isNight && slasActive ? 1.0 : 0.0;
    if (dt > 0) {
      slasBlend = THREE.MathUtils.lerp(slasBlend, targetSlas, 1 - Math.exp(-6.5 * dt));
      if (Math.abs(slasBlend - targetSlas) < 0.002) slasBlend = targetSlas;
    } else {
      slasBlend = targetSlas;
    }

    let lairDepth = 0;
    if (inLair) {
      const heightT = THREE.MathUtils.clamp((pos.y - 18) / 32, 0, 1);
      lairDepth = 1 - heightT * heightT * (3 - 2 * heightT);
    }
    const effSlas = slasBlend * (1 - lairDepth);

    const lighting = activeWorld.lighting || DEFAULT_OUTDOOR_LIGHTING;
    _outHemiSky.setHex(lighting.hemiSky ?? DEFAULT_OUTDOOR_LIGHTING.hemiSky);
    _outHemiGnd.setHex(lighting.hemiGround ?? DEFAULT_OUTDOOR_LIGHTING.hemiGround);
    _outSunColor.setHex(lighting.sunColor ?? DEFAULT_SUN_COLOR);
    _outRimColor.setHex(lighting.rimColor ?? DEFAULT_RIM_COLOR);
    _outFogColor.setHex(lighting.fogColor ?? DEFAULT_OUTDOOR_LIGHTING.fogColor);
    const baseHemiInt = lighting.hemiIntensity ?? 0.95;
    const baseFogDensity = lighting.fogDensity ?? DEFAULT_OUTDOOR_LIGHTING.fogDensity;
    const baseSunInt = lighting.sunIntensity ?? DEFAULT_OUTDOOR_LIGHTING.sunIntensity;
    const baseRimInt = lighting.rimIntensity ?? DEFAULT_OUTDOOR_LIGHTING.rimIntensity;

    const outHemiInt = THREE.MathUtils.lerp(baseHemiInt, 1.85, effSlas);
    const outSunInt = THREE.MathUtils.lerp(baseSunInt, 2.3, effSlas);
    const outRimInt = THREE.MathUtils.lerp(baseRimInt, 1.0, effSlas);
    const outFogDensity = THREE.MathUtils.lerp(baseFogDensity, 0.00074, effSlas);

    _outHemiSky.lerp(SLAS_HEMI_SKY, effSlas);
    _outHemiGnd.lerp(SLAS_HEMI_GND, effSlas);
    _outSunColor.lerp(SLAS_SUN_COLOR, effSlas);
    _outRimColor.lerp(SLAS_RIM_COLOR, effSlas);
    _outFogColor.lerp(SLAS_FOG_COLOR, effSlas);

    hemiLight.intensity = THREE.MathUtils.lerp(outHemiInt, 0.06, lairDepth);
    hemiLight.color.copy(_outHemiSky).lerp(LAIR_HEMI_SKY, lairDepth);
    hemiLight.groundColor.copy(_outHemiGnd).lerp(LAIR_HEMI_GND, lairDepth);
    sunLight.color.copy(_outSunColor);
    sunLight.intensity = THREE.MathUtils.lerp(outSunInt, 0.0, lairDepth);
    rimLight.color.copy(_outRimColor);
    rimLight.intensity = THREE.MathUtils.lerp(outRimInt, 0.0, lairDepth);

    if (scene.fog) {
      scene.fog.color.copy(_outFogColor).lerp(LAIR_FOG_COLOR, lairDepth);
      scene.fog.density = THREE.MathUtils.lerp(outFogDensity, LAIR_FOG_DENSITY, lairDepth);
    }
    activeWorld.setAerialFogMix(1 - lairDepth);
    activeWorld.setSlasMix?.(effSlas);

    const outdoorRT = outdoorEnvRTs.get(activeId);
    const useLairEnv = lairDepth > 0.45 || !outdoorRT;
    const targetEnv = useLairEnv ? lairRT?.texture : outdoorRT.texture;
    if (targetEnv && scene.environment !== targetEnv) {
      scene.environment = targetEnv;
    }
    scene.environmentIntensity = useLairEnv
      ? THREE.MathUtils.lerp(0.45, 0.88, (lairDepth - 0.45) / 0.55)
      : THREE.MathUtils.lerp(1.0, 0.45, lairDepth / 0.45);

    activeWorld.lair.setLightingBlend(lairDepth, lightClock);
  }

  function getGroundHeight(x, z) {
    return activeWorld ? activeWorld.getGroundHeight(x, z) : 0;
  }

  function getActiveWorld() {
    return activeWorld;
  }

  function getActiveId() {
    return activeId;
  }

  function update(dt, pos) {
    if (activeWorld) {
      activeWorld.update(dt, pos);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (activeWorld) {
      activeWorld.dispose();
      activeWorld = null;
    }
    activeId = null;
    scene.remove(hemiLight);
    scene.remove(sunLight);
    scene.remove(rimLight);
    if (lairRT) {
      lairRT.dispose();
      lairRT = null;
    }
    for (const rt of outdoorEnvRTs.values()) {
      rt.dispose();
    }
    outdoorEnvRTs.clear();
  }

  return {
    loadLandscape,
    updateLighting,
    getGroundHeight,
    getActiveWorld,
    getActiveId,
    update,
    dispose,
  };
}
