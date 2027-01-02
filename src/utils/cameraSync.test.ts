import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  ORTHO_RING_ROTATION_X,
  orbitToOrthoVec,
  orbitToSharedView,
  orthoLocalToWorld,
  orthoToOrbitVec,
  orthoToSharedView,
  ringCoordToOrthoLocal,
  ringCoordToOrthoWorld,
  sharedViewToOrbit,
  sharedViewToOrtho,
} from './cameraSync';
import { ringCoordToOrbitLocal } from './orbit3dStation';

describe('3D coordinate frame, handedness, and camera sync invariants', () => {
  it('orthoToOrbitVec and orbitToOrthoVec are exact inverses with det = +1 (no mirroring)', () => {
    const ex = orthoToOrbitVec(1, 0, 0);
    const ey = orthoToOrbitVec(0, 1, 0);
    const ez = orthoToOrbitVec(0, 0, 1);

    // Proper rotation: (ex × ey) · ez === +1
    const cross = new THREE.Vector3(...ex).cross(new THREE.Vector3(...ey));
    expect(cross.dot(new THREE.Vector3(...ez))).toBeCloseTo(1, 6);

    const sample: [number, number, number] = [12.5, -4.2, 33.7];
    const mapped = orthoToOrbitVec(...sample);
    const roundTrip = orbitToOrthoVec(...mapped);
    expect(roundTrip[0]).toBeCloseTo(sample[0], 6);
    expect(roundTrip[1]).toBeCloseTo(sample[1], 6);
    expect(roundTrip[2]).toBeCloseTo(sample[2], 6);

    // Axis landmarks: Stellar (-Z ortho <-> +X orbit), Boom (+Z ortho <-> -X orbit)
    expect(orthoToOrbitVec(0, 0, -1)).toEqual([1, 0, 0]);
    expect(orthoToOrbitVec(0, 0, 1)).toEqual([-1, 0, 0]);
  });

  it('places every sector and lane at identical world positions across Ortho and Orbit views', () => {
    const orbitPt = new THREE.Vector3();
    for (const sec of [1, 6, 12, 18, 24, 30, 36, 42, 47, 48]) {
      for (const lane of [0, 2.5, 5]) {
        const [ox, oy, oz] = ringCoordToOrthoWorld(sec, lane, 22.4, 0);
        // Verify shared analytical orthoLocalToWorld matches Three.js Euler(ORTHO_RING_ROTATION_X, 0, 0)
        const [lx, ly, lz] = ringCoordToOrthoLocal(sec, lane, 22.4);
        const eulerWorld = new THREE.Vector3(lx, ly, lz).applyEuler(
          new THREE.Euler(ORTHO_RING_ROTATION_X, 0, 0, 'XYZ')
        );
        expect(ox).toBeCloseTo(eulerWorld.x, 5);
        expect(oy).toBeCloseTo(eulerWorld.y, 5);
        expect(oz).toBeCloseTo(eulerWorld.z, 5);

        const mappedOrtho = orthoToOrbitVec(ox, oy, oz);
        ringCoordToOrbitLocal(sec, lane, 22.4, orbitPt);

        expect(orbitPt.x).toBeCloseTo(mappedOrtho[0], 4);
        expect(orbitPt.y).toBeCloseTo(mappedOrtho[1], 4);
        expect(orbitPt.z).toBeCloseTo(mappedOrtho[2], 4);
      }
    }
  });

  it('keeps MeSP Central (S46-48) at ~7 o-clock and preserves clockwise Stellar-Pole chirality', () => {
    const spokeA = new THREE.Vector3();
    const spokeB = new THREE.Vector3();
    const mesp = new THREE.Vector3();
    ringCoordToOrbitLocal(0.5, 2.5, 22.4, spokeA); // Spoke A seam
    ringCoordToOrbitLocal(12.5, 2.5, 22.4, spokeB); // Spoke B seam
    ringCoordToOrbitLocal(47, 4.5, 22.4, mesp); // MeSP Central S46-48

    // Spoke A at bottom (-Y, 6 o'clock), Spoke B at right (+Z, 3 o'clock)
    expect(spokeA.y).toBeLessThan(-22);
    expect(spokeB.z).toBeGreaterThan(22);

    // MeSP Central sits just left of 6 o'clock (~7 o'clock: negative Y, negative Z)
    expect(mesp.y).toBeLessThan(-18);
    expect(mesp.z).toBeLessThan(0);

    // Right-handed chirality check: (SpokeA × SpokeB) · Stellar (+X) < 0 (clockwise from Stellar Pole)
    const cross = spokeA.clone().cross(spokeB);
    expect(cross.x).toBeLessThan(0);
  });

  it('rotates in the exact same direction in Free mode across Ortho and Orbit views', () => {
    const dTheta = 0.25;
    const sec = 1;
    const lane = 2.5;
    const r = 22.4;

    // Ortho Free mode: ringSpinAngle -= dTheta around local +Y, then Rx(ORTHO_RING_ROTATION_X)
    const [ox, oy, oz] = ringCoordToOrthoWorld(sec, lane, r, -dTheta);
    const mappedOrthoAfter = orthoToOrbitVec(ox, oy, oz);

    // Orbit Free mode: rotatingRing.rotation.x -= dTheta
    const orbitBefore = new THREE.Vector3();
    ringCoordToOrbitLocal(sec, lane, r, orbitBefore);
    const orbitAfter = orbitBefore.applyEuler(new THREE.Euler(-dTheta, 0, 0, 'XYZ'));

    expect(orbitAfter.x).toBeCloseTo(mappedOrthoAfter[0], 4);
    expect(orbitAfter.y).toBeCloseTo(mappedOrthoAfter[1], 4);
    expect(orbitAfter.z).toBeCloseTo(mappedOrthoAfter[2], 4);
  });

  it('counter-rotates the despun external axis identically in Ring (ring-locked) mode across Ortho and Orbit views', () => {
    const dTheta = 0.37;
    // Arbitrary off-axis landmark on the despun external station (e.g. Loop 1 radiator wingtip)
    const extLocalOrtho: [number, number, number] = [0, 62.0, 41.5];

    // Ortho Ring mode: extSpinAngle += dTheta around local +Y, then Rx(ORTHO_RING_ROTATION_X)
    const [w0x, w0y, w0z] = orthoLocalToWorld(...extLocalOrtho, 0);
    const orbitStart = new THREE.Vector3(...orthoToOrbitVec(w0x, w0y, w0z));

    const [w1x, w1y, w1z] = orthoLocalToWorld(...extLocalOrtho, +dTheta);
    const mappedOrthoAfter = orthoToOrbitVec(w1x, w1y, w1z);

    // Orbit Ring mode: despunCore.rotation.x += dTheta
    const orbitAfter = orbitStart.clone().applyEuler(new THREE.Euler(+dTheta, 0, 0, 'XYZ'));

    expect(orbitAfter.x).toBeCloseTo(mappedOrthoAfter[0], 4);
    expect(orbitAfter.y).toBeCloseTo(mappedOrthoAfter[1], 4);
    expect(orbitAfter.z).toBeCloseTo(mappedOrthoAfter[2], 4);
  });

  it('round-trips camera viewpoint, frustum zoom, and non-default roll/up cleanly between Ortho and Orbit', () => {
    const startPos = { x: 178, y: 28, z: 59.5 };
    const startTarget = { x: 0, y: 0, z: 7.5 };
    const startZoom = 0.4;
    const rawUp = new THREE.Vector3(-0.3, 0.85, 0.43).normalize();
    const startUp = { x: rawUp.x, y: rawUp.y, z: rawUp.z };

    const shared = orthoToSharedView(startPos, startTarget, startZoom, startUp);
    const orbit = sharedViewToOrbit(shared);
    const backShared = orbitToSharedView(
      { x: orbit.position[0], y: orbit.position[1], z: orbit.position[2] },
      { x: orbit.target[0], y: orbit.target[1], z: orbit.target[2] },
      { x: orbit.up[0], y: orbit.up[1], z: orbit.up[2] }
    );
    const ortho = sharedViewToOrtho(backShared);

    expect(ortho.zoom).toBeCloseTo(startZoom, 4);
    expect(ortho.target[0]).toBeCloseTo(startTarget.x, 4);
    expect(ortho.target[1]).toBeCloseTo(startTarget.y, 4);
    expect(ortho.target[2]).toBeCloseTo(startTarget.z, 4);

    // Viewing direction and up/roll vector must both round-trip accurately
    const dirBefore = new THREE.Vector3(
      startPos.x - startTarget.x,
      startPos.y - startTarget.y,
      startPos.z - startTarget.z
    ).normalize();
    const dirAfter = new THREE.Vector3(
      ortho.position[0] - ortho.target[0],
      ortho.position[1] - ortho.target[1],
      ortho.position[2] - ortho.target[2]
    ).normalize();
    expect(dirAfter.x).toBeCloseTo(dirBefore.x, 4);
    expect(dirAfter.y).toBeCloseTo(dirBefore.y, 4);
    expect(dirAfter.z).toBeCloseTo(dirBefore.z, 4);

    expect(ortho.up[0]).toBeCloseTo(startUp.x, 4);
    expect(ortho.up[1]).toBeCloseTo(startUp.y, 4);
    expect(ortho.up[2]).toBeCloseTo(startUp.z, 4);
  });

  it('clamps extreme zoom/distance values and avoids NaN on degenerate pos === target inputs', () => {
    // Zero / negative zoom -> clamped dist <= 420
    const zoomedOut = orthoToSharedView(
      { x: 0, y: 0, z: 50 },
      { x: 0, y: 0, z: 0 },
      0,
      { x: 0, y: 1, z: 0 }
    );
    expect(zoomedOut.dist).toBe(420);
    expect(sharedViewToOrtho(zoomedOut).zoom).toBeGreaterThanOrEqual(0.15);

    // Huge zoom -> clamped dist >= 16, zoom <= 6.0
    const zoomedIn = orthoToSharedView(
      { x: 0, y: 0, z: 50 },
      { x: 0, y: 0, z: 0 },
      50,
      { x: 0, y: 1, z: 0 }
    );
    expect(zoomedIn.dist).toBe(16);
    expect(sharedViewToOrtho(zoomedIn).zoom).toBeLessThanOrEqual(6.0);

    // Degenerate pos === target & zero up vector -> finite unit fallback, zero NaNs
    const degenerate = orbitToSharedView(
      { x: 5, y: 5, z: 5 },
      { x: 5, y: 5, z: 5 },
      { x: 0, y: 0, z: 0 }
    );
    expect(degenerate.dist).toBe(16);
    for (const v of [...degenerate.dir, ...degenerate.up, ...degenerate.target]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(Math.hypot(...degenerate.dir)).toBeCloseTo(1, 5);
    expect(Math.hypot(...degenerate.up)).toBeCloseTo(1, 5);
  });

  it('preserves exact selected building world position and despun axis phase across paused Ortho <-> Orbit switches', () => {
    // Reproduces: select Sector 18 building in Ortho (ring snaps to spinSector 18),
    // let simulation run in both Ring and Free frames, pause, switch to Orbit, then back to Ortho.
    const sector = 18;
    const lane = 2;
    const r = 22.4;
    const ringSpinAngle = ((sector - 0.5) * (2 * Math.PI)) / 48 - 0.42; // snapped + Free spin
    const extSpinAngle = 1.15; // Ring-mode counter-rotation

    const shared = orthoToSharedView(
      { x: 40, y: 12, z: 50 },
      { x: 0, y: -15, z: 0 },
      1.3,
      { x: 0, y: 1, z: 0 },
      ringSpinAngle,
      extSpinAngle
    );
    const orbit = sharedViewToOrbit(shared);
    expect(orbit.ringSpinAngle).toBeCloseTo(ringSpinAngle, 6);
    expect(orbit.extSpinAngle).toBeCloseTo(extSpinAngle, 6);

    // Building world position in Ortho (mapped to Orbit axes) must match Orbit's rotated ring position identically
    const [owx, owy, owz] = ringCoordToOrthoWorld(sector, lane, r, ringSpinAngle);
    const expectedOrbitPos = orthoToOrbitVec(owx, owy, owz);

    const orbitLocal = new THREE.Vector3();
    ringCoordToOrbitLocal(sector, lane, r, orbitLocal);
    const actualOrbitPos = orbitLocal.applyEuler(new THREE.Euler(orbit.ringSpinAngle, 0, 0, 'XYZ'));

    expect(actualOrbitPos.x).toBeCloseTo(expectedOrbitPos[0], 4);
    expect(actualOrbitPos.y).toBeCloseTo(expectedOrbitPos[1], 4);
    expect(actualOrbitPos.z).toBeCloseTo(expectedOrbitPos[2], 4);

    // Despun external landmark must also match identically at extSpinAngle
    const extLocalOrtho: [number, number, number] = [0, 50, 32];
    const [ewx, ewy, ewz] = orthoLocalToWorld(...extLocalOrtho, extSpinAngle);
    const expectedExtOrbit = orthoToOrbitVec(ewx, ewy, ewz);

    const [e0x, e0y, e0z] = orthoLocalToWorld(...extLocalOrtho, 0);
    const actualExtOrbit = new THREE.Vector3(...orthoToOrbitVec(e0x, e0y, e0z)).applyEuler(
      new THREE.Euler(orbit.extSpinAngle, 0, 0, 'XYZ')
    );
    expect(actualExtOrbit.x).toBeCloseTo(expectedExtOrbit[0], 4);
    expect(actualExtOrbit.y).toBeCloseTo(expectedExtOrbit[1], 4);
    expect(actualExtOrbit.z).toBeCloseTo(expectedExtOrbit[2], 4);

    // Switching back Orbit -> Ortho preserves both spin angles cleanly
    const backShared = orbitToSharedView(
      { x: orbit.position[0], y: orbit.position[1], z: orbit.position[2] },
      { x: orbit.target[0], y: orbit.target[1], z: orbit.target[2] },
      { x: orbit.up[0], y: orbit.up[1], z: orbit.up[2] },
      orbit.ringSpinAngle - 0.3,
      orbit.extSpinAngle + 0.2
    );
    const backOrtho = sharedViewToOrtho(backShared);
    expect(backOrtho.ringSpinAngle).toBeCloseTo(ringSpinAngle - 0.3, 6);
    expect(backOrtho.extSpinAngle).toBeCloseTo(extSpinAngle + 0.2, 6);
  });
});
