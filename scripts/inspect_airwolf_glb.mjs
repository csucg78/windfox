#!/usr/bin/env node
/**
 * Airwolf GLB Contract Inspector & Validator.
 *
 * Inspects a GLB file against `src/vehicle/airwolfModelSpec.js` and reports:
 *   - Asset metrics (size, meshes, triangles, materials, images, bounding box)
 *   - Required core parts (main rotor, tail rotor, canopy glazing, gear struts)
 *   - Animation clips (GearDeploy, WeaponsDeploy)
 *   - Blender `Socket_*` Empty bindings vs fallback coordinates
 *   - Breakable ragdoll part coverage & MenuShowcase callout coverage
 *
 * Usage:
 *   npm run inspect:airwolf
 *   node scripts/inspect_airwolf_glb.mjs public/models/windfox_v2.glb [--strict]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AIRWOLF_MODEL_SPEC } from '../src/vehicle/airwolfModelSpec.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  let filePath = null;
  let strict = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--strict') {
      strict = true;
    } else if (!arg.startsWith('-') && !filePath) {
      filePath = arg;
    }
  }
  const resolved = filePath
    ? path.resolve(process.cwd(), filePath)
    : path.resolve(PROJECT_ROOT, 'public', AIRWOLF_MODEL_SPEC.url.replace(/^\.\//, ''));
  return { filePath: resolved, strict };
}

function readGlbJson(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 20 || buf.toString('ascii', 0, 4) !== 'glTF') {
    throw new Error(`Not a valid GLB file: ${filePath}`);
  }
  const version = buf.readUInt32LE(4);
  const chunk0Len = buf.readUInt32LE(12);
  const chunk0Type = buf.readUInt32LE(16);
  if (chunk0Type !== 0x4e4f534a) {
    throw new Error(`Expected JSON chunk at offset 12 in ${filePath}`);
  }
  const jsonText = buf.subarray(20, 20 + chunk0Len).toString('utf8');
  return { gltf: JSON.parse(jsonText), byteLength: buf.length, version };
}

function findNode(nodes, candidates) {
  const names = (Array.isArray(candidates) ? candidates : [candidates]).filter(Boolean);
  for (const name of names) {
    const exact = nodes.find((n) => n.name === name);
    if (exact) return exact;
  }
  const lower = new Set(names.map((n) => n.toLowerCase()));
  return nodes.find((n) => n.name && lower.has(n.name.toLowerCase())) || null;
}

function findAllNodes(nodes, candidates) {
  const names = (Array.isArray(candidates) ? candidates : [candidates]).filter(Boolean);
  const exactMatches = names
    .map((name) => nodes.find((n) => n.name === name))
    .filter(Boolean);
  if (exactMatches.length > 0) return exactMatches;
  const lower = new Set(names.map((n) => n.toLowerCase()));
  return nodes.filter((n) => n.name && lower.has(n.name.toLowerCase()));
}

function findAnimation(animations, animSpec) {
  const names = [animSpec.clipName, ...(animSpec.aliases || [])].filter(Boolean);
  for (const name of names) {
    const exact = animations.find((a) => a.name === name);
    if (exact) return exact;
  }
  const lower = new Set(names.map((n) => n.toLowerCase()));
  return animations.find((a) => a.name && lower.has(a.name.toLowerCase())) || null;
}

function countTrianglesAndBounds(gltf) {
  const accessors = gltf.accessors || [];
  const meshes = gltf.meshes || [];
  const nodes = gltf.nodes || [];

  let triangles = 0;
  const meshBounds = meshes.map((mesh) => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const prim of mesh.primitives || []) {
      if (prim.indices !== undefined && accessors[prim.indices]) {
        triangles += Math.floor(accessors[prim.indices].count / 3);
      } else if (prim.attributes?.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
        triangles += Math.floor(accessors[prim.attributes.POSITION].count / 3);
      }
      const posAcc = prim.attributes?.POSITION !== undefined ? accessors[prim.attributes.POSITION] : null;
      if (posAcc?.min && posAcc?.max) {
        for (let a = 0; a < 3; a++) {
          if (posAcc.min[a] < min[a]) min[a] = posAcc.min[a];
          if (posAcc.max[a] > max[a]) max[a] = posAcc.max[a];
        }
      }
    }
    return Number.isFinite(min[0]) ? { min, max } : null;
  });

  // Compute approximate world AABB using translation offsets (sufficient for sanity scale check)
  const parentOf = new Map();
  nodes.forEach((n, idx) => {
    for (const c of n.children || []) parentOf.set(c, idx);
  });

  function worldTranslation(idx) {
    const out = [0, 0, 0];
    let cur = idx;
    while (cur !== undefined) {
      const t = nodes[cur]?.translation;
      if (t) {
        out[0] += t[0];
        out[1] += t[1];
        out[2] += t[2];
      }
      cur = parentOf.get(cur);
    }
    return out;
  }

  const totalMin = [Infinity, Infinity, Infinity];
  const totalMax = [-Infinity, -Infinity, -Infinity];
  nodes.forEach((node, idx) => {
    if (node.mesh === undefined) return;
    const b = meshBounds[node.mesh];
    if (!b) return;
    const t = worldTranslation(idx);
    for (let a = 0; a < 3; a++) {
      totalMin[a] = Math.min(totalMin[a], b.min[a] + t[a]);
      totalMax[a] = Math.max(totalMax[a], b.max[a] + t[a]);
    }
  });

  const hasBounds = Number.isFinite(totalMin[0]);
  const size = hasBounds
    ? [totalMax[0] - totalMin[0], totalMax[1] - totalMin[1], totalMax[2] - totalMin[2]]
    : [0, 0, 0];
  return { triangles, min: totalMin, max: totalMax, size, hasBounds };
}

function fmtVec(v) {
  return `[${v.map((n) => Number(n).toFixed(2)).join(', ')}]`;
}

function main() {
  const { filePath, strict } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(filePath)) {
    console.error(`Error: GLB file not found: ${filePath}`);
    process.exit(1);
  }

  const { gltf, byteLength, version } = readGlbJson(filePath);
  const nodes = gltf.nodes || [];
  const meshes = gltf.meshes || [];
  const materials = gltf.materials || [];
  const images = gltf.images || [];
  const animations = gltf.animations || [];
  const stats = countTrianglesAndBounds(gltf);

  const relPath = path.relative(PROJECT_ROOT, filePath) || filePath;
  console.log(`\n=== Airwolf GLB Contract Report: ${relPath} ===`);
  console.log(
    `glTF v${version} | ${(byteLength / (1024 * 1024)).toFixed(2)} MB | ` +
      `${nodes.length} nodes | ${meshes.length} meshes | ${stats.triangles.toLocaleString('en-US')} tris | ` +
      `${materials.length} mats | ${images.length} images`
  );
  if (stats.hasBounds) {
    console.log(
      `Raw GLB bounds: size=${fmtVec(stats.size)}  min=${fmtVec(stats.min)}  max=${fmtVec(stats.max)}`
    );
  }

  const errors = [];

  // 1. Core parts
  console.log('\n[Core Parts]');
  const mainRotor = findNode(nodes, AIRWOLF_MODEL_SPEC.parts.mainRotorBlades);
  const tailRotor = findNode(nodes, AIRWOLF_MODEL_SPEC.parts.tailRotorBlades);
  const canopy = findAllNodes(nodes, AIRWOLF_MODEL_SPEC.parts.canopyGlazing);
  const gearStruts = findAllNodes(nodes, AIRWOLF_MODEL_SPEC.parts.gearStruts);

  const checkPart = (label, found, detail) => {
    console.log(`  ${found ? 'OK  ' : 'MISS'} ${label}: ${detail}`);
    if (!found) errors.push(`Missing core part: ${label}`);
  };
  checkPart(
    'mainRotorBlades',
    Boolean(mainRotor),
    mainRotor ? `${mainRotor.name} (pivot=${fmtVec(mainRotor.translation || [0, 0, 0])})` : 'not found'
  );
  checkPart(
    'tailRotorBlades',
    Boolean(tailRotor),
    tailRotor ? `${tailRotor.name} (pivot=${fmtVec(tailRotor.translation || [0, 0, 0])})` : 'not found'
  );
  checkPart(
    'canopyGlazing',
    canopy.length > 0,
    canopy.length > 0 ? canopy.map((n) => n.name).join(', ') : 'not found'
  );
  checkPart(
    'gearStruts',
    gearStruts.length > 0,
    `${gearStruts.length}/${AIRWOLF_MODEL_SPEC.parts.gearStruts.length} (${gearStruts.map((n) => n.name).join(', ') || 'none'})`
  );

  // 2. Animations
  console.log('\n[Animations]');
  for (const [key, animSpec] of Object.entries(AIRWOLF_MODEL_SPEC.animations)) {
    const clip = findAnimation(animations, animSpec);
    if (clip) {
      console.log(`  OK   ${key}: '${clip.name}' (${clip.channels?.length || 0} channels)`);
    } else {
      console.log(`  MISS ${key}: expected '${animSpec.clipName}'`);
      errors.push(`Missing animation clip: ${animSpec.clipName}`);
    }
  }

  // 3. Sockets
  console.log('\n[Sockets (Blender Empty Overrides vs Spec Fallbacks)]');
  let socketHits = 0;
  for (const [key, def] of Object.entries(AIRWOLF_MODEL_SPEC.sockets)) {
    const node = findNode(nodes, [def.nodeName, ...(def.aliases || [])]);
    if (node) {
      socketHits++;
      console.log(`  GLB  ${key.padEnd(16)} <- ${node.name} ${fmtVec(node.translation || [0, 0, 0])}`);
    } else if (key === 'mainRotor' && mainRotor?.translation) {
      console.log(`  PART ${key.padEnd(16)} <- ${mainRotor.name} ${fmtVec(mainRotor.translation)}`);
    } else if (key === 'tailRotor' && tailRotor?.translation) {
      console.log(`  PART ${key.padEnd(16)} <- ${tailRotor.name} ${fmtVec(tailRotor.translation)}`);
    } else {
      console.log(`  SPEC ${key.padEnd(16)} <- fallback ${fmtVec(def.position)} (optional Empty: ${def.nodeName})`);
    }
  }
  const extraSockets = nodes
    .filter((n) => n.name?.startsWith('Socket_'))
    .map((n) => n.name)
    .filter(
      (name) =>
        !Object.values(AIRWOLF_MODEL_SPEC.sockets).some(
          (d) => d.nodeName === name || (d.aliases || []).includes(name)
        )
    );
  if (extraSockets.length > 0) {
    console.log(`  INFO Unmapped Socket_* nodes in GLB: ${extraSockets.join(', ')}`);
  }

  // 4. Breakable Parts
  const breakables = AIRWOLF_MODEL_SPEC.damage.breakableParts;
  const missingBreakables = [];
  for (const part of breakables) {
    if (!findNode(nodes, [part.name, ...(part.aliases || [])])) {
      missingBreakables.push(part.name);
    }
  }
  console.log(
    `\n[Breakable Parts] ${breakables.length - missingBreakables.length}/${breakables.length} matched`
  );
  if (missingBreakables.length > 0) {
    console.log(`  Missing: ${missingBreakables.join(', ')}`);
  }

  // 5. Showcase Callouts
  const callouts = AIRWOLF_MODEL_SPEC.showcase.callouts;
  const missingCallouts = [];
  for (const c of callouts) {
    const hit =
      findNode(nodes, [c.meshName, ...(c.meshNames || [])]) ||
      (c.socketName ? findNode(nodes, c.socketName) : null);
    if (!hit) missingCallouts.push(`${c.id} (${c.meshName})`);
  }
  console.log(
    `[Showcase Callouts] ${callouts.length - missingCallouts.length}/${callouts.length} anchored to GLB nodes`
  );
  if (missingCallouts.length > 0) {
    console.log(`  Using fallback coordinates: ${missingCallouts.join(', ')}`);
  }

  console.log(
    `\nSummary: ${errors.length === 0 ? 'PASS' : `${errors.length} contract issue(s)`} | ` +
      `Blender sockets found: ${socketHits}/${Object.keys(AIRWOLF_MODEL_SPEC.sockets).length}\n`
  );

  if (strict && errors.length > 0) {
    process.exit(1);
  }
}

main();
