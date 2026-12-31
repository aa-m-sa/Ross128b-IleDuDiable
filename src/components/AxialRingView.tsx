import React, { useEffect, useMemo, useRef, useState } from 'react';
import { arc as d3Arc } from 'd3-shape';
import {
  DECKS,
  LOCATION_TYPE_STYLES,
  SECTORS,
  SECTORS_COUNT,
  SPOKES,
  STATION_SPECS,
  type Deck,
  type LocationType,
  type StationLocation,
} from '../types/station';
import { SvgScaleBar } from './SvgScaleBar';
import { expandDecks, expandSectors, formatCoordSummary, getShortLabel } from '../utils/geometry';
import type { LabelMode } from './UnrolledPlanView';
import type { SharedTrafficSim } from '../hooks/useSharedTrafficSim';

interface AxialRingViewProps {
  locations: StationLocation[];
  labelMode: LabelMode;
  trafficSim: SharedTrafficSim;
  activeSector: number;
  pinnedSector: number;
  selectedLocationId: string | null;
  typeFilter?: LocationType | null;
  onSelectLocation: (id: string | null) => void;
  onHoverSector: (sector: number | null) => void;
  onPinSector: (sector: number) => void;
}

const VIEW_W = 580;
const VIEW_H = 440;
const CX = VIEW_W / 2;
const CY = VIEW_H / 2;
const INNER_RING_R = 114;
const DECK_BAND = 13;
const OUTER_HULL_R = INNER_RING_R + 4 * DECK_BAND;
const TRANSFER_R = 45;
const HUB_R = 19;
const PILL_H = 15;
const MIN_GAP_Y = 18;
const SECTOR_ANGLE = (2 * Math.PI) / SECTORS_COUNT;

// Precompute all 192 (sector, deck) cell arcs + 48 full-sector wedge arcs once at module load (0 d3Arc calls per hover!)
const SECTOR_DECK_ARCS: Record<string, string> = {};
const SECTOR_WEDGE_ARCS: Record<number, string> = {};
{
  const arcGen = d3Arc<unknown>();
  for (const sec of SECTORS) {
    const a0 = (sec - 1) * SECTOR_ANGLE;
    const a1 = sec * SECTOR_ANGLE;
    SECTOR_WEDGE_ARCS[sec] =
      arcGen.innerRadius(INNER_RING_R).outerRadius(OUTER_HULL_R).startAngle(a0).endAngle(a1)({}) ?? '';
    for (const deck of DECKS) {
      const idx = 4 - deck;
      const r0 = INNER_RING_R + idx * DECK_BAND;
      SECTOR_DECK_ARCS[`${sec}:${deck}`] =
        arcGen.innerRadius(r0).outerRadius(r0 + DECK_BAND).startAngle(a0).endAngle(a1)({}) ?? '';
    }
  }
}

interface AxialBalloon {
  id: string;
  shortLabel: string;
  fullName: string;
  coords: string;
  color: string;
  sector: number;
  ax: number;
  ay: number;
  ex: number;
  ey: number;
  side: 'left' | 'right';
  pillW: number;
  bx: number;
  by: number;
}

function layoutSideColumn(
  items: Omit<AxialBalloon, 'bx' | 'by'>[],
  side: 'left' | 'right',
  outerR: number
): AxialBalloon[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.ey - b.ey);
  const minY = -CY + 16;
  // Reserve bottom clearance on the left side for the SCALE (AXIAL) bar
  const maxY = side === 'left' ? CY - 42 : CY - 18;

  const ys = sorted.map((it) => Math.max(minY, Math.min(maxY, it.ey)));
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 1; i < ys.length; i++) {
      const gap = ys[i] - ys[i - 1];
      if (gap < MIN_GAP_Y) {
        const push = (MIN_GAP_Y - gap) / 2;
        ys[i - 1] -= push;
        ys[i] += push;
      }
    }
    if (ys[0] < minY) ys[0] = minY;
    if (ys[ys.length - 1] > maxY) ys[ys.length - 1] = maxY;
    for (let i = 1; i < ys.length; i++) {
      if (ys[i] < ys[i - 1] + MIN_GAP_Y) ys[i] = ys[i - 1] + MIN_GAP_Y;
    }
    if (ys[ys.length - 1] > maxY) {
      ys[ys.length - 1] = maxY;
      for (let i = ys.length - 2; i >= 0; i--) {
        if (ys[i] > ys[i + 1] - MIN_GAP_Y) ys[i] = ys[i + 1] - MIN_GAP_Y;
      }
    }
  }

  const labelRailX = side === 'right' ? outerR + 36 : -(outerR + 36);
  return sorted.map((it, i) => ({
    ...it,
    bx: labelRailX,
    by: Math.max(minY, Math.min(maxY, ys[i])),
  }));
}

const AxialRingViewInner: React.FC<AxialRingViewProps> = ({
  locations,
  labelMode,
  trafficSim,
  activeSector,
  pinnedSector,
  selectedLocationId,
  typeFilter = null,
  onSelectLocation,
  onHoverSector,
  onPinSector,
}) => {
  const [hoveredLocId, setHoveredLocId] = useState<string | null>(null);
  const [balloonScope, setBalloonScope] = useState<'nearby' | 'all' | 'selected'>('nearby');
  const simLayerRef = useRef<SVGGElement | null>(null);
  const sectorAngle = SECTOR_ANGLE;
  const outerHullR = OUTER_HULL_R;

  // Imperative 60fps polar SVG overlay synced with the shared station traffic simulation
  useEffect(() => {
    const g = simLayerRef.current;
    if (!g) return;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    while (g.firstChild) g.removeChild(g.firstChild);

    const simInit = trafficSim.simRef.current;
    const pedEls: SVGCircleElement[] = simInit.pedestrians.map((p) => {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('r', p.isInterior ? '1.6' : '1.45');
      c.setAttribute('fill', p.isInterior ? '#0284c7' : '#d97706');
      c.setAttribute('opacity', '0.88');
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
        r.setAttribute('width', tram.kind === 'secondary' ? '5.4' : '6.2');
        r.setAttribute('height', '2.8');
        r.setAttribute('rx', '0.9');
        r.setAttribute('fill', fill);
        r.setAttribute('stroke', stroke);
        r.setAttribute('stroke-width', '0.5');
        g.appendChild(r);
        tramEls.push(r);
      }
    }

    const elevEls: SVGCircleElement[] = simInit.spokeElevators.map(() => {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('r', '2.8');
      c.setAttribute('fill', '#38bdf8');
      c.setAttribute('stroke', '#0369a1');
      c.setAttribute('stroke-width', '0.8');
      g.appendChild(c);
      return c;
    });

    const pedInt = new Uint8Array(pedEls.length);
    for (let i = 0; i < pedEls.length; i++) pedInt[i] = simInit.pedestrians[i].isInterior ? 1 : 0;

    return trafficSim.subscribe((sim) => {
      for (let i = 0; i < pedEls.length && i < sim.pedestrians.length; i++) {
        const ped = sim.pedestrians[i];
        const pt = sim.getPedestrianPoint(ped);
        const a = (pt.sector - 0.5) * sectorAngle;
        const r = INNER_RING_R + (4 - pt.deck + (1 - pt.deckFrac)) * DECK_BAND;
        const el = pedEls[i];
        el.setAttribute('cx', (Math.sin(a) * r).toFixed(1));
        el.setAttribute('cy', (-Math.cos(a) * r).toFixed(1));
        const flag = ped.isInterior ? 1 : 0;
        if (pedInt[i] !== flag) {
          pedInt[i] = flag;
          el.setAttribute('fill', ped.isInterior ? '#0284c7' : '#d97706');
          el.setAttribute('r', ped.isInterior ? '1.7' : '1.45');
        }
      }

      let tIdx = 0;
      for (const tram of sim.trams) {
        for (const carOff of [-0.14, 0.14]) {
          const el = tramEls[tIdx++];
          if (!el) continue;
          const sCar =
            tram.minSector != null
              ? Math.max(tram.minSector, Math.min(tram.maxSector ?? tram.minSector, tram.sector + carOff * tram.dir))
              : ((tram.sector + carOff * tram.dir - 1 + SECTORS_COUNT) % SECTORS_COUNT) + 1;
          const a = (sCar - 0.5) * sectorAngle;
          const deckBandPos = 4 - tram.deck + 0.55;
          const r = INNER_RING_R + deckBandPos * DECK_BAND + tram.laneOffset * 3.5;
          const tx = Math.sin(a) * r;
          const ty = -Math.cos(a) * r;
          const deg = (a * 180) / Math.PI;
          el.setAttribute(
            'transform',
            `translate(${tx.toFixed(1)},${ty.toFixed(1)}) rotate(${deg.toFixed(1)}) translate(-3.1,-1.4)`
          );
        }
      }

      for (let i = 0; i < elevEls.length && i < sim.spokeElevators.length; i++) {
        const ev = sim.spokeElevators[i];
        const rad = (ev.spokeAngleDeg * Math.PI) / 180;
        const r = TRANSFER_R + ev.radialT * (outerHullR - TRANSFER_R - 4);
        const perp = ev.sideOffset * 12;
        const ex = Math.sin(rad) * r + Math.cos(rad) * perp;
        const ey = -Math.cos(rad) * r + Math.sin(rad) * perp;
        elevEls[i].setAttribute('cx', ex.toFixed(1));
        elevEls[i].setAttribute('cy', ey.toFixed(1));
      }
    });
  }, [trafficSim, trafficSim.version, sectorAngle, outerHullR]);

  // Map each (sector, deck) to the primary non-artery, non-marker location occupying it
  const cellOccupancy = useMemo(() => {
    const map = new Map<string, StationLocation>();
    const ringStructures = locations.filter(
      (l) => l.zone === 'ring' && l.layer !== 'artery' && l.layer !== 'marker' && l.type !== 'marker'
    );
    for (const loc of ringStructures) {
      const secs = expandSectors(loc.sectorStart, loc.sectorEnd);
      const decks = expandDecks(loc.deckStart, loc.deckEnd);
      for (const s of secs) {
        for (const d of decks) {
          map.set(`${s}:${d}`, loc);
        }
      }
    }
    return map;
  }, [locations]);

  const ringMarkers = useMemo(
    () =>
      locations.filter(
        (l) => l.zone === 'ring' && (l.layer === 'marker' || l.type === 'marker')
      ),
    [locations]
  );

  const transferDocks = useMemo(
    () => locations.filter((l) => l.zone === 'transfer_ring'),
    [locations]
  );

  // D4 is innermost (index 0), D1 is outermost (index 3)
  const deckRadiusRange = (deck: Deck): [number, number] => {
    const idx = 4 - deck;
    const r0 = INNER_RING_R + idx * DECK_BAND;
    return [r0, r0 + DECK_BAND];
  };

  // Compute perimeter short-name balloons for structures + markers
  const balloons = useMemo(() => {
    if (labelMode !== 'balloons') return [];
    const items = locations.filter((l) => l.zone === 'ring' && l.layer !== 'artery');
    const leftRaw: Omit<AxialBalloon, 'bx' | 'by'>[] = [];
    const rightRaw: Omit<AxialBalloon, 'bx' | 'by'>[] = [];

    for (const loc of items) {
      const secs = expandSectors(loc.sectorStart, loc.sectorEnd);
      const decks = expandDecks(loc.deckStart, loc.deckEnd);
      if (secs.length === 0 || decks.length === 0) continue;

      const midSec = secs[Math.floor(secs.length / 2)];
      const midAngle = (midSec - 0.5) * sectorAngle;
      const topDeck = Math.min(...decks) as Deck; // outermost deck (D1 = smallest number)
      const [r0, r1] = deckRadiusRange(topDeck);
      const anchorR = (r0 + r1) / 2;
      const elbowR = outerHullR + 20;

      const ax = Math.sin(midAngle) * anchorR;
      const ay = -Math.cos(midAngle) * anchorR;
      const ex = Math.sin(midAngle) * elbowR;
      const ey = -Math.cos(midAngle) * elbowR;
      const side: 'left' | 'right' = Math.sin(midAngle) >= 0 ? 'right' : 'left';
      const shortLabel = getShortLabel(loc, 13);
      const pillW = Math.max(30, shortLabel.length * 5.2 + 10);
      const style = LOCATION_TYPE_STYLES[loc.type];

      if (balloonScope === 'selected' && loc.id !== selectedLocationId) continue;
      if (typeFilter && loc.type !== typeFilter && loc.id !== selectedLocationId) continue;
      if (balloonScope === 'nearby' && loc.id !== selectedLocationId) {
        let dSec = Math.abs(midSec - pinnedSector);
        dSec = Math.min(dSec, SECTORS_COUNT - dSec);
        if (dSec > 3) continue;
      }

      const raw: Omit<AxialBalloon, 'bx' | 'by'> = {
        id: loc.id,
        shortLabel,
        fullName: loc.name,
        coords: formatCoordSummary(loc),
        color: loc.type === 'marker' ? style.fill : style.stroke,
        sector: midSec,
        ax,
        ay,
        ex,
        ey,
        side,
        pillW,
      };
      if (side === 'right') rightRaw.push(raw);
      else leftRaw.push(raw);
    }

    return [
      ...layoutSideColumn(leftRaw, 'left', outerHullR),
      ...layoutSideColumn(rightRaw, 'right', outerHullR),
    ];
  }, [locations, labelMode, sectorAngle, outerHullR, balloonScope, pinnedSector, selectedLocationId, typeFilter]);

  // Memoize the 192 static sector×deck cell paths independently of activeSector hover
  const sectorCellsLayer = useMemo(
    () =>
      SECTORS.map((sec) => (
        <g
          key={sec}
          onMouseEnter={() => onHoverSector(sec)}
          onClick={() => onPinSector(sec)}
        >
          {DECKS.map((deck) => {
            const occ = cellOccupancy.get(`${sec}:${deck}`);
            const isSel =
              occ != null && (occ.id === selectedLocationId || occ.id === hoveredLocId);
            const isDimmedByFilter = Boolean(typeFilter && occ && occ.type !== typeFilter && !isSel);
            const fill = occ ? LOCATION_TYPE_STYLES[occ.type].fill : 'transparent';
            const stroke = isSel ? '#f59e0b' : 'var(--grid-line)';

            return (
              <path
                key={`${sec}-${deck}`}
                d={SECTOR_DECK_ARCS[`${sec}:${deck}`]}
                fill={fill}
                fillOpacity={isDimmedByFilter ? 0.14 : 1}
                stroke={stroke}
                strokeWidth={isSel ? 2.0 : 0.6}
                className="svg-axial-cell"
                onClick={(e) => {
                  if (occ) {
                    e.stopPropagation();
                    onSelectLocation(occ.id);
                    onPinSector(sec);
                  }
                }}
              />
            );
          })}
        </g>
      )),
    [cellOccupancy, selectedLocationId, hoveredLocId, typeFilter, onHoverSector, onPinSector, onSelectLocation]
  );

  return (
    <div className="axial-wrapper" onMouseLeave={() => onHoverSector(null)}>
      {labelMode === 'balloons' && (
        <div className="axial-scope-bar segmented" title="Filter Axial Ring callout balloons">
          <button
            type="button"
            className={balloonScope === 'nearby' ? 'active' : ''}
            onClick={() => setBalloonScope('nearby')}
          >
            ±3 Sec
          </button>
          <button
            type="button"
            className={balloonScope === 'all' ? 'active' : ''}
            onClick={() => setBalloonScope('all')}
          >
            All
          </button>
          <button
            type="button"
            className={balloonScope === 'selected' ? 'active' : ''}
            onClick={() => setBalloonScope('selected')}
          >
            Sel
          </button>
        </div>
      )}
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="axial-svg"
        role="img"
        aria-label="Axial Ring View"
      >
        <g transform={`translate(${CX}, ${CY})`}>
          {/* Spin direction indicator */}
          <path
            d={`M ${Math.sin(0.55) * (outerHullR + 20)} ${-Math.cos(0.55) * (outerHullR + 20)} A ${
              outerHullR + 20
            } ${outerHullR + 20} 0 0 1 ${Math.sin(1.05) * (outerHullR + 20)} ${
              -Math.cos(1.05) * (outerHullR + 20)
            }`}
            fill="none"
            className="svg-spin-arrow"
          />
          <text
            x={Math.sin(0.8) * (outerHullR + 28)}
            y={-Math.cos(0.8) * (outerHullR + 28)}
            textAnchor="middle"
            className="svg-micro-label"
          >
            2.0 RPM
          </text>

          {/* 4 Spokes */}
          {SPOKES.map((sp) => {
            const rad = (sp.angleDeg * Math.PI) / 180;
            const x1 = Math.sin(rad) * TRANSFER_R;
            const y1 = -Math.cos(rad) * TRANSFER_R;
            const x2 = Math.sin(rad) * INNER_RING_R;
            const y2 = -Math.cos(rad) * INNER_RING_R;
            const lx = Math.sin(rad) * (outerHullR + 24);
            const ly = -Math.cos(rad) * (outerHullR + 24);
            return (
              <g key={sp.id}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} className="svg-spoke-truss" />
                <text x={lx} y={ly + 3} textAnchor="middle" className="svg-spoke-label">
                  {sp.id}
                </text>
              </g>
            );
          })}

          {/* 48 Sectors x 4 Decks (memoized independently of activeSector hover) */}
          {sectorCellsLayer}

          {/* Lightweight single-sector hover/active wedge + sector numbers */}
          <path
            d={SECTOR_WEDGE_ARCS[activeSector]}
            fill="var(--accent-soft)"
            fillOpacity={0.35}
            className="svg-axial-active-wedge"
            pointerEvents="none"
          />
          {SECTORS.map((sec) => {
            if (sec !== 1 && sec !== 48 && sec % 3 !== 0) return null;
            const isActive = sec === activeSector;
            const midA = (sec - 0.5) * sectorAngle;
            const lr = outerHullR + 10;
            return (
              <text
                key={`lbl-${sec}`}
                x={Math.sin(midA) * lr}
                y={-Math.cos(midA) * lr + 3}
                textAnchor="middle"
                className={`svg-axial-num ${isActive ? 'is-active' : ''}`}
                pointerEvents="none"
              >
                {String(sec).padStart(2, '0')}
              </text>
            );
          })}

          {/* Inner & outer hull rings */}
          <circle r={INNER_RING_R} fill="none" className="svg-hull-ring" pointerEvents="none" />
          <circle r={outerHullR} fill="none" className="svg-hull-ring" pointerEvents="none" />

          {/* POI Markers on Ring */}
          {ringMarkers.map((m) => {
            if (m.sectorStart == null) return null;
            const deck: Deck = m.deckStart ?? 1;
            const [r0, r1] = deckRadiusRange(deck);
            const midR = (r0 + r1) / 2;
            const midA = (m.sectorStart - 0.5) * sectorAngle;
            const mx = Math.sin(midA) * midR;
            const my = -Math.cos(midA) * midR;
            const style = LOCATION_TYPE_STYLES[m.type];
            const isSel = m.id === selectedLocationId || m.id === hoveredLocId;
            return (
              <g
                key={`ax-mkr-${m.id}`}
                className="svg-marker-pin"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectLocation(m.id);
                  onPinSector(m.sectorStart!);
                }}
              >
                <circle
                  cx={mx}
                  cy={my}
                  r={isSel ? 5.2 : 3.8}
                  fill={style.fill}
                  stroke="var(--bg-canvas)"
                  strokeWidth={1.4}
                />
                <title>{`${m.name} (S${String(m.sectorStart).padStart(2, '0')} L${m.laneStart ?? '?'} D${deck})`}</title>
              </g>
            );
          })}

          {/* 30m Transfer Ring (0.13 g) */}
          <circle r={TRANSFER_R} fill="none" className="svg-transfer-ring" />
          <circle r={HUB_R} className="svg-hub-circle" />
          <text y={3} textAnchor="middle" className="svg-hub-label">
            HUB
          </text>
          <text y={TRANSFER_R - 7} textAnchor="middle" className="svg-micro-label">
            30m (0.13g)
          </text>

          {/* Transfer Ring Docks */}
          {SPOKES.map((sp) => {
            const dock = transferDocks.find((d) => d.laneStart?.toUpperCase() === sp.id);
            const rad = (sp.angleDeg * Math.PI) / 180;
            const dx = Math.sin(rad) * TRANSFER_R;
            const dy = -Math.cos(rad) * TRANSFER_R;
            const isSel = dock != null && dock.id === selectedLocationId;
            return (
              <g
                key={`dock-${sp.id}`}
                className="svg-dock-node"
                onClick={(e) => {
                  e.stopPropagation();
                  if (dock) onSelectLocation(dock.id);
                }}
              >
                <circle
                  cx={dx}
                  cy={dy}
                  r={isSel ? 7 : 5}
                  fill={dock ? LOCATION_TYPE_STYLES[dock.type].stroke : 'var(--muted)'}
                  stroke="var(--bg-canvas)"
                  strokeWidth={1.5}
                />
                {dock && <title>{`${dock.name} (Spoke ${sp.id})`}</title>}
              </g>
            );
          })}

          {/* Live synchronized traffic overlay (pedestrians, trams, spoke elevators) */}
          <g ref={simLayerRef} className="svg-sim-layer" pointerEvents="none" />

          {/* Perimeter Short-Name Stick-and-Balloon Callouts (active rendered last on top) */}
          {[...balloons]
            .sort((a, b) => {
              const aAct = a.id === selectedLocationId || a.id === hoveredLocId ? 1 : 0;
              const bAct = b.id === selectedLocationId || b.id === hoveredLocId ? 1 : 0;
              return aAct - bAct;
            })
            .map((b) => {
              const active = b.id === selectedLocationId || b.id === hoveredLocId;
              const dimmed = selectedLocationId != null && !active;
              const pillX = b.side === 'right' ? b.bx : b.bx - b.pillW;
              const stickEndX = b.side === 'right' ? b.bx : b.bx;
              return (
                <g
                  key={`ax-bln-${b.id}`}
                  className={`svg-balloon ${active ? 'is-active' : ''}`}
                  opacity={dimmed ? 0.45 : 1}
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
                    points={`${b.ax},${b.ay} ${b.ex},${b.ey} ${stickEndX},${b.by}`}
                    fill="none"
                    stroke={active ? '#f59e0b' : b.color}
                    strokeWidth={active ? 2.1 : 0.95}
                    strokeOpacity={active ? 1 : 0.55}
                  />
                  <circle
                    cx={b.ax}
                    cy={b.ay}
                    r={active ? 2.8 : 2}
                    fill={active ? '#f59e0b' : b.color}
                    pointerEvents="none"
                  />
                  <rect
                    x={pillX}
                    y={b.by - PILL_H / 2}
                    width={b.pillW}
                    height={PILL_H}
                    rx={7.5}
                    fill={active ? b.color : 'var(--bg-canvas)'}
                    stroke={active ? '#f59e0b' : b.color}
                    strokeWidth={active ? 2.0 : 1.2}
                  />
                  <text
                    x={pillX + b.pillW / 2}
                    y={b.by + 2.8}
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
        </g>

        {/* Geometric Scale Bar (exact to outer hull diameter 447.1 m) */}
        <SvgScaleBar
          x={14}
          y={VIEW_H - 22}
          widthPx={(100 / (STATION_SPECS.ringDiameterM / 2)) * outerHullR}
          meters={100}
          segments={2}
          label="SCALE (AXIAL)"
        />
      </svg>
    </div>
  );
};

export const AxialRingView = React.memo(AxialRingViewInner);
