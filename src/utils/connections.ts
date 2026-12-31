import {
  DECKS,
  LANES,
  SECTORS_COUNT,
  SPOKES,
  type Deck,
  type LocationType,
  type StationLocation,
} from '../types/station';
import {
  expandDecks,
  expandLanes,
  expandSectors,
  isOpenSpace,
  isWalkwayCorridor,
  laneIndex,
} from './geometry';

export type ConnectionKind = 'direct' | 'alley' | 'vertical_lift';

/** Spokes C (S24) and D (S36) serve Deck 4 directly for steerage/cargo & Secondary Tram transfer */
export const SPOKE_D4_HUB_SECTORS = new Set<number>([24, 36]);

export interface ConnectionRules {
  maxAlleySteps: number;
  allowVerticalLifts: boolean;
  connectToWalkways: boolean;
  connectToAtriums: boolean;
  /**
   * Maps each LocationType to the list of building types it may share a direct
   * doorway/skybridge with (use ["*"] to allow any type that also permits it).
   * Both buildings must allow the other's type for a direct link to be created.
   */
  directBuildingLinks: Partial<Record<LocationType, Array<LocationType | '*'>>>;
}

export const DEFAULT_CONNECTION_RULES: ConnectionRules = {
  maxAlleySteps: 5,
  allowVerticalLifts: true,
  connectToWalkways: true,
  connectToAtriums: true,
  directBuildingLinks: {
    building: ['building', 'commercial', 'hospitality', 'education', 'athletics', 'medical'],
    commercial: ['commercial', 'building', 'hospitality', 'athletics'],
    hospitality: ['hospitality', 'commercial', 'building', 'athletics'],
    residential: ['residential', 'athletics', 'education'],
    education: ['education', 'building', 'residential', 'athletics'],
    athletics: ['athletics', 'residential', 'hospitality', 'commercial', 'education', 'building'],
    medical: ['medical', 'emergency', 'building'],
    emergency: ['emergency', 'medical', 'security'],
    security: ['security', 'emergency'],
    diplomatic: ['diplomatic'],
    industrial: ['industrial', 'utility'],
    utility: ['utility', 'industrial'],
  },
};

export function canDirectlyConnect(
  typeA: LocationType,
  typeB: LocationType,
  rules: ConnectionRules
): boolean {
  const allowA = rules.directBuildingLinks[typeA];
  const allowB = rules.directBuildingLinks[typeB];
  if (!allowA || !allowB) return false;
  const aOk = allowA.includes('*') || allowA.includes(typeB);
  const bOk = allowB.includes('*') || allowB.includes(typeA);
  return aOk && bOk;
}

export interface GridPoint {
  sector: number; // 1..48
  laneIdx: number; // 0..5
}

export interface WalkingConnection {
  id: string;
  kind: ConnectionKind;
  deck: Deck;
  deckTo?: Deck;
  /** Ordered cell centers along the walking connection (for direct: 2 adjacent cells; for alley: path cells) */
  path: GridPoint[];
  fromId: string;
  toId: string;
  label: string;
}

export interface ConnectivityAudit {
  totalBuildings: number;
  reachableCount: number;
  isolatedIds: Set<string>;
  connectionsByLocationId: Map<string, WalkingConnection[]>;
  directCount: number;
  alleyCount: number;
  liftCount: number;
}

function wrapSector(s: number): number {
  return ((s - 1 + SECTORS_COUNT) % SECTORS_COUNT) + 1;
}

function cellKey(s: number, l: number): string {
  return `${s}:${l}`;
}

const ORTHO_DIRS: Array<[number, number]> = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

function findShortestAlley(
  startCells: GridPoint[],
  backboneAt: Map<string, string>,
  buildingAt: Map<string, StationLocation>,
  maxSteps: number
): { path: GridPoint[]; targetId: string } | null {
  if (backboneAt.size === 0 || maxSteps <= 0) return null;
  const queue: Array<{ pt: GridPoint; path: GridPoint[] }> = [];
  const visited = new Set<string>();

  for (const c of startCells) {
    const k = cellKey(c.sector, c.laneIdx);
    visited.add(k);
    queue.push({ pt: c, path: [c] });
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.path.length > maxSteps + 1) continue;

    for (const [ds, dl] of ORTHO_DIRS) {
      const ns = wrapSector(cur.pt.sector + ds);
      const nl = cur.pt.laneIdx + dl;
      if (nl < 0 || nl >= LANES.length) continue;
      const nk = cellKey(ns, nl);
      if (visited.has(nk)) continue;

      const bbId = backboneAt.get(nk);
      if (bbId) {
        return {
          path: [...cur.path, { sector: ns, laneIdx: nl }],
          targetId: bbId,
        };
      }

      // Route alleys only through empty cells (don't slice through unrelated buildings)
      if (!buildingAt.has(nk)) {
        visited.add(nk);
        queue.push({
          pt: { sector: ns, laneIdx: nl },
          path: [...cur.path, { sector: ns, laneIdx: nl }],
        });
      }
    }
  }
  return null;
}

/**
 * Automatically plans internal pedestrian connections across all 4 decks:
 *  1. Direct connections: doorways/skybridges between orthogonally adjacent buildings
 *     (respecting directBuildingLinks) and between buildings bordering a walkway/atrium/spoke hub.
 *  2. Alleys / connector tubes: shortest orthogonal paths (BFS) across empty cells
 *     linking detached buildings to the nearest walkway/atrium on the same deck.
 *  3. Transitive reachability propagation across compatible direct links so buildings
 *     served through an adjacent compatible module don't spawn redundant shafts.
 *  4. Safe vertical lift shafts: 1-deck inter-deck lifts strictly landing on a backbone,
 *     empty cell (paired with a target-deck vestibule alley), or a compatible building —
 *     never piercing incompatible structures (e.g. embassies, security, utility/residential).
 */
export function planWalkingConnections(
  locations: StationLocation[],
  rules: ConnectionRules = DEFAULT_CONNECTION_RULES
): WalkingConnection[] {
  const ringLocs = locations.filter(
    (l) => l.zone === 'ring' && l.layer !== 'marker' && l.type !== 'marker'
  );

  const walkways = ringLocs.filter((l) => isWalkwayCorridor(l));
  const atriums = ringLocs.filter((l) => isOpenSpace(l));
  const buildings = ringLocs.filter(
    (l) => l.layer !== 'artery' && !isOpenSpace(l) && !isWalkwayCorridor(l)
  );

  const connections: WalkingConnection[] = [];
  const connectedBuildingIds = new Set<string>();
  const directAdj = new Map<string, Set<string>>();
  const spokeHubSectors = new Set(SPOKES.map((sp) => sp.retrogradeSector));

  const backboneByDeck = new Map<Deck, Map<string, string>>();
  const buildingByDeck = new Map<Deck, Map<string, StationLocation>>();

  const linkAdj = (a: string, b: string) => {
    let sa = directAdj.get(a);
    if (!sa) {
      sa = new Set();
      directAdj.set(a, sa);
    }
    sa.add(b);
    let sb = directAdj.get(b);
    if (!sb) {
      sb = new Set();
      directAdj.set(b, sb);
    }
    sb.add(a);
  };

  for (const deck of DECKS) {
    const backboneAt = new Map<string, string>();
    const buildingAt = new Map<string, StationLocation>();
    backboneByDeck.set(deck, backboneAt);
    buildingByDeck.set(deck, buildingAt);

    // Spoke elevator terminals on Lane C/D: D1 & D3 on all 4 spokes, plus D4 on Spokes C & D
    if (deck === 1 || deck === 3) {
      for (const sec of spokeHubSectors) {
        backboneAt.set(cellKey(sec, 2), `spoke-hub-s${sec}`);
        backboneAt.set(cellKey(sec, 3), `spoke-hub-s${sec}`);
      }
    } else if (deck === 4) {
      for (const sec of SPOKE_D4_HUB_SECTORS) {
        backboneAt.set(cellKey(sec, 2), `spoke-hub-s${sec}`);
        backboneAt.set(cellKey(sec, 3), `spoke-hub-s${sec}`);
      }
    }

    if (rules.connectToWalkways) {
      for (const w of walkways) {
        if (!expandDecks(w.deckStart, w.deckEnd).includes(deck)) continue;
        for (const s of expandSectors(w.sectorStart, w.sectorEnd)) {
          for (const ln of expandLanes(w.laneStart, w.laneEnd)) {
            backboneAt.set(cellKey(s, laneIndex(ln)), w.id);
          }
        }
      }
    }

    if (rules.connectToAtriums) {
      for (const a of atriums) {
        if (!expandDecks(a.deckStart, a.deckEnd).includes(deck)) continue;
        for (const s of expandSectors(a.sectorStart, a.sectorEnd)) {
          for (const ln of expandLanes(a.laneStart, a.laneEnd)) {
            backboneAt.set(cellKey(s, laneIndex(ln)), a.id);
          }
        }
      }
    }

    const deckBuildings: Array<{ loc: StationLocation; cells: GridPoint[] }> = [];
    for (const b of buildings) {
      if (!expandDecks(b.deckStart, b.deckEnd).includes(deck)) continue;
      const cells: GridPoint[] = [];
      for (const s of expandSectors(b.sectorStart, b.sectorEnd)) {
        for (const ln of expandLanes(b.laneStart, b.laneEnd)) {
          const li = laneIndex(ln);
          if (li < 0) continue;
          cells.push({ sector: s, laneIdx: li });
          buildingAt.set(cellKey(s, li), b);
        }
      }
      if (cells.length > 0) deckBuildings.push({ loc: b, cells });
    }

    const pairAdded = new Set<string>();

    // 1. Direct connections: building <-> backbone and building <-> adjacent compatible building
    for (const { loc, cells } of deckBuildings) {
      let touchesBackbone = false;

      for (const c of cells) {
        if (backboneAt.has(cellKey(c.sector, c.laneIdx))) {
          touchesBackbone = true;
          connectedBuildingIds.add(loc.id);
          break;
        }
      }

      const neighborContacts = new Map<
        string,
        Array<{ from: GridPoint; to: GridPoint; isBackbone: boolean; targetName: string }>
      >();

      for (const c of cells) {
        for (const [ds, dl] of ORTHO_DIRS) {
          const ns = wrapSector(c.sector + ds);
          const nl = c.laneIdx + dl;
          if (nl < 0 || nl >= LANES.length) continue;
          const nKey = cellKey(ns, nl);

          const bbId = backboneAt.get(nKey);
          if (bbId && bbId !== loc.id) {
            touchesBackbone = true;
            connectedBuildingIds.add(loc.id);
            const list = neighborContacts.get(bbId) ?? [];
            list.push({
              from: c,
              to: { sector: ns, laneIdx: nl },
              isBackbone: true,
              targetName: bbId,
            });
            neighborContacts.set(bbId, list);
          }

          const nb = buildingAt.get(nKey);
          if (nb && nb.id !== loc.id && canDirectlyConnect(loc.type, nb.type, rules)) {
            linkAdj(loc.id, nb.id);
            const list = neighborContacts.get(nb.id) ?? [];
            list.push({
              from: c,
              to: { sector: ns, laneIdx: nl },
              isBackbone: false,
              targetName: nb.name,
            });
            neighborContacts.set(nb.id, list);
          }
        }
      }

      for (const [targetId, contacts] of neighborContacts.entries()) {
        const pairKey = [loc.id, targetId].sort().join('|');
        if (pairAdded.has(pairKey)) continue;
        pairAdded.add(pairKey);

        const mid = contacts[Math.floor(contacts.length / 2)];
        connections.push({
          id: `dir-d${deck}-${pairKey}`,
          kind: 'direct',
          deck,
          path: [mid.from, mid.to],
          fromId: loc.id,
          toId: targetId,
          label: mid.isBackbone
            ? `${loc.name} → walkway/atrium`
            : `${loc.name} ↔ ${mid.targetName}`,
        });
      }

      // 2. Alley / connector tube via BFS through empty cells if not touching a backbone on this deck
      if (!touchesBackbone && backboneAt.size > 0) {
        const found = findShortestAlley(
          cells,
          backboneAt,
          buildingAt,
          Math.max(0, rules.maxAlleySteps ?? 5)
        );
        if (found && found.path.length >= 3) {
          connectedBuildingIds.add(loc.id);
          connections.push({
            id: `alley-d${deck}-${loc.id}`,
            kind: 'alley',
            deck,
            path: found.path,
            fromId: loc.id,
            toId: found.targetId,
            label: `${loc.name} alley tube (${found.path.length - 1} steps)`,
          });
        }
      }
    }
  }

  // 3. Propagate reachability transitively through valid direct building-to-building links
  const propagateReachable = () => {
    const queue = Array.from(connectedBuildingIds);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const neighbors = directAdj.get(cur);
      if (!neighbors) continue;
      for (const nbId of neighbors) {
        if (!connectedBuildingIds.has(nbId)) {
          connectedBuildingIds.add(nbId);
          queue.push(nbId);
        }
      }
    }
  };
  propagateReachable();

  // 4. Safe 1-deck vertical lift shafts for still-unreached buildings
  if (rules.allowVerticalLifts) {
    const maxSteps = Math.max(0, rules.maxAlleySteps ?? 5);
    for (const b of buildings) {
      if (connectedBuildingIds.has(b.id)) continue;
      const decks = expandDecks(b.deckStart, b.deckEnd);
      const secs = expandSectors(b.sectorStart, b.sectorEnd);
      const lanes = expandLanes(b.laneStart, b.laneEnd);
      if (decks.length === 0 || secs.length === 0 || lanes.length === 0) continue;

      const minD = Math.min(...decks) as Deck;
      const maxD = Math.max(...decks) as Deck;
      const deckPairs: Array<[Deck, Deck]> = [];
      // Prefer moving toward main arterial decks (D1 / D3) first, always 1 deck step
      if (minD === 4) deckPairs.push([4, 3]);
      else if (minD === 2) {
        deckPairs.push([2, 1]);
        if (maxD === 2) deckPairs.push([2, 3]);
      } else {
        if (minD > 1) deckPairs.push([minD, (minD - 1) as Deck]);
        if (maxD < 4) deckPairs.push([maxD, (maxD + 1) as Deck]);
      }

      type Candidate = {
        score: number;
        fromDeck: Deck;
        targetDeck: Deck;
        pt: GridPoint;
        targetId: string;
        vestibule: { path: GridPoint[]; targetId: string } | null;
      };
      let best: Candidate | null = null;

      for (const [fromDeck, targetDeck] of deckPairs) {
        const tBackbone = backboneByDeck.get(targetDeck)!;
        const tBuildings = buildingByDeck.get(targetDeck)!;

        for (const s of secs) {
          for (const ln of lanes) {
            const li = laneIndex(ln);
            if (li < 0) continue;
            const k = cellKey(s, li);
            const pt: GridPoint = { sector: s, laneIdx: li };

            const bbTarget = tBackbone.get(k);
            if (bbTarget) {
              const cand: Candidate = {
                score: 0,
                fromDeck,
                targetDeck,
                pt,
                targetId: bbTarget,
                vestibule: null,
              };
              if (!best || cand.score < best.score) best = cand;
              continue;
            }

            const occTarget = tBuildings.get(k);
            if (!occTarget) {
              // Empty landing cell: check if we can bridge from landing cell to target-deck backbone
              const alley = findShortestAlley([pt], tBackbone, tBuildings, maxSteps);
              const score = alley ? 1 + alley.path.length * 0.05 : 3;
              const cand: Candidate = {
                score,
                fromDeck,
                targetDeck,
                pt,
                targetId: alley ? alley.targetId : `deck-${targetDeck}`,
                vestibule: alley,
              };
              if (!best || cand.score < best.score) best = cand;
              continue;
            }

            // Occupied target cell: ONLY pierce if directBuildingLinks permits it
            if (canDirectlyConnect(b.type, occTarget.type, rules)) {
              const score = connectedBuildingIds.has(occTarget.id) ? 2 : 4;
              const cand: Candidate = {
                score,
                fromDeck,
                targetDeck,
                pt,
                targetId: occTarget.id,
                vestibule: null,
              };
              if (!best || cand.score < best.score) best = cand;
            }
          }
        }
      }

      if (best) {
        connectedBuildingIds.add(b.id);
        connections.push({
          id: `lift-${b.id}-d${best.fromDeck}-d${best.targetDeck}`,
          kind: 'vertical_lift',
          deck: best.fromDeck,
          deckTo: best.targetDeck,
          path: [best.pt],
          fromId: b.id,
          toId: best.targetId,
          label: `${b.name} vertical lift (D${best.fromDeck} → D${best.targetDeck})`,
        });

        // Pair empty-cell landings with a target-deck vestibule so the lift actually joins the network
        if (best.vestibule && best.vestibule.path.length >= 2) {
          connections.push({
            id: `alley-d${best.targetDeck}-lift-${b.id}`,
            kind: 'alley',
            deck: best.targetDeck,
            path: best.vestibule.path,
            fromId: b.id,
            toId: best.vestibule.targetId,
            label: `${b.name} lift vestibule (D${best.targetDeck})`,
          });
        }
      }
    }

    propagateReachable();
  }

  // 5. Scenic lifts / escalator banks inside every multi-deck atrium / open space
  if (rules.allowVerticalLifts) {
    for (const atr of atriums) {
      const decks = expandDecks(atr.deckStart, atr.deckEnd);
      if (decks.length < 2) continue;
      const secs = expandSectors(atr.sectorStart, atr.sectorEnd);
      const lanes = expandLanes(atr.laneStart, atr.laneEnd);
      if (secs.length === 0 || lanes.length === 0) continue;

      const dLo = Math.min(...decks) as Deck;
      const dHi = Math.max(...decks) as Deck;
      const midSec = secs[Math.floor(secs.length / 2)];
      const midLane = laneIndex(lanes[Math.floor(lanes.length / 2)]);
      if (midLane < 0) continue;

      connections.push({
        id: `atrium-lift-${atr.id}`,
        kind: 'vertical_lift',
        deck: dLo,
        deckTo: dHi,
        path: [{ sector: midSec, laneIdx: midLane }],
        fromId: atr.id,
        toId: atr.id,
        label: `${atr.name} scenic lift / escalators (D${dLo}–D${dHi})`,
      });
    }
  }

  return connections;
}

/**
 * Computes per-location connection lists and building reachability diagnostics
 * for the Inspector panel and Station Telemetry dashboard.
 */
export function computeConnectivityAudit(
  locations: StationLocation[],
  connections: WalkingConnection[],
  rules: ConnectionRules = DEFAULT_CONNECTION_RULES
): ConnectivityAudit {
  const ringLocs = locations.filter(
    (l) => l.zone === 'ring' && l.layer !== 'marker' && l.type !== 'marker'
  );
  const buildings = ringLocs.filter(
    (l) => l.layer !== 'artery' && !isOpenSpace(l) && !isWalkwayCorridor(l)
  );
  const buildingIds = new Set(buildings.map((b) => b.id));

  const connectionsByLocationId = new Map<string, WalkingConnection[]>();
  const directAdj = new Map<string, Set<string>>();
  const reachable = new Set<string>();

  let directCount = 0;
  let alleyCount = 0;
  let liftCount = 0;

  // Buildings directly overlapping a walkway/atrium/spoke hub count as backbone-connected
  const backboneCellsByDeck = new Map<Deck, Set<string>>();
  const spokeHubSectors = new Set(SPOKES.map((sp) => sp.retrogradeSector));
  for (const d of DECKS) {
    const set = new Set<string>();
    if (d === 1 || d === 3) {
      for (const s of spokeHubSectors) {
        set.add(cellKey(s, 2));
        set.add(cellKey(s, 3));
      }
    } else if (d === 4) {
      for (const s of SPOKE_D4_HUB_SECTORS) {
        set.add(cellKey(s, 2));
        set.add(cellKey(s, 3));
      }
    }
    for (const loc of ringLocs) {
      const isBackbone =
        (rules.connectToWalkways && isWalkwayCorridor(loc)) ||
        (rules.connectToAtriums && isOpenSpace(loc));
      if (!isBackbone) continue;
      if (!expandDecks(loc.deckStart, loc.deckEnd).includes(d)) continue;
      for (const s of expandSectors(loc.sectorStart, loc.sectorEnd)) {
        for (const ln of expandLanes(loc.laneStart, loc.laneEnd)) {
          set.add(cellKey(s, laneIndex(ln)));
        }
      }
    }
    backboneCellsByDeck.set(d, set);
  }

  for (const b of buildings) {
    for (const d of expandDecks(b.deckStart, b.deckEnd)) {
      const bb = backboneCellsByDeck.get(d)!;
      let hit = false;
      for (const s of expandSectors(b.sectorStart, b.sectorEnd)) {
        for (const ln of expandLanes(b.laneStart, b.laneEnd)) {
          if (bb.has(cellKey(s, laneIndex(ln)))) {
            reachable.add(b.id);
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
      if (hit) break;
    }
  }

  const pushConn = (id: string, c: WalkingConnection) => {
    const list = connectionsByLocationId.get(id);
    if (list) list.push(c);
    else connectionsByLocationId.set(id, [c]);
  };

  for (const c of connections) {
    if (c.kind === 'direct') directCount++;
    else if (c.kind === 'alley') alleyCount++;
    else if (c.kind === 'vertical_lift') liftCount++;

    pushConn(c.fromId, c);
    if (c.toId !== c.fromId) pushConn(c.toId, c);

    const fromIsBldg = buildingIds.has(c.fromId);
    const toIsBldg = buildingIds.has(c.toId);

    if (fromIsBldg && !toIsBldg) {
      reachable.add(c.fromId);
    } else if (toIsBldg && !fromIsBldg) {
      reachable.add(c.toId);
    } else if (fromIsBldg && toIsBldg) {
      let sA = directAdj.get(c.fromId);
      if (!sA) {
        sA = new Set();
        directAdj.set(c.fromId, sA);
      }
      sA.add(c.toId);
      let sB = directAdj.get(c.toId);
      if (!sB) {
        sB = new Set();
        directAdj.set(c.toId, sB);
      }
      sB.add(c.fromId);
    }
  }

  const queue = Array.from(reachable);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const nbs = directAdj.get(cur);
    if (!nbs) continue;
    for (const nb of nbs) {
      if (!reachable.has(nb)) {
        reachable.add(nb);
        queue.push(nb);
      }
    }
  }

  const isolatedIds = new Set<string>();
  for (const b of buildings) {
    if (!reachable.has(b.id)) isolatedIds.add(b.id);
  }

  return {
    totalBuildings: buildings.length,
    reachableCount: buildings.length - isolatedIds.size,
    isolatedIds,
    connectionsByLocationId,
    directCount,
    alleyCount,
    liftCount,
  };
}
