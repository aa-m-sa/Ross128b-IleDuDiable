import type { TramKind } from './trafficSim';

export interface CanvasOverlayTransform {
  dpr: number;
  scale: number;
  offX: number;
  offY: number;
  widthPx: number;
  heightPx: number;
}

const MAX_CANVAS_DPR = 1.5;

/**
 * Synchronizes an overlay <canvas>'s backing buffer and 2D transform matrix to match
 * a sibling <svg viewBox="0 0 vbW vbH"> with preserveAspectRatio="xMidYMid meet".
 * Painting animated traffic on this decoupled <canvas> avoids dirtying the static
 * SVG's bounding box and prevents 60fps Skia re-rasterization of hatches and text.
 */
export function prepareCanvasForSvg(
  canvas: HTMLCanvasElement,
  svg: SVGSVGElement | null,
  vbW: number,
  vbH: number,
  vbX = 0,
  vbY = 0
): CanvasRenderingContext2D | null {
  const rect = svg ? svg.getBoundingClientRect() : canvas.getBoundingClientRect();
  const cssW = Math.max(1, rect.width);
  const cssH = Math.max(1, rect.height);
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_DPR);
  const targetW = Math.max(1, Math.round(cssW * dpr));
  const targetH = Math.max(1, Math.round(cssH * dpr));

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, targetW, targetH);

  const scale = Math.min(cssW / vbW, cssH / vbH);
  const offX = (cssW - vbW * scale) / 2;
  const offY = (cssH - vbH * scale) / 2;
  ctx.setTransform(
    scale * dpr,
    0,
    0,
    scale * dpr,
    (offX - vbX * scale) * dpr,
    (offY - vbY * scale) * dpr
  );
  return ctx;
}

export function getTramPalette(kind: TramKind): { fill: string; stroke: string } {
  if (kind === 'secondary') return { fill: '#0ea5e9', stroke: '#0369a1' };
  if (kind === 'cargo') return { fill: '#f97316', stroke: '#9a3412' };
  return { fill: '#ef4444', stroke: '#7f1d1d' };
}

/**
 * Observes size changes on an SVG/canvas stage so paused 2D traffic overlays
 * immediately re-sync their backing buffer and transform on window resize or sidebar toggles.
 */
export function observeCanvasStageResize(
  target: Element | null,
  onResize: () => void
): () => void {
  if (!target || typeof ResizeObserver === 'undefined') return () => {};
  const observer = new ResizeObserver(() => {
    onResize();
  });
  observer.observe(target);
  return () => observer.disconnect();
}
