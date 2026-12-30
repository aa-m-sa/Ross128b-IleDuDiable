import {
  LANES,
  SECTORS_COUNT,
  SPOKES,
  type Deck,
  type StationLocation,
} from '../types/station';
import type { WalkingConnection } from './connections';
import { expandDecks, expandLanes, expandSectors, isTransverseArtery, laneIndex } from './geometry';

export interface SimPoint {
  sector: number; // 1..48 (continuous float, wraps 48 -> 1)
  lane: number; // 0..5 (continuous float)
  deck: number; // 1..4 (continuous float for vertical lifts)
  deckFrac: number; // 0..1 vertical height inside deck
}

export interface WalkEdge {
  from: SimPoint;
  to: SimPoint;
  length: number; // approximate meters for realistic speed scaling
  isLift?: boolean;
  isInterior?: boolean;
  weight: number;
}

export interface PedestrianAgent {
  edgeIdx: number;
  t: number; // 0..1 along edge
  dir: 1 | -1;
  speed: number; // logical units / sec
  lateralOffset: number; // small lane offset so two-way pedestrians don't overlap
  dwell: number; // remaining pause seconds
  isInterior: boolean;
}

export interface TramAgent {
  sector: number; // 1..48 float
  dir: 1 | -1;
  laneOffset: number; // parallel track offset inside Lane D
  speed: number; // sectors per second
  dwell: number; // seconds paused at spoke tram hub
  lastHubSector: number;
}

export interface SpokeElevatorAgent {
  spokeAngleDeg: number;
  /** Normalized radial position: 0 = Transfer Ring Dock, 0.85 = D3 Terminal, 1.0 = D1 Terminal */
  radialT: number;
  targetT: number;
  stopIdx: number; // 0 = Transfer Ring, 1 = D3 Terminal, 2 = D1 Terminal
  dir: 1 | -1;
  dwell: number;
  sideOffset: number; // parallel shaft offset inside spoke
}

const SPOKE_HUB_SECTORS = SPOKES.map((sp) => sp.retrogradeSector); // [48, 12, 24, 36]
const ELEVATOR_STOPS = [0.0, 0.84, 1.0]; // Transfer Ring -> D3 Promenade Terminal -> D1 Blvd/Tram Terminal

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
  public pedestrians: PedestrianAgent[] = [];
  public trams: TramAgent[] = [];
  public spokeElevators: SpokeElevatorAgent[] = [];

  constructor(
    locations: StationLocation[],
    connections: WalkingConnection[],
    selectedLocationId: string | null,
    pedestrianCount = 240
  ) {
    this.buildTrams();
    this.buildSpokeElevators();
    this.buildWalkGraph(locations, connections, selectedLocationId);
    this.spawnPedestrians(pedestrianCount);
  }

  private buildTrams() {
    // 6 two-car trams: 3 prograde (+1), 3 retrograde (-1) evenly spaced around the 48-sector ring
    const starts = [2, 18, 34, 8, 24, 40];
    this.trams = starts.map((sec, i) => ({
      sector: sec,
      dir: i < 3 ? 1 : -1,
      laneOffset: i < 3 ? -0.18 : 0.18,
      speed: 0.72, // ~21 m/s visual cruise speed
      dwell: 0,
      lastHubSector: -1,
    }));
  }

  private buildSpokeElevators() {
    // 2 counter-moving elevator cars per spoke (A, B, C, D) cycling Transfer Ring <-> D3 <-> D1
    this.spokeElevators = [];
    for (const sp of SPOKES) {
      this.spokeElevators.push(
        {
          spokeAngleDeg: sp.angleDeg,
          radialT: 0.05 + (sp.angleDeg % 180) / 400,
          targetT: ELEVATOR_STOPS[1],
          stopIdx: 1,
          dir: 1,
          dwell: 0.4,
          sideOffset: -0.18,
        },
        {
          spokeAngleDeg: sp.angleDeg,
          radialT: 0.95 - (sp.angleDeg % 180) / 400,
          targetT: ELEVATOR_STOPS[1],
          stopIdx: 1,
          dir: -1,
          dwell: 0.9,
          sideOffset: 0.18,
        }
      );
    }
  }

  private addEdge(from: SimPoint, to: SimPoint, weight = 1, isLift = false, isInterior = false) {
    const length = approxEdgeMeters(from, to);
    const idx = this.edges.length;
    this.edges.push({ from, to, length, isLift, isInterior, weight });

    const kA = nodeKey(from);
    const kB = nodeKey(to);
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

    // 1. Walkway arteries (Albert Blvd D1 LC, Main Promenade D3 LC, plus any Stellar-Boom walkways)
    const walkways = ringLocs.filter((l) => l.layer === 'artery' && l.type === 'walkway');
    for (const w of walkways) {
      const decks = expandDecks(w.deckStart, w.deckEnd);
      const lanes = expandLanes(w.laneStart, w.laneEnd);
      const secs = expandSectors(w.sectorStart, w.sectorEnd);
      const transverse = isTransverseArtery(w);

      for (const d of decks) {
        if (transverse) {
          const sec = secs[0];
          for (let i = 0; i < lanes.length - 1; i++) {
            this.addEdge(
              { sector: sec, lane: laneIndex(lanes[i]), deck: d, deckFrac: 0.18 },
              { sector: sec, lane: laneIndex(lanes[i + 1]), deck: d, deckFrac: 0.18 },
              1.6
            );
          }
        } else {
          const li = laneIndex(lanes[0]);
          const ringWide = secs.length === SECTORS_COUNT;
          const limit = ringWide ? secs.length : secs.length - 1;
          for (let i = 0; i < limit; i++) {
            const sA = secs[i];
            const sB = secs[(i + 1) % secs.length];
            this.addEdge(
              { sector: sA, lane: li, deck: d, deckFrac: 0.18 },
              { sector: sB, lane: li, deck: d, deckFrac: 0.18 },
              2.2
            );
          }
        }
      }
    }

    // 2. Explicit Spoke Elevator Terminals on D1 & D3 (linking Boulevard <-> Tram Hub <-> D3 Promenade)
    for (const sec of SPOKE_HUB_SECTORS) {
      // D1 Albert Blvd (Lane C=2) <-> D1 Spoke Terminal & Tram Hub (Lane D=3)
      this.addEdge(
        { sector: sec, lane: 2, deck: 1, deckFrac: 0.18 },
        { sector: sec, lane: 3, deck: 1, deckFrac: 0.18 },
        2.4
      );
      // Vertical Spoke Elevator transfer shaft between D1 Terminal and D3 Promenade Terminal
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
    }

    // 3. Atrium / Open Area perimeter loops and internal plaza links
    const atriums = ringLocs.filter((l) => l.layer === 'atrium' || l.type === 'open_area');
    for (const atr of atriums) {
      const secs = expandSectors(atr.sectorStart, atr.sectorEnd);
      const lanes = expandLanes(atr.laneStart, atr.laneEnd);
      const decks = expandDecks(atr.deckStart, atr.deckEnd);
      if (secs.length === 0 || lanes.length === 0 || decks.length === 0) continue;

      const lStart = laneIndex(lanes[0]);
      const lEnd = laneIndex(lanes[lanes.length - 1]);
      const midSec = secs[Math.floor(secs.length / 2)];
      const midLane = (lStart + lEnd) / 2;

      // Ground-level plaza promenade across the atrium
      const d0 = decks[0];
      for (let i = 0; i < secs.length - 1; i++) {
        this.addEdge(
          { sector: secs[i], lane: midLane, deck: d0, deckFrac: 0.18 },
          { sector: secs[i + 1], lane: midLane, deck: d0, deckFrac: 0.18 },
          2.5
        );
      }
      // Upper-deck perimeter balcony strolls along Stellar & Boom sides
      for (let di = 1; di < decks.length; di++) {
        const d = decks[di];
        if (secs.length > 1) {
          this.addEdge(
            { sector: secs[0], lane: lStart, deck: d, deckFrac: 0.25 },
            { sector: secs[secs.length - 1], lane: lStart, deck: d, deckFrac: 0.25 },
            1.4
          );
          this.addEdge(
            { sector: secs[0], lane: lEnd, deck: d, deckFrac: 0.25 },
            { sector: secs[secs.length - 1], lane: lEnd, deck: d, deckFrac: 0.25 },
            1.4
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

    // 4. Auto-planned alley tubes & vertical lifts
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
        this.addEdge(
          { sector: pt.sector, lane: pt.laneIdx, deck: c.deck, deckFrac: 0.35 },
          { sector: pt.sector, lane: pt.laneIdx, deck: c.deckTo, deckFrac: 0.35 },
          1.0,
          true
        );
      }
    }

    this.exteriorEdgeCount = this.edges.length;
    this.addSelectedBuildingEdges(locations, connections, selectedLocationId);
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

    // Internal lift core spanning all decks & sub-floors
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

    // Internal hallway spines (and cross-alleys for commercial bazaars)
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

    // Connect interior core to every exterior doorway / alley touching the selected building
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
      const kA = nodeKey(edge.from);
      const kB = nodeKey(edge.to);
      const listA = this.adj.get(kA);
      if (listA) listA.push(idx);
      else this.adj.set(kA, [idx]);
      const listB = this.adj.get(kB);
      if (listB) listB.push(idx);
      else this.adj.set(kB, [idx]);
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

    // Reassign only the interior quota slots + any agent stranded on a removed interior edge
    for (let i = 0; i < this.pedestrians.length; i++) {
      const ped = this.pedestrians[i];
      if (i < interiorQuota) {
        ped.isInterior = true;
        ped.edgeIdx = this.exteriorEdgeCount + Math.floor(Math.random() * interiorCount);
        ped.t = Math.random();
        ped.dwell = 0;
      } else if (ped.isInterior || ped.edgeIdx >= this.exteriorEdgeCount) {
        ped.isInterior = false;
        ped.edgeIdx = Math.floor(Math.random() * Math.max(1, this.exteriorEdgeCount));
        ped.t = Math.random();
        ped.dwell = 0;
      }
    }
  }

  private spawnPedestrians(count: number) {
    this.pedestrians = [];
    if (this.edges.length === 0) return;

    const interiorIndices = this.edges
      .map((e, i) => (e.isInterior ? i : -1))
      .filter((i) => i >= 0);

    // Build weighted CDF for exterior edges
    const weights = this.edges.map((e) => e.weight);
    const totalW = weights.reduce((a, b) => a + b, 0);
    const pickWeightedEdge = () => {
      let r = Math.random() * totalW;
      for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0) return i;
      }
      return 0;
    };

    const interiorQuota = interiorIndices.length > 0 ? Math.min(28, Math.floor(count * 0.14)) : 0;

    for (let i = 0; i < count; i++) {
      const isInt = i < interiorQuota;
      const edgeIdx = isInt
        ? interiorIndices[Math.floor(Math.random() * interiorIndices.length)]
        : pickWeightedEdge();
      const edge = this.edges[edgeIdx];
      const baseMps = edge.isLift ? 3.2 : 1.5 + Math.random() * 1.1; // ~1.5-2.6 m/s brisk walk
      this.pedestrians.push({
        edgeIdx,
        t: Math.random(),
        dir: Math.random() < 0.5 ? 1 : -1,
        speed: baseMps,
        lateralOffset: (Math.random() - 0.5) * 0.24,
        dwell: 0,
        isInterior: isInt,
      });
    }
  }

  public step(dt: number) {
    // 1. Step Trams along D1 Lane D with smooth deceleration & dwell at Spoke Hubs (S12, S24, S36, S48)
    for (const tram of this.trams) {
      if (tram.dwell > 0) {
        tram.dwell = Math.max(0, tram.dwell - dt);
        continue;
      }
      // Check proximity to nearest spoke hub for smooth braking
      let minHubDist = Infinity;
      let nearestHub = -1;
      for (const hub of SPOKE_HUB_SECTORS) {
        const d = Math.abs(shortestSectorDelta(tram.sector, hub));
        if (d < minHubDist) {
          minHubDist = d;
          nearestHub = hub;
        }
      }
      const speedFactor = minHubDist < 1.2 && nearestHub !== tram.lastHubSector
        ? Math.max(0.28, minHubDist / 1.2)
        : 1.0;

      const prevSec = tram.sector;
      tram.sector = wrapSectorFloat(tram.sector + tram.dir * tram.speed * speedFactor * dt);

      if (minHubDist < 0.14 && nearestHub !== tram.lastHubSector) {
        tram.lastHubSector = nearestHub;
        tram.dwell = 2.4;
      } else if (minHubDist > 0.6 && Math.abs(shortestSectorDelta(prevSec, tram.lastHubSector)) > 0.6) {
        tram.lastHubSector = -1;
      }
    }

    // 2. Step Spoke Elevators radially between Transfer Ring (0) <-> D3 Terminal (0.84) <-> D1 Terminal (1.0)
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
        el.dwell = el.stopIdx === 0 ? 2.2 : 1.6;
        // Advance to next stop along the spoke
        let nextIdx = el.stopIdx + el.dir;
        if (nextIdx >= ELEVATOR_STOPS.length) {
          el.dir = -1;
          nextIdx = ELEVATOR_STOPS.length - 2;
        } else if (nextIdx < 0) {
          el.dir = 1;
          nextIdx = 1;
        }
        el.stopIdx = nextIdx;
        el.targetT = ELEVATOR_STOPS[nextIdx];
      } else {
        el.radialT += Math.sign(diff) * speed * dt;
      }
    }

    // 3. Step Pedestrians along the walkable graph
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
        const arrivedNode = ped.t >= 1 ? edge.to : edge.from;
        ped.t = ped.t >= 1 ? 1 : 0;

        const candidates = this.adj.get(nodeKey(arrivedNode));
        if (candidates && candidates.length > 0) {
          // Prefer not immediately reversing unless dead-end
          const forward = candidates.filter((idx) => idx !== ped.edgeIdx);
          const pool = forward.length > 0 ? forward : candidates;
          const nextIdx = pool[Math.floor(Math.random() * pool.length)];
          const nextEdge = this.edges[nextIdx];
          ped.edgeIdx = nextIdx;
          if (nodeKey(nextEdge.from) === nodeKey(arrivedNode)) {
            ped.t = 0;
            ped.dir = 1;
          } else {
            ped.t = 1;
            ped.dir = -1;
          }
          // Brief natural pause at lift stops or plazas
          if (nextEdge.isLift || Math.random() < 0.12) {
            ped.dwell = 0.4 + Math.random() * 0.9;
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
      Math.min(LANES.length - 1, edge.from.lane + (edge.to.lane - edge.from.lane) * t + (edge.isLift ? 0 : ped.lateralOffset))
    );
    const deck = edge.from.deck + (edge.to.deck - edge.from.deck) * t;
    const deckFrac = edge.from.deckFrac + (edge.to.deckFrac - edge.from.deckFrac) * t;
    return { sector, lane, deck, deckFrac };
  }
}
