import { describe, expect, it } from 'vitest';
import {
  clampSector,
  computeFloorAreaSqM,
  detectOverlaps,
  expandDecks,
  expandLanes,
  expandSectors,
  formatCoordSummary,
  getArteryPassageMode,
  getIntersectingArteries,
  getSectorSegments,
  getShortLabel,
  isOpenSpace,
  isTransverseArtery,
  isWalkwayCorridor,
  locationCoversDeck,
  locationCoversSector,
} from './geometry';
import { STATION_SPECS, type StationLocation } from '../types/station';

function makeLoc(overrides: Partial<StationLocation>): StationLocation {
  return {
    id: 'test-loc',
    zone: 'ring',
    sectorStart: 1,
    sectorEnd: 1,
    laneStart: 'A',
    laneEnd: 'A',
    deckStart: 1,
    deckEnd: 1,
    name: 'Test Building',
    shortName: '',
    type: 'building',
    layer: 'structure',
    notes: '',
    ...overrides,
  };
}

describe('station geometry utilities', () => {
  it('expands normal and wrap-around sector ranges across the 48 -> 1 seam', () => {
    expect(expandSectors(1, 3)).toEqual([1, 2, 3]);
    expect(expandSectors(47, 2)).toEqual([47, 48, 1, 2]);
    expect(expandSectors(12, null)).toEqual([12]);
    expect(getSectorSegments(47, 2)).toEqual([
      [47, 48],
      [1, 2],
    ]);
    expect(getSectorSegments(5, 8)).toEqual([[5, 8]]);
  });

  it('expands lane and deck ranges regardless of ordering', () => {
    expect(expandLanes('B', 'D')).toEqual(['B', 'C', 'D']);
    expect(expandLanes('E', 'C')).toEqual(['C', 'D', 'E']);
    expect(expandDecks(1, 3)).toEqual([1, 2, 3]);
    expect(expandDecks(4, 2)).toEqual([2, 3, 4]);
  });

  it('identifies Stellar-Boom transverse arteries vs ring-circumferential arteries', () => {
    const transverse = makeLoc({
      layer: 'artery',
      type: 'walkway',
      sectorStart: 8,
      sectorEnd: 8,
      laneStart: 'A',
      laneEnd: 'F',
    });
    const ringWide = makeLoc({
      layer: 'artery',
      type: 'walkway',
      sectorStart: 1,
      sectorEnd: 48,
      laneStart: 'C',
      laneEnd: 'C',
    });
    expect(isTransverseArtery(transverse)).toBe(true);
    expect(isTransverseArtery(ringWide)).toBe(false);
  });

  it('computes floor area in m² and returns 0 for markers', () => {
    const bldg = makeLoc({
      sectorStart: 1,
      sectorEnd: 2,
      laneStart: 'A',
      laneEnd: 'B',
      deckStart: 1,
      deckEnd: 2,
    });
    const expected = 2 * STATION_SPECS.sectorArcM * 2 * STATION_SPECS.laneWidthM * 2;
    expect(computeFloorAreaSqM(bldg)).toBeCloseTo(expected, 4);

    const marker = makeLoc({ type: 'marker', layer: 'marker' });
    expect(computeFloorAreaSqM(marker)).toBe(0);
  });

  it('formats short labels using custom shortName or clean word-boundary truncation', () => {
    expect(getShortLabel({ name: 'Very Long Name', shortName: 'Custom' })).toBe('Custom');
    expect(getShortLabel({ name: 'The Plaza Hall', shortName: '' }, 14)).toBe('Plaza Hall');
    expect(getShortLabel({ name: 'Interstellar Ship Registry Service', shortName: '' }, 14)).toBe(
      'Interstellar…'
    );
  });

  it('classifies artery passage modes (open, atrium, bridge underpass, building tunnel) with O(1) WeakMap cache', () => {
    const building = makeLoc({
      id: 'b1',
      sectorStart: 5,
      sectorEnd: 5,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1,
      deckEnd: 1,
      layer: 'structure',
    });
    const bridge = makeLoc({
      id: 'br1',
      sectorStart: 6,
      sectorEnd: 6,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1,
      deckEnd: 1,
      layer: 'bridge',
    });
    const atrium = makeLoc({
      id: 'at1',
      sectorStart: 7,
      sectorEnd: 7,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1,
      deckEnd: 1,
      type: 'open_area',
      layer: 'atrium',
    });

    const locs = [building, bridge, atrium];
    expect(getArteryPassageMode(locs, 5, 'C', 1).mode).toBe('tunnel');
    expect(getArteryPassageMode(locs, 6, 'C', 1).mode).toBe('underpass');
    expect(getArteryPassageMode(locs, 7, 'C', 1).mode).toBe('open');
    expect(getArteryPassageMode(locs, 8, 'C', 1).mode).toBe('open');

    // New array snapshot invalidates WeakMap automatically
    const updatedLocs = [bridge, atrium];
    expect(getArteryPassageMode(updatedLocs, 5, 'C', 1).mode).toBe('open');
  });

  it('detects solid structure overlaps while allowing arteries and markers to coexist', () => {
    const a = makeLoc({ id: 'a', name: 'A', sectorStart: 3, sectorEnd: 4, laneStart: 'B', laneEnd: 'B' });
    const b = makeLoc({ id: 'b', name: 'B', sectorStart: 4, sectorEnd: 5, laneStart: 'B', laneEnd: 'B' });
    const artery = makeLoc({
      id: 'art',
      name: 'Blvd',
      sectorStart: 1,
      sectorEnd: 48,
      laneStart: 'B',
      laneEnd: 'B',
      type: 'walkway',
      layer: 'artery',
    });
    const marker = makeLoc({
      id: 'm1',
      name: 'Stall',
      sectorStart: 3,
      sectorEnd: 3,
      laneStart: 'B',
      laneEnd: 'B',
      type: 'marker',
      layer: 'marker',
    });

    const warnings = detectOverlaps([a, b, artery, marker]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].locationIds).toEqual(['a', 'b']);
  });

  it('allows intersecting open spaces (atriums/hallways) and bridges crossing open spaces or walkways without overlap errors', () => {
    const diploHall = makeLoc({
      id: 'diplo-hall',
      name: "Diplomats' Hallway",
      type: 'open_area',
      layer: 'atrium',
      sectorStart: 8,
      sectorEnd: 11,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1,
      deckEnd: 4,
    });
    const crossHall = makeLoc({
      id: 'cross-hall',
      name: 'Cross-Hallway',
      type: 'open_area',
      layer: 'atrium',
      sectorStart: 8,
      sectorEnd: 8,
      laneStart: 'A',
      laneEnd: 'F',
      deckStart: 1,
      deckEnd: 2,
    });
    const bridge11 = makeLoc({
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
    const solidEncroaching = makeLoc({
      id: 'solid-hit',
      name: 'Solid Block',
      type: 'building',
      layer: 'structure',
      sectorStart: 9,
      sectorEnd: 9,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 1,
      deckEnd: 1,
    });

    // Intersecting open halls + bridge crossing atrium -> zero warnings
    expect(detectOverlaps([diploHall, crossHall, bridge11])).toEqual([]);

    // Solid building encroaching into an atrium -> still flagged as error
    const withSolid = detectOverlaps([diploHall, solidEncroaching]);
    expect(withSolid).toHaveLength(1);
    expect(withSolid[0].locationIds).toEqual(['diplo-hall', 'solid-hit']);
  });

  it('enforces artery passage precedence: solid tunnel > bridge underpass > open space regardless of array order', () => {
    const atrium = makeLoc({
      id: 'atr',
      type: 'open_area',
      layer: 'atrium',
      sectorStart: 11,
      sectorEnd: 11,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 3,
      deckEnd: 3,
    });
    const bridge = makeLoc({
      id: 'br',
      type: 'walkway',
      layer: 'bridge',
      sectorStart: 11,
      sectorEnd: 11,
      laneStart: 'C',
      laneEnd: 'C',
      deckStart: 3,
      deckEnd: 3,
    });

    // Bridge over atrium must resolve to 'underpass' in either order
    expect(getArteryPassageMode([atrium, bridge], 11, 'C', 3).mode).toBe('underpass');
    expect(getArteryPassageMode([bridge, atrium], 11, 'C', 3).mode).toBe('underpass');
  });

  it('classifies getIntersectingArteries and formats coordinate summaries cleanly', () => {
    const blvd = makeLoc({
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
    const solid = makeLoc({
      id: 'solid-c',
      sectorStart: 10,
      sectorEnd: 11,
      laneStart: 'C',
      laneEnd: 'D',
      deckStart: 1,
      deckEnd: 2,
      layer: 'structure',
    });
    const bridge = makeLoc({
      id: 'br-c',
      sectorStart: 12,
      sectorEnd: 12,
      laneStart: 'B',
      laneEnd: 'D',
      deckStart: 1,
      deckEnd: 1,
      layer: 'bridge',
    });
    const plaza = makeLoc({
      id: 'plaza-c',
      type: 'open_area',
      layer: 'atrium',
      sectorStart: 1,
      sectorEnd: 2,
      laneStart: 'C',
      laneEnd: 'D',
      deckStart: 1,
      deckEnd: 4,
    });
    const dockA = makeLoc({
      id: 'dock-a',
      zone: 'transfer_ring',
      sectorStart: null,
      sectorEnd: null,
      laneStart: 'A',
      laneEnd: 'A',
      deckStart: null,
      deckEnd: null,
      type: 'dock',
    });

    const all = [blvd, solid, bridge, plaza, dockA];
    expect(getIntersectingArteries(solid, all)).toEqual([{ artery: blvd, mode: 'tunnel' }]);
    expect(getIntersectingArteries(bridge, all)).toEqual([{ artery: blvd, mode: 'underpass' }]);
    expect(getIntersectingArteries(plaza, all)).toEqual([{ artery: blvd, mode: 'open' }]);
    expect(getIntersectingArteries(blvd, all)).toEqual([]);

    expect(formatCoordSummary(blvd)).toBe('S01–48 · LC · D1');
    expect(formatCoordSummary(solid)).toBe('S10–11 · LC–D · D1–D2');
    expect(formatCoordSummary(dockA)).toBe('transfer ring Spoke A');

    expect(clampSector(-5)).toBe(1);
    expect(clampSector(99)).toBe(48);
    expect(locationCoversDeck(solid, 2)).toBe(true);
    expect(locationCoversDeck(solid, 3)).toBe(false);
    expect(locationCoversDeck(solid, 'all')).toBe(true);
    expect(locationCoversSector(solid, 11)).toBe(true);
    expect(locationCoversSector(solid, 12)).toBe(false);
    expect(isOpenSpace(plaza)).toBe(true);
    expect(isOpenSpace(solid)).toBe(false);
    expect(isWalkwayCorridor(blvd)).toBe(true);
  });
});
