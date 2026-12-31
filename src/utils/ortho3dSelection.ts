import * as THREE from 'three';
import {
  SECTORS_COUNT,
  type Deck,
  type StationLocation,
} from '../types/station';
import {
  expandDecks,
  expandLanes,
  expandSectors,
  getSectorSegments,
  laneIndex,
} from './geometry';
import type { WalkingConnection } from './connections';

export type CreateRingBlockGeoFn = (
  rInner: number,
  rOuter: number,
  yBot: number,
  yTop: number,
  aStart: number,
  aEnd: number
) => THREE.BufferGeometry;

export interface RingSelectedInteriorParams {
  group: THREE.Group;
  locations: StationLocation[];
  connections: WalkingConnection[];
  selectedLocationId: string;
  isDark: boolean;
  highlightColor: number;
  RING_R_OUTER: number;
  DECK_THICK: number;
  RING_WIDTH: number;
  LANE_W: number;
  sectorRad: number;
  explodeStep: number;
  laneExplodeStep: number;
  sectorExplodeR: number;
  createRingBlockGeometry: CreateRingBlockGeoFn;
}

export function buildRingSelectedInterior(params: RingSelectedInteriorParams): void {
  const {
    group,
    locations,
    connections,
    selectedLocationId,
    isDark,
    highlightColor,
    RING_R_OUTER,
    DECK_THICK,
    RING_WIDTH,
    LANE_W,
    sectorRad,
    explodeStep,
    laneExplodeStep,
    sectorExplodeR,
    createRingBlockGeometry,
  } = params;

      // Selected building interior architecture (only shown for the currently selected building to avoid clutter)
      if (selectedLocationId) {
        const selLoc = locations.find(
          (l) =>
            l.id === selectedLocationId &&
            l.zone === 'ring' &&
            l.layer !== 'artery' &&
            l.layer !== 'marker' &&
            l.type !== 'marker'
        );
        if (selLoc) {
          const secs = expandSectors(selLoc.sectorStart, selLoc.sectorEnd);
          const lanes = expandLanes(selLoc.laneStart, selLoc.laneEnd);
          const decks = expandDecks(selLoc.deckStart, selLoc.deckEnd);
          if (secs.length > 0 && lanes.length > 0 && decks.length > 0) {
            const isAtrium = selLoc.layer === 'atrium' || selLoc.type === 'open_area';
            // 4.5 m structural decks fit 2 compact 2.25 m sub-floors for space-efficient types,
            // while athletics, emergency, diplomatic, medical, industrial, utility & atriums keep full 4.5 m ceilings
            const dualSubFloors =
              selLoc.type === 'building' ||
              selLoc.type === 'residential' ||
              selLoc.type === 'hospitality' ||
              selLoc.type === 'commercial' ||
              selLoc.type === 'security' ||
              selLoc.type === 'education';
            const lStart = laneIndex(lanes[0]);
            const lEnd = laneIndex(lanes[lanes.length - 1]);
            const midSec = secs[Math.floor(secs.length / 2)];
            const midLane = (lStart + lEnd) / 2;
            const segs = getSectorSegments(selLoc.sectorStart, selLoc.sectorEnd);
            const upAxis = new THREE.Vector3(0, 1, 0);

            const toRingIntPos = (sector: number, laneFloat: number, deck: Deck, deckFrac = 0.25) => {
              const r =
                RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - DECK_THICK * deckFrac + sectorExplodeR;
              const a = Math.PI / 2 - (sector - 0.5) * sectorRad;
              const y = RING_WIDTH / 2 - (laneFloat + 0.5) * LANE_W + (2.5 - laneFloat) * laneExplodeStep;
              return new THREE.Vector3(Math.cos(a) * r, y, -Math.sin(a) * r);
            };

            const floorMat = new THREE.MeshStandardMaterial({
              color: isDark ? 0x94a3b8 : 0x334155,
              transparent: true,
              opacity: isDark ? 0.28 : 0.22,
              depthWrite: false,
              side: THREE.DoubleSide,
              roughness: 0.7,
            });
            const floorEdgeMat = new THREE.LineBasicMaterial({
              color: highlightColor,
              transparent: true,
              opacity: 0.55,
            });
            const coreMat = new THREE.MeshStandardMaterial({
              color: 0x38bdf8,
              emissive: 0x0284c7,
              emissiveIntensity: 0.3,
              transparent: true,
              opacity: 0.62,
              roughness: 0.28,
            });
            const corridorMat = new THREE.MeshStandardMaterial({
              color: 0x38bdf8,
              emissive: 0x0284c7,
              emissiveIntensity: 0.3,
              transparent: true,
              opacity: 0.85,
              roughness: 0.35,
            });

            // Flat curved floor-ribbon path helper (replaces round pipes for interior corridors!)
            const addIntTube = (p1: THREE.Vector3, p2: THREE.Vector3, rad: number, mat: THREE.Material) => {
              const dir = new THREE.Vector3().subVectors(p2, p1);
              const len = dir.length();
              if (len < 0.05) return;
              // Vertical glass-framed lift cores / equipment columns render as clean rectangular prisms
              const box = new THREE.BoxGeometry(rad * 1.6, len, rad * 1.6);
              const m = new THREE.Mesh(box, mat);
              m.position.copy(p1).add(p2).multiplyScalar(0.5);
              m.quaternion.setFromUnitVectors(upAxis, dir.normalize());
              m.renderOrder = 2;
              group.add(m);
            };

            const addIntArcTube = (
              sA: number,
              sB: number,
              laneFloat: number,
              deck: Deck,
              deckFrac: number,
              rad: number,
              mat: THREE.Material
            ) => {
              let delta = sB - sA;
              if (delta > SECTORS_COUNT / 2) delta -= SECTORS_COUNT;
              if (delta < -SECTORS_COUNT / 2) delta += SECTORS_COUNT;
              if (Math.abs(delta) < 0.02) return;
              const floorFrac = deckFrac >= 0.5 ? 0.52 : 0.05;
              const rFloor =
                RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - DECK_THICK * floorFrac + sectorExplodeR;
              const aA = Math.PI / 2 - (sA - 0.5) * sectorRad;
              const aB = Math.PI / 2 - (sA + delta - 0.5) * sectorRad;
              const yMid = RING_WIDTH / 2 - (laneFloat + 0.5) * LANE_W + (2.5 - laneFloat) * laneExplodeStep;
              const halfW = Math.max(0.12, rad * 1.5);
              const geo = createRingBlockGeometry(
                rFloor - 0.035,
                rFloor,
                yMid - halfW,
                yMid + halfW,
                Math.min(aA, aB),
                Math.max(aA, aB)
              );
              const m = new THREE.Mesh(geo, mat);
              m.renderOrder = 2;
              group.add(m);
            };

            const addIntLanePath = (
              sector: number,
              lA: number,
              lB: number,
              deck: Deck,
              deckFrac: number,
              halfArcFrac: number,
              mat: THREE.Material
            ) => {
              if (Math.abs(lB - lA) < 0.02) return;
              const floorFrac = deckFrac >= 0.5 ? 0.52 : 0.05;
              const rFloor =
                RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - DECK_THICK * floorFrac + sectorExplodeR;
              const aMid = Math.PI / 2 - (sector - 0.5) * sectorRad;
              const yA = RING_WIDTH / 2 - (lA + 0.5) * LANE_W + (2.5 - lA) * laneExplodeStep;
              const yB = RING_WIDTH / 2 - (lB + 0.5) * LANE_W + (2.5 - lB) * laneExplodeStep;
              const geo = createRingBlockGeometry(
                rFloor - 0.035,
                rFloor,
                Math.min(yA, yB),
                Math.max(yA, yB),
                aMid - sectorRad * halfArcFrac,
                aMid + sectorRad * halfArcFrac
              );
              const m = new THREE.Mesh(geo, mat);
              m.renderOrder = 2;
              group.add(m);
            };

            const partitionPts: THREE.Vector3[] = [];
            const addWall = (
              sA: number,
              lA: number,
              sB: number,
              lB: number,
              d: Deck,
              hBot = 0.08,
              hTop = 0.88
            ) => {
              const p0 = toRingIntPos(sA, lA, d, hBot);
              const p1 = toRingIntPos(sB, lB, d, hBot);
              const p2 = toRingIntPos(sB, lB, d, hTop);
              const p3 = toRingIntPos(sA, lA, d, hTop);
              partitionPts.push(p0, p1, p1, p2, p2, p3, p3, p0);
            };
            const addFloorLine = (sA: number, lA: number, sB: number, lB: number, d: Deck) => {
              partitionPts.push(
                toRingIntPos(sA, lA, d, 0.12),
                toRingIntPos(sB, lB, d, 0.12)
              );
            };

            const sLo = secs[0];
            const sHi = secs[secs.length - 1];
            const sSpan = secs.length;
            const lSpan = lanes.length;

            // 1. Internal structural deck slabs + mid-deck sub-floors (2 x 2.25 m floors per 4.5 m deck)
            const subFloorMat = new THREE.MeshStandardMaterial({
              color: isDark ? 0x94a3b8 : 0x475569,
              transparent: true,
              opacity: isDark ? 0.18 : 0.14,
              depthWrite: false,
              side: THREE.DoubleSide,
              roughness: 0.75,
            });
            const yTopB = RING_WIDTH / 2 - lStart * LANE_W - 0.1 + (2.5 - midLane) * laneExplodeStep;
            const yBotB = RING_WIDTH / 2 - (lEnd + 1) * LANE_W + 0.1 + (2.5 - midLane) * laneExplodeStep;
            for (const [s0, s1] of segs) {
              const a0 = Math.PI / 2 - s1 * sectorRad;
              const a1 = Math.PI / 2 - (s0 - 1) * sectorRad;
              const aMid = (a0 + a1) / 2;
              const offX = Math.cos(aMid) * sectorExplodeR;
              const offZ = -Math.sin(aMid) * sectorExplodeR;

              for (let di = 0; di < decks.length; di++) {
                const d = decks[di];
                // Structural deck floor between decks (di > 0)
                if (di > 0) {
                  const rFloor = RING_R_OUTER - (d - 1) * (DECK_THICK + explodeStep) - 0.04;
                  if (isAtrium) {
                    for (const by of [yTopB - 0.18, yBotB + 0.18]) {
                      const balcGeo = createRingBlockGeometry(rFloor - 0.05, rFloor, by - 0.14, by + 0.14, a0, a1);
                      const balc = new THREE.Mesh(balcGeo, floorMat);
                      balc.position.set(offX, 0, offZ);
                      balc.renderOrder = 2;
                      group.add(balc);
                    }
                  } else {
                    const slabGeo = createRingBlockGeometry(rFloor - 0.05, rFloor, yBotB, yTopB, a0, a1);
                    const slab = new THREE.Mesh(slabGeo, floorMat);
                    slab.position.set(offX, 0, offZ);
                    slab.renderOrder = 2;
                    group.add(slab);
                    const slabEdges = new THREE.LineSegments(new THREE.EdgesGeometry(slabGeo, 25), floorEdgeMat);
                    slabEdges.position.set(offX, 0, offZ);
                    slabEdges.renderOrder = 2;
                    group.add(slabEdges);
                  }
                }

                // Mid-deck sub-floor at 2.25 m height inside each 4.5 m deck for dual-floor types
                if (dualSubFloors) {
                  const rSub = RING_R_OUTER - (d - 1) * (DECK_THICK + explodeStep) - DECK_THICK * 0.5;
                  if (selLoc.type === 'commercial') {
                    // Commercial mezzanine galleries along both sides, keeping central arcade open
                    const mezzDepth = Math.max(0.22, (yTopB - yBotB) * 0.34);
                    for (const [mBot, mTop] of [
                      [yTopB - mezzDepth, yTopB],
                      [yBotB, yBotB + mezzDepth],
                    ]) {
                      const mGeo = createRingBlockGeometry(rSub - 0.03, rSub, mBot, mTop, a0, a1);
                      const mMesh = new THREE.Mesh(mGeo, subFloorMat);
                      mMesh.position.set(offX, 0, offZ);
                      mMesh.renderOrder = 2;
                      group.add(mMesh);
                    }
                  } else {
                    const subGeo = createRingBlockGeometry(rSub - 0.03, rSub, yBotB, yTopB, a0, a1);
                    const subMesh = new THREE.Mesh(subGeo, subFloorMat);
                    subMesh.position.set(offX, 0, offZ);
                    subMesh.renderOrder = 2;
                    group.add(subMesh);
                  }
                }
              }
            }

            // 2. Internal vertical lift / stair core (also connects the 2 sub-floors inside a single 4.5 m deck)
            if ((decks.length >= 2 || dualSubFloors) && !isAtrium) {
              const dLo = Math.min(...decks) as Deck;
              const dHi = Math.max(...decks) as Deck;
              const coreRad =
                selLoc.type === 'medical' || selLoc.type === 'emergency'
                  ? 0.3
                  : selLoc.type === 'building'
                    ? 0.24
                    : 0.19;
              addIntTube(
                toRingIntPos(midSec, midLane, dLo, 0.12),
                toRingIntPos(midSec, midLane, dHi, 0.88),
                coreRad,
                coreMat
              );
            }

            // 3. Type-specific plausible interior architecture on each spanned deck (2 sub-floors where applicable)
            for (const d of decks) {
              const subLevels: Array<[number, number, number]> = dualSubFloors
                ? [
                    [0.06, 0.45, 0.22],
                    [0.54, 0.92, 0.7],
                  ]
                : [[0.08, 0.88, 0.35]];

              if (selLoc.type === 'commercial') {
                // Lower bazaar floor + upper mezzanine shopping galleries (curved along ring arc)
                for (const [hB, hT, hC] of subLevels) {
                  if (sSpan > 1) {
                    addIntArcTube(sLo - 0.35, sHi + 0.35, midLane, d, hC, hB < 0.5 ? 0.12 : 0.08, corridorMat);
                  }
                  for (const s of secs) {
                    if (hB < 0.5) {
                      addIntLanePath(s, lStart - 0.35, lEnd + 0.35, d, hC, 0.075, corridorMat);
                    }
                    for (const sub of [-0.32, 0.32]) {
                      if (lSpan >= 2) {
                        addWall(s + sub, lStart - 0.4, s + sub, midLane - 0.15, d, hB, hT);
                        addWall(s + sub, midLane + 0.15, s + sub, lEnd + 0.4, d, hB, hT);
                      } else {
                        addWall(s + sub, lStart - 0.4, s + sub, lStart - 0.12, d, hB, hT);
                        addWall(s + sub, lStart + 0.12, s + sub, lStart + 0.4, d, hB, hT);
                      }
                    }
                  }
                }
              } else if (selLoc.type === 'building') {
                // Space-efficient office building: 2 stacked 2.25 m office floors per deck (curved corridor)
                for (const [hB, hT, hC] of subLevels) {
                  if (sSpan > 1) {
                    addIntArcTube(sLo - 0.3, sHi + 0.3, midLane, d, hC, 0.075, corridorMat);
                  }
                  for (const s of secs) {
                    for (const sub of [-0.45, 0, 0.45]) {
                      addWall(s + sub, lStart - 0.42, s + sub, midLane - 0.12, d, hB, hT);
                      addWall(s + sub, midLane + 0.12, s + sub, lEnd + 0.42, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'residential' || selLoc.type === 'hospitality') {
                // 2 stacked apartment / hotel room tiers per 4.5 m deck (curved corridor)
                const suiteStep = selLoc.type === 'hospitality' ? [-0.35, 0.0, 0.35] : [-0.25, 0.25];
                for (const [hB, hT, hC] of subLevels) {
                  if (sSpan > 1) {
                    addIntArcTube(sLo - 0.3, sHi + 0.3, midLane, d, hC, 0.08, corridorMat);
                  }
                  for (const s of secs) {
                    for (const sub of suiteStep) {
                      addWall(s + sub, lStart - 0.42, s + sub, midLane - 0.14, d, hB, hT);
                      addWall(s + sub, midLane + 0.14, s + sub, lEnd + 0.42, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'medical') {
                // Full 4.5 m ceiling clinical spine (curved) + symmetric ward bays
                if (sSpan > 1) {
                  addIntArcTube(sLo - 0.35, sHi + 0.35, midLane, d, 0.35, 0.15, corridorMat);
                }
                for (const s of secs) {
                  addWall(s - 0.42, lStart - 0.4, s - 0.42, midLane - 0.18, d, 0.08, 0.85);
                  addWall(s - 0.42, midLane + 0.18, s - 0.42, lEnd + 0.4, d, 0.08, 0.85);
                }
              } else if (selLoc.type === 'security') {
                // 2-tier stacked detention / security gallery per deck
                for (const [hB, hT] of subLevels) {
                  for (const s of secs) {
                    addWall(s - 0.35, lStart - 0.38, s + 0.35, lStart - 0.38, d, hB, hT);
                    addWall(s - 0.35, lEnd + 0.38, s + 0.35, lEnd + 0.38, d, hB, hT);
                    addWall(s, lStart - 0.38, s, lEnd + 0.38, d, hB, hT);
                  }
                }
              } else if (selLoc.type === 'emergency') {
                // Full 4.5 m open rapid-response apparatus bay (curved launch lane)
                if (sSpan > 1) {
                  addIntArcTube(sLo - 0.35, sHi + 0.35, midLane, d, 0.35, 0.16, corridorMat);
                }
                addFloorLine(sLo - 0.4, lStart - 0.3, sHi + 0.4, lStart - 0.3, d);
                addFloorLine(sLo - 0.4, lEnd + 0.3, sHi + 0.4, lEnd + 0.3, d);
              } else if (selLoc.type === 'diplomatic') {
                // Full 4.5 m ceremonial reception hall + perimeter chancery walls
                addFloorLine(sLo - 0.25, lStart - 0.15, sHi + 0.25, lStart - 0.15, d);
                addFloorLine(sLo - 0.25, lEnd + 0.15, sHi + 0.25, lEnd + 0.15, d);
                addWall(sLo - 0.25, lStart - 0.15, sLo - 0.25, lEnd + 0.15, d, 0.08, 0.88);
                addWall(sHi + 0.25, lStart - 0.15, sHi + 0.25, lEnd + 0.15, d, 0.08, 0.88);
              } else if (selLoc.type === 'athletics') {
                // Full 4.5 m unobstructed arena / court floor
                addFloorLine(sLo - 0.38, lStart - 0.32, sHi + 0.38, lStart - 0.32, d);
                addFloorLine(sLo - 0.38, lEnd + 0.32, sHi + 0.38, lEnd + 0.32, d);
                addFloorLine(sLo - 0.38, lStart - 0.32, sLo - 0.38, lEnd + 0.32, d);
                addFloorLine(sHi + 0.38, lStart - 0.32, sHi + 0.38, lEnd + 0.32, d);
                addFloorLine(midSec, lStart - 0.32, midSec, lEnd + 0.32, d);
              } else if (selLoc.type === 'education') {
                // 2 stacked classroom/seminar tiers per deck (curved concourse)
                for (const [hB, hT, hC] of subLevels) {
                  if (sSpan > 1) {
                    addIntArcTube(sLo - 0.35, sHi + 0.35, midLane, d, hC, 0.1, corridorMat);
                  }
                  for (let i = 0; i < secs.length; i += 2) {
                    const s = secs[i];
                    addWall(s, lStart - 0.4, s, midLane - 0.16, d, hB, hT);
                    addWall(s, midLane + 0.16, s, lEnd + 0.4, d, hB, hT);
                  }
                }
              } else if (selLoc.type === 'industrial' || selLoc.type === 'utility') {
                // Full 4.5 m plant machinery / life-support tank modules
                const plantMat = new THREE.MeshStandardMaterial({
                  color: isDark ? 0x64748b : 0x475569,
                  transparent: true,
                  opacity: 0.72,
                  roughness: 0.5,
                });
                for (const s of secs) {
                  for (const ln of lanes) {
                    const li = laneIndex(ln);
                    addIntTube(
                      toRingIntPos(s, li, d, 0.15),
                      toRingIntPos(s, li, d, 0.85),
                      0.26,
                      plantMat
                    );
                  }
                }
              } else if (isAtrium && d === Math.max(...decks)) {
                for (const s of secs) {
                  partitionPts.push(
                    toRingIntPos(s, lStart - 0.42, d, 0.94),
                    toRingIntPos(s, lEnd + 0.42, d, 0.94)
                  );
                }
              }
            }

            if (partitionPts.length > 0) {
              const partGeo = new THREE.BufferGeometry().setFromPoints(partitionPts);
              const partLines = new THREE.LineSegments(
                partGeo,
                new THREE.LineBasicMaterial({
                  color: isDark ? 0xe2e8f0 : 0x1e293b,
                  transparent: true,
                  opacity: isDark ? 0.5 : 0.42,
                })
              );
              partLines.renderOrder = 2;
              group.add(partLines);
            }

            // 3. Internal spine corridors linking the central core seamlessly into each exterior connector
            const selConns = connections.filter(
              (c) => c.fromId === selLoc.id || c.toId === selLoc.id
            );
            const seenEntries = new Set<string>();
            for (const c of selConns) {
              if (!decks.includes(c.deck)) continue;
              const isFrom = c.fromId === selLoc.id;
              const entryPt = isFrom ? c.path[0] : c.path[c.path.length - 1];
              const nextPt = isFrom ? c.path[1] : c.path[c.path.length - 2];
              if (!entryPt) continue;
              const key = `${c.deck}:${entryPt.sector}:${entryPt.laneIdx}:${nextPt?.sector ?? ''}:${nextPt?.laneIdx ?? ''}`;
              if (seenEntries.has(key)) continue;
              seenEntries.add(key);

              // Flat floor-level internal hallways connecting core seamlessly to exterior doorway/alley
              addIntLanePath(midSec, midLane, entryPt.laneIdx, c.deck, 0.08, 0.08, corridorMat);
              addIntArcTube(midSec, entryPt.sector, entryPt.laneIdx, c.deck, 0.08, 0.11, corridorMat);

              if (nextPt) {
                if (c.kind === 'direct') {
                  if (entryPt.laneIdx === nextPt.laneIdx && entryPt.sector !== nextPt.sector) {
                    let delta = nextPt.sector - entryPt.sector;
                    if (delta > SECTORS_COUNT / 2) delta -= SECTORS_COUNT;
                    if (delta < -SECTORS_COUNT / 2) delta += SECTORS_COUNT;
                    const sWall = entryPt.sector + delta * 0.5;
                    addIntArcTube(entryPt.sector, sWall, entryPt.laneIdx, c.deck, 0.08, 0.11, corridorMat);
                  } else {
                    addIntLanePath(
                      entryPt.sector,
                      entryPt.laneIdx,
                      (entryPt.laneIdx + nextPt.laneIdx) / 2,
                      c.deck,
                      0.08,
                      0.08,
                      corridorMat
                    );
                  }
                }
              }
            }
          }
        }
      }

}

export interface CutawaySelectedInteriorParams {
  group: THREE.Group;
  locations: StationLocation[];
  connections: WalkingConnection[];
  selectedLocationId: string;
  isDark: boolean;
  highlightColor: number;
  windowSectors: number[];
  secW: number;
  laneD: number;
  deckH: number;
  explodeY: number;
  laneExplodeZ: number;
  sectorExplodeX: number;
  totalX: number;
  totalZ: number;
}

export function buildCutawaySelectedInterior(params: CutawaySelectedInteriorParams): void {
  const {
    group,
    locations,
    connections,
    selectedLocationId,
    isDark,
    highlightColor,
    windowSectors,
    secW,
    laneD,
    deckH,
    explodeY,
    laneExplodeZ,
    sectorExplodeX,
    totalX,
    totalZ,
  } = params;

      // Selected building interior architecture (Cutaway mode)
      if (selectedLocationId) {
        const selLoc = locations.find(
          (l) =>
            l.id === selectedLocationId &&
            l.zone === 'ring' &&
            l.layer !== 'artery' &&
            l.layer !== 'marker' &&
            l.type !== 'marker'
        );
        if (selLoc) {
          const locSecs = new Set(expandSectors(selLoc.sectorStart, selLoc.sectorEnd));
          const visIndices = windowSectors
            .map((s, idx) => (locSecs.has(s) ? idx : -1))
            .filter((idx) => idx >= 0);
          const lanes = expandLanes(selLoc.laneStart, selLoc.laneEnd);
          const decks = expandDecks(selLoc.deckStart, selLoc.deckEnd);

          if (visIndices.length > 0 && lanes.length > 0 && decks.length > 0) {
            const isAtrium = selLoc.layer === 'atrium' || selLoc.type === 'open_area';
            const dualSubFloors =
              selLoc.type === 'building' ||
              selLoc.type === 'residential' ||
              selLoc.type === 'hospitality' ||
              selLoc.type === 'commercial' ||
              selLoc.type === 'security' ||
              selLoc.type === 'education';
            const lStart = laneIndex(lanes[0]);
            const lEnd = laneIndex(lanes[lanes.length - 1]);
            const secPitch = secW + sectorExplodeX;
            const lanePitch = laneD + laneExplodeZ;
            const midIdx = visIndices[Math.floor(visIndices.length / 2)];
            const midLane = (lStart + lEnd) / 2;

            const toCutIntPos = (wIdx: number, laneFloat: number, deck: Deck, frac = 0.06) =>
              new THREE.Vector3(
                -totalX / 2 + (wIdx + 0.5) * secPitch,
                (deck - 1) * (deckH + explodeY) + deckH * frac,
                -totalZ / 2 + (laneFloat + 0.5) * lanePitch
              );

            const floorMat = new THREE.MeshStandardMaterial({
              color: isDark ? 0x94a3b8 : 0x334155,
              transparent: true,
              opacity: isDark ? 0.28 : 0.22,
              depthWrite: false,
              roughness: 0.7,
            });
            const floorEdgeMat = new THREE.LineBasicMaterial({
              color: highlightColor,
              transparent: true,
              opacity: 0.55,
            });
            const coreMat = new THREE.MeshStandardMaterial({
              color: 0x38bdf8,
              emissive: 0x0284c7,
              emissiveIntensity: 0.25,
              transparent: true,
              opacity: 0.45,
              roughness: 0.25,
              depthWrite: false,
            });
            const coreEdgeMat = new THREE.LineBasicMaterial({
              color: 0x0284c7,
              transparent: true,
              opacity: 0.85,
            });
            const corridorMat = new THREE.MeshStandardMaterial({
              color: 0x38bdf8,
              emissive: 0x0284c7,
              emissiveIntensity: 0.25,
              transparent: true,
              opacity: 0.72,
              roughness: 0.4,
              depthWrite: false,
            });

            const addCutFlatPath = (p1: THREE.Vector3, p2: THREE.Vector3, width: number, mat: THREE.Material) => {
              const dx = p2.x - p1.x;
              const dz = p2.z - p1.z;
              const len = Math.hypot(dx, dz);
              if (len < 0.05) return;
              const geo = new THREE.BoxGeometry(
                Math.abs(dx) >= Math.abs(dz) ? len + width * 0.4 : width,
                0.04,
                Math.abs(dz) > Math.abs(dx) ? len + width * 0.4 : width
              );
              const m = new THREE.Mesh(geo, mat);
              m.position.set((p1.x + p2.x) / 2, p1.y, (p1.z + p2.z) / 2);
              m.renderOrder = 2;
              group.add(m);
            };

            const addCutBoxPrism = (
              pBot: THREE.Vector3,
              pTop: THREE.Vector3,
              size: number,
              mat: THREE.Material,
              edgeMat?: THREE.LineBasicMaterial
            ) => {
              const h = Math.abs(pTop.y - pBot.y);
              if (h < 0.05) return;
              const geo = new THREE.BoxGeometry(size, h, size);
              const m = new THREE.Mesh(geo, mat);
              m.position.set(pBot.x, (pBot.y + pTop.y) / 2, pBot.z);
              m.renderOrder = 2;
              group.add(m);
              if (edgeMat) {
                const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
                edges.position.copy(m.position);
                edges.renderOrder = 2;
                group.add(edges);
              }
            };

            const xMin = -totalX / 2 + visIndices[0] * secPitch + 0.08;
            const xMax = -totalX / 2 + (visIndices[visIndices.length - 1] + 1) * secPitch - 0.08;
            const zMin = -totalZ / 2 + lStart * lanePitch + 0.1;
            const zMax = -totalZ / 2 + (lEnd + 1) * lanePitch - 0.1;
            const spanX = Math.max(0.2, xMax - xMin);
            const spanZ = Math.max(0.2, zMax - zMin);

            // 1. Internal structural deck slabs + mid-deck 2.25 m sub-floors
            const subFloorMat = new THREE.MeshStandardMaterial({
              color: isDark ? 0x94a3b8 : 0x475569,
              transparent: true,
              opacity: isDark ? 0.18 : 0.14,
              depthWrite: false,
              roughness: 0.75,
            });
            for (let di = 0; di < decks.length; di++) {
              const d = decks[di];
              if (di > 0) {
                const yFloor = (d - 1) * (deckH + explodeY) + 0.04;
                if (isAtrium) {
                  for (const bz of [zMin + 0.18, zMax - 0.18]) {
                    const bGeo = new THREE.BoxGeometry(spanX, 0.06, 0.28);
                    const bMesh = new THREE.Mesh(bGeo, floorMat);
                    bMesh.position.set((xMin + xMax) / 2, yFloor, bz);
                    bMesh.renderOrder = 2;
                    group.add(bMesh);
                  }
                } else {
                  const sGeo = new THREE.BoxGeometry(spanX, 0.06, spanZ);
                  const sMesh = new THREE.Mesh(sGeo, floorMat);
                  sMesh.position.set((xMin + xMax) / 2, yFloor, (zMin + zMax) / 2);
                  sMesh.renderOrder = 2;
                  group.add(sMesh);
                  const sEdges = new THREE.LineSegments(new THREE.EdgesGeometry(sGeo), floorEdgeMat);
                  sEdges.position.copy(sMesh.position);
                  sEdges.renderOrder = 2;
                  group.add(sEdges);
                }
              }

              if (dualSubFloors) {
                const ySub = (d - 1) * (deckH + explodeY) + deckH * 0.5;
                if (selLoc.type === 'commercial') {
                  const mezzD = Math.max(0.24, spanZ * 0.34);
                  for (const mz of [zMin + mezzD / 2, zMax - mezzD / 2]) {
                    const mGeo = new THREE.BoxGeometry(spanX, 0.04, mezzD);
                    const mMesh = new THREE.Mesh(mGeo, subFloorMat);
                    mMesh.position.set((xMin + xMax) / 2, ySub, mz);
                    mMesh.renderOrder = 2;
                    group.add(mMesh);
                  }
                } else {
                  const subGeo = new THREE.BoxGeometry(spanX, 0.04, spanZ);
                  const subMesh = new THREE.Mesh(subGeo, subFloorMat);
                  subMesh.position.set((xMin + xMax) / 2, ySub, (zMin + zMax) / 2);
                  subMesh.renderOrder = 2;
                  group.add(subMesh);
                }
              }
            }

            // 2. Central rectangular glass-framed vertical lift core
            if ((decks.length >= 2 || dualSubFloors) && !isAtrium) {
              const dLo = Math.min(...decks) as Deck;
              const dHi = Math.max(...decks) as Deck;
              const coreSize =
                selLoc.type === 'medical' || selLoc.type === 'emergency'
                  ? 0.44
                  : selLoc.type === 'building'
                    ? 0.36
                    : 0.3;
              addCutBoxPrism(
                toCutIntPos(midIdx, midLane, dLo, 0.06),
                toCutIntPos(midIdx, midLane, dHi, 0.92),
                coreSize,
                coreMat,
                coreEdgeMat
              );
            }

            // 2b. Type-specific plausible interior layout in Cutaway mode (2 sub-floors where applicable)
            const cutPartPts: THREE.Vector3[] = [];
            const addCutWall = (
              wA: number,
              lA: number,
              wB: number,
              lB: number,
              d: Deck,
              hBot = 0.08,
              hTop = 0.86
            ) => {
              const p0 = toCutIntPos(wA, lA, d, hBot);
              const p1 = toCutIntPos(wB, lB, d, hBot);
              const p2 = toCutIntPos(wB, lB, d, hTop);
              const p3 = toCutIntPos(wA, lA, d, hTop);
              cutPartPts.push(p0, p1, p1, p2, p2, p3, p3, p0);
            };
            const addCutFloorLine = (wA: number, lA: number, wB: number, lB: number, d: Deck) => {
              cutPartPts.push(toCutIntPos(wA, lA, d, 0.12), toCutIntPos(wB, lB, d, 0.12));
            };
            const wFirst = visIndices[0];
            const wLast = visIndices[visIndices.length - 1];

            for (const d of decks) {
              const subLevels: Array<[number, number, number]> = dualSubFloors
                ? [
                    [0.06, 0.45, 0.07],
                    [0.54, 0.92, 0.54],
                  ]
                : [[0.08, 0.88, 0.07]];

              if (selLoc.type === 'commercial') {
                for (const [hB, hT, hC] of subLevels) {
                  if (visIndices.length > 1) {
                    addCutFlatPath(
                      toCutIntPos(wFirst - 0.35, midLane, d, hC),
                      toCutIntPos(wLast + 0.35, midLane, d, hC),
                      hB < 0.5 ? 0.28 : 0.2,
                      corridorMat
                    );
                  }
                  for (const wi of visIndices) {
                    if (hB < 0.5) {
                      addCutFlatPath(
                        toCutIntPos(wi, lStart - 0.35, d, hC),
                        toCutIntPos(wi, lEnd + 0.35, d, hC),
                        0.2,
                        corridorMat
                      );
                    }
                    for (const sub of [-0.32, 0.32]) {
                      addCutWall(wi + sub, lStart - 0.4, wi + sub, midLane - 0.14, d, hB, hT);
                      addCutWall(wi + sub, midLane + 0.14, wi + sub, lEnd + 0.4, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'building') {
                for (const [hB, hT, hC] of subLevels) {
                  if (visIndices.length > 1) {
                    addCutFlatPath(
                      toCutIntPos(wFirst - 0.3, midLane, d, hC),
                      toCutIntPos(wLast + 0.3, midLane, d, hC),
                      0.18,
                      corridorMat
                    );
                  }
                  for (const wi of visIndices) {
                    for (const sub of [-0.42, 0, 0.42]) {
                      addCutWall(wi + sub, lStart - 0.42, wi + sub, midLane - 0.12, d, hB, hT);
                      addCutWall(wi + sub, midLane + 0.12, wi + sub, lEnd + 0.42, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'residential' || selLoc.type === 'hospitality') {
                const suiteStep = selLoc.type === 'hospitality' ? [-0.35, 0, 0.35] : [-0.25, 0.25];
                for (const [hB, hT, hC] of subLevels) {
                  if (visIndices.length > 1) {
                    addCutFlatPath(
                      toCutIntPos(wFirst - 0.3, midLane, d, hC),
                      toCutIntPos(wLast + 0.3, midLane, d, hC),
                      0.2,
                      corridorMat
                    );
                  }
                  for (const wi of visIndices) {
                    for (const sub of suiteStep) {
                      addCutWall(wi + sub, lStart - 0.42, wi + sub, midLane - 0.14, d, hB, hT);
                      addCutWall(wi + sub, midLane + 0.14, wi + sub, lEnd + 0.42, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'medical' || selLoc.type === 'education') {
                for (const [hB, hT, hC] of subLevels) {
                  if (visIndices.length > 1) {
                    addCutFlatPath(
                      toCutIntPos(wFirst - 0.35, midLane, d, hC),
                      toCutIntPos(wLast + 0.35, midLane, d, hC),
                      selLoc.type === 'medical' ? 0.32 : 0.24,
                      corridorMat
                    );
                  }
                  for (const wi of visIndices) {
                    addCutWall(wi - 0.4, lStart - 0.4, wi - 0.4, midLane - 0.16, d, hB, hT);
                    addCutWall(wi - 0.4, midLane + 0.16, wi - 0.4, lEnd + 0.4, d, hB, hT);
                  }
                }
              } else if (selLoc.type === 'athletics') {
                addCutFloorLine(wFirst - 0.38, lStart - 0.32, wLast + 0.38, lStart - 0.32, d);
                addCutFloorLine(wFirst - 0.38, lEnd + 0.32, wLast + 0.38, lEnd + 0.32, d);
                addCutFloorLine(midIdx, lStart - 0.32, midIdx, lEnd + 0.32, d);
              } else if (selLoc.type === 'industrial' || selLoc.type === 'utility') {
                const plantMat = new THREE.MeshStandardMaterial({
                  color: isDark ? 0x64748b : 0x475569,
                  transparent: true,
                  opacity: 0.72,
                  roughness: 0.5,
                });
                for (const wi of visIndices) {
                  for (const ln of lanes) {
                    addCutBoxPrism(
                      toCutIntPos(wi, laneIndex(ln), d, 0.12),
                      toCutIntPos(wi, laneIndex(ln), d, 0.85),
                      0.44,
                      plantMat
                    );
                  }
                }
              }
            }

            if (cutPartPts.length > 0) {
              const partGeo = new THREE.BufferGeometry().setFromPoints(cutPartPts);
              const partLines = new THREE.LineSegments(
                partGeo,
                new THREE.LineBasicMaterial({
                  color: isDark ? 0xe2e8f0 : 0x1e293b,
                  transparent: true,
                  opacity: isDark ? 0.5 : 0.42,
                })
              );
              partLines.renderOrder = 2;
              group.add(partLines);
            }

            // 3. Flat floor-level internal hallways linking the central core seamlessly into each exterior connector
            const selConns = connections.filter(
              (c) => c.fromId === selLoc.id || c.toId === selLoc.id
            );
            const seenEntries = new Set<string>();
            for (const c of selConns) {
              if (!decks.includes(c.deck)) continue;
              const isFrom = c.fromId === selLoc.id;
              const entryPt = isFrom ? c.path[0] : c.path[c.path.length - 1];
              const nextPt = isFrom ? c.path[1] : c.path[c.path.length - 2];
              if (!entryPt) continue;
              const eIdx = windowSectors.indexOf(entryPt.sector);
              if (eIdx < 0) continue;
              const key = `${c.deck}:${eIdx}:${entryPt.laneIdx}:${nextPt?.sector ?? ''}:${nextPt?.laneIdx ?? ''}`;
              if (seenEntries.has(key)) continue;
              seenEntries.add(key);

              const hubPos = toCutIntPos(midIdx, midLane, c.deck, 0.06);
              const cornerPos = toCutIntPos(midIdx, entryPt.laneIdx, c.deck, 0.06);
              const entPos = toCutIntPos(eIdx, entryPt.laneIdx, c.deck, 0.06);
              addCutFlatPath(hubPos, cornerPos, 0.24, corridorMat);
              addCutFlatPath(cornerPos, entPos, 0.24, corridorMat);

              if (nextPt && c.kind === 'direct') {
                const nIdx = windowSectors.indexOf(nextPt.sector);
                if (nIdx >= 0) {
                  const extPos = toCutIntPos(nIdx, nextPt.laneIdx, c.deck, 0.06);
                  const wallMid = entPos.clone().add(extPos).multiplyScalar(0.5);
                  addCutFlatPath(entPos, wallMid, 0.24, corridorMat);
                }
              }
            }
          }
        }
      }

}
