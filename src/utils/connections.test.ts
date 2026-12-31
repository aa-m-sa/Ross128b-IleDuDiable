import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONNECTION_RULES,
  computeConnectivityAudit,
  planWalkingConnections,
} from './connections';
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

  it('treats walkway bridges and walkway structures as walkable backbone for adjacent buildings', () => {
    const bridgeWalk = makeLoc({
      id: 'bridge-11',
      name: 'Bridge 11',
      type: 'walkway',
      layer: 'bridge',
      sectorStart: 11,
      sectorEnd: 11,
      laneStart: 'C',
      laneEnd: 'D',
      deckStart: 3,
      deckEnd: 3,
    });
    const adjacentShop = makeLoc({
      id: 'shop-11',
      name: 'Shop 11',
      type: 'commercial',
      layer: 'structure',
      sectorStart: 11,
      sectorEnd: 11,
      laneStart: 'E',
      laneEnd: 'E',
      deckStart: 3,
      deckEnd: 3,
    });

    const conns = planWalkingConnections([bridgeWalk, adjacentShop], DEFAULT_CONNECTION_RULES);
    const link = conns.find(
      (c) => c.kind === 'direct' && c.fromId === 'shop-11' && c.toId === 'bridge-11'
    );
    expect(link).toBeDefined();
  });

  it('audits transitive reachability and flags isolated buildings when lifts are disabled', () => {
    const walkway = makeLoc({
      id: 'blvd',
      type: 'walkway',
      layer: 'artery',
      sectorStart: 1,
      sectorEnd: 48,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1,
      deckEnd: 1,
    });
    const shop = makeLoc({
      id: 'shop-d1',
      type: 'commercial',
      sectorStart: 5,
      sectorEnd: 5,
      laneStart: 'B',
      laneEnd: 'B',
      deckStart: 1,
      deckEnd: 1,
    });
    const isolatedD2 = makeLoc({
      id: 'iso-d2',
      type: 'diplomatic',
      sectorStart: 20,
      sectorEnd: 20,
      laneStart: 'F',
      laneEnd: 'F',
      deckStart: 2,
      deckEnd: 2,
    });
    const rulesNoLifts = { ...DEFAULT_CONNECTION_RULES, allowVerticalLifts: false };
    const locs = [walkway, shop, isolatedD2];
    const conns = planWalkingConnections(locs, rulesNoLifts);
    const audit = computeConnectivityAudit(locs, conns, rulesNoLifts);

    expect(audit.totalBuildings).toBe(2);
    expect(audit.reachableCount).toBe(1);
    expect(audit.isolatedIds.has('iso-d2')).toBe(true);
    expect(audit.isolatedIds.has('shop-d1')).toBe(false);
  });

  it('plans scenic lifts / escalators inside multi-deck atriums but not single-deck atriums', () => {
    const multiDeckPlaza = makeLoc({
      id: 'plaza',
      name: 'Plaza',
      type: 'open_area',
      layer: 'atrium',
      sectorStart: 1,
      sectorEnd: 2,
      laneStart: 'C',
      laneEnd: 'D',
      deckStart: 1,
      deckEnd: 4,
    });
    const singleDeckPark = makeLoc({
      id: 'small-park',
      name: 'Small Park',
      type: 'open_area',
      layer: 'atrium',
      sectorStart: 10,
      sectorEnd: 10,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1,
      deckEnd: 1,
    });

    const conns = planWalkingConnections(
      [multiDeckPlaza, singleDeckPark],
      DEFAULT_CONNECTION_RULES
    );
    const plazaLift = conns.find(
      (c) => c.kind === 'vertical_lift' && c.fromId === 'plaza'
    );
    expect(plazaLift).toBeDefined();
    expect(plazaLift!.deck).toBe(1);
    expect(plazaLift!.deckTo).toBe(4);
    expect(conns.find((c) => c.kind === 'vertical_lift' && c.fromId === 'small-park')).toBeUndefined();
  });
});
