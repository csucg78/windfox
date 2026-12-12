/**
 * Shared zero-allocation integer spatial hash and yaw-rotated primitive
 * collision helpers for monuments, pine forests, lair outcrops, and cabin.
 */

const HASH_BIAS = 32768;
const HASH_STRIDE = 65536;

export function packCellKey(cx, cz) {
  return (cx + HASH_BIAS) * HASH_STRIDE + (cz + HASH_BIAS);
}

/**
 * 2D XZ spatial hash keyed by packed integers (zero per-query string allocation).
 */
export function createSpatialHash(cellSize) {
  const invCell = 1 / cellSize;
  const cells = new Map();

  function insertCell(cx, cz, item) {
    const key = packCellKey(cx, cz);
    let bucket = cells.get(key);
    if (!bucket) {
      bucket = [];
      cells.set(key, bucket);
    }
    bucket.push(item);
  }

  function insertPoint(x, z, item) {
    insertCell(Math.floor(x * invCell), Math.floor(z * invCell), item);
  }

  function insertCircle(x, z, radius, item) {
    const minCX = Math.floor((x - radius) * invCell);
    const maxCX = Math.floor((x + radius) * invCell);
    const minCZ = Math.floor((z - radius) * invCell);
    const maxCZ = Math.floor((z + radius) * invCell);
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        insertCell(cx, cz, item);
      }
    }
  }

  function getCell(cx, cz) {
    return cells.get(packCellKey(cx, cz));
  }

  function queryCircle(x, z, radius, callback) {
    const minCX = Math.floor((x - radius) * invCell);
    const maxCX = Math.floor((x + radius) * invCell);
    const minCZ = Math.floor((z - radius) * invCell);
    const maxCZ = Math.floor((z + radius) * invCell);
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const bucket = cells.get(packCellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          if (callback(bucket[i])) return true;
        }
      }
    }
    return false;
  }

  function clear() {
    cells.clear();
  }

  return {
    cellSize,
    invCell,
    insertPoint,
    insertCircle,
    getCell,
    queryCircle,
    clear,
  };
}

/**
 * Tests a sphere (x, y, z, radius) against a yaw-rotated 3D box collider.
 * Box shape: `{ cx, cz, cosY, sinY, minX, maxX, minY, maxY, minZ, maxZ, label? }`.
 * Matches Three.js `rotation.y = yaw` local-space transform:
 *   lx = dx * cosY - dz * sinY
 *   lz = dx * sinY + dz * cosY
 */
export function testYawBox(box, x, y, z, radius, outHit) {
  if (y + radius < box.minY || y - radius > box.maxY) return false;
  const dx = x - box.cx;
  const dz = z - box.cz;
  const lx = dx * box.cosY - dz * box.sinY;
  const lz = dx * box.sinY + dz * box.cosY;

  const clampedX = lx < box.minX ? box.minX : lx > box.maxX ? box.maxX : lx;
  const clampedY = y < box.minY ? box.minY : y > box.maxY ? box.maxY : y;
  const clampedZ = lz < box.minZ ? box.minZ : lz > box.maxZ ? box.maxZ : lz;

  const diffX = lx - clampedX;
  const diffY = y - clampedY;
  const diffZ = lz - clampedZ;
  const distSq = diffX * diffX + diffY * diffY + diffZ * diffZ;
  if (distSq >= radius * radius) return false;

  if (outHit) {
    let nx = 0;
    let ny = 1;
    let nz = 0;
    if (distSq > 1e-6) {
      const invD = 1 / Math.sqrt(distSq);
      const lnx = diffX * invD;
      const lny = diffY * invD;
      const lnz = diffZ * invD;
      nx = lnx * box.cosY + lnz * box.sinY;
      ny = lny;
      nz = -lnx * box.sinY + lnz * box.cosY;
    }
    outHit.nx = nx;
    outHit.ny = ny;
    outHit.nz = nz;
    outHit.label = box.label || 'OBSTACLE';
  }
  return true;
}

/**
 * Tests a sphere (x, y, z, radius) against an axis-aligned or yaw-rotated
 * ellipsoid `{ x, y, z, rx, ry, rz, cosY?, sinY?, label? }`.
 */
export function testYawEllipsoid(ell, x, y, z, radius, outHit) {
  const dx = x - ell.x;
  const dy = y - ell.y;
  const dz = z - ell.z;
  const ex = ell.rx + radius;
  const ey = ell.ry + radius;
  const ez = ell.rz + radius;

  const hasRot = ell.cosY !== undefined;
  const lx = hasRot ? dx * ell.cosY - dz * ell.sinY : dx;
  const lz = hasRot ? dx * ell.sinY + dz * ell.cosY : dz;

  const nxNorm = lx / ex;
  const nyNorm = dy / ey;
  const nzNorm = lz / ez;
  const q = nxNorm * nxNorm + nyNorm * nyNorm + nzNorm * nzNorm;
  if (q >= 1) return false;

  if (outHit) {
    const gx = nxNorm / ex;
    const gy = nyNorm / ey;
    const gz = nzNorm / ez;
    const gLen = Math.hypot(gx, gy, gz) || 1;
    const lnx = gx / gLen;
    const lny = gy / gLen;
    const lnz = gz / gLen;
    if (hasRot) {
      outHit.nx = lnx * ell.cosY + lnz * ell.sinY;
      outHit.ny = lny;
      outHit.nz = -lnx * ell.sinY + lnz * ell.cosY;
    } else {
      outHit.nx = lnx;
      outHit.ny = lny;
      outHit.nz = lnz;
    }
    outHit.label = ell.label || 'ROCK FORMATION';
  }
  return true;
}
