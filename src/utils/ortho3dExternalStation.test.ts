import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  buildExternalStationWireframe,
  buildSpokeDIndustrialWireframe,
} from './ortho3dExternalStation';

describe('buildExternalStationWireframe (Rev. 4 Synthesis)', () => {
  it('batches the entire despun external station into 3 faint LineSegments draw calls matching 0–1,850 m axial bounds', () => {
    const { group, markers } = buildExternalStationWireframe(false);

    expect(group.children).toHaveLength(3);
    for (const child of group.children) {
      expect(child).toBeInstanceOf(THREE.LineSegments);
      const pos = (child as THREE.LineSegments).geometry.getAttribute('position');
      expect(pos.count).toBeGreaterThan(0);
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }
    }

    // Rev. 4 true 1:1 axial span: Reactor Core (z=0 -> y=-100) through Forward Comms Tip (z=1,850 -> y=+85)
    const box = new THREE.Box3().setFromObject(group);
    expect(box.min.y).toBeCloseTo(-100.0, 1);
    expect(box.max.y).toBeGreaterThanOrEqual(85.0);
    // Single-plane Loop 1 wing spans ~840 m (> 447.1 m ring diameter!)
    expect(box.max.z).toBeGreaterThan(40.0);
    expect(box.min.z).toBeLessThan(-40.0);

    // Key Rev. 4 landmarks: Inboard Docking Complex sits aft of TRRJ & Loop 2/1 radiators
    const dockM = markers.find((m) => m.id === 'ext-dock');
    const trrjM = markers.find((m) => m.id === 'ext-trrj');
    const loop2M = markers.find((m) => m.id === 'ext-loop2');
    const loop1M = markers.find((m) => m.id === 'ext-loop1');
    expect(dockM && trrjM && loop2M && loop1M).toBeTruthy();
    expect(dockM!.localPos.y).toBeLessThan(trrjM!.localPos.y);
    expect(trrjM!.localPos.y).toBeLessThan(loop2M!.localPos.y);
    expect(loop2M!.localPos.y).toBeLessThan(loop1M!.localPos.y);
  });

  it('keeps the 165 m 2.0 RPM Spin-Match Clearance Drum (y = +6.7..+22.6) completely free of stationary radial obstructions', () => {
    const { group } = buildExternalStationWireframe(false);
    const primary = group.getObjectByName('external-primary-wireframe') as THREE.LineSegments;
    const pos = primary.geometry.getAttribute('position');

    // Inside the 165 m clearance drum, only the bare 12 m dia central spine (r <= 0.9) may exist
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (y > 6.7 && y < 22.6) {
        const radial = Math.hypot(x, z);
        expect(radial).toBeLessThanOrEqual(1.0);
      }
    }
  });

  it('keeps all protected external structure (Loops 1–3, Industrial Bay, Inboard Docking) strictly inside the 13.3° shadow cone', () => {
    const { group } = buildExternalStationWireframe(true);
    const primary = group.getObjectByName('external-primary-wireframe') as THREE.LineSegments;
    const pos = primary.geometry.getAttribute('position');
    const tanHalf = Math.tan((13.3 * Math.PI) / 180);

    // Analytical Rev. 4 cone: R_cone(z) = z * tan(13.3°) where z = (y + 100) * 10 m
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (y > -75.5) {
        const coneR = (y + 100.0) * tanHalf;
        const radial = Math.hypot(x, z);
        expect(radial).toBeLessThanOrEqual(coneR + 0.05);
      }
    }
  });
});

describe('buildSpokeDIndustrialWireframe (Rev. 4)', () => {
  it('concentrates rotating lower-g warehouses & outer cryo-spheres along Spoke D (-X) in 2 batched draw calls', () => {
    const { group, markers } = buildSpokeDIndustrialWireframe(false, 19.5, 4.2);

    expect(group.children).toHaveLength(2);
    const primary = group.getObjectByName('spoke-d-primary-wireframe') as THREE.LineSegments;
    expect(primary).toBeInstanceOf(THREE.LineSegments);

    const pos = primary.geometry.getAttribute('position');
    expect(pos.count).toBeGreaterThan(0);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      expect(Number.isFinite(x)).toBe(true);
      expect(x).toBeLessThan(-3.5);
      expect(x).toBeGreaterThan(-19.6);
    }

    expect(markers).toHaveLength(1);
    expect(markers[0].localPos.x).toBeLessThan(-10);
  });
});
