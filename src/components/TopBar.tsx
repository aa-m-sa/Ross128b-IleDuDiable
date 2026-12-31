import React, { useRef } from 'react';
import {
  Activity,
  Download,
  FileSpreadsheet,
  Filter,
  Image as ImageIcon,
  Moon,
  Redo2,
  Sun,
  Undo2,
  Upload,
} from 'lucide-react';
import { DECKS, STATION_SPECS, type Deck, type LocationType } from '../types/station';
import type { SyncStatus } from '../hooks/useLocationsStore';

interface TopBarProps {
  activeDeck: Deck | 'all';
  onChangeDeck: (d: Deck | 'all') => void;
  theme: 'blueprint' | 'dark';
  onToggleTheme: () => void;
  showLegend: boolean;
  onToggleLegend: () => void;
  typeFilter: LocationType | null;
  showTelemetry: boolean;
  onToggleTelemetry: () => void;
  occupancyPct: number;
  isolatedCount: number;
  syncStatus: SyncStatus;
  syncMessage: string;
  csvPath: string;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onImportCsv: (text: string) => void;
  onExportCsv: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
  readOnly?: boolean;
}

const TopBarInner: React.FC<TopBarProps> = ({
  activeDeck,
  onChangeDeck,
  theme,
  onToggleTheme,
  showLegend,
  onToggleLegend,
  typeFilter,
  showTelemetry,
  onToggleTelemetry,
  occupancyPct,
  isolatedCount,
  syncStatus,
  syncMessage,
  csvPath,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onImportCsv,
  onExportCsv,
  onExportSvg,
  onExportPng,
  readOnly = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportCsv(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <div className="brand-title">
          <strong>{STATION_SPECS.name}</strong>
          <span className="brand-badge">{STATION_SPECS.drawingNo}</span>
        </div>
        <div className="brand-sub">
          {STATION_SPECS.subtitle} · 48 Sectors × 6 Lanes × 4 Decks · {STATION_SPECS.airtightBlocks} Blocks
        </div>
      </div>

      <div className="topbar-controls">
        <div className="deck-switcher" role="group" aria-label="Deck selector">
          <button
            type="button"
            className={activeDeck === 'all' ? 'active' : ''}
            onClick={() => onChangeDeck('all')}
          >
            All Decks
          </button>
          {DECKS.map((d) => (
            <button
              key={d}
              type="button"
              className={activeDeck === d ? 'active' : ''}
              onClick={() => onChangeDeck(d)}
            >
              D{d}
            </button>
          ))}
        </div>

        {!readOnly && (
          <div className="btn-group">
            <button type="button" onClick={onUndo} disabled={!canUndo} title="Undo (Ctrl+Z)">
              <Undo2 size={15} />
            </button>
            <button type="button" onClick={onRedo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)">
              <Redo2 size={15} />
            </button>
          </div>
        )}

        <div className="btn-group">
          {!readOnly && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                style={{ display: 'none' }}
                onChange={handleFileChange}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Import CSV file"
              >
                <Upload size={14} />
                <span>Import</span>
              </button>
            </>
          )}
          <button type="button" onClick={onExportCsv} title="Download CSV">
            <FileSpreadsheet size={14} />
            <span>CSV</span>
          </button>
          <button type="button" onClick={onExportSvg} title="Export Unrolled Plan as SVG">
            <Download size={14} />
            <span>SVG</span>
          </button>
          <button type="button" onClick={onExportPng} title="Export Unrolled Plan as PNG">
            <ImageIcon size={14} />
            <span>PNG</span>
          </button>
        </div>

        <div className="btn-group">
          <button
            type="button"
            className={showLegend || typeFilter ? 'is-on' : ''}
            onClick={onToggleLegend}
            title="Toggle 16-type color legend and layer spotlight filter"
          >
            <Filter size={14} />
            <span>{typeFilter ? `Filter: ${typeFilter}` : 'Legend'}</span>
          </button>
          <button
            type="button"
            className={showTelemetry ? 'is-on' : ''}
            onClick={onToggleTelemetry}
            title="Toggle Station Telemetry & Capacity Diagnostics"
          >
            <Activity size={14} />
            <span>
              {Math.round(occupancyPct)}%
              {isolatedCount > 0 ? ` · ${isolatedCount}!` : ''}
            </span>
          </button>
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          title="Toggle Blueprint / CAD Dark Theme"
        >
          {theme === 'blueprint' ? <Moon size={15} /> : <Sun size={15} />}
        </button>

        <div
          className={`sync-pill status-${readOnly ? 'static-mode' : syncStatus}`}
          title={readOnly ? 'Read-only station viewer' : csvPath}
        >
          <span className="sync-dot" />
          <span>{readOnly ? 'Viewer Mode' : syncMessage}</span>
        </div>
      </div>
    </header>
  );
};

export const TopBar = React.memo(TopBarInner);
