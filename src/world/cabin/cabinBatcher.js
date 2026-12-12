import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2D } from '../worldUtils.js';

/**
 * Merges all static non-instanced meshes under `targetRoot` (excluding subtrees
 * in `skipRoots`) into one merged mesh per material, freezes matrices, strips
 * unused shadow flags, and registers all InstancedMeshes & Lights for disposal.
 */
export function batchStaticMeshesByMaterial(targetRoot, { skipRoots = [], track }) {
  targetRoot.updateMatrixWorld(true);
  const rootInv = targetRoot.matrixWorld.clone().invert();
  const skipSet = new Set(skipRoots);
  const localMat = new THREE.Matrix4();

  const isSkipped = (obj) => {
    let cur = obj;
    while (cur && cur !== targetRoot) {
      if (skipSet.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  const buckets = new Map();
  const toRemove = [];
  const staticGroups = [];

  targetRoot.traverse((obj) => {
    if (obj === targetRoot || isSkipped(obj)) return;
    if (obj.isLight) {
      track(obj);
      return;
    }
    if (obj.isInstancedMesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.matrixAutoUpdate = false;
      obj.updateMatrix();
      track(obj);
      return;
    }
    if (obj.isMesh && !obj.isSprite && obj.geometry && !Array.isArray(obj.material)) {
      const mat = obj.material;
      let list = buckets.get(mat);
      if (!list) {
        list = [];
        buckets.set(mat, list);
      }
      const g = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
      if (!g.attributes.normal) g.computeVertexNormals();
      const vCount = g.attributes.position.count;
      if (!g.attributes.uv) {
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vCount * 2), 2));
      }
      if (mat.vertexColors && !g.attributes.color) {
        const white = new Float32Array(vCount * 3);
        white.fill(1);
        g.setAttribute('color', new THREE.BufferAttribute(white, 3));
      } else if (!mat.vertexColors && g.attributes.color) {
        g.deleteAttribute('color');
      }
      for (const attrName of Object.keys(g.attributes)) {
        if (
          attrName !== 'position' &&
          attrName !== 'normal' &&
          attrName !== 'uv' &&
          !(mat.vertexColors && attrName === 'color')
        ) {
          g.deleteAttribute(attrName);
        }
      }
      localMat.multiplyMatrices(rootInv, obj.matrixWorld);
      g.applyMatrix4(localMat);
      list.push(g);
      toRemove.push(obj);
      return;
    }
    if (obj.isGroup) {
      staticGroups.push(obj);
    }
  });

  for (let i = 0; i < toRemove.length; i++) {
    const mesh = toRemove[i];
    if (mesh.parent) mesh.parent.remove(mesh);
  }

  for (let i = staticGroups.length - 1; i >= 0; i--) {
    const grp = staticGroups[i];
    if (grp.children.length === 0 && grp.parent) {
      grp.parent.remove(grp);
    }
  }

  for (const [mat, geos] of buckets.entries()) {
    const merged = mergeGeometries(geos, false);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    track(merged);
    const batchedMesh = new THREE.Mesh(merged, mat);
    batchedMesh.matrixAutoUpdate = false;
    batchedMesh.updateMatrix();
    targetRoot.add(batchedMesh);
  }
}

/**
 * Single-draw-call GPU-animated billboard chimney smoke plume (14 rising wisps).
 */
export function createInstancedSmokePlume(smokeBaseX, smokeWispTex, track) {
  const count = 14;
  const baseQuad = new THREE.PlaneGeometry(1, 1);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = baseQuad.index;
  instGeo.attributes.position = baseQuad.attributes.position;
  instGeo.attributes.uv = baseQuad.attributes.uv;
  instGeo.instanceCount = count;

  const phases = new Float32Array(count);
  const rotSpeeds = new Float32Array(count);
  const swaySeeds = new Float32Array(count);
  for (let idx = 0; idx < count; idx++) {
    phases[idx] = idx / count;
    rotSpeeds[idx] = (hash2D(idx, 17) - 0.5) * 0.35;
    swaySeeds[idx] = hash2D(idx, 31) * Math.PI * 2;
  }
  instGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  instGeo.setAttribute('aRotSpeed', new THREE.InstancedBufferAttribute(rotSpeeds, 1));
  instGeo.setAttribute('aSwaySeed', new THREE.InstancedBufferAttribute(swaySeeds, 1));
  instGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(smokeBaseX + 1.5, 14.5, -1.0), 14);
  baseQuad.dispose();
  track(instGeo);

  const smokeMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uMap: { value: smokeWispTex },
        uBaseX: { value: smokeBaseX },
        uColor: { value: new THREE.Color(0xdce2e8) },
      },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        attribute float aRotSpeed;
        attribute float aSwaySeed;
        uniform float uTime;
        uniform float uBaseX;
        varying vec2 vUv;
        varying float vOpacity;

        void main() {
          vUv = uv;
          float u = fract(aPhase + uTime * 0.115);
          vec3 centerLocal = vec3(
            uBaseX + u * 2.8 + sin(uTime * 0.8 + aSwaySeed) * (0.25 + u * 0.65),
            9.25 + u * 10.2,
            -u * 1.7 + cos(uTime * 0.65 + aSwaySeed) * (0.18 + u * 0.45)
          );
          float s = 1.15 + u * 4.5;
          float ang = uTime * aRotSpeed + aSwaySeed;
          float c = cos(ang);
          float sn = sin(ang);
          vec2 corner = vec2(
            position.x * c - position.y * sn,
            position.x * sn + position.y * c
          );
          vec4 mvCenter = modelViewMatrix * vec4(centerLocal, 1.0);
          mvCenter.xy += corner * vec2(s, s * 0.92);
          vOpacity = sin(u * 3.14159265) * 0.34;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        varying vec2 vUv;
        varying float vOpacity;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          float a = tex.a * vOpacity;
          if (a < 0.004) discard;
          gl_FragColor = vec4(tex.rgb * uColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
    })
  );

  const mesh = new THREE.Mesh(instGeo, smokeMat);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return { mesh, material: smokeMat };
}
