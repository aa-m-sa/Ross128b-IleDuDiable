import React from 'react';

interface SvgScaleBarProps {
  x: number;
  y: number;
  /** Length of the full scale bar in SVG user units */
  widthPx: number;
  /** Physical distance represented by the full scale bar in meters */
  meters: number;
  /** Number of alternating filled/open segments (default 2 or 4) */
  segments?: number;
  /** Optional caption above the scale bar */
  label?: string;
}

/**
 * Crisp architectural alternating-segment scale bar for SVG plates.
 */
export const SvgScaleBar: React.FC<SvgScaleBarProps> = ({
  x,
  y,
  widthPx,
  meters,
  segments = 2,
  label,
}) => {
  const segW = widthPx / segments;
  const barH = 4;

  return (
    <g transform={`translate(${x}, ${y})`} className="svg-scale-bar" pointerEvents="none">
      {label && (
        <text x={0} y={-4} className="svg-scale-caption">
          {label}
        </text>
      )}
      {Array.from({ length: segments }, (_, i) => (
        <rect
          key={i}
          x={i * segW}
          y={0}
          width={segW}
          height={barH}
          className={i % 2 === 0 ? 'svg-scale-seg-fill' : 'svg-scale-seg-empty'}
        />
      ))}
      {Array.from({ length: segments + 1 }, (_, i) => {
        const val = Math.round((meters * i) / segments);
        const tickX = i * segW;
        const anchor = i === 0 ? 'start' : i === segments ? 'end' : 'middle';
        return (
          <g key={`t-${i}`}>
            <line x1={tickX} y1={-1} x2={tickX} y2={barH + 2.5} className="svg-scale-tick" />
            <text x={tickX} y={barH + 11} textAnchor={anchor} className="svg-scale-label">
              {i === segments ? `${val} m` : `${val}`}
            </text>
          </g>
        );
      })}
    </g>
  );
};
