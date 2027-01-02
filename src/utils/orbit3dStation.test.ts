import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  ORBIT_RING_COFFER_FLOOR_R,
  ORBIT_RING_HAB_R_IN,
  ORBIT_RING_HAB_R_OUT,
  ORBIT_RING_INTERIOR_WIDTH,
  ORBIT_RING_R_IN,
  ORBIT_RING_R_OUT,
  ORBIT_RING_WIDTH,
  ORBIT_TRANSFER_AIRLOCK_X,
  ORBIT_TRANSFER_R,
  ORBIT_TRANSFER_X,
  buildOrbitStationRig,
  ringCoordToOrbitLocal,
} from './orbit3dStation';
import { FALLBACK_CSV, parseLocationsCsv } from './csv';
import type { StationLocation } from '../types/station';
import { EXTERNAL_STRUCTURES, EXTERNAL_STRUCTURE_BY_ID } from '../data/externalStructures';
import {
  buildExternalStationWireframe,
  buildSpokeDIndustrialWireframe,
} from './ortho3dExternalStation';

function countSkylightPlanes(group: THREE.Group): number {
  let count = 0;
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.PlaneGeometry) {
      count += 1;
    }
  });
  return count;
}

describe('buildOrbitStationRig & Orbit 3D geometry invariants', () => {
  it('builds complete Rev. 4 solid station hierarchy with finite geometry and clean disposal', () => {
    const locations = parseLocationsCsv(FALLBACK_CSV);
    const rig = buildOrbitStationRig(locations, './textures/station');

    expect(rig.root.children).toContain(rig.rotatingRing);
    expect(rig.root.children).toContain(rig.despunCore);
    expect(rig.root.children).toContain(rig.trrjMast);
    expect(rig.root.children).toContain(rig.inertialBackdrop);
    expect(rig.inertialBackdrop.children).toContain(rig.planetMesh);
    expect(rig.inertialBackdrop.children).toContain(rig.sunGlow);
    expect(rig.tramLightPool).toHaveLength(10);
    expect(rig.shuttles).toHaveLength(2);
    expect(rig.strobes.length).toBeGreaterThan(8);
    expect(rig.disposables.geometries.length).toBeGreaterThan(20);
    expect(rig.disposables.materials.length).toBeGreaterThan(10);

    // Every BufferGeometry position attribute in the station rig must be finite
    rig.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const pos = obj.geometry.getAttribute('position');
        if (!pos) return;
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i))).toBe(true);
          expect(Number.isFinite(pos.getY(i))).toBe(true);
          expect(Number.isFinite(pos.getZ(i))).toBe(true);
        }
      }
    });

    // Axial Rev. 4 span: Reactor Core (x ~ -100) through Forward Comms Tip (x >= +85)
    const despunBox = new THREE.Box3().setFromObject(rig.despunCore);
    const mastBox = new THREE.Box3().setFromObject(rig.trrjMast);
    expect(despunBox.min.x).toBeLessThanOrEqual(-99.5);
    expect(mastBox.max.x).toBeGreaterThanOrEqual(84.5);
    // Single-plane Loop 1 radiator wing spans > 800 m along Y (±40+ units)
    expect(mastBox.max.y).toBeGreaterThan(40);
    expect(mastBox.min.y).toBeLessThan(-40);

    // Rev. 4.1 48-module chunky armored ring InstancedMesh must exist with 48 segments
    const modMesh = rig.rotatingRing.getObjectByName('habitat-ring-48-modules') as THREE.InstancedMesh | undefined;
    expect(modMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(modMesh!.count).toBe(48);

    // Disposal (including InstancedMesh buffers + texture waiter cancellation) must run cleanly
    expect(() => {
      rig.dispose();
    }).not.toThrow();
  });

  it('matches Rev. 4.1 36 m × 80 m armored hull envelope nesting D1-D4 cleanly and aligns Transfer Ring airlocks', () => {
    expect(ORBIT_RING_R_OUT - ORBIT_RING_R_IN).toBeCloseTo(3.6, 5); // 36.0 m exterior radial depth
    expect(ORBIT_RING_WIDTH).toBeCloseTo(8.0, 5); // 80.0 m exterior axial width
    expect(ORBIT_RING_HAB_R_OUT - ORBIT_RING_HAB_R_IN).toBeCloseTo(1.8, 5); // 18.0 m D1-D4 habitable core
    expect(ORBIT_RING_HAB_R_OUT).toBeLessThan(ORBIT_RING_R_OUT - 0.8); // D0 bilge + outer shield + keel margin
    expect(ORBIT_RING_HAB_R_IN).toBeGreaterThan(ORBIT_RING_COFFER_FLOOR_R); // overhead roof/shield margin
    expect(ORBIT_RING_COFFER_FLOOR_R).toBeGreaterThan(ORBIT_RING_R_IN + 0.7); // Partial-D5 coffered bay depth
    expect(ORBIT_RING_WIDTH).toBeGreaterThan(ORBIT_RING_INTERIOR_WIDTH);
    expect(ORBIT_TRANSFER_AIRLOCK_X).toBeGreaterThan(ORBIT_TRANSFER_X);
    expect(ORBIT_TRANSFER_R).toBeGreaterThan(0);

    const ptA = new THREE.Vector3();
    const ptF = new THREE.Vector3();
    ringCoordToOrbitLocal(1, 0, ORBIT_RING_R_OUT, ptA);
    ringCoordToOrbitLocal(1, 5, ORBIT_RING_R_OUT, ptF);

    // Lane A sits on Stellar (+X) side, Lane F on Boom (-X) side, symmetric around X=0
    expect(ptA.x).toBeGreaterThan(0);
    expect(ptF.x).toBeLessThan(0);
    expect(ptA.x).toBeCloseTo(-ptF.x, 5);
    expect(Math.abs(ptA.x)).toBeLessThan(ORBIT_RING_INTERIOR_WIDTH / 2);

    // Spoke D seam (Sector 36/37 -> 36.5) maps cleanly to -Z (9 o'clock)
    const spokeD = new THREE.Vector3();
    ringCoordToOrbitLocal(36.5, 2.5, ORBIT_RING_R_IN, spokeD);
    expect(spokeD.z).toBeLessThan(-ORBIT_RING_R_IN + 0.1);
    expect(Math.abs(spokeD.y)).toBeLessThan(0.1);
  });

  it('generates framed D4 skylights strictly for Deck-4 open spaces and atriums', () => {
    const d4Atrium: StationLocation = {
      id: 'd4-plaza',
      zone: 'ring',
      sectorStart: 1,
      sectorEnd: 2,
      laneStart: 'C',
      laneEnd: 'D',
      deckStart: 1,
      deckEnd: 4,
      name: 'Plaza',
      shortName: 'Plaza',
      type: 'open_area',
      layer: 'atrium',
      notes: '',
    };
    const d1OnlyPark: StationLocation = {
      id: 'd1-park',
      zone: 'ring',
      sectorStart: 10,
      sectorEnd: 11,
      laneStart: 'C',
      laneEnd: 'D',
      deckStart: 1,
      deckEnd: 2,
      name: 'Lower Park',
      shortName: 'Park',
      type: 'open_area',
      layer: 'atrium',
      notes: '',
    };
    const d4SolidBuilding: StationLocation = {
      id: 'd4-apt',
      zone: 'ring',
      sectorStart: 15,
      sectorEnd: 16,
      laneStart: 'A',
      laneEnd: 'B',
      deckStart: 4,
      deckEnd: 4,
      name: 'D4 Apartments',
      shortName: 'D4 Apt',
      type: 'residential',
      layer: 'structure',
      notes: '',
    };

    const emptyRig = buildOrbitStationRig([], './textures/station');
    const emptyPlanes = countSkylightPlanes(emptyRig.rotatingRing);

    const populatedRig = buildOrbitStationRig(
      [d4Atrium, d1OnlyPark, d4SolidBuilding],
      './textures/station'
    );
    const popPlanes = countSkylightPlanes(populatedRig.rotatingRing);

    // Only d4Atrium (spanning 2 sectors) should add 2 skylight panes
    expect(popPlanes - emptyPlanes).toBe(2);
    emptyRig.dispose();
    populatedRig.dispose();
  });

  it('registers picking proxies for every external structure and aligns with Ortho 3D external markers', () => {
    const rig = buildOrbitStationRig([], './textures/station');
    const validParents = new Set<THREE.Object3D>([rig.despunCore, rig.trrjMast, rig.rotatingRing]);

    // Ring hull occluder must be included so rays hitting the opaque ring do not pick behind it
    const occluders = rig.externalPickTargets.filter((t) => t.userData?.isOccluder === true);
    expect(occluders.length).toBeGreaterThanOrEqual(1);

    // Every cataloged external structure has a valid entry + at least one pick target mesh
    for (const spec of EXTERNAL_STRUCTURES) {
      const entry = rig.externalPickMap.get(spec.id);
      expect(entry, `Missing externalPickMap entry for ${spec.id}`).toBeDefined();
      expect(validParents.has(entry!.parent)).toBe(true);
      expect(entry!.size.x).toBeGreaterThan(0);
      expect(entry!.size.y).toBeGreaterThan(0);
      expect(entry!.size.z).toBeGreaterThan(0);
      expect(Number.isFinite(entry!.anchor.x)).toBe(true);
      expect(Number.isFinite(entry!.anchor.y)).toBe(true);
      expect(Number.isFinite(entry!.anchor.z)).toBe(true);

      const matchingTargets = rig.externalPickTargets.filter(
        (t) => t.userData?.externalId === spec.id
      );
      expect(matchingTargets.length, `Missing raycast proxy mesh for ${spec.id}`).toBeGreaterThanOrEqual(1);
    }

    // Every Ortho 3D external station marker ID resolves cleanly in EXTERNAL_STRUCTURE_BY_ID
    const extWf = buildExternalStationWireframe(true);
    const spokeDWf = buildSpokeDIndustrialWireframe(true, 10, 1.5);
    for (const m of [...extWf.markers, ...spokeDWf.markers]) {
      expect(
        EXTERNAL_STRUCTURE_BY_ID.has(m.id),
        `Ortho 3D external marker "${m.id}" missing from EXTERNAL_STRUCTURE_BY_ID`
      ).toBe(true);
    }

    rig.dispose();
  });
});
