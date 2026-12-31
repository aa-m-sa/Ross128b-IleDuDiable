import { useCallback, useEffect, useRef, useState } from 'react';

export interface SvgViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PanZoomState {
  zoom: number;
  x: number;
  y: number;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function clampState(state: PanZoomState, totalW: number, totalH: number): PanZoomState {
  const zoom = clamp(state.zoom, MIN_ZOOM, MAX_ZOOM);
  const vbW = totalW / zoom;
  const vbH = totalH / zoom;
  const x = clamp(state.x, 0, Math.max(0, totalW - vbW));
  const y = clamp(state.y, 0, Math.max(0, totalH - vbH));
  return { zoom, x, y };
}

/**
 * Provides cursor-anchored mouse-wheel zoom and middle-mouse (or Alt+left-drag)
 * panning for an SVG viewBox, keeping a sibling 2D <canvas> overlay in sync.
 */
export function useSvgPanZoom(
  totalW: number,
  totalH: number,
  svgRef: React.RefObject<SVGSVGElement | null>
) {
  const [wheelEl, setWheelEl] = useState<HTMLDivElement | null>(null);
  const [state, setState] = useState<PanZoomState>({ zoom: 1, x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const stateRef = useRef(state);
  const dimsRef = useRef({ totalW, totalH });
  stateRef.current = state;
  dimsRef.current = { totalW, totalH };

  // Re-clamp pan position whenever SVG content dimensions change (e.g. Split <-> Strip)
  useEffect(() => {
    setState((prev) => {
      const next = clampState(prev, totalW, totalH);
      if (next.zoom === prev.zoom && next.x === prev.x && next.y === prev.y) return prev;
      return next;
    });
  }, [totalW, totalH]);

  const zoomAtPoint = useCallback(
    (nextZoomRaw: number, clientX?: number, clientY?: number) => {
      const { totalW: w, totalH: h } = dimsRef.current;
      const prev = stateRef.current;
      const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
      if (Math.abs(nextZoom - prev.zoom) < 0.001) return;

      const curW = w / prev.zoom;
      const curH = h / prev.zoom;
      const nextW = w / nextZoom;
      const nextH = h / nextZoom;

      let fracX = 0.5;
      let fracY = 0.5;
      let anchorX = prev.x + curW * 0.5;
      let anchorY = prev.y + curH * 0.5;

      const svg = svgRef.current;
      if (svg && clientX !== undefined && clientY !== undefined) {
        const ctm = svg.getScreenCTM();
        if (ctm) {
          const pt = svg.createSVGPoint();
          pt.x = clientX;
          pt.y = clientY;
          const local = pt.matrixTransform(ctm.inverse());
          anchorX = local.x;
          anchorY = local.y;
          fracX = clamp((anchorX - prev.x) / curW, 0, 1);
          fracY = clamp((anchorY - prev.y) / curH, 0, 1);
        }
      }

      const next = clampState(
        {
          zoom: nextZoom,
          x: anchorX - fracX * nextW,
          y: anchorY - fracY * nextH,
        },
        w,
        h
      );
      setState(next);
    },
    [svgRef]
  );

  // Attach native non-passive wheel listener so preventDefault stops page scroll
  useEffect(() => {
    if (!wheelEl) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return;
      e.preventDefault();
      e.stopPropagation();

      // Normalize delta across pixel (0), line (1, e.g. Firefox/Linux), and page (2) modes
      const rawDelta =
        e.deltaMode === 1
          ? e.deltaY * 32
          : e.deltaMode === 2
            ? e.deltaY * 400
            : e.deltaY;
      const clampedDelta = clamp(rawDelta, -240, 240);
      const factor = Math.exp(-clampedDelta * 0.0022);
      const curZoom = stateRef.current.zoom;
      const target = curZoom * factor;
      // Snap cleanly back to 1x when zooming all the way out
      const nextZoom = target < 1.03 && clampedDelta > 0 ? 1 : target;
      zoomAtPoint(nextZoom, e.clientX, e.clientY);
    };

    wheelEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      wheelEl.removeEventListener('wheel', handleWheel);
    };
  }, [wheelEl, zoomAtPoint]);

  // Middle-mouse drag (or Alt + left-drag) panning when zoomed in
  const panOriginRef = useRef<{
    clientX: number;
    clientY: number;
    startX: number;
    startY: number;
    scale: number;
  } | null>(null);

  const onPanMouseDown = useCallback(
    (e: React.MouseEvent) => {
      const isMiddle = e.button === 1;
      const isAltLeft = e.button === 0 && e.altKey;
      if (!isMiddle && !isAltLeft) return;
      if (stateRef.current.zoom <= 1.001) return;

      e.preventDefault();
      e.stopPropagation();

      const svg = svgRef.current;
      const rect = svg?.getBoundingClientRect();
      const { totalW: w, totalH: h } = dimsRef.current;
      const vbW = w / stateRef.current.zoom;
      const vbH = h / stateRef.current.zoom;
      const scale = rect ? Math.min(rect.width / vbW, rect.height / vbH) : 1;

      panOriginRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        startX: stateRef.current.x,
        startY: stateRef.current.y,
        scale: Math.max(0.05, scale),
      };
      setIsPanning(true);
    },
    [svgRef]
  );

  useEffect(() => {
    if (!isPanning) return;

    const handleMove = (e: MouseEvent) => {
      const origin = panOriginRef.current;
      if (!origin) return;
      const dx = (e.clientX - origin.clientX) / origin.scale;
      const dy = (e.clientY - origin.clientY) / origin.scale;
      const { totalW: w, totalH: h } = dimsRef.current;
      setState((prev) => clampState({ zoom: prev.zoom, x: origin.startX - dx, y: origin.startY - dy }, w, h));
    };

    const handleUp = () => {
      panOriginRef.current = null;
      setIsPanning(false);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [isPanning]);

  const zoomIn = useCallback(() => {
    zoomAtPoint(stateRef.current.zoom * 1.35);
  }, [zoomAtPoint]);

  const zoomOut = useCallback(() => {
    const target = stateRef.current.zoom / 1.35;
    zoomAtPoint(target < 1.05 ? 1 : target);
  }, [zoomAtPoint]);

  const reset = useCallback(() => {
    setState({ zoom: 1, x: 0, y: 0 });
  }, []);

  const vbW = totalW / state.zoom;
  const vbH = totalH / state.zoom;
  const vb: SvgViewBox = { x: state.x, y: state.y, w: vbW, h: vbH };
  const vbString = `${vb.x.toFixed(1)} ${vb.y.toFixed(1)} ${vb.w.toFixed(1)} ${vb.h.toFixed(1)}`;

  return {
    vb,
    vbString,
    zoom: state.zoom,
    isPanning,
    stageRef: setWheelEl,
    onPanMouseDown,
    zoomIn,
    zoomOut,
    reset,
  };
}
