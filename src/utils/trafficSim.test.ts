import { describe, expect, it } from 'vitest';
import { FALLBACK_CSV, parseLocationsCsv } from './csv';
import { DEFAULT_CONNECTION_RULES, planWalkingConnections } from './connections';
import { StationTrafficSim } from './trafficSim';

describe('StationTrafficSim', () => {
  const locations = parseLocationsCsv(FALLBACK_CSV);
  const connections = planWalkingConnections(locations, DEFAULT_CONNECTION_RULES);

  it('spawns 6 trams, 8 spoke elevators, and valid pedestrian agents', () => {
    const sim = new StationTrafficSim(locations, connections, null, 80);
    expect(sim.trams).toHaveLength(6);
    expect(sim.spokeElevators).toHaveLength(8);
    expect(sim.pedestrians).toHaveLength(80);
    expect(sim.edges.length).toBeGreaterThan(0);
  });

  it('keeps all agent coordinates bounded and finite across many simulation steps', () => {
    const sim = new StationTrafficSim(locations, connections, null, 60);
    for (let step = 0; step < 200; step++) {
      sim.step(0.05);
    }

    for (const tram of sim.trams) {
      expect(Number.isFinite(tram.sector)).toBe(true);
      expect(tram.sector).toBeGreaterThanOrEqual(1);
      expect(tram.sector).toBeLessThan(49);
    }

    for (const ev of sim.spokeElevators) {
      expect(ev.radialT).toBeGreaterThanOrEqual(0);
      expect(ev.radialT).toBeLessThanOrEqual(1);
    }

    for (const ped of sim.pedestrians) {
      const pt = sim.getPedestrianPoint(ped);
      expect(pt.sector).toBeGreaterThanOrEqual(1);
      expect(pt.sector).toBeLessThan(49);
      expect(pt.lane).toBeGreaterThanOrEqual(0);
      expect(pt.lane).toBeLessThanOrEqual(5);
      expect(pt.deck).toBeGreaterThanOrEqual(1);
      expect(pt.deck).toBeLessThanOrEqual(4);
    }
  });

  it('preserves tram, elevator, and exterior pedestrian positions when selecting a building', () => {
    const sim = new StationTrafficSim(locations, connections, null, 60);
    for (let i = 0; i < 40; i++) sim.step(0.05);

    const tramsBefore = sim.trams.map((t) => t.sector);
    const elevsBefore = sim.spokeElevators.map((e) => e.radialT);
    const lastPedBefore = sim.getPedestrianPoint(sim.pedestrians[sim.pedestrians.length - 1]);

    const firstBuilding = locations.find(
      (l) => l.zone === 'ring' && l.layer === 'structure' && l.type !== 'marker'
    );
    expect(firstBuilding).toBeDefined();

    sim.updateSelectedLocation(locations, connections, firstBuilding!.id);

    // Trams, spoke elevators, and exterior pedestrians must not teleport/reset
    expect(sim.trams.map((t) => t.sector)).toEqual(tramsBefore);
    expect(sim.spokeElevators.map((e) => e.radialT)).toEqual(elevsBefore);
    expect(sim.getPedestrianPoint(sim.pedestrians[sim.pedestrians.length - 1])).toEqual(
      lastPedBefore
    );

    // Interior agents should now be active inside the selected building
    expect(sim.pedestrians.some((p) => p.isInterior)).toBe(true);
    expect(sim.pedestrians).toHaveLength(60);
  });
});
