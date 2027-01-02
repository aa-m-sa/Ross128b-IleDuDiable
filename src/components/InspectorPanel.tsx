import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, GitBranch, MapPin, Maximize2, Plus, Trash2, X } from 'lucide-react';
import {
  DECKS,
  LANES,
  LOCATION_LAYERS,
  LOCATION_TYPES,
  LOCATION_TYPE_STYLES,
  SECTORS_COUNT,
  SPOKE_NAMES,
  ZONES,
  type Deck,
  type LocationLayer,
  type LocationType,
  type OverlapWarning,
  type StationLocation,
  type Zone,
} from '../types/station';
import type { ConnectivityAudit } from '../utils/connections';
import type { ExternalStructureSpec } from '../data/externalStructures';
import {
  computeFloorAreaSqM,
  formatCoordSummary,
  getIntersectingArteries,
  getShortLabel,
} from '../utils/geometry';

interface InspectorPanelProps {
  location: StationLocation | null;
  externalStructure?: ExternalStructureSpec | null;
  onClearExternal?: () => void;
  locations: StationLocation[];
  warnings: OverlapWarning[];
  connectivityAudit: ConnectivityAudit;
  onUpdate: (id: string, patch: Partial<StationLocation>) => void;
  onDelete: (id: string) => void;
  onCreateNew: () => void;
  onCreateMarker: () => void;
  onSelectLocation: (id: string) => void;
  readOnly?: boolean;
}

const InspectorPanelInner: React.FC<InspectorPanelProps> = ({
  location,
  externalStructure = null,
  onClearExternal,
  locations,
  warnings,
  connectivityAudit,
  onUpdate,
  onDelete,
  onCreateNew,
  onCreateMarker,
  onSelectLocation,
  readOnly = false,
}) => {
  const [plateOpen, setPlateOpen] = useState(false);
  const matteUrl = `${import.meta.env.BASE_URL}media/ile_du_diable_matte.webp`;

  useEffect(() => {
    if (!plateOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPlateOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [plateOpen]);

  const relevantWarnings = useMemo(
    () => (location ? warnings.filter((w) => w.locationIds.includes(location.id)) : warnings),
    [location, warnings]
  );
  const isMarker = location != null && (location.type === 'marker' || location.layer === 'marker');
  const intersectingArteries = useMemo(
    () => (location ? getIntersectingArteries(location, locations) : []),
    [location, locations]
  );
  const locationConnections = location
    ? connectivityAudit.connectionsByLocationId.get(location.id) ?? []
    : [];
  const isIsolated = location != null && connectivityAudit.isolatedIds.has(location.id);
  const locById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const isolatedLocations = useMemo(
    () => locations.filter((l) => connectivityAudit.isolatedIds.has(l.id)),
    [locations, connectivityAudit]
  );

  const formatTransitMode = (mode: 'open' | 'tunnel' | 'underpass') => {
    if (mode === 'tunnel') return 'through-tunnel (direct access)';
    if (mode === 'underpass') return 'bridge / arcade overpass';
    return 'open corridor';
  };

  return (
    <aside className="inspector-panel">
      <div className="panel-header">
        <h2>{readOnly ? 'Location Details' : 'Inspector'}</h2>
        {!readOnly && (
          <div className="header-actions">
            <button type="button" className="secondary-btn" onClick={onCreateMarker} title="Drop a point-of-interest marker">
              <MapPin size={13} />
              <span>Marker</span>
            </button>
            <button type="button" className="primary-btn" onClick={onCreateNew} title="Add a new building or block">
              <Plus size={14} />
              <span>Block</span>
            </button>
          </div>
        )}
      </div>

      {!location && externalStructure ? (
        <div className="external-dossier">
          <div className="external-dossier-head">
            <div className="external-dossier-title-row">
              <span
                className="type-swatch"
                style={{
                  background: externalStructure.color,
                  borderColor: externalStructure.color,
                }}
              />
              <div>
                <h3 className="lore-title">{externalStructure.name}</h3>
                <div className="summary-coords">{externalStructure.axialRange}</div>
              </div>
            </div>
            {onClearExternal && (
              <button
                type="button"
                className="external-dossier-close"
                onClick={onClearExternal}
                title="Clear external structure selection"
                aria-label="Clear selection"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="lore-badges">
            <span
              className="lore-badge"
              style={{
                borderColor: externalStructure.color,
              }}
            >
              {externalStructure.category}
            </span>
            <span className="lore-badge mono">{externalStructure.rotationState}</span>
            <span className="lore-badge mono">{externalStructure.gravity}</span>
          </div>

          <p className="external-dossier-tagline">{externalStructure.tagline}</p>
          <p className="lore-notes">{externalStructure.description}</p>

          <div className="external-specs-grid">
            {externalStructure.specs.map((sp) => (
              <div key={sp.label} className="external-spec-cell">
                <div className="external-spec-label">{sp.label}</div>
                <div className="external-spec-val">{sp.value}</div>
              </div>
            ))}
          </div>

          <p className="hint-text external-dossier-foot">
            External Rev. 4.1 station architecture (read-only). Click any ring block, artery, or
            another external structure on the 3D views to switch selection.
          </p>
        </div>
      ) : !location ? (
        <div className="inspector-empty">
          <button
            type="button"
            className="station-plate-card"
            onClick={() => setPlateOpen(true)}
            title="Click to enlarge station exterior illustration"
          >
            <img
              src={matteUrl}
              alt="Île du Diable orbital ring station over Ross 128 b"
              loading="lazy"
              decoding="async"
            />
            <span className="station-plate-caption">
              <span>Île du Diable · Ross 128 b</span>
              <Maximize2 size={12} />
            </span>
          </button>
          {readOnly ? (
            <>
              <p>Click any block, marker, artery, or shuttle dock on the 2D or 3D maps to inspect its details and walking connections.</p>
              <p className="hint-text">
                Use the <strong>Index</strong> sidebar on the left or the <strong>Legend</strong> filter in the top bar to search and spotlight locations across the station.
              </p>
            </>
          ) : (
            <>
              <p>Select any block, artery, or dock on the 2D or 3D maps — or drag across cells on the unrolled plan to create a new location.</p>
              <p className="hint-text">
                Edits automatically write back to <code>definitions/Ile du Diable locations.csv</code>, and external edits to that CSV reload live.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="inspector-form">
          <div className="inspector-summary">
            <span
              className="type-swatch"
              style={{
                background: LOCATION_TYPE_STYLES[location.type].fill,
                borderColor: LOCATION_TYPE_STYLES[location.type].stroke,
              }}
            />
            <div>
              <div className="summary-coords">{formatCoordSummary(location)}</div>
              {location.zone === 'ring' && !isMarker && (
                <div className="summary-area">
                  ~{Math.round(computeFloorAreaSqM(location)).toLocaleString()} m² gross floor area
                </div>
              )}
              {isMarker && <div className="summary-area">Point-of-interest marker (no overlap collision)</div>}
            </div>
          </div>

          {intersectingArteries.length > 0 && (
            <div className="transit-info-box">
              <div className="transit-info-title">Transit Passing Through</div>
              <div className="transit-chips">
                {intersectingArteries.map(({ artery, mode }) => (
                  <button
                    key={artery.id}
                    type="button"
                    className={`transit-chip mode-${mode}`}
                    onClick={() => onSelectLocation(artery.id)}
                    title={`Click to inspect ${artery.name}`}
                  >
                    {getShortLabel(artery, 16)} · {formatTransitMode(mode)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {isIsolated && (
            <div className="isolated-alert">
              <AlertTriangle size={13} />
              <span>No reachable walkway/atrium path under current connection rules.</span>
            </div>
          )}

          {locationConnections.length > 0 && (
            <div className="conn-info-box">
              <div className="transit-info-title">
                <GitBranch size={11} />
                <span>Connected To ({locationConnections.length})</span>
              </div>
              <div className="transit-chips">
                {locationConnections.slice(0, 12).map((c) => {
                  const otherId = c.fromId === location.id ? c.toId : c.fromId;
                  const other = locById.get(otherId);
                  const kindTag =
                    c.kind === 'vertical_lift'
                      ? `lift D${c.deck}→D${c.deckTo}`
                      : c.kind === 'alley'
                        ? `alley D${c.deck}`
                        : `D${c.deck}`;
                  const label = other
                    ? getShortLabel(other, 14)
                    : otherId.replace(/^spoke-hub-s/i, 'Spoke S');
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`transit-chip conn-kind-${c.kind}`}
                      disabled={!other}
                      onClick={() => other && onSelectLocation(other.id)}
                      title={c.label}
                    >
                      {label} · {kindTag}
                    </button>
                  );
                })}
                {locationConnections.length > 12 && (
                  <span className="conn-more">+{locationConnections.length - 12} more</span>
                )}
              </div>
            </div>
          )}

          {readOnly ? (
            <div className="lore-card">
              <h3 className="lore-title">{location.name}</h3>
              <div className="lore-badges">
                <span
                  className="lore-badge"
                  style={{
                    borderColor: LOCATION_TYPE_STYLES[location.type].stroke,
                    background: LOCATION_TYPE_STYLES[location.type].fill,
                  }}
                >
                  {LOCATION_TYPE_STYLES[location.type].label}
                </span>
                <span className="lore-badge mono">{location.layer}</span>
                <span className="lore-badge mono">{location.zone.replace('_', ' ')}</span>
              </div>
              {location.notes ? (
                <p className="lore-notes">{location.notes}</p>
              ) : (
                <p className="lore-notes muted">No description recorded for this location.</p>
              )}
            </div>
          ) : (
            <>
              <label className="field">
                <span>Name</span>
                <input
                  type="text"
                  value={location.name}
                  onChange={(e) => onUpdate(location.id, { name: e.target.value })}
                />
              </label>

          <label className="field">
            <span>Short Name (Balloon Label — leave blank for auto)</span>
            <input
              type="text"
              value={location.shortName}
              placeholder={`Auto: ${getShortLabel({ name: location.name, shortName: '' })}`}
              onChange={(e) => onUpdate(location.id, { shortName: e.target.value })}
            />
          </label>

          <div className="field-row">
            <label className="field">
              <span>Zone</span>
              <select
                value={location.zone}
                onChange={(e) => {
                  const zone = e.target.value as Zone;
                  if (zone === 'ring') {
                    onUpdate(location.id, {
                      zone,
                      sectorStart: location.sectorStart ?? 1,
                      sectorEnd: location.sectorEnd ?? 1,
                      laneStart: location.laneStart ?? 'A',
                      laneEnd: location.laneEnd ?? 'A',
                      deckStart: location.deckStart ?? 1,
                      deckEnd: location.deckEnd ?? 1,
                    });
                  } else {
                    onUpdate(location.id, {
                      zone,
                      sectorStart: null,
                      sectorEnd: null,
                      laneStart: 'A',
                      laneEnd: 'A',
                      deckStart: null,
                      deckEnd: null,
                    });
                  }
                }}
              >
                {ZONES.map((z) => (
                  <option key={z} value={z}>
                    {z.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>Type</span>
              <select
                value={location.type}
                onChange={(e) => {
                  const nextType = e.target.value as LocationType;
                  if (nextType === 'marker') {
                    onUpdate(location.id, {
                      type: nextType,
                      layer: 'marker',
                      sectorEnd: location.sectorStart,
                      laneEnd: location.laneStart,
                      deckEnd: location.deckStart,
                    });
                  } else {
                    onUpdate(location.id, {
                      type: nextType,
                      layer: location.layer === 'marker' ? 'structure' : location.layer,
                    });
                  }
                }}
              >
                {LOCATION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {LOCATION_TYPE_STYLES[t].label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="field">
            <span>Layer / Overlap Rule</span>
            <select
              value={location.layer}
              onChange={(e) => onUpdate(location.id, { layer: e.target.value as LocationLayer })}
            >
              {LOCATION_LAYERS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>

          {location.zone === 'ring' && isMarker ? (
            <div className="field-row-3">
              <label className="field">
                <span>Sector</span>
                <input
                  type="number"
                  min={1}
                  max={SECTORS_COUNT}
                  value={location.sectorStart ?? 1}
                  onChange={(e) => {
                    const sec = Math.min(SECTORS_COUNT, Math.max(1, Number(e.target.value) || 1));
                    onUpdate(location.id, { sectorStart: sec, sectorEnd: sec });
                  }}
                />
              </label>
              <label className="field">
                <span>Lane</span>
                <select
                  value={location.laneStart ?? 'A'}
                  onChange={(e) =>
                    onUpdate(location.id, { laneStart: e.target.value, laneEnd: e.target.value })
                  }
                >
                  {LANES.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Deck</span>
                <select
                  value={location.deckStart ?? 1}
                  onChange={(e) => {
                    const d = Number(e.target.value) as Deck;
                    onUpdate(location.id, { deckStart: d, deckEnd: d });
                  }}
                >
                  {DECKS.map((d) => (
                    <option key={d} value={d}>
                      D{d}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : location.zone === 'ring' ? (
            <>
              <div className="field-section-head">
                <span>Sectors (1–48, wrap-around OK)</span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => onUpdate(location.id, { sectorStart: 1, sectorEnd: SECTORS_COUNT })}
                >
                  Ring-wide
                </button>
              </div>
              <div className="field-row">
                <label className="field">
                  <span>Start</span>
                  <input
                    type="number"
                    min={1}
                    max={SECTORS_COUNT}
                    value={location.sectorStart ?? 1}
                    onChange={(e) =>
                      onUpdate(location.id, {
                        sectorStart: Math.min(SECTORS_COUNT, Math.max(1, Number(e.target.value) || 1)),
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>End</span>
                  <input
                    type="number"
                    min={1}
                    max={SECTORS_COUNT}
                    value={location.sectorEnd ?? location.sectorStart ?? 1}
                    onChange={(e) =>
                      onUpdate(location.id, {
                        sectorEnd: Math.min(SECTORS_COUNT, Math.max(1, Number(e.target.value) || 1)),
                      })
                    }
                  />
                </label>
              </div>

              <div className="field-row">
                <label className="field">
                  <span>Lane Start</span>
                  <select
                    value={location.laneStart ?? 'A'}
                    onChange={(e) => onUpdate(location.id, { laneStart: e.target.value })}
                  >
                    {LANES.map((l) => (
                      <option key={l} value={l}>
                        Lane {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Lane End</span>
                  <select
                    value={location.laneEnd ?? location.laneStart ?? 'A'}
                    onChange={(e) => onUpdate(location.id, { laneEnd: e.target.value })}
                  >
                    {LANES.map((l) => (
                      <option key={l} value={l}>
                        Lane {l}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="field-row">
                <label className="field">
                  <span>Deck Start</span>
                  <select
                    value={location.deckStart ?? 1}
                    onChange={(e) =>
                      onUpdate(location.id, { deckStart: Number(e.target.value) as Deck })
                    }
                  >
                    {DECKS.map((d) => (
                      <option key={d} value={d}>
                        Deck {d}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Deck End</span>
                  <select
                    value={location.deckEnd ?? location.deckStart ?? 1}
                    onChange={(e) =>
                      onUpdate(location.id, { deckEnd: Number(e.target.value) as Deck })
                    }
                  >
                    {DECKS.map((d) => (
                      <option key={d} value={d}>
                        Deck {d}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </>
          ) : (
            <label className="field">
              <span>Spoke Connector</span>
              <select
                value={location.laneStart ?? 'A'}
                onChange={(e) =>
                  onUpdate(location.id, { laneStart: e.target.value, laneEnd: e.target.value })
                }
              >
                {SPOKE_NAMES.map((s) => (
                  <option key={s} value={s}>
                    Spoke {s}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="field">
            <span>Notes</span>
            <textarea
              rows={3}
              value={location.notes}
              onChange={(e) => onUpdate(location.id, { notes: e.target.value })}
            />
          </label>

              <div className="inspector-footer">
                <span className="id-pill">id: {location.id}</span>
                <button
                  type="button"
                  className="danger-btn"
                  onClick={() => onDelete(location.id)}
                >
                  <Trash2 size={14} />
                  <span>Delete</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {!location && isolatedLocations.length > 0 && (
        <div className="warnings-box isolated-list-box">
          <div className="warnings-title">
            <AlertTriangle size={14} />
            <span>Isolated Buildings ({isolatedLocations.length})</span>
          </div>
          <ul>
            {isolatedLocations.map((loc) => (
              <li key={loc.id} className="warn-info">
                <button
                  type="button"
                  className="warn-btn"
                  onClick={() => onSelectLocation(loc.id)}
                >
                  {loc.name} ({formatCoordSummary(loc)})
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {relevantWarnings.length > 0 && (
        <div className="warnings-box">
          <div className="warnings-title">
            <AlertTriangle size={14} />
            <span>
              {location ? 'Location Overlaps' : `Station Overlaps (${relevantWarnings.length})`}
            </span>
          </div>
          <ul>
            {relevantWarnings.map((w) => {
              const targetId =
                location && w.locationIds[0] === location.id && w.locationIds[1]
                  ? w.locationIds[1]
                  : w.locationIds[0];
              return (
                <li key={w.id} className={`warn-${w.severity}`}>
                  <button
                    type="button"
                    className="warn-btn"
                    onClick={() => onSelectLocation(targetId)}
                  >
                    {w.message}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {plateOpen && (
        <div
          className="plate-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Île du Diable Exterior Matte Painting"
          onClick={() => setPlateOpen(false)}
        >
          <div className="plate-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="plate-lightbox-close"
              onClick={() => setPlateOpen(false)}
              aria-label="Close illustration"
            >
              <X size={18} />
            </button>
            <img
              src={matteUrl}
              alt="Île du Diable orbital ring station over Ross 128 b"
            />
            <div className="plate-lightbox-caption">
              Île du Diable — Ross 128 b Orbital Station (447.1 m Ring Habitat, Transfer Hub, Reactor Boom &amp; Radiator Wings)
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};

export const InspectorPanel = React.memo(InspectorPanelInner);
