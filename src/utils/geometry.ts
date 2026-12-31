import {
  DECKS,
  LANES,
  SECTORS_COUNT,
  STATION_SPECS,
  type Deck,
  type Lane,
  type OverlapWarning,
  type StationLocation,
} from '../types/station';

/**
 * Expands a sector range (1..48), supporting wrap-around (e.g. 47 -> 2 => [47, 48, 1, 2]).
 */
export function expandSectors(start: number | null, end: number | null): number[] {
  if (start == null) return [];
  const s = clampSector(start);
  const e = clampSector(end ?? start);
  const out: number[] = [];
  let cur = s;
  for (let i = 0; i < SECTORS_COUNT; i++) {
    out.push(cur);
    if (cur === e) break;
    cur = cur === SECTORS_COUNT ? 1 : cur + 1;
  }
  return out;
}

/**
 * Splits a sector range into 1 or 2 contiguous non-wrapping [start, end] segments for 2D rendering.
 */
export function getSectorSegments(
  start: number | null,
  end: number | null
): Array<[number, number]> {
  if (start == null) return [];
  const s = clampSector(start);
  const e = clampSector(end ?? start);
  if (s <= e) return [[s, e]];
  return [
    [s, SECTORS_COUNT],
    [1, e],
  ];
}

export function clampSector(n: number): number {
  const v = Math.round(n);
  if (v < 1) return 1;
  if (v > SECTORS_COUNT) return SECTORS_COUNT;
  return v;
}

export function laneIndex(lane: string | null): number {
  if (!lane) return -1;
  return LANES.indexOf(lane.toUpperCase() as Lane);
}

export function expandLanes(start: string | null, end: string | null): Lane[] {
  const si = laneIndex(start);
  if (si < 0) return [];
  const ei = end ? laneIndex(end) : si;
  const lo = Math.min(si, ei < 0 ? si : ei);
  const hi = Math.max(si, ei < 0 ? si : ei);
  return LANES.slice(lo, hi + 1);
}

export function expandDecks(start: Deck | null, end: Deck | null): Deck[] {
  if (start == null) return [];
  const e = end ?? start;
  const lo = Math.min(start, e);
  const hi = Math.max(start, e);
  return DECKS.filter((d) => d >= lo && d <= hi);
}

export function isRingWide(loc: StationLocation): boolean {
  return loc.zone === 'ring' && loc.sectorStart === 1 && loc.sectorEnd === SECTORS_COUNT;
}

/**
 * True when a ring artery runs transversely across lanes (Stellar <-> Boom)
 * rather than circumferentially along sectors.
 */
export function isTransverseArtery(loc: StationLocation): boolean {
  if (loc.zone !== 'ring' || loc.layer !== 'artery') return false;
  const laneCount = expandLanes(loc.laneStart, loc.laneEnd).length;
  const sectorCount = expandSectors(loc.sectorStart, loc.sectorEnd).length;
  return laneCount > 1 && laneCount > sectorCount;
}

export function locationCoversDeck(loc: StationLocation, deck: Deck | 'all'): boolean {
  if (loc.zone !== 'ring') return false;
  if (deck === 'all') return true;
  if (loc.deckStart == null) return false;
  const hi = loc.deckEnd ?? loc.deckStart;
  return deck >= Math.min(loc.deckStart, hi) && deck <= Math.max(loc.deckStart, hi);
}

export function locationCoversSector(loc: StationLocation, sector: number): boolean {
  if (loc.zone !== 'ring') return false;
  return expandSectors(loc.sectorStart, loc.sectorEnd).includes(sector);
}

/**
 * Total floor area in m² across all spanned decks, lanes, and sectors.
 */
export function computeFloorAreaSqM(loc: StationLocation): number {
  if (loc.zone !== 'ring' || loc.type === 'marker' || loc.layer === 'marker') return 0;
  const sectors = expandSectors(loc.sectorStart, loc.sectorEnd).length;
  const lanes = expandLanes(loc.laneStart, loc.laneEnd).length;
  const decks = expandDecks(loc.deckStart, loc.deckEnd).length;
  return sectors * STATION_SPECS.sectorArcM * lanes * STATION_SPECS.laneWidthM * decks;
}

/**
 * Returns the user-defined shortName if set, otherwise an automatically
 * shortened version of the location's full name (suitable for callout balloons).
 */
export function getShortLabel(loc: Pick<StationLocation, 'name' | 'shortName'>, maxLen = 14): string {
  const custom = loc.shortName?.trim();
  if (custom) return custom;

  const cleaned = loc.name.trim().replace(/^the\s+/i, '');
  if (cleaned.length <= maxLen) return cleaned;

  // Prefer truncating cleanly at a word boundary if it keeps at least half the budget
  const slice = cleaned.slice(0, maxLen - 1);
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.5)) {
    return `${slice.slice(0, lastSpace)}…`;
  }
  return `${slice.trimEnd()}…`;
}

export function formatCoordSummary(loc: StationLocation): string {
  if (loc.zone !== 'ring') {
    const spoke = loc.laneStart ? `Spoke ${loc.laneStart}` : '';
    return `${loc.zone.replace('_', ' ')} ${spoke}`.trim();
  }
  const sec =
    loc.sectorStart === 1 && loc.sectorEnd === SECTORS_COUNT
      ? 'S01–48'
      : loc.sectorStart === loc.sectorEnd || loc.sectorEnd == null
        ? `S${String(loc.sectorStart ?? 1).padStart(2, '0')}`
        : `S${String(loc.sectorStart).padStart(2, '0')}–${String(loc.sectorEnd).padStart(2, '0')}`;
  const lane =
    loc.laneStart === loc.laneEnd || !loc.laneEnd
      ? `L${loc.laneStart ?? '?'}`
      : `L${loc.laneStart}–${loc.laneEnd}`;
  const deck =
    loc.deckStart === loc.deckEnd || loc.deckEnd == null
      ? `D${loc.deckStart ?? '?'}`
      : `D${loc.deckStart}–D${loc.deckEnd}`;
  return `${sec} · ${lane} · ${deck}`;
}

/**
 * True when a location represents an open navigable volume (atrium, plaza, hallway, or park)
 * regardless of whether its CSV layer is 'atrium' or 'structure'.
 */
export function isOpenSpace(loc: StationLocation): boolean {
  return loc.layer === 'atrium' || loc.type === 'open_area';
}

/**
 * True when a location is a pedestrian walkway corridor on any layer
 * (ring-wide artery, skybridge walkway, or enclosed walkway structure).
 */
export function isWalkwayCorridor(loc: StationLocation): boolean {
  return loc.type === 'walkway';
}

export type ArteryPassageMode = 'open' | 'tunnel' | 'underpass';

// WeakMap caches a per-array O(1) cell-occupancy index for each immutable `locations` snapshot
const passageIndexCache = new WeakMap<StationLocation[], Map<string, StationLocation>>();

function passagePriority(loc: StationLocation): number {
  if (loc.layer === 'structure' && !isOpenSpace(loc)) return 3; // solid tunnel
  if (loc.layer === 'bridge') return 2; // underpass
  return 1; // open space / atrium
}

function getPassageIndex(locations: StationLocation[]): Map<string, StationLocation> {
  const cached = passageIndexCache.get(locations);
  if (cached) return cached;

  const map = new Map<string, StationLocation>();
  for (const loc of locations) {
    if (
      loc.zone !== 'ring' ||
      loc.layer === 'artery' ||
      loc.layer === 'marker' ||
      loc.type === 'marker'
    ) {
      continue;
    }
    const prio = passagePriority(loc);
    const secs = expandSectors(loc.sectorStart, loc.sectorEnd);
    const lanes = expandLanes(loc.laneStart, loc.laneEnd);
    const decks = expandDecks(loc.deckStart, loc.deckEnd);
    for (const s of secs) {
      for (const l of lanes) {
        for (const d of decks) {
          const key = `${s}:${l}:${d}`;
          const existing = map.get(key);
          // Enforce precedence: solid structure (tunnel) > bridge (underpass) > open space (open)
          if (!existing || prio > passagePriority(existing)) {
            map.set(key, loc);
          }
        }
      }
    }
  }
  passageIndexCache.set(locations, map);
  return map;
}

/**
 * Determines how an artery passes through a given (sector, lane, deck) cell
 * based on the host structure occupying that cell (O(1) via WeakMap cache):
 *  - Empty / atrium / open_area -> 'open' (open sidewalk / open track)
 *  - bridge                     -> 'underpass' (building spans above artery)
 *  - structure (building, etc.) -> 'tunnel' (enclosed bore through building)
 */
export function getArteryPassageMode(
  locations: StationLocation[],
  sector: number,
  lane: Lane,
  deck: Deck
): { mode: ArteryPassageMode; host: StationLocation | null } {
  const host = getPassageIndex(locations).get(`${sector}:${lane}:${deck}`) ?? null;

  if (!host) {
    return { mode: 'open', host: null };
  }
  if (host.layer === 'bridge') {
    return { mode: 'underpass', host };
  }
  if (isOpenSpace(host)) {
    return { mode: 'open', host };
  }
  return { mode: 'tunnel', host };
}

/**
 * Returns all ring arteries intersecting a given structure/bridge/atrium location,
 * along with whether the artery runs as an enclosed tunnel, underpass, or open-air.
 */
export function getIntersectingArteries(
  loc: StationLocation,
  locations: StationLocation[]
): Array<{ artery: StationLocation; mode: ArteryPassageMode }> {
  if (loc.zone !== 'ring' || loc.layer === 'artery' || loc.layer === 'marker' || loc.type === 'marker') {
    return [];
  }
  const locSecs = new Set(expandSectors(loc.sectorStart, loc.sectorEnd));
  const locLanes = new Set(expandLanes(loc.laneStart, loc.laneEnd));
  const locDecks = new Set(expandDecks(loc.deckStart, loc.deckEnd));

  const mode: ArteryPassageMode =
    loc.layer === 'atrium' || loc.type === 'open_area'
      ? 'open'
      : loc.layer === 'bridge'
        ? 'underpass'
        : 'tunnel';

  const result: Array<{ artery: StationLocation; mode: ArteryPassageMode }> = [];
  for (const art of locations) {
    if (art.zone !== 'ring' || art.layer !== 'artery') continue;
    const secs = expandSectors(art.sectorStart, art.sectorEnd);
    const lanes = expandLanes(art.laneStart, art.laneEnd);
    const decks = expandDecks(art.deckStart, art.deckEnd);
    const hits =
      secs.some((s) => locSecs.has(s)) &&
      lanes.some((l) => locLanes.has(l)) &&
      decks.some((d) => locDecks.has(d));
    if (hits) result.push({ artery: art, mode });
  }
  return result;
}

/**
 * Checks for 3D cell collisions among solid ring structures.
 * Arteries and markers coexist cleanly with structures (arteries automatically
 * become tunnels or underpasses depending on the host cell).
 */
export function detectOverlaps(locations: StationLocation[]): OverlapWarning[] {
  const cellMap = new Map<string, StationLocation[]>();
  const ringLocs = locations.filter(
    (l) =>
      l.zone === 'ring' &&
      l.layer !== 'artery' &&
      l.layer !== 'marker' &&
      l.type !== 'marker'
  );

  for (const loc of ringLocs) {
    const sectors = expandSectors(loc.sectorStart, loc.sectorEnd);
    const lanes = expandLanes(loc.laneStart, loc.laneEnd);
    const decks = expandDecks(loc.deckStart, loc.deckEnd);
    for (const s of sectors) {
      for (const l of lanes) {
        for (const d of decks) {
          const key = `${s}:${l}:${d}`;
          const list = cellMap.get(key);
          if (list) list.push(loc);
          else cellMap.set(key, [loc]);
        }
      }
    }
  }

  const pairSeen = new Set<string>();
  const warnings: OverlapWarning[] = [];

  for (const occupants of cellMap.values()) {
    if (occupants.length < 2) continue;
    for (let i = 0; i < occupants.length; i++) {
      for (let j = i + 1; j < occupants.length; j++) {
        const a = occupants[i];
        const b = occupants[j];

        // Open spaces (atriums, plazas, hallways) merge naturally when intersecting
        if (isOpenSpace(a) && isOpenSpace(b)) continue;
        // Bridges may legitimately span across open spaces or walkways
        if (a.layer === 'bridge' && (isOpenSpace(b) || isWalkwayCorridor(b))) continue;
        if (b.layer === 'bridge' && (isOpenSpace(a) || isWalkwayCorridor(a))) continue;

        const pairKey = [a.id, b.id].sort().join('|');
        if (pairSeen.has(pairKey)) continue;
        pairSeen.add(pairKey);

        warnings.push({
          id: pairKey,
          severity: 'error',
          locationIds: [a.id, b.id],
          message: `Overlap between "${a.name}" and "${b.name}".`,
        });
      }
    }
  }

  return warnings;
}
