import { describe, expect, it } from 'vitest';
import { computeStationMetrics } from './stationMetrics';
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
    name: 'Test',
    shortName: '',
    type: 'building',
    layer: 'structure',
    notes: '',
    ...overrides,
  };
}

describe('computeStationMetrics', () => {
  it('computes ring occupancy, deck counts, and population estimates while ignoring arteries and markers', () => {
    const locs: StationLocation[] = [
      makeLoc({
        id: 'blvd',
        type: 'walkway',
        layer: 'artery',
        sectorStart: 1,
        sectorEnd: 48,
        laneStart: 'C',
        laneEnd: 'C',
        deckStart: 1,
        deckEnd: 1,
      }),
      makeLoc({
        id: 'poi',
        type: 'marker',
        layer: 'marker',
        sectorStart: 1,
        sectorEnd: 1,
        laneStart: 'E',
        laneEnd: 'E',
        deckStart: 1,
        deckEnd: 1,
      }),
      makeLoc({
        id: 'apt',
        name: 'S01A Lux Apartments',
        type: 'residential',
        sectorStart: 1,
        sectorEnd: 2,
        laneStart: 'A',
        laneEnd: 'A',
        deckStart: 3,
        deckEnd: 4,
      }),
      makeLoc({
        id: 'hotel',
        name: 'Grand Hotel 47',
        type: 'hospitality',
        sectorStart: 47,
        sectorEnd: 48,
        laneStart: 'C',
        laneEnd: 'D',
        deckStart: 3,
        deckEnd: 3,
      }),
    ];

    const m = computeStationMetrics(locs);
    expect(m.totalCells).toBe(48 * 6 * 4);
    expect(m.occupiedCells).toBe(8); // 4 residential cells + 4 hotel cells
    expect(m.deckOccupancy).toEqual({ 1: 0, 2: 0, 3: 6, 4: 2 });
    expect(m.permanentCells).toBe(4);
    expect(m.permanentPopLow).toBeGreaterThan(0);
    expect(m.permanentPopHigh).toBeGreaterThan(m.permanentPopLow);
    expect(m.transientCells).toBe(4);
    expect(m.transientPopMid).toBeGreaterThan(0);
  });
});
