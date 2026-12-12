import { ALT_CEILING_FEET, ASSETS } from '../core/constants.js';

const CEILING_LABEL = `${ALT_CEILING_FEET.toLocaleString('en-US')} FT`;

/**
 * Single source of truth for the Airwolf 3D model contract.
 *
 * When updating or replacing the Blender model (`public/models/windfox.glb`),
 * update this manifest — or place matching `Socket_*` Empty nodes inside
 * Blender so the runtime adapter (`airwolfModelAdapter.js`) binds pivots,
 * weapon muzzles, afterburners, wing trails, and cockpit avionics automatically.
 *
 * Coordinate convention:
 * - All `sockets.*.position` vectors are in `modelContainer` local space
 *   (the GLB's exported Y-up coordinate frame, before `transform` is applied).
 * - `transform` maps GLB local space into Airwolf's `hullPivot` flight frame
 *   (where game forward is `-Z`, right is `+X`, up is `+Y`).
 *
 * Keep this file pure JavaScript (no Three.js / DOM imports) so both the
 * browser runtime and Node.js validation scripts (`npm run inspect:airwolf`)
 * share the exact same contract.
 */
export const AIRWOLF_MODEL_SPEC = {
  id: 'bell-222a-windfox',
  url: ASSETS.AIRWOLF_MODEL,

  /** Maps exported GLB local space into Airwolf's flight `hullPivot` frame. */
  transform: {
    scale: [1, 1, 1],
    rotation: [0, Math.PI, 0],
    offset: [0, -1.2, 0],
  },

  /** Vertical clearances and rotor-strike envelope in world/flight meters. */
  clearance: {
    gearDown: 1.35,
    gearUp: 2.0,
    crashed: 1.15,
    rotorProbeRadius: 4.6,
    rotorProbeHeight: 2.24,
  },

  /**
   * Logical part bindings -> ordered candidate node names (primary + aliases).
   * Multi-mesh roles (`canopyGlazing`, `gearStruts`) match every listed node present.
   */
  parts: {
    mainRotorBlades: ['Airwolf_Main_Rotor_Blades'],
    tailRotorBlades: ['Airwolf_Tail_Rotor_Blades'],
    canopyGlazing: ['Airwolf_Canopy_Glazing'],
    gearStruts: [
      'Airwolf_Main_Gear_Strut_Port',
      'Airwolf_Main_Gear_Strut_Stbd',
      'Airwolf_Nose_Gear_Strut',
    ],
  },

  /**
   * Named attachment sockets in GLB / `modelContainer` local space.
   *
   * Resolution order at runtime:
   *   1. A Blender Empty (or node) matching `nodeName` (or `aliases`) in the GLB
   *   2. For rotors, the resolved blade node's own non-zero pivot translation
   *   3. The fallback `position` / `rotation` declared below
   */
  sockets: {
    mainRotor: {
      nodeName: 'Socket_MainRotor',
      position: [0, 3.444, 2.18],
    },
    tailRotor: {
      nodeName: 'Socket_TailRotor',
      position: [0.24, 2.22, -6.18],
    },
    muzzlePort: {
      nodeName: 'Socket_Muzzle_Port',
      position: [1.75, 0.68, 1.75],
    },
    muzzleStbd: {
      nodeName: 'Socket_Muzzle_Stbd',
      position: [-1.75, 0.68, 1.75],
    },
    muzzleVentral: {
      nodeName: 'Socket_Muzzle_Ventral',
      position: [0, 0.42, 3.65],
    },
    afterburnerPort: {
      nodeName: 'Socket_Afterburner_Port',
      position: [0.84, 0.7, -0.85],
    },
    afterburnerStbd: {
      nodeName: 'Socket_Afterburner_Stbd',
      position: [-0.84, 0.7, -0.85],
    },
    wingTrailPort: {
      nodeName: 'Socket_WingTrail_Port',
      position: [1.88, 0.68, 0.45],
    },
    wingTrailStbd: {
      nodeName: 'Socket_WingTrail_Stbd',
      position: [-1.88, 0.68, 0.45],
    },
    cockpitEye: {
      nodeName: 'Socket_Cockpit_Eye',
      position: [-0.36, 1.5, 3.86],
    },
    cockpitLight: {
      nodeName: 'Socket_Cockpit_Light',
      position: [0, 1.62, 3.95],
    },
    cockpitMainDash: {
      nodeName: 'Socket_Cockpit_MainDash',
      position: [0, 1.0, 4.532],
      rotation: [0, Math.PI, 0],
    },
    cockpitPodCrt: {
      nodeName: 'Socket_Cockpit_PodCrt',
      position: [0, 1.21, 4.462],
      rotation: [0, Math.PI, 0],
    },
    cockpitConsole: {
      nodeName: 'Socket_Cockpit_Console',
      position: [0, 0.946, 4.14],
      rotation: [0, Math.PI, 0],
    },
  },

  /** Main & tail rotor geometry and 35mm strobe parameters. */
  rotors: {
    main: {
      radius: 6.07,
      bladeAngleOffset: -1.9714,
      discrete24fps: true,
      cyclicTiltMax: 0.055,
      showcaseSpinSpeed: -2.6,
    },
    tail: {
      radius: 1.01,
      discrete24fps: true,
      showcaseSpinSpeed: 9.5,
    },
  },

  /**
   * Animation clip contract.
   * `deployedAtEnd: true` means clip time 0 = retracted/stowed, duration = deployed.
   */
  animations: {
    gear: {
      clipName: 'GearDeploy',
      aliases: ['LandingGear', 'Gear'],
      deployedAtEnd: true,
    },
    weapons: {
      clipName: 'WeaponsDeploy',
      aliases: ['WeaponDeploy', 'Weapons'],
      deployedAtEnd: true,
    },
  },

  /**
   * Procedural cockpit CRT overlay & canopy glazing configuration.
   * Set `proceduralPanelsEnabled: false` if a future Blender model supplies
   * its own baked/emissive cockpit instrument displays.
   */
  cockpit: {
    proceduralPanelsEnabled: true,
    canopyOpacity: {
      external: 0.52,
      cockpit: 0.08,
    },
    light: {
      color: 0x9ec4b8,
      intensity: 1.8,
      distance: 3.2,
    },
    panels: {
      mainDash: { width: 1.16, height: 0.29 },
      podCrt: { width: 0.52, height: 0.115 },
      console: { width: 0.2, height: 0.96 },
    },
  },

  /** Exterior flight FX dimensions derived from the airframe silhouette. */
  fx: {
    afterburner: {
      coneRadius: 0.18,
      coneLength: 1.7,
      color: 0xff9b3d,
    },
    contactShadow: {
      width: 14.5,
      length: 16.5,
    },
    downwash: {
      size: 24,
    },
  },

  /**
   * Breakable structural parts for ragdoll crash physics.
   * If a future model completely renames parts and zero listed names match,
   * `autoFallback` lets top-level non-fuselage assemblies break off gracefully.
   */
  damage: {
    gearStrutNames: [
      'Airwolf_Main_Gear_Strut_Port',
      'Airwolf_Main_Gear_Strut_Stbd',
      'Airwolf_Nose_Gear_Strut',
    ],
    autoFallback: {
      enabled: true,
      excludePatterns: ['Fuselage_Hull', 'Cockpit_Shell_Liner', 'Cockpit_Interior', 'Socket_'],
    },
    breakableParts: [
      // Tier 0: outer assemblies that tear free immediately on any crash impact
      { name: 'Airwolf_Main_Rotor_Blades', tier: 0, restitution: 0.46, smokes: true, blastScale: 1.45 },
      { name: 'Airwolf_Tail_Rotor_Blades', tier: 0, restitution: 0.45, smokes: false, blastScale: 1.35 },
      { name: 'Airwolf_Canopy_Glazing', tier: 0, restitution: 0.38, smokes: false, blastScale: 1.3 },
      { name: 'Airwolf_Sponson_Weapon_Rig_Port', tier: 0, restitution: 0.36, smokes: false, blastScale: 1.25 },
      { name: 'Airwolf_Sponson_Weapon_Rig_Stbd', tier: 0, restitution: 0.36, smokes: false, blastScale: 1.25 },
      { name: 'Airwolf_Main_Gear_Strut_Port', tier: 0, restitution: 0.52, smokes: false, blastScale: 1.2 },
      { name: 'Airwolf_Main_Gear_Strut_Stbd', tier: 0, restitution: 0.52, smokes: false, blastScale: 1.2 },
      { name: 'Airwolf_Nose_Gear_Strut', tier: 0, restitution: 0.52, smokes: false, blastScale: 1.25 },
      { name: 'Airwolf_Nose_FLIR_Dome', tier: 0, restitution: 0.42, smokes: false, blastScale: 1.4 },
      { name: 'Airwolf_Starboard_Nose_Camera', tier: 0, restitution: 0.4, smokes: false, blastScale: 1.35 },
      { name: 'Airwolf_Ventral_ADF_Pod', tier: 0, restitution: 0.38, smokes: false, blastScale: 1.15 },
      { name: 'Airwolf_Cheek_Jet_Intakes', tier: 0, restitution: 0.36, smokes: false, blastScale: 1.2 },
      { name: 'Airwolf_LTS101_Exhaust_Hoods', tier: 0, restitution: 0.38, smokes: false, blastScale: 1.3 },
      { name: 'Airwolf_Rear_Turbojet_Exhaust_Beaks', tier: 0, restitution: 0.4, smokes: false, blastScale: 1.35 },
      { name: 'Airwolf_Stabilizer_Endplates', tier: 0, restitution: 0.4, smokes: false, blastScale: 1.3 },
      { name: 'Airwolf_Ventral_Fin', tier: 0, restitution: 0.4, smokes: false, blastScale: 1.25 },
      { name: 'Airwolf_Tail_Skid', tier: 0, restitution: 0.42, smokes: false, blastScale: 1.2 },

      // Tier 1: heavy structural limbs (tear free on high-speed impact or first bounce)
      { name: 'Airwolf_Vertical_Fin', tier: 1, restitution: 0.34, smokes: true, blastScale: 1.1 },
      { name: 'Airwolf_Horizontal_Stabilizer', tier: 1, restitution: 0.38, smokes: false, blastScale: 1.15 },
      { name: 'Airwolf_Sponsons', tier: 1, restitution: 0.32, smokes: true, blastScale: 1.0 },
      { name: 'Airwolf_Aft_Turboshaft_Cowling', tier: 1, restitution: 0.34, smokes: true, blastScale: 1.05 },
      { name: 'Airwolf_Forward_Mast_and_Base_Cowling', tier: 1, restitution: 0.34, smokes: false, blastScale: 1.05 },
      { name: 'Airwolf_Main_Rotor_Hub_and_Mast', tier: 1, restitution: 0.36, smokes: false, blastScale: 1.15 },
      { name: 'Airwolf_Rear_Turbojet_Nozzles', tier: 1, restitution: 0.36, smokes: true, blastScale: 1.1 },
      { name: 'Airwolf_Probert_Nose_Spine', tier: 1, restitution: 0.36, smokes: false, blastScale: 1.15 },
      { name: 'Airwolf_MidCabin_Side_Fairings', tier: 1, restitution: 0.34, smokes: false, blastScale: 1.0 },
      { name: 'Airwolf_Dorsal_Intake_Tunnels', tier: 1, restitution: 0.34, smokes: false, blastScale: 1.05 },
    ],
  },

  /** Pre-flight 3D vector-CRT showcase classification and callout anchors. */
  showcase: {
    partCategoryRules: [
      { category: 'weapon', patterns: ['Weapon_Rig', 'Weapon', 'Cannon', 'ADF_Pod', 'Missile'] },
      { category: 'sensor', patterns: ['FLIR', 'Camera', 'Radar', 'Optics'] },
      { category: 'canopy', patterns: ['Canopy', 'Windshield', 'Glazing'] },
      { category: 'rotor', patterns: ['Rotor_Blades', 'Rotor_Hub', 'Rotor'] },
    ],
    callouts: [
      {
        id: 'flir-nose',
        meshName: 'Airwolf_Nose_FLIR_Dome',
        socketName: 'Socket_Callout_Flir',
        fallbackLocal: [0, -0.35, 5.2],
        title: 'FLIR & X-BAND NOSE',
        tag: 'ASPJ STEALTH',
        detail: 'Thermal imaging dome, X-band terrain radar & ASPJ lock-jammer',
      },
      {
        id: 'canopy',
        meshName: 'Airwolf_Canopy_Glazing',
        socketName: 'Socket_Callout_Canopy',
        fallbackLocal: [0, 0.55, 2.8],
        title: 'PRESSURIZED COCKPIT',
        tag: CEILING_LABEL,
        detail: `Bulletproof canopy · ${CEILING_LABEL.toLowerCase()} pressurized ceiling · voice avionics`,
      },
      {
        id: 'guns-stbd',
        meshName: 'Airwolf_Sponson_Weapon_Rig_Stbd',
        socketName: 'Socket_Muzzle_Stbd',
        fallbackLocal: [1.55, -0.5, 0.5],
        title: 'SPONSON CHAIN GUNS',
        tag: '4×.50 + 2×30MM',
        detail: 'Retractable wing-root 30mm cannons & quad .50 BMG guns (40 rps)',
      },
      {
        id: 'guns-port',
        meshName: 'Airwolf_Sponson_Weapon_Rig_Port',
        socketName: 'Socket_Muzzle_Port',
        fallbackLocal: [-1.55, -0.5, 0.5],
        title: 'SPONSON CHAIN GUNS',
        tag: '4×.50 + 2×30MM',
        detail: 'Retractable wing-root 30mm cannons & quad .50 BMG guns (40 rps)',
      },
      {
        id: 'adf-pod',
        meshName: 'Airwolf_Ventral_ADF_Pod',
        socketName: 'Socket_Muzzle_Ventral',
        fallbackLocal: [0, -1.05, 0.6],
        title: 'VENTRAL ADF POD',
        tag: 'ORDNANCE BAY',
        detail: 'All-Directional Firing bay · Sidewinder, Maverick, Bullpup & Hellfire',
        alwaysBonus: 0.18,
      },
      {
        id: 'turbo-intakes',
        meshName: 'Airwolf_Cheek_Jet_Intakes',
        socketName: 'Socket_Callout_Intakes',
        fallbackLocal: [0.95, 0.15, 0.2],
        title: 'AUX TURBOJET INTAKES',
        tag: 'MACH 2 MAX',
        detail: 'Supersonic thruster pods · 300 kt cruise · Mach 1+ / Mach 2 boost',
      },
      {
        id: 'turbo-exhaust',
        meshName: 'Airwolf_Rear_Turbojet_Nozzles',
        socketName: 'Socket_Afterburner_Stbd',
        fallbackLocal: [0.7, 0.1, -2.2],
        title: 'THRUSTERS & SUNBURST',
        tag: 'IR FLARES',
        detail: 'Twin turbojet afterburners + Sunburst IR flare & chaff dispensers',
      },
      {
        id: 'main-rotor',
        meshName: 'Airwolf_Main_Rotor_Hub_and_Mast',
        socketName: 'Socket_MainRotor',
        fallbackLocal: [0, 1.85, 0],
        title: 'WHISPER-MODE ROTOR',
        tag: '40 FT DIA',
        detail: 'Acoustic-stealth 40 ft rotor · twin Lycoming LTS101 turboshafts',
        alwaysBonus: 0.22,
      },
      {
        id: 'stealth-hull',
        meshName: 'Airwolf_MidCabin_Side_Fairings',
        socketName: 'Socket_Callout_Hull',
        fallbackLocal: [-0.9, -0.1, -0.6],
        title: 'PHANTOM GRAY HULL',
        tag: '90% RAM',
        detail: 'Bell 222A (N3176S) · DuPont 5031X · 90% radar-absorbent armor',
      },
      {
        id: 'dorsal-intake',
        meshName: 'Airwolf_Dorsal_Intake_Tunnels',
        socketName: 'Socket_Callout_Dorsal',
        fallbackLocal: [0, 1.05, -0.9],
        title: 'DORSAL TURBINE BAY',
        tag: '1,450 MI',
        detail: 'Armored intake grates · 1,450 mi long-range + mid-air refueling',
      },
      {
        id: 'tail-rotor',
        meshName: 'Airwolf_Tail_Rotor_Blades',
        socketName: 'Socket_TailRotor',
        fallbackLocal: [0.24, 0.9, -6.1],
        title: 'ANTI-TORQUE TAIL',
        tag: 'NODA-MATIC',
        detail: 'Low-noise tail rotor · Bell Noda-Matic vibration isolation system',
        alwaysBonus: 0.15,
      },
    ],
  },
};

/**
 * Shallow-merges top-level and nested model-spec overrides with `AIRWOLF_MODEL_SPEC`
 * so alternate Blender exports can be tested without mutating the default contract.
 */
export function createAirwolfModelSpec(overrides = null) {
  if (!overrides) return AIRWOLF_MODEL_SPEC;
  return {
    ...AIRWOLF_MODEL_SPEC,
    ...overrides,
    transform: { ...AIRWOLF_MODEL_SPEC.transform, ...(overrides.transform || {}) },
    clearance: { ...AIRWOLF_MODEL_SPEC.clearance, ...(overrides.clearance || {}) },
    parts: { ...AIRWOLF_MODEL_SPEC.parts, ...(overrides.parts || {}) },
    sockets: { ...AIRWOLF_MODEL_SPEC.sockets, ...(overrides.sockets || {}) },
    rotors: {
      main: { ...AIRWOLF_MODEL_SPEC.rotors.main, ...(overrides.rotors?.main || {}) },
      tail: { ...AIRWOLF_MODEL_SPEC.rotors.tail, ...(overrides.rotors?.tail || {}) },
    },
    animations: {
      gear: { ...AIRWOLF_MODEL_SPEC.animations.gear, ...(overrides.animations?.gear || {}) },
      weapons: {
        ...AIRWOLF_MODEL_SPEC.animations.weapons,
        ...(overrides.animations?.weapons || {}),
      },
    },
    cockpit: {
      ...AIRWOLF_MODEL_SPEC.cockpit,
      ...(overrides.cockpit || {}),
      canopyOpacity: {
        ...AIRWOLF_MODEL_SPEC.cockpit.canopyOpacity,
        ...(overrides.cockpit?.canopyOpacity || {}),
      },
      light: { ...AIRWOLF_MODEL_SPEC.cockpit.light, ...(overrides.cockpit?.light || {}) },
      panels: { ...AIRWOLF_MODEL_SPEC.cockpit.panels, ...(overrides.cockpit?.panels || {}) },
    },
    fx: {
      ...AIRWOLF_MODEL_SPEC.fx,
      ...(overrides.fx || {}),
      afterburner: {
        ...AIRWOLF_MODEL_SPEC.fx.afterburner,
        ...(overrides.fx?.afterburner || {}),
      },
      contactShadow: {
        ...AIRWOLF_MODEL_SPEC.fx.contactShadow,
        ...(overrides.fx?.contactShadow || {}),
      },
      downwash: {
        ...AIRWOLF_MODEL_SPEC.fx.downwash,
        ...(overrides.fx?.downwash || {}),
      },
    },
    damage: {
      ...AIRWOLF_MODEL_SPEC.damage,
      ...(overrides.damage || {}),
      autoFallback: {
        ...AIRWOLF_MODEL_SPEC.damage.autoFallback,
        ...(overrides.damage?.autoFallback || {}),
      },
    },
    showcase: {
      ...AIRWOLF_MODEL_SPEC.showcase,
      ...(overrides.showcase || {}),
    },
  };
}
