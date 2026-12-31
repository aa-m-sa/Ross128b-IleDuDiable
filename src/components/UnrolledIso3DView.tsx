import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DECKS,
  DECK_INFO,
  LANES,
  LOCATION_TYPE_STYLES,
  SECTORS_COUNT,
  SPOKES,
  type Deck,
  type LocationType,
  type StationLocation,
} from '../types/station';
import {
  expandLanes,
  formatCoordSummary,
  getArteryPassageMode,
  getSectorSegments,
  getShortLabel,
  isTransverseArtery,
  laneIndex,
  locationCoversDeck,
} from '../utils/geometry';
import type { LabelMode } from './UnrolledPlanView';
import type { WalkingConnection } from '../utils/connections';
import type { SharedTrafficSim } from '../hooks/useSharedTrafficSim';

interface UnrolledIso3DViewProps {
  locations: StationLocation[];
  activeDeck: Deck | 'all';
  labelMode: LabelMode;
  showBulkheads: boolean;
  showArteries: boolean;
  showConnections: boolean;
  connections: WalkingConnection[];
  trafficSim: SharedTrafficSim;
  showMarkers: boolean;
  selectedLocationId: string | null;
  typeFilter?: LocationType | null;
  activeSector: number;
  pinnedSector: number;
  onChangeDeck: (deck: Deck | 'all') => void;
  onSelectLocation: (id: string | null) => void;
  onHoverSector: (sector: number | null) => void;
  onPinSector: (sector: number) => void;
  svgRef?: React.RefObject<SVGSVGElement>;
}

type StripRange = '1-24' | '25-48' | 'window';

const STEP_U = 28; // horizontal advance per sector
const STEP_UY = 5.2; // gentle upward isometric tilt per sector
const STEP_VX = 14; // rightward depth shift per lane (A -> F)
const STEP_VY = 11.5; // downward depth shift per lane (A -> F)
const BLOCK_H = 11; // extruded prism height on the active deck

const UnrolledIso3DViewInner: React.FC<UnrolledIso3DViewProps> = ({
  locations,
  activeDeck,
  labelMode,
  showBulkheads,
  showArteries,
  showConnections,
  connections,
  trafficSim,
  showMarkers,
  selectedLocationId,
  typeFilter = null,
  activeSector,
  pinnedSector,
  onChangeDeck,
  onSelectLocation,
  onHoverSector,
  onPinSector,
  svgRef,
}) => {
  const [stripRange, setStripRange] = useState<StripRange>(() =>
    pinnedSector <= 24 ? '1-24' : '25-48'
  );
  const [deckGap, setDeckGap] = useState<number>(62);
  const [hoveredLocId, setHoveredLocId] = useState<string | null>(null);
  const simLayerRef = useRef<SVGGElement | null>(null);

  // Auto-switch between Sectors 01-24 and 25-48 when the selected location or pinned sector moves halves
  useEffect(() => {
    const selLoc = selectedLocationId
      ? locations.find((l) => l.id === selectedLocationId && l.zone === 'ring')
      : null;
    const targetSec = selLoc?.sectorStart ?? pinnedSector;
    const desired: StripRange = targetSec <= 24 ? '1-24' : '25-48';
    setStripRange((cur) => (cur === 'window' || cur === desired ? cur : desired));
  }, [selectedLocationId, pinnedSector, locations]);

  // When top bar is on 'all', focus Deck 1 by default (user can click any deck tab on the left)
  const focusedDeck: Deck = activeDeck === 'all' ? 1 : activeDeck;

  // Ordered sector list for the current view range
  // Center the ±8 window on pinnedSector (not hovered activeSector) so moving the mouse never shifts the view
  const sectors = useMemo(() => {
    if (stripRange === '1-24') return Array.from({ length: 24 }, (_, i) => i + 1);
    if (stripRange === '25-48') return Array.from({ length: 24 }, (_, i) => i + 25);
    const win: number[] = [];
    for (let off = -8; off <= 8; off++) {
      win.push(((pinnedSector - 1 + off + SECTORS_COUNT) % SECTORS_COUNT) + 1);
    }
    return win;
  }, [stripRange, pinnedSector]);

  const numSectors = sectors.length;
  const sectorToIdx = useMemo(() => {
    const m = new Map<number, number>();
    sectors.forEach((s, i) => m.set(s, i));
    return m;
  }, [sectors]);

  const marginLeft = 92;
  const marginRight = 48;
  // Only reserve extra top/bottom balloon margin when the top-most or bottom-most deck is focused
  const marginTop = labelMode === 'balloons' && focusedDeck === 4 ? 86 : 24;
  const marginBottom = labelMode === 'balloons' && focusedDeck === 1 ? 82 : 28;

  const stripScreenW = numSectors * STEP_U + LANES.length * STEP_VX;
  const singleDeckH = numSectors * STEP_UY + LANES.length * STEP_VY;
  const totalW = marginLeft + stripScreenW + marginRight;
  const totalH = marginTop + singleDeckH + 3 * deckGap + marginBottom;

  // Base origin for Deck 1 (u=0, v=0)
  const originX = marginLeft;
  const originY = marginTop + 3 * deckGap + numSectors * STEP_UY;

  const project = (u: number, v: number, deckIdx: number, zOff = 0): [number, number] => [
    originX + u * STEP_U + v * STEP_VX,
    originY - u * STEP_UY + v * STEP_VY - deckIdx * deckGap - zOff,
  ];

  const isoSimCfgRef = useRef({ sectorToIdx, originX, originY, deckGap, focusedDeck, showArteries });
  isoSimCfgRef.current = { sectorToIdx, originX, originY, deckGap, focusedDeck, showArteries };
  const renderIsoSimTickRef = useRef<((sim: typeof trafficSim.simRef.current) => void) | null>(null);

  // Imperative 60fps isometric SVG overlay synced with the shared station traffic simulation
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
      c.setAttribute('stroke-width', '0.45');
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
        r.setAttribute('height', '3.6');
        r.setAttribute('rx', '1.1');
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

    const sectorToU = (secRaw: number): number | null => {
      let s = secRaw;
      if (s > SECTORS_COUNT + 0.5) s -= SECTORS_COUNT;
      const base = Math.max(1, Math.min(SECTORS_COUNT, Math.round(s)));
      const idx = isoSimCfgRef.current.sectorToIdx.get(base);
      if (idx === undefined) return null;
      return idx + 0.5 + (s - base);
    };

    const projectRef = (u: number, v: number, deckIdx: number, zOff = 0): [number, number] => {
      const cfg = isoSimCfgRef.current;
      return [
        cfg.originX + u * STEP_U + v * STEP_VX,
        cfg.originY - u * STEP_UY + v * STEP_VY - deckIdx * cfg.deckGap - zOff,
      ];
    };

    const tramTiltDeg = (-Math.atan2(STEP_UY, STEP_U) * 180) / Math.PI;

    const pedVis = new Uint8Array(pedEls.length).fill(2);
    const pedInt = new Uint8Array(pedEls.length);
    const pedFoc = new Uint8Array(pedEls.length).fill(2);
    for (let i = 0; i < pedEls.length; i++) pedInt[i] = simInit.pedestrians[i].isInterior ? 1 : 0;
    const tramVis = new Uint8Array(tramEls.length).fill(2);
    const tramFoc = new Uint8Array(tramEls.length).fill(2);
    const elevVis = new Uint8Array(elevEls.length).fill(2);

    const renderTick = (sim: typeof simInit) => {
      const cfg = isoSimCfgRef.current;
      for (let i = 0; i < pedEls.length && i < sim.pedestrians.length; i++) {
        const ped = sim.pedestrians[i];
        const pt = sim.getPedestrianPoint(ped);
        const el = pedEls[i];
        const u = sectorToU(pt.sector);
        if (u === null) {
          if (pedVis[i] !== 0) {
            pedVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
          continue;
        }
        const [px, py] = projectRef(u, pt.lane + 0.5, pt.deck - 1, pt.deckFrac * 4 + 1.5);
        const onFocused = Math.round(pt.deck) === cfg.focusedDeck ? 1 : 0;
        if (pedVis[i] !== 1) {
          pedVis[i] = 1;
          el.setAttribute('visibility', 'visible');
        }
        el.setAttribute('cx', px.toFixed(1));
        el.setAttribute('cy', py.toFixed(1));
        const intFlag = ped.isInterior ? 1 : 0;
        if (pedInt[i] !== intFlag) {
          pedInt[i] = intFlag;
          el.setAttribute('fill', ped.isInterior ? '#0284c7' : '#d97706');
          el.setAttribute('r', ped.isInterior ? '2.3' : '2.0');
        }
        if (pedFoc[i] !== onFocused) {
          pedFoc[i] = onFocused;
          el.setAttribute('opacity', onFocused ? '0.95' : '0.24');
        }
      }

      let tIdx = 0;
      for (const tram of sim.trams) {
        const onFoc = cfg.focusedDeck === tram.deck ? 1 : 0;
        for (const carOff of [-0.14, 0.14]) {
          const curIdx = tIdx++;
          const el = tramEls[curIdx];
          if (!el) continue;
          if (!cfg.showArteries) {
            if (tramVis[curIdx] !== 0) {
              tramVis[curIdx] = 0;
              el.setAttribute('visibility', 'hidden');
            }
            continue;
          }
          const sCar =
            tram.minSector != null
              ? Math.max(tram.minSector, Math.min(tram.maxSector ?? tram.minSector, tram.sector + carOff * tram.dir))
              : ((tram.sector + carOff * tram.dir - 1 + SECTORS_COUNT) % SECTORS_COUNT) + 1;
          const u = sectorToU(sCar);
          if (u === null) {
            if (tramVis[curIdx] !== 0) {
              tramVis[curIdx] = 0;
              el.setAttribute('visibility', 'hidden');
            }
            continue;
          }
          const [tx, ty] = projectRef(u, tram.lane + 0.5 + tram.laneOffset, tram.deck - 1, 2.5);
          if (tramVis[curIdx] !== 1) {
            tramVis[curIdx] = 1;
            el.setAttribute('visibility', 'visible');
          }
          if (tramFoc[curIdx] !== onFoc) {
            tramFoc[curIdx] = onFoc;
            el.setAttribute('opacity', onFoc ? '1' : '0.32');
          }
          el.setAttribute(
            'transform',
            `translate(${tx.toFixed(1)},${ty.toFixed(1)}) rotate(${tramTiltDeg.toFixed(1)}) translate(-4,-1.8)`
          );
        }
      }

      for (let i = 0; i < elevEls.length && i < sim.spokeElevators.length; i++) {
        const ev = sim.spokeElevators[i];
        const el = elevEls[i];
        const sp = SPOKES.find((s) => s.angleDeg === ev.spokeAngleDeg);
        if (!sp || ev.radialT < 0.68) {
          if (elevVis[i] !== 0) {
            elevVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
          continue;
        }
        const idx = cfg.sectorToIdx.get(sp.progradeSector);
        if (idx === undefined) {
          if (elevVis[i] !== 0) {
            elevVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
          continue;
        }
        const deckIdxFloat = Math.max(0, Math.min(3.5, ((1 - ev.radialT) / 0.28) * 3));
        const [ex, ey] = projectRef(idx, 2.5 + ev.sideOffset * 0.7, deckIdxFloat, 3);
        if (elevVis[i] !== 1) {
          elevVis[i] = 1;
          el.setAttribute('visibility', 'visible');
        }
        el.setAttribute('x', (ex - 2.75).toFixed(1));
        el.setAttribute('y', (ey - 2.75).toFixed(1));
      }
    };

    renderIsoSimTickRef.current = renderTick;
    return trafficSim.subscribe(renderTick);
  }, [trafficSim, trafficSim.version]);

  // Immediately refresh existing sim SVG nodes on deck/gap/artery toggle (zero DOM recreation!)
  useEffect(() => {
    renderIsoSimTickRef.current?.(trafficSim.simRef.current);
  }, [sectorToIdx, originX, originY, deckGap, focusedDeck, showArteries, trafficSim]);

  const polyPts = (pts: Array<[number, number]>) =>
    pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

  // Split visible ring locations
  const ringLocations = useMemo(
    () =>
      locations.filter(
        (l) =>
          l.zone === 'ring' &&
          (!typeFilter || l.layer === 'artery' || l.type === typeFilter || l.id === selectedLocationId)
      ),
    [locations, typeFilter, selectedLocationId]
  );

  // Extract contiguous index runs [u0, u1] within the currently displayed sectors array
  const getVisibleSectorRuns = (loc: StationLocation): Array<[number, number, number]> => {
    const runs: Array<[number, number, number]> = [];
    const segs = getSectorSegments(loc.sectorStart, loc.sectorEnd);
    const covered = new Set<number>();
    for (const [s, e] of segs) {
      for (let sec = s; sec <= e; sec++) covered.add(sec);
    }
    let curStart = -1;
    let curFirstSec = 1;
    for (let i = 0; i < sectors.length; i++) {
      if (covered.has(sectors[i])) {
        if (curStart === -1) {
          curStart = i;
          curFirstSec = sectors[i];
        }
      } else if (curStart !== -1) {
        runs.push([curStart, i - 1, curFirstSec]);
        curStart = -1;
      }
    }
    if (curStart !== -1) runs.push([curStart, sectors.length - 1, curFirstSec]);
    return runs;
  };

  // Compute 2D collision-free short-name balloons for the focused deck only,
  // split cleanly above Lane A (Stellar side) and below Lane F (Boom side)
  const focusedBalloons = useMemo(() => {
    if (labelMode !== 'balloons') return [];
    const deckIdx = focusedDeck - 1;
    const pillH = 16;

    interface RawBalloon {
      id: string;
      shortLabel: string;
      fullName: string;
      coords: string;
      color: string;
      sector: number;
      uMid: number;
      side: 'top' | 'bottom';
      ax: number;
      ay: number;
      edgeX: number;
      edgeY: number;
      pillW: number;
    }

    const raw: RawBalloon[] = [];

    for (const loc of ringLocations) {
      if (!locationCoversDeck(loc, focusedDeck)) continue;
      if (loc.layer === 'artery') continue;
      const isMarker = loc.layer === 'marker' || loc.type === 'marker';
      if (isMarker && !showMarkers) continue;

      const runs = getVisibleSectorRuns(loc);
      if (runs.length === 0) continue;
      const lanes = expandLanes(loc.laneStart, loc.laneEnd);
      if (lanes.length === 0) continue;

      const [u0, u1, firstSec] = runs[0];
      const uMid = (u0 + u1 + 1) / 2;
      const vMid = (laneIndex(lanes[0]) + laneIndex(lanes[lanes.length - 1]) + 1) / 2;
      const side: 'top' | 'bottom' = vMid <= 3 ? 'top' : 'bottom';
      const [ax, ay] = project(uMid, vMid, deckIdx, isMarker ? 8 : BLOCK_H);
      // Anchor point along the nearest slab edge (v=0 for top/Stellar, v=6 for bottom/Boom)
      const [edgeX, edgeY] = project(uMid, side === 'top' ? 0 : LANES.length, deckIdx, side === 'top' ? BLOCK_H : 0);
      const shortLabel = getShortLabel(loc, 13);
      const style = LOCATION_TYPE_STYLES[loc.type];

      raw.push({
        id: loc.id,
        shortLabel,
        fullName: loc.name,
        coords: formatCoordSummary(loc),
        color: isMarker ? style.fill : style.stroke,
        sector: firstSec,
        uMid,
        side,
        ax,
        ay,
        edgeX,
        edgeY,
        pillW: Math.max(36, shortLabel.length * 5.8 + 14),
      });
    }

    // Place each side with strict 2D bounding-box non-overlap (stays directly above/below its sector)
    const placedBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    const overlapsAny = (cx: number, cy: number, w: number) => {
      const padX = 6;
      const padY = 5;
      const x0 = cx - w / 2 - padX;
      const x1 = cx + w / 2 + padX;
      const y0 = cy - pillH / 2 - padY;
      const y1 = cy + pillH / 2 + padY;
      for (const b of placedBoxes) {
        if (x0 < b.x1 && x1 > b.x0 && y0 < b.y1 && y1 > b.y0) return true;
      }
      return false;
    };

    raw.sort((a, b) => a.uMid - b.uMid || a.shortLabel.localeCompare(b.shortLabel));
    const dxOffsets = [0, -18, 18, -38, 38, -60, 60, -84, 84];

    return raw.map((item) => {
      const half = item.pillW / 2;
      const dir = item.side === 'top' ? -1 : 1;
      const baseDist = item.side === 'top' ? 28 : 34;
      let chosenX = Math.max(half + 6, Math.min(totalW - half - 6, item.edgeX));
      let chosenY = item.edgeY + dir * baseDist;
      let found = false;

      for (let tier = 0; tier < 7 && !found; tier++) {
        const candY = Math.max(
          14,
          Math.min(totalH - 14, item.edgeY + dir * (baseDist + tier * 22))
        );
        for (const dx of dxOffsets) {
          const candX = Math.max(half + 6, Math.min(totalW - half - 6, item.edgeX + dx));
          if (!overlapsAny(candX, candY, item.pillW)) {
            chosenX = candX;
            chosenY = candY;
            found = true;
            break;
          }
        }
      }

      placedBoxes.push({
        x0: chosenX - half,
        x1: chosenX + half,
        y0: chosenY - pillH / 2,
        y1: chosenY + pillH / 2,
      });

      return { ...item, bx: chosenX, by: chosenY };
    });
  }, [ringLocations, focusedDeck, labelMode, showMarkers, sectors, deckGap, totalW, totalH]);

  return (
    <div className="unrolled-iso-wrapper">
      <div className="unrolled-iso-toolbar">
        <div className="segmented" title="Select which sectors to display">
          <button
            type="button"
            className={stripRange === '1-24' ? 'active' : ''}
            onClick={() => setStripRange('1-24')}
          >
            Sectors 01–24
          </button>
          <button
            type="button"
            className={stripRange === '25-48' ? 'active' : ''}
            onClick={() => setStripRange('25-48')}
          >
            Sectors 25–48
          </button>
          <button
            type="button"
            className={stripRange === 'window' ? 'active' : ''}
            onClick={() => setStripRange('window')}
          >
            Around S{String(pinnedSector).padStart(2, '0')} (±8)
          </button>
        </div>

        <label className="explode-control">
          <span>Deck Gap</span>
          <input
            type="range"
            min={48}
            max={132}
            value={deckGap}
            onChange={(e) => setDeckGap(Number(e.target.value))}
          />
        </label>

        <span className="drag-hint">
          Use top Deck bar or click any D1–D4 tab on the left to focus a deck
        </span>
      </div>

      <div className="unrolled-wrapper">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${totalW} ${totalH}`}
          className="unrolled-svg"
          role="img"
          aria-label="3D Exploded Unrolled Axial Plan"
        >
          {/* Render decks bottom-up: D1 (idx 0) -> D4 (idx 3) */}
          {DECKS.map((deck) => {
            const deckIdx = deck - 1;
            const isFocused = deck === focusedDeck;
            const deckLocs = ringLocations.filter((l) => locationCoversDeck(l, deck));
            const structures = deckLocs.filter(
              (l) => l.layer !== 'artery' && l.layer !== 'marker' && l.type !== 'marker'
            );
            const arteries = showArteries ? deckLocs.filter((l) => l.layer === 'artery') : [];
            const markers = showMarkers
              ? deckLocs.filter((l) => l.layer === 'marker' || l.type === 'marker')
              : [];

            const c0 = project(0, 0, deckIdx);
            const c1 = project(numSectors, 0, deckIdx);
            const c2 = project(numSectors, LANES.length, deckIdx);
            const c3 = project(0, LANES.length, deckIdx);

            return (
              <g
                key={`iso-deck-${deck}`}
                className={`iso-deck-layer ${isFocused ? 'is-focused' : 'is-dimmed'}`}
              >
                {/* Deck clickable tab on the left */}
                <g
                  className="iso-deck-tab"
                  opacity={isFocused ? 1 : 0.45}
                  onClick={() => onChangeDeck(deck)}
                  style={{ cursor: 'pointer' }}
                >
                  <rect
                    x={10}
                    y={c0[1] - 9}
                    width={72}
                    height={20}
                    rx={4}
                    fill={isFocused ? 'var(--accent)' : 'var(--bg-subtle)'}
                    stroke={isFocused ? 'var(--accent)' : 'var(--border)'}
                    strokeWidth={1.2}
                  />
                  <text
                    x={46}
                    y={c0[1] + 4}
                    textAnchor="middle"
                    fill={isFocused ? '#ffffff' : 'var(--ink)'}
                    className="svg-axis-lane"
                  >
                    D{deck} · {DECK_INFO[deck].gravity}
                  </text>
                </g>

                {/* Base deck slab */}
                <polygon
                  points={polyPts([c0, c1, c2, c3])}
                  className="svg-hull-bg"
                  opacity={isFocused ? 1 : 0.22}
                  onClick={() => !isFocused && onChangeDeck(deck)}
                  style={{ cursor: isFocused ? 'default' : 'pointer' }}
                />

                {/* Grid lines (full detail on focused deck, minimal perimeter on dimmed decks) */}
                {isFocused && (
                  <g pointerEvents="none">
                    {sectors.map((sec, i) => {
                      const pA = project(i, 0, deckIdx);
                      const pF = project(i, LANES.length, deckIdx);
                      const isActive = sec === activeSector;
                      return (
                        <g key={`ig-s-${sec}`}>
                          <line x1={pA[0]} y1={pA[1]} x2={pF[0]} y2={pF[1]} className="svg-grid-line" />
                          {isActive && (
                            <polygon
                              points={polyPts([
                                project(i, 0, deckIdx),
                                project(i + 1, 0, deckIdx),
                                project(i + 1, LANES.length, deckIdx),
                                project(i, LANES.length, deckIdx),
                              ])}
                              fill="var(--accent-soft)"
                            />
                          )}
                          {(i % 2 === 0 || isActive) && (
                            <text
                              x={project(i + 0.5, LANES.length, deckIdx)[0]}
                              y={project(i + 0.5, LANES.length, deckIdx)[1] + 12}
                              textAnchor="middle"
                              className={`svg-axis-num ${isActive ? 'is-active' : ''}`}
                            >
                              {String(sec).padStart(2, '0')}
                            </text>
                          )}
                        </g>
                      );
                    })}

                    {/* Lane lines A-F + airtight lane-pair bulkheads */}
                    {LANES.map((lane, lIdx) => {
                      const p0 = project(0, lIdx, deckIdx);
                      const p1 = project(numSectors, lIdx, deckIdx);
                      const lbl = project(0, lIdx + 0.5, deckIdx);
                      return (
                        <g key={`ig-l-${lane}`}>
                          {lIdx > 0 && (
                            <line
                              x1={p0[0]}
                              y1={p0[1]}
                              x2={p1[0]}
                              y2={p1[1]}
                              className={
                                showBulkheads && (lIdx === 2 || lIdx === 4)
                                  ? 'svg-bulkhead-line'
                                  : 'svg-grid-line'
                              }
                            />
                          )}
                          <text
                            x={lbl[0] - 8}
                            y={lbl[1] + 3}
                            textAnchor="end"
                            className="svg-axis-lane"
                          >
                            {lane}
                          </text>
                        </g>
                      );
                    })}

                    {/* Spoke dividers + D1/D3 Spoke Elevator Terminal stations & D2/D4 pass-through tubes */}
                    {SPOKES.map((sp) => {
                      const idx = sectorToIdx.get(sp.progradeSector);
                      if (idx == null) return null;
                      const p0 = project(idx, 0, deckIdx);
                      const p1 = project(idx, LANES.length, deckIdx);
                      const isTerminal = deck === 1 || deck === 3;
                      const vTop = 2;
                      const vBot = deck === 1 ? 4 : 3;
                      const uL = Math.max(0, idx - 0.28);
                      const uR = Math.min(numSectors, idx + 0.28);
                      const tb0 = project(uL, vTop, deckIdx, 0);
                      const tb2 = project(uR, vBot, deckIdx, 0);
                      const tb3 = project(uL, vBot, deckIdx, 0);
                      const tt0 = project(uL, vTop, deckIdx, 9);
                      const tt1 = project(uR, vTop, deckIdx, 9);
                      const tt2 = project(uR, vBot, deckIdx, 9);
                      const tt3 = project(uL, vBot, deckIdx, 9);
                      const shaftBot = project(idx, 2.5, 0, 2);
                      const shaftTop = project(idx, 2.5, 3, 18);

                      return (
                        <g key={`iso-sp-${sp.id}`}>
                          <line x1={p0[0]} y1={p0[1]} x2={p1[0]} y2={p1[1]} className="svg-spoke-divider" />
                          {/* Continuous vertical spoke elevator shaft through D1-D2-D3-D4 */}
                          <line
                            x1={shaftBot[0]}
                            y1={shaftBot[1]}
                            x2={shaftTop[0]}
                            y2={shaftTop[1]}
                            stroke="#0284c7"
                            strokeWidth={2.2}
                            strokeDasharray="4 2"
                            strokeOpacity={0.75}
                          />
                          {isTerminal ? (
                            <g>
                              <polygon
                                points={polyPts([tb0, tb3, tt3, tt0])}
                                fill="rgba(14, 165, 233, 0.32)"
                                stroke="#0284c7"
                                strokeWidth={1.2}
                              />
                              <polygon
                                points={polyPts([tb3, tb2, tt2, tt3])}
                                fill="rgba(14, 165, 233, 0.42)"
                                stroke="#0284c7"
                                strokeWidth={1.2}
                              />
                              <polygon
                                points={polyPts([tt0, tt1, tt2, tt3])}
                                fill="rgba(56, 189, 248, 0.38)"
                                stroke="#0284c7"
                                strokeWidth={1.4}
                              />
                            </g>
                          ) : (
                            <circle
                              cx={project(idx, 2.5, deckIdx, 2)[0]}
                              cy={project(idx, 2.5, deckIdx, 2)[1]}
                              r={5}
                              fill="var(--bg-canvas)"
                              stroke="#0284c7"
                              strokeWidth={1.4}
                              strokeDasharray="2.5 1.5"
                            />
                          )}
                          <text
                            x={p0[0]}
                            y={p0[1] - 10}
                            textAnchor="middle"
                            className="svg-spoke-label"
                          >
                            SPOKE {sp.id}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Structures (3D extruded prisms on focused deck + highlighted on other decks if selected/hovered) */}
                {structures.map((loc) => {
                  const runs = getVisibleSectorRuns(loc);
                  const lanes = expandLanes(loc.laneStart, loc.laneEnd);
                  if (runs.length === 0 || lanes.length === 0) return null;
                  const v0 = laneIndex(lanes[0]);
                  const v1 = laneIndex(lanes[lanes.length - 1]) + 1;
                  const style = LOCATION_TYPE_STYLES[loc.type];
                  const isHighlighted = loc.id === selectedLocationId || loc.id === hoveredLocId;
                  const isSel = isFocused && isHighlighted;
                  const h = isFocused || isHighlighted ? (loc.layer === 'atrium' ? 4 : BLOCK_H) : 0;

                  return runs.map(([u0, u1, firstSec], rIdx) => {
                    const b0 = project(u0, v0, deckIdx, 0);
                    const b1 = project(u1 + 1, v0, deckIdx, 0);
                    const b2 = project(u1 + 1, v1, deckIdx, 0);
                    const b3 = project(u0, v1, deckIdx, 0);

                    if (!isFocused && !isHighlighted) {
                      return (
                        <polygon
                          key={`dim-${loc.id}-${rIdx}`}
                          points={polyPts([b0, b1, b2, b3])}
                          fill={style.fill}
                          stroke={style.stroke}
                          strokeWidth={0.8}
                          opacity={0.22}
                          pointerEvents="none"
                        />
                      );
                    }

                    const t0 = project(u0, v0, deckIdx, h);
                    const t1 = project(u1 + 1, v0, deckIdx, h);
                    const t2 = project(u1 + 1, v1, deckIdx, h);
                    const t3 = project(u0, v1, deckIdx, h);

                    const hasSel = selectedLocationId != null;
                    return (
                      <g
                        key={`iso-b-${loc.id}-${rIdx}`}
                        className="svg-location-block"
                        opacity={isHighlighted ? 1 : isFocused ? (hasSel ? 0.32 : 1) : 0.85}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectLocation(loc.id);
                          onPinSector(firstSec);
                          if (!isFocused) onChangeDeck(deck);
                        }}
                        onMouseEnter={() => {
                          setHoveredLocId(loc.id);
                          onHoverSector(firstSec);
                        }}
                        onMouseLeave={() => setHoveredLocId(null)}
                      >
                        {/* Front-left face (u0, v0 -> v1) */}
                        <polygon
                          points={polyPts([b0, b3, t3, t0])}
                          fill={style.fill}
                          stroke={isHighlighted ? '#f59e0b' : style.stroke}
                          strokeWidth={isSel || isHighlighted ? 2.4 : 1.0}
                          fillOpacity={isHighlighted ? 0.96 : 0.85}
                        />
                        {/* Front-bottom face (v1, u0 -> u1+1) */}
                        <polygon
                          points={polyPts([b3, b2, t2, t3])}
                          fill={style.fill}
                          stroke={isHighlighted ? '#f59e0b' : style.stroke}
                          strokeWidth={isSel || isHighlighted ? 2.4 : 1.0}
                          fillOpacity={1}
                        />
                        {/* Top face (lighter) */}
                        <polygon
                          points={polyPts([t0, t1, t2, t3])}
                          fill={style.fill}
                          stroke={isHighlighted ? '#f59e0b' : style.stroke}
                          strokeWidth={isHighlighted ? 2.6 : 1.2}
                          strokeDasharray={loc.layer === 'atrium' ? '4 2' : undefined}
                        />
                        {isFocused && labelMode === 'inline' && (u1 - u0 + 1) * STEP_U >= 42 && (
                          <text
                            x={(t0[0] + t2[0]) / 2}
                            y={(t0[1] + t2[1]) / 2 + 3}
                            textAnchor="middle"
                            className="svg-loc-label"
                            pointerEvents="none"
                          >
                            {getShortLabel(loc, 12)}
                          </text>
                        )}
                        <title>{`${loc.name} (${formatCoordSummary(loc)})`}</title>
                      </g>
                    );
                  });
                })}

                {/* Arteries (circumferential & Stellar-Boom) */}
                {arteries.map((loc) => {
                  const runs = getVisibleSectorRuns(loc);
                  const lanes = expandLanes(loc.laneStart, loc.laneEnd);
                  if (runs.length === 0 || lanes.length === 0) return null;
                  const style = LOCATION_TYPE_STYLES[loc.type];
                  const isTram = loc.type === 'tramway';
                  const transverse = isTransverseArtery(loc);
                  const vMid = (laneIndex(lanes[0]) + laneIndex(lanes[lanes.length - 1]) + 1) / 2;

                  return runs.map(([u0, u1, firstSec], rIdx) => {
                    const pStart = transverse
                      ? project((u0 + u1 + 1) / 2, laneIndex(lanes[0]), deckIdx, 1)
                      : project(u0, vMid, deckIdx, 1);
                    const pEnd = transverse
                      ? project((u0 + u1 + 1) / 2, laneIndex(lanes[lanes.length - 1]) + 1, deckIdx, 1)
                      : project(u1 + 1, vMid, deckIdx, 1);

                    // Check if any cell is enclosed tunnel for subtle casing highlight on focused deck
                    const hasTunnel =
                      isFocused &&
                      !transverse &&
                      Array.from({ length: u1 - u0 + 1 }, (_, k) => sectors[u0 + k]).some(
                        (s) => getArteryPassageMode(locations, s, lanes[0], deck).mode === 'tunnel'
                      );

                    return (
                      <g
                        key={`iso-art-${loc.id}-${rIdx}`}
                        opacity={isFocused ? 1 : 0.22}
                        pointerEvents="none"
                      >
                        {hasTunnel && (
                          <line
                            x1={pStart[0]}
                            y1={pStart[1]}
                            x2={pEnd[0]}
                            y2={pEnd[1]}
                            stroke="var(--ink)"
                            strokeWidth={5}
                            strokeOpacity={0.22}
                          />
                        )}
                        <line
                          x1={pStart[0]}
                          y1={pStart[1]}
                          x2={pEnd[0]}
                          y2={pEnd[1]}
                          stroke={style.stroke}
                          strokeWidth={isFocused ? (isTram ? 2.4 : 2.0) : 1.1}
                          strokeDasharray={isTram ? '5 3' : undefined}
                        />
                        {isFocused && <title>{`${loc.name} (S${String(firstSec).padStart(2, '0')})`}</title>}
                      </g>
                    );
                  });
                })}

                {/* Auto-planned Walking Connections on the focused deck */}
                {showConnections && isFocused && (
                  <g className="iso-connections-layer" pointerEvents="none">
                    {connections
                      .filter((c) => c.deck === deck)
                      .map((conn) => {
                        const isRelated =
                          selectedLocationId != null &&
                          (conn.fromId === selectedLocationId || conn.toId === selectedLocationId);

                        if (conn.kind === 'vertical_lift' && conn.deckTo != null) {
                          const pt = conn.path[0];
                          const uIdx = sectorToIdx.get(pt.sector);
                          if (uIdx == null) return null;
                          const pFrom = project(uIdx + 0.5, pt.laneIdx + 0.5, deckIdx, 4);
                          const pTo = project(uIdx + 0.5, pt.laneIdx + 0.5, conn.deckTo - 1, 4);
                          return (
                            <g key={`iso-c-${conn.id}`}>
                              <line
                                x1={pFrom[0]}
                                y1={pFrom[1]}
                                x2={pTo[0]}
                                y2={pTo[1]}
                                stroke={isRelated ? 'var(--accent)' : '#0d9488'}
                                strokeWidth={isRelated ? 2.2 : 1.5}
                                strokeDasharray="3 2"
                              />
                              <circle
                                cx={pFrom[0]}
                                cy={pFrom[1]}
                                r={3}
                                fill={isRelated ? 'var(--accent)' : '#0d9488'}
                              />
                            </g>
                          );
                        }

                        const pts: Array<[number, number]> = [];
                        for (const p of conn.path) {
                          const uIdx = sectorToIdx.get(p.sector);
                          if (uIdx == null) return null;
                          pts.push(project(uIdx + 0.5, p.laneIdx + 0.5, deckIdx, 2));
                        }
                        if (pts.length < 2) return null;

                        if (conn.kind === 'direct' && pts.length === 2) {
                          const [a, b] = pts;
                          const mx = (a[0] + b[0]) / 2;
                          const my = (a[1] + b[1]) / 2;
                          const dx = (b[0] - a[0]) * 0.25;
                          const dy = (b[1] - a[1]) * 0.25;
                          return (
                            <line
                              key={`iso-c-${conn.id}`}
                              x1={mx - dx}
                              y1={my - dy}
                              x2={mx + dx}
                              y2={my + dy}
                              stroke={isRelated ? 'var(--accent)' : '#0d9488'}
                              strokeWidth={isRelated ? 2.6 : 1.6}
                              strokeLinecap="round"
                            />
                          );
                        }

                        return (
                          <polyline
                            key={`iso-c-${conn.id}`}
                            points={polyPts(pts)}
                            fill="none"
                            stroke={isRelated ? 'var(--accent)' : '#0d9488'}
                            strokeWidth={isRelated ? 2.4 : 1.6}
                            strokeDasharray="4 2"
                            strokeLinecap="round"
                          />
                        );
                      })}
                  </g>
                )}

                {/* POI Markers (only interactive & detailed on focused deck) */}
                {isFocused &&
                  markers.map((m) => {
                    if (m.sectorStart == null) return null;
                    const uIdx = sectorToIdx.get(m.sectorStart);
                    const vIdx = laneIndex(m.laneStart);
                    if (uIdx == null || vIdx < 0) return null;
                    const [mx, my] = project(uIdx + 0.5, vIdx + 0.5, deckIdx, 5);
                    const style = LOCATION_TYPE_STYLES[m.type];
                    const isSel = m.id === selectedLocationId || m.id === hoveredLocId;
                    const r = isSel ? 7 : 5.5;
                    return (
                      <g
                        key={`iso-mkr-${m.id}`}
                        className="svg-marker-pin"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectLocation(m.id);
                          onPinSector(m.sectorStart!);
                        }}
                        onMouseEnter={() => {
                          setHoveredLocId(m.id);
                          onHoverSector(m.sectorStart!);
                        }}
                        onMouseLeave={() => setHoveredLocId(null)}
                      >
                        <polygon
                          points={`${mx},${my - r} ${mx + r},${my} ${mx},${my + r} ${mx - r},${my}`}
                          fill={style.fill}
                          stroke="var(--bg-canvas)"
                          strokeWidth={1.6}
                        />
                        <circle cx={mx} cy={my} r={1.8} fill="var(--bg-canvas)" pointerEvents="none" />
                        <title>{`${m.name} (${formatCoordSummary(m)})`}</title>
                      </g>
                    );
                  })}
              </g>
            );
          })}

          {/* Vertical dashed alignment guides for any multi-deck selected/hovered building */}
          {(() => {
            const hlId = hoveredLocId ?? selectedLocationId;
            if (!hlId) return null;
            const hlLoc = ringLocations.find((l) => l.id === hlId);
            if (!hlLoc || hlLoc.deckStart == null || hlLoc.deckEnd == null || hlLoc.deckStart === hlLoc.deckEnd) {
              return null;
            }
            const runs = getVisibleSectorRuns(hlLoc);
            const lanes = expandLanes(hlLoc.laneStart, hlLoc.laneEnd);
            if (runs.length === 0 || lanes.length === 0) return null;
            const [u0, u1] = runs[0];
            const v0 = laneIndex(lanes[0]);
            const v1 = laneIndex(lanes[lanes.length - 1]) + 1;
            const dLo = Math.min(hlLoc.deckStart, hlLoc.deckEnd) - 1;
            const dHi = Math.max(hlLoc.deckStart, hlLoc.deckEnd) - 1;
            const corners: Array<[number, number]> = [
              [u0, v0],
              [u1 + 1, v0],
              [u1 + 1, v1],
              [u0, v1],
            ];
            return (
              <g pointerEvents="none" className="iso-vertical-guides">
                {corners.map(([u, v], idx) => {
                  const pBot = project(u, v, dLo, 0);
                  const pTop = project(u, v, dHi, BLOCK_H);
                  return (
                    <line
                      key={idx}
                      x1={pBot[0]}
                      y1={pBot[1]}
                      x2={pTop[0]}
                      y2={pTop[1]}
                      stroke="var(--accent)"
                      strokeWidth={1.1}
                      strokeDasharray="3 3"
                      strokeOpacity={0.65}
                    />
                  );
                })}
              </g>
            );
          })()}

          {/* Live synchronized traffic overlay (pedestrians, trams, spoke elevators) */}
          <g ref={simLayerRef} className="svg-sim-layer" pointerEvents="none" />

          {/* Focused-deck-only Stick-and-Balloon Short-Name Callouts (active rendered last on top) */}
          {[...focusedBalloons]
            .sort((a, b) => {
              const aAct = a.id === selectedLocationId || a.id === hoveredLocId ? 1 : 0;
              const bAct = b.id === selectedLocationId || b.id === hoveredLocId ? 1 : 0;
              return aAct - bAct;
            })
            .map((b) => {
              const active = b.id === selectedLocationId || b.id === hoveredLocId;
              const dimmed = selectedLocationId != null && !active;
              return (
                <g
                  key={`iso-bln-${b.id}`}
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
                    points={`${b.ax.toFixed(1)},${b.ay.toFixed(1)} ${b.edgeX.toFixed(1)},${b.edgeY.toFixed(1)} ${b.bx.toFixed(1)},${b.by.toFixed(1)}`}
                    fill="none"
                    stroke={active ? '#f59e0b' : b.color}
                    strokeWidth={active ? 2.3 : 1.0}
                    strokeOpacity={active ? 1 : 0.36}
                  />
                  <circle
                    cx={b.ax}
                    cy={b.ay}
                    r={active ? 3.0 : 2.2}
                    fill={active ? '#f59e0b' : b.color}
                    pointerEvents="none"
                  />
                  <rect
                    x={b.bx - b.pillW / 2}
                    y={b.by - 8}
                    width={b.pillW}
                    height={16}
                    rx={8}
                    fill={active ? b.color : 'var(--bg-canvas)'}
                    stroke={active ? '#f59e0b' : b.color}
                    strokeWidth={active ? 2.1 : 1.2}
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
                  <title>{`${b.fullName} (${b.coords})`}</title>
                </g>
              );
            })}
        </svg>
      </div>
    </div>
  );
};

export const UnrolledIso3DView = React.memo(UnrolledIso3DViewInner);
