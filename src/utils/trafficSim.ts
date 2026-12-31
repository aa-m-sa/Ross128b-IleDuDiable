import {
  LANES,
  SECTORS_COUNT,
  SPOKES,
  type Deck,
  type LocationType,
  type StationLocation,
} from '../types/station';
import { SPOKE_D4_HUB_SECTORS, type WalkingConnection } from './connections';
import {
  expandDecks,
  expandLanes,
  expandSectors,
  isOpenSpace,
  isWalkwayCorridor,
  laneIndex,
} from './geometry';

export interface SimPoint {
  sector: number; // 1..48 (continuous float, wraps 48 -> 1)
  lane: number; // 0..5 (continuous float)
  deck: number; // 1..4 (continuous float for vertical lifts)
  deckFrac: number; // 0..1 vertical height inside deck
}

export interface WalkEdge {
  from: SimPoint;
  to: SimPoint;
  fromKey: string;
  toKey: string;
  length: number; // approximate meters for realistic speed scaling
  isLift?: boolean;
  isInterior?: boolean;
  weight: number;
}

export type PedestrianArchetype = 'worker' | 'clerk' | 'transient' | 'cancri';

export interface PedestrianAgent {
  edgeIdx: number;
  t: number; // 0..1 along edge
  dir: 1 | -1;
  speed: number; // m/s
  lateralOffset: number; // small lane offset so two-way pedestrians don't overlap
  dwell: number; // remaining pause seconds
  isInterior: boolean;
  archetype: PedestrianArchetype;
  goingToWork: boolean;
  route: number[]; // precomputed edge indices to current O-D destination
}

export type TramKind = 'passenger' | 'cargo' | 'secondary';

export interface TramAgent {
  sector: number; // 1..48 float
  dir: 1 | -1;
  deck: Deck;
  lane: number; // 0..5 (3 = Lane D for main tram, 2 = Lane C for D4 secondary tram)
  laneOffset: number; // parallel track offset inside lane
  speed: number; // sectors per second
  dwell: number; // seconds paused at stop
  lastHubSector: number;
  kind: TramKind;
  minSector?: number; // shuttle bounds for non-ring-wide lines (e.g. Secondary Tram S25..S36)
  maxSector?: number;
  stops: number[];
}

export interface SpokeElevatorAgent {
  spokeAngleDeg: number;
  /** Normalized radial position: 0 = Transfer Ring Dock, 0.72 = D4 (C/D), 0.86 = D3, 1.0 = D1 */
  radialT: number;
  targetT: number;
  stopIdx: number;
  stops: number[];
  dir: 1 | -1;
  dwell: number;
  sideOffset: number; // parallel shaft offset inside spoke
}

const SPOKE_HUB_SECTORS = SPOKES.map((sp) => sp.retrogradeSector); // [48, 12, 24, 36]
const ELEVATOR_STOPS_AB = [0.0, 0.84, 1.0]; // Transfer Ring -> D3 -> D1
const ELEVATOR_STOPS_CD = [0.0, 0.72, 0.86, 1.0]; // Transfer Ring -> D4 -> D3 -> D1

const PASSENGER_TRAM_STOPS = [1, 12, 18, 24, 30, 36, 42, 48];
const CARGO_TRAM_STOPS = [20, 24, 34, 36, 38];
const SECONDARY_TRAM_STOPS = [25, 31, 36];

const PUBLIC_EXTERIOR_DIRECT_TYPES = new Set<LocationType>([
  'commercial',
  'hospitality',
  'building',
  'education',
  'athletics',
]);

function wrapSectorFloat(s: number): number {
  const m = ((s - 1) % SECTORS_COUNT + SECTORS_COUNT) % SECTORS_COUNT;
  return m + 1;
}

function shortestSectorDelta(a: number, b: number): number {
  let d = b - a;
  if (d > SECTORS_COUNT / 2) d -= SECTORS_COUNT;
  if (d < -SECTORS_COUNT / 2) d += SECTORS_COUNT;
  return d;
}

function approxEdgeMeters(a: SimPoint, b: SimPoint): number {
  const ds = Math.abs(shortestSectorDelta(a.sector, b.sector)) * 29.3;
  const dl = Math.abs(a.lane - b.lane) * 12.3;
  const dd = Math.abs(a.deck + a.deckFrac - (b.deck + b.deckFrac)) * 4.5;
  return Math.max(2, Math.hypot(ds, dl, dd));
}

function nodeKey(p: SimPoint): string {
  return `${Math.round(p.sector * 4)}:${Math.round(p.lane * 4)}:${Math.round((p.deck + p.deckFrac) * 4)}`;
}

export class StationTrafficSim {
  public edges: WalkEdge[] = [];
  private exteriorEdgeCount = 0;
  private adj = new Map<string, number[]>();
  private nodePos = new Map<string, SimPoint>();
  private routeCache = new Map<string, number[]>();
  private homeNodes: Record<PedestrianArchetype, string[]> = {
    worker: [],
    clerk: [],
    transient: [],
    cancri: [],
  };
  private workNodes: Record<PedestrianArchetype, string[]> = {
    worker: [],
    clerk: [],
    transient: [],
    cancri: [],
  };
  public pedestrians: PedestrianAgent[] = [];
  public trams: TramAgent[] = [];
  public spokeElevators: SpokeElevatorAgent[] = [];

  constructor(
    locations: StationLocation[],
    connections: WalkingConnection[],
    selectedLocationId: string | null,
    pedestrianCount = 240
  ) {
    this.buildTrams(locations);
    this.buildSpokeElevators();
    this.buildWalkGraph(locations, connections, selectedLocationId);
    this.indexArchetypePools(locations);
    this.spawnPedestrians(pedestrianCount);
  }

  private buildTrams(locations: StationLocation[]) {
    this.trams = [];

    // 6 two-car D1 passenger trams: 3 prograde (+1), 3 retrograde (-1) stopping at hubs & mid-quadrant stops
    const passengerStarts = [2, 18, 34, 8, 24, 40];
    for (let i = 0; i < passengerStarts.length; i++) {
      this.trams.push({
        sector: passengerStarts[i],
        dir: i < 3 ? 1 : -1,
        deck: 1,
        lane: 3, // Lane D
        laneOffset: i < 3 ? -0.18 : 0.18,
        speed: 0.72,
        dwell: 0,
        lastHubSector: -1,
        kind: 'passenger',
        stops: PASSENGER_TRAM_STOPS,
      });
    }

    // 1 slower D1 cargo/service tram serving Tram Service Depot (S20), Spoke C (S24), Cargo St 34/38, Spoke D (S36)
    this.trams.push({
      sector: 34,
      dir: 1,
      deck: 1,
      lane: 3,
      laneOffset: -0.22,
      speed: 0.48,
      dwell: 1.0,
      lastHubSector: -1,
      kind: 'cargo',
      stops: CARGO_TRAM_STOPS,
    });

    // Secondary Tram (D4, Lane C, S25..S36) — spawn 2 shuttle cars if present on the map
    const secTram = locations.find(
      (l) =>
        l.zone === 'ring' &&
        l.type === 'tramway' &&
        l.deckStart === 4 &&
        l.sectorStart != null &&
        l.sectorEnd != null
    );
    if (secTram && secTram.sectorStart != null && secTram.sectorEnd != null) {
      const sLo = Math.min(secTram.sectorStart, secTram.sectorEnd);
      const sHi = Math.max(secTram.sectorStart, secTram.sectorEnd);
      const laneIdx = Math.max(0, laneIndex(secTram.laneStart));
      this.trams.push(
        {
          sector: sLo + 1,
          dir: 1,
          deck: 4,
          lane: laneIdx,
          laneOffset: -0.16,
          speed: 0.46,
          dwell: 0.5,
          lastHubSector: -1,
          kind: 'secondary',
          minSector: sLo,
          maxSector: sHi,
          stops: SECONDARY_TRAM_STOPS,
        },
        {
          sector: sHi - 1,
          dir: -1,
          deck: 4,
          lane: laneIdx,
          laneOffset: 0.16,
          speed: 0.46,
          dwell: 1.2,
          lastHubSector: -1,
          kind: 'secondary',
          minSector: sLo,
          maxSector: sHi,
          stops: SECONDARY_TRAM_STOPS,
        }
      );
    }
  }

  private buildSpokeElevators() {
    // 2 counter-moving elevator cars per spoke (A/B stop D3/D1; C/D also stop at D4)
    this.spokeElevators = [];
    for (const sp of SPOKES) {
      const hasD4 = SPOKE_D4_HUB_SECTORS.has(sp.retrogradeSector);
      const stops = hasD4 ? ELEVATOR_STOPS_CD : ELEVATOR_STOPS_AB;
      this.spokeElevators.push(
        {
          spokeAngleDeg: sp.angleDeg,
          radialT: 0.05 + (sp.angleDeg % 180) / 400,
          targetT: stops[1],
          stopIdx: 1,
          stops,
          dir: 1,
          dwell: 0.4,
          sideOffset: -0.18,
        },
        {
          spokeAngleDeg: sp.angleDeg,
          radialT: 0.95 - (sp.angleDeg % 180) / 400,
          targetT: stops[stops.length - 2],
          stopIdx: stops.length - 2,
          stops,
          dir: -1,
          dwell: 0.9,
          sideOffset: 0.18,
        }
      );
    }
  }

  private addEdge(from: SimPoint, to: SimPoint, weight = 1, isLift = false, isInterior = false) {
    const kA = nodeKey(from);
    const kB = nodeKey(to);
    if (kA === kB) return;

    const length = approxEdgeMeters(from, to);
    const idx = this.edges.length;
    this.edges.push({ from, to, fromKey: kA, toKey: kB, length, isLift, isInterior, weight });

    if (!this.nodePos.has(kA)) this.nodePos.set(kA, from);
    if (!this.nodePos.has(kB)) this.nodePos.set(kB, to);

    const listA = this.adj.get(kA);
    if (listA) listA.push(idx);
    else this.adj.set(kA, [idx]);

    const listB = this.adj.get(kB);
    if (listB) listB.push(idx);
    else this.adj.set(kB, [idx]);
  }

  private buildWalkGraph(
    locations: StationLocation[],
    connections: WalkingConnection[],
    selectedLocationId: string | null
  ) {
    const ringLocs = locations.filter((l) => l.zone === 'ring');
    const locById = new Map(ringLocs.map((l) => [l.id, l]));

    // 1. Walkways on any layer (artery boulevards, skybridge walkways, enclosed walkways)
    const walkways = ringLocs.filter((l) => isWalkwayCorridor(l));
    const walkwayCells = new Map<string, Array<{ sector: number; lane: number }>>();
    for (const w of walkways) {
      const decks = expandDecks(w.deckStart, w.deckEnd);
      const lanes = expandLanes(w.laneStart, w.laneEnd);
      const secs = expandSectors(w.sectorStart, w.sectorEnd);
      if (decks.length === 0 || lanes.length === 0 || secs.length === 0) continue;

      const ringWide = secs.length === SECTORS_COUNT;
      for (const d of decks) {
        if (secs.length > 1) {
          const midLane = laneIndex(lanes[Math.floor(lanes.length / 2)]);
          const limit = ringWide ? secs.length : secs.length - 1;
          for (let i = 0; i < limit; i++) {
            const sA = secs[i];
            const sB = secs[(i + 1) % secs.length];
            this.addEdge(
              { sector: sA, lane: midLane, deck: d, deckFrac: 0.18 },
              { sector: sB, lane: midLane, deck: d, deckFrac: 0.18 },
              2.2
            );
          }
        }
        if (lanes.length > 1) {
          const midSec = secs[Math.floor(secs.length / 2)];
          for (let i = 0; i < lanes.length - 1; i++) {
            this.addEdge(
              { sector: midSec, lane: laneIndex(lanes[i]), deck: d, deckFrac: 0.18 },
              { sector: midSec, lane: laneIndex(lanes[i + 1]), deck: d, deckFrac: 0.18 },
              1.6
            );
          }
        }
        for (const s of secs) {
          for (const ln of lanes) {
            const li = laneIndex(ln);
            const k = `${d}:${s}:${li}`;
            const list = walkwayCells.get(k);
            if (list) list.push({ sector: s, lane: li });
            else walkwayCells.set(k, [{ sector: s, lane: li }]);
          }
        }
      }
    }

    // 2. Spoke Elevator Terminals on D1 & D3 (plus D4 on Spokes C & D)
    for (const sec of SPOKE_HUB_SECTORS) {
      // D1 Albert Blvd (Lane C=2) <-> D1 Spoke Terminal & Tram Hub (Lane D=3)
      this.addEdge(
        { sector: sec, lane: 2, deck: 1, deckFrac: 0.18 },
        { sector: sec, lane: 3, deck: 1, deckFrac: 0.18 },
        2.4
      );
      // Vertical Spoke Elevator transfer shaft between D1 and D3
      this.addEdge(
        { sector: sec, lane: 2, deck: 1, deckFrac: 0.18 },
        { sector: sec, lane: 2, deck: 3, deckFrac: 0.18 },
        2.6,
        true
      );
      this.addEdge(
        { sector: sec, lane: 3, deck: 1, deckFrac: 0.18 },
        { sector: sec, lane: 2, deck: 3, deckFrac: 0.18 },
        2.0,
        true
      );

      // Spokes C (S24) and D (S36) also serve Deck 4 directly
      if (SPOKE_D4_HUB_SECTORS.has(sec)) {
        this.addEdge(
          { sector: sec, lane: 2, deck: 3, deckFrac: 0.18 },
          { sector: sec, lane: 2, deck: 4, deckFrac: 0.18 },
          2.2,
          true
        );
        this.addEdge(
          { sector: sec, lane: 2, deck: 4, deckFrac: 0.18 },
          { sector: sec, lane: 3, deck: 4, deckFrac: 0.18 },
          1.8
        );
      }
    }

    // 3. Atrium / Open Area grids + vertical stairs/lifts between decks + links to walkways/other atriums
    const atriums = ringLocs.filter((l) => isOpenSpace(l));
    const openSpaceCellMap = new Map<string, Array<{ id: string; midSec: number; midLane: number }>>();
    for (const atr of atriums) {
      const secs = expandSectors(atr.sectorStart, atr.sectorEnd);
      const lanes = expandLanes(atr.laneStart, atr.laneEnd);
      const decks = expandDecks(atr.deckStart, atr.deckEnd);
      if (secs.length === 0 || lanes.length === 0 || decks.length === 0) continue;

      const lStart = laneIndex(lanes[0]);
      const lEnd = laneIndex(lanes[lanes.length - 1]);
      const midSec = secs[Math.floor(secs.length / 2)];
      const midLane = (lStart + lEnd) / 2;

      for (const d of decks) {
        const wFactor = d === decks[0] ? 2.4 : 1.5;
        for (let i = 0; i < secs.length - 1; i++) {
          this.addEdge(
            { sector: secs[i], lane: midLane, deck: d, deckFrac: 0.18 },
            { sector: secs[i + 1], lane: midLane, deck: d, deckFrac: 0.18 },
            wFactor
          );
        }
        for (let i = 0; i < lanes.length - 1; i++) {
          this.addEdge(
            { sector: midSec, lane: laneIndex(lanes[i]), deck: d, deckFrac: 0.18 },
            { sector: midSec, lane: laneIndex(lanes[i + 1]), deck: d, deckFrac: 0.18 },
            wFactor * 0.9
          );
        }

        // Register occupied cells per deck
        for (const s of secs) {
          for (const ln of lanes) {
            const li = laneIndex(ln);
            const k = `${d}:${s}:${li}`;
            const list = openSpaceCellMap.get(k);
            if (list) list.push({ id: atr.id, midSec, midLane });
            else openSpaceCellMap.set(k, [{ id: atr.id, midSec, midLane }]);
          }
        }
      }

      // Vertical stairs / panoramic glass elevators connecting consecutive decks inside multi-deck atriums
      for (let di = 0; di < decks.length - 1; di++) {
        const dLo = decks[di];
        const dHi = decks[di + 1];
        this.addEdge(
          { sector: midSec, lane: midLane, deck: dLo, deckFrac: 0.18 },
          { sector: midSec, lane: midLane, deck: dHi, deckFrac: 0.18 },
          2.0,
          true
        );
        if (lStart !== lEnd) {
          this.addEdge(
            { sector: midSec, lane: lStart, deck: dLo, deckFrac: 0.18 },
            { sector: midSec, lane: lStart, deck: dHi, deckFrac: 0.18 },
            1.4,
            true
          );
          this.addEdge(
            { sector: midSec, lane: lEnd, deck: dLo, deckFrac: 0.18 },
            { sector: midSec, lane: lEnd, deck: dHi, deckFrac: 0.18 },
            1.4,
            true
          );
        }
      }

      // Connect atrium center to any direct/alley connections touching it
      for (const c of connections) {
        if (c.fromId !== atr.id && c.toId !== atr.id) continue;
        if (!decks.includes(c.deck)) continue;
        const pt = c.fromId === atr.id ? c.path[0] : c.path[c.path.length - 1];
        if (!pt) continue;
        this.addEdge(
          { sector: midSec, lane: midLane, deck: c.deck, deckFrac: 0.18 },
          { sector: pt.sector, lane: pt.laneIdx, deck: c.deck, deckFrac: 0.18 },
          1.8
        );
      }
    }

    // Link walkways overlapping OR orthogonally adjacent to open spaces on the same deck
    const adjDirs: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [key] of walkwayCells.entries()) {
      const [dStr, sStr, lStr] = key.split(':');
      const d = Number(dStr);
      const s = Number(sStr);
      const l = Number(lStr);
      for (const [ds, dl] of adjDirs) {
        const ns = ((s - 1 + ds + SECTORS_COUNT) % SECTORS_COUNT) + 1;
        const nl = l + dl;
        if (nl < 0 || nl >= LANES.length) continue;
        const list = openSpaceCellMap.get(`${d}:${ns}:${nl}`);
        if (!list) continue;
        for (const atr of list) {
          this.addEdge(
            { sector: s, lane: l, deck: d, deckFrac: 0.18 },
            { sector: atr.midSec, lane: atr.midLane, deck: d, deckFrac: 0.18 },
            1.8
          );
        }
      }
    }

    // Link intersecting or orthogonally adjacent open spaces on the same deck (e.g. Plaza <-> Plaza Hall)
    const linkedOpenPairs = new Set<string>();
    const openDirs: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [0, 1],
    ];
    for (const [key, listA] of openSpaceCellMap.entries()) {
      const [dStr, sStr, lStr] = key.split(':');
      const d = Number(dStr);
      const s = Number(sStr);
      const l = Number(lStr);
      for (const [ds, dl] of openDirs) {
        const ns = ((s - 1 + ds + SECTORS_COUNT) % SECTORS_COUNT) + 1;
        const nl = l + dl;
        if (nl >= LANES.length) continue;
        const listB = openSpaceCellMap.get(`${d}:${ns}:${nl}`);
        if (!listB) continue;
        for (const a of listA) {
          for (const b of listB) {
            if (a.id === b.id) continue;
            const pairKey = `${d}:${[a.id, b.id].sort().join('|')}`;
            if (linkedOpenPairs.has(pairKey)) continue;
            linkedOpenPairs.add(pairKey);
            this.addEdge(
              { sector: a.midSec, lane: a.midLane, deck: d, deckFrac: 0.18 },
              { sector: s, lane: l, deck: d, deckFrac: 0.18 },
              2.0
            );
            this.addEdge(
              { sector: s, lane: l, deck: d, deckFrac: 0.18 },
              { sector: b.midSec, lane: b.midLane, deck: d, deckFrac: 0.18 },
              2.0
            );
          }
        }
      }
    }

    // 4. Auto-planned alley tubes, safe vertical lifts, AND public direct arcade passages
    for (const c of connections) {
      if (c.kind === 'alley') {
        for (let i = 0; i < c.path.length - 1; i++) {
          this.addEdge(
            { sector: c.path[i].sector, lane: c.path[i].laneIdx, deck: c.deck, deckFrac: 0.18 },
            { sector: c.path[i + 1].sector, lane: c.path[i + 1].laneIdx, deck: c.deck, deckFrac: 0.18 },
            1.3
          );
        }
      } else if (c.kind === 'vertical_lift' && c.deckTo != null) {
        const pt = c.path[0];
        const dMin = Math.min(c.deck, c.deckTo);
        const dMax = Math.max(c.deck, c.deckTo);
        // Step through every intermediate deck so pedestrians can board/exit at each atrium balcony level
        for (let d = dMin; d < dMax; d++) {
          this.addEdge(
            { sector: pt.sector, lane: pt.laneIdx, deck: d, deckFrac: 0.18 },
            { sector: pt.sector, lane: pt.laneIdx, deck: d + 1, deckFrac: 0.18 },
            1.4,
            true
          );
        }
      } else if (c.kind === 'direct' && c.path.length >= 2) {
        const locA = locById.get(c.fromId);
        const locB = locById.get(c.toId);
        const isPublicLink =
          (locA && (PUBLIC_EXTERIOR_DIRECT_TYPES.has(locA.type) || isOpenSpace(locA) || isWalkwayCorridor(locA))) &&
          (!locB || PUBLIC_EXTERIOR_DIRECT_TYPES.has(locB.type) || isOpenSpace(locB) || isWalkwayCorridor(locB));
        if (isPublicLink) {
          this.addEdge(
            { sector: c.path[0].sector, lane: c.path[0].laneIdx, deck: c.deck, deckFrac: 0.18 },
            { sector: c.path[1].sector, lane: c.path[1].laneIdx, deck: c.deck, deckFrac: 0.18 },
            0.9
          );
        }
      }
    }

    // 5. Multi-deck public buildings (hotels, malls, libraries, courts) act as vertical pedestrian connectors
    // ONLY add the vertical spine when the building actually has exterior links on >= 1 deck,
    // and connect its center on each deck to those touching links so no 2-node islands are created.
    for (const loc of ringLocs) {
      if (loc.layer === 'artery' || isOpenSpace(loc) || isWalkwayCorridor(loc)) continue;
      if (!PUBLIC_EXTERIOR_DIRECT_TYPES.has(loc.type)) continue;
      const decks = expandDecks(loc.deckStart, loc.deckEnd);
      if (decks.length < 2) continue;
      const touching = connections.filter(
        (c) => (c.fromId === loc.id || c.toId === loc.id) && decks.includes(c.deck)
      );
      if (touching.length === 0) continue;
      const secs = expandSectors(loc.sectorStart, loc.sectorEnd);
      const lanes = expandLanes(loc.laneStart, loc.laneEnd);
      if (secs.length === 0 || lanes.length === 0) continue;
      const ms = secs[Math.floor(secs.length / 2)];
      const ml = laneIndex(lanes[Math.floor(lanes.length / 2)]);
      for (let i = 0; i < decks.length - 1; i++) {
        this.addEdge(
          { sector: ms, lane: ml, deck: decks[i], deckFrac: 0.18 },
          { sector: ms, lane: ml, deck: decks[i + 1], deckFrac: 0.18 },
          0.9,
          true
        );
      }
      for (const c of touching) {
        const pt = c.fromId === loc.id ? c.path[0] : c.path[c.path.length - 1];
        if (!pt) continue;
        this.addEdge(
          { sector: ms, lane: ml, deck: c.deck, deckFrac: 0.18 },
          { sector: pt.sector, lane: pt.laneIdx, deck: c.deck, deckFrac: 0.18 },
          0.9
        );
      }
    }

    this.exteriorEdgeCount = this.edges.length;
    this.addSelectedBuildingEdges(locations, connections, selectedLocationId);
  }

  /**
   * Builds lightweight Origin-Destination node pools by resident/visitor archetype
   * so agents commute purposefully between homes, workplaces, docks, and leisure hubs.
   */
  private indexArchetypePools(locations: StationLocation[]) {
    const extNodes = Array.from(this.nodePos.entries()).filter(([k]) => {
      const list = this.adj.get(k);
      return list && list.some((idx) => idx < this.exteriorEdgeCount);
    });
    if (extNodes.length === 0) return;

    const nearestExtNode = (sec: number, lane: number, deck: number): string | null => {
      let bestK: string | null = null;
      let bestD = Infinity;
      for (const [k, p] of extNodes) {
        const ds = Math.abs(shortestSectorDelta(p.sector, sec)) * 29.3;
        const dl = Math.abs(p.lane - lane) * 12.3;
        const dd = Math.abs(p.deck - deck) * 18.0;
        const dist = ds + dl + dd;
        if (dist < bestD) {
          bestD = dist;
          bestK = k;
        }
      }
      return bestD < 140 ? bestK : null;
    };

    const addPool = (
      pool: Record<PedestrianArchetype, string[]>,
      arch: PedestrianArchetype,
      k: string | null
    ) => {
      if (k && !pool[arch].includes(k)) pool[arch].push(k);
    };

    for (const loc of locations) {
      if (loc.zone !== 'ring' || loc.layer === 'artery' || loc.layer === 'marker' || loc.type === 'marker') {
        continue;
      }
      const secs = expandSectors(loc.sectorStart, loc.sectorEnd);
      const lanes = expandLanes(loc.laneStart, loc.laneEnd);
      const decks = expandDecks(loc.deckStart, loc.deckEnd);
      if (secs.length === 0 || lanes.length === 0 || decks.length === 0) continue;

      const ms = secs[Math.floor(secs.length / 2)];
      const ml = laneIndex(lanes[Math.floor(lanes.length / 2)]);
      const md = decks[0];
      const nk = nearestExtNode(ms, ml, md);
      if (!nk) continue;
      const nm = loc.name.toLowerCase();

      if (nm.includes('cancri') || nm.includes('crab') || nm.includes('eridani')) {
        if (loc.type === 'residential') addPool(this.homeNodes, 'cancri', nk);
        else addPool(this.workNodes, 'cancri', nk);
        continue;
      }

      if (loc.type === 'residential') {
        if (nm.includes('lux') || nm.includes('mid') || nm.includes('clerk') || nm.includes('mansion') || nm.includes('staff') || nm.includes('academy')) {
          addPool(this.homeNodes, 'clerk', nk);
        } else {
          addPool(this.homeNodes, 'worker', nk);
        }
      } else if (loc.type === 'hospitality') {
        addPool(this.homeNodes, 'transient', nk);
      } else if (loc.type === 'industrial' || loc.type === 'utility' || loc.type === 'emergency') {
        addPool(this.workNodes, 'worker', nk);
      } else if (loc.type === 'building' || loc.type === 'diplomatic' || loc.type === 'education' || loc.type === 'medical' || loc.type === 'security') {
        addPool(this.workNodes, 'clerk', nk);
      } else if (loc.type === 'commercial' || loc.type === 'athletics' || loc.type === 'open_area') {
        addPool(this.workNodes, 'transient', nk);
        if (ms <= 4 || (ms >= 25 && ms <= 28)) addPool(this.workNodes, 'cancri', nk);
      }
    }

    // Include spoke hubs as transit anchors for transients & workers
    for (const sec of SPOKE_HUB_SECTORS) {
      const nk = nearestExtNode(sec, 2, 1);
      addPool(this.homeNodes, 'transient', nk);
      if (sec === 24 || sec === 36) addPool(this.workNodes, 'worker', nk);
    }
  }

  /** Fast bounded BFS across exterior edges with LRU route caching */
  private findRoute(startKey: string, targetKey: string, maxVisited = 220): number[] {
    if (startKey === targetKey) return [];
    const cacheKey = `${startKey}|${targetKey}`;
    const cached = this.routeCache.get(cacheKey);
    if (cached !== undefined) {
      return cached.length > 0 ? cached.slice() : [];
    }

    const queue: string[] = [startKey];
    const prev = new Map<string, { parent: string; edgeIdx: number }>();
    prev.set(startKey, { parent: '', edgeIdx: -1 });

    let found = false;
    let head = 0;
    while (head < queue.length && prev.size < maxVisited) {
      const cur = queue[head++];
      const edges = this.adj.get(cur);
      if (!edges) continue;
      for (const eIdx of edges) {
        if (eIdx >= this.exteriorEdgeCount) continue;
        const e = this.edges[eIdx];
        const nxt = e.fromKey === cur ? e.toKey : e.fromKey;
        if (prev.has(nxt)) continue;
        prev.set(nxt, { parent: cur, edgeIdx: eIdx });
        if (nxt === targetKey) {
          found = true;
          break;
        }
        queue.push(nxt);
      }
      if (found) break;
    }

    const route: number[] = [];
    if (found) {
      let cur = targetKey;
      while (cur !== startKey) {
        const step = prev.get(cur);
        if (!step || step.edgeIdx < 0) break;
        route.push(step.edgeIdx);
        cur = step.parent;
      }
      route.reverse();
    }

    if (this.routeCache.size >= 512) {
      const oldestKey = this.routeCache.keys().next().value;
      if (oldestKey !== undefined) this.routeCache.delete(oldestKey);
    }
    this.routeCache.set(cacheKey, route);
    return route.length > 0 ? route.slice() : [];
  }

  private planNextTrip(ped: PedestrianAgent, currentKey: string) {
    const pool = ped.goingToWork ? this.workNodes[ped.archetype] : this.homeNodes[ped.archetype];
    if (pool.length === 0) return;
    // Try up to 3 candidate destinations to pick a reachable non-trivial trip
    for (let tries = 0; tries < 3; tries++) {
      const target = pool[Math.floor(Math.random() * pool.length)];
      if (target === currentKey) continue;
      const route = this.findRoute(currentKey, target);
      if (route.length > 0) {
        ped.route = route;
        ped.goingToWork = !ped.goingToWork;
        return;
      }
    }
  }

  private addSelectedBuildingEdges(
    locations: StationLocation[],
    connections: WalkingConnection[],
    selectedLocationId: string | null
  ) {
    if (!selectedLocationId) return;
    const sel = locations.find(
      (l) =>
        l.id === selectedLocationId &&
        l.zone === 'ring' &&
        l.layer !== 'artery' &&
        l.layer !== 'marker' &&
        l.type !== 'marker'
    );
    if (!sel) return;
    const secs = expandSectors(sel.sectorStart, sel.sectorEnd);
    const lanes = expandLanes(sel.laneStart, sel.laneEnd);
    const decks = expandDecks(sel.deckStart, sel.deckEnd);
    if (secs.length === 0 || lanes.length === 0 || decks.length === 0) return;

    const lStart = laneIndex(lanes[0]);
    const lEnd = laneIndex(lanes[lanes.length - 1]);
    const midSec = secs[Math.floor(secs.length / 2)];
    const midLane = (lStart + lEnd) / 2;
    const dualSub =
      sel.type === 'building' ||
      sel.type === 'residential' ||
      sel.type === 'hospitality' ||
      sel.type === 'commercial' ||
      sel.type === 'security' ||
      sel.type === 'education';

    if (decks.length >= 2 || dualSub) {
      const dLo = Math.min(...decks) as Deck;
      const dHi = Math.max(...decks) as Deck;
      this.addEdge(
        { sector: midSec, lane: midLane, deck: dLo, deckFrac: 0.22 },
        { sector: midSec, lane: midLane, deck: dHi, deckFrac: 0.72 },
        2.5,
        true,
        true
      );
    }

    const subFracs = dualSub ? [0.16, 0.66] : [0.18];
    for (const d of decks) {
      for (const frac of subFracs) {
        if (secs.length > 1) {
          this.addEdge(
            { sector: secs[0], lane: midLane, deck: d, deckFrac: frac },
            { sector: secs[secs.length - 1], lane: midLane, deck: d, deckFrac: frac },
            sel.type === 'commercial' ? 3.2 : 2.0,
            false,
            true
          );
        }
        if (sel.type === 'commercial' && lEnd > lStart) {
          for (const s of secs) {
            this.addEdge(
              { sector: s, lane: lStart, deck: d, deckFrac: frac },
              { sector: s, lane: lEnd, deck: d, deckFrac: frac },
              2.2,
              false,
              true
            );
          }
        }
      }
    }

    for (const c of connections) {
      if (c.fromId !== sel.id && c.toId !== sel.id) continue;
      if (!decks.includes(c.deck)) continue;
      const isFrom = c.fromId === sel.id;
      const entryPt = isFrom ? c.path[0] : c.path[c.path.length - 1];
      const extPt = isFrom ? c.path[1] : c.path[c.path.length - 2];
      if (!entryPt) continue;

      this.addEdge(
        { sector: midSec, lane: midLane, deck: c.deck, deckFrac: 0.18 },
        { sector: entryPt.sector, lane: entryPt.laneIdx, deck: c.deck, deckFrac: 0.18 },
        2.4,
        false,
        true
      );
      if (extPt && c.kind === 'direct') {
        this.addEdge(
          { sector: entryPt.sector, lane: entryPt.laneIdx, deck: c.deck, deckFrac: 0.18 },
          { sector: extPt.sector, lane: extPt.laneIdx, deck: c.deck, deckFrac: 0.18 },
          2.2,
          false,
          true
        );
      }
    }
  }

  private rebuildAdjacency() {
    this.adj.clear();
    for (let idx = 0; idx < this.edges.length; idx++) {
      const edge = this.edges[idx];
      const listA = this.adj.get(edge.fromKey);
      if (listA) listA.push(idx);
      else this.adj.set(edge.fromKey, [idx]);
      const listB = this.adj.get(edge.toKey);
      if (listB) listB.push(idx);
      else this.adj.set(edge.toKey, [idx]);
    }
  }

  /**
   * Swaps only the selected building's interior walking graph & interior agents
   * while keeping all trams, spoke elevators, and exterior pedestrians seamlessly in motion.
   */
  public updateSelectedLocation(
    locations: StationLocation[],
    connections: WalkingConnection[],
    selectedLocationId: string | null
  ) {
    this.edges.length = this.exteriorEdgeCount;
    this.rebuildAdjacency();
    this.addSelectedBuildingEdges(locations, connections, selectedLocationId);

    if (this.edges.length === 0) return;

    const interiorCount = this.edges.length - this.exteriorEdgeCount;
    const interiorQuota =
      interiorCount > 0 ? Math.min(28, Math.floor(this.pedestrians.length * 0.14)) : 0;

    for (let i = 0; i < this.pedestrians.length; i++) {
      const ped = this.pedestrians[i];
      if (i < interiorQuota) {
        ped.isInterior = true;
        ped.edgeIdx = this.exteriorEdgeCount + Math.floor(Math.random() * interiorCount);
        ped.t = Math.random();
        ped.dwell = 0;
        ped.route = [];
      } else if (ped.isInterior || ped.edgeIdx >= this.exteriorEdgeCount) {
        ped.isInterior = false;
        ped.edgeIdx = Math.floor(Math.random() * Math.max(1, this.exteriorEdgeCount));
        ped.t = Math.random();
        ped.dwell = 0;
        ped.route = [];
      }
    }
  }

  private pickArchetype(i: number, total: number): PedestrianArchetype {
    const r = i / Math.max(1, total);
    if (r < 0.38) return 'worker';
    if (r < 0.66) return 'clerk';
    if (r < 0.88) return 'transient';
    return 'cancri';
  }

  private spawnPedestrians(count: number) {
    this.pedestrians = [];
    if (this.edges.length === 0) return;

    const interiorIndices = this.edges
      .map((e, i) => (e.isInterior ? i : -1))
      .filter((i) => i >= 0);

    const extWeights = this.edges.slice(0, this.exteriorEdgeCount).map((e) => e.weight);
    const totalW = extWeights.reduce((a, b) => a + b, 0);
    const pickWeightedExtEdge = () => {
      if (totalW <= 0) return 0;
      let r = Math.random() * totalW;
      for (let i = 0; i < extWeights.length; i++) {
        r -= extWeights[i];
        if (r <= 0) return i;
      }
      return 0;
    };

    const interiorQuota = interiorIndices.length > 0 ? Math.min(28, Math.floor(count * 0.14)) : 0;

    for (let i = 0; i < count; i++) {
      const isInt = i < interiorQuota;
      const archetype = this.pickArchetype(i, count);
      let edgeIdx = isInt
        ? interiorIndices[Math.floor(Math.random() * interiorIndices.length)]
        : pickWeightedExtEdge();

      // Try spawning exterior agents near their archetype's home/work pool
      if (!isInt) {
        const startPool = Math.random() < 0.5 ? this.homeNodes[archetype] : this.workNodes[archetype];
        if (startPool.length > 0) {
          const nk = startPool[Math.floor(Math.random() * startPool.length)];
          const adjEdges = this.adj.get(nk)?.filter((idx) => idx < this.exteriorEdgeCount);
          if (adjEdges && adjEdges.length > 0) {
            edgeIdx = adjEdges[Math.floor(Math.random() * adjEdges.length)];
          }
        }
      }

      const edge = this.edges[edgeIdx];
      const baseMps = edge.isLift ? 3.2 : 1.5 + Math.random() * 1.1;
      const ped: PedestrianAgent = {
        edgeIdx,
        t: Math.random(),
        dir: Math.random() < 0.5 ? 1 : -1,
        speed: baseMps,
        lateralOffset: (Math.random() - 0.5) * 0.24,
        dwell: 0,
        isInterior: isInt,
        archetype,
        goingToWork: Math.random() < 0.5,
        route: [],
      };
      if (!isInt) {
        const startK = ped.dir === 1 ? edge.toKey : edge.fromKey;
        this.planNextTrip(ped, startK);
      }
      this.pedestrians.push(ped);
    }
  }

  public step(dt: number) {
    // 1. Step all trams (D1 passenger, D1 cargo/service, D4 secondary shuttle)
    for (const tram of this.trams) {
      if (tram.dwell > 0) {
        tram.dwell = Math.max(0, tram.dwell - dt);
        continue;
      }

      let minStopDist = Infinity;
      let nearestStop = -1;
      for (const stop of tram.stops) {
        const d =
          tram.minSector != null
            ? Math.abs(tram.sector - stop)
            : Math.abs(shortestSectorDelta(tram.sector, stop));
        if (d < minStopDist) {
          minStopDist = d;
          nearestStop = stop;
        }
      }

      const speedFactor =
        minStopDist < 1.1 && nearestStop !== tram.lastHubSector
          ? Math.max(0.28, minStopDist / 1.1)
          : 1.0;

      const prevSec = tram.sector;
      if (tram.minSector != null && tram.maxSector != null) {
        // Bounded back-and-forth shuttle (Secondary Tram on D4)
        tram.sector += tram.dir * tram.speed * speedFactor * dt;
        if (tram.sector >= tram.maxSector) {
          tram.sector = tram.maxSector;
          tram.dir = -1;
          tram.lastHubSector = tram.maxSector;
          tram.dwell = 2.6;
          continue;
        } else if (tram.sector <= tram.minSector) {
          tram.sector = tram.minSector;
          tram.dir = 1;
          tram.lastHubSector = tram.minSector;
          tram.dwell = 2.6;
          continue;
        }
      } else {
        tram.sector = wrapSectorFloat(tram.sector + tram.dir * tram.speed * speedFactor * dt);
      }

      if (minStopDist < 0.14 && nearestStop !== tram.lastHubSector) {
        tram.lastHubSector = nearestStop;
        const isMajorHub = SPOKE_HUB_SECTORS.includes(nearestStop);
        tram.dwell = tram.kind === 'cargo' ? 3.0 : isMajorHub ? 2.4 : 1.2;
      } else if (minStopDist > 0.6) {
        const distFromLast =
          tram.minSector != null
            ? Math.abs(prevSec - tram.lastHubSector)
            : Math.abs(shortestSectorDelta(prevSec, tram.lastHubSector));
        if (distFromLast > 0.6) tram.lastHubSector = -1;
      }
    }

    // 2. Step Spoke Elevators radially (Spokes A/B: Transfer Ring <-> D3 <-> D1; C/D: also D4)
    for (const el of this.spokeElevators) {
      if (el.dwell > 0) {
        el.dwell = Math.max(0, el.dwell - dt);
        continue;
      }
      const diff = el.targetT - el.radialT;
      const dist = Math.abs(diff);
      const speed = Math.min(0.24, Math.max(0.06, dist * 1.1));
      if (dist <= speed * dt) {
        el.radialT = el.targetT;
        el.dwell = el.stopIdx === 0 ? 2.2 : 1.5;
        let nextIdx = el.stopIdx + el.dir;
        if (nextIdx >= el.stops.length) {
          el.dir = -1;
          nextIdx = el.stops.length - 2;
        } else if (nextIdx < 0) {
          el.dir = 1;
          nextIdx = 1;
        }
        el.stopIdx = nextIdx;
        el.targetT = el.stops[nextIdx];
      } else {
        el.radialT += Math.sign(diff) * speed * dt;
      }
    }

    // 3. Step Pedestrians along O-D routes (with graceful fallback to local random walk)
    for (const ped of this.pedestrians) {
      if (ped.dwell > 0) {
        ped.dwell = Math.max(0, ped.dwell - dt);
        continue;
      }
      const edge = this.edges[ped.edgeIdx];
      if (!edge) continue;

      const stepT = ((edge.isLift ? ped.speed * 1.6 : ped.speed) / edge.length) * dt;
      ped.t += ped.dir * stepT;

      if (ped.t >= 1 || ped.t <= 0) {
        const arrivedKey = ped.t >= 1 ? edge.toKey : edge.fromKey;
        ped.t = ped.t >= 1 ? 1 : 0;

        let nextIdx: number | undefined;

        if (!ped.isInterior) {
          // Consume next planned edge if valid from arrivedKey
          if (ped.route.length === 0) {
            // Arrived at destination — brief dwell before starting return trip
            ped.dwell = 0.8 + Math.random() * 1.6;
            this.planNextTrip(ped, arrivedKey);
          }
          if (ped.route.length > 0) {
            const planned = ped.route[0];
            const pe = this.edges[planned];
            if (pe && (pe.fromKey === arrivedKey || pe.toKey === arrivedKey)) {
              nextIdx = ped.route.shift();
            } else {
              ped.route = [];
            }
          }
        }

        if (nextIdx == null) {
          const candidates = this.adj.get(arrivedKey);
          if (candidates && candidates.length > 0) {
            const filtered = ped.isInterior
              ? candidates
              : candidates.filter((idx) => idx < this.exteriorEdgeCount);
            const basePool = filtered.length > 0 ? filtered : candidates;
            const forward = basePool.filter((idx) => idx !== ped.edgeIdx);
            const pool = forward.length > 0 ? forward : basePool;
            nextIdx = pool[Math.floor(Math.random() * pool.length)];
          }
        }

        if (nextIdx != null) {
          const nextEdge = this.edges[nextIdx];
          ped.edgeIdx = nextIdx;
          if (nextEdge.fromKey === arrivedKey) {
            ped.t = 0;
            ped.dir = 1;
          } else {
            ped.t = 1;
            ped.dir = -1;
          }
          if (nextEdge.isLift && ped.dwell === 0) {
            ped.dwell = 0.35 + Math.random() * 0.5;
          }
        } else {
          ped.dir = ped.dir === 1 ? -1 : 1;
        }
      }
    }
  }

  /** Evaluates the current interpolated logical station position of a pedestrian */
  public getPedestrianPoint(ped: PedestrianAgent): SimPoint {
    const edge = this.edges[ped.edgeIdx];
    const t = Math.max(0, Math.min(1, ped.t));
    const ds = shortestSectorDelta(edge.from.sector, edge.to.sector);
    const sector = wrapSectorFloat(edge.from.sector + ds * t);
    const lane = Math.max(
      0,
      Math.min(
        LANES.length - 1,
        edge.from.lane + (edge.to.lane - edge.from.lane) * t + (edge.isLift ? 0 : ped.lateralOffset)
      )
    );
    const deck = edge.from.deck + (edge.to.deck - edge.from.deck) * t;
    const deckFrac = edge.from.deckFrac + (edge.to.deckFrac - edge.from.deckFrac) * t;
    return { sector, lane, deck, deckFrac };
  }
}
