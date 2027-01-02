import type { StationLocation } from '../types/station';
import { serializeLocationsCsv } from './csv';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Defer revocation briefly so browsers finish initiating the download cleanly without leaking the URL
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadLocationsCsv(locations: StationLocation[]) {
  const text = serializeLocationsCsv(locations);
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, 'Ile du Diable locations.csv');
}

export function buildStandaloneSvgString(svgEl: SVGSVGElement): string {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

  // Inline both :root custom properties (for inline fill="var(--...)" attributes) and class styles
  const rootStyles = getComputedStyle(document.documentElement);
  const bg = rootStyles.getPropertyValue('--bg-canvas').trim() || '#ffffff';
  const bgPanel = rootStyles.getPropertyValue('--bg-panel').trim() || bg;
  const fg = rootStyles.getPropertyValue('--ink').trim() || '#0f172a';
  const muted = rootStyles.getPropertyValue('--muted').trim() || '#64748b';
  const grid = rootStyles.getPropertyValue('--grid-line').trim() || '#cbd5e1';
  const accent = rootStyles.getPropertyValue('--accent').trim() || '#0284c7';
  const accentSoft = rootStyles.getPropertyValue('--accent-soft').trim() || 'rgba(2, 132, 199, 0.14)';

  const styleNode = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  styleNode.textContent = `
    :root, svg {
      --bg-canvas: ${bg};
      --bg-panel: ${bgPanel};
      --ink: ${fg};
      --muted: ${muted};
      --grid-line: ${grid};
      --accent: ${accent};
      --accent-soft: ${accentSoft};
    }
    svg { background: ${bg}; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .svg-hull-bg { fill: ${bg}; stroke: ${fg}; stroke-width: 1.5; }
    .svg-grid-cell { fill: transparent; stroke: ${grid}; stroke-width: 0.6; }
    .svg-bulkhead-line { stroke: ${fg}; stroke-width: 1.6; }
    .svg-spoke-divider { stroke: ${fg}; stroke-width: 1.8; stroke-dasharray: 4 3; }
    .svg-strip-title { fill: ${fg}; font-size: 10px; font-weight: 700; }
    .svg-side-label, .svg-micro-label { fill: ${muted}; font-size: 8.5px; }
    .svg-axis-num, .svg-axis-lane, .svg-spoke-label { fill: ${fg}; font-size: 9px; font-weight: 600; }
    .svg-loc-label { fill: ${fg}; font-size: 8.5px; font-weight: 600; }
    .svg-balloon-num { font-size: 8.5px; font-weight: 700; }
    .svg-legend-frame { fill: ${bg}; stroke: ${grid}; stroke-width: 1.2; }
    .svg-legend-title { fill: ${muted}; font-size: 9px; font-weight: 700; }
    .svg-legend-num { font-size: 8px; font-weight: 700; }
    .svg-legend-text { fill: ${fg}; font-size: 9px; }
    .svg-scale-seg-fill { fill: ${fg}; stroke: ${fg}; stroke-width: 0.9; }
    .svg-scale-seg-empty { fill: ${bg}; stroke: ${fg}; stroke-width: 0.9; }
    .svg-scale-tick { stroke: ${fg}; stroke-width: 0.9; }
    .svg-scale-label, .svg-scale-caption { fill: ${muted}; font-size: 7.5px; font-weight: 600; }
  `;
  clone.insertBefore(styleNode, clone.firstChild);

  const serializer = new XMLSerializer();
  return serializer.serializeToString(clone);
}

export function exportSvgPlate(svgEl: SVGSVGElement, filename = 'ile-du-diable-plan.svg') {
  const source = buildStandaloneSvgString(svgEl);
  const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, filename);
}

export function exportPngPlate(
  svgEl: SVGSVGElement,
  filename = 'ile-du-diable-plan.png',
  scale = 2
) {
  const source = buildStandaloneSvgString(svgEl);
  const vb = svgEl.viewBox.baseVal;
  const width = vb && vb.width > 0 ? vb.width : svgEl.clientWidth || 1200;
  const height = vb && vb.height > 0 ? vb.height : svgEl.clientHeight || 600;

  const img = new Image();
  const svgBlob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob((pngBlob) => {
        if (pngBlob) triggerDownload(pngBlob, filename);
      }, 'image/png');
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
  };
  img.src = url;
}
