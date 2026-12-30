import { describe, expect, it } from 'vitest';
import { DEFAULT_CONNECTION_RULES, planWalkingConnections } from './connections';
import type { StationLocation } from '../types/station';

function makeLoc(overrides: Partial<StationLocation>): StationLocation {
  return {
    id: 'loc',
    zone: 'ring',
    sectorStart: 1,
    sectorEnd: 1,
    laneStart: 'A',
    laneEnd: 'A',
    deckStart: 1,
    deckEnd: 1,
    name: 'Loc',
    shortName: '',
    type: 'building',
    layer: 'structure',
    notes: '',
    ...overrides,
  };
}

describe('planWalkingConnections', () => {
  it('enforces symmetric directBuildingLinks rules between adjacent buildings', () => {
    const commercial = makeLoc({
      id: 'shop',
      name: 'Shop',
      type: 'commercial',
      sectorStart: 2,
      sectorEnd: 2,
      laneStart: 'A',
      laneEnd: 'A',
    });
    const hotel = makeLoc({
      id: 'hotel',
      name: 'Hotel',
      type: 'hospitality',
      sectorStart: 3,
      sectorEnd: 3,
      laneStart: 'A',
      laneEnd: 'A',
    });
    const embassy = makeLoc({
      id: 'embassy',
      name: 'Embassy',
      type: 'diplomatic',
      sectorStart: 4,
      sectorEnd: 4,
      laneStart: 'A',
      laneEnd: 'A',
    });

    const conns = planWalkingConnections([commercial, hotel, embassy], DEFAULT_CONNECTION_RULES);
    const directPairs = conns
      .filter((c) => c.kind === 'direct')
      .map((c) => [c.fromId, c.toId].sort().join(':'));

    expect(directPairs).toContain('hotel:shop');
    expect(directPairs).not.toContain('embassy:hotel');
  });

  it('routes a BFS alley across empty lanes to reach a walkway artery', () => {
    const walkway = makeLoc({
      id: 'blvd',
      name: 'Boulevard',
      type: 'walkway',
      layer: 'artery',
      sectorStart: 1,
      sectorEnd: 48,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1,
      deckEnd: 1,
    });
    const detached = makeLoc({
      id: 'detached-a',
      name: 'Detached Lane A',
      type: 'building',
      sectorStart: 5,
      sectorEnd: 5,
      laneStart: 'A',
      laneEnd: 'A',
      deckStart: 1,
      deckEnd: 1,
    });

    const conns = planWalkingConnections([walkway, detached], DEFAULT_CONNECTION_RULES);
    const alley = conns.find((c) => c.kind === 'alley' && c.fromId === 'detached-a');
    expect(alley).toBeDefined();
    expect(alley!.toId).toBe('blvd');
    // Lane A (0) -> Lane B (1) -> Lane C (2)
    expect(alley!.path.map((p) => p.laneIdx)).toEqual([0, 1, 2]);
  });

  it('connects adjacent buildings across the Sector 48 -> Sector 1 wrap-around seam', () => {
    const s48 = makeLoc({
      id: 's48-b',
      type: 'building',
      sectorStart: 48,
      sectorEnd: 48,
      laneStart: 'B',
      laneEnd: 'B',
    });
    const s01 = makeLoc({
      id: 's01-b',
      type: 'building',
      sectorStart: 1,
      sectorEnd: 1,
      laneStart: 'B',
      laneEnd: 'B',
    });

    const conns = planWalkingConnections([s48, s01], DEFAULT_CONNECTION_RULES);
    const seamConn = conns.find(
      (c) =>
        c.kind === 'direct' &&
        ((c.fromId === 's48-b' && c.toId === 's01-b') ||
          (c.fromId === 's01-b' && c.toId === 's48-b'))
    );
    expect(seamConn).toBeDefined();
  });

  it('plans a vertical_lift for an isolated Deck 2 building down to Deck 1 walkway', () => {
    const walkwayD1 = makeLoc({
      id: 'blvd-d1',
      type: 'walkway',
      layer: 'artery',
      sectorStart: 1,
      sectorEnd: 48,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1,
      deckEnd: 1,
    });
    const d2Module = makeLoc({
      id: 'd2-mod',
      type: 'residential',
      sectorStart: 7,
      sectorEnd: 7,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 2,
      deckEnd: 2,
    });

    const conns = planWalkingConnections([walkwayD1, d2Module], DEFAULT_CONNECTION_RULES);
    const lift = conns.find((c) => c.kind === 'vertical_lift' && c.fromId === 'd2-mod');
    expect(lift).toBeDefined();
    expect(lift!.deck).toBe(2);
    expect(lift!.deckTo).toBe(1);
  });
});
