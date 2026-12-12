import * as THREE from 'three';
import { cloneGltfSceneWithMaterials, loadGltfCached } from '../core/assets.js';
import { AIRWOLF_MODEL_SPEC } from './airwolfModelSpec.js';

const tmpMatrix = new THREE.Matrix4();
const tmpInvRoot = new THREE.Matrix4();
const tmpDecompScale = new THREE.Vector3();
const tmpEuler = new THREE.Euler();
const tmpBox = new THREE.Box3();
const tmpCenter = new THREE.Vector3();
const tmpSize = new THREE.Vector3();

function toArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * Applies `spec.transform` (scale, rotation, offset) to a Three.js container
 * that bridges GLB local space into Airwolf's flight `hullPivot` frame.
 */
export function applyModelContainerTransform(container, spec = AIRWOLF_MODEL_SPEC) {
  const tr = spec?.transform || AIRWOLF_MODEL_SPEC.transform;
  const scale = tr.scale || [1, 1, 1];
  const rot = tr.rotation || [0, Math.PI, 0];
  const offset = tr.offset || [0, -1.2, 0];
  container.scale.set(scale[0], scale[1], scale[2]);
  container.rotation.set(rot[0], rot[1], rot[2]);
  container.position.set(offset[0], offset[1], offset[2]);
}

/**
 * Finds the first node in `root` matching any candidate name.
 * Tries exact matches first, then case-insensitive matches.
 */
export function resolveNode(root, candidates) {
  const names = toArray(candidates).filter(Boolean);
  if (!root || names.length === 0) return null;

  for (let i = 0; i < names.length; i++) {
    const exact = root.getObjectByName(names[i]);
    if (exact) return exact;
  }

  const lowerSet = new Set(names.map((n) => n.toLowerCase()));
  let found = null;
  root.traverse((obj) => {
    if (found || !obj.name) return;
    if (lowerSet.has(obj.name.toLowerCase())) {
      found = obj;
    }
  });
  return found;
}

/**
 * Finds all unique nodes in `root` matching any candidate name (exact first, then case-insensitive).
 */
export function resolveNodes(root, candidates) {
  const names = toArray(candidates).filter(Boolean);
  if (!root || names.length === 0) return [];

  const results = [];
  const seen = new Set();

  for (let i = 0; i < names.length; i++) {
    const exact = root.getObjectByName(names[i]);
    if (exact && !seen.has(exact)) {
      seen.add(exact);
      results.push(exact);
    }
  }

  if (results.length > 0) return results;

  const lowerSet = new Set(names.map((n) => n.toLowerCase()));
  root.traverse((obj) => {
    if (!obj.name || seen.has(obj)) return;
    if (lowerSet.has(obj.name.toLowerCase())) {
      seen.add(obj);
      results.push(obj);
    }
  });
  return results;
}

/**
 * Finds an AnimationClip by primary name or aliases (exact first, then case-insensitive).
 */
export function findAnimationClip(animations, animSpec) {
  if (!animations || animations.length === 0 || !animSpec) return null;
  const names = [animSpec.clipName, ...toArray(animSpec.aliases)].filter(Boolean);

  for (let i = 0; i < names.length; i++) {
    const exact = THREE.AnimationClip.findByName(animations, names[i]);
    if (exact) return exact;
  }

  const lowerSet = new Set(names.map((n) => n.toLowerCase()));
  for (let i = 0; i < animations.length; i++) {
    const clip = animations[i];
    if (clip && clip.name && lowerSet.has(clip.name.toLowerCase())) {
      return clip;
    }
  }
  return null;
}

/**
 * Builds a normalized animation controller for Airwolf's deployable assemblies
 * (landing gear and weapons). Normalizes `progress` in `[0, 1]` where `0` is
 * retracted/stowed and `1` is extended/deployed regardless of clip direction.
 */
export function createAirwolfAnimationRig(model, animations, animSpecs = AIRWOLF_MODEL_SPEC.animations) {
  const mixer = new THREE.AnimationMixer(model);

  function bindClip(spec) {
    const clip = findAnimationClip(animations, spec);
    if (!clip) return null;
    const action = mixer.clipAction(clip);
    action.loop = THREE.LoopOnce;
    action.clampWhenFinished = true;
    action.play();
    action.paused = true;
    return {
      clip,
      action,
      deployedAtEnd: spec?.deployedAtEnd !== false,
    };
  }

  const gear = bindClip(animSpecs?.gear);
  const weapons = bindClip(animSpecs?.weapons);

  function progressToTime(binding, progress) {
    const clamped = THREE.MathUtils.clamp(progress, 0, 1);
    const norm = binding.deployedAtEnd ? clamped : 1 - clamped;
    return norm * binding.clip.duration;
  }

  return {
    mixer,
    hasGearClip: Boolean(gear),
    hasWeaponsClip: Boolean(weapons),
    gearClipName: gear ? gear.clip.name : null,
    weaponsClipName: weapons ? weapons.clip.name : null,
    setGearEnabled(enabled) {
      if (gear) {
        gear.action.enabled = Boolean(enabled);
      }
    },
    setGearProgress(progress) {
      if (gear) {
        gear.action.time = progressToTime(gear, progress);
      }
    },
    setWeaponsProgress(progress) {
      if (weapons) {
        weapons.action.time = progressToTime(weapons, progress);
      }
    },
    update() {
      mixer.update(0);
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(model);
    },
  };
}

/**
 * Resolves all named attachment sockets in `model` (= `modelContainer`) local space.
 * Prefers Blender Empty nodes (`Socket_*`) embedded in the GLB, then part pivots
 * for rotors, then fallback coordinates from `spec.sockets`.
 */
export function resolveAirwolfSockets(model, spec = AIRWOLF_MODEL_SPEC, parts = {}) {
  model.updateMatrixWorld(true);
  tmpInvRoot.copy(model.matrixWorld).invert();

  const resolved = {};
  const socketDefs = spec?.sockets || AIRWOLF_MODEL_SPEC.sockets;

  for (const [key, def] of Object.entries(socketDefs)) {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    let hasCustomRotation = false;
    let source = 'fallback';
    let resolvedNodeName = null;

    const candidates = [def.nodeName, ...toArray(def.aliases)].filter(Boolean);
    const socketNode = resolveNode(model, candidates);

    if (socketNode) {
      tmpMatrix.multiplyMatrices(tmpInvRoot, socketNode.matrixWorld);
      tmpMatrix.decompose(pos, quat, tmpDecompScale);
      hasCustomRotation = Math.abs(quat.w) < 0.999999;
      source = 'socket';
      resolvedNodeName = socketNode.name;
    } else if (key === 'mainRotor' && parts.mainRotor) {
      tmpMatrix.multiplyMatrices(tmpInvRoot, parts.mainRotor.matrixWorld);
      tmpMatrix.decompose(pos, quat, tmpDecompScale);
      if (pos.lengthSq() > 1e-6) {
        source = 'part';
        resolvedNodeName = parts.mainRotor.name;
      }
    } else if (key === 'tailRotor' && parts.tailRotor) {
      tmpMatrix.multiplyMatrices(tmpInvRoot, parts.tailRotor.matrixWorld);
      tmpMatrix.decompose(pos, quat, tmpDecompScale);
      if (pos.lengthSq() > 1e-6) {
        source = 'part';
        resolvedNodeName = parts.tailRotor.name;
      }
    }

    if (source === 'fallback') {
      const p = def.position || [0, 0, 0];
      pos.set(p[0], p[1], p[2]);
      if (def.rotation) {
        tmpEuler.set(def.rotation[0], def.rotation[1], def.rotation[2]);
        quat.setFromEuler(tmpEuler);
      } else {
        quat.identity();
      }
    } else if (!hasCustomRotation && def.rotation) {
      // Unrotated Blender Empty inherits the spec's default facing orientation
      tmpEuler.set(def.rotation[0], def.rotation[1], def.rotation[2]);
      quat.setFromEuler(tmpEuler);
    }

    resolved[key] = {
      position: pos,
      quaternion: quat,
      hasCustomRotation,
      source,
      nodeName: resolvedNodeName,
    };
  }

  return resolved;
}

/**
 * Validates a loaded Airwolf model against `spec` and produces a diagnostic report.
 */
export function validateAirwolfRig({ model, parts, sockets, animationRig }, spec = AIRWOLF_MODEL_SPEC) {
  const warnings = [];
  if (!parts.mainRotor) warnings.push('Missing main rotor blades node');
  if (!parts.tailRotor) warnings.push('Missing tail rotor blades node');
  if (!parts.canopyMeshes || parts.canopyMeshes.length === 0) {
    warnings.push('Missing canopy glazing node(s)');
  }
  if (!animationRig.hasGearClip) {
    warnings.push(`Missing landing gear animation clip (${spec.animations?.gear?.clipName})`);
  }
  if (!animationRig.hasWeaponsClip) {
    warnings.push(`Missing weapons animation clip (${spec.animations?.weapons?.clipName})`);
  }

  const breakableList = spec.damage?.breakableParts || [];
  let matchedBreakables = 0;
  const missingBreakables = [];
  for (let i = 0; i < breakableList.length; i++) {
    const item = breakableList[i];
    const found = resolveNode(model, [item.name, ...toArray(item.aliases)]);
    if (found) matchedBreakables++;
    else missingBreakables.push(item.name);
  }

  const socketSources = {};
  for (const [key, entry] of Object.entries(sockets)) {
    socketSources[key] = entry.source;
  }

  model.updateMatrixWorld(true);
  tmpBox.setFromObject(model);
  tmpBox.getSize(tmpSize);
  tmpBox.getCenter(tmpCenter);

  return {
    ok: warnings.length === 0,
    warnings,
    parts: {
      mainRotor: parts.mainRotor ? parts.mainRotor.name : null,
      tailRotor: parts.tailRotor ? parts.tailRotor.name : null,
      canopyMeshes: parts.canopyMeshes.map((n) => n.name),
      gearStruts: parts.gearStruts.map((n) => n.name),
    },
    animations: {
      gear: animationRig.gearClipName,
      weapons: animationRig.weaponsClipName,
    },
    sockets: socketSources,
    breakables: {
      matched: matchedBreakables,
      total: breakableList.length,
      missing: missingBreakables,
    },
    bounds: {
      size: [tmpSize.x, tmpSize.y, tmpSize.z],
      center: [tmpCenter.x, tmpCenter.y, tmpCenter.z],
    },
  };
}

/**
 * Loads and binds an Airwolf GLB according to `spec`.
 */
export async function loadAirwolfModelRig(
  spec = AIRWOLF_MODEL_SPEC,
  { cloneMaterials = true, logWarnings = true } = {}
) {
  const gltf = await loadGltfCached(spec.url);
  const model = cloneMaterials
    ? cloneGltfSceneWithMaterials(gltf.scene)
    : gltf.scene.clone(true);

  const partSpecs = spec.parts || AIRWOLF_MODEL_SPEC.parts;
  const parts = {
    mainRotor: resolveNode(model, partSpecs.mainRotorBlades),
    tailRotor: resolveNode(model, partSpecs.tailRotorBlades),
    canopyMeshes: resolveNodes(model, partSpecs.canopyGlazing),
    gearStruts: resolveNodes(model, partSpecs.gearStruts),
  };

  const animationRig = createAirwolfAnimationRig(model, gltf.animations || [], spec.animations);
  const sockets = resolveAirwolfSockets(model, spec, parts);
  const report = validateAirwolfRig({ model, parts, sockets, animationRig }, spec);

  if (logWarnings && report.warnings.length > 0) {
    console.warn(`[AirwolfModel] Validation warnings for ${spec.url}:`, report.warnings);
  }

  return {
    gltf,
    model,
    parts,
    sockets,
    animationRig,
    report,
  };
}

/**
 * Classifies a mesh inside the Airwolf model for MenuShowcase vector-CRT styling.
 */
export function classifyShowcasePart(mesh, spec = AIRWOLF_MODEL_SPEC) {
  const rules = spec?.showcase?.partCategoryRules || AIRWOLF_MODEL_SPEC.showcase.partCategoryRules;
  let cur = mesh;
  while (cur) {
    const name = cur.name || '';
    if (name) {
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        const patterns = rule.patterns || [];
        for (let j = 0; j < patterns.length; j++) {
          if (name.includes(patterns[j])) {
            return rule.category;
          }
        }
      }
    }
    cur = cur.parent;
  }
  return 'hull';
}

/**
 * Resolves a showcase callout anchor in `model`'s parent (`modelPivot`) local space.
 * Priority: mesh bounding-box center -> socket node position -> fallbackLocal.
 */
export function resolveShowcaseCalloutAnchor(model, calloutSpec) {
  const meshCandidates = [calloutSpec.meshName, ...toArray(calloutSpec.meshNames)].filter(Boolean);
  const obj = resolveNode(model, meshCandidates);
  if (obj) {
    tmpBox.setFromObject(obj);
    if (!tmpBox.isEmpty()) {
      tmpBox.getCenter(tmpCenter);
      return tmpCenter.clone();
    }
  }

  if (calloutSpec.socketName) {
    const socketNode = resolveNode(model, calloutSpec.socketName);
    if (socketNode) {
      socketNode.getWorldPosition(tmpCenter);
      if (model.parent) {
        model.parent.worldToLocal(tmpCenter);
      }
      return tmpCenter.clone();
    }
  }

  const fb = calloutSpec.fallbackLocal || [0, 0, 0];
  return new THREE.Vector3(fb[0], fb[1], fb[2]);
}
