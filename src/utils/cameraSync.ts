import { SECTORS_COUNT } from '../types/station';

export interface SharedCameraView {
  /** Camera target in canonical Orbit/Rev.4 world space (+X = Stellar, -X = Boom/Reactor, +Y = Up, Ring in YZ) */
  target: [number, number, number];
  /** Unit vector from target toward camera in canonical Orbit world space */
  dir: [number, number, number];
  /** Perspective camera distance from target matching the orthographic frustum height */
  dist: number;
  /** Camera up vector in canonical Orbit world space */
  up: [number, number, number];
  /** Habitat ring spin angle in radians (Ortho contentGroup.rotation.y === Orbit rotatingRing.rotation.x) */
  ringSpinAngle: number;
  /** Despun external axis roll angle in radians (Ortho externalGroup.rotation.y === Orbit despunCore.rotation.x) */
  extSpinAngle: number;
}

export const ORTHO_FRUSTUM = 58;
export const ORBIT_FOV_DEG = 31;
export const ORTHO_RING_ROTATION_X = Math.PI + Math.PI / 2;
export const ORTHO_RING_WIDTH = 7.4;

/**
 * Computes a ring point in Ortho3DView's unrotated local group space (before Rx(270°) + Ry(spinAngleY)).
 * Shared by Ortho3DView and coordinate-frame unit tests as the single source of truth.
 */
export function ringCoordToOrthoLocal(
  sectorFloat: number,
  laneFloat: number,
  radius: number,
  ringWidth = ORTHO_RING_WIDTH
): [number, number, number] {
  const sectorRad = (2 * Math.PI) / SECTORS_COUNT;
  const a = Math.PI / 2 - (sectorFloat - 0.5) * sectorRad;
  const yLane = ringWidth / 2 - (laneFloat + 0.5) * (ringWidth / 6);
  return [Math.cos(a) * radius, yLane, -Math.sin(a) * radius];
}

/**
 * Applies Ortho3DView's Full Ring world rotation (`Euler(ORTHO_RING_ROTATION_X, spinAngleY, 0, 'XYZ')`)
 * to a local ring point.
 */
export function orthoLocalToWorld(
  lx: number,
  ly: number,
  lz: number,
  spinAngleY = 0
): [number, number, number] {
  // XYZ Euler order: first Ry(spinAngleY), then Rx(3π/2): (X, Y, Z) -> (X, Z, -Y)
  const c = Math.cos(spinAngleY);
  const s = Math.sin(spinAngleY);
  const rx = lx * c + lz * s;
  const rz = -lx * s + lz * c;
  return [rx, rz, -ly];
}

export function ringCoordToOrthoWorld(
  sectorFloat: number,
  laneFloat: number,
  radius: number,
  spinAngleY = 0
): [number, number, number] {
  const [lx, ly, lz] = ringCoordToOrthoLocal(sectorFloat, laneFloat, radius);
  return orthoLocalToWorld(lx, ly, lz, spinAngleY);
}

const TAN_HALF_FOV = Math.tan((ORBIT_FOV_DEG * Math.PI) / 360);

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function normalizeVec(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-6) return [0, 0, 1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * Axis conversion between Ortho3DView (Ring in XY, Stellar=-Z, Boom=+Z, Up=+Y)
 * and Orbit3DView (Ring in YZ, Stellar=+X, Boom=-X, Up=+Y).
 * Proper 90° rotation around +Y (det = +1).
 */
export function orthoToOrbitVec(x: number, y: number, z: number): [number, number, number] {
  return [-z, y, x];
}

export function orbitToOrthoVec(x: number, y: number, z: number): [number, number, number] {
  return [z, y, -x];
}

export function orthoToSharedView(
  pos: { x: number; y: number; z: number },
  target: { x: number; y: number; z: number },
  zoom: number,
  up: { x: number; y: number; z: number },
  ringSpinAngle = 0,
  extSpinAngle = 0
): SharedCameraView {
  const safeZoom = Math.max(0.1, zoom);
  const dist = clamp(ORTHO_FRUSTUM / (2 * TAN_HALF_FOV * safeZoom), 16, 420);
  const dir = normalizeVec(orthoToOrbitVec(pos.x - target.x, pos.y - target.y, pos.z - target.z));
  return {
    target: orthoToOrbitVec(target.x, target.y, target.z),
    dir,
    dist,
    up: normalizeVec(orthoToOrbitVec(up.x, up.y, up.z)),
    ringSpinAngle: Number.isFinite(ringSpinAngle) ? ringSpinAngle : 0,
    extSpinAngle: Number.isFinite(extSpinAngle) ? extSpinAngle : 0,
  };
}

export function orbitToSharedView(
  pos: { x: number; y: number; z: number },
  target: { x: number; y: number; z: number },
  up: { x: number; y: number; z: number } = { x: 0, y: 1, z: 0 },
  ringSpinAngle = 0,
  extSpinAngle = 0
): SharedCameraView {
  const dx = pos.x - target.x;
  const dy = pos.y - target.y;
  const dz = pos.z - target.z;
  const dist = clamp(Math.hypot(dx, dy, dz), 16, 420);
  return {
    target: [target.x, target.y, target.z],
    dir: normalizeVec([dx, dy, dz]),
    dist,
    up: normalizeVec([up.x, up.y, up.z]),
    ringSpinAngle: Number.isFinite(ringSpinAngle) ? ringSpinAngle : 0,
    extSpinAngle: Number.isFinite(extSpinAngle) ? extSpinAngle : 0,
  };
}

export function sharedViewToOrbit(view: SharedCameraView): {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  ringSpinAngle: number;
  extSpinAngle: number;
} {
  return {
    target: view.target,
    position: [
      view.target[0] + view.dir[0] * view.dist,
      view.target[1] + view.dir[1] * view.dist,
      view.target[2] + view.dir[2] * view.dist,
    ],
    up: normalizeVec(view.up),
    ringSpinAngle: Number.isFinite(view.ringSpinAngle) ? view.ringSpinAngle : 0,
    extSpinAngle: Number.isFinite(view.extSpinAngle) ? view.extSpinAngle : 0,
  };
}

export function sharedViewToOrtho(view: SharedCameraView): {
  position: [number, number, number];
  target: [number, number, number];
  zoom: number;
  up: [number, number, number];
  ringSpinAngle: number;
  extSpinAngle: number;
} {
  const zoom = clamp(ORTHO_FRUSTUM / (2 * TAN_HALF_FOV * Math.max(1, view.dist)), 0.15, 6.0);
  const orthoTarget = orbitToOrthoVec(view.target[0], view.target[1], view.target[2]);
  const orthoDir = orbitToOrthoVec(view.dir[0], view.dir[1], view.dir[2]);
  const orthoDist = 52;
  return {
    target: orthoTarget,
    position: [
      orthoTarget[0] + orthoDir[0] * orthoDist,
      orthoTarget[1] + orthoDir[1] * orthoDist,
      orthoTarget[2] + orthoDir[2] * orthoDist,
    ],
    zoom,
    up: orbitToOrthoVec(view.up[0], view.up[1], view.up[2]),
    ringSpinAngle: Number.isFinite(view.ringSpinAngle) ? view.ringSpinAngle : 0,
    extSpinAngle: Number.isFinite(view.extSpinAngle) ? view.extSpinAngle : 0,
  };
}
