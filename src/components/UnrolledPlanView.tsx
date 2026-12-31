import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LANES,
  LOCATION_TYPE_STYLES,
  SPOKES,
  STATION_SPECS,
  type Deck,
  type Lane,
  type LocationType,
  type StationLocation,
} from '../types/station';
import { SvgScaleBar } from './SvgScaleBar';
import {
  expandLanes,
  formatCoordSummary,
  getArteryPassageMode,
  getSectorSegments,
  getShortLabel,
  isRingWide,
  isTransverseArtery,
  laneIndex,
  locationCoversDeck,
  type ArteryPassageMode,
} from '../utils/geometry';
import type { WalkingConnection } from '../utils/connections';
import type { SharedTrafficSim } from '../hooks/useSharedTrafficSim';

export interface DragSelection {
  sectorStart: number;
  sectorEnd: number;
  laneStart: Lane;
  laneEnd: Lane;
}

export type LabelMode = 'inline' | 'balloons' | 'off';

interface UnrolledPlanViewProps {
  locations: StationLocation[];
  activeDeck: Deck | 'all';
  layoutMode: 'split' | 'strip';
  toolMode: 'block' | 'marker';
  labelMode: LabelMode;
  showBulkheads: boolean;
  showArteries: boolean;
  editArteries: boolean;
  showConnections: boolean;
  connections: WalkingConnection[];
  trafficSim: SharedTrafficSim;
  showMarkers: boolean;
  selectedLocationId: string | null;
  activeSector: number;
  pinnedSector: number;
  typeFilter?: LocationType | null;
  onSelectLocation: (id: string | null) => void;
  onHoverSector: (sector: number | null) => void;
  onPinSector: (sector: number) => void;
  onDragCreate: (sel: DragSelection) => void;
  onPlaceMarker: (sector: number, lane: Lane) => void;
  readOnly?: boolean;
  svgRef?: React.RefObject<SVGSVGElement>;
}

const CELL_W_SPLIT = 36;
const CELL_W_STRIP = 24;
const CELL_H = 26;
const MARGIN_LEFT = 36;
const MARGIN_TOP_BASE = 34;
const MARGIN_TOP_BALLOONS = 86;
const MARGIN_RIGHT = 24;
const STRIP_GAP_BASE = 54;
const STRIP_GAP_BALLOONS = 152;
const PILL_H = 16;
const PILL_GAP_X = 6;
const PILL_ROW_STEP = 20;

interface BalloonAnchor {
  id: string;
  shortLabel: string;
  pillW: number;
  name: string;
  coords: string;
  color: string;
  isMarker: boolean;
  sector: number;
  anchorX: number;
  anchorY: number;
  side: 'top' | 'bottom';
}

interface PlacedBalloon extends BalloonAnchor {
  bx: number;
  by: number;
  elbowY: number;
}

/**
 * Multi-row greedy packer for variable-width short-name pill balloons.
 * Keeps each pill near its natural anchorX while guaranteeing zero overlap.
 */
function placeBalloonsForSide(
  items: BalloonAnchor[],
  stripW: number,
  stripH: number,
  side: 'top' | 'bottom'
): PlacedBalloon[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.anchorX - b.anchorX || a.shortLabel.localeCompare(b.shortLabel));
  const rowRightEdges: number[] = [-Infinity, -Infinity, -Infinity, -Infinity];

  return sorted.map((it) => {
    const half = it.pillW / 2;
    const desiredX = Math.max(half + 2, Math.min(stripW - half - 2, it.anchorX));

    // Pick the closest row where this pill fits at desiredX without overlap
    let chosenRow = -1;
    let bx = desiredX;
    for (let r = 0; r < rowRightEdges.length; r++) {
      if (desiredX - half >= rowRightEdges[r] + PILL_GAP_X) {
        chosenRow = r;
        break;
      }
    }

    // If all rows are busy at desiredX, choose the row with the earliest free edge
    if (chosenRow === -1) {
      let minEdge = Infinity;
      for (let r = 0; r < rowRightEdges.length; r++) {
        if (rowRightEdges[r] < minEdge) {
          minEdge = rowRightEdges[r];
          chosenRow = r;
        }
      }
      bx = Math.min(stripW - half - 2, Math.max(desiredX, rowRightEdges[chosenRow] + PILL_GAP_X + half));
    }

    rowRightEdges[chosenRow] = bx + half;
    const by =
      side === 'top'
        ? -38 - chosenRow * PILL_ROW_STEP
        : stripH + 46 + chosenRow * PILL_ROW_STEP;
    const elbowY = side === 'top' ? -24 : stripH + 34;

    return {
      ...it,
      bx,
      by,
      elbowY,
    };
  });
}

interface DragState {
  startSector: number;
  endSector: number;
  startLaneIdx: number;
  endLaneIdx: number;
  /** Remember which block/artery was under pointerDown so a non-drag click still selects it */
  hitLocationId: string | null;
}

const UnrolledPlanViewInner: React.FC<UnrolledPlanViewProps> = ({
  locations,
  activeDeck,
  layoutMode,
  toolMode,
  labelMode,
  showBulkheads,
  showArteries,
  editArteries,
  showConnections,
  connections,
  trafficSim,
  showMarkers,
  selectedLocationId,
  activeSector,
  pinnedSector,
  typeFilter = null,
  onSelectLocation,
  onHoverSector,
  onPinSector,
  onDragCreate,
  onPlaceMarker,
  readOnly = false,
  svgRef,
}) => {
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hoveredLocId, setHoveredLocId] = useState<string | null>(null);
  const [pinnedCell, setPinnedCell] = useState<{ sector: number; lIdx: number } | null>(null);
  const [balloonScope, setBalloonScope] = useState<'nearby' | 'all' | 'selected'>('nearby');
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const simLayerRef = useRef<SVGGElement | null>(null);
  const activeDeckRef = useRef<Deck | 'all'>(activeDeck);
  activeDeckRef.current = activeDeck;
  const showArteriesRef = useRef<boolean>(showArteries);
  showArteriesRef.current = showArteries;
  const renderSimTickRef = useRef<((sim: typeof trafficSim.simRef.current) => void) | null>(null);

  const cellW = layoutMode === 'split' ? CELL_W_SPLIT : CELL_W_STRIP;
  const cols = layoutMode === 'split' ? 24 : 48;
  const stripW = cols * cellW;
  const stripH = LANES.length * CELL_H;
  const useBalloons = labelMode === 'balloons';
  const marginTop = useBalloons ? MARGIN_TOP_BALLOONS : MARGIN_TOP_BASE;
  const stripGap = useBalloons ? STRIP_GAP_BALLOONS : STRIP_GAP_BASE;

  const strips = useMemo(
    () =>
      layoutMode === 'split'
        ? [
            { label: 'SECTORS 01–24 (0°–180° | 0–702 m)', start: 1, end: 24, yOffset: marginTop },
            {
              label: 'SECTORS 25–48 (180°–360° | 702–1,405 m)',
              start: 25,
              end: 48,
              yOffset: marginTop + stripH + stripGap,
            },
          ]
        : [{ label: 'SECTORS 01–48 (0°–360° | 0–1,404.7 m)', start: 1, end: 48, yOffset: marginTop }],
    [layoutMode, stripH, marginTop, stripGap]
  );
  const stripsRef = useRef(strips);
  stripsRef.current = strips;
  const cellWRef = useRef(cellW);
  cellWRef.current = cellW;

  // Separate structures, arteries, and markers for clean z-ordering
  const visibleLocations = useMemo(() => {
    const ringLocs = locations.filter(
      (l) => l.zone === 'ring' && locationCoversDeck(l, activeDeck)
    );
    const markers = showMarkers
      ? ringLocs.filter((l) => l.layer === 'marker' || l.type === 'marker')
      : [];
    const nonMarkers = ringLocs.filter((l) => l.layer !== 'marker' && l.type !== 'marker');
    const structures = nonMarkers.filter((l) => l.layer !== 'artery');
    const arteries = showArteries ? nonMarkers.filter((l) => l.layer === 'artery') : [];
    return { structures, arteries, markers };
  }, [locations, activeDeck, showArteries, showMarkers]);

  const totalW = MARGIN_LEFT + stripW + MARGIN_RIGHT;
  const totalH = strips[strips.length - 1].yOffset + stripH + (useBalloons ? 104 : 34);

  // Precompute batched 2D connection geometry per strip (independent of activeSector/hoveredLocId/drag!)
  const connectionsByStrip = useMemo(() => {
    const out = new Map<string, { dNormal: string; dActive: string; nonDirect: WalkingConnection[] }>();
    if (!showConnections) return out;
    const deckConns = connections.filter((c) => {
      if (activeDeck === 'all') return true;
      if (c.kind === 'vertical_lift' && c.deckTo != null) {
        return (
          activeDeck >= Math.min(c.deck, c.deckTo) &&
          activeDeck <= Math.max(c.deck, c.deckTo)
        );
      }
      return c.deck === activeDeck;
    });

    for (const strip of strips) {
      const directNormalSegs: string[] = [];
      const directActiveSegs: string[] = [];
      const nonDirect: WalkingConnection[] = [];

      for (const conn of deckConns) {
        if (conn.kind === 'direct' && conn.path.length === 2) {
          const [a, b] = conn.path;
          if (
            a.sector < strip.start ||
            a.sector > strip.end ||
            b.sector < strip.start ||
            b.sector > strip.end ||
            Math.abs(a.sector - b.sector) > 1
          ) {
            continue;
          }
          const ax = (a.sector - strip.start + 0.5) * cellW;
          const ay = (a.laneIdx + 0.5) * CELL_H;
          const bx = (b.sector - strip.start + 0.5) * cellW;
          const by = (b.laneIdx + 0.5) * CELL_H;
          const mx = (ax + bx) / 2;
          const my = (ay + by) / 2;
          const dx = (bx - ax) * 0.24;
          const dy = (by - ay) * 0.24;
          const seg = `M${(mx - dx).toFixed(1)},${(my - dy).toFixed(1)}L${(mx + dx).toFixed(1)},${(my + dy).toFixed(1)}`;
          const isRelated =
            selectedLocationId != null &&
            (conn.fromId === selectedLocationId || conn.toId === selectedLocationId);
          if (isRelated) directActiveSegs.push(seg);
          else directNormalSegs.push(seg);
        } else {
          nonDirect.push(conn);
        }
      }
      out.set(strip.label, {
        dNormal: directNormalSegs.join(''),
        dActive: directActiveSegs.join(''),
        nonDirect,
      });
    }
    return out;
  }, [showConnections, connections, activeDeck, strips, cellW, selectedLocationId]);

  // Precompute packed callout balloons per strip (independent of activeSector hover and drag!)
  const placedBalloonsByStrip = useMemo(() => {
    const out = new Map<string, PlacedBalloon[]>();
    if (!useBalloons) return out;

    const inBalloonScope = (locId: string, locType: LocationType, midSec: number) => {
      if (locId === selectedLocationId || locId === hoveredLocId) return true;
      if (typeFilter && locType !== typeFilter) return false;
      if (balloonScope === 'selected') return false;
      if (balloonScope === 'nearby') {
        let dSec = Math.abs(midSec - pinnedSector);
        dSec = Math.min(dSec, 48 - dSec);
        return dSec <= 3;
      }
      return true;
    };

    for (const strip of strips) {
      const topAnchors: BalloonAnchor[] = [];
      const bottomAnchors: BalloonAnchor[] = [];
      const markerCellCounts = new Map<string, number>();

      for (const loc of visibleLocations.structures) {
        const lanes = expandLanes(loc.laneStart, loc.laneEnd);
        if (lanes.length === 0) continue;
        const lStart = laneIndex(lanes[0]);
        const lEnd = laneIndex(lanes[lanes.length - 1]);
        const midLane = (lStart + lEnd + 1) / 2;
        const side: 'top' | 'bottom' = midLane <= 3 ? 'top' : 'bottom';
        const segs = getSectorSegments(loc.sectorStart, loc.sectorEnd);
        const shortLabel = getShortLabel(loc, 14);
        const pillW = Math.max(30, shortLabel.length * 5.6 + 12);

        for (const [segS, segE] of segs) {
          const visS = Math.max(segS, strip.start);
          const visE = Math.min(segE, strip.end);
          if (visS > visE) continue;
          const midSec = Math.round((visS + visE) / 2);
          if (!inBalloonScope(loc.id, loc.type, midSec)) continue;
          const ax = ((visS + visE + 1) / 2 - strip.start) * cellW;
          const ay = side === 'top' ? lStart * CELL_H + 5 : (lEnd + 1) * CELL_H - 5;
          const item: BalloonAnchor = {
            id: loc.id,
            shortLabel,
            pillW,
            name: loc.name,
            coords: formatCoordSummary(loc),
            color: LOCATION_TYPE_STYLES[loc.type].stroke,
            isMarker: false,
            sector: visS,
            anchorX: ax,
            anchorY: ay,
            side,
          };
          if (side === 'top') topAnchors.push(item);
          else bottomAnchors.push(item);
        }
      }

      for (const loc of visibleLocations.markers) {
        const sec = loc.sectorStart;
        if (sec == null || sec < strip.start || sec > strip.end) continue;
        if (!inBalloonScope(loc.id, loc.type, sec)) continue;
        const lIdx = laneIndex(loc.laneStart);
        if (lIdx < 0) continue;

        const cellKey = `${sec}:${lIdx}`;
        const dupIdx = markerCellCounts.get(cellKey) ?? 0;
        markerCellCounts.set(cellKey, dupIdx + 1);
        const offsetX =
          dupIdx === 0 ? 0 : (dupIdx % 2 === 1 ? 1 : -1) * Math.ceil(dupIdx / 2) * 7;

        const ax = (sec - strip.start + 0.5) * cellW + offsetX;
        const ay = (lIdx + 0.5) * CELL_H;
        const side: 'top' | 'bottom' = lIdx < 3 ? 'top' : 'bottom';
        const shortLabel = getShortLabel(loc, 14);
        const pillW = Math.max(30, shortLabel.length * 5.6 + 12);
        const item: BalloonAnchor = {
          id: loc.id,
          shortLabel,
          pillW,
          name: loc.name,
          coords: formatCoordSummary(loc),
          color: LOCATION_TYPE_STYLES[loc.type].fill,
          isMarker: true,
          sector: sec,
          anchorX: ax,
          anchorY: ay,
          side,
        };
        if (side === 'top') topAnchors.push(item);
        else bottomAnchors.push(item);
      }

      const placed = [
        ...placeBalloonsForSide(topAnchors, stripW, stripH, 'top'),
        ...placeBalloonsForSide(bottomAnchors, stripW, stripH, 'bottom'),
      ].sort((a, b) => {
        const aAct = a.id === selectedLocationId || a.id === hoveredLocId ? 1 : 0;
        const bAct = b.id === selectedLocationId || b.id === hoveredLocId ? 1 : 0;
        return aAct - bAct;
      });
      out.set(strip.label, placed);
    }
    return out;
  }, [
    useBalloons,
    strips,
    visibleLocations,
    cellW,
    stripW,
    stripH,
    balloonScope,
    pinnedSector,
    selectedLocationId,
    hoveredLocId,
    typeFilter,
  ]);

  // Imperative 60fps SVG overlay synced with the shared station traffic simulation
  useEffect(() => {
    const g = simLayerRef.current;
    if (!g) return;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    while (g.firstChild) g.removeChild(g.firstChild);

    const simInit = trafficSim.simRef.current;
    const pedEls: SVGCircleElement[] = simInit.pedestrians.map((p) => {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('r', p.isInterior ? '2.2' : '2.0');
      c.setAttribute('fill', p.isInterior ? '#0284c7' : '#d97706');
      c.setAttribute('stroke', '#ffffff');
      c.setAttribute('stroke-width', '0.5');
      g.appendChild(c);
      return c;
    });

    const tramEls: SVGRectElement[] = [];
    for (const tram of simInit.trams) {
      const fill =
        tram.kind === 'secondary' ? '#0ea5e9' : tram.kind === 'cargo' ? '#f97316' : '#ef4444';
      const stroke =
        tram.kind === 'secondary' ? '#0369a1' : tram.kind === 'cargo' ? '#9a3412' : '#7f1d1d';
      for (let cIdx = 0; cIdx < 2; cIdx++) {
        const r = document.createElementNS(SVG_NS, 'rect');
        r.setAttribute('width', tram.kind === 'secondary' ? '7' : '8');
        r.setAttribute('height', '3.8');
        r.setAttribute('rx', '1.2');
        r.setAttribute('fill', fill);
        r.setAttribute('stroke', stroke);
        r.setAttribute('stroke-width', '0.6');
        g.appendChild(r);
        tramEls.push(r);
      }
    }

    const elevEls: SVGRectElement[] = simInit.spokeElevators.map(() => {
      const r = document.createElementNS(SVG_NS, 'rect');
      r.setAttribute('width', '5.5');
      r.setAttribute('height', '5.5');
      r.setAttribute('rx', '1.2');
      r.setAttribute('fill', '#38bdf8');
      r.setAttribute('stroke', '#0369a1');
      r.setAttribute('stroke-width', '0.8');
      g.appendChild(r);
      return r;
    });

    const mapPoint = (secRaw: number, lane: number): [number, number] | null => {
      let s = secRaw;
      if (s > 48.5) s -= 48;
      const curStrips = stripsRef.current;
      const curCellW = cellWRef.current;
      for (const st of curStrips) {
        if (s >= st.start - 0.5 && s <= st.end + 0.5) {
          const x = MARGIN_LEFT + (s - st.start + 0.5) * curCellW;
          const y = st.yOffset + (lane + 0.5) * CELL_H;
          return [x, y];
        }
      }
      return null;
    };

    const pedVis = new Uint8Array(pedEls.length).fill(2);
    const pedInt = new Uint8Array(pedEls.length);
    for (let i = 0; i < pedEls.length; i++) pedInt[i] = simInit.pedestrians[i].isInterior ? 1 : 0;
    const tramVis = new Uint8Array(tramEls.length).fill(2);
    const elevVis = new Uint8Array(elevEls.length).fill(2);

    const renderTick = (sim: typeof simInit) => {
      const curDeck = activeDeckRef.current;
      const curShowArteries = showArteriesRef.current;
      for (let i = 0; i < pedEls.length && i < sim.pedestrians.length; i++) {
        const ped = sim.pedestrians[i];
        const pt = sim.getPedestrianPoint(ped);
        const el = pedEls[i];
        if (curDeck !== 'all' && Math.round(pt.deck) !== curDeck) {
          if (pedVis[i] !== 0) {
            pedVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
          continue;
        }
        const pos = mapPoint(pt.sector, pt.lane);
        if (!pos) {
          if (pedVis[i] !== 0) {
            pedVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
        } else {
          if (pedVis[i] !== 1) {
            pedVis[i] = 1;
            el.setAttribute('visibility', 'visible');
          }
          el.setAttribute('cx', pos[0].toFixed(1));
          el.setAttribute('cy', pos[1].toFixed(1));
          const flag = ped.isInterior ? 1 : 0;
          if (pedInt[i] !== flag) {
            pedInt[i] = flag;
            el.setAttribute('fill', ped.isInterior ? '#0284c7' : '#d97706');
            el.setAttribute('r', ped.isInterior ? '2.3' : '2.0');
          }
        }
      }

      let tIdx = 0;
      for (const tram of sim.trams) {
        const showThisTram = curShowArteries && (curDeck === 'all' || curDeck === tram.deck);
        for (const carOff of [-0.14, 0.14]) {
          const curIdx = tIdx++;
          const el = tramEls[curIdx];
          if (!el) continue;
          if (!showThisTram) {
            if (tramVis[curIdx] !== 0) {
              tramVis[curIdx] = 0;
              el.setAttribute('visibility', 'hidden');
            }
            continue;
          }
          const sCar =
            tram.minSector != null
              ? Math.max(tram.minSector, Math.min(tram.maxSector ?? tram.minSector, tram.sector + carOff * tram.dir))
              : ((tram.sector + carOff * tram.dir - 1 + 48) % 48) + 1;
          const pos = mapPoint(sCar, tram.lane + tram.laneOffset);
          if (!pos) {
            if (tramVis[curIdx] !== 0) {
              tramVis[curIdx] = 0;
              el.setAttribute('visibility', 'hidden');
            }
          } else {
            if (tramVis[curIdx] !== 1) {
              tramVis[curIdx] = 1;
              el.setAttribute('visibility', 'visible');
            }
            el.setAttribute('x', (pos[0] - 4).toFixed(1));
            el.setAttribute('y', (pos[1] - 1.9).toFixed(1));
          }
        }
      }

      for (let i = 0; i < elevEls.length && i < sim.spokeElevators.length; i++) {
        const ev = sim.spokeElevators[i];
        const el = elevEls[i];
        const sp = SPOKES.find((s) => s.angleDeg === ev.spokeAngleDeg);
        if (!sp || ev.radialT < 0.7) {
          if (elevVis[i] !== 0) {
            elevVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
          continue;
        }
        const carDeck = Math.max(1, Math.min(4, Math.round(1 + ((1 - ev.radialT) / 0.28) * 3)));
        if (curDeck !== 'all' && carDeck !== curDeck) {
          if (elevVis[i] !== 0) {
            elevVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
          continue;
        }
        const pos = mapPoint(sp.progradeSector - 0.5, 2.5 + ev.sideOffset * 0.8);
        if (!pos) {
          if (elevVis[i] !== 0) {
            elevVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
        } else {
          if (elevVis[i] !== 1) {
            elevVis[i] = 1;
            el.setAttribute('visibility', 'visible');
          }
          el.setAttribute('x', (pos[0] - 2.75).toFixed(1));
          el.setAttribute('y', (pos[1] - 2.75).toFixed(1));
        }
      }
    };

    renderSimTickRef.current = renderTick;
    return trafficSim.subscribe(renderTick);
  }, [trafficSim, trafficSim.version]);

  // Immediately refresh existing sim SVG nodes on deck/layout/artery toggle (zero DOM recreation!)
  useEffect(() => {
    renderSimTickRef.current?.(trafficSim.simRef.current);
  }, [strips, cellW, activeDeck, showArteries, trafficSim]);

  const getCellFromMouseEvent = (
    e: React.MouseEvent<SVGSVGElement>
  ): { sector: number; lIdx: number } | null => {
    const svg = e.currentTarget;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const local = pt.matrixTransform(ctm.inverse());

    const col = Math.floor((local.x - MARGIN_LEFT) / cellW);
    if (col < 0 || col >= cols) return null;

    for (const strip of strips) {
      if (local.y >= strip.yOffset && local.y < strip.yOffset + stripH) {
        const lIdx = Math.floor((local.y - strip.yOffset) / CELL_H);
        if (lIdx >= 0 && lIdx < LANES.length) {
          return { sector: strip.start + col, lIdx };
        }
      }
    }
    return null;
  };

  const startDragAt = (sector: number, lIdx: number, hitLocationId: string | null = null) => {
    if (readOnly) {
      setPinnedCell({ sector, lIdx });
      onPinSector(sector);
      if (hitLocationId) onSelectLocation(hitLocationId);
      return;
    }
    setDrag({
      startSector: sector,
      endSector: sector,
      startLaneIdx: lIdx,
      endLaneIdx: lIdx,
      hitLocationId,
    });
  };

  const handleCellMouseDown = (e: React.MouseEvent, sector: number, lIdx: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (readOnly) {
      setPinnedCell({ sector, lIdx });
      onPinSector(sector);
      return;
    }
    if (toolMode === 'marker') {
      setPinnedCell({ sector, lIdx });
      onPinSector(sector);
      onPlaceMarker(sector, LANES[lIdx]);
      return;
    }
    setPinnedCell({ sector, lIdx });
    startDragAt(sector, lIdx, null);
  };

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const cell = getCellFromMouseEvent(e);
    if (!cell) return;
    onHoverSector(cell.sector);
    if (drag && (drag.endSector !== cell.sector || drag.endLaneIdx !== cell.lIdx)) {
      setDrag((prev) =>
        prev ? { ...prev, endSector: cell.sector, endLaneIdx: cell.lIdx } : null
      );
    }
  };

  const finishDragRef = useRef<() => void>(() => {});
  const finishDrag = () => {
    const current = dragRef.current;
    if (!current) return;
    const sMin = Math.min(current.startSector, current.endSector);
    const sMax = Math.max(current.startSector, current.endSector);
    const lMin = Math.min(current.startLaneIdx, current.endLaneIdx);
    const lMax = Math.max(current.startLaneIdx, current.endLaneIdx);

    const moved = sMin !== sMax || lMin !== lMax;
    const hitId = current.hitLocationId;
    dragRef.current = null;
    setDrag(null);
    setPinnedCell({ sector: sMin, lIdx: lMin });
    onPinSector(sMin);
    if (moved) {
      onDragCreate({
        sectorStart: sMin,
        sectorEnd: sMax,
        laneStart: LANES[lMin],
        laneEnd: LANES[lMax],
      });
    } else if (hitId) {
      onSelectLocation(hitId);
    }
  };
  finishDragRef.current = finishDrag;

  // Complete drags reliably even if the user releases the mouse slightly outside the grid
  useEffect(() => {
    const handleWindowMouseUp = () => {
      if (dragRef.current) finishDragRef.current();
    };
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => window.removeEventListener('mouseup', handleWindowMouseUp);
  }, []);

  const renderHatchDefs = () => (
    <defs>
      <pattern id="hatch-diag" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" strokeWidth="1" strokeOpacity="0.28" />
      </pattern>
      <pattern id="hatch-cross" width="6" height="6" patternUnits="userSpaceOnUse">
        <path d="M 0 0 L 6 6 M 6 0 L 0 6" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.28" />
      </pattern>
      <pattern id="hatch-dots" width="6" height="6" patternUnits="userSpaceOnUse">
        <circle cx="3" cy="3" r="1" fill="currentColor" fillOpacity="0.32" />
      </pattern>
      <pattern id="hatch-horiz" width="6" height="5" patternUnits="userSpaceOnUse">
        <line x1="0" y1="2.5" x2="6" y2="2.5" stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.26" />
      </pattern>
    </defs>
  );

  return (
    <div
      className="unrolled-wrapper"
      onMouseUp={finishDrag}
      onMouseLeave={() => {
        onHoverSector(null);
      }}
    >
      {useBalloons && (
        <div className="unrolled-balloon-bar">
          <span className="axial-scope-label">
            Balloons (S{String(pinnedSector).padStart(2, '0')}):
          </span>
          <div className="segmented" title="Control which 2D callout balloons are shown">
            <button
              type="button"
              className={balloonScope === 'nearby' ? 'active' : ''}
              onClick={() => setBalloonScope('nearby')}
            >
              ±3 Sec
            </button>
            <button
              type="button"
              className={balloonScope === 'selected' ? 'active' : ''}
              onClick={() => setBalloonScope('selected')}
            >
              Selected
            </button>
            <button
              type="button"
              className={balloonScope === 'all' ? 'active' : ''}
              onClick={() => setBalloonScope('all')}
            >
              All
            </button>
          </div>
        </div>
      )}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${totalW} ${totalH}`}
        className="unrolled-svg"
        role="img"
        aria-label="Unrolled Ring Habitat Plan"
        onMouseMove={handleSvgMouseMove}
      >
        {renderHatchDefs()}

        {strips.map((strip) => {
          const stripSectors = Array.from(
            { length: strip.end - strip.start + 1 },
            (_, i) => strip.start + i
          );

          return (
            <g key={strip.label} transform={`translate(${MARGIN_LEFT}, ${strip.yOffset})`}>
              {/* Strip header */}
              <text x={0} y={-18} className="svg-strip-title">
                {strip.label}
              </text>
              <text x={stripW / 2} y={-18} textAnchor="middle" className="svg-side-label">
                STELLAR SIDE (TO ROSS 128)
              </text>
              {strip.start === 1 && (
                <SvgScaleBar
                  x={stripW - (100 / STATION_SPECS.sectorArcM) * cellW}
                  y={-27}
                  widthPx={(100 / STATION_SPECS.sectorArcM) * cellW}
                  meters={100}
                  segments={2}
                />
              )}
              <text x={stripW / 2} y={stripH + 16} textAnchor="middle" className="svg-side-label">
                BOOM / REACTOR SIDE
              </text>

              {/* Outer hull frame */}
              <rect x={0} y={0} width={stripW} height={stripH} className="svg-hull-bg" />

              {/* Interactive grid cells (drag to create) */}
              {stripSectors.map((sec, sIdx) =>
                LANES.map((lane, lIdx) => {
                  const isActiveSec = sec === activeSector;
                  return (
                    <rect
                      key={`${sec}-${lane}`}
                      x={sIdx * cellW}
                      y={lIdx * CELL_H}
                      width={cellW}
                      height={CELL_H}
                      className={`svg-grid-cell ${isActiveSec ? 'is-active-sector' : ''}`}
                      onMouseDown={(e) => handleCellMouseDown(e, sec, lIdx)}
                    />
                  );
                })
              )}

              {/* Sector numbers along top */}
              {stripSectors.map((sec, sIdx) => (
                <text
                  key={`sec-lbl-${sec}`}
                  x={sIdx * cellW + cellW / 2}
                  y={-5}
                  textAnchor="middle"
                  className={`svg-axis-num ${sec === activeSector ? 'is-active' : ''}`}
                  onClick={() => onPinSector(sec)}
                >
                  {String(sec).padStart(2, '0')}
                </text>
              ))}

              {/* Lane letters A-F along left */}
              {LANES.map((lane, lIdx) => (
                <text
                  key={`lane-lbl-${lane}`}
                  x={-10}
                  y={lIdx * CELL_H + CELL_H / 2 + 4}
                  textAnchor="end"
                  className="svg-axis-lane"
                >
                  {lane}
                </text>
              ))}

              {/* Airtight bulkhead dividers between lane-pairs (A-B | C-D | E-F) */}
              {showBulkheads && (
                <g pointerEvents="none">
                  {[2, 4].map((row) => (
                    <line
                      key={`bhd-lane-${row}`}
                      x1={0}
                      y1={row * CELL_H}
                      x2={stripW}
                      y2={row * CELL_H}
                      className="svg-bulkhead-line"
                    />
                  ))}
                </g>
              )}

              {/* Structures / Buildings / Open Areas */}
              {visibleLocations.structures.map((loc) => {
                const style = LOCATION_TYPE_STYLES[loc.type];
                const lanes = expandLanes(loc.laneStart, loc.laneEnd);
                if (lanes.length === 0) return null;
                const lStartIdx = laneIndex(lanes[0]);
                const lEndIdx = laneIndex(lanes[lanes.length - 1]);
                const y = lStartIdx * CELL_H;
                const h = (lEndIdx - lStartIdx + 1) * CELL_H;
                const segs = getSectorSegments(loc.sectorStart, loc.sectorEnd);
                const isSelected = loc.id === selectedLocationId;

                return segs.map(([segS, segE], segIdx) => {
                  const visS = Math.max(segS, strip.start);
                  const visE = Math.min(segE, strip.end);
                  if (visS > visE) return null;
                  const x = (visS - strip.start) * cellW;
                  const w = (visE - visS + 1) * cellW;
                  const hatchUrl =
                    style.hatch && style.hatch !== 'none' ? `url(#hatch-${style.hatch})` : undefined;

                  const isHighlighted = isSelected || hoveredLocId === loc.id;
                  const isDimmedByFilter = Boolean(typeFilter && loc.type !== typeFilter && !isHighlighted);
                  return (
                    <g
                      key={`${loc.id}-${segIdx}`}
                      className={`svg-location-block ${isHighlighted ? 'is-selected' : ''}`}
                      opacity={isDimmedByFilter ? 0.16 : 1}
                      pointerEvents={toolMode === 'marker' || drag ? 'none' : undefined}
                      onMouseDown={(e) => {
                        if (e.button !== 0 || toolMode !== 'block') return;
                        const svgEl = e.currentTarget.ownerSVGElement;
                        const ctm = svgEl?.getScreenCTM();
                        if (svgEl && ctm) {
                          const pt = svgEl.createSVGPoint();
                          pt.x = e.clientX;
                          pt.y = e.clientY;
                          const local = pt.matrixTransform(ctm.inverse());
                          const col = Math.max(0, Math.min(cols - 1, Math.floor((local.x - MARGIN_LEFT) / cellW)));
                          const lIdx = Math.max(0, Math.min(LANES.length - 1, Math.floor((local.y - strip.yOffset) / CELL_H)));
                          e.stopPropagation();
                          startDragAt(strip.start + col, lIdx, loc.id);
                        }
                      }}
                      onMouseEnter={() => {
                        if (!drag) {
                          onHoverSector(visS);
                          setHoveredLocId(loc.id);
                        }
                      }}
                      onMouseLeave={() => setHoveredLocId(null)}
                    >
                      <rect
                        x={x + 1}
                        y={y + 1}
                        width={Math.max(2, w - 2)}
                        height={Math.max(2, h - 2)}
                        fill={style.fill}
                        stroke={isHighlighted ? '#f59e0b' : style.stroke}
                        strokeWidth={isHighlighted ? 2.6 : 1.3}
                        strokeDasharray={loc.layer === 'atrium' || loc.type === 'open_area' ? '4 2' : undefined}
                        rx={2}
                      />
                      {hatchUrl && (
                        <rect
                          x={x + 1}
                          y={y + 1}
                          width={Math.max(2, w - 2)}
                          height={Math.max(2, h - 2)}
                          fill={hatchUrl}
                          style={{ color: style.stroke }}
                          pointerEvents="none"
                          rx={2}
                        />
                      )}
                      {labelMode === 'inline' && w >= 42 && (
                        <text
                          x={x + w / 2}
                          y={y + h / 2 + 3}
                          textAnchor="middle"
                          className="svg-loc-label"
                          pointerEvents="none"
                        >
                          {loc.name.length > Math.floor(w / 6.2)
                            ? `${loc.name.slice(0, Math.max(4, Math.floor(w / 6.2) - 1))}…`
                            : loc.name}
                        </text>
                      )}
                    </g>
                  );
                });
              })}

              {/* Transit Arteries (Walkways & Tramways) */}
              {visibleLocations.arteries.map((loc) => {
                const style = LOCATION_TYPE_STYLES[loc.type];
                const lanes = expandLanes(loc.laneStart, loc.laneEnd);
                if (lanes.length === 0) return null;
                const lStartIdx = laneIndex(lanes[0]);
                const lEndIdx = laneIndex(lanes[lanes.length - 1]);
                const yMid = ((lStartIdx + lEndIdx + 1) / 2) * CELL_H;
                const segs = getSectorSegments(loc.sectorStart, loc.sectorEnd);
                const isSelected = loc.id === selectedLocationId;
                const isTram = loc.type === 'tramway';
                const transverse = isTransverseArtery(loc);

                // Offset slightly if multiple walkways share Lane C in 'all' deck mode
                const deckOffset =
                  !transverse && activeDeck === 'all' && loc.deckStart === 3
                    ? -4
                    : !transverse && activeDeck === 'all' && loc.deckStart === 1 && !isTram
                      ? 4
                      : 0;

                return segs.map(([segS, segE], segIdx) => {
                  const visS = Math.max(segS, strip.start);
                  const visE = Math.min(segE, strip.end);
                  if (visS > visE) return null;
                  const artDeck: Deck = loc.deckStart ?? 1;
                  const arteryInteractive = editArteries && toolMode === 'block' && !drag;

                  if (transverse) {
                    const xLine = ((visS + visE + 1) / 2 - strip.start) * cellW;
                    const y1 = lStartIdx * CELL_H;
                    const y2 = (lEndIdx + 1) * CELL_H;

                    // Group spanned lanes into contiguous open / tunnel / underpass runs
                    const laneRuns: Array<{ l0: number; l1: number; mode: ArteryPassageMode }> = [];
                    for (let li = lStartIdx; li <= lEndIdx; li++) {
                      const { mode } = getArteryPassageMode(locations, visS, LANES[li], artDeck);
                      const prev = laneRuns[laneRuns.length - 1];
                      if (prev && prev.mode === mode && prev.l1 === li - 1) {
                        prev.l1 = li;
                      } else {
                        laneRuns.push({ l0: li, l1: li, mode });
                      }
                    }

                    return (
                      <g
                        key={`art-t-${loc.id}-${segIdx}`}
                        className={`svg-artery ${isSelected ? 'is-selected' : ''} ${arteryInteractive ? 'is-editable' : ''}`}
                        pointerEvents={arteryInteractive ? undefined : 'none'}
                        onClick={(e) => {
                          if (!arteryInteractive) return;
                          e.stopPropagation();
                          onSelectLocation(loc.id);
                        }}
                      >
                        <line
                          x1={xLine}
                          y1={y1}
                          x2={xLine}
                          y2={y2}
                          stroke={style.stroke}
                          strokeWidth={isSelected ? 4 : isTram ? 2.4 : 2}
                          strokeDasharray={isTram ? '6 3' : undefined}
                        />
                        {laneRuns.map((run, rIdx) => {
                          if (run.mode === 'open') return null;
                          const ry1 = run.l0 * CELL_H;
                          const ry2 = (run.l1 + 1) * CELL_H;
                          if (run.mode === 'tunnel') {
                            return (
                              <g key={`tun-t-${rIdx}`} pointerEvents="none">
                                <rect
                                  x={xLine - 4.5}
                                  y={ry1}
                                  width={9}
                                  height={ry2 - ry1}
                                  fill="var(--bg-canvas)"
                                  fillOpacity={0.55}
                                />
                                <line
                                  x1={xLine - 4.5}
                                  y1={ry1}
                                  x2={xLine - 4.5}
                                  y2={ry2}
                                  stroke="var(--ink)"
                                  strokeWidth={1.1}
                                  strokeDasharray="3 2"
                                />
                                <line
                                  x1={xLine + 4.5}
                                  y1={ry1}
                                  x2={xLine + 4.5}
                                  y2={ry2}
                                  stroke="var(--ink)"
                                  strokeWidth={1.1}
                                  strokeDasharray="3 2"
                                />
                                <line
                                  x1={xLine - 6}
                                  y1={ry1}
                                  x2={xLine + 6}
                                  y2={ry1}
                                  stroke="var(--ink)"
                                  strokeWidth={1.6}
                                />
                                <line
                                  x1={xLine - 6}
                                  y1={ry2}
                                  x2={xLine + 6}
                                  y2={ry2}
                                  stroke="var(--ink)"
                                  strokeWidth={1.6}
                                />
                              </g>
                            );
                          }
                          return (
                            <g key={`und-t-${rIdx}`} pointerEvents="none">
                              <line
                                x1={xLine - 5}
                                y1={ry1 + 2}
                                x2={xLine - 5}
                                y2={ry2 - 2}
                                stroke={style.stroke}
                                strokeWidth={1.0}
                                strokeDasharray="1.5 2.5"
                              />
                              <line
                                x1={xLine + 5}
                                y1={ry1 + 2}
                                x2={xLine + 5}
                                y2={ry2 - 2}
                                stroke={style.stroke}
                                strokeWidth={1.0}
                                strokeDasharray="1.5 2.5"
                              />
                            </g>
                          );
                        })}
                        {arteryInteractive && (
                          <line
                            x1={xLine}
                            y1={y1}
                            x2={xLine}
                            y2={y2}
                            stroke="transparent"
                            strokeWidth={10}
                          />
                        )}
                      </g>
                    );
                  }

                  const x1 = (visS - strip.start) * cellW;
                  const x2 = (visE - strip.start + 1) * cellW;
                  const yLine = yMid + deckOffset;

                  // Group visible sectors into contiguous open / tunnel / underpass runs
                  const artLane = lanes[0];
                  const runs: Array<{ s: number; e: number; mode: ArteryPassageMode }> = [];
                  for (let sec = visS; sec <= visE; sec++) {
                    const { mode } = getArteryPassageMode(locations, sec, artLane, artDeck);
                    const prev = runs[runs.length - 1];
                    if (prev && prev.mode === mode && prev.e === sec - 1) {
                      prev.e = sec;
                    } else {
                      runs.push({ s: sec, e: sec, mode });
                    }
                  }

                  return (
                    <g
                      key={`art-${loc.id}-${segIdx}`}
                      className={`svg-artery ${isSelected ? 'is-selected' : ''} ${arteryInteractive ? 'is-editable' : ''}`}
                      pointerEvents={arteryInteractive ? undefined : 'none'}
                      onClick={(e) => {
                        if (!arteryInteractive) return;
                        e.stopPropagation();
                        onSelectLocation(loc.id);
                      }}
                    >
                      {/* Base artery line */}
                      <line
                        x1={x1}
                        y1={yLine}
                        x2={x2}
                        y2={yLine}
                        stroke={style.stroke}
                        strokeWidth={isSelected ? 4 : isTram ? 2.4 : 2}
                        strokeDasharray={isTram ? '6 3' : undefined}
                      />

                      {/* Tunnel casings & underpass clearance overlays derived from host cells */}
                      {runs.map((run, rIdx) => {
                        if (run.mode === 'open') return null;
                        const rx1 = (run.s - strip.start) * cellW;
                        const rx2 = (run.e - strip.start + 1) * cellW;
                        if (run.mode === 'tunnel') {
                          return (
                            <g key={`tun-${rIdx}`} pointerEvents="none">
                              <rect
                                x={rx1}
                                y={yLine - 4.5}
                                width={rx2 - rx1}
                                height={9}
                                fill="var(--bg-canvas)"
                                fillOpacity={0.55}
                              />
                              <line
                                x1={rx1}
                                y1={yLine - 4.5}
                                x2={rx2}
                                y2={yLine - 4.5}
                                stroke="var(--ink)"
                                strokeWidth={1.1}
                                strokeDasharray="3 2"
                              />
                              <line
                                x1={rx1}
                                y1={yLine + 4.5}
                                x2={rx2}
                                y2={yLine + 4.5}
                                stroke="var(--ink)"
                                strokeWidth={1.1}
                                strokeDasharray="3 2"
                              />
                              {/* Entry / exit modular tunnel portal brackets ([  ]) */}
                              <polyline
                                points={`${rx1 + 3.5},${yLine - 6} ${rx1},${yLine - 6} ${rx1},${yLine + 6} ${rx1 + 3.5},${yLine + 6}`}
                                fill="none"
                                stroke="var(--ink)"
                                strokeWidth={1.7}
                              />
                              <polyline
                                points={`${rx2 - 3.5},${yLine - 6} ${rx2},${yLine - 6} ${rx2},${yLine + 6} ${rx2 - 3.5},${yLine + 6}`}
                                fill="none"
                                stroke="var(--ink)"
                                strokeWidth={1.7}
                              />
                            </g>
                          );
                        }
                        // underpass (host cell has layer === 'bridge')
                        return (
                          <g key={`und-${rIdx}`} pointerEvents="none">
                            <line
                              x1={rx1 + 2}
                              y1={yLine - 5}
                              x2={rx2 - 2}
                              y2={yLine - 5}
                              stroke={style.stroke}
                              strokeWidth={1.0}
                              strokeDasharray="1.5 2.5"
                            />
                            <line
                              x1={rx1 + 2}
                              y1={yLine + 5}
                              x2={rx2 - 2}
                              y2={yLine + 5}
                              stroke={style.stroke}
                              strokeWidth={1.0}
                              strokeDasharray="1.5 2.5"
                            />
                          </g>
                        );
                      })}

                      {/* Hit target only active when Edit Arteries is enabled */}
                      {arteryInteractive && (
                        <line
                          x1={x1}
                          y1={yLine}
                          x2={x2}
                          y2={yLine}
                          stroke="transparent"
                          strokeWidth={10}
                        />
                      )}
                      {/* Emergency bulkhead markers for ring-wide walkways */}
                      {showBulkheads &&
                        isRingWide(loc) &&
                        !isTram &&
                        stripSectors.map((sec, sIdx) => {
                          const step = loc.deckStart === 3 ? 6 : 4;
                          if (sec % step !== 0) return null;
                          return (
                            <circle
                              key={`bhd-${loc.id}-${sec}`}
                              cx={(sIdx + 1) * cellW}
                              cy={yLine}
                              r={2.5}
                              fill="var(--bg-canvas)"
                              stroke={style.stroke}
                              strokeWidth={1.3}
                              pointerEvents="none"
                            />
                          );
                        })}
                      {/* Tram hubs at spoke retrograde sides (S12, S24, S36, S48) */}
                      {isTram &&
                        SPOKES.map((sp) => {
                          if (sp.retrogradeSector < strip.start || sp.retrogradeSector > strip.end) {
                            return null;
                          }
                          const hx = (sp.retrogradeSector - strip.start + 0.72) * cellW;
                          return (
                            <rect
                              key={`hub-${sp.id}`}
                              x={hx - 3.5}
                              y={yLine - 3.5}
                              width={7}
                              height={7}
                              fill={style.stroke}
                              pointerEvents="none"
                            />
                          );
                        })}
                    </g>
                  );
                });
              })}

              {/* Auto-planned Walking Connections (memoized & batched into 4 SVG <path>s) */}
              {showConnections && (() => {
                const stripConns = connectionsByStrip.get(strip.label);
                if (!stripConns) return null;
                const { dNormal, dActive, nonDirect } = stripConns;

                return (
                  <g className="svg-connections-layer" pointerEvents="none">
                    {dNormal && (
                      <>
                        <path d={dNormal} fill="none" stroke="var(--bg-canvas)" strokeWidth={4.2} strokeLinecap="round" />
                        <path d={dNormal} fill="none" stroke="#0d9488" strokeWidth={1.4} strokeLinecap="round" />
                      </>
                    )}
                    {dActive && (
                      <>
                        <path d={dActive} fill="none" stroke="var(--bg-canvas)" strokeWidth={4.6} strokeLinecap="round" />
                        <path d={dActive} fill="none" stroke="#f59e0b" strokeWidth={2.3} strokeLinecap="round" />
                      </>
                    )}
                    {nonDirect.map((conn) => {
                      const isRelated =
                        selectedLocationId != null &&
                        (conn.fromId === selectedLocationId || conn.toId === selectedLocationId);

                      if (conn.kind === 'vertical_lift') {
                        const pt = conn.path[0];
                        if (pt.sector < strip.start || pt.sector > strip.end) return null;
                        const cx = (pt.sector - strip.start + 0.5) * cellW;
                        const cy = (pt.laneIdx + 0.5) * CELL_H;
                        return (
                          <g key={`c2d-${conn.id}`}>
                            <circle
                              cx={cx}
                              cy={cy}
                              r={4.5}
                              fill="var(--bg-canvas)"
                              stroke={isRelated ? '#f59e0b' : '#0d9488'}
                              strokeWidth={isRelated ? 1.8 : 1.1}
                            />
                            <circle
                              cx={cx}
                              cy={cy}
                              r={1.6}
                              fill={isRelated ? '#f59e0b' : '#0d9488'}
                            />
                            <title>{conn.label}</title>
                          </g>
                        );
                      }

                      // Alley / connector tube across empty cells
                      const segLines: Array<[number, number, number, number]> = [];
                      for (let i = 0; i < conn.path.length - 1; i++) {
                        const p1 = conn.path[i];
                        const p2 = conn.path[i + 1];
                        if (
                          p1.sector < strip.start ||
                          p1.sector > strip.end ||
                          p2.sector < strip.start ||
                          p2.sector > strip.end ||
                          Math.abs(p1.sector - p2.sector) > 1
                        ) {
                          continue;
                        }
                        segLines.push([
                          (p1.sector - strip.start + 0.5) * cellW,
                          (p1.laneIdx + 0.5) * CELL_H,
                          (p2.sector - strip.start + 0.5) * cellW,
                          (p2.laneIdx + 0.5) * CELL_H,
                        ]);
                      }
                      if (segLines.length === 0) return null;
                      return (
                        <g key={`c2d-${conn.id}`}>
                          {segLines.map(([x1, y1, x2, y2], sIdx) => (
                            <g key={sIdx}>
                              <line
                                x1={x1}
                                y1={y1}
                                x2={x2}
                                y2={y2}
                                stroke="var(--bg-canvas)"
                                strokeWidth={4.8}
                                strokeLinecap="round"
                              />
                              <line
                                x1={x1}
                                y1={y1}
                                x2={x2}
                                y2={y2}
                                stroke={isRelated ? '#f59e0b' : '#0d9488'}
                                strokeWidth={isRelated ? 2.4 : 1.6}
                                strokeDasharray="3 2"
                                strokeLinecap="round"
                              />
                            </g>
                          ))}
                          <title>{conn.label}</title>
                        </g>
                      );
                    })}
                  </g>
                );
              })()}

              {/* POI Markers (rendered on top of structures & arteries) */}
              {(() => {
                const cellCounts = new Map<string, number>();
                return visibleLocations.markers.map((loc) => {
                  const sec = loc.sectorStart;
                  if (sec == null || sec < strip.start || sec > strip.end) return null;
                  const lIdx = laneIndex(loc.laneStart);
                  if (lIdx < 0) return null;

                  const cellKey = `${sec}:${lIdx}`;
                  const dupIdx = cellCounts.get(cellKey) ?? 0;
                  cellCounts.set(cellKey, dupIdx + 1);

                  const offsetX = dupIdx === 0 ? 0 : (dupIdx % 2 === 1 ? 1 : -1) * Math.ceil(dupIdx / 2) * 7;
                  const cx = (sec - strip.start + 0.5) * cellW + offsetX;
                  const cy = (lIdx + 0.5) * CELL_H;
                  const style = LOCATION_TYPE_STYLES[loc.type];
                  const isSel = loc.id === selectedLocationId;
                  const r = isSel ? 7 : 5.5;

                  return (
                    <g
                      key={`mkr-${loc.id}`}
                      className={`svg-marker-pin ${isSel ? 'is-selected' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectLocation(loc.id);
                        onPinSector(sec);
                      }}
                      onMouseEnter={() => onHoverSector(sec)}
                    >
                      {isSel && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={r + 4}
                          fill="none"
                          stroke={style.fill}
                          strokeWidth={1.6}
                          strokeDasharray="2 2"
                        />
                      )}
                      <polygon
                        points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`}
                        fill={style.fill}
                        stroke="var(--bg-canvas)"
                        strokeWidth={1.6}
                      />
                      <circle cx={cx} cy={cy} r={1.8} fill="var(--bg-canvas)" pointerEvents="none" />
                      {isSel && (
                        <g pointerEvents="none">
                          <rect
                            x={cx + 9}
                            y={cy - 8}
                            width={Math.min(180, loc.name.length * 6.2 + 12)}
                            height={16}
                            rx={3}
                            className="svg-marker-tag-bg"
                          />
                          <text x={cx + 15} y={cy + 3} className="svg-marker-tag-text">
                            {loc.name.length > 26 ? `${loc.name.slice(0, 25)}…` : loc.name}
                          </text>
                        </g>
                      )}
                      <title>{`${loc.name} (S${String(sec).padStart(2, '0')} L${loc.laneStart} D${loc.deckStart ?? '?'})${loc.notes ? ` — ${loc.notes}` : ''}`}</title>
                    </g>
                  );
                });
              })()}

              {/* Spoke Connector markers along bottom */}
              {SPOKES.map((sp) => {
                const markers: Array<{ x: number; label: string }> = [];
                if (sp.id === 'A') {
                  if (strip.start === 1) markers.push({ x: 0, label: 'SPOKE A' });
                  if (strip.end === 48) markers.push({ x: stripW, label: 'SPOKE A' });
                } else {
                  const boundary = sp.retrogradeSector;
                  if (boundary >= strip.start && boundary < strip.end) {
                    markers.push({
                      x: (boundary - strip.start + 1) * cellW,
                      label: `SPOKE ${sp.id}`,
                    });
                  } else if (boundary === strip.end) {
                    markers.push({ x: stripW, label: `SPOKE ${sp.id}` });
                  } else if (sp.progradeSector === strip.start) {
                    markers.push({ x: 0, label: `SPOKE ${sp.id}` });
                  }
                }
                return markers.map((m, i) => {
                  const showD1Term = activeDeck === 'all' || activeDeck === 1;
                  const showD3Term = activeDeck === 3;
                  const showPassTube = activeDeck === 2 || activeDeck === 4;
                  const termX = Math.max(2, Math.min(stripW - 14, m.x - 7));
                  const termW = 14;
                  return (
                    <g key={`sp-${sp.id}-${i}`} pointerEvents="none">
                      <line
                        x1={m.x}
                        y1={0}
                        x2={m.x}
                        y2={stripH}
                        className="svg-spoke-divider"
                      />
                      {showD1Term && (
                        <g>
                          <rect
                            x={termX}
                            y={2 * CELL_H + 2}
                            width={termW}
                            height={2 * CELL_H - 4}
                            rx={3}
                            fill="rgba(14, 165, 233, 0.28)"
                            stroke="#0284c7"
                            strokeWidth={1.4}
                          />
                          <text
                            x={termX + termW / 2}
                            y={3 * CELL_H + 3}
                            textAnchor="middle"
                            fill="#0369a1"
                            className="svg-micro-label"
                            style={{ fontWeight: 700, fontSize: '7.5px' }}
                          >
                            EL
                          </text>
                        </g>
                      )}
                      {showD3Term && (
                        <g>
                          <rect
                            x={termX}
                            y={2 * CELL_H + 2}
                            width={termW}
                            height={CELL_H - 4}
                            rx={3}
                            fill="rgba(14, 165, 233, 0.30)"
                            stroke="#0284c7"
                            strokeWidth={1.4}
                          />
                          <text
                            x={termX + termW / 2}
                            y={2.5 * CELL_H + 3}
                            textAnchor="middle"
                            fill="#0369a1"
                            className="svg-micro-label"
                            style={{ fontWeight: 700, fontSize: '7.5px' }}
                          >
                            EL
                          </text>
                        </g>
                      )}
                      {showPassTube && (
                        <g>
                          <circle
                            cx={Math.max(6, Math.min(stripW - 6, m.x))}
                            cy={2.5 * CELL_H}
                            r={6}
                            fill="var(--bg-canvas)"
                            stroke="#0284c7"
                            strokeWidth={1.3}
                            strokeDasharray="2.5 1.5"
                          />
                          <circle
                            cx={Math.max(6, Math.min(stripW - 6, m.x))}
                            cy={2.5 * CELL_H}
                            r={2.4}
                            fill="#0284c7"
                            fillOpacity={0.75}
                          />
                        </g>
                      )}
                      <text
                        x={m.x}
                        y={stripH + 28}
                        textAnchor="middle"
                        className="svg-spoke-label"
                      >
                        {m.label}
                      </text>
                    </g>
                  );
                });
              })}

              {/* Persistent pinned (sector, lane) cell outline */}
              {pinnedCell &&
                pinnedCell.sector >= strip.start &&
                pinnedCell.sector <= strip.end && (
                  <rect
                    x={(pinnedCell.sector - strip.start) * cellW + 0.5}
                    y={pinnedCell.lIdx * CELL_H + 0.5}
                    width={cellW - 1}
                    height={CELL_H - 1}
                    className="svg-pinned-cell"
                    pointerEvents="none"
                  />
                )}

              {/* Live drag-to-create selection box */}
              {drag && (() => {
                const sMin = Math.max(strip.start, Math.min(drag.startSector, drag.endSector));
                const sMax = Math.min(strip.end, Math.max(drag.startSector, drag.endSector));
                if (sMin > sMax) return null;
                const lMin = Math.min(drag.startLaneIdx, drag.endLaneIdx);
                const lMax = Math.max(drag.startLaneIdx, drag.endLaneIdx);
                const x = (sMin - strip.start) * cellW;
                const w = (sMax - sMin + 1) * cellW;
                const y = lMin * CELL_H;
                const h = (lMax - lMin + 1) * CELL_H;
                return (
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    className="svg-drag-box"
                    pointerEvents="none"
                  />
                );
              })()}

              {/* Stick-and-Balloon Callouts (memoized per strip independently of activeSector hover) */}
              {useBalloons && (() => {
                const placed = placedBalloonsByStrip.get(strip.label);
                if (!placed || placed.length === 0) return null;

                return (
                  <g className="svg-balloons-layer">
                    {placed.map((b, i) => {
                      const active = b.id === selectedLocationId || b.id === hoveredLocId;
                      const dimmed = Boolean(selectedLocationId && !active);
                      return (
                        <g
                          key={`bln-${b.id}-${i}`}
                          className={`svg-balloon ${active ? 'is-active' : ''}`}
                          opacity={dimmed ? 0.42 : 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectLocation(b.id);
                            onPinSector(b.sector);
                          }}
                          onMouseEnter={() => {
                            setHoveredLocId(b.id);
                            onHoverSector(b.sector);
                          }}
                          onMouseLeave={() => setHoveredLocId(null)}
                        >
                          <polyline
                            points={`${b.anchorX},${b.anchorY} ${b.anchorX},${b.elbowY} ${b.bx},${b.by}`}
                            fill="none"
                            stroke={active ? '#f59e0b' : b.color}
                            strokeWidth={active ? 2.1 : 1.0}
                            strokeOpacity={active ? 1 : 0.68}
                            className="svg-leader-stick"
                          />
                          {!b.isMarker && (
                            <circle
                              cx={b.anchorX}
                              cy={b.anchorY}
                              r={active ? 2.8 : 2.1}
                              fill={active ? '#f59e0b' : b.color}
                              pointerEvents="none"
                            />
                          )}
                          <rect
                            x={b.bx - b.pillW / 2}
                            y={b.by - PILL_H / 2}
                            width={b.pillW}
                            height={PILL_H}
                            rx={8}
                            fill={active ? b.color : 'var(--bg-canvas)'}
                            stroke={active ? '#f59e0b' : b.color}
                            strokeWidth={active ? 2.0 : 1.3}
                            className="svg-balloon-pill"
                          />
                          <text
                            x={b.bx}
                            y={b.by + 3}
                            textAnchor="middle"
                            fill={active ? '#ffffff' : 'var(--ink)'}
                            className="svg-balloon-num"
                            pointerEvents="none"
                          >
                            {b.shortLabel}
                          </text>
                          <title>{`${b.name} (${b.coords})`}</title>
                        </g>
                      );
                    })}
                  </g>
                );
              })()}
            </g>
          );
        })}
        <g ref={simLayerRef} className="svg-sim-layer" pointerEvents="none" />
      </svg>
    </div>
  );
};

export const UnrolledPlanView = React.memo(UnrolledPlanViewInner);
