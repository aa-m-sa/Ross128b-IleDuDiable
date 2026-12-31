import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import {
  LOCATION_TYPES,
  LOCATION_TYPE_STYLES,
  type Deck,
  type LocationType,
  type StationLocation,
} from '../types/station';
import { formatCoordSummary, getShortLabel, laneIndex, locationCoversDeck } from '../utils/geometry';

interface LocationIndexSidebarProps {
  locations: StationLocation[];
  activeDeck: Deck | 'all';
  selectedLocationId: string | null;
  onSelectLocation: (id: string) => void;
  onHoverSector: (sector: number | null) => void;
  onPinSector: (sector: number) => void;
}

const LocationIndexSidebarInner: React.FC<LocationIndexSidebarProps> = ({
  locations,
  activeDeck,
  selectedLocationId,
  onSelectLocation,
  onHoverSector,
  onPinSector,
}) => {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<LocationType | 'all'>('all');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = locations.filter((l) => {
      if (l.layer === 'artery') return false;
      if (l.zone === 'ring' && !locationCoversDeck(l, activeDeck)) return false;
      if (typeFilter !== 'all' && l.type !== typeFilter) return false;
      if (!q) return true;
      const shortLbl = getShortLabel(l, 14).toLowerCase();
      return (
        l.name.toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q) ||
        l.notes.toLowerCase().includes(q) ||
        shortLbl.includes(q) ||
        formatCoordSummary(l).toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      const sa = a.sectorStart ?? 99;
      const sb = b.sectorStart ?? 99;
      if (sa !== sb) return sa - sb;
      const la = laneIndex(a.laneStart);
      const lb = laneIndex(b.laneStart);
      if (la !== lb) return la - lb;
      const da = a.deckStart ?? 1;
      const db = b.deckStart ?? 1;
      if (da !== db) return da - db;
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [locations, activeDeck, query, typeFilter]);

  return (
    <aside className="index-sidebar" aria-label="Location Index">
      <div className="index-header">
        <h2>
          Index{' '}
          <span className="mono-badge">
            ({items.length} · {activeDeck === 'all' ? 'D1–D4' : `D${activeDeck}`})
          </span>
        </h2>
      </div>
      <div className="index-search">
        <Search size={12} />
        <input
          type="text"
          placeholder="Filter names, sectors, notes..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="index-type-filter">
        <select
          aria-label="Filter index by location type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as LocationType | 'all')}
        >
          <option value="all">All types</option>
          {LOCATION_TYPES.filter((t) => t !== 'walkway' && t !== 'tramway').map((t) => (
            <option key={t} value={t}>
              {LOCATION_TYPE_STYLES[t].label}
            </option>
          ))}
        </select>
      </div>
      <div className="index-list">
        {items.map((loc) => {
          const style = LOCATION_TYPE_STYLES[loc.type];
          const color = loc.type === 'marker' ? style.fill : style.stroke;
          const shortLabel = getShortLabel(loc, 14);
          const isSel = loc.id === selectedLocationId;
          const coords = formatCoordSummary(loc);

          return (
            <button
              key={loc.id}
              type="button"
              className={`index-row ${isSel ? 'is-selected' : ''}`}
              onClick={() => {
                onSelectLocation(loc.id);
                if (loc.sectorStart != null) onPinSector(loc.sectorStart);
              }}
              onMouseEnter={() => {
                if (loc.sectorStart != null) onHoverSector(loc.sectorStart);
              }}
              onMouseLeave={() => onHoverSector(null)}
              title={`${loc.name} (${coords})${loc.notes ? ` — ${loc.notes}` : ''}`}
            >
              <span
                className="index-pill"
                style={{
                  borderColor: color,
                  background: isSel ? color : 'var(--bg-canvas)',
                  color: isSel ? '#ffffff' : 'var(--ink)',
                }}
              >
                {shortLabel}
              </span>
              <span className="index-meta">
                <span className="index-name">{loc.name}</span>
                <span className="index-coords">{coords}</span>
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
};

export const LocationIndexSidebar = React.memo(LocationIndexSidebarInner);
