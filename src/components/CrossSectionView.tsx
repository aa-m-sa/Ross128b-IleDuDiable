import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DECKS,
  DECK_INFO,
  LANES,
  LOCATION_TYPE_STYLES,
  SECTORS_COUNT,
  SPOKES,
  STATION_SPECS,
  type Deck,
  type LocationType,
  type StationLocation,
} from '../types/station';
import { SPOKE_D4_HUB_SECTORS } from '../utils/connections';
import { SvgScaleBar } from './SvgScaleBar';
import {
  expandDecks,
  expandLanes,
  formatCoordSummary,
  getArteryPassageMode,
  getShortLabel,
  isTransverseArtery,
  laneIndex,
  locationCoversSector,
} from '../utils/geometry';
import type { LabelMode } from './UnrolledPlanView';
import type { SharedTrafficSim } from '../hooks/useSharedTrafficSim';

interface CrossSectionViewProps {
  locations: StationLocation[];
  labelMode: LabelMode;
  editArteries: boolean;
  trafficSim: SharedTrafficSim;
  sector: number;
  selectedLocationId: string | null;
  typeFilter?: LocationType | null;
  onSelectLocation: (id: string | null) => void;
}

const CELL_W = 44;
const CELL_H = 34;
const MT = 28;
const PILL_H = 15;
const MIN_GAP_Y = 19;

interface XSecBalloon {
  id: string;
  shortLabel: string;
  fullName: string;
  coords: string;
  color: string;
  ax: number;
  ay: number;
  side: 'left' | 'right';
  pillW: number;
  by: number;
}

function layoutColumnY(
  items: Omit<XSecBalloon, 'by'>[],
  gridH: number
): XSecBalloon[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.ay - b.ay);
  const minY = -8;
  const maxY = gridH + 8;

  const ys = sorted.map((it) => Math.max(minY, Math.min(maxY, it.ay)));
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

  return sorted.map((it, i) => ({
    ...it,
    by: Math.max(minY, Math.min(maxY, ys[i])),
  }));
}

const CrossSectionViewInner: React.FC<CrossSectionViewProps> = ({
  locations,
  labelMode,
  editArteries,
  trafficSim,
  sector,
  selectedLocationId,
  typeFilter = null,
  onSelectLocation,
}) => {
  const [hoveredLocId, setHoveredLocId] = useState<string | null>(null);
  const simLayerRef = useRef<SVGGElement | null>(null);
  const sectorRef = useRef<number>(sector);
  sectorRef.current = sector;
  const renderSimTickRef = useRef<((sim: typeof trafficSim.simRef.current) => void) | null>(null);
  const useBalloons = labelMode === 'balloons';

  const gridW = LANES.length * CELL_W;
  const gridH = DECKS.length * CELL_H;
  const ml = useBalloons ? 114 : 52;
  const mr = useBalloons ? 114 : 54;
  const totalW = ml + gridW + mr;
  const totalH = MT + gridH + 46;

  // Imperative 60fps cross-section overlay synced with the shared station traffic simulation
  useEffect(() => {
    const g = simLayerRef.current;
    if (!g) return;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    while (g.firstChild) g.removeChild(g.firstChild);

    const simInit = trafficSim.simRef.current;
    const pedEls: SVGCircleElement[] = simInit.pedestrians.map((p) => {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('r', p.isInterior ? '2.8' : '2.5');
      c.setAttribute('fill', p.isInterior ? '#0284c7' : '#d97706');
      c.setAttribute('stroke', '#ffffff');
      c.setAttribute('stroke-width', '0.6');
      g.appendChild(c);
      return c;
    });

    const tramEls: SVGRectElement[] = simInit.trams.map((tram) => {
      const r = document.createElementNS(SVG_NS, 'rect');
      r.setAttribute('width', '9');
      r.setAttribute('height', '6.5');
      r.setAttribute('rx', '1.5');
      r.setAttribute(
        'fill',
        tram.kind === 'secondary' ? '#0ea5e9' : tram.kind === 'cargo' ? '#f97316' : '#ef4444'
      );
      r.setAttribute(
        'stroke',
        tram.kind === 'secondary' ? '#0369a1' : tram.kind === 'cargo' ? '#9a3412' : '#7f1d1d'
      );
      r.setAttribute('stroke-width', '0.8');
      g.appendChild(r);
      return r;
    });

    const elevEls: SVGRectElement[] = simInit.spokeElevators.map(() => {
      const r = document.createElementNS(SVG_NS, 'rect');
      r.setAttribute('width', '8');
      r.setAttribute('height', '10');
      r.setAttribute('rx', '1.5');
      r.setAttribute('fill', '#38bdf8');
      r.setAttribute('stroke', '#0369a1');
      r.setAttribute('stroke-width', '0.9');
      g.appendChild(r);
      return r;
    });

    const pedVis = new Uint8Array(pedEls.length);
    const pedInt = new Uint8Array(pedEls.length);
    for (let i = 0; i < pedEls.length; i++) {
      pedVis[i] = 2;
      pedInt[i] = simInit.pedestrians[i].isInterior ? 1 : 0;
    }
    const tramVis = new Uint8Array(tramEls.length).fill(2);
    const elevVis = new Uint8Array(elevEls.length).fill(2);

    const renderTick = (sim: typeof simInit) => {
      const curSec = sectorRef.current;
      const spoke = SPOKES.find(
        (sp) => sp.progradeSector === curSec || sp.retrogradeSector === curSec
      );
      const sectorDist = (sFloat: number) => {
        let d = sFloat - curSec;
        if (d > SECTORS_COUNT / 2) d -= SECTORS_COUNT;
        if (d < -SECTORS_COUNT / 2) d += SECTORS_COUNT;
        return Math.abs(d);
      };

      for (let i = 0; i < pedEls.length && i < sim.pedestrians.length; i++) {
        const ped = sim.pedestrians[i];
        const pt = sim.getPedestrianPoint(ped);
        const el = pedEls[i];
        if (sectorDist(pt.sector) > 0.55) {
          if (pedVis[i] !== 0) {
            pedVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
          continue;
        }
        const px = (pt.lane + 0.5) * CELL_W;
        const py = (4 - pt.deck + (1 - pt.deckFrac)) * CELL_H;
        if (pedVis[i] !== 1) {
          pedVis[i] = 1;
          el.setAttribute('visibility', 'visible');
        }
        el.setAttribute('cx', px.toFixed(1));
        el.setAttribute('cy', py.toFixed(1));
        const flag = ped.isInterior ? 1 : 0;
        if (pedInt[i] !== flag) {
          pedInt[i] = flag;
          el.setAttribute('fill', ped.isInterior ? '#0284c7' : '#d97706');
          el.setAttribute('r', ped.isInterior ? '2.9' : '2.5');
        }
      }

      for (let i = 0; i < tramEls.length && i < sim.trams.length; i++) {
        const tram = sim.trams[i];
        const el = tramEls[i];
        if (sectorDist(tram.sector) > 0.55) {
          if (tramVis[i] !== 0) {
            tramVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
          continue;
        }
        const tx = (tram.lane + 0.5 + tram.laneOffset * 1.4) * CELL_W;
        const ty = (4 - tram.deck + 0.74) * CELL_H;
        if (tramVis[i] !== 1) {
          tramVis[i] = 1;
          el.setAttribute('visibility', 'visible');
        }
        el.setAttribute('x', (tx - 4.5).toFixed(1));
        el.setAttribute('y', (ty - 3.25).toFixed(1));
      }

      for (let i = 0; i < elevEls.length && i < sim.spokeElevators.length; i++) {
        const ev = sim.spokeElevators[i];
        const el = elevEls[i];
        if (!spoke || ev.spokeAngleDeg !== spoke.angleDeg || ev.radialT < 0.68) {
          if (elevVis[i] !== 0) {
            elevVis[i] = 0;
            el.setAttribute('visibility', 'hidden');
          }
          continue;
        }
        const deckFloat = Math.max(1, Math.min(4.2, 1 + ((1 - ev.radialT) / 0.28) * 3));
        const ex = 3 * CELL_W + ev.sideOffset * 32;
        const ey = (4 - deckFloat + 0.5) * CELL_H;
        if (elevVis[i] !== 1) {
          elevVis[i] = 1;
          el.setAttribute('visibility', 'visible');
        }
        el.setAttribute('x', (ex - 4).toFixed(1));
        el.setAttribute('y', (ey - 5).toFixed(1));
      }
    };

    renderSimTickRef.current = renderTick;
    return trafficSim.subscribe(renderTick);
  }, [trafficSim, trafficSim.version]);

  // Immediately update existing sim nodes when hovered/pinned sector changes (zero DOM recreation!)
  useEffect(() => {
    renderSimTickRef.current?.(trafficSim.simRef.current);
  }, [sector, trafficSim]);

  const { sectorLocs, sectorMarkers } = useMemo(() => {
    const matching = locations.filter((l) => locationCoversSector(l, sector));
    const markers = matching.filter((l) => l.layer === 'marker' || l.type === 'marker');
    const rest = matching.filter((l) => l.layer !== 'marker' && l.type !== 'marker');
    return {
      sectorLocs: [
        ...rest.filter((l) => l.layer !== 'artery'),
        ...rest.filter((l) => l.layer === 'artery'),
      ],
      sectorMarkers: markers,
    };
  }, [locations, sector]);

  // D4 at top (row 0), D1 at bottom (row 3)
  const deckToRow = (d: Deck) => 4 - d;

  // Build left (Lanes A-C) and right (Lanes D-F) callout columns
  const balloons = useMemo(() => {
    if (!useBalloons) return [];
    const leftRaw: Omit<XSecBalloon, 'by'>[] = [];
    const rightRaw: Omit<XSecBalloon, 'by'>[] = [];

    for (const loc of [...sectorLocs, ...sectorMarkers]) {
      const lanes = expandLanes(loc.laneStart, loc.laneEnd);
      const decks = expandDecks(loc.deckStart, loc.deckEnd);
      if (lanes.length === 0 || decks.length === 0) continue;

      const lStart = laneIndex(lanes[0]);
      const lEnd = laneIndex(lanes[lanes.length - 1]);
      const midLane = (lStart + lEnd + 1) / 2;
      const side: 'left' | 'right' = midLane <= 3 ? 'left' : 'right';

      const topDeck = Math.max(...decks) as Deck;
      const botDeck = Math.min(...decks) as Deck;
      const ax = side === 'left' ? lStart * CELL_W + 8 : (lEnd + 1) * CELL_W - 8;
      const ay = ((deckToRow(topDeck) + deckToRow(botDeck) + 1) / 2) * CELL_H;
      const shortLabel = getShortLabel(loc, 13);
      const pillW = Math.max(30, shortLabel.length * 5.2 + 10);
      const style = LOCATION_TYPE_STYLES[loc.type];

      const item: Omit<XSecBalloon, 'by'> = {
        id: loc.id,
        shortLabel,
        fullName: loc.name,
        coords: formatCoordSummary(loc),
        color: loc.type === 'marker' ? style.fill : style.stroke,
        ax,
        ay,
        side,
        pillW,
      };
      if (side === 'left') leftRaw.push(item);
      else rightRaw.push(item);
    }

    return [...layoutColumnY(leftRaw, gridH), ...layoutColumnY(rightRaw, gridH)];
  }, [useBalloons, sectorLocs, sectorMarkers, gridH]);

  return (
    <div className="xsec-wrapper">
      <svg
        viewBox={`0 0 ${totalW} ${totalH}`}
        className="xsec-svg"
        role="img"
        aria-label={`Hull Cross-Section for Sector ${sector}`}
      >
        <g transform={`translate(${ml}, ${MT})`}>
          {/* Outer bulk shield outline */}
          <rect
            x={-4}
            y={-4}
            width={gridW + 8}
            height={gridH + 8}
            rx={3}
            className="svg-xsec-shield"
          />
          <rect x={0} y={0} width={gridW} height={gridH} className="svg-hull-bg" />

          {/* Grid lines */}
          {LANES.map((lane, lIdx) => (
            <g key={lane}>
              <line
                x1={lIdx * CELL_W}
                y1={0}
                x2={lIdx * CELL_W}
                y2={gridH}
                className={lIdx === 2 || lIdx === 4 ? 'svg-bulkhead-line' : 'svg-grid-line'}
              />
              <text
                x={lIdx * CELL_W + CELL_W / 2}
                y={-10}
                textAnchor="middle"
                className="svg-axis-lane"
              >
                {lane}
              </text>
            </g>
          ))}

          {[4, 3, 2, 1].map((d) => {
            const deck = d as Deck;
            const row = deckToRow(deck);
            return (
              <g key={deck}>
                <line
                  x1={0}
                  y1={row * CELL_H}
                  x2={gridW}
                  y2={row * CELL_H}
                  className="svg-grid-line"
                />
                <text
                  x={-8}
                  y={row * CELL_H + CELL_H / 2 + 4}
                  textAnchor="end"
                  className="svg-axis-lane"
                >
                  D{deck}
                </text>
                {!useBalloons && (
                  <text
                    x={gridW + 8}
                    y={row * CELL_H + CELL_H / 2 + 4}
                    textAnchor="start"
                    className="svg-micro-label"
                  >
                    {DECK_INFO[deck].gravity}
                  </text>
                )}
              </g>
            );
          })}

          {/* Locations in this sector */}
          {sectorLocs.map((loc) => {
            const lanes = expandLanes(loc.laneStart, loc.laneEnd);
            const decks = expandDecks(loc.deckStart, loc.deckEnd);
            if (lanes.length === 0 || decks.length === 0) return null;

            const x = laneIndex(lanes[0]) * CELL_W;
            const w = lanes.length * CELL_W;
            const topDeck = Math.max(...decks) as Deck;
            const botDeck = Math.min(...decks) as Deck;
            const y = deckToRow(topDeck) * CELL_H;
            const h = (deckToRow(botDeck) - deckToRow(topDeck) + 1) * CELL_H;

            const style = LOCATION_TYPE_STYLES[loc.type];
            const isSel = loc.id === selectedLocationId || loc.id === hoveredLocId;
            const isArtery = loc.layer === 'artery';

            if (isArtery) {
              const transverse = isTransverseArtery(loc);
              if (transverse) {
                // Horizontal Stellar <-> Boom corridor spanning across lanes in the cross-section
                const by = y + h - 12;
                const bh = 9;
                return (
                  <g
                    key={loc.id}
                    className={`svg-xsec-block ${isSel ? 'is-selected' : ''}`}
                    pointerEvents={editArteries ? undefined : 'none'}
                    onClick={() => editArteries && onSelectLocation(loc.id)}
                    onMouseEnter={() => editArteries && setHoveredLocId(loc.id)}
                    onMouseLeave={() => setHoveredLocId(null)}
                  >
                    <rect
                      x={x + 2}
                      y={by}
                      width={Math.max(8, w - 4)}
                      height={bh}
                      fill={style.fill}
                      stroke={style.stroke}
                      strokeWidth={isSel ? 2.2 : 1.4}
                      rx={2}
                    />
                    {lanes.map((ln) => {
                      const { mode } = getArteryPassageMode(locations, sector, ln, botDeck);
                      if (mode === 'open') return null;
                      const lx = laneIndex(ln) * CELL_W;
                      return (
                        <line
                          key={`xt-${ln}`}
                          x1={lx + 2}
                          y1={by - 2.5}
                          x2={lx + CELL_W - 2}
                          y2={by - 2.5}
                          stroke="var(--ink)"
                          strokeWidth={mode === 'tunnel' ? 1.8 : 1.4}
                          strokeDasharray={mode === 'underpass' ? '3 2' : undefined}
                          pointerEvents="none"
                        />
                      );
                    })}
                    <title>{`${loc.name} (Stellar–Boom corridor)`}</title>
                  </g>
                );
              }

              const { mode } = getArteryPassageMode(locations, sector, lanes[0], botDeck);
              const padX = 9;
              const bw = Math.max(8, w - padX * 2);
              const bx = x + padX;
              const by = mode === 'open' ? y + h - 13 : y + 8;
              const bh = mode === 'open' ? 10 : Math.max(10, h - 16);

              return (
                <g
                  key={loc.id}
                  className={`svg-xsec-block ${isSel ? 'is-selected' : ''}`}
                  pointerEvents={editArteries ? undefined : 'none'}
                  onClick={() => editArteries && onSelectLocation(loc.id)}
                  onMouseEnter={() => editArteries && setHoveredLocId(loc.id)}
                  onMouseLeave={() => setHoveredLocId(null)}
                >
                  {mode === 'tunnel' && (
                    <g pointerEvents="none">
                      <rect
                        x={bx - 3}
                        y={by - 3}
                        width={bw + 6}
                        height={bh + 6}
                        rx={3}
                        fill="var(--bg-canvas)"
                        fillOpacity={0.9}
                        stroke="var(--ink)"
                        strokeWidth={1.7}
                      />
                      {/* Modular portal rivets / bore frame corner brackets */}
                      <line x1={bx - 5} y1={by - 3} x2={bx - 3} y2={by - 3} stroke="var(--ink)" strokeWidth={2.0} />
                      <line x1={bx + bw + 3} y1={by - 3} x2={bx + bw + 5} y2={by - 3} stroke="var(--ink)" strokeWidth={2.0} />
                    </g>
                  )}
                  {mode === 'underpass' && (
                    <g pointerEvents="none">
                      {/* Open ground-level bridge colonnade / arcade pillars */}
                      <line
                        x1={x + 3}
                        y1={by - 3}
                        x2={x + w - 3}
                        y2={by - 3}
                        stroke="var(--ink)"
                        strokeWidth={2}
                        strokeDasharray="3 2"
                      />
                      <line x1={x + 5} y1={by - 3} x2={x + 5} y2={y + h - 2} stroke="var(--ink)" strokeWidth={1.4} strokeOpacity={0.65} />
                      <line x1={x + w - 5} y1={by - 3} x2={x + w - 5} y2={y + h - 2} stroke="var(--ink)" strokeWidth={1.4} strokeOpacity={0.65} />
                    </g>
                  )}
                  <rect
                    x={bx}
                    y={by}
                    width={bw}
                    height={bh}
                    fill={style.fill}
                    stroke={style.stroke}
                    strokeWidth={isSel ? 2.2 : 1.4}
                    rx={2}
                  />
                  {labelMode === 'inline' && (
                    <text
                      x={x + w / 2}
                      y={by + bh / 2 + 3}
                      textAnchor="middle"
                      className="svg-xsec-label"
                      pointerEvents="none"
                    >
                      {getShortLabel(loc, Math.max(3, Math.floor(bw / 6)))}
                    </text>
                  )}
                  <title>{`${loc.name} (${mode})`}</title>
                </g>
              );
            }

            const isDimmedByFilter = Boolean(typeFilter && loc.type !== typeFilter && !isSel);
            return (
              <g
                key={loc.id}
                className={`svg-xsec-block ${isSel ? 'is-selected' : ''}`}
                opacity={isDimmedByFilter ? 0.18 : 1}
                onClick={() => onSelectLocation(loc.id)}
                onMouseEnter={() => setHoveredLocId(loc.id)}
                onMouseLeave={() => setHoveredLocId(null)}
              >
                <rect
                  x={x + 2}
                  y={y + 2}
                  width={Math.max(4, w - 4)}
                  height={Math.max(4, h - 4)}
                  fill={style.fill}
                  stroke={isSel ? '#f59e0b' : style.stroke}
                  strokeWidth={isSel ? 2.6 : 1.4}
                  strokeDasharray={loc.layer === 'atrium' || loc.type === 'open_area' ? '4 2' : undefined}
                  rx={2}
                />
                {labelMode === 'inline' && (
                  <text
                    x={x + w / 2}
                    y={y + h / 2 + 3}
                    textAnchor="middle"
                    className="svg-xsec-label"
                    pointerEvents="none"
                  >
                    {getShortLabel(loc, Math.max(4, Math.floor(w / 6)))}
                  </text>
                )}
                <title>{`${loc.name} (${loc.type}, ${loc.layer})`}</title>
              </g>
            );
          })}

          {/* Spoke Elevator Terminals (D1 & D3) + D2/D4 Pass-Through Tube when inspecting a Spoke connector sector */}
          {(() => {
            const spoke = SPOKES.find((sp) => sp.retrogradeSector === sector);
            if (!spoke) return null;
            const laneCX = 2 * CELL_W;
            const d1Y = deckToRow(1) * CELL_H;
            const d3Y = deckToRow(3) * CELL_H;
            const d4Y = deckToRow(4) * CELL_H;
            const shaftX = laneCX + CELL_W / 2;
            const hasD4Stop = SPOKE_D4_HUB_SECTORS.has(sector);
            return (
              <g className="svg-spoke-xsec" pointerEvents="none">
                {/* Vertical pressurized elevator shaft passing through D4, D3, D2, D1 up to spoke */}
                <rect
                  x={shaftX - 5}
                  y={-12}
                  width={10}
                  height={gridH + 10}
                  fill="rgba(14, 165, 233, 0.14)"
                  stroke="#0284c7"
                  strokeWidth={1.3}
                  strokeDasharray="3 2"
                />
                {/* D4 Terminal Station on Spokes C & D */}
                {hasD4Stop && (
                  <g>
                    <rect
                      x={laneCX + 3}
                      y={d4Y + 3}
                      width={CELL_W - 6}
                      height={CELL_H - 6}
                      rx={3}
                      fill="rgba(14, 165, 233, 0.28)"
                      stroke="#0284c7"
                      strokeWidth={1.6}
                    />
                    <text
                      x={shaftX}
                      y={d4Y + CELL_H / 2 + 3}
                      textAnchor="middle"
                      fill="#0369a1"
                      className="svg-micro-label"
                      style={{ fontWeight: 700 }}
                    >
                      D4·{spoke.id}
                    </text>
                  </g>
                )}
                {/* D3 Main Promenade Spoke Terminal Station (Lane C) */}
                <rect
                  x={laneCX + 3}
                  y={d3Y + 3}
                  width={CELL_W - 6}
                  height={CELL_H - 6}
                  rx={3}
                  fill="rgba(14, 165, 233, 0.28)"
                  stroke="#0284c7"
                  strokeWidth={1.6}
                />
                <text
                  x={shaftX}
                  y={d3Y + CELL_H / 2 + 3}
                  textAnchor="middle"
                  fill="#0369a1"
                  className="svg-micro-label"
                  style={{ fontWeight: 700 }}
                >
                  EL·{spoke.id}
                </text>
                {/* D1 Albert Blvd & Tram Hub Spoke Terminal Station (Lanes C-D) */}
                <rect
                  x={laneCX + 3}
                  y={d1Y + 3}
                  width={CELL_W * 2 - 6}
                  height={CELL_H - 6}
                  rx={3}
                  fill="rgba(14, 165, 233, 0.28)"
                  stroke="#0284c7"
                  strokeWidth={1.6}
                />
                <text
                  x={laneCX + CELL_W}
                  y={d1Y + CELL_H / 2 + 3}
                  textAnchor="middle"
                  fill="#0369a1"
                  className="svg-micro-label"
                  style={{ fontWeight: 700 }}
                >
                  SPOKE {spoke.id} TERM
                </text>
              </g>
            );
          })()}

          {/* POI Markers in this sector */}
          {sectorMarkers.map((m) => {
            const lIdx = laneIndex(m.laneStart);
            if (lIdx < 0 || m.deckStart == null) return null;
            const cx = (lIdx + 0.5) * CELL_W;
            const cy = (deckToRow(m.deckStart) + 0.5) * CELL_H;
            const style = LOCATION_TYPE_STYLES[m.type];
            const isSel = m.id === selectedLocationId || m.id === hoveredLocId;
            const r = isSel ? 8 : 6.5;
            return (
              <g
                key={`xsec-mkr-${m.id}`}
                className={`svg-marker-pin ${isSel ? 'is-selected' : ''}`}
                onClick={() => onSelectLocation(m.id)}
                onMouseEnter={() => setHoveredLocId(m.id)}
                onMouseLeave={() => setHoveredLocId(null)}
              >
                <polygon
                  points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`}
                  fill={style.fill}
                  stroke="var(--bg-canvas)"
                  strokeWidth={1.6}
                />
                <circle cx={cx} cy={cy} r={2} fill="var(--bg-canvas)" pointerEvents="none" />
                <title>{`${m.name} (L${m.laneStart} D${m.deckStart})${m.notes ? ` — ${m.notes}` : ''}`}</title>
              </g>
            );
          })}

          {/* Live synchronized traffic overlay (pedestrians, trams, spoke elevators in this sector) */}
          <g ref={simLayerRef} className="svg-sim-layer" pointerEvents="none" />

          {/* Left & Right Callout Balloon Columns (active sorted last for top z-order) */}
          {[...balloons]
            .sort((a, b) => {
              const aAct = a.id === selectedLocationId || a.id === hoveredLocId ? 1 : 0;
              const bAct = b.id === selectedLocationId || b.id === hoveredLocId ? 1 : 0;
              return aAct - bAct;
            })
            .map((b) => {
              const active = b.id === selectedLocationId || b.id === hoveredLocId;
              const dimmed = Boolean(selectedLocationId && !active);
              const elbowX = b.side === 'left' ? -22 : gridW + 14;
              const edgeX = b.side === 'left' ? -28 : gridW + 20;
              const pillX = b.side === 'left' ? edgeX - b.pillW : edgeX;
              return (
                <g
                  key={`xsec-bln-${b.id}`}
                  className={`svg-balloon ${active ? 'is-active' : ''}`}
                  opacity={dimmed ? 0.42 : 1}
                  onClick={() => onSelectLocation(b.id)}
                  onMouseEnter={() => setHoveredLocId(b.id)}
                  onMouseLeave={() => setHoveredLocId(null)}
                >
                  <polyline
                    points={`${b.ax},${b.ay} ${elbowX},${b.ay} ${edgeX},${b.by}`}
                    fill="none"
                    stroke={active ? '#f59e0b' : b.color}
                    strokeWidth={active ? 2.1 : 1.0}
                    strokeOpacity={active ? 1 : 0.65}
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

          {/* Bottom orientation labels */}
          <text x={0} y={gridH + 18} textAnchor="start" className="svg-side-label">
            STELLAR SIDE
          </text>
          <text x={gridW / 2} y={gridH + 18} textAnchor="middle" className="svg-micro-label">
            74 m × 18 m · S{String(sector).padStart(2, '0')}
          </text>
          <text x={gridW} y={gridH + 18} textAnchor="end" className="svg-side-label">
            BOOM SIDE
          </text>
        </g>

        {/* Horizontal Scale Bar (exact to 74 m hull width; vertical decks exaggerated for clarity) */}
        <SvgScaleBar
          x={ml + gridW - (20 / STATION_SPECS.ringWidthM) * gridW}
          y={MT + gridH + 28}
          widthPx={(20 / STATION_SPECS.ringWidthM) * gridW}
          meters={20}
          segments={2}
        />
        <text x={ml} y={MT + gridH + 39} className="svg-scale-caption">
          H: TRUE SCALE · V: 4.5 m/DECK
        </text>
      </svg>
    </div>
  );
};

export const CrossSectionView = React.memo(CrossSectionViewInner);
