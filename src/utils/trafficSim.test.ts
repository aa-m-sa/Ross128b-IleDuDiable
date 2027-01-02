import { describe, expect, it } from 'vitest';
import { FALLBACK_CSV, parseLocationsCsv } from './csv';
import { DEFAULT_CONNECTION_RULES, planWalkingConnections } from './connections';
import { StationTrafficSim } from './trafficSim';

describe('StationTrafficSim', () => {
  const locations = parseLocationsCsv(FALLBACK_CSV);
  const connections = planWalkingConnections(locations, DEFAULT_CONNECTION_RULES);

  it('spawns 6 passenger + 1 cargo tram, 8 spoke elevators, and valid pedestrian agents', () => {
    const sim = new StationTrafficSim(locations, connections, null, 80);
    expect(sim.trams).toHaveLength(7);
    expect(sim.trams.filter((t) => t.kind === 'passenger')).toHaveLength(6);
    expect(sim.trams.filter((t) => t.kind === 'cargo')).toHaveLength(1);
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

  it('builds walkable edges for bridge walkways and intersecting open spaces', () => {
    const customLocs = [
      {
        id: 'hall-a',
        zone: 'ring' as const,
        sectorStart: 8,
        sectorEnd: 10,
        laneStart: 'C',
        laneEnd: 'C',
        deckStart: 1 as const,
        deckEnd: 1 as const,
        name: 'Hall A',
        shortName: '',
        type: 'open_area' as const,
        layer: 'atrium' as const,
        notes: '',
      },
      {
        id: 'hall-b',
        zone: 'ring' as const,
        sectorStart: 8,
        sectorEnd: 8,
        laneStart: 'A',
        laneEnd: 'F',
        deckStart: 1 as const,
        deckEnd: 1 as const,
        name: 'Cross Hall',
        shortName: '',
        type: 'open_area' as const,
        layer: 'atrium' as const,
        notes: '',
      },
      {
        id: 'bridge-walk',
        zone: 'ring' as const,
        sectorStart: 11,
        sectorEnd: 11,
        laneStart: 'C',
        laneEnd: 'D',
        deckStart: 3 as const,
        deckEnd: 3 as const,
        name: 'Bridge 11',
        shortName: '',
        type: 'walkway' as const,
        layer: 'bridge' as const,
        notes: '',
      },
    ];
    const sim = new StationTrafficSim(customLocs, [], null, 20);
    // Should include a D3 edge across Bridge 11 (Lanes C=2 -> D=3 at Sector 11)
    const hasBridgeEdge = sim.edges.some(
      (e) =>
        e.from.sector === 11 &&
        e.from.deck === 3 &&
        ((e.from.lane === 2 && e.to.lane === 3) || (e.from.lane === 3 && e.to.lane === 2))
    );
    expect(hasBridgeEdge).toBe(true);
    // Should include a D1 transverse edge across Cross Hall at Sector 8
    const hasCrossHallEdge = sim.edges.some(
      (e) => e.from.sector === 8 && e.from.deck === 1 && e.from.lane !== e.to.lane
    );
    expect(hasCrossHallEdge).toBe(true);
  });

  it('spawns 2 bounded D4 secondary shuttle trams when a Deck 4 tramway is present', () => {
    const withSecondary = [
      ...locations,
      {
        id: 'sec-tram-d4',
        zone: 'ring' as const,
        sectorStart: 25,
        sectorEnd: 36,
        laneStart: 'C',
        laneEnd: 'C',
        deckStart: 4 as const,
        deckEnd: 4 as const,
        name: 'Secondary Tram D4',
        shortName: 'Sec Tram',
        type: 'tramway' as const,
        layer: 'artery' as const,
        notes: '',
      },
    ];
    const sim = new StationTrafficSim(withSecondary, connections, null, 40);
    const secTrams = sim.trams.filter((t) => t.kind === 'secondary');
    expect(secTrams).toHaveLength(2);
    for (let i = 0; i < 120; i++) sim.step(0.05);
    for (const t of secTrams) {
      expect(t.deck).toBe(4);
      expect(t.sector).toBeGreaterThanOrEqual(25);
      expect(t.sector).toBeLessThanOrEqual(36);
    }
  });

  it('gives Spokes C and D a Deck 4 elevator stop while Spokes A and B stop at Transfer, D3, and D1', () => {
    const sim = new StationTrafficSim(locations, connections, null, 20);
    const stopsByAngle = new Map<number, number[]>();
    for (const ev of sim.spokeElevators) {
      stopsByAngle.set(ev.spokeAngleDeg, ev.stops);
    }

    // Spoke A (0°) & Spoke B (90°): 3 stops (Transfer Ring, D3, D1)
    expect(stopsByAngle.get(0)).toHaveLength(3);
    expect(stopsByAngle.get(90)).toHaveLength(3);

    // Spoke C (180°) & Spoke D (270°): 4 stops including D4 (0.72)
    expect(stopsByAngle.get(180)).toHaveLength(4);
    expect(stopsByAngle.get(270)).toHaveLength(4);
    expect(stopsByAngle.get(180)).toContain(0.72);
    expect(stopsByAngle.get(270)).toContain(0.72);
  });

  it('clears interior pedestrians cleanly on deselection without resetting trams or elevators', () => {
    const firstBuilding = locations.find(
      (l) => l.zone === 'ring' && l.layer === 'structure' && l.type !== 'marker'
    )!;
    const sim = new StationTrafficSim(locations, connections, firstBuilding.id, 40);
    expect(sim.pedestrians.some((p) => p.isInterior)).toBe(true);

    for (let i = 0; i < 20; i++) sim.step(0.05);
    const tramsBefore = sim.trams.map((t) => t.sector);
    const elevsBefore = sim.spokeElevators.map((e) => e.radialT);

    sim.updateSelectedLocation(locations, connections, null);
    expect(sim.pedestrians.some((p) => p.isInterior)).toBe(false);
    expect(sim.trams.map((t) => t.sector)).toEqual(tramsBefore);
    expect(sim.spokeElevators.map((e) => e.radialT)).toEqual(elevsBefore);
  });

  it('interpolates pedestrians smoothly across the Sector 48 -> 1 wrap-around seam and handles empty layouts', () => {
    const ringBlvd = {
      id: 'blvd-wrap',
      zone: 'ring' as const,
      sectorStart: 1,
      sectorEnd: 48,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1 as const,
      deckEnd: 1 as const,
      name: 'Wrap Blvd',
      shortName: '',
      type: 'walkway' as const,
      layer: 'artery' as const,
      notes: '',
    };
    const sim = new StationTrafficSim([ringBlvd], [], null, 10);
    const seamEdgeIdx = sim.edges.findIndex(
      (e) =>
        (Math.round(e.from.sector) === 48 && Math.round(e.to.sector) === 1) ||
        (Math.round(e.from.sector) === 1 && Math.round(e.to.sector) === 48)
    );
    expect(seamEdgeIdx).toBeGreaterThanOrEqual(0);

    // Midpoint (t = 0.5) of a 48 <-> 1 seam edge must lie near 48.5..49 or 1..1.5, never near Sector 24!
    const ped = { ...sim.pedestrians[0], edgeIdx: seamEdgeIdx, t: 0.5, lateralOffset: 0 };
    const mid = sim.getPedestrianPoint(ped);
    expect(mid.sector > 47.5 || mid.sector < 1.5).toBe(true);

    // Empty layout must initialize and step without throwing or producing NaNs
    const emptySim = new StationTrafficSim([], [], null, 15);
    expect(() => {
      for (let i = 0; i < 10; i++) emptySim.step(0.05);
    }).not.toThrow();
    for (const t of emptySim.trams) {
      expect(Number.isFinite(t.sector)).toBe(true);
    }
  });
});
