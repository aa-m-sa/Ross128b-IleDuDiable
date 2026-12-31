import {
  DECKS,
  LANES,
  SECTORS_COUNT,
  STATION_SPECS,
  type Deck,
  type LocationType,
  type StationLocation,
} from '../types/station';
import { expandDecks, expandLanes, expandSectors } from './geometry';

export interface StationMetrics {
  totalCells: number;
  occupiedCells: number;
  emptyCells: number;
  occupancyPct: number;
  deckOccupancy: Record<Deck, number>;
  cellsByType: Array<{ type: LocationType; cells: number; areaSqM: number }>;
  permanentCells: number;
  permanentPopLow: number;
  permanentPopHigh: number;
  permanentPopMid: number;
  transientCells: number;
  transientPopLow: number;
  transientPopHigh: number;
  transientPopMid: number;
}

const CELL_AREA_SQM = STATION_SPECS.sectorArcM * STATION_SPECS.laneWidthM;
const TOTAL_CELLS = SECTORS_COUNT * LANES.length * DECKS.length;

/**
 * Computes live station occupancy, gross floor area by type, and heuristic
 * permanent/transient capacity directly from the current CSV locations.
 */
export function computeStationMetrics(locations: StationLocation[]): StationMetrics {
  const occupied = new Set<string>();
  const deckOccupancy: Record<Deck, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const typeCounts = new Map<LocationType, number>();

  let permanentCells = 0;
  let permLo = 0;
  let permHi = 0;
  let transientCells = 0;
  let transLo = 0;
  let transHi = 0;
  let hasNonMansionEmbassies = false;

  for (const loc of locations) {
    if (loc.zone !== 'ring' || loc.layer === 'artery' || loc.layer === 'marker' || loc.type === 'marker') {
      continue;
    }
    const secs = expandSectors(loc.sectorStart, loc.sectorEnd);
    const lanes = expandLanes(loc.laneStart, loc.laneEnd);
    const decks = expandDecks(loc.deckStart, loc.deckEnd);
    const nCells = secs.length * lanes.length * decks.length;
    if (nCells === 0) continue;

    typeCounts.set(loc.type, (typeCounts.get(loc.type) ?? 0) + nCells);
    for (const s of secs) {
      for (const l of lanes) {
        for (const d of decks) {
          const k = `${s}:${l}:${d}`;
          if (!occupied.has(k)) {
            occupied.add(k);
            deckOccupancy[d] += 1;
          }
        }
      }
    }

    const area = nCells * CELL_AREA_SQM;
    const nm = loc.name.toLowerCase();

    if (loc.type === 'diplomatic' && !nm.includes('mansion')) {
      hasNonMansionEmbassies = true;
    }

    if (loc.type === 'residential' || (loc.type === 'diplomatic' && nm.includes('mansion'))) {
      permanentCells += nCells;
      let m2Lo = 7;
      let m2Hi = 10;
      if (nm.includes('mansion') || nm.includes('house')) {
        m2Lo = 150;
        m2Hi = 300;
      } else if ((nm.includes('lux') && !nm.includes('mid-lux')) || nm.includes('high civil')) {
        m2Lo = 40;
        m2Hi = 70;
      } else if (
        nm.includes('mid-lux') ||
        nm.includes('detach') ||
        nm.includes('staff') ||
        nm.includes('hydroponics')
      ) {
        m2Lo = 20;
        m2Hi = 32;
      } else if (nm.includes('cancriform')) {
        m2Lo = 12;
        m2Hi = 20;
      } else if (
        nm.includes('mid') ||
        nm.includes('clerks') ||
        nm.includes('d4 apart') ||
        nm.includes('temporary') ||
        nm.includes('academy') ||
        nm.includes('upper enclave') ||
        nm.includes('stellar workers') ||
        nm.includes('new boomside') ||
        nm.includes('s41-d3-4')
      ) {
        m2Lo = 12;
        m2Hi = 18;
      }
      permLo += Math.round(area / m2Hi);
      permHi += Math.round(area / m2Lo);
    } else if (loc.type === 'hospitality') {
      transientCells += nCells;
      let m2Lo = 8;
      let m2Hi = 14;
      if (nm.includes('grand') || nm.includes('diplomat') || nm.includes('hotel 5')) {
        m2Lo = 22;
        m2Hi = 35;
      } else if (nm.includes('exchange')) {
        m2Lo = 14;
        m2Hi = 20;
      } else if (nm.includes('pod') || nm.includes('capsule')) {
        m2Lo = 4;
        m2Hi = 7;
      } else if (nm.includes('staging') || nm.includes('bunkhouse')) {
        m2Lo = 5;
        m2Hi = 9;
      }
      transLo += Math.round(area / m2Hi);
      transHi += Math.round(area / m2Lo);
    }
  }

  if (hasNonMansionEmbassies) {
    permLo += 150;
    permHi += 300;
  }

  const cellsByType = Array.from(typeCounts.entries())
    .map(([type, cells]) => ({
      type,
      cells,
      areaSqM: Math.round(cells * CELL_AREA_SQM),
    }))
    .sort((a, b) => b.cells - a.cells);

  return {
    totalCells: TOTAL_CELLS,
    occupiedCells: occupied.size,
    emptyCells: TOTAL_CELLS - occupied.size,
    occupancyPct: (100 * occupied.size) / TOTAL_CELLS,
    deckOccupancy,
    cellsByType,
    permanentCells,
    permanentPopLow: permLo,
    permanentPopHigh: permHi,
    permanentPopMid: Math.round((permLo + permHi) / 2),
    transientCells,
    transientPopLow: transLo,
    transientPopHigh: transHi,
    transientPopMid: Math.round((transLo + transHi) / 2),
  };
}
