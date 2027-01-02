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

  it('applies distinct residential density tiers and adds the non-mansion embassy staff bonus once', () => {
    const singleCell = (id: string, name: string, type: StationLocation['type'] = 'residential') =>
      makeLoc({ id, name, type, sectorStart: 1, sectorEnd: 1, laneStart: 'A', laneEnd: 'A', deckStart: 1, deckEnd: 1 });

    const mansion = computeStationMetrics([singleCell('m1', 'Princely Mansion', 'diplomatic')]);
    const lux = computeStationMetrics([singleCell('r1', 'S01A Lux Apartments')]);
    const midLux = computeStationMetrics([singleCell('r2', 'Mid-Lux Suites')]);
    const mid = computeStationMetrics([singleCell('r3', 'Mid Clerks Quarters')]);
    const low = computeStationMetrics([singleCell('r4', 'Bunk Apartments')]);

    // Strictly increasing headcount density from mansion -> lux -> mid-lux -> mid -> low-class
    expect(mansion.permanentPopMid).toBeLessThan(lux.permanentPopMid);
    expect(lux.permanentPopMid).toBeLessThan(midLux.permanentPopMid);
    expect(midLux.permanentPopMid).toBeLessThan(mid.permanentPopMid);
    expect(mid.permanentPopMid).toBeLessThan(low.permanentPopMid);

    // Non-mansion embassies add the flat +150..+300 permanent resident staff allowance once
    const withOneEmbassy = computeStationMetrics([
      singleCell('e1', 'Cosmic China Embassy', 'diplomatic'),
    ]);
    const withTwoEmbassies = computeStationMetrics([
      singleCell('e1', 'Cosmic China Embassy', 'diplomatic'),
      makeLoc({ id: 'e2', name: 'Eridani Consulate', type: 'diplomatic', sectorStart: 2, sectorEnd: 2 }),
    ]);
    expect(withOneEmbassy.permanentPopLow).toBe(150);
    expect(withOneEmbassy.permanentPopHigh).toBe(300);
    expect(withTwoEmbassies.permanentPopLow).toBe(150);
    expect(withTwoEmbassies.permanentPopHigh).toBe(300);
  });

  it('applies distinct hospitality density tiers and deduplicates overlapping open-space cells', () => {
    const cell = (id: string, name: string) =>
      makeLoc({ id, name, type: 'hospitality', sectorStart: 1, sectorEnd: 1, laneStart: 'A', laneEnd: 'A', deckStart: 1, deckEnd: 1 });

    const grand = computeStationMetrics([cell('h1', 'Grand Hotel')]);
    const exchange = computeStationMetrics([cell('h2', 'Exchange Inn')]);
    const std = computeStationMetrics([cell('h3', 'Transit Motel')]);
    const staging = computeStationMetrics([cell('h4', 'Colonist Staging Bunkhouse')]);
    const pod = computeStationMetrics([cell('h5', 'Capsule Pod Hotel')]);

    expect(grand.transientPopMid).toBeLessThan(exchange.transientPopMid);
    expect(exchange.transientPopMid).toBeLessThan(std.transientPopMid);
    expect(std.transientPopMid).toBeLessThan(staging.transientPopMid);
    expect(staging.transientPopMid).toBeLessThan(pod.transientPopMid);

    // Intersecting open spaces occupying the same cell must only count once in occupiedCells
    const hallA = makeLoc({ id: 'ha', type: 'open_area', layer: 'atrium', sectorStart: 8, sectorEnd: 9, laneStart: 'C', laneEnd: 'C' });
    const hallB = makeLoc({ id: 'hb', type: 'open_area', layer: 'atrium', sectorStart: 8, sectorEnd: 8, laneStart: 'B', laneEnd: 'D' });
    const overlapMetrics = computeStationMetrics([hallA, hallB]);
    // 2 cells in hallA + 3 cells in hallB - 1 shared cell (S08:C:D1) = 4 unique occupied cells
    expect(overlapMetrics.occupiedCells).toBe(4);
    expect(overlapMetrics.deckOccupancy[1]).toBe(4);
  });
});
