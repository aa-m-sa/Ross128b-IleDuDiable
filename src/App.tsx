import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AxialRingView } from './components/AxialRingView';
import { CrossSectionView } from './components/CrossSectionView';
import { InspectorPanel } from './components/InspectorPanel';
import { LocationIndexSidebar } from './components/LocationIndexSidebar';
import { LocationsTable } from './components/LocationsTable';
import { Orbit3DView } from './components/Orbit3DView';
import { Ortho3DView } from './components/Ortho3DView';
import { TopBar } from './components/TopBar';
import { UnrolledIso3DView } from './components/UnrolledIso3DView';
import {
  UnrolledPlanView,
  type DragSelection,
  type LabelMode,
} from './components/UnrolledPlanView';
import { useConnectionRules } from './hooks/useConnectionRules';
import { useLocationsStore } from './hooks/useLocationsStore';
import { useSharedTrafficSim } from './hooks/useSharedTrafficSim';
import {
  DECKS,
  LOCATION_TYPES,
  LOCATION_TYPE_STYLES,
  type Deck,
  type Lane,
  type LocationType,
  type StationLocation,
} from './types/station';
import { downloadLocationsCsv, exportPngPlate, exportSvgPlate } from './utils/exportSvg';
import { detectOverlaps, locationCoversDeck } from './utils/geometry';
import { computeConnectivityAudit, planWalkingConnections } from './utils/connections';
import { computeStationMetrics } from './utils/stationMetrics';
import type { SharedCameraView } from './utils/cameraSync';
import { preloadOrbitTextures } from './utils/orbit3dStation';
import { EXTERNAL_STRUCTURE_BY_ID } from './data/externalStructures';

type WorkspaceTab = 'hybrid' | 'ortho3d' | 'orbit3d' | 'table';

export const App: React.FC = () => {
  const store = useLocationsStore();
  const connectionRules = useConnectionRules();

  const [activeDeck, setActiveDeck] = useState<Deck | 'all'>('all');
  const [unrolledMode, setUnrolledMode] = useState<'2d' | 'iso3d'>('2d');
  const [rotationFrame, setRotationFrame] = useState<'free' | 'ring'>('free');
  const [layoutMode, setLayoutMode] = useState<'split' | 'strip'>('strip');
  const [toolMode, setToolMode] = useState<'block' | 'marker'>('block');
  const [labelMode, setLabelMode] = useState<LabelMode>('balloons');
  const [showBulkheads, setShowBulkheads] = useState<boolean>(true);
  const [showArteries, setShowArteries] = useState<boolean>(true);
  const [editArteries, setEditArteries] = useState<boolean>(false);
  const [showConnections, setShowConnections] = useState<boolean>(true);
  const [showMarkers, setShowMarkers] = useState<boolean>(true);
  const [theme, setTheme] = useState<'blueprint' | 'dark'>('blueprint');
  const [tab, setTab] = useState<WorkspaceTab>('hybrid');
  const [indexOpen, setIndexOpen] = useState<boolean>(true);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(true);
  const [showLegend, setShowLegend] = useState<boolean>(false);
  const [typeFilter, setTypeFilter] = useState<LocationType | null>(null);
  const [showTelemetry, setShowTelemetry] = useState<boolean>(false);

  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);
  const [selectedExternalId, setSelectedExternalId] = useState<string | null>(null);
  const prevSelectedForFrameRef = useRef<string | null>(null);
  const [pinnedSector, setPinnedSector] = useState<number>(1);
  const [hoveredSector, setHoveredSector] = useState<number | null>(null);

  // Auto-switch 3D rotation reference frame consistently across both Ortho 3D and Orbit 3D:
  // first selection locks camera to Ring; clearing selection returns to Free (axis-fixed) spin.
  useEffect(() => {
    const prev = prevSelectedForFrameRef.current;
    prevSelectedForFrameRef.current = selectedLocationId;
    if (prev === null && selectedLocationId !== null) {
      setRotationFrame('ring');
    } else if (prev !== null && selectedLocationId === null) {
      setRotationFrame('free');
    }
  }, [selectedLocationId]);

  const unrolledSvgRef = useRef<SVGSVGElement>(null);
  const sharedCameraRef = useRef<SharedCameraView | null>(null);

  const isReadOnly = useMemo(() => {
    if (!import.meta.env.DEV) return true;
    const params = new URLSearchParams(window.location.search);
    return params.get('view') === '1' || params.get('readonly') === '1';
  }, []);

  const activeSector = hoveredSector ?? pinnedSector;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Preload Orbit 3D PBR textures gently during idle time for instant tab switches
  useEffect(() => {
    preloadOrbitTextures('./textures/station');
  }, []);

  // Keyboard shortcuts for Undo / Redo (disabled in read-only viewer mode)
  useEffect(() => {
    if (isReadOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [store, isReadOnly]);

  const selectedLocation = useMemo(
    () => store.locations.find((l) => l.id === selectedLocationId) ?? null,
    [store.locations, selectedLocationId]
  );

  const selectedExternal = useMemo(
    () => (selectedExternalId ? EXTERNAL_STRUCTURE_BY_ID.get(selectedExternalId) ?? null : null),
    [selectedExternalId]
  );

  const warnings = useMemo(() => detectOverlaps(store.locations), [store.locations]);
  const walkingConnections = useMemo(
    () => planWalkingConnections(store.locations, connectionRules),
    [store.locations, connectionRules]
  );
  const connectivityAudit = useMemo(
    () => computeConnectivityAudit(store.locations, walkingConnections, connectionRules),
    [store.locations, walkingConnections, connectionRules]
  );
  const stationMetrics = useMemo(
    () => computeStationMetrics(store.locations),
    [store.locations]
  );
  const trafficSim = useSharedTrafficSim(
    store.locations,
    walkingConnections,
    selectedLocationId,
    240
  );

  const handleDragCreate = useCallback(
    (sel: DragSelection) => {
      const deck: Deck = activeDeck === 'all' ? 1 : activeDeck;
      const created = store.addLocation({
        zone: 'ring',
        sectorStart: sel.sectorStart,
        sectorEnd: sel.sectorEnd,
        laneStart: sel.laneStart,
        laneEnd: sel.laneEnd,
        deckStart: deck,
        deckEnd: deck,
        name: `New Sector ${String(sel.sectorStart).padStart(2, '0')} Block`,
        shortName: '',
        type: 'building',
        layer: 'structure',
        notes: '',
      });
      setSelectedExternalId(null);
      setSelectedLocationId(created.id);
      setPinnedSector(sel.sectorStart);
    },
    [activeDeck, store.addLocation]
  );

  const handleCreateNew = useCallback(() => {
    const deck: Deck = activeDeck === 'all' ? 1 : activeDeck;
    const created = store.addLocation({
      zone: 'ring',
      sectorStart: pinnedSector,
      sectorEnd: pinnedSector,
      laneStart: 'A',
      laneEnd: 'B',
      deckStart: deck,
      deckEnd: deck,
      name: `New Location S${String(pinnedSector).padStart(2, '0')}`,
      shortName: '',
      type: 'building',
      layer: 'structure',
      notes: '',
    });
    setSelectedExternalId(null);
    setSelectedLocationId(created.id);
  }, [activeDeck, pinnedSector, store.addLocation]);

  const handlePlaceMarker = useCallback(
    (sector: number, lane: Lane) => {
      const deck: Deck = activeDeck === 'all' ? 1 : activeDeck;
      const created = store.addLocation({
        zone: 'ring',
        sectorStart: sector,
        sectorEnd: sector,
        laneStart: lane,
        laneEnd: lane,
        deckStart: deck,
        deckEnd: deck,
        name: `New Marker S${String(sector).padStart(2, '0')}`,
        shortName: '',
        type: 'marker',
        layer: 'marker',
        notes: '',
      });
      setSelectedExternalId(null);
      setSelectedLocationId(created.id);
      setPinnedSector(sector);
    },
    [activeDeck, store.addLocation]
  );

  const handleCreateMarker = useCallback(() => {
    handlePlaceMarker(pinnedSector, 'C');
  }, [handlePlaceMarker, pinnedSector]);

  const handleDelete = useCallback(
    (id: string) => {
      store.deleteLocation(id);
      setSelectedLocationId((cur) => (cur === id ? null : cur));
    },
    [store.deleteLocation]
  );

  const ensureLocationDeckVisible = useCallback(
    (loc: StationLocation) => {
      if (loc.zone !== 'ring' || loc.deckStart == null) return;
      if (activeDeck !== 'all') {
        if (!locationCoversDeck(loc, activeDeck)) {
          setActiveDeck(loc.deckStart);
        }
      } else if (unrolledMode === 'iso3d' && !locationCoversDeck(loc, 1)) {
        // 3D Decks focuses Deck 1 when activeDeck is 'all', so switch to the location's deck
        setActiveDeck(loc.deckStart);
      }
    },
    [activeDeck, unrolledMode]
  );

  const handleToggleSelectLocation = useCallback((id: string | null) => {
    if (id !== null) setSelectedExternalId(null);
    setSelectedLocationId((cur) => (id !== null && cur === id ? null : id));
  }, []);

  const handleSelectExternal = useCallback((id: string | null) => {
    if (id !== null) setSelectedLocationId(null);
    setSelectedExternalId((cur) => (id !== null && cur === id ? null : id));
  }, []);

  const handleInspectorSelect = useCallback(
    (id: string) => {
      setSelectedExternalId(null);
      setSelectedLocationId((cur) => {
        if (cur === id) return null;
        return id;
      });
      if (selectedLocationId !== id) {
        const loc = store.locations.find((l) => l.id === id);
        if (loc) {
          if (loc.sectorStart != null) setPinnedSector(loc.sectorStart);
          ensureLocationDeckVisible(loc);
        }
      }
    },
    [selectedLocationId, store.locations, ensureLocationDeckVisible]
  );

  const handleTableJump = useCallback(
    (loc: StationLocation) => {
      if (loc.sectorStart != null) setPinnedSector(loc.sectorStart);
      ensureLocationDeckVisible(loc);
      setTab('hybrid');
    },
    [ensureLocationDeckVisible]
  );

  const handleToggleTheme = useCallback(
    () => setTheme((t) => (t === 'blueprint' ? 'dark' : 'blueprint')),
    []
  );
  const handleToggleLegend = useCallback(() => setShowLegend((v) => !v), []);
  const handleToggleTelemetry = useCallback(() => setShowTelemetry((v) => !v), []);

  const handleExportCsv = useCallback(
    () => downloadLocationsCsv(store.locations),
    [store.locations]
  );

  const handleExportSvg = useCallback(() => {
    if (unrolledSvgRef.current) {
      exportSvgPlate(unrolledSvgRef.current, `ile-du-diable-deck-${activeDeck}.svg`);
    }
  }, [activeDeck]);

  const handleExportPng = useCallback(() => {
    if (unrolledSvgRef.current) {
      exportPngPlate(unrolledSvgRef.current, `ile-du-diable-deck-${activeDeck}.png`, 2);
    }
  }, [activeDeck]);

  return (
    <div className="app-shell">
      <TopBar
        activeDeck={activeDeck}
        onChangeDeck={setActiveDeck}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        showLegend={showLegend}
        onToggleLegend={handleToggleLegend}
        typeFilter={typeFilter}
        showTelemetry={showTelemetry}
        onToggleTelemetry={handleToggleTelemetry}
        occupancyPct={stationMetrics.occupancyPct}
        isolatedCount={connectivityAudit.isolatedIds.size}
        syncStatus={store.syncStatus}
        syncMessage={store.syncMessage}
        csvPath={store.csvPath}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onUndo={store.undo}
        onRedo={store.redo}
        onImportCsv={store.replaceFromCsvText}
        onExportCsv={handleExportCsv}
        onExportSvg={handleExportSvg}
        onExportPng={handleExportPng}
        readOnly={isReadOnly}
      />

      {showLegend && (
        <div className="legend-filter-bar" role="region" aria-label="Type Legend and Filter">
          <button
            type="button"
            className={`legend-chip ${typeFilter === null ? 'is-active' : ''}`}
            onClick={() => setTypeFilter(null)}
          >
            All Types
          </button>
          {LOCATION_TYPES.filter((t) => t !== 'dock' && t !== 'walkway' && t !== 'tramway').map((t) => {
            const st = LOCATION_TYPE_STYLES[t];
            const active = typeFilter === t;
            return (
              <button
                key={t}
                type="button"
                className={`legend-chip ${active ? 'is-active' : ''}`}
                onClick={() => setTypeFilter((cur) => (cur === t ? null : t))}
                title={`Spotlight ${st.label} across all views`}
              >
                <span
                  className="legend-swatch"
                  style={{ background: st.fill, borderColor: st.stroke }}
                />
                <span>{st.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {showTelemetry && (
        <div className="telemetry-drawer" role="region" aria-label="Station Telemetry">
          <div className="telemetry-grid">
            <div className="telemetry-card">
              <div className="telemetry-label">Ring Occupancy</div>
              <div className="telemetry-val">
                {stationMetrics.occupiedCells} / {stationMetrics.totalCells}{' '}
                <span>({stationMetrics.occupancyPct.toFixed(1)}%)</span>
              </div>
              <div className="telemetry-sub">
                {DECKS.map((d) => `D${d}: ${stationMetrics.deckOccupancy[d]}/288`).join(' · ')}
              </div>
            </div>
            <div className="telemetry-card">
              <div className="telemetry-label">Est. Permanent Pop ({stationMetrics.permanentCells}c)</div>
              <div className="telemetry-val">
                ~{stationMetrics.permanentPopMid.toLocaleString()}{' '}
                <span>
                  ({stationMetrics.permanentPopLow.toLocaleString()}–{stationMetrics.permanentPopHigh.toLocaleString()})
                </span>
              </div>
              <div className="telemetry-sub">Includes mansions &amp; embassy staff</div>
            </div>
            <div className="telemetry-card">
              <div className="telemetry-label">Est. Transient Beds ({stationMetrics.transientCells}c)</div>
              <div className="telemetry-val">
                ~{stationMetrics.transientPopMid.toLocaleString()}{' '}
                <span>
                  ({stationMetrics.transientPopLow.toLocaleString()}–{stationMetrics.transientPopHigh.toLocaleString()})
                </span>
              </div>
              <div className="telemetry-sub">Hotels, hostels, staging &amp; pods</div>
            </div>
            <div className="telemetry-card">
              <div className="telemetry-label">Network &amp; Integrity</div>
              <div className="telemetry-val">
                {connectivityAudit.reachableCount}/{connectivityAudit.totalBuildings} reachable
              </div>
              <div className="telemetry-sub">
                {connectivityAudit.directCount} direct · {connectivityAudit.alleyCount} alleys ·{' '}
                {connectivityAudit.liftCount} lifts · {warnings.length} overlaps ·{' '}
                {connectivityAudit.isolatedIds.size} isolated
              </div>
            </div>
          </div>
        </div>
      )}

      <div
        className={`workspace-body ${indexOpen ? 'has-index' : ''} ${
          inspectorOpen ? 'has-inspector' : ''
        }`}
      >
        {indexOpen && (
          <LocationIndexSidebar
            locations={store.locations}
            activeDeck={activeDeck}
            selectedLocationId={selectedLocationId}
            onSelectLocation={handleInspectorSelect}
            onHoverSector={setHoveredSector}
            onPinSector={setPinnedSector}
          />
        )}
        <main className="main-stage">
          <div className="stage-tabs">
            <div className="segmented">
              <button
                type="button"
                className={tab === 'hybrid' ? 'active' : ''}
                onClick={() => setTab('hybrid')}
              >
                Hybrid Master Plate
              </button>
              <button
                type="button"
                className={tab === 'ortho3d' ? 'active' : ''}
                onClick={() => setTab('ortho3d')}
              >
                3D Orthographic Focus
              </button>
              <button
                type="button"
                className={tab === 'orbit3d' ? 'active' : ''}
                onClick={() => setTab('orbit3d')}
                title="Dedicated low-poly PBR exterior orbit showcase of Rev. 4 Île du Diable over Ross 128 b"
              >
                Orbit 3D (Exterior)
              </button>
              <button
                type="button"
                className={tab === 'table' ? 'active' : ''}
                onClick={() => setTab('table')}
              >
                CSV Table ({store.locations.length})
              </button>
            </div>

            {tab === 'hybrid' && (
              <div className="stage-options">
                <div className="segmented" title="Label display mode across all views">
                  <button
                    type="button"
                    className={labelMode === 'balloons' ? 'active' : ''}
                    onClick={() => setLabelMode('balloons')}
                  >
                    Balloons
                  </button>
                  <button
                    type="button"
                    className={labelMode === 'inline' ? 'active' : ''}
                    onClick={() => setLabelMode('inline')}
                  >
                    Inline
                  </button>
                  <button
                    type="button"
                    className={labelMode === 'off' ? 'active' : ''}
                    onClick={() => setLabelMode('off')}
                  >
                    Off
                  </button>
                </div>
                <label className="mini-check">
                  <input
                    type="checkbox"
                    checked={showBulkheads}
                    onChange={(e) => setShowBulkheads(e.target.checked)}
                  />
                  <span>Bulkheads</span>
                </label>
                <label className="mini-check">
                  <input
                    type="checkbox"
                    checked={showArteries}
                    onChange={(e) => setShowArteries(e.target.checked)}
                  />
                  <span>Arteries</span>
                </label>
                {showArteries && !isReadOnly && (
                  <label className="mini-check" title="Unlock arteries to click/edit them directly on the map">
                    <input
                      type="checkbox"
                      checked={editArteries}
                      onChange={(e) => setEditArteries(e.target.checked)}
                    />
                    <span>Edit Arteries</span>
                  </label>
                )}
                <label className="mini-check" title="Show auto-planned walking alleys, inter-building passages, and vertical lifts">
                  <input
                    type="checkbox"
                    checked={showConnections}
                    onChange={(e) => setShowConnections(e.target.checked)}
                  />
                  <span>Connections</span>
                </label>
                <label className="mini-check">
                  <input
                    type="checkbox"
                    checked={showMarkers}
                    onChange={(e) => setShowMarkers(e.target.checked)}
                  />
                  <span>Markers</span>
                </label>
                <div className="segmented" title="Synchronized live pedestrian, tram & spoke elevator simulation across all views">
                  <button
                    type="button"
                    className={trafficSim.running ? 'active' : ''}
                    onClick={() => trafficSim.setRunning((v) => !v)}
                  >
                    {trafficSim.running ? '⏸ Sim' : '▶ Sim'}
                  </button>
                  <button
                    type="button"
                    className={trafficSim.speed === 3 ? 'active' : ''}
                    onClick={() => trafficSim.setSpeed((s) => (s === 1 ? 3 : 1))}
                    title="Toggle 1x / 3x simulation speed"
                  >
                    {trafficSim.speed}×
                  </button>
                </div>
                <button
                  type="button"
                  className="tiny-btn"
                  onClick={() => setIndexOpen((v) => !v)}
                  title="Show or hide the left Location Index sidebar"
                >
                  {indexOpen ? '◂ Hide Index' : 'Index ▸'}
                </button>
                <button
                  type="button"
                  className="tiny-btn"
                  onClick={() => setInspectorOpen((v) => !v)}
                  title="Show or hide the right Inspector sidebar for more map space"
                >
                  {inspectorOpen ? 'Hide Inspector ▸' : '◂ Inspector'}
                </button>
              </div>
            )}
          </div>

          {tab === 'hybrid' && (
            <div className="hybrid-grid">
              <section className="card card-unrolled">
                <div className="card-header">
                  <h3>
                    Unrolled Constant-g Axial Plan ·{' '}
                    {activeDeck === 'all' ? 'All Decks (D1–D4)' : `Deck ${activeDeck}`}
                  </h3>
                  <div className="header-right-group">
                    <div className="segmented" title="Switch between 2D flat editor and 3D exploded deck stack">
                      <button
                        type="button"
                        className={unrolledMode === '2d' ? 'active' : ''}
                        onClick={() => setUnrolledMode('2d')}
                      >
                        2D Plan
                      </button>
                      <button
                        type="button"
                        className={unrolledMode === 'iso3d' ? 'active' : ''}
                        onClick={() => setUnrolledMode('iso3d')}
                      >
                        3D Decks
                      </button>
                    </div>
                    <span className="mono-badge">
                      Active Sector: S{String(activeSector).padStart(2, '0')}
                    </span>
                  </div>
                </div>
                {unrolledMode === '2d' ? (
                  <>
                    <div className="unrolled-iso-toolbar">
                      {!isReadOnly && (
                        <div className="segmented">
                          <button
                            type="button"
                            className={toolMode === 'block' ? 'active' : ''}
                            onClick={() => setToolMode('block')}
                          >
                            Draw Block
                          </button>
                          <button
                            type="button"
                            className={toolMode === 'marker' ? 'active' : ''}
                            onClick={() => setToolMode('marker')}
                          >
                            Place Marker
                          </button>
                        </div>
                      )}
                      <div className="segmented">
                        <button
                          type="button"
                          className={layoutMode === 'split' ? 'active' : ''}
                          onClick={() => setLayoutMode('split')}
                        >
                          Split (01–24 / 25–48)
                        </button>
                        <button
                          type="button"
                          className={layoutMode === 'strip' ? 'active' : ''}
                          onClick={() => setLayoutMode('strip')}
                        >
                          Single Strip
                        </button>
                      </div>
                      <span className="drag-hint">
                        {isReadOnly
                          ? 'Click any location or marker to inspect'
                          : toolMode === 'marker'
                            ? 'Click any cell (even inside a building) to drop a marker'
                            : 'Drag across cells to create a block'}
                      </span>
                    </div>
                    <UnrolledPlanView
                      locations={store.locations}
                      activeDeck={activeDeck}
                      layoutMode={layoutMode}
                      toolMode={toolMode}
                      labelMode={labelMode}
                      showBulkheads={showBulkheads}
                      showArteries={showArteries}
                      editArteries={!isReadOnly && editArteries}
                      showConnections={showConnections}
                      connections={walkingConnections}
                      trafficSim={trafficSim}
                      showMarkers={showMarkers}
                      selectedLocationId={selectedLocationId}
                      activeSector={activeSector}
                      pinnedSector={pinnedSector}
                      typeFilter={typeFilter}
                      onSelectLocation={handleToggleSelectLocation}
                      onHoverSector={setHoveredSector}
                      onPinSector={setPinnedSector}
                      onDragCreate={handleDragCreate}
                      onPlaceMarker={handlePlaceMarker}
                      readOnly={isReadOnly}
                      svgRef={unrolledSvgRef}
                    />
                  </>
                ) : (
                  <UnrolledIso3DView
                    locations={store.locations}
                    activeDeck={activeDeck}
                    labelMode={labelMode}
                    showBulkheads={showBulkheads}
                    showArteries={showArteries}
                    showConnections={showConnections}
                    connections={walkingConnections}
                    trafficSim={trafficSim}
                    showMarkers={showMarkers}
                    selectedLocationId={selectedLocationId}
                    typeFilter={typeFilter}
                    activeSector={activeSector}
                    pinnedSector={pinnedSector}
                    onChangeDeck={setActiveDeck}
                    onSelectLocation={handleToggleSelectLocation}
                    onHoverSector={setHoveredSector}
                    onPinSector={setPinnedSector}
                    svgRef={unrolledSvgRef}
                  />
                )}
              </section>

              <div className="lower-hybrid">
                <section className="card card-3d-prominent">
                  <div className="card-header">
                    <h3>3D Orthographic View</h3>
                    <button type="button" className="link-btn" onClick={() => setTab('ortho3d')}>
                      Expand ↗
                    </button>
                  </div>
                  <Ortho3DView
                    locations={store.locations}
                    activeDeck={activeDeck}
                    labelMode={labelMode}
                    showArteries={showArteries}
                    editArteries={editArteries}
                    showConnections={showConnections}
                    connections={walkingConnections}
                    trafficSim={trafficSim}
                    pinnedSector={pinnedSector}
                    selectedLocationId={selectedLocationId}
                    selectedExternalId={selectedExternalId}
                    typeFilter={typeFilter}
                    theme={theme}
                    sharedCameraRef={sharedCameraRef}
                    rotationFrame={rotationFrame}
                    onChangeRotationFrame={setRotationFrame}
                    onSelectLocation={handleToggleSelectLocation}
                    onSelectExternal={handleSelectExternal}
                    onPinSector={setPinnedSector}
                  />
                </section>

                <div className="lower-side-stack">
                  <section className="card">
                    <div className="card-header">
                      <h3>Axial Ring View</h3>
                      <span className="mono-badge">From Stellar Pole</span>
                    </div>
                    <AxialRingView
                      locations={store.locations}
                      labelMode={labelMode}
                      trafficSim={trafficSim}
                      activeSector={activeSector}
                      pinnedSector={pinnedSector}
                      selectedLocationId={selectedLocationId}
                      typeFilter={typeFilter}
                      onSelectLocation={handleToggleSelectLocation}
                      onHoverSector={setHoveredSector}
                      onPinSector={setPinnedSector}
                    />
                  </section>

                  <section className="card">
                    <div className="card-header">
                      <h3>Live Cross-Section</h3>
                      <span className="mono-badge">S{String(activeSector).padStart(2, '0')} · 74m × 18m</span>
                    </div>
                    <CrossSectionView
                      locations={store.locations}
                      labelMode={labelMode}
                      editArteries={editArteries}
                      trafficSim={trafficSim}
                      sector={activeSector}
                      selectedLocationId={selectedLocationId}
                      typeFilter={typeFilter}
                      onSelectLocation={handleToggleSelectLocation}
                    />
                  </section>
                </div>
              </div>
            </div>
          )}

          {tab === 'ortho3d' && (
            <div className="ortho3d-focus-layout">
              <section className="card card-3d-full">
                <div className="card-header">
                  <h3>3D Orthographic View — Île du Diable</h3>
                  <span className="mono-badge">
                    Drag to orbit · Scroll to zoom · Click block to inspect
                  </span>
                </div>
                <Ortho3DView
                  locations={store.locations}
                  activeDeck={activeDeck}
                  labelMode={labelMode}
                  showArteries={showArteries}
                  editArteries={editArteries}
                  showConnections={showConnections}
                  connections={walkingConnections}
                  trafficSim={trafficSim}
                  pinnedSector={pinnedSector}
                  selectedLocationId={selectedLocationId}
                  selectedExternalId={selectedExternalId}
                  typeFilter={typeFilter}
                  theme={theme}
                  sharedCameraRef={sharedCameraRef}
                  rotationFrame={rotationFrame}
                  onChangeRotationFrame={setRotationFrame}
                  onSelectLocation={handleToggleSelectLocation}
                  onSelectExternal={handleSelectExternal}
                  onPinSector={setPinnedSector}
                />
              </section>
              <section className="card card-xsec-side">
                <div className="card-header">
                  <h3>Cross-Section · S{String(activeSector).padStart(2, '0')}</h3>
                </div>
                <CrossSectionView
                  locations={store.locations}
                  labelMode={labelMode}
                  editArteries={editArteries}
                  trafficSim={trafficSim}
                  sector={activeSector}
                  selectedLocationId={selectedLocationId}
                  typeFilter={typeFilter}
                  onSelectLocation={handleToggleSelectLocation}
                />
              </section>
            </div>
          )}

          {tab === 'orbit3d' && (
            <section className="card card-orbit-full">
              <div className="card-header">
                <h3>Orbit 3D Exterior — Île du Diable over Ross 128 b (Rev. 4.1 Synthesis)</h3>
                <span className="mono-badge">
                  Hover or click external structures to inspect · Drag to orbit · Scroll to zoom
                </span>
              </div>
              <Orbit3DView
                locations={store.locations}
                trafficSim={trafficSim}
                selectedLocation={selectedLocation}
                selectedExternalId={selectedExternalId}
                onSelectExternal={handleSelectExternal}
                sharedCameraRef={sharedCameraRef}
                frameMode={rotationFrame}
                onChangeFrameMode={setRotationFrame}
              />
            </section>
          )}

          {tab === 'table' && (
            <section className="card card-table">
              <LocationsTable
                locations={store.locations}
                selectedLocationId={selectedLocationId}
                onSelectLocation={(id) => {
                  if (id !== null) setSelectedExternalId(null);
                  setSelectedLocationId(id);
                }}
                onJumpToLocation={handleTableJump}
              />
            </section>
          )}
        </main>

        {inspectorOpen && (
          <InspectorPanel
            location={selectedLocation}
            externalStructure={selectedExternal}
            onClearExternal={() => setSelectedExternalId(null)}
            locations={store.locations}
            warnings={warnings}
            connectivityAudit={connectivityAudit}
            onUpdate={store.updateLocation}
            onDelete={handleDelete}
            onCreateNew={handleCreateNew}
            onCreateMarker={handleCreateMarker}
            onSelectLocation={handleInspectorSelect}
            readOnly={isReadOnly}
          />
        )}
      </div>
    </div>
  );
};

export default App;
