import {
  DECKS,
  LANES,
  SECTORS_COUNT,
  SPOKES,
  type Deck,
  type LocationType,
  type StationLocation,
} from '../types/station';
import { expandDecks, expandLanes, expandSectors, laneIndex } from './geometry';

export type ConnectionKind = 'direct' | 'alley' | 'vertical_lift';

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

function canDirectlyConnect(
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

function wrapSector(s: number): number {
  return ((s - 1 + SECTORS_COUNT) % SECTORS_COUNT) + 1;
}

function cellKey(s: number, l: number): string {
  return `${s}:${l}`;
}

/**
 * Automatically plans internal pedestrian connections across all 4 decks:
 *  1. Direct connections: doorways/skybridges between orthogonally adjacent buildings
 *     and between buildings directly bordering a walkway artery or atrium/open_area.
 *  2. Alleys / connector tubes: shortest orthogonal paths (BFS) across empty cells
 *     linking detached buildings to the nearest walkway/atrium on the same deck.
 *  3. Vertical lift shafts: inter-deck connectors for modules on decks without a
 *     local walkway (e.g. D2 or D4) that aren't already spanning D1/D3.
 */
export function planWalkingConnections(
  locations: StationLocation[],
  rules: ConnectionRules = DEFAULT_CONNECTION_RULES
): WalkingConnection[] {
  const ringLocs = locations.filter(
    (l) => l.zone === 'ring' && l.layer !== 'marker' && l.type !== 'marker'
  );

  const walkways = ringLocs.filter((l) => l.layer === 'artery' && l.type === 'walkway');
  const atriums = ringLocs.filter((l) => l.layer === 'atrium' || l.type === 'open_area');
  const buildings = ringLocs.filter(
    (l) => l.layer !== 'artery' && l.layer !== 'atrium' && l.type !== 'open_area'
  );

  const connections: WalkingConnection[] = [];
  const connectedBuildingIds = new Set<string>();
  const spokeHubSectors = new Set(SPOKES.map((sp) => sp.retrogradeSector));

  for (const deck of DECKS) {
    // Map each cell on this deck to its backbone (walkway / atrium / spoke hub) and building
    const backboneAt = new Map<string, string>(); // key -> locId
    const buildingAt = new Map<string, StationLocation>(); // key -> building

    // Spoke elevator terminals on Lane C/D serve as walking hubs on D1 and D3 (pass-through only on D2/D4)
    if (deck === 1 || deck === 3) {
      for (const sec of spokeHubSectors) {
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
    const dirs: Array<[number, number]> = [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
    ];

    // 1. Direct connections: building <-> backbone and building <-> adjacent building
    for (const { loc, cells } of deckBuildings) {
      let touchesBackbone = false;

      // Check if building overlaps a walkway/atrium directly on this deck
      for (const c of cells) {
        if (backboneAt.has(cellKey(c.sector, c.laneIdx))) {
          touchesBackbone = true;
          connectedBuildingIds.add(loc.id);
          break;
        }
      }

      // Collect candidate adjacent links grouped by neighbor target ID so we emit 1 clean link per pair
      const neighborContacts = new Map<
        string,
        Array<{ from: GridPoint; to: GridPoint; isBackbone: boolean; targetName: string }>
      >();

      for (const c of cells) {
        for (const [ds, dl] of dirs) {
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

        // Pick the middle contact along the shared wall for a centered doorway/skybridge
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

      // 2. Alley / connector tube via BFS through empty cells if this building doesn't touch a backbone on this deck
      if (!touchesBackbone && backboneAt.size > 0) {
        const queue: Array<{ pt: GridPoint; path: GridPoint[] }> = [];
        const visited = new Set<string>();

        for (const c of cells) {
          const k = cellKey(c.sector, c.laneIdx);
          visited.add(k);
          queue.push({ pt: c, path: [c] });
        }

        let foundPath: GridPoint[] | null = null;
        let foundTarget = '';
        const maxSteps = Math.max(0, rules.maxAlleySteps ?? 5);

        while (queue.length > 0 && !foundPath) {
          const cur = queue.shift()!;
          if (cur.path.length > maxSteps + 1) continue;

          for (const [ds, dl] of dirs) {
            const ns = wrapSector(cur.pt.sector + ds);
            const nl = cur.pt.laneIdx + dl;
            if (nl < 0 || nl >= LANES.length) continue;
            const nk = cellKey(ns, nl);
            if (visited.has(nk)) continue;

            const bbId = backboneAt.get(nk);
            if (bbId) {
              foundPath = [...cur.path, { sector: ns, laneIdx: nl }];
              foundTarget = bbId;
              break;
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

        if (foundPath && foundPath.length >= 3) {
          connectedBuildingIds.add(loc.id);
          connections.push({
            id: `alley-d${deck}-${loc.id}`,
            kind: 'alley',
            deck,
            path: foundPath,
            fromId: loc.id,
            toId: foundTarget,
            label: `${loc.name} alley tube (${foundPath.length - 1} steps)`,
          });
        }
      }
    }
  }

  // 3. Vertical lift tubes for any building that spans only D2/D4 and has no direct/alley backbone access
  if (rules.allowVerticalLifts) {
    for (const b of buildings) {
      if (connectedBuildingIds.has(b.id)) continue;
      const decks = expandDecks(b.deckStart, b.deckEnd);
      const secs = expandSectors(b.sectorStart, b.sectorEnd);
      const lanes = expandLanes(b.laneStart, b.laneEnd);
      if (decks.length === 0 || secs.length === 0 || lanes.length === 0) continue;

      // Connect from its lowest deck down to D1 or D3 (whichever is closer)
      const fromDeck = Math.min(...decks) as Deck;
      const targetDeck: Deck = fromDeck === 4 ? 3 : 1;
      if (fromDeck === targetDeck) continue;

      const midSec = secs[Math.floor(secs.length / 2)];
      const midLane = laneIndex(lanes[Math.floor(lanes.length / 2)]);
      connections.push({
        id: `lift-${b.id}-d${fromDeck}-d${targetDeck}`,
        kind: 'vertical_lift',
        deck: fromDeck,
        deckTo: targetDeck,
        path: [{ sector: midSec, laneIdx: midLane }],
        fromId: b.id,
        toId: `deck-${targetDeck}`,
        label: `${b.name} vertical lift (D${fromDeck} → D${targetDeck})`,
      });
    }
  }

  return connections;
}
