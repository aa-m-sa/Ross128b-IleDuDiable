import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import {
  DECKS,
  LANES,
  LOCATION_TYPE_STYLES,
  SECTORS_COUNT,
  SPOKES,
  STATION_SPECS,
  type Deck,
  type LocationType,
  type StationLocation,
} from '../types/station';
import {
  expandDecks,
  expandLanes,
  expandSectors,
  formatCoordSummary,
  getArteryPassageMode,
  getSectorSegments,
  getShortLabel,
  isOpenSpace,
  isTransverseArtery,
  laneIndex,
  locationCoversDeck,
} from '../utils/geometry';
import type { LabelMode } from './UnrolledPlanView';
import type { WalkingConnection } from '../utils/connections';
import type { SharedTrafficSim } from '../hooks/useSharedTrafficSim';

interface Ortho3DViewProps {
  locations: StationLocation[];
  activeDeck: Deck | 'all';
  labelMode: LabelMode;
  showArteries: boolean;
  editArteries: boolean;
  showConnections: boolean;
  connections: WalkingConnection[];
  trafficSim: SharedTrafficSim;
  pinnedSector: number;
  selectedLocationId: string | null;
  typeFilter?: LocationType | null;
  theme: 'blueprint' | 'dark';
  onSelectLocation: (id: string | null) => void;
  onPinSector: (sector: number) => void;
}

interface LabelAnchor3D {
  id: string;
  shortLabel: string;
  fullName: string;
  coords: string;
  color: string;
  sector: number;
  isMarker: boolean;
  pillW: number;
  localPos: THREE.Vector3;
}

interface RimMarker3D {
  id: string;
  text: string;
  kind: 'sector' | 'spoke' | 'side';
  localPos: THREE.Vector3;
}

const OVERLAY_PILL_H = 16;
const OVERLAY_GAP_Y = 20;

function layoutOverlayColumnY(ys: number[], minY: number, maxY: number): number[] {
  if (ys.length === 0) return [];
  const out = ys.map((y) => Math.max(minY, Math.min(maxY, y)));
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 1; i < out.length; i++) {
      const gap = out[i] - out[i - 1];
      if (gap < OVERLAY_GAP_Y) {
        const push = (OVERLAY_GAP_Y - gap) / 2;
        out[i - 1] -= push;
        out[i] += push;
      }
    }
    if (out[0] < minY) out[0] = minY;
    if (out[out.length - 1] > maxY) out[out.length - 1] = maxY;
    for (let i = 1; i < out.length; i++) {
      if (out[i] < out[i - 1] + OVERLAY_GAP_Y) out[i] = out[i - 1] + OVERLAY_GAP_Y;
    }
    if (out[out.length - 1] > maxY) {
      out[out.length - 1] = maxY;
      for (let i = out.length - 2; i >= 0; i--) {
        if (out[i] > out[i + 1] - OVERLAY_GAP_Y) out[i] = out[i + 1] - OVERLAY_GAP_Y;
      }
    }
  }
  return out;
}

type Mode3D = 'ring' | 'cutaway';
type BalloonScope3D = 'nearby' | 'all' | 'selected';

function sectorRingDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % SECTORS_COUNT;
  return Math.min(diff, SECTORS_COUNT - diff);
}

// Scaled engineering units (1 unit = 10 meters)
const RING_R_OUTER = 22.4; // ~223.5 m radius
const DECK_THICK = 0.72; // exaggerated slightly for legibility
const RING_WIDTH = 7.4; // 74 m wide (Lanes A..F along Y axis)
const LANE_W = RING_WIDTH / 6;
const TRANSFER_R = 4.2; // slightly enlarged from 3.0 for visual clarity

/**
 * Creates a soft radial glow texture for 3D POI marker nodes.
 */
function createGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.8)');
    grad.addColorStop(0.6, 'rgba(255, 255, 255, 0.25)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Adds a glowing spherical POI node directly at (x, y, z) inside its cell.
 */
function addGlowingNode(
  group: THREE.Group,
  clickable: THREE.Object3D[],
  glowTex: THREE.Texture,
  pos: THREE.Vector3,
  radius: number,
  colorHex: string | number,
  haloColorHex: string | number,
  isSelected: boolean,
  userData: { locationId: string; sector?: number; isMarker: true }
) {
  // Bright solid core (always keeps vivid marker color; adds crisp highlight ring when selected)
  const coreGeo = new THREE.SphereGeometry(radius, 16, 16);
  const coreMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    depthTest: true,
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.position.copy(pos);
  coreMesh.renderOrder = 3;
  coreMesh.userData = userData;
  group.add(coreMesh);
  clickable.push(coreMesh);

  // Tight, crisp outer glow halo
  const spriteMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: haloColorHex,
    transparent: true,
    opacity: isSelected ? 0.72 : 0.68,
    depthWrite: false,
  });
  const halo = new THREE.Sprite(spriteMat);
  const haloSize = radius * (isSelected ? 3.1 : 3.6);
  halo.scale.set(haloSize, haloSize, 1);
  halo.position.copy(pos);
  halo.renderOrder = 2;
  group.add(halo);

  // Sharp selection cage around selected node so it never washes out on light backgrounds
  if (isSelected) {
    const ringGeo = new THREE.OctahedronGeometry(radius * 1.55, 0);
    const ringWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(ringGeo),
      new THREE.LineBasicMaterial({ color: haloColorHex, transparent: true, opacity: 0.95 })
    );
    ringWire.position.copy(pos);
    ringWire.renderOrder = 2;
    group.add(ringWire);
  }
}

/**
 * Creates a curved wedge mesh for a single sector-arc block on the ring.
 */
function createRingBlockGeometry(
  rInner: number,
  rOuter: number,
  yBottom: number,
  yTop: number,
  aStart: number,
  aEnd: number
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const segments = Math.max(2, Math.ceil(Math.abs(aEnd - aStart) / 0.08));
  shape.absarc(0, 0, rOuter, aStart, aEnd, false);
  shape.absarc(0, 0, rInner, aEnd, aStart, true);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: yTop - yBottom,
    bevelEnabled: false,
    curveSegments: segments,
  });
  // Extrude is along +Z; rotate so ring lies in XZ plane and width (Lanes A..F) is along Y
  extrude.rotateX(-Math.PI / 2);
  extrude.translate(0, yBottom, 0);
  return extrude;
}

const Ortho3DViewInner: React.FC<Ortho3DViewProps> = ({
  locations,
  activeDeck,
  labelMode,
  showArteries,
  editArteries,
  showConnections,
  connections,
  trafficSim,
  pinnedSector,
  selectedLocationId,
  typeFilter = null,
  theme,
  onSelectLocation,
  onPinSector,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const overlaySvgRef = useRef<SVGSVGElement | null>(null);
  const scaleBarRef = useRef<HTMLDivElement | null>(null);
  const scaleBarFillRef = useRef<HTMLDivElement | null>(null);
  const scaleBarLabelRef = useRef<HTMLSpanElement | null>(null);
  const modeRef = useRef<Mode3D>('ring');
  const [mode, setMode] = useState<Mode3D>('ring');
  modeRef.current = mode;
  const [explodeDecks, setExplodeDecks] = useState<number>(0); // 0..1
  const [explodeLanes, setExplodeLanes] = useState<number>(0); // 0..1
  const [explodeSectors, setExplodeSectors] = useState<number>(0); // 0..1
  const [followActiveSector, setFollowActiveSector] = useState<boolean>(true);
  const [manualSpinSector, setManualSpinSector] = useState<number>(1);
  const [camTargetY, setCamTargetY] = useState<number>(-RING_R_OUTER + 2.2); // default: bottom habited ring floor
  const [balloonScope, setBalloonScope] = useState<BalloonScope3D>('nearby');
  const [hoveredBalloonId, setHoveredBalloonId] = useState<string | null>(null);
  const [overlayItems, setOverlayItems] = useState<LabelAnchor3D[]>([]);
  const [rimMarkers, setRimMarkers] = useState<RimMarker3D[]>([]);
  const [presetTick, setPresetTick] = useState<{ preset: 'iso' | 'top' | 'side'; n: number }>({
    preset: 'iso',
    n: 0,
  });
  // Sync wheel spin to pinnedSector (not hoveredSector) so 2D mouse movement never jerks the wheel
  const spinSector = followActiveSector ? pinnedSector : manualSpinSector;

  // Persistent Three.js refs
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<TrackballControls | null>(null);
  const contentGroupRef = useRef<THREE.Group | null>(null);
  const clickableMeshesRef = useRef<THREE.Object3D[]>([]);
  const glowTexRef = useRef<THREE.CanvasTexture | null>(null);
  const labelAnchorsRef = useRef<LabelAnchor3D[]>([]);
  const rimMarkersRef = useRef<RimMarker3D[]>([]);
  const labelModeRef = useRef<LabelMode>(labelMode);
  labelModeRef.current = labelMode;
  const balloonScopeRef = useRef<BalloonScope3D>(balloonScope);
  balloonScopeRef.current = balloonScope;
  const spinSectorRef = useRef<number>(spinSector);
  spinSectorRef.current = spinSector;
  const pinnedSectorRef = useRef<number>(pinnedSector);
  pinnedSectorRef.current = pinnedSector;
  const selectedIdRef = useRef<string | null>(selectedLocationId);
  selectedIdRef.current = selectedLocationId;
  const activeDeckRef = useRef<Deck | 'all'>(activeDeck);
  activeDeckRef.current = activeDeck;
  const themeRef = useRef<'blueprint' | 'dark'>(theme);
  themeRef.current = theme;
  const simRunningRef = useRef<boolean>(trafficSim.running);
  simRunningRef.current = trafficSim.running;
  const needsRenderRef = useRef<boolean>(true);
  const overlayDirtyRef = useRef<boolean>(true);
  const lastOverlaySigRef = useRef<string>('');
  const overlayNodesRef = useRef<
    Map<
      string,
      {
        g: SVGGElement;
        line: SVGPolylineElement | null;
        dot: SVGCircleElement | null;
        pill: SVGGElement | null;
      }
    >
  >(new Map());
  const rimNodesRef = useRef<Map<string, SVGTextElement>>(new Map());
  const pinCageRef = useRef<THREE.Object3D | null>(null);
  const lastPedInteriorRef = useRef<Uint8Array>(new Uint8Array(0));
  const lastPedThemeRef = useRef<'blueprint' | 'dark'>(theme);
  const explodeDecksRef = useRef<number>(explodeDecks);
  explodeDecksRef.current = explodeDecks;
  const explodeLanesRef = useRef<number>(explodeLanes);
  explodeLanesRef.current = explodeLanes;
  const explodeSectorsRef = useRef<number>(explodeSectors);
  explodeSectorsRef.current = explodeSectors;
  const windowSectorsRef = useRef<number[]>([]);
  const sharedSimRef = trafficSim.simRef;
  const simMeshesRef = useRef<{
    pedMesh: THREE.InstancedMesh | null;
    tramMesh: THREE.InstancedMesh | null;
    elevMesh: THREE.InstancedMesh | null;
  }>({ pedMesh: null, tramMesh: null, elevMesh: null });

  const onSelectRef = useRef(onSelectLocation);
  onSelectRef.current = onSelectLocation;
  const onPinRef = useRef(onPinSector);
  onPinRef.current = onPinSector;

  // Initialize renderer, camera, controls once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const aspect = width / height;
    const frustum = 58;

    const camera = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      -200,
      400
    );
    camera.position.set(42, 34, 42);
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new TrackballControls(camera, renderer.domElement);
    controls.rotateSpeed = 2.5;
    controls.zoomSpeed = 1.2;
    controls.panSpeed = 0.8;
    controls.dynamicDampingFactor = 0.12;
    controls.addEventListener('change', () => {
      needsRenderRef.current = true;
      overlayDirtyRef.current = true;
    });
    controlsRef.current = controls;

    // Clean technical lighting: subtle ambient + camera-mounted headlamp so front-facing
    // surfaces always shade lighter toward the viewer no matter how you tumble the wheel
    const ambient = new THREE.AmbientLight(0xffffff, 0.45);
    scene.add(ambient);

    const headLight = new THREE.DirectionalLight(0xffffff, 0.85);
    headLight.position.set(14, 20, 40);
    camera.add(headLight);
    const rimLight = new THREE.DirectionalLight(0xcbd5e1, 0.25);
    rimLight.position.set(-24, -14, -18);
    camera.add(rimLight);
    scene.add(camera);

    const contentGroup = new THREE.Group();
    scene.add(contentGroup);
    contentGroupRef.current = contentGroup;

    // Raycasting on click (ignore orbit drags)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - downPos.x;
      const dy = e.clientY - downPos.y;
      if (Math.hypot(dx, dy) > 5) return; // dragged, not clicked

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshesRef.current, false);
      if (hits.length > 0) {
        // Prefer marker nodes over enclosing translucent blocks along the same ray
        const preferred =
          hits.find((h) => (h.object.userData as { isMarker?: boolean }).isMarker) ?? hits[0];
        const meta = preferred.object.userData as { locationId?: string; sector?: number };
        if (meta.locationId) onSelectRef.current(meta.locationId);
        if (meta.sector) onPinRef.current(meta.sector);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // Resize observer
    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      const asp = w / h;
      camera.left = (-frustum * asp) / 2;
      camera.right = (frustum * asp) / 2;
      camera.top = frustum / 2;
      needsRenderRef.current = true;
      overlayDirtyRef.current = true;
      camera.bottom = -frustum / 2;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      controls.handleResize();
    });
    resizeObserver.observe(container);

    let rafId = 0;
    const tmpVec = new THREE.Vector3();

    const syncOverlay = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;

      // Always update live orthographic scale bar (regardless of labelMode)
      const worldHeight = (camera.top - camera.bottom) / camera.zoom;
      if (worldHeight > 0 && scaleBarFillRef.current && scaleBarLabelRef.current) {
        const pxPerWorldUnit = h / worldHeight;
        const metersPerUnit =
          modeRef.current === 'ring'
            ? STATION_SPECS.ringDiameterM / 2 / RING_R_OUTER
            : STATION_SPECS.sectorArcM / 2.6;
        const pxPerMeter = pxPerWorldUnit / metersPerUnit;
        const niceSteps = [10, 20, 50, 100, 200, 250, 500, 1000];
        let chosen = niceSteps[0];
        for (const step of niceSteps) {
          if (step * pxPerMeter >= 52 && step * pxPerMeter <= 135) {
            chosen = step;
            break;
          }
          if (step * pxPerMeter < 52) chosen = step;
        }
        const barPx = Math.max(24, Math.min(180, chosen * pxPerMeter));
        scaleBarFillRef.current.style.width = `${barPx.toFixed(1)}px`;
        scaleBarLabelRef.current.textContent = `${chosen} m`;
      }

      const svg = overlaySvgRef.current;
      const grp = contentGroupRef.current;
      if (!svg || !grp) return;

      // Skip all SVG overlay math & DOM writes when camera, wheel rotation, size, and scope are unchanged
      const sig = `${w}x${h}|${camera.zoom.toFixed(4)}|${camera.position.x.toFixed(3)},${camera.position.y.toFixed(3)},${camera.position.z.toFixed(3)}|${camera.quaternion.x.toFixed(4)},${camera.quaternion.y.toFixed(4)},${camera.quaternion.z.toFixed(4)},${camera.quaternion.w.toFixed(4)}|${grp.rotation.y.toFixed(4)}|${balloonScopeRef.current}|${spinSectorRef.current}|${selectedIdRef.current ?? ''}|${labelModeRef.current}`;
      if (!overlayDirtyRef.current && sig === lastOverlaySigRef.current) return;
      lastOverlaySigRef.current = sig;
      overlayDirtyRef.current = false;

      grp.updateMatrixWorld(true);

      // Update minimal 3D rim orientation markers using cached DOM refs (0 querySelector calls)
      const rimNodes = rimNodesRef.current;
      for (const rm of rimMarkersRef.current) {
        const el = rimNodes.get(rm.id);
        if (!el) continue;
        tmpVec.copy(rm.localPos).applyMatrix4(grp.matrixWorld).project(camera);
        const rx = (tmpVec.x * 0.5 + 0.5) * w;
        const ry = (-tmpVec.y * 0.5 + 0.5) * h;
        if (rx < -24 || rx > w + 24 || ry < -16 || ry > h + 16) {
          if (el.style.display !== 'none') el.style.display = 'none';
        } else {
          if (el.style.display !== '') el.style.display = '';
          el.setAttribute('x', rx.toFixed(1));
          el.setAttribute('y', ry.toFixed(1));
        }
      }

      const anchors = labelAnchorsRef.current;
      if (labelModeRef.current !== 'balloons' || anchors.length === 0) return;

      const margin = 16;
      const overlayNodes = overlayNodesRef.current;
      const visible: Array<{ anchor: LabelAnchor3D; ax: number; ay: number }> = [];

      for (const a of anchors) {
        const cached = overlayNodes.get(a.id);
        if (!cached) continue;
        tmpVec.copy(a.localPos).applyMatrix4(grp.matrixWorld).project(camera);
        const ax = (tmpVec.x * 0.5 + 0.5) * w;
        const ay = (-tmpVec.y * 0.5 + 0.5) * h;

        const scope = balloonScopeRef.current;
        const isSelected = a.id === selectedIdRef.current;
        const inScope =
          isSelected ||
          scope === 'all' ||
          (scope === 'nearby' &&
            sectorRingDistance(a.sector, Math.round(spinSectorRef.current)) <= 3);

        if (!inScope || ax < -margin || ax > w + margin || ay < -margin || ay > h + margin) {
          if (cached.g.style.display !== 'none') cached.g.style.display = 'none';
        } else {
          if (cached.g.style.display !== '') cached.g.style.display = '';
          visible.push({ anchor: a, ax, ay });
        }
      }

      const left = visible.filter((p) => p.ax < w / 2).sort((a, b) => a.ay - b.ay);
      const right = visible.filter((p) => p.ax >= w / 2).sort((a, b) => a.ay - b.ay);

      const minY = 14;
      const maxY = Math.max(minY, h - 14);
      const leftYs = layoutOverlayColumnY(
        left.map((p) => p.ay),
        minY,
        maxY
      );
      const rightYs = layoutOverlayColumnY(
        right.map((p) => p.ay),
        minY,
        maxY
      );

      const applySide = (
        list: typeof visible,
        ys: number[],
        side: 'left' | 'right'
      ) => {
        list.forEach((p, idx) => {
          const cached = overlayNodes.get(p.anchor.id);
          if (!cached) return;
          const by = ys[idx];
          const pillW = p.anchor.pillW;
          const padX = 8;
          const pillLeft = side === 'left' ? padX : w - padX - pillW;
          const stickEndX = side === 'left' ? pillLeft + pillW : pillLeft;
          const elbowX = side === 'left' ? stickEndX + 10 : stickEndX - 10;

          if (cached.line) {
            cached.line.setAttribute(
              'points',
              `${p.ax.toFixed(1)},${p.ay.toFixed(1)} ${elbowX.toFixed(1)},${by.toFixed(1)} ${stickEndX.toFixed(1)},${by.toFixed(1)}`
            );
          }
          if (cached.dot) {
            cached.dot.setAttribute('cx', p.ax.toFixed(1));
            cached.dot.setAttribute('cy', p.ay.toFixed(1));
          }
          if (cached.pill) {
            cached.pill.setAttribute(
              'transform',
              `translate(${pillLeft.toFixed(1)}, ${(by - OVERLAY_PILL_H / 2).toFixed(1)})`
            );
          }
        });
      };

      applySide(left, leftYs, 'left');
      applySide(right, rightYs, 'right');
    };

    const simDummy = new THREE.Object3D();
    const simUp = new THREE.Vector3(0, 1, 0);
    const simRadial = new THREE.Vector3();
    const simTangent = new THREE.Vector3();
    const tramCutQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      Math.PI / 2
    );
    const extColDark = new THREE.Color(0xfbbf24);
    const extColLight = new THREE.Color(0xd97706);
    const intColDark = new THREE.Color(0x38bdf8);
    const intColLight = new THREE.Color(0x0284c7);

    const updateSimMeshes = () => {
      const sim = sharedSimRef.current;
      const { pedMesh, tramMesh, elevMesh } = simMeshesRef.current;
      if (!sim) return;

      const curMode = modeRef.current;
      const curDeck = activeDeckRef.current;
      const curTheme = themeRef.current;
      const exD = explodeDecksRef.current;
      const exL = explodeLanesRef.current;
      const exS = explodeSectorsRef.current;
      const sectorRad = (2 * Math.PI) / SECTORS_COUNT;

      const extCol = curTheme === 'dark' ? extColDark : extColLight;
      const intCol = curTheme === 'dark' ? intColDark : intColLight;
      const themeFlipped = lastPedThemeRef.current !== curTheme;
      if (lastPedInteriorRef.current.length !== sim.pedestrians.length) {
        lastPedInteriorRef.current = new Uint8Array(sim.pedestrians.length);
        lastPedInteriorRef.current.fill(255); // force initial sync
      }
      const lastInt = lastPedInteriorRef.current;

      if (curMode === 'ring') {
        const explodeStep = exD * 2.2;
        const laneExplodeStep = exL * 1.45;
        const sectorExplodeR = exS * 4.5;

        // 1. Update Pedestrian InstancedMesh (Full Ring) — upload instanceColor ONLY when changed
        if (pedMesh) {
          let colorDirty = false;
          for (let i = 0; i < sim.pedestrians.length; i++) {
            const ped = sim.pedestrians[i];
            const pt = sim.getPedestrianPoint(ped);
            const hide = curDeck !== 'all' && Math.round(pt.deck) !== curDeck;
            if (hide) {
              simDummy.position.set(0, 0, 0);
              simDummy.scale.set(0, 0, 0);
            } else {
              const r =
                RING_R_OUTER -
                (pt.deck - 1) * (DECK_THICK + explodeStep) -
                DECK_THICK * pt.deckFrac +
                sectorExplodeR;
              const a = Math.PI / 2 - (pt.sector - 0.5) * sectorRad;
              const y = RING_WIDTH / 2 - (pt.lane + 0.5) * LANE_W + (2.5 - pt.lane) * laneExplodeStep;
              simDummy.position.set(Math.cos(a) * r, y, -Math.sin(a) * r);
              simRadial.set(-Math.cos(a), 0, Math.sin(a)).normalize();
              simDummy.quaternion.setFromUnitVectors(simUp, simRadial);
              simDummy.scale.set(1, 1, 1);
            }
            simDummy.updateMatrix();
            pedMesh.setMatrixAt(i, simDummy.matrix);
            const flag = ped.isInterior ? 1 : 0;
            if (themeFlipped || lastInt[i] !== flag) {
              lastInt[i] = flag;
              pedMesh.setColorAt(i, ped.isInterior ? intCol : extCol);
              colorDirty = true;
            }
          }
          pedMesh.instanceMatrix.needsUpdate = true;
          if (colorDirty && pedMesh.instanceColor) pedMesh.instanceColor.needsUpdate = true;
          lastPedThemeRef.current = curTheme;
        }

        // 2. Update Articulated 2-Car Trams (D1 passenger/cargo + D4 Secondary Tram)
        if (tramMesh) {
          let inst = 0;
          for (const tram of sim.trams) {
            const hideThis = curDeck !== 'all' && curDeck !== tram.deck;
            for (const carOff of [-0.14, 0.14]) {
              if (hideThis) {
                simDummy.scale.set(0, 0, 0);
              } else {
                const s =
                  tram.minSector != null
                    ? Math.max(tram.minSector, Math.min(tram.maxSector ?? tram.minSector, tram.sector + carOff))
                    : tram.sector + carOff;
                const lane = tram.lane + tram.laneOffset;
                const r =
                  RING_R_OUTER -
                  (tram.deck - 1) * (DECK_THICK + explodeStep) -
                  DECK_THICK * 0.32 +
                  sectorExplodeR;
                const a = Math.PI / 2 - (s - 0.5) * sectorRad;
                const y = RING_WIDTH / 2 - (lane + 0.5) * LANE_W + (2.5 - lane) * laneExplodeStep;
                simDummy.position.set(Math.cos(a) * r, y, -Math.sin(a) * r);
                simTangent.set(Math.sin(a), 0, Math.cos(a)).normalize();
                simDummy.quaternion.setFromUnitVectors(simUp, simTangent);
                simDummy.scale.set(1, 1, 1);
              }
              simDummy.updateMatrix();
              tramMesh.setMatrixAt(inst++, simDummy.matrix);
            }
          }
          tramMesh.instanceMatrix.needsUpdate = true;
        }

        // 3. Update Spoke Elevator Cars
        if (elevMesh) {
          const rStart = TRANSFER_R + 0.5;
          const rEnd = RING_R_OUTER - DECK_THICK * 0.4 + sectorExplodeR;
          for (let i = 0; i < sim.spokeElevators.length; i++) {
            const el = sim.spokeElevators[i];
            const theta = Math.PI / 2 - (el.spokeAngleDeg * Math.PI) / 180;
            const r = rStart + (rEnd - rStart) * el.radialT;
            simDummy.position.set(Math.cos(theta) * r, el.sideOffset, -Math.sin(theta) * r);
            simRadial.set(Math.cos(theta), 0, -Math.sin(theta)).normalize();
            simDummy.quaternion.setFromUnitVectors(simUp, simRadial);
            simDummy.scale.set(1, 1, 1);
            simDummy.updateMatrix();
            elevMesh.setMatrixAt(i, simDummy.matrix);
          }
          elevMesh.instanceMatrix.needsUpdate = true;
        }
      } else {
        const winSecs = windowSectorsRef.current;
        const secW = 2.6;
        const laneD = 1.6;
        const deckH = 1.15;
        const explodeY = exD * 2.4;
        const laneExplodeZ = exL * 1.15;
        const sectorExplodeX = exS * 1.8;
        const secPitch = secW + sectorExplodeX;
        const lanePitch = laneD + laneExplodeZ;
        const totalX = winSecs.length * secPitch;
        const totalZ = LANES.length * lanePitch;

        const mapCutSector = (secFloat: number): number | null => {
          const base = Math.floor(secFloat);
          const frac = secFloat - base;
          const idx = winSecs.indexOf(((base - 1 + SECTORS_COUNT) % SECTORS_COUNT) + 1);
          if (idx < 0) return null;
          return -totalX / 2 + (idx + frac) * secPitch;
        };

        if (pedMesh) {
          let colorDirty = false;
          for (let i = 0; i < sim.pedestrians.length; i++) {
            const ped = sim.pedestrians[i];
            const pt = sim.getPedestrianPoint(ped);
            const cx = mapCutSector(pt.sector);
            const hide = cx == null || (curDeck !== 'all' && Math.round(pt.deck) !== curDeck);
            if (hide) {
              simDummy.scale.set(0, 0, 0);
            } else {
              const cy = (pt.deck - 1) * (deckH + explodeY) + deckH * pt.deckFrac;
              const cz = -totalZ / 2 + (pt.lane + 0.5) * lanePitch;
              simDummy.position.set(cx, cy, cz);
              simDummy.quaternion.identity();
              simDummy.scale.set(1, 1, 1);
            }
            simDummy.updateMatrix();
            pedMesh.setMatrixAt(i, simDummy.matrix);
            const flag = ped.isInterior ? 1 : 0;
            if (themeFlipped || lastInt[i] !== flag) {
              lastInt[i] = flag;
              pedMesh.setColorAt(i, ped.isInterior ? intCol : extCol);
              colorDirty = true;
            }
          }
          pedMesh.instanceMatrix.needsUpdate = true;
          if (colorDirty && pedMesh.instanceColor) pedMesh.instanceColor.needsUpdate = true;
          lastPedThemeRef.current = curTheme;
        }

        if (tramMesh) {
          let inst = 0;
          for (const tram of sim.trams) {
            const hideThis = curDeck !== 'all' && curDeck !== tram.deck;
            for (const carOff of [-0.14, 0.14]) {
              const sPos =
                tram.minSector != null
                  ? Math.max(tram.minSector, Math.min(tram.maxSector ?? tram.minSector, tram.sector + carOff))
                  : tram.sector + carOff;
              const cx = hideThis ? null : mapCutSector(sPos);
              if (cx == null) {
                simDummy.scale.set(0, 0, 0);
              } else {
                const lane = tram.lane + tram.laneOffset;
                const cy = (tram.deck - 1) * (deckH + explodeY) + deckH * 0.3;
                simDummy.position.set(cx, cy, -totalZ / 2 + (lane + 0.5) * lanePitch);
                simDummy.quaternion.copy(tramCutQuat);
                simDummy.scale.set(1, 1, 1);
              }
              simDummy.updateMatrix();
              tramMesh.setMatrixAt(inst++, simDummy.matrix);
            }
          }
          tramMesh.instanceMatrix.needsUpdate = true;
        }
      }
    };

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      controls.update();
      if (!simRunningRef.current && !needsRenderRef.current && !overlayDirtyRef.current) {
        return;
      }
      if (simRunningRef.current || needsRenderRef.current) {
        updateSimMeshes();
        renderer.render(scene, camera);
        needsRenderRef.current = false;
      }
      syncOverlay();
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      glowTexRef.current?.dispose();
      glowTexRef.current = null;
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Camera presets (runs on initial mount and when the user clicks Iso / Top / Side — NOT on mode switch)
  useEffect(() => {
    const cam = cameraRef.current;
    const ctrls = controlsRef.current;
    if (!cam || !ctrls) return;

    const curMode = modeRef.current;
    const targetY = curMode === 'ring' ? camTargetY : 2.0;
    const dist = curMode === 'ring' ? 52 : 36;
    cam.up.set(0, 1, 0);
    if (presetTick.preset === 'iso') {
      cam.position.set(dist * 0.72, targetY + dist * 0.34, dist * 0.72);
    } else if (presetTick.preset === 'top') {
      // In ring mode, look straight at the wheel face (+Z); in cutaway, look down (+Y)
      if (curMode === 'ring') cam.position.set(0.01, targetY, dist);
      else cam.position.set(0.01, dist, 0.01);
    } else {
      // Edge-on side profile (shows the 74 m hull width like R128-ST-001)
      cam.position.set(dist, targetY, 0.01);
    }
    cam.zoom = curMode === 'ring' ? (Math.abs(camTargetY) < 6 ? 1.05 : 1.75) : 1.45;
    cam.updateProjectionMatrix();
    ctrls.target.set(0, targetY, 0);
    ctrls.update();
    needsRenderRef.current = true;
    overlayDirtyRef.current = true;
  }, [presetTick]);

  // Preserve camera angle, roll, and orientation seamlessly when switching Full Ring <-> Cutaway
  const prevModeRef = useRef<Mode3D>(mode);
  useEffect(() => {
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;

    const cam = cameraRef.current;
    const ctrls = controlsRef.current;
    if (!cam || !ctrls) return;

    const sectorRad = (2 * Math.PI) / SECTORS_COUNT;
    const pinSec = pinnedSectorRef.current;
    const spSec = spinSectorRef.current;

    // Orthonormal local frame at pinnedSector in Full Ring world space:
    // T = +sector (prograde -> Cutaway +X), U = D1->D4 (up -> Cutaway +Y), B = Stellar->Boom (-> Cutaway +Z)
    const a = Math.PI / 2 - (pinSec - 0.5) * sectorRad;
    const wheelQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(Math.PI + Math.PI / 2, (spSec - 0.5) * sectorRad, 0, 'XYZ')
    );
    const T_world = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)).applyQuaternion(wheelQuat).normalize();
    const U_world = new THREE.Vector3(-Math.cos(a), 0, Math.sin(a)).applyQuaternion(wheelQuat).normalize();
    const B_world = new THREE.Vector3(0, -1, 0).applyQuaternion(wheelQuat).normalize();

    const curDir = cam.position.clone().sub(ctrls.target);
    if (curDir.lengthSq() < 1e-6) curDir.set(0.72, 0.34, 0.72);
    curDir.normalize();
    const curUp = cam.up.clone().normalize();

    if (mode === 'cutaway') {
      const dirCut = new THREE.Vector3(
        curDir.dot(T_world),
        curDir.dot(U_world),
        curDir.dot(B_world)
      ).normalize();
      const upCut = new THREE.Vector3(
        curUp.dot(T_world),
        curUp.dot(U_world),
        curUp.dot(B_world)
      ).normalize();
      const targetCut = new THREE.Vector3(0, 2.0, 0);
      cam.position.copy(targetCut).addScaledVector(dirCut, 36);
      cam.up.copy(upCut);
      cam.zoom = Math.max(0.85, Math.min(2.6, cam.zoom * 0.85));
      ctrls.target.copy(targetCut);
    } else {
      const dirRing = new THREE.Vector3()
        .addScaledVector(T_world, curDir.x)
        .addScaledVector(U_world, curDir.y)
        .addScaledVector(B_world, curDir.z)
        .normalize();
      const upRing = new THREE.Vector3()
        .addScaledVector(T_world, curUp.x)
        .addScaledVector(U_world, curUp.y)
        .addScaledVector(B_world, curUp.z)
        .normalize();
      const targetRing = new THREE.Vector3(0, camTargetY, 0);
      cam.position.copy(targetRing).addScaledVector(dirRing, 52);
      cam.up.copy(upRing);
      cam.zoom = Math.max(0.85, Math.min(2.8, cam.zoom / 0.85));
      ctrls.target.copy(targetRing);
    }

    cam.updateProjectionMatrix();
    ctrls.update();
    needsRenderRef.current = true;
    overlayDirtyRef.current = true;
  }, [mode, camTargetY]);

  // Smoothly shift camera target vertically when adjusting Elevation (without resetting zoom/angle)
  const prevTargetYRef = useRef<number>(camTargetY);
  useEffect(() => {
    const cam = cameraRef.current;
    const ctrls = controlsRef.current;
    if (!cam || !ctrls || mode !== 'ring') {
      prevTargetYRef.current = camTargetY;
      return;
    }
    const deltaY = camTargetY - prevTargetYRef.current;
    if (Math.abs(deltaY) > 0.001) {
      cam.position.y += deltaY;
      ctrls.target.y += deltaY;
      ctrls.update();
      prevTargetYRef.current = camTargetY;
      needsRenderRef.current = true;
      overlayDirtyRef.current = true;
    }
  }, [camTargetY, mode]);

  // Rebuild cached overlay DOM lookup maps whenever SVG overlay items or label mode change
  useEffect(() => {
    const svg = overlaySvgRef.current;
    const oMap = new Map<
      string,
      {
        g: SVGGElement;
        line: SVGPolylineElement | null;
        dot: SVGCircleElement | null;
        pill: SVGGElement | null;
      }
    >();
    const rMap = new Map<string, SVGTextElement>();
    if (svg) {
      svg.querySelectorAll<SVGGElement>('g[data-anchor-id]').forEach((g) => {
        const id = g.getAttribute('data-anchor-id');
        if (!id) return;
        oMap.set(id, {
          g,
          line: g.querySelector<SVGPolylineElement>('polyline'),
          dot: g.querySelector<SVGCircleElement>('circle'),
          pill: g.querySelector<SVGGElement>('g[data-pill]'),
        });
      });
      svg.querySelectorAll<SVGTextElement>('text[data-rim-id]').forEach((el) => {
        const id = el.getAttribute('data-rim-id');
        if (id) rMap.set(id, el);
      });
    }
    overlayNodesRef.current = oMap;
    rimNodesRef.current = rMap;
    overlayDirtyRef.current = true;
    needsRenderRef.current = true;
  }, [overlayItems, rimMarkers, labelMode, selectedLocationId, hoveredBalloonId, balloonScope]);

  // Lightweight wheel-spin rotation + pinned-sector cage update (zero 3D geometry rebuild in Full Ring mode!)
  useEffect(() => {
    const group = contentGroupRef.current;
    if (!group) return;
    if (mode === 'ring') {
      const sectorRad = (2 * Math.PI) / SECTORS_COUNT;
      const wheelSpinRad = (spinSector - 0.5) * sectorRad;
      group.rotation.order = 'XYZ';
      group.rotation.set(Math.PI + Math.PI / 2, wheelSpinRad, 0);

      if (pinCageRef.current) {
        pinCageRef.current.rotation.y = -(pinnedSector - 1) * sectorRad;
      }
      // Keep STELLAR (A) / BOOM (F) rim markers anchored at pinnedSector without rebuilding scene
      const pinA = Math.PI / 2 - (pinnedSector - 0.5) * sectorRad;
      const rSide = RING_R_OUTER + explodeSectorsRef.current * 4.5 + 0.5;
      for (const rm of rimMarkersRef.current) {
        if (rm.id === 'side-stellar') {
          rm.localPos.set(Math.cos(pinA) * rSide, RING_WIDTH / 2 + 1.6, -Math.sin(pinA) * rSide);
        } else if (rm.id === 'side-boom') {
          rm.localPos.set(Math.cos(pinA) * rSide, -RING_WIDTH / 2 - 1.6, -Math.sin(pinA) * rSide);
        }
      }
    } else {
      group.rotation.set(0, 0, 0);
    }
    needsRenderRef.current = true;
    overlayDirtyRef.current = true;
  }, [mode, spinSector, pinnedSector]);

  // Only trigger a full 3D rebuild on pinnedSector change when in Cutaway mode (Full Ring rotates in-place)
  const cutawaySectorKey = mode === 'cutaway' ? pinnedSector : 0;

  // Rebuild 3D geometry when locations, deck filter, mode, explode, selection, or theme changes
  useEffect(() => {
    const scene = sceneRef.current;
    const group = contentGroupRef.current;
    if (!scene || !group) return;

    const isDark = theme === 'dark';
    scene.background = new THREE.Color(isDark ? 0x0b1220 : 0xf8fafc);
    const frameColor = isDark ? 0x334155 : 0x94a3b8;
    const hullColor = isDark ? 0x1e293b : 0xe2e8f0;
    const highlightColor = isDark ? 0x38bdf8 : 0x0284c7;

    // Dispose previous children cleanly (deduplicated so pooled materials dispose once)
    const disposedMats = new Set<THREE.Material>();
    const disposeMat = (m: THREE.Material) => {
      if (!disposedMats.has(m)) {
        disposedMats.add(m);
        m.dispose();
      }
    };
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Line) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach(disposeMat);
          } else {
            disposeMat(obj.material);
          }
        } else if (obj instanceof THREE.Sprite) {
          disposeMat(obj.material);
        }
      });
    }
    clickableMeshesRef.current = [];
    if (!glowTexRef.current) {
      glowTexRef.current = createGlowTexture();
    }
    const glowTex = glowTexRef.current;
    const nextAnchors: LabelAnchor3D[] = [];
    const nextRimMarkers: RimMarker3D[] = [];

    const hasSelection = selectedLocationId != null;
    const selectionOutlineColor = isDark ? 0xfbbf24 : 0xd97706;

    // Pool MeshStandardMaterials by (type, selection, activeDeck, atrium, artery) to avoid 100+ duplicate shaders
    const blockMatPool = new Map<string, THREE.MeshStandardMaterial>();
    const getBlockMat = (
      color3d: string | number,
      isSel: boolean,
      isOnActiveDeck: boolean,
      isAtrium: boolean,
      isArtery: boolean,
      cutaway = false
    ): THREE.MeshStandardMaterial => {
      const key = `${color3d}:${isSel ? 1 : 0}:${isOnActiveDeck ? 1 : 0}:${isAtrium ? 1 : 0}:${isArtery ? 1 : 0}:${cutaway ? 1 : 0}`;
      const existing = blockMatPool.get(key);
      if (existing) return existing;
      const baseOpacity = !isOnActiveDeck
        ? 0.05
        : isSel
          ? 0.68
          : isAtrium
            ? hasSelection
              ? 0.11
              : cutaway
                ? 0.24
                : 0.26
            : isArtery
              ? hasSelection
                ? 0.32
                : 0.48
              : hasSelection
                ? 0.14
                : cutaway
                  ? 0.38
                  : 0.4;
      const mat = new THREE.MeshStandardMaterial({
        color:
          isSel && isOnActiveDeck
            ? new THREE.Color(color3d).lerp(new THREE.Color(0xffffff), 0.22)
            : color3d,
        transparent: true,
        opacity: baseOpacity,
        depthWrite: false,
        side: isArtery ? THREE.DoubleSide : THREE.FrontSide,
        emissive: isSel && isOnActiveDeck ? new THREE.Color(color3d) : new THREE.Color(0x000000),
        emissiveIntensity: isSel && isOnActiveDeck ? 0.34 : 0,
        roughness: isSel ? 0.32 : cutaway ? 0.55 : 0.6,
        metalness: 0.05,
      });
      blockMatPool.set(key, mat);
      return mat;
    };
    const tunnelCasingMat = new THREE.LineBasicMaterial({
      color: isDark ? 0xe2e8f0 : 0x0f172a,
      transparent: true,
      opacity: hasSelection ? 0.35 : 0.85,
    });

    // Bind to shared traffic simulation instance (pedestrians, trams, spoke elevators)
    const sim = trafficSim.simRef.current;
    simMeshesRef.current = { pedMesh: null, tramMesh: null, elevMesh: null };

    // Depth-cued CAD wireframe materials:
    //  - renderOrder 1: translucent building fills
    //  - renderOrder 2: glowing POI marker nodes
    //  - renderOrder 3: invisible depth-only front-face prepass for buildings
    //  - renderOrder 4: faint BACK (occluded) wireframe edges (GreaterDepth)
    //  - renderOrder 5: crisp FRONT (visible) wireframe edges (LessEqualDepth)
    const depthPrepassMat = new THREE.MeshBasicMaterial({
      transparent: true,
      colorWrite: false,
      depthWrite: true,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });

    const edgeFrontDefault = new THREE.LineBasicMaterial({
      color: isDark ? 0xcbd5e1 : 0x0f172a,
      transparent: true,
      opacity: hasSelection ? (isDark ? 0.24 : 0.26) : isDark ? 0.62 : 0.72,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      depthWrite: false,
    });
    const edgeBackDefault = new THREE.LineBasicMaterial({
      color: isDark ? 0x64748b : 0x334155,
      transparent: true,
      opacity: hasSelection ? 0.06 : isDark ? 0.14 : 0.15,
      depthTest: true,
      depthFunc: THREE.GreaterDepth,
      depthWrite: false,
    });
    const edgeFrontSelected = new THREE.LineBasicMaterial({
      color: selectionOutlineColor,
      transparent: true,
      opacity: 1.0,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      depthWrite: false,
    });
    const edgeBackSelected = new THREE.LineBasicMaterial({
      color: selectionOutlineColor,
      transparent: true,
      opacity: 0.4,
      depthTest: true,
      depthFunc: THREE.GreaterDepth,
      depthWrite: false,
    });
    const edgeGhostMat = new THREE.LineBasicMaterial({
      color: frameColor,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
    });

    const addDepthCuedBuilding = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      pos: THREE.Vector3,
      isSel: boolean,
      isOnActiveDeck: boolean,
      userData: { locationId: string; sector: number },
      clickable: boolean,
      edgeAngle = 22
    ) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.renderOrder = 1;
      mesh.userData = userData;
      group.add(mesh);
      if (clickable) clickableMeshesRef.current.push(mesh);

      const edgesGeo = new THREE.EdgesGeometry(geo, edgeAngle);
      if (!isOnActiveDeck) {
        const ghostEdges = new THREE.LineSegments(edgesGeo, edgeGhostMat);
        ghostEdges.position.copy(pos);
        ghostEdges.renderOrder = 4;
        group.add(ghostEdges);
        return;
      }

      // Depth-only front-face prepass (runs after translucent fills & glowing nodes)
      const depthMesh = new THREE.Mesh(geo, depthPrepassMat);
      depthMesh.position.copy(pos);
      depthMesh.renderOrder = 3;
      group.add(depthMesh);

      // Faint occluded (back) edges
      const backEdges = new THREE.LineSegments(
        edgesGeo,
        isSel ? edgeBackSelected : edgeBackDefault
      );
      backEdges.position.copy(pos);
      backEdges.renderOrder = 4;
      group.add(backEdges);

      // Crisp visible (front) edges
      const frontEdges = new THREE.LineSegments(
        edgesGeo,
        isSel ? edgeFrontSelected : edgeFrontDefault
      );
      frontEdges.position.copy(pos);
      frontEdges.renderOrder = 5;
      group.add(frontEdges);
    };

    if (mode === 'ring') {
      const sectorRad = (2 * Math.PI) / SECTORS_COUNT;
      const explodeStep = explodeDecks * 2.2;
      const laneExplodeStep = explodeLanes * 1.45;
      const sectorExplodeR = explodeSectors * 4.5;

      // Solid/translucent Outer Rim "Ground" Floor Shell at D1 outer hull (anchors buildings visually)
      {
        const groundGeo = new THREE.CylinderGeometry(
          RING_R_OUTER + 0.14,
          RING_R_OUTER + 0.14,
          RING_WIDTH,
          SECTORS_COUNT,
          1,
          true
        );
        const groundMat = new THREE.MeshStandardMaterial({
          color: isDark ? 0x1e293b : 0xdbe4ef,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: isDark ? 0.58 : 0.62,
          roughness: 0.85,
          depthWrite: false,
        });
        const groundShell = new THREE.Mesh(groundGeo, groundMat);
        group.add(groundShell);

        // Etched sector & lane grid lines along the outer ground floor
        const gridPoints: THREE.Vector3[] = [];
        const rFloor = RING_R_OUTER + 0.02;
        for (let s = 0; s < SECTORS_COUNT; s++) {
          const a = Math.PI / 2 - s * sectorRad;
          const x = Math.cos(a) * rFloor;
          const z = -Math.sin(a) * rFloor;
          gridPoints.push(
            new THREE.Vector3(x, -RING_WIDTH / 2, z),
            new THREE.Vector3(x, RING_WIDTH / 2, z)
          );
        }
        const laneGridGeo = new THREE.BufferGeometry().setFromPoints(gridPoints);
        group.add(
          new THREE.LineSegments(
            laneGridGeo,
            new THREE.LineBasicMaterial({
              color: isDark ? 0x475569 : 0x94a3b8,
              transparent: true,
              opacity: 0.35,
            })
          )
        );
        // 5 internal lane dividers (A|B|C|D|E|F) etched circumferentially on the outer ground floor
        for (let l = 1; l < LANES.length; l++) {
          const ly = RING_WIDTH / 2 - l * LANE_W;
          const pts: THREE.Vector3[] = [];
          for (let s = 0; s <= SECTORS_COUNT; s++) {
            const a = Math.PI / 2 - s * sectorRad;
            pts.push(new THREE.Vector3(Math.cos(a) * rFloor, ly, -Math.sin(a) * rFloor));
          }
          const lGeo = new THREE.BufferGeometry().setFromPoints(pts);
          group.add(
            new THREE.Line(
              lGeo,
              new THREE.LineBasicMaterial({
                color: isDark ? 0x475569 : 0x94a3b8,
                transparent: true,
                opacity: l === 2 || l === 4 ? 0.52 : 0.25,
              })
            )
          );
        }
      }

      // Subtle hull wireframe rings per deck (highlight active deck when filtered)
      for (const deck of DECKS) {
        const deckIdx = deck - 1; // D1=0 outer, D4=3 inner
        const rOut = RING_R_OUTER - deckIdx * (DECK_THICK + explodeStep);
        const rIn = rOut - DECK_THICK;
        const ringGeo = new THREE.RingGeometry(rIn, rOut, SECTORS_COUNT, 1);
        ringGeo.rotateX(-Math.PI / 2);
        const isDeckFocused = activeDeck === 'all' ? deck === 1 : activeDeck === deck;
        const wire = new THREE.LineSegments(
          new THREE.EdgesGeometry(ringGeo),
          new THREE.LineBasicMaterial({
            color: isDeckFocused ? (isDark ? 0x64748b : 0x475569) : frameColor,
            transparent: true,
            opacity: isDeckFocused ? 0.5 : 0.16,
          })
        );
        wire.position.y = -RING_WIDTH / 2;
        group.add(wire);
        const wireTop = wire.clone();
        wireTop.position.y = RING_WIDTH / 2;
        group.add(wireTop);
      }

      // 4 crisp Spoke Bulkhead cross-section frames (S12/13, S24/25, S36/37, S48/01) for 90° depth landmarks
      {
        const innerR = RING_R_OUTER - 4 * DECK_THICK - 3 * explodeStep;
        const radialSpan = RING_R_OUTER - innerR;
        const midR = innerR + radialSpan / 2;
        const bulkheadMat = new THREE.LineBasicMaterial({
          color: isDark ? 0x94a3b8 : 0x334155,
          transparent: true,
          opacity: 0.72,
        });
        for (const sp of SPOKES) {
          const theta = Math.PI / 2 - (sp.angleDeg * Math.PI) / 180;
          const bhdGeo = new THREE.BoxGeometry(radialSpan + 0.2, RING_WIDTH + 0.2, 0.06);
          const bhdFrame = new THREE.LineSegments(new THREE.EdgesGeometry(bhdGeo), bulkheadMat);
          bhdFrame.position.set(Math.cos(theta) * midR, 0, -Math.sin(theta) * midR);
          bhdFrame.rotation.y = theta;
          group.add(bhdFrame);

          // Spoke rim label
          nextRimMarkers.push({
            id: `spoke-${sp.id}`,
            text: `SPOKE ${sp.id}`,
            kind: 'spoke',
            localPos: new THREE.Vector3(
              Math.cos(theta) * (innerR - 1.4),
              0,
              -Math.sin(theta) * (innerR - 1.4)
            ),
          });
        }

        // Minimal sector rim markers every 6 sectors (plus S01 & S48)
        for (const sec of [1, 6, 12, 18, 24, 30, 36, 42, 48]) {
          const midA = Math.PI / 2 - (sec - 0.5) * sectorRad;
          const rLbl = RING_R_OUTER + sectorExplodeR + 1.1;
          nextRimMarkers.push({
            id: `sec-${sec}`,
            text: `S${String(sec).padStart(2, '0')}`,
            kind: 'sector',
            localPos: new THREE.Vector3(Math.cos(midA) * rLbl, 0, -Math.sin(midA) * rLbl),
          });
        }

        // STELLAR (A) / BOOM (F) side markers anchored at the pinned sector (updated in-place by spin effect)
        const pinA = Math.PI / 2 - (pinnedSectorRef.current - 0.5) * sectorRad;
        const rSide = RING_R_OUTER + sectorExplodeR + 0.5;
        nextRimMarkers.push({
          id: 'side-stellar',
          text: 'STELLAR (A)',
          kind: 'side',
          localPos: new THREE.Vector3(
            Math.cos(pinA) * rSide,
            RING_WIDTH / 2 + 1.6,
            -Math.sin(pinA) * rSide
          ),
        });
        nextRimMarkers.push({
          id: 'side-boom',
          text: 'BOOM (F)',
          kind: 'side',
          localPos: new THREE.Vector3(
            Math.cos(pinA) * rSide,
            -RING_WIDTH / 2 - 1.6,
            -Math.sin(pinA) * rSide
          ),
        });
      }

      // Pinned sector highlight cage built at Sector 1 and rotated in-place (zero rebuild on sector click!)
      {
        const a0 = Math.PI / 2 - sectorRad;
        const a1 = Math.PI / 2;
        const rOuter = RING_R_OUTER + 0.15;
        const rInner = RING_R_OUTER - 4 * DECK_THICK - 3 * explodeStep - 0.15;
        const geo = createRingBlockGeometry(
          rInner,
          rOuter,
          -RING_WIDTH / 2 - 0.1,
          RING_WIDTH / 2 + 0.1,
          a0,
          a1
        );
        const cage = new THREE.LineSegments(
          new THREE.EdgesGeometry(geo),
          new THREE.LineBasicMaterial({
            color: highlightColor,
            transparent: true,
            opacity: hasSelection ? 0.26 : 0.65,
          })
        );
        cage.rotation.y = -(pinnedSectorRef.current - 1) * sectorRad;
        pinCageRef.current = cage;
        group.add(cage);
      }

      // 4 Spokes + Hub + 30m Transfer Ring
      const hubGeo = new THREE.CylinderGeometry(1.4, 1.4, 2.2, 24);
      const hubMesh = new THREE.Mesh(
        hubGeo,
        new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.7 })
      );
      group.add(hubMesh);

      const transferGeo = new THREE.TorusGeometry(TRANSFER_R, 0.28, 10, 48);
      transferGeo.rotateX(Math.PI / 2);
      const transferMesh = new THREE.Mesh(
        transferGeo,
        new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.6 })
      );
      group.add(transferMesh);

      const innerRingR = RING_R_OUTER - 4 * DECK_THICK - 3 * explodeStep;
      const transferDocks = locations.filter((l) => l.zone === 'transfer_ring');

      for (const sp of SPOKES) {
        // Angle 0 deg = +Z? Using same convention: Spoke A at 0 deg (between S48 & S01)
        const theta = Math.PI / 2 - (sp.angleDeg * Math.PI) / 180;
        const spokeLen = Math.max(1, innerRingR - TRANSFER_R);
        const spokeGeo = new THREE.BoxGeometry(spokeLen, 0.55, 0.55);
        const spokeMesh = new THREE.Mesh(
          spokeGeo,
          new THREE.MeshStandardMaterial({
            color: frameColor,
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
            roughness: 0.7,
          })
        );
        const midR = TRANSFER_R + spokeLen / 2;
        spokeMesh.position.set(Math.cos(theta) * midR, 0, -Math.sin(theta) * midR);
        spokeMesh.rotation.y = theta;
        group.add(spokeMesh);
        const spokeEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(spokeGeo),
          new THREE.LineBasicMaterial({
            color: isDark ? 0x64748b : 0x475569,
            transparent: true,
            opacity: 0.55,
          })
        );
        spokeEdges.position.copy(spokeMesh.position);
        spokeEdges.rotation.copy(spokeMesh.rotation);
        group.add(spokeEdges);

        // Dock node on transfer ring
        const dock = transferDocks.find((d) => d.laneStart?.toUpperCase() === sp.id);
        if (dock) {
          const isSel = dock.id === selectedLocationId;
          const style = LOCATION_TYPE_STYLES[dock.type];
          const dGeo = new THREE.BoxGeometry(1.1, 1.1, 1.1);
          const dMat = new THREE.MeshStandardMaterial({
            color: style.color3d,
            emissive: isSel ? highlightColor : 0x000000,
            emissiveIntensity: isSel ? 0.35 : 0,
            roughness: 0.45,
          });
          const dMesh = new THREE.Mesh(dGeo, dMat);
          dMesh.position.set(Math.cos(theta) * TRANSFER_R, 0, -Math.sin(theta) * TRANSFER_R);
          dMesh.userData = { locationId: dock.id };
          group.add(dMesh);
          clickableMeshesRef.current.push(dMesh);
        }

        // Explicit Spoke Elevator Terminals on D1 (Albert Blvd & Tram Hub) and D3 (Main Promenade),
        // aligned directly to the spoke centerline (theta) so elevator pods glide straight into them
        const termMat = new THREE.MeshStandardMaterial({
          color: 0x0ea5e9,
          transparent: true,
          opacity: 0.32,
          depthWrite: false,
          roughness: 0.4,
        });
        const termEdgeMat = new THREE.LineBasicMaterial({
          color: isDark ? 0x38bdf8 : 0x0369a1,
          transparent: true,
          opacity: 0.82,
        });
        const hOffX = Math.cos(theta) * sectorExplodeR;
        const hOffZ = -Math.sin(theta) * sectorExplodeR;
        for (const tDeck of [1, 3] as Deck[]) {
          if (activeDeck !== 'all' && activeDeck !== tDeck) continue;
          const rOutT = RING_R_OUTER - (tDeck - 1) * (DECK_THICK + explodeStep) - 0.05;
          const rInT = rOutT - DECK_THICK + 0.1;
          const yTopT = RING_WIDTH / 2 - 2 * LANE_W;
          const yBotT = RING_WIDTH / 2 - (tDeck === 1 ? 4 : 3) * LANE_W;
          const tGeo = createRingBlockGeometry(
            rInT,
            rOutT,
            yBotT,
            yTopT,
            theta - sectorRad * 0.24,
            theta + sectorRad * 0.24
          );
          const tMesh = new THREE.Mesh(tGeo, termMat);
          tMesh.position.set(hOffX, 0, hOffZ);
          tMesh.renderOrder = 2;
          group.add(tMesh);
          const tWire = new THREE.LineSegments(new THREE.EdgesGeometry(tGeo, 20), termEdgeMat);
          tWire.position.set(hOffX, 0, hOffZ);
          tWire.renderOrder = 2;
          group.add(tWire);
        }

        // Rectangular glass-framed Spoke Elevator shaft aligned cleanly to the spoke centerline
        {
          const rOuterTube = RING_R_OUTER - DECK_THICK * 0.15 + sectorExplodeR;
          const rInnerTube = innerRingR - 0.2;
          const tubeLen = Math.max(0.5, rOuterTube - rInnerTube);
          const tubeMidR = rInnerTube + tubeLen / 2;
          const shaftGeo = new THREE.BoxGeometry(0.42, tubeLen, 0.42);
          const shaftMat = new THREE.MeshStandardMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.16,
            depthWrite: false,
            roughness: 0.3,
          });
          const shaftMesh = new THREE.Mesh(shaftGeo, shaftMat);
          shaftMesh.position.set(Math.cos(theta) * tubeMidR, 0, -Math.sin(theta) * tubeMidR);
          shaftMesh.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            new THREE.Vector3(Math.cos(theta), 0, -Math.sin(theta)).normalize()
          );
          shaftMesh.renderOrder = 2;
          group.add(shaftMesh);
          const shaftWire = new THREE.LineSegments(new THREE.EdgesGeometry(shaftGeo), termEdgeMat);
          shaftWire.position.copy(shaftMesh.position);
          shaftWire.quaternion.copy(shaftMesh.quaternion);
          shaftWire.renderOrder = 2;
          group.add(shaftWire);
        }
      }

      // Ring locations (structures & arteries)
      const ringLocs = locations.filter(
        (l) =>
          l.zone === 'ring' &&
          l.layer !== 'marker' &&
          l.type !== 'marker' &&
          (showArteries || l.layer !== 'artery')
      );

      for (const loc of ringLocs) {
        const secs = expandSectors(loc.sectorStart, loc.sectorEnd);
        const lanes = expandLanes(loc.laneStart, loc.laneEnd);
        const decks = expandDecks(loc.deckStart, loc.deckEnd);
        if (secs.length === 0 || lanes.length === 0 || decks.length === 0) continue;

        const style = LOCATION_TYPE_STYLES[loc.type];
        const isSel = loc.id === selectedLocationId;
        const isArtery = loc.layer === 'artery';
        const isTransverse = isTransverseArtery(loc);
        const isAtrium = isOpenSpace(loc);
        const matchesFilter = !typeFilter || isArtery || loc.type === typeFilter || isSel;
        const isOnActiveDeck = locationCoversDeck(loc, activeDeck) && matchesFilter;

        const lStartIdx = laneIndex(lanes[0]);
        const lEndIdx = laneIndex(lanes[lanes.length - 1]);

        const mat = getBlockMat(style.color3d, isSel, isOnActiveDeck, isAtrium, isArtery, false);

        // Split by deck when Explode Decks > 0
        const deckGroups: Array<[Deck, Deck]> =
          explodeDecks > 0.02
            ? decks.map((d) => [d, d])
            : [[Math.min(...decks) as Deck, Math.max(...decks) as Deck]];

        // Split by lane when Explode Lanes > 0
        const laneGroups: Array<[number, number]> =
          explodeLanes > 0.02
            ? lanes.map((l) => [laneIndex(l), laneIndex(l)])
            : [[lStartIdx, lEndIdx]];

        for (const [dLo, dHi] of deckGroups) {
          const rOut = RING_R_OUTER - (dLo - 1) * (DECK_THICK + explodeStep) - 0.03;
          // Arteries render as sleek flat floor-level boulevard/trackbed ribbons instead of thick blocks
          const rIn = isArtery
            ? rOut - 0.07
            : RING_R_OUTER - dHi * DECK_THICK - (dHi - 1) * explodeStep + 0.03;
          const rTunnelIn = RING_R_OUTER - dHi * DECK_THICK - (dHi - 1) * explodeStep + 0.08;

          for (const [lgLo, lgHi] of laneGroups) {
            const laneMidIdx = (lgLo + lgHi) / 2;
            const laneOffsetY = (2.5 - laneMidIdx) * laneExplodeStep;
            // Lane A = Stellar Side (+Y), Lane F = Boom Side (-Y)
            const lanePad = isArtery && !isTransverse ? 0.35 : 0.06;
            const yTop = RING_WIDTH / 2 - lgLo * LANE_W - lanePad + laneOffsetY;
            const yBot = RING_WIDTH / 2 - (lgHi + 1) * LANE_W + lanePad + laneOffsetY;

            // Fuse contiguous sectors into a single seamless arc when Explode Sectors is 0
            // (eliminates internal within-building sector walls & artery seams)
            const sectorSpans: Array<[number, number]> =
              explodeSectors > 0.02
                ? secs.map((s) => [s, s])
                : getSectorSegments(loc.sectorStart, loc.sectorEnd).flatMap(([s, e]) =>
                    // Split a full 360° 1..48 arc into two 180° halves to avoid 2π absarc seam
                    s === 1 && e === SECTORS_COUNT
                      ? [
                          [1, 24] as [number, number],
                          [25, 48] as [number, number],
                        ]
                      : [[s, e] as [number, number]]
                  );

            for (const [sStart, sEnd] of sectorSpans) {
              let a0 = Math.PI / 2 - sEnd * sectorRad;
              let a1 = Math.PI / 2 - (sStart - 1) * sectorRad;
              const aMid = (a0 + a1) / 2;
              if (isTransverse) {
                // Narrow circumferential width for a Stellar <-> Boom corridor
                const halfArc = sectorRad * 0.16;
                a0 = aMid - halfArc;
                a1 = aMid + halfArc;
              }
              const secOffX = Math.cos(aMid) * sectorExplodeR;
              const secOffZ = -Math.sin(aMid) * sectorExplodeR;

              const geo = createRingBlockGeometry(rIn, rOut, yBot, yTop, a0, a1);
              const blockPos = new THREE.Vector3(secOffX, 0, secOffZ);

              if (isArtery) {
                const mesh = new THREE.Mesh(geo, mat);
                mesh.position.copy(blockPos);
                mesh.renderOrder = 1;
                mesh.userData = { locationId: loc.id, sector: sStart };
                group.add(mesh);
                if (isOnActiveDeck && editArteries) {
                  clickableMeshesRef.current.push(mesh);
                }

                if (isTransverse) {
                  // Wrap enclosed lane segments of a Stellar-Boom corridor in tunnel casings
                  const laneTunnelRuns: Array<[number, number]> = [];
                  for (let li = lgLo; li <= lgHi; li++) {
                    const { mode: pMode } = getArteryPassageMode(locations, sStart, LANES[li], dLo);
                    if (pMode === 'tunnel') {
                      const prev = laneTunnelRuns[laneTunnelRuns.length - 1];
                      if (prev && prev[1] === li - 1) prev[1] = li;
                      else laneTunnelRuns.push([li, li]);
                    }
                  }
                  for (const [tl0, tl1] of laneTunnelRuns) {
                    const tyTop = RING_WIDTH / 2 - tl0 * LANE_W + laneOffsetY;
                    const tyBot = RING_WIDTH / 2 - (tl1 + 1) * LANE_W + laneOffsetY;
                    const casingGeo = createRingBlockGeometry(
                      rTunnelIn,
                      rOut + 0.02,
                      tyBot,
                      tyTop,
                      a0 - 0.008,
                      a1 + 0.008
                    );
                    const casing = new THREE.LineSegments(
                      new THREE.EdgesGeometry(casingGeo, 20),
                      tunnelCasingMat
                    );
                    casing.position.copy(blockPos);
                    casing.renderOrder = 4;
                    group.add(casing);
                  }
                } else {
                  // Group contiguous tunnel sectors into sleek continuous tunnel tubes
                  const tunnelRuns: Array<[number, number]> = [];
                  for (let s = sStart; s <= sEnd; s++) {
                    const { mode: pMode } = getArteryPassageMode(locations, s, lanes[0], dLo);
                    if (pMode === 'tunnel') {
                      const prev = tunnelRuns[tunnelRuns.length - 1];
                      if (prev && prev[1] === s - 1 && explodeSectors <= 0.02) prev[1] = s;
                      else tunnelRuns.push([s, s]);
                    }
                  }
                  for (const [ts, te] of tunnelRuns) {
                    const ta0 = Math.PI / 2 - te * sectorRad;
                    const ta1 = Math.PI / 2 - (ts - 1) * sectorRad;
                    const casingGeo = createRingBlockGeometry(
                      rTunnelIn,
                      rOut + 0.02,
                      yBot - 0.08,
                      yTop + 0.08,
                      ta0,
                      ta1
                    );
                    const casing = new THREE.LineSegments(
                      new THREE.EdgesGeometry(casingGeo, 20),
                      tunnelCasingMat
                    );
                    casing.position.copy(blockPos);
                    casing.renderOrder = 4;
                    group.add(casing);
                  }
                }
                if (isSel) {
                  const edges = new THREE.LineSegments(
                    new THREE.EdgesGeometry(geo, 22),
                    edgeFrontSelected
                  );
                  edges.position.copy(blockPos);
                  edges.renderOrder = 5;
                  group.add(edges);
                }
              } else {
                addDepthCuedBuilding(
                  geo,
                  mat,
                  blockPos,
                  isSel,
                  isOnActiveDeck,
                  { locationId: loc.id, sector: sStart },
                  isOnActiveDeck,
                  22
                );
              }
            }
          }
        }

        // Record a single 3D balloon anchor at the center of this structure (only if on activeDeck)
        if (!isArtery && isOnActiveDeck) {
          const midSec = secs[Math.floor(secs.length / 2)];
          const midDeck = decks[Math.floor(decks.length / 2)];
          const midLane = (lStartIdx + lEndIdx) / 2;
          const rMid = RING_R_OUTER - (midDeck - 1) * (DECK_THICK + explodeStep) - DECK_THICK / 2 + sectorExplodeR;
          const midAngle = Math.PI / 2 - (midSec - 0.5) * sectorRad;
          const yMid = RING_WIDTH / 2 - (midLane + 0.5) * LANE_W + (2.5 - midLane) * laneExplodeStep;
          const shortLabel = getShortLabel(loc, 13);
          nextAnchors.push({
            id: loc.id,
            shortLabel,
            fullName: loc.name,
            coords: formatCoordSummary(loc),
            color: style.stroke,
            sector: midSec,
            isMarker: false,
            pillW: Math.max(36, shortLabel.length * 6.0 + 14),
            localPos: new THREE.Vector3(Math.cos(midAngle) * rMid, yMid, -Math.sin(midAngle) * rMid),
          });
        }
      }

      // Auto-planned 3D walking connector tubes & vertical lift shafts (Full Ring)
      if (showConnections) {
        const tubeMatDefault = new THREE.MeshStandardMaterial({
          color: 0x14b8a6,
          transparent: true,
          opacity: 0.62,
          roughness: 0.4,
        });
        const diskMatDefault = new THREE.MeshStandardMaterial({
          color: 0x14b8a6,
          transparent: true,
          opacity: 0.45,
          roughness: 0.5,
          depthWrite: false,
        });
        const tubeMatHighlight = new THREE.MeshStandardMaterial({
          color: highlightColor,
          emissive: highlightColor,
          emissiveIntensity: 0.35,
          roughness: 0.3,
        });
        const upAxis = new THREE.Vector3(0, 1, 0);

        for (const conn of connections) {
          if (activeDeck !== 'all') {
            if (conn.kind === 'vertical_lift' && conn.deckTo != null) {
              if (
                activeDeck < Math.min(conn.deck, conn.deckTo) ||
                activeDeck > Math.max(conn.deck, conn.deckTo)
              ) {
                continue;
              }
            } else if (conn.deck !== activeDeck && conn.deckTo !== activeDeck) {
              continue;
            }
          }
          const isRelated =
            selectedLocationId != null &&
            (conn.fromId === selectedLocationId || conn.toId === selectedLocationId);
          const mat = isRelated ? tubeMatHighlight : tubeMatDefault;

          const toRingPos = (sector: number, laneIdx: number, deck: Deck, frac = 0.08) => {
            const rMid =
              RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - DECK_THICK * frac + sectorExplodeR;
            const a = Math.PI / 2 - (sector - 0.5) * sectorRad;
            const y = RING_WIDTH / 2 - (laneIdx + 0.5) * LANE_W + (2.5 - laneIdx) * laneExplodeStep;
            return new THREE.Vector3(Math.cos(a) * rMid, y, -Math.sin(a) * rMid);
          };

          const addGlassLiftShaft = (p1: THREE.Vector3, p2: THREE.Vector3, width: number) => {
            const dir = new THREE.Vector3().subVectors(p2, p1);
            const len = dir.length();
            if (len < 0.05) return;
            const box = new THREE.BoxGeometry(width, len, width);
            const m = new THREE.Mesh(box, mat);
            m.position.copy(p1).add(p2).multiplyScalar(0.5);
            m.quaternion.setFromUnitVectors(upAxis, dir.normalize());
            m.renderOrder = 2;
            group.add(m);
            const wire = new THREE.LineSegments(
              new THREE.EdgesGeometry(box),
              new THREE.LineBasicMaterial({ color: isRelated ? highlightColor : 0x0d9488, transparent: true, opacity: 0.7 })
            );
            wire.position.copy(m.position);
            wire.quaternion.copy(m.quaternion);
            wire.renderOrder = 2;
            group.add(wire);
          };

          const addCurvedFloorPath = (
            sA: number,
            sB: number,
            laneFloat: number,
            deck: Deck,
            halfWidth: number
          ) => {
            let delta = sB - sA;
            if (delta > SECTORS_COUNT / 2) delta -= SECTORS_COUNT;
            if (delta < -SECTORS_COUNT / 2) delta += SECTORS_COUNT;
            if (Math.abs(delta) < 0.02) return;
            const rFloor = RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - 0.03 + sectorExplodeR;
            const aA = Math.PI / 2 - (sA - 0.5) * sectorRad;
            const aB = Math.PI / 2 - (sA + delta - 0.5) * sectorRad;
            const aMin = Math.min(aA, aB);
            const aMax = Math.max(aA, aB);
            const yMid = RING_WIDTH / 2 - (laneFloat + 0.5) * LANE_W + (2.5 - laneFloat) * laneExplodeStep;
            const geo = createRingBlockGeometry(rFloor - 0.04, rFloor, yMid - halfWidth, yMid + halfWidth, aMin, aMax);
            const m = new THREE.Mesh(geo, mat);
            m.renderOrder = 2;
            group.add(m);
          };

          const addLaneFloorPath = (
            sector: number,
            lA: number,
            lB: number,
            deck: Deck,
            halfArcFrac: number
          ) => {
            if (Math.abs(lB - lA) < 0.02) return;
            const rFloor = RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - 0.03 + sectorExplodeR;
            const aMid = Math.PI / 2 - (sector - 0.5) * sectorRad;
            const yA = RING_WIDTH / 2 - (lA + 0.5) * LANE_W + (2.5 - lA) * laneExplodeStep;
            const yB = RING_WIDTH / 2 - (lB + 0.5) * LANE_W + (2.5 - lB) * laneExplodeStep;
            const geo = createRingBlockGeometry(
              rFloor - 0.04,
              rFloor,
              Math.min(yA, yB),
              Math.max(yA, yB),
              aMid - sectorRad * halfArcFrac,
              aMid + sectorRad * halfArcFrac
            );
            const m = new THREE.Mesh(geo, mat);
            m.renderOrder = 2;
            group.add(m);
          };

          if (conn.kind === 'vertical_lift' && conn.deckTo != null) {
            const pt = conn.path[0];
            addGlassLiftShaft(
              toRingPos(pt.sector, pt.laneIdx, conn.deck, 0.15),
              toRingPos(pt.sector, pt.laneIdx, conn.deckTo, 0.15),
              isRelated ? 0.3 : 0.22
            );
          } else if (conn.kind === 'alley') {
            for (let i = 0; i < conn.path.length - 1; i++) {
              const a = conn.path[i];
              const b = conn.path[i + 1];
              if (a.laneIdx === b.laneIdx && a.sector !== b.sector) {
                addCurvedFloorPath(a.sector, b.sector, a.laneIdx, conn.deck, isRelated ? 0.2 : 0.15);
              } else {
                addLaneFloorPath(a.sector, a.laneIdx, b.laneIdx, conn.deck, isRelated ? 0.11 : 0.08);
              }
            }
          } else if (conn.kind === 'direct' && conn.path.length === 2) {
            const [ca, cb] = conn.path;
            const p1 = toRingPos(ca.sector, ca.laneIdx, conn.deck, 0.24);
            const p2 = toRingPos(cb.sector, cb.laneIdx, conn.deck, 0.24);

            if (!isRelated) {
              // Unselected direct doorway: crisp floor-standing rectangular doorway opening flush on shared wall
              const wallNormal = new THREE.Vector3().subVectors(p2, p1);
              if (wallNormal.length() > 0.05) {
                let mid = p1.clone().add(p2).multiplyScalar(0.5);
                if (ca.laneIdx === cb.laneIdx && ca.sector !== cb.sector) {
                  let delta = cb.sector - ca.sector;
                  if (delta > SECTORS_COUNT / 2) delta -= SECTORS_COUNT;
                  if (delta < -SECTORS_COUNT / 2) delta += SECTORS_COUNT;
                  mid = toRingPos(ca.sector + delta * 0.5, ca.laneIdx, conn.deck, 0.24);
                }
                const doorGeo = new THREE.BoxGeometry(0.26, 0.04, 0.32);
                const door = new THREE.Mesh(doorGeo, diskMatDefault);
                door.position.copy(mid);
                door.quaternion.setFromUnitVectors(upAxis, wallNormal.normalize());
                door.renderOrder = 2;
                group.add(door);
              }
            } else {
              if (ca.laneIdx === cb.laneIdx && ca.sector !== cb.sector) {
                let delta = cb.sector - ca.sector;
                if (delta > SECTORS_COUNT / 2) delta -= SECTORS_COUNT;
                if (delta < -SECTORS_COUNT / 2) delta += SECTORS_COUNT;
                const sMid = ca.sector + delta * 0.5;
                addCurvedFloorPath(sMid - delta * 0.24, sMid + delta * 0.24, ca.laneIdx, conn.deck, 0.2);
              } else {
                const lMid = (ca.laneIdx + cb.laneIdx) / 2;
                addLaneFloorPath(ca.sector, lMid - 0.24, lMid + 0.24, conn.deck, 0.11);
              }
            }
          }
        }
      }

      // Always-visible atrium / open-area perimeter balcony walkways & skylight mullions (even when unselected)
      {
        const atriums = locations.filter(
          (l) =>
            l.zone === 'ring' &&
            (l.layer === 'atrium' || l.type === 'open_area') &&
            l.id !== selectedLocationId &&
            locationCoversDeck(l, activeDeck)
        );
        const balcMat = new THREE.MeshStandardMaterial({
          color: isDark ? 0x34d399 : 0x059669,
          transparent: true,
          opacity: isDark ? 0.34 : 0.28,
          depthWrite: false,
          side: THREE.DoubleSide,
          roughness: 0.65,
        });
        const atrWalkMat = new THREE.MeshStandardMaterial({
          color: 0x10b981,
          transparent: true,
          opacity: 0.52,
          roughness: 0.45,
        });

        for (const atr of atriums) {
          const secs = expandSectors(atr.sectorStart, atr.sectorEnd);
          const lanes = expandLanes(atr.laneStart, atr.laneEnd);
          const decks = expandDecks(atr.deckStart, atr.deckEnd);
          if (secs.length === 0 || lanes.length === 0 || decks.length === 0) continue;

          const lStart = laneIndex(lanes[0]);
          const lEnd = laneIndex(lanes[lanes.length - 1]);
          const midLane = (lStart + lEnd) / 2;
          const midSec = secs[Math.floor(secs.length / 2)];
          const segs = getSectorSegments(atr.sectorStart, atr.sectorEnd);
          const yTopB = RING_WIDTH / 2 - lStart * LANE_W - 0.1 + (2.5 - midLane) * laneExplodeStep;
          const yBotB = RING_WIDTH / 2 - (lEnd + 1) * LANE_W + 0.1 + (2.5 - midLane) * laneExplodeStep;

          // Upper-deck perimeter balcony walkways overlooking the atrium void
          for (const [s0, s1] of segs) {
            const a0 = Math.PI / 2 - s1 * sectorRad;
            const a1 = Math.PI / 2 - (s0 - 1) * sectorRad;
            const aMid = (a0 + a1) / 2;
            const offX = Math.cos(aMid) * sectorExplodeR;
            const offZ = -Math.sin(aMid) * sectorExplodeR;

            for (let di = 1; di < decks.length; di++) {
              const d = decks[di];
              if (activeDeck !== 'all' && d !== activeDeck) continue;
              const rFloor = RING_R_OUTER - (d - 1) * (DECK_THICK + explodeStep) - 0.04;
              for (const by of [yTopB - 0.18, yBotB + 0.18]) {
                const balcGeo = createRingBlockGeometry(rFloor - 0.05, rFloor, by - 0.14, by + 0.14, a0, a1);
                const balc = new THREE.Mesh(balcGeo, balcMat);
                balc.position.set(offX, 0, offZ);
                balc.renderOrder = 2;
                group.add(balc);
              }
            }
          }

          // Internal flat floor-level plaza walkways (exact same L-shaped curved ribbons as when selected)
          if (showConnections) {
            const addAtrArcPath = (sA: number, sB: number, laneFloat: number, deck: Deck, halfW: number) => {
              let delta = sB - sA;
              if (delta > SECTORS_COUNT / 2) delta -= SECTORS_COUNT;
              if (delta < -SECTORS_COUNT / 2) delta += SECTORS_COUNT;
              if (Math.abs(delta) < 0.02) return;
              const rFloor = RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - 0.03 + sectorExplodeR;
              const aA = Math.PI / 2 - (sA - 0.5) * sectorRad;
              const aB = Math.PI / 2 - (sA + delta - 0.5) * sectorRad;
              const yMid = RING_WIDTH / 2 - (laneFloat + 0.5) * LANE_W + (2.5 - laneFloat) * laneExplodeStep;
              const geo = createRingBlockGeometry(
                rFloor - 0.04,
                rFloor,
                yMid - halfW,
                yMid + halfW,
                Math.min(aA, aB),
                Math.max(aA, aB)
              );
              const m = new THREE.Mesh(geo, atrWalkMat);
              m.renderOrder = 2;
              group.add(m);
            };
            const addAtrLanePath = (sector: number, lA: number, lB: number, deck: Deck, halfArcFrac: number) => {
              if (Math.abs(lB - lA) < 0.02) return;
              const rFloor = RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - 0.03 + sectorExplodeR;
              const aMid = Math.PI / 2 - (sector - 0.5) * sectorRad;
              const yA = RING_WIDTH / 2 - (lA + 0.5) * LANE_W + (2.5 - lA) * laneExplodeStep;
              const yB = RING_WIDTH / 2 - (lB + 0.5) * LANE_W + (2.5 - lB) * laneExplodeStep;
              const geo = createRingBlockGeometry(
                rFloor - 0.04,
                rFloor,
                Math.min(yA, yB),
                Math.max(yA, yB),
                aMid - sectorRad * halfArcFrac,
                aMid + sectorRad * halfArcFrac
              );
              const m = new THREE.Mesh(geo, atrWalkMat);
              m.renderOrder = 2;
              group.add(m);
            };

            const atrConns = connections.filter((c) => c.fromId === atr.id || c.toId === atr.id);
            const seenAtr = new Set<string>();
            for (const c of atrConns) {
              if (activeDeck !== 'all' && c.deck !== activeDeck) continue;
              if (!decks.includes(c.deck)) continue;
              const isFrom = c.fromId === atr.id;
              const entryPt = isFrom ? c.path[0] : c.path[c.path.length - 1];
              const nextPt = isFrom ? c.path[1] : c.path[c.path.length - 2];
              if (!entryPt) continue;
              const key = `${c.deck}:${entryPt.sector}:${entryPt.laneIdx}:${nextPt?.sector ?? ''}:${nextPt?.laneIdx ?? ''}`;
              if (seenAtr.has(key)) continue;
              seenAtr.add(key);

              addAtrLanePath(midSec, midLane, entryPt.laneIdx, c.deck, 0.07);
              addAtrArcPath(midSec, entryPt.sector, entryPt.laneIdx, c.deck, 0.14);

              if (nextPt && c.kind === 'direct') {
                if (entryPt.laneIdx === nextPt.laneIdx && entryPt.sector !== nextPt.sector) {
                  let delta = nextPt.sector - entryPt.sector;
                  if (delta > SECTORS_COUNT / 2) delta -= SECTORS_COUNT;
                  if (delta < -SECTORS_COUNT / 2) delta += SECTORS_COUNT;
                  addAtrArcPath(entryPt.sector, entryPt.sector + delta * 0.5, entryPt.laneIdx, c.deck, 0.14);
                } else {
                  addAtrLanePath(entryPt.sector, entryPt.laneIdx, (entryPt.laneIdx + nextPt.laneIdx) / 2, c.deck, 0.07);
                }
              }
            }
          }
        }
      }

      // Selected building interior architecture (only shown for the currently selected building to avoid clutter)
      if (selectedLocationId) {
        const selLoc = locations.find(
          (l) =>
            l.id === selectedLocationId &&
            l.zone === 'ring' &&
            l.layer !== 'artery' &&
            l.layer !== 'marker' &&
            l.type !== 'marker'
        );
        if (selLoc) {
          const secs = expandSectors(selLoc.sectorStart, selLoc.sectorEnd);
          const lanes = expandLanes(selLoc.laneStart, selLoc.laneEnd);
          const decks = expandDecks(selLoc.deckStart, selLoc.deckEnd);
          if (secs.length > 0 && lanes.length > 0 && decks.length > 0) {
            const isAtrium = selLoc.layer === 'atrium' || selLoc.type === 'open_area';
            // 4.5 m structural decks fit 2 compact 2.25 m sub-floors for space-efficient types,
            // while athletics, emergency, diplomatic, medical, industrial, utility & atriums keep full 4.5 m ceilings
            const dualSubFloors =
              selLoc.type === 'building' ||
              selLoc.type === 'residential' ||
              selLoc.type === 'hospitality' ||
              selLoc.type === 'commercial' ||
              selLoc.type === 'security' ||
              selLoc.type === 'education';
            const lStart = laneIndex(lanes[0]);
            const lEnd = laneIndex(lanes[lanes.length - 1]);
            const midSec = secs[Math.floor(secs.length / 2)];
            const midLane = (lStart + lEnd) / 2;
            const segs = getSectorSegments(selLoc.sectorStart, selLoc.sectorEnd);
            const upAxis = new THREE.Vector3(0, 1, 0);

            const toRingIntPos = (sector: number, laneFloat: number, deck: Deck, deckFrac = 0.25) => {
              const r =
                RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - DECK_THICK * deckFrac + sectorExplodeR;
              const a = Math.PI / 2 - (sector - 0.5) * sectorRad;
              const y = RING_WIDTH / 2 - (laneFloat + 0.5) * LANE_W + (2.5 - laneFloat) * laneExplodeStep;
              return new THREE.Vector3(Math.cos(a) * r, y, -Math.sin(a) * r);
            };

            const floorMat = new THREE.MeshStandardMaterial({
              color: isDark ? 0x94a3b8 : 0x334155,
              transparent: true,
              opacity: isDark ? 0.28 : 0.22,
              depthWrite: false,
              side: THREE.DoubleSide,
              roughness: 0.7,
            });
            const floorEdgeMat = new THREE.LineBasicMaterial({
              color: highlightColor,
              transparent: true,
              opacity: 0.55,
            });
            const coreMat = new THREE.MeshStandardMaterial({
              color: 0x38bdf8,
              emissive: 0x0284c7,
              emissiveIntensity: 0.3,
              transparent: true,
              opacity: 0.62,
              roughness: 0.28,
            });
            const corridorMat = new THREE.MeshStandardMaterial({
              color: 0x38bdf8,
              emissive: 0x0284c7,
              emissiveIntensity: 0.3,
              transparent: true,
              opacity: 0.85,
              roughness: 0.35,
            });

            // Flat curved floor-ribbon path helper (replaces round pipes for interior corridors!)
            const addIntTube = (p1: THREE.Vector3, p2: THREE.Vector3, rad: number, mat: THREE.Material) => {
              const dir = new THREE.Vector3().subVectors(p2, p1);
              const len = dir.length();
              if (len < 0.05) return;
              // Vertical glass-framed lift cores / equipment columns render as clean rectangular prisms
              const box = new THREE.BoxGeometry(rad * 1.6, len, rad * 1.6);
              const m = new THREE.Mesh(box, mat);
              m.position.copy(p1).add(p2).multiplyScalar(0.5);
              m.quaternion.setFromUnitVectors(upAxis, dir.normalize());
              m.renderOrder = 2;
              group.add(m);
            };

            const addIntArcTube = (
              sA: number,
              sB: number,
              laneFloat: number,
              deck: Deck,
              deckFrac: number,
              rad: number,
              mat: THREE.Material
            ) => {
              let delta = sB - sA;
              if (delta > SECTORS_COUNT / 2) delta -= SECTORS_COUNT;
              if (delta < -SECTORS_COUNT / 2) delta += SECTORS_COUNT;
              if (Math.abs(delta) < 0.02) return;
              const floorFrac = deckFrac >= 0.5 ? 0.52 : 0.05;
              const rFloor =
                RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - DECK_THICK * floorFrac + sectorExplodeR;
              const aA = Math.PI / 2 - (sA - 0.5) * sectorRad;
              const aB = Math.PI / 2 - (sA + delta - 0.5) * sectorRad;
              const yMid = RING_WIDTH / 2 - (laneFloat + 0.5) * LANE_W + (2.5 - laneFloat) * laneExplodeStep;
              const halfW = Math.max(0.12, rad * 1.5);
              const geo = createRingBlockGeometry(
                rFloor - 0.035,
                rFloor,
                yMid - halfW,
                yMid + halfW,
                Math.min(aA, aB),
                Math.max(aA, aB)
              );
              const m = new THREE.Mesh(geo, mat);
              m.renderOrder = 2;
              group.add(m);
            };

            const addIntLanePath = (
              sector: number,
              lA: number,
              lB: number,
              deck: Deck,
              deckFrac: number,
              halfArcFrac: number,
              mat: THREE.Material
            ) => {
              if (Math.abs(lB - lA) < 0.02) return;
              const floorFrac = deckFrac >= 0.5 ? 0.52 : 0.05;
              const rFloor =
                RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - DECK_THICK * floorFrac + sectorExplodeR;
              const aMid = Math.PI / 2 - (sector - 0.5) * sectorRad;
              const yA = RING_WIDTH / 2 - (lA + 0.5) * LANE_W + (2.5 - lA) * laneExplodeStep;
              const yB = RING_WIDTH / 2 - (lB + 0.5) * LANE_W + (2.5 - lB) * laneExplodeStep;
              const geo = createRingBlockGeometry(
                rFloor - 0.035,
                rFloor,
                Math.min(yA, yB),
                Math.max(yA, yB),
                aMid - sectorRad * halfArcFrac,
                aMid + sectorRad * halfArcFrac
              );
              const m = new THREE.Mesh(geo, mat);
              m.renderOrder = 2;
              group.add(m);
            };

            const partitionPts: THREE.Vector3[] = [];
            const addWall = (
              sA: number,
              lA: number,
              sB: number,
              lB: number,
              d: Deck,
              hBot = 0.08,
              hTop = 0.88
            ) => {
              const p0 = toRingIntPos(sA, lA, d, hBot);
              const p1 = toRingIntPos(sB, lB, d, hBot);
              const p2 = toRingIntPos(sB, lB, d, hTop);
              const p3 = toRingIntPos(sA, lA, d, hTop);
              partitionPts.push(p0, p1, p1, p2, p2, p3, p3, p0);
            };
            const addFloorLine = (sA: number, lA: number, sB: number, lB: number, d: Deck) => {
              partitionPts.push(
                toRingIntPos(sA, lA, d, 0.12),
                toRingIntPos(sB, lB, d, 0.12)
              );
            };

            const sLo = secs[0];
            const sHi = secs[secs.length - 1];
            const sSpan = secs.length;
            const lSpan = lanes.length;

            // 1. Internal structural deck slabs + mid-deck sub-floors (2 x 2.25 m floors per 4.5 m deck)
            const subFloorMat = new THREE.MeshStandardMaterial({
              color: isDark ? 0x94a3b8 : 0x475569,
              transparent: true,
              opacity: isDark ? 0.18 : 0.14,
              depthWrite: false,
              side: THREE.DoubleSide,
              roughness: 0.75,
            });
            const yTopB = RING_WIDTH / 2 - lStart * LANE_W - 0.1 + (2.5 - midLane) * laneExplodeStep;
            const yBotB = RING_WIDTH / 2 - (lEnd + 1) * LANE_W + 0.1 + (2.5 - midLane) * laneExplodeStep;
            for (const [s0, s1] of segs) {
              const a0 = Math.PI / 2 - s1 * sectorRad;
              const a1 = Math.PI / 2 - (s0 - 1) * sectorRad;
              const aMid = (a0 + a1) / 2;
              const offX = Math.cos(aMid) * sectorExplodeR;
              const offZ = -Math.sin(aMid) * sectorExplodeR;

              for (let di = 0; di < decks.length; di++) {
                const d = decks[di];
                // Structural deck floor between decks (di > 0)
                if (di > 0) {
                  const rFloor = RING_R_OUTER - (d - 1) * (DECK_THICK + explodeStep) - 0.04;
                  if (isAtrium) {
                    for (const by of [yTopB - 0.18, yBotB + 0.18]) {
                      const balcGeo = createRingBlockGeometry(rFloor - 0.05, rFloor, by - 0.14, by + 0.14, a0, a1);
                      const balc = new THREE.Mesh(balcGeo, floorMat);
                      balc.position.set(offX, 0, offZ);
                      balc.renderOrder = 2;
                      group.add(balc);
                    }
                  } else {
                    const slabGeo = createRingBlockGeometry(rFloor - 0.05, rFloor, yBotB, yTopB, a0, a1);
                    const slab = new THREE.Mesh(slabGeo, floorMat);
                    slab.position.set(offX, 0, offZ);
                    slab.renderOrder = 2;
                    group.add(slab);
                    const slabEdges = new THREE.LineSegments(new THREE.EdgesGeometry(slabGeo, 25), floorEdgeMat);
                    slabEdges.position.set(offX, 0, offZ);
                    slabEdges.renderOrder = 2;
                    group.add(slabEdges);
                  }
                }

                // Mid-deck sub-floor at 2.25 m height inside each 4.5 m deck for dual-floor types
                if (dualSubFloors) {
                  const rSub = RING_R_OUTER - (d - 1) * (DECK_THICK + explodeStep) - DECK_THICK * 0.5;
                  if (selLoc.type === 'commercial') {
                    // Commercial mezzanine galleries along both sides, keeping central arcade open
                    const mezzDepth = Math.max(0.22, (yTopB - yBotB) * 0.34);
                    for (const [mBot, mTop] of [
                      [yTopB - mezzDepth, yTopB],
                      [yBotB, yBotB + mezzDepth],
                    ]) {
                      const mGeo = createRingBlockGeometry(rSub - 0.03, rSub, mBot, mTop, a0, a1);
                      const mMesh = new THREE.Mesh(mGeo, subFloorMat);
                      mMesh.position.set(offX, 0, offZ);
                      mMesh.renderOrder = 2;
                      group.add(mMesh);
                    }
                  } else {
                    const subGeo = createRingBlockGeometry(rSub - 0.03, rSub, yBotB, yTopB, a0, a1);
                    const subMesh = new THREE.Mesh(subGeo, subFloorMat);
                    subMesh.position.set(offX, 0, offZ);
                    subMesh.renderOrder = 2;
                    group.add(subMesh);
                  }
                }
              }
            }

            // 2. Internal vertical lift / stair core (also connects the 2 sub-floors inside a single 4.5 m deck)
            if ((decks.length >= 2 || dualSubFloors) && !isAtrium) {
              const dLo = Math.min(...decks) as Deck;
              const dHi = Math.max(...decks) as Deck;
              const coreRad =
                selLoc.type === 'medical' || selLoc.type === 'emergency'
                  ? 0.3
                  : selLoc.type === 'building'
                    ? 0.24
                    : 0.19;
              addIntTube(
                toRingIntPos(midSec, midLane, dLo, 0.12),
                toRingIntPos(midSec, midLane, dHi, 0.88),
                coreRad,
                coreMat
              );
            }

            // 3. Type-specific plausible interior architecture on each spanned deck (2 sub-floors where applicable)
            for (const d of decks) {
              const subLevels: Array<[number, number, number]> = dualSubFloors
                ? [
                    [0.06, 0.45, 0.22],
                    [0.54, 0.92, 0.7],
                  ]
                : [[0.08, 0.88, 0.35]];

              if (selLoc.type === 'commercial') {
                // Lower bazaar floor + upper mezzanine shopping galleries (curved along ring arc)
                for (const [hB, hT, hC] of subLevels) {
                  if (sSpan > 1) {
                    addIntArcTube(sLo - 0.35, sHi + 0.35, midLane, d, hC, hB < 0.5 ? 0.12 : 0.08, corridorMat);
                  }
                  for (const s of secs) {
                    if (hB < 0.5) {
                      addIntLanePath(s, lStart - 0.35, lEnd + 0.35, d, hC, 0.075, corridorMat);
                    }
                    for (const sub of [-0.32, 0.32]) {
                      if (lSpan >= 2) {
                        addWall(s + sub, lStart - 0.4, s + sub, midLane - 0.15, d, hB, hT);
                        addWall(s + sub, midLane + 0.15, s + sub, lEnd + 0.4, d, hB, hT);
                      } else {
                        addWall(s + sub, lStart - 0.4, s + sub, lStart - 0.12, d, hB, hT);
                        addWall(s + sub, lStart + 0.12, s + sub, lStart + 0.4, d, hB, hT);
                      }
                    }
                  }
                }
              } else if (selLoc.type === 'building') {
                // Space-efficient office building: 2 stacked 2.25 m office floors per deck (curved corridor)
                for (const [hB, hT, hC] of subLevels) {
                  if (sSpan > 1) {
                    addIntArcTube(sLo - 0.3, sHi + 0.3, midLane, d, hC, 0.075, corridorMat);
                  }
                  for (const s of secs) {
                    for (const sub of [-0.45, 0, 0.45]) {
                      addWall(s + sub, lStart - 0.42, s + sub, midLane - 0.12, d, hB, hT);
                      addWall(s + sub, midLane + 0.12, s + sub, lEnd + 0.42, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'residential' || selLoc.type === 'hospitality') {
                // 2 stacked apartment / hotel room tiers per 4.5 m deck (curved corridor)
                const suiteStep = selLoc.type === 'hospitality' ? [-0.35, 0.0, 0.35] : [-0.25, 0.25];
                for (const [hB, hT, hC] of subLevels) {
                  if (sSpan > 1) {
                    addIntArcTube(sLo - 0.3, sHi + 0.3, midLane, d, hC, 0.08, corridorMat);
                  }
                  for (const s of secs) {
                    for (const sub of suiteStep) {
                      addWall(s + sub, lStart - 0.42, s + sub, midLane - 0.14, d, hB, hT);
                      addWall(s + sub, midLane + 0.14, s + sub, lEnd + 0.42, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'medical') {
                // Full 4.5 m ceiling clinical spine (curved) + symmetric ward bays
                if (sSpan > 1) {
                  addIntArcTube(sLo - 0.35, sHi + 0.35, midLane, d, 0.35, 0.15, corridorMat);
                }
                for (const s of secs) {
                  addWall(s - 0.42, lStart - 0.4, s - 0.42, midLane - 0.18, d, 0.08, 0.85);
                  addWall(s - 0.42, midLane + 0.18, s - 0.42, lEnd + 0.4, d, 0.08, 0.85);
                }
              } else if (selLoc.type === 'security') {
                // 2-tier stacked detention / security gallery per deck
                for (const [hB, hT] of subLevels) {
                  for (const s of secs) {
                    addWall(s - 0.35, lStart - 0.38, s + 0.35, lStart - 0.38, d, hB, hT);
                    addWall(s - 0.35, lEnd + 0.38, s + 0.35, lEnd + 0.38, d, hB, hT);
                    addWall(s, lStart - 0.38, s, lEnd + 0.38, d, hB, hT);
                  }
                }
              } else if (selLoc.type === 'emergency') {
                // Full 4.5 m open rapid-response apparatus bay (curved launch lane)
                if (sSpan > 1) {
                  addIntArcTube(sLo - 0.35, sHi + 0.35, midLane, d, 0.35, 0.16, corridorMat);
                }
                addFloorLine(sLo - 0.4, lStart - 0.3, sHi + 0.4, lStart - 0.3, d);
                addFloorLine(sLo - 0.4, lEnd + 0.3, sHi + 0.4, lEnd + 0.3, d);
              } else if (selLoc.type === 'diplomatic') {
                // Full 4.5 m ceremonial reception hall + perimeter chancery walls
                addFloorLine(sLo - 0.25, lStart - 0.15, sHi + 0.25, lStart - 0.15, d);
                addFloorLine(sLo - 0.25, lEnd + 0.15, sHi + 0.25, lEnd + 0.15, d);
                addWall(sLo - 0.25, lStart - 0.15, sLo - 0.25, lEnd + 0.15, d, 0.08, 0.88);
                addWall(sHi + 0.25, lStart - 0.15, sHi + 0.25, lEnd + 0.15, d, 0.08, 0.88);
              } else if (selLoc.type === 'athletics') {
                // Full 4.5 m unobstructed arena / court floor
                addFloorLine(sLo - 0.38, lStart - 0.32, sHi + 0.38, lStart - 0.32, d);
                addFloorLine(sLo - 0.38, lEnd + 0.32, sHi + 0.38, lEnd + 0.32, d);
                addFloorLine(sLo - 0.38, lStart - 0.32, sLo - 0.38, lEnd + 0.32, d);
                addFloorLine(sHi + 0.38, lStart - 0.32, sHi + 0.38, lEnd + 0.32, d);
                addFloorLine(midSec, lStart - 0.32, midSec, lEnd + 0.32, d);
              } else if (selLoc.type === 'education') {
                // 2 stacked classroom/seminar tiers per deck (curved concourse)
                for (const [hB, hT, hC] of subLevels) {
                  if (sSpan > 1) {
                    addIntArcTube(sLo - 0.35, sHi + 0.35, midLane, d, hC, 0.1, corridorMat);
                  }
                  for (let i = 0; i < secs.length; i += 2) {
                    const s = secs[i];
                    addWall(s, lStart - 0.4, s, midLane - 0.16, d, hB, hT);
                    addWall(s, midLane + 0.16, s, lEnd + 0.4, d, hB, hT);
                  }
                }
              } else if (selLoc.type === 'industrial' || selLoc.type === 'utility') {
                // Full 4.5 m plant machinery / life-support tank modules
                const plantMat = new THREE.MeshStandardMaterial({
                  color: isDark ? 0x64748b : 0x475569,
                  transparent: true,
                  opacity: 0.72,
                  roughness: 0.5,
                });
                for (const s of secs) {
                  for (const ln of lanes) {
                    const li = laneIndex(ln);
                    addIntTube(
                      toRingIntPos(s, li, d, 0.15),
                      toRingIntPos(s, li, d, 0.85),
                      0.26,
                      plantMat
                    );
                  }
                }
              } else if (isAtrium && d === Math.max(...decks)) {
                for (const s of secs) {
                  partitionPts.push(
                    toRingIntPos(s, lStart - 0.42, d, 0.94),
                    toRingIntPos(s, lEnd + 0.42, d, 0.94)
                  );
                }
              }
            }

            if (partitionPts.length > 0) {
              const partGeo = new THREE.BufferGeometry().setFromPoints(partitionPts);
              const partLines = new THREE.LineSegments(
                partGeo,
                new THREE.LineBasicMaterial({
                  color: isDark ? 0xe2e8f0 : 0x1e293b,
                  transparent: true,
                  opacity: isDark ? 0.5 : 0.42,
                })
              );
              partLines.renderOrder = 2;
              group.add(partLines);
            }

            // 3. Internal spine corridors linking the central core seamlessly into each exterior connector
            const selConns = connections.filter(
              (c) => c.fromId === selLoc.id || c.toId === selLoc.id
            );
            const seenEntries = new Set<string>();
            for (const c of selConns) {
              if (!decks.includes(c.deck)) continue;
              const isFrom = c.fromId === selLoc.id;
              const entryPt = isFrom ? c.path[0] : c.path[c.path.length - 1];
              const nextPt = isFrom ? c.path[1] : c.path[c.path.length - 2];
              if (!entryPt) continue;
              const key = `${c.deck}:${entryPt.sector}:${entryPt.laneIdx}:${nextPt?.sector ?? ''}:${nextPt?.laneIdx ?? ''}`;
              if (seenEntries.has(key)) continue;
              seenEntries.add(key);

              // Flat floor-level internal hallways connecting core seamlessly to exterior doorway/alley
              addIntLanePath(midSec, midLane, entryPt.laneIdx, c.deck, 0.08, 0.08, corridorMat);
              addIntArcTube(midSec, entryPt.sector, entryPt.laneIdx, c.deck, 0.08, 0.11, corridorMat);

              if (nextPt) {
                if (c.kind === 'direct') {
                  if (entryPt.laneIdx === nextPt.laneIdx && entryPt.sector !== nextPt.sector) {
                    let delta = nextPt.sector - entryPt.sector;
                    if (delta > SECTORS_COUNT / 2) delta -= SECTORS_COUNT;
                    if (delta < -SECTORS_COUNT / 2) delta += SECTORS_COUNT;
                    const sWall = entryPt.sector + delta * 0.5;
                    addIntArcTube(entryPt.sector, sWall, entryPt.laneIdx, c.deck, 0.08, 0.11, corridorMat);
                  } else {
                    addIntLanePath(
                      entryPt.sector,
                      entryPt.laneIdx,
                      (entryPt.laneIdx + nextPt.laneIdx) / 2,
                      c.deck,
                      0.08,
                      0.08,
                      corridorMat
                    );
                  }
                }
              }
            }
          }
        }
      }

      // Glowing 3D POI marker nodes positioned directly inside their (sector, lane, deck) cell
      const ringMarkers = locations.filter(
        (l) => l.zone === 'ring' && (l.layer === 'marker' || l.type === 'marker')
      );
      for (const m of ringMarkers) {
        if (m.sectorStart == null) continue;
        const lIdx = laneIndex(m.laneStart);
        if (lIdx < 0) continue;
        const deck: Deck = m.deckStart ?? 1;
        if (activeDeck !== 'all' && deck !== activeDeck) continue;
        const rMid =
          RING_R_OUTER - (deck - 1) * (DECK_THICK + explodeStep) - DECK_THICK / 2 + sectorExplodeR;
        const midAngle = Math.PI / 2 - (m.sectorStart - 0.5) * sectorRad;
        const yLane = RING_WIDTH / 2 - (lIdx + 0.5) * LANE_W + (2.5 - lIdx) * laneExplodeStep;
        const mx = Math.cos(midAngle) * rMid;
        const mz = -Math.sin(midAngle) * rMid;

        const style = LOCATION_TYPE_STYLES[m.type];
        const isSel = m.id === selectedLocationId;
        addGlowingNode(
          group,
          clickableMeshesRef.current,
          glowTex,
          new THREE.Vector3(mx, yLane, mz),
          isSel ? 0.48 : 0.38,
          style.color3d,
          isSel ? highlightColor : style.color3d,
          isSel,
          { locationId: m.id, sector: m.sectorStart, isMarker: true }
        );
        const shortLabel = getShortLabel(m, 13);
        nextAnchors.push({
          id: m.id,
          shortLabel,
          fullName: m.name,
          coords: formatCoordSummary(m),
          color: style.fill,
          sector: m.sectorStart,
          isMarker: true,
          pillW: Math.max(36, shortLabel.length * 6.0 + 14),
          localPos: new THREE.Vector3(mx, yLane, mz),
        });
      }
      // Create InstancedMeshes for animated pedestrians, articulated trams & spoke elevator cars (Full Ring)
      {
        const pedGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.19, 6);
        const pedMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const pedMesh = new THREE.InstancedMesh(pedGeo, pedMat, Math.max(1, sim.pedestrians.length));
        const extColor = new THREE.Color(isDark ? 0xfbbf24 : 0xd97706);
        const intColor = new THREE.Color(isDark ? 0x38bdf8 : 0x0284c7);
        for (let i = 0; i < sim.pedestrians.length; i++) {
          pedMesh.setColorAt(i, sim.pedestrians[i].isInterior ? intColor : extColor);
        }
        if (pedMesh.instanceColor) pedMesh.instanceColor.needsUpdate = true;
        pedMesh.renderOrder = 3;
        pedMesh.frustumCulled = false;
        group.add(pedMesh);

        const tramGeo = new THREE.BoxGeometry(0.24, 0.62, 0.22);
        const tramMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.35,
        });
        const tramMesh = new THREE.InstancedMesh(tramGeo, tramMat, sim.trams.length * 2);
        {
          let tci = 0;
          const cPass = new THREE.Color(0xef4444);
          const cCargo = new THREE.Color(0xf97316);
          const cSec = new THREE.Color(0x0ea5e9);
          for (const tram of sim.trams) {
            const col = tram.kind === 'secondary' ? cSec : tram.kind === 'cargo' ? cCargo : cPass;
            tramMesh.setColorAt(tci++, col);
            tramMesh.setColorAt(tci++, col);
          }
          if (tramMesh.instanceColor) tramMesh.instanceColor.needsUpdate = true;
        }
        tramMesh.renderOrder = 3;
        tramMesh.frustumCulled = false;
        group.add(tramMesh);

        const elevGeo = new THREE.BoxGeometry(0.26, 0.52, 0.26);
        const elevMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0284c7,
          emissiveIntensity: 0.45,
          roughness: 0.3,
        });
        const elevMesh = new THREE.InstancedMesh(elevGeo, elevMat, sim.spokeElevators.length);
        elevMesh.renderOrder = 3;
        elevMesh.frustumCulled = false;
        group.add(elevMesh);

        simMeshesRef.current = { pedMesh, tramMesh, elevMesh };
      }
    } else {
      // Keep the unrolled sector cutaway slab horizontal
      group.rotation.set(0, 0, 0);

      // SECTOR CUTAWAY / SLAB VIEW: 13 sectors centered on pinnedSector (-6..+6)
      const windowSectors: number[] = [];
      for (let offset = -6; offset <= 6; offset++) {
        const s = ((pinnedSector - 1 + offset + SECTORS_COUNT) % SECTORS_COUNT) + 1;
        windowSectors.push(s);
      }
      windowSectorsRef.current = windowSectors;

      const secW = 2.6;
      const laneD = 1.6;
      const deckH = 1.15;
      const explodeY = explodeDecks * 2.4;
      const laneExplodeZ = explodeLanes * 1.15;
      const sectorExplodeX = explodeSectors * 1.8;

      const totalX = windowSectors.length * (secW + sectorExplodeX);
      const totalZ = LANES.length * (laneD + laneExplodeZ);

      // Cutaway orientation markers (STELLAR / BOOM + center sector)
      nextRimMarkers.push(
        {
          id: 'cut-stellar',
          text: 'STELLAR (A)',
          kind: 'side',
          localPos: new THREE.Vector3(0, 0.3, -totalZ / 2 - 1.2),
        },
        {
          id: 'cut-boom',
          text: 'BOOM (F)',
          kind: 'side',
          localPos: new THREE.Vector3(0, 0.3, totalZ / 2 + 1.2),
        }
      );

      // Base deck floor plates: ONLY outermost Deck 1 outer hull writes to depth (opaque ground);
      // inner decks (D2-D4) are non-occluding glass reference planes so selected buildings' walls & interiors stay visible
      for (const deck of DECKS) {
        const y = (deck - 1) * (deckH + explodeY);
        const isOuterHull = deck === 1;
        const plateGeo = new THREE.BoxGeometry(totalX, isOuterHull ? 0.1 : 0.04, totalZ);
        const plate = new THREE.Mesh(
          plateGeo,
          new THREE.MeshStandardMaterial({
            color: hullColor,
            transparent: true,
            opacity: isOuterHull ? 0.88 : explodeDecks > 0.02 ? 0.14 : 0.06,
            depthWrite: isOuterHull,
          })
        );
        plate.position.set(0, y - (isOuterHull ? 0.05 : 0.02), 0);
        plate.renderOrder = 0;
        group.add(plate);

        const gridWire = new THREE.LineSegments(
          new THREE.EdgesGeometry(plateGeo),
          new THREE.LineBasicMaterial({
            color: frameColor,
            transparent: true,
            opacity: isOuterHull ? 0.5 : 0.22,
            depthWrite: false,
          })
        );
        gridWire.position.copy(plate.position);
        gridWire.renderOrder = 0;
        group.add(gridWire);
      }

      // Highlight active center sector column (dimmed when a building is selected, matching Full Ring)
      {
        const totalY = 4 * deckH + 3 * explodeY;
        const hlGeo = new THREE.BoxGeometry(secW, totalY + 0.3, totalZ + 0.2);
        const hlWire = new THREE.LineSegments(
          new THREE.EdgesGeometry(hlGeo),
          new THREE.LineBasicMaterial({
            color: highlightColor,
            transparent: true,
            opacity: selectedLocationId ? 0.26 : 0.85,
          })
        );
        hlWire.position.set(0, totalY / 2, 0);
        group.add(hlWire);
      }

      // Render locations inside the 13-sector cutaway window
      const ringLocs = locations.filter(
        (l) =>
          l.zone === 'ring' &&
          l.layer !== 'marker' &&
          l.type !== 'marker' &&
          (showArteries || l.layer !== 'artery')
      );

      for (const loc of ringLocs) {
        const locSecs = new Set(expandSectors(loc.sectorStart, loc.sectorEnd));
        const lanes = expandLanes(loc.laneStart, loc.laneEnd);
        const decks = expandDecks(loc.deckStart, loc.deckEnd);
        if (lanes.length === 0 || decks.length === 0) continue;

        const style = LOCATION_TYPE_STYLES[loc.type];
        const isSel = loc.id === selectedLocationId;
        const isArtery = loc.layer === 'artery';
        const isTransverse = isTransverseArtery(loc);
        const isAtrium = isOpenSpace(loc);
        const matchesFilter = !typeFilter || isArtery || loc.type === typeFilter || isSel;
        const isOnActiveDeck = locationCoversDeck(loc, activeDeck) && matchesFilter;

        const lStartIdx = laneIndex(lanes[0]);
        const lEndIdx = laneIndex(lanes[lanes.length - 1]);

        const mat = getBlockMat(style.color3d, isSel, isOnActiveDeck, isAtrium, isArtery, true);

        const deckGroups: Array<[Deck, Deck]> =
          explodeDecks > 0.02
            ? decks.map((d) => [d, d])
            : [[Math.min(...decks) as Deck, Math.max(...decks) as Deck]];

        const laneGroups: Array<[number, number]> =
          explodeLanes > 0.02
            ? lanes.map((l) => [laneIndex(l), laneIndex(l)])
            : [[lStartIdx, lEndIdx]];

        const secPitch = secW + sectorExplodeX;
        const lanePitch = laneD + laneExplodeZ;

        windowSectors.forEach((sec, wIdx) => {
          if (!locSecs.has(sec)) return;
          const xCenter = -totalX / 2 + (wIdx + 0.5) * secPitch;

          for (const [lgLo, lgHi] of laneGroups) {
            const zSpan =
              (lgHi - lgLo + 1) * laneD +
              (lgHi - lgLo) * laneExplodeZ -
              (isArtery && !isTransverse ? 0.65 : 0.12);
            const zCenter = -totalZ / 2 + ((lgLo + lgHi + 1) / 2) * lanePitch;
            const xWidth = isTransverse ? secW * 0.34 : secW - 0.08;

            for (const [dLo, dHi] of deckGroups) {
              const yBot = (dLo - 1) * (deckH + explodeY) + 0.04;
              const yTop = isArtery
                ? yBot + 0.09
                : dHi * deckH + (dHi - 1) * explodeY - 0.05;
              const h = Math.max(0.08, yTop - yBot);
              const tunnelH = dHi * deckH + (dHi - 1) * explodeY - yBot - 0.06;

              const boxGeo = new THREE.BoxGeometry(xWidth, h, Math.max(0.25, zSpan));
              const boxPos = new THREE.Vector3(xCenter, yBot + h / 2, zCenter);

              if (isArtery) {
                const mesh = new THREE.Mesh(boxGeo, mat);
                mesh.position.copy(boxPos);
                mesh.renderOrder = 1;
                mesh.userData = { locationId: loc.id, sector: sec };
                group.add(mesh);
                if (isOnActiveDeck && editArteries) {
                  clickableMeshesRef.current.push(mesh);
                }
                const { mode: pMode } = getArteryPassageMode(locations, sec, lanes[0], dLo);
                if (pMode === 'tunnel') {
                  const casingGeo = new THREE.BoxGeometry(
                    secW - 0.04,
                    Math.max(0.4, tunnelH),
                    Math.max(0.35, zSpan + 0.16)
                  );
                  const casing = new THREE.LineSegments(
                    new THREE.EdgesGeometry(casingGeo),
                    tunnelCasingMat
                  );
                  casing.position.set(xCenter, yBot + Math.max(0.4, tunnelH) / 2, zCenter);
                  casing.renderOrder = 4;
                  group.add(casing);
                } else if (isSel) {
                  const edges = new THREE.LineSegments(
                    new THREE.EdgesGeometry(boxGeo),
                    edgeFrontSelected
                  );
                  edges.position.copy(boxPos);
                  edges.renderOrder = 5;
                  group.add(edges);
                }
              } else {
                addDepthCuedBuilding(
                  boxGeo,
                  mat,
                  boxPos,
                  isSel,
                  isOnActiveDeck,
                  { locationId: loc.id, sector: sec },
                  isOnActiveDeck,
                  15
                );
              }
            }
          }
        });

        // Record a single 3D balloon anchor if this structure appears in the cutaway window on activeDeck
        if (!isArtery && isOnActiveDeck) {
          const visibleWinIndices = windowSectors
            .map((s, idx) => (locSecs.has(s) ? idx : -1))
            .filter((idx) => idx >= 0);
          if (visibleWinIndices.length > 0) {
            const midIdx = visibleWinIndices[Math.floor(visibleWinIndices.length / 2)];
            const xCenter = -totalX / 2 + (midIdx + 0.5) * secPitch;
            const zCenter = -totalZ / 2 + ((lStartIdx + lEndIdx + 1) / 2) * lanePitch;
            const dLo = Math.min(...decks);
            const dHi = Math.max(...decks);
            const yMid = (((dLo - 1) * (deckH + explodeY)) + (dHi * deckH + (dHi - 1) * explodeY)) / 2;
            const shortLabel = getShortLabel(loc, 13);
            nextAnchors.push({
              id: loc.id,
              shortLabel,
              fullName: loc.name,
              coords: formatCoordSummary(loc),
              color: style.stroke,
              sector: windowSectors[midIdx],
              isMarker: false,
              pillW: Math.max(36, shortLabel.length * 6.0 + 14),
              localPos: new THREE.Vector3(xCenter, yMid, zCenter),
            });
          }
        }
      }

      // Auto-planned 3D walking flat floor paths, doorway portals & glass lift shafts (Cutaway)
      if (showConnections) {
        const pathMatDefault = new THREE.MeshStandardMaterial({
          color: 0x14b8a6,
          transparent: true,
          opacity: 0.55,
          roughness: 0.5,
          depthWrite: false,
        });
        const portalMatDefault = new THREE.MeshStandardMaterial({
          color: 0x14b8a6,
          transparent: true,
          opacity: 0.58,
          roughness: 0.45,
          depthWrite: false,
        });
        const pathMatHighlight = new THREE.MeshStandardMaterial({
          color: highlightColor,
          emissive: highlightColor,
          emissiveIntensity: 0.35,
          roughness: 0.35,
        });
        const liftGlassMat = new THREE.MeshStandardMaterial({
          color: isDark ? 0x38bdf8 : 0x0284c7,
          transparent: true,
          opacity: 0.32,
          roughness: 0.2,
          depthWrite: false,
        });
        const liftFrameMat = new THREE.LineBasicMaterial({
          color: isDark ? 0x7dd3fc : 0x0369a1,
          transparent: true,
          opacity: 0.75,
        });
        const secPitch = secW + sectorExplodeX;
        const lanePitch = laneD + laneExplodeZ;

        const toCutFloor = (sector: number, laneIdx: number, deck: Deck): THREE.Vector3 | null => {
          const wIdx = windowSectors.indexOf(sector);
          if (wIdx < 0) return null;
          return new THREE.Vector3(
            -totalX / 2 + (wIdx + 0.5) * secPitch,
            (deck - 1) * (deckH + explodeY) + 0.06,
            -totalZ / 2 + (laneIdx + 0.5) * lanePitch
          );
        };

        const addFloorRibbon = (
          p1: THREE.Vector3 | null,
          p2: THREE.Vector3 | null,
          width: number,
          mat: THREE.Material
        ) => {
          if (!p1 || !p2) return;
          const dx = p2.x - p1.x;
          const dz = p2.z - p1.z;
          const len = Math.hypot(dx, dz);
          if (len < 0.05 || len > secPitch * 2.5) return;
          const geo = new THREE.BoxGeometry(
            Math.abs(dx) >= Math.abs(dz) ? len + width * 0.4 : width,
            0.04,
            Math.abs(dz) > Math.abs(dx) ? len + width * 0.4 : width
          );
          const m = new THREE.Mesh(geo, mat);
          m.position.set((p1.x + p2.x) / 2, p1.y, (p1.z + p2.z) / 2);
          m.renderOrder = 2;
          group.add(m);
        };

        for (const conn of connections) {
          if (activeDeck !== 'all') {
            if (conn.kind === 'vertical_lift' && conn.deckTo != null) {
              if (
                activeDeck < Math.min(conn.deck, conn.deckTo) ||
                activeDeck > Math.max(conn.deck, conn.deckTo)
              ) {
                continue;
              }
            } else if (conn.deck !== activeDeck && conn.deckTo !== activeDeck) {
              continue;
            }
          }
          const isRelated =
            selectedLocationId != null &&
            (conn.fromId === selectedLocationId || conn.toId === selectedLocationId);
          const mat = isRelated ? pathMatHighlight : pathMatDefault;

          if (conn.kind === 'vertical_lift' && conn.deckTo != null) {
            const pt = conn.path[0];
            const p1 = toCutFloor(pt.sector, pt.laneIdx, conn.deck);
            const p2 = toCutFloor(pt.sector, pt.laneIdx, conn.deckTo);
            if (p1 && p2) {
              const h = Math.abs(p2.y - p1.y);
              if (h > 0.05) {
                const w = isRelated ? 0.3 : 0.22;
                const sGeo = new THREE.BoxGeometry(w, h, w);
                const sMesh = new THREE.Mesh(sGeo, isRelated ? pathMatHighlight : liftGlassMat);
                sMesh.position.set(p1.x, (p1.y + p2.y) / 2, p1.z);
                sMesh.renderOrder = 2;
                group.add(sMesh);
                const sEdges = new THREE.LineSegments(new THREE.EdgesGeometry(sGeo), liftFrameMat);
                sEdges.position.copy(sMesh.position);
                sEdges.renderOrder = 2;
                group.add(sEdges);
              }
            }
          } else if (conn.kind === 'alley') {
            for (let i = 0; i < conn.path.length - 1; i++) {
              addFloorRibbon(
                toCutFloor(conn.path[i].sector, conn.path[i].laneIdx, conn.deck),
                toCutFloor(conn.path[i + 1].sector, conn.path[i + 1].laneIdx, conn.deck),
                isRelated ? 0.32 : 0.22,
                mat
              );
            }
          } else if (conn.kind === 'direct' && conn.path.length === 2) {
            const p1 = toCutFloor(conn.path[0].sector, conn.path[0].laneIdx, conn.deck);
            const p2 = toCutFloor(conn.path[1].sector, conn.path[1].laneIdx, conn.deck);
            if (p1 && p2) {
              const dx = p2.x - p1.x;
              const dz = p2.z - p1.z;
              const dist = Math.hypot(dx, dz);
              if (dist > 0.05 && dist <= secPitch * 2.5) {
                const mid = p1.clone().add(p2).multiplyScalar(0.5);
                if (!isRelated) {
                  // Floor-standing rectangular doorway portal flush on the shared wall
                  const alongX = Math.abs(dx) >= Math.abs(dz);
                  const portalGeo = new THREE.BoxGeometry(
                    alongX ? 0.04 : 0.26,
                    0.32,
                    alongX ? 0.26 : 0.04
                  );
                  const portal = new THREE.Mesh(portalGeo, portalMatDefault);
                  portal.position.set(mid.x, mid.y + 0.14, mid.z);
                  portal.renderOrder = 2;
                  group.add(portal);
                } else {
                  addFloorRibbon(p1.clone().lerp(mid, 0.55), p2.clone().lerp(mid, 0.55), 0.3, mat);
                }
              }
            }
          }
        }
      }

      // Always-visible atrium / open-area perimeter balcony walkways in Cutaway mode (even when unselected)
      {
        const atriums = locations.filter(
          (l) =>
            l.zone === 'ring' &&
            (l.layer === 'atrium' || l.type === 'open_area') &&
            l.id !== selectedLocationId &&
            locationCoversDeck(l, activeDeck)
        );
        const balcMat = new THREE.MeshStandardMaterial({
          color: isDark ? 0x34d399 : 0x059669,
          transparent: true,
          opacity: isDark ? 0.34 : 0.28,
          depthWrite: false,
          roughness: 0.65,
        });
        const atrWalkMat = new THREE.MeshStandardMaterial({
          color: 0x10b981,
          transparent: true,
          opacity: 0.52,
          roughness: 0.45,
          depthWrite: false,
        });
        const secPitch = secW + sectorExplodeX;
        const lanePitch = laneD + laneExplodeZ;

        for (const atr of atriums) {
          const locSecs = new Set(expandSectors(atr.sectorStart, atr.sectorEnd));
          const visIndices = windowSectors
            .map((s, idx) => (locSecs.has(s) ? idx : -1))
            .filter((idx) => idx >= 0);
          const lanes = expandLanes(atr.laneStart, atr.laneEnd);
          const decks = expandDecks(atr.deckStart, atr.deckEnd);
          if (visIndices.length === 0 || lanes.length === 0 || decks.length === 0) continue;

          const lStart = laneIndex(lanes[0]);
          const lEnd = laneIndex(lanes[lanes.length - 1]);
          const midIdx = visIndices[Math.floor(visIndices.length / 2)];
          const midLane = (lStart + lEnd) / 2;
          const xMin = -totalX / 2 + visIndices[0] * secPitch + 0.08;
          const xMax = -totalX / 2 + (visIndices[visIndices.length - 1] + 1) * secPitch - 0.08;
          const zMin = -totalZ / 2 + lStart * lanePitch + 0.1;
          const zMax = -totalZ / 2 + (lEnd + 1) * lanePitch - 0.1;
          const spanX = Math.max(0.2, xMax - xMin);

          for (let di = 1; di < decks.length; di++) {
            const d = decks[di];
            if (activeDeck !== 'all' && d !== activeDeck) continue;
            const yFloor = (d - 1) * (deckH + explodeY) + 0.04;
            for (const bz of [zMin + 0.18, zMax - 0.18]) {
              const bGeo = new THREE.BoxGeometry(spanX, 0.06, 0.28);
              const bMesh = new THREE.Mesh(bGeo, balcMat);
              bMesh.position.set((xMin + xMax) / 2, yFloor, bz);
              bMesh.renderOrder = 2;
              group.add(bMesh);
            }
          }

          if (showConnections) {
            const addCutAtrRibbon = (p1: THREE.Vector3, p2: THREE.Vector3, width: number) => {
              const dx = p2.x - p1.x;
              const dz = p2.z - p1.z;
              const len = Math.hypot(dx, dz);
              if (len < 0.05) return;
              const geo = new THREE.BoxGeometry(
                Math.abs(dx) >= Math.abs(dz) ? len + width * 0.4 : width,
                0.04,
                Math.abs(dz) > Math.abs(dx) ? len + width * 0.4 : width
              );
              const m = new THREE.Mesh(geo, atrWalkMat);
              m.position.set((p1.x + p2.x) / 2, p1.y, (p1.z + p2.z) / 2);
              m.renderOrder = 2;
              group.add(m);
            };
            const toCutAtrPos = (wIdx: number, laneFloat: number, deck: Deck) =>
              new THREE.Vector3(
                -totalX / 2 + (wIdx + 0.5) * secPitch,
                (deck - 1) * (deckH + explodeY) + 0.06,
                -totalZ / 2 + (laneFloat + 0.5) * lanePitch
              );

            const atrConns = connections.filter((c) => c.fromId === atr.id || c.toId === atr.id);
            const seenAtr = new Set<string>();
            for (const c of atrConns) {
              if (activeDeck !== 'all' && c.deck !== activeDeck) continue;
              if (!decks.includes(c.deck)) continue;
              const isFrom = c.fromId === atr.id;
              const entryPt = isFrom ? c.path[0] : c.path[c.path.length - 1];
              const nextPt = isFrom ? c.path[1] : c.path[c.path.length - 2];
              if (!entryPt) continue;
              const eIdx = windowSectors.indexOf(entryPt.sector);
              if (eIdx < 0) continue;
              const key = `${c.deck}:${eIdx}:${entryPt.laneIdx}:${nextPt?.sector ?? ''}:${nextPt?.laneIdx ?? ''}`;
              if (seenAtr.has(key)) continue;
              seenAtr.add(key);

              const hubPos = toCutAtrPos(midIdx, midLane, c.deck);
              const cornerPos = toCutAtrPos(midIdx, entryPt.laneIdx, c.deck);
              const entPos = toCutAtrPos(eIdx, entryPt.laneIdx, c.deck);
              addCutAtrRibbon(hubPos, cornerPos, 0.22);
              addCutAtrRibbon(cornerPos, entPos, 0.22);
              if (nextPt && c.kind === 'direct') {
                const nIdx = windowSectors.indexOf(nextPt.sector);
                if (nIdx >= 0) {
                  const extPos = toCutAtrPos(nIdx, nextPt.laneIdx, c.deck);
                  addCutAtrRibbon(entPos, entPos.clone().add(extPos).multiplyScalar(0.5), 0.22);
                }
              }
            }
          }
        }
      }

      // Selected building interior architecture (Cutaway mode)
      if (selectedLocationId) {
        const selLoc = locations.find(
          (l) =>
            l.id === selectedLocationId &&
            l.zone === 'ring' &&
            l.layer !== 'artery' &&
            l.layer !== 'marker' &&
            l.type !== 'marker'
        );
        if (selLoc) {
          const locSecs = new Set(expandSectors(selLoc.sectorStart, selLoc.sectorEnd));
          const visIndices = windowSectors
            .map((s, idx) => (locSecs.has(s) ? idx : -1))
            .filter((idx) => idx >= 0);
          const lanes = expandLanes(selLoc.laneStart, selLoc.laneEnd);
          const decks = expandDecks(selLoc.deckStart, selLoc.deckEnd);

          if (visIndices.length > 0 && lanes.length > 0 && decks.length > 0) {
            const isAtrium = selLoc.layer === 'atrium' || selLoc.type === 'open_area';
            const dualSubFloors =
              selLoc.type === 'building' ||
              selLoc.type === 'residential' ||
              selLoc.type === 'hospitality' ||
              selLoc.type === 'commercial' ||
              selLoc.type === 'security' ||
              selLoc.type === 'education';
            const lStart = laneIndex(lanes[0]);
            const lEnd = laneIndex(lanes[lanes.length - 1]);
            const secPitch = secW + sectorExplodeX;
            const lanePitch = laneD + laneExplodeZ;
            const midIdx = visIndices[Math.floor(visIndices.length / 2)];
            const midLane = (lStart + lEnd) / 2;

            const toCutIntPos = (wIdx: number, laneFloat: number, deck: Deck, frac = 0.06) =>
              new THREE.Vector3(
                -totalX / 2 + (wIdx + 0.5) * secPitch,
                (deck - 1) * (deckH + explodeY) + deckH * frac,
                -totalZ / 2 + (laneFloat + 0.5) * lanePitch
              );

            const floorMat = new THREE.MeshStandardMaterial({
              color: isDark ? 0x94a3b8 : 0x334155,
              transparent: true,
              opacity: isDark ? 0.28 : 0.22,
              depthWrite: false,
              roughness: 0.7,
            });
            const floorEdgeMat = new THREE.LineBasicMaterial({
              color: highlightColor,
              transparent: true,
              opacity: 0.55,
            });
            const coreMat = new THREE.MeshStandardMaterial({
              color: 0x38bdf8,
              emissive: 0x0284c7,
              emissiveIntensity: 0.25,
              transparent: true,
              opacity: 0.45,
              roughness: 0.25,
              depthWrite: false,
            });
            const coreEdgeMat = new THREE.LineBasicMaterial({
              color: 0x0284c7,
              transparent: true,
              opacity: 0.85,
            });
            const corridorMat = new THREE.MeshStandardMaterial({
              color: 0x38bdf8,
              emissive: 0x0284c7,
              emissiveIntensity: 0.25,
              transparent: true,
              opacity: 0.72,
              roughness: 0.4,
              depthWrite: false,
            });

            const addCutFlatPath = (p1: THREE.Vector3, p2: THREE.Vector3, width: number, mat: THREE.Material) => {
              const dx = p2.x - p1.x;
              const dz = p2.z - p1.z;
              const len = Math.hypot(dx, dz);
              if (len < 0.05) return;
              const geo = new THREE.BoxGeometry(
                Math.abs(dx) >= Math.abs(dz) ? len + width * 0.4 : width,
                0.04,
                Math.abs(dz) > Math.abs(dx) ? len + width * 0.4 : width
              );
              const m = new THREE.Mesh(geo, mat);
              m.position.set((p1.x + p2.x) / 2, p1.y, (p1.z + p2.z) / 2);
              m.renderOrder = 2;
              group.add(m);
            };

            const addCutBoxPrism = (
              pBot: THREE.Vector3,
              pTop: THREE.Vector3,
              size: number,
              mat: THREE.Material,
              edgeMat?: THREE.LineBasicMaterial
            ) => {
              const h = Math.abs(pTop.y - pBot.y);
              if (h < 0.05) return;
              const geo = new THREE.BoxGeometry(size, h, size);
              const m = new THREE.Mesh(geo, mat);
              m.position.set(pBot.x, (pBot.y + pTop.y) / 2, pBot.z);
              m.renderOrder = 2;
              group.add(m);
              if (edgeMat) {
                const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
                edges.position.copy(m.position);
                edges.renderOrder = 2;
                group.add(edges);
              }
            };

            const xMin = -totalX / 2 + visIndices[0] * secPitch + 0.08;
            const xMax = -totalX / 2 + (visIndices[visIndices.length - 1] + 1) * secPitch - 0.08;
            const zMin = -totalZ / 2 + lStart * lanePitch + 0.1;
            const zMax = -totalZ / 2 + (lEnd + 1) * lanePitch - 0.1;
            const spanX = Math.max(0.2, xMax - xMin);
            const spanZ = Math.max(0.2, zMax - zMin);

            // 1. Internal structural deck slabs + mid-deck 2.25 m sub-floors
            const subFloorMat = new THREE.MeshStandardMaterial({
              color: isDark ? 0x94a3b8 : 0x475569,
              transparent: true,
              opacity: isDark ? 0.18 : 0.14,
              depthWrite: false,
              roughness: 0.75,
            });
            for (let di = 0; di < decks.length; di++) {
              const d = decks[di];
              if (di > 0) {
                const yFloor = (d - 1) * (deckH + explodeY) + 0.04;
                if (isAtrium) {
                  for (const bz of [zMin + 0.18, zMax - 0.18]) {
                    const bGeo = new THREE.BoxGeometry(spanX, 0.06, 0.28);
                    const bMesh = new THREE.Mesh(bGeo, floorMat);
                    bMesh.position.set((xMin + xMax) / 2, yFloor, bz);
                    bMesh.renderOrder = 2;
                    group.add(bMesh);
                  }
                } else {
                  const sGeo = new THREE.BoxGeometry(spanX, 0.06, spanZ);
                  const sMesh = new THREE.Mesh(sGeo, floorMat);
                  sMesh.position.set((xMin + xMax) / 2, yFloor, (zMin + zMax) / 2);
                  sMesh.renderOrder = 2;
                  group.add(sMesh);
                  const sEdges = new THREE.LineSegments(new THREE.EdgesGeometry(sGeo), floorEdgeMat);
                  sEdges.position.copy(sMesh.position);
                  sEdges.renderOrder = 2;
                  group.add(sEdges);
                }
              }

              if (dualSubFloors) {
                const ySub = (d - 1) * (deckH + explodeY) + deckH * 0.5;
                if (selLoc.type === 'commercial') {
                  const mezzD = Math.max(0.24, spanZ * 0.34);
                  for (const mz of [zMin + mezzD / 2, zMax - mezzD / 2]) {
                    const mGeo = new THREE.BoxGeometry(spanX, 0.04, mezzD);
                    const mMesh = new THREE.Mesh(mGeo, subFloorMat);
                    mMesh.position.set((xMin + xMax) / 2, ySub, mz);
                    mMesh.renderOrder = 2;
                    group.add(mMesh);
                  }
                } else {
                  const subGeo = new THREE.BoxGeometry(spanX, 0.04, spanZ);
                  const subMesh = new THREE.Mesh(subGeo, subFloorMat);
                  subMesh.position.set((xMin + xMax) / 2, ySub, (zMin + zMax) / 2);
                  subMesh.renderOrder = 2;
                  group.add(subMesh);
                }
              }
            }

            // 2. Central rectangular glass-framed vertical lift core
            if ((decks.length >= 2 || dualSubFloors) && !isAtrium) {
              const dLo = Math.min(...decks) as Deck;
              const dHi = Math.max(...decks) as Deck;
              const coreSize =
                selLoc.type === 'medical' || selLoc.type === 'emergency'
                  ? 0.44
                  : selLoc.type === 'building'
                    ? 0.36
                    : 0.3;
              addCutBoxPrism(
                toCutIntPos(midIdx, midLane, dLo, 0.06),
                toCutIntPos(midIdx, midLane, dHi, 0.92),
                coreSize,
                coreMat,
                coreEdgeMat
              );
            }

            // 2b. Type-specific plausible interior layout in Cutaway mode (2 sub-floors where applicable)
            const cutPartPts: THREE.Vector3[] = [];
            const addCutWall = (
              wA: number,
              lA: number,
              wB: number,
              lB: number,
              d: Deck,
              hBot = 0.08,
              hTop = 0.86
            ) => {
              const p0 = toCutIntPos(wA, lA, d, hBot);
              const p1 = toCutIntPos(wB, lB, d, hBot);
              const p2 = toCutIntPos(wB, lB, d, hTop);
              const p3 = toCutIntPos(wA, lA, d, hTop);
              cutPartPts.push(p0, p1, p1, p2, p2, p3, p3, p0);
            };
            const addCutFloorLine = (wA: number, lA: number, wB: number, lB: number, d: Deck) => {
              cutPartPts.push(toCutIntPos(wA, lA, d, 0.12), toCutIntPos(wB, lB, d, 0.12));
            };
            const wFirst = visIndices[0];
            const wLast = visIndices[visIndices.length - 1];

            for (const d of decks) {
              const subLevels: Array<[number, number, number]> = dualSubFloors
                ? [
                    [0.06, 0.45, 0.07],
                    [0.54, 0.92, 0.54],
                  ]
                : [[0.08, 0.88, 0.07]];

              if (selLoc.type === 'commercial') {
                for (const [hB, hT, hC] of subLevels) {
                  if (visIndices.length > 1) {
                    addCutFlatPath(
                      toCutIntPos(wFirst - 0.35, midLane, d, hC),
                      toCutIntPos(wLast + 0.35, midLane, d, hC),
                      hB < 0.5 ? 0.28 : 0.2,
                      corridorMat
                    );
                  }
                  for (const wi of visIndices) {
                    if (hB < 0.5) {
                      addCutFlatPath(
                        toCutIntPos(wi, lStart - 0.35, d, hC),
                        toCutIntPos(wi, lEnd + 0.35, d, hC),
                        0.2,
                        corridorMat
                      );
                    }
                    for (const sub of [-0.32, 0.32]) {
                      addCutWall(wi + sub, lStart - 0.4, wi + sub, midLane - 0.14, d, hB, hT);
                      addCutWall(wi + sub, midLane + 0.14, wi + sub, lEnd + 0.4, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'building') {
                for (const [hB, hT, hC] of subLevels) {
                  if (visIndices.length > 1) {
                    addCutFlatPath(
                      toCutIntPos(wFirst - 0.3, midLane, d, hC),
                      toCutIntPos(wLast + 0.3, midLane, d, hC),
                      0.18,
                      corridorMat
                    );
                  }
                  for (const wi of visIndices) {
                    for (const sub of [-0.42, 0, 0.42]) {
                      addCutWall(wi + sub, lStart - 0.42, wi + sub, midLane - 0.12, d, hB, hT);
                      addCutWall(wi + sub, midLane + 0.12, wi + sub, lEnd + 0.42, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'residential' || selLoc.type === 'hospitality') {
                const suiteStep = selLoc.type === 'hospitality' ? [-0.35, 0, 0.35] : [-0.25, 0.25];
                for (const [hB, hT, hC] of subLevels) {
                  if (visIndices.length > 1) {
                    addCutFlatPath(
                      toCutIntPos(wFirst - 0.3, midLane, d, hC),
                      toCutIntPos(wLast + 0.3, midLane, d, hC),
                      0.2,
                      corridorMat
                    );
                  }
                  for (const wi of visIndices) {
                    for (const sub of suiteStep) {
                      addCutWall(wi + sub, lStart - 0.42, wi + sub, midLane - 0.14, d, hB, hT);
                      addCutWall(wi + sub, midLane + 0.14, wi + sub, lEnd + 0.42, d, hB, hT);
                    }
                  }
                }
              } else if (selLoc.type === 'medical' || selLoc.type === 'education') {
                for (const [hB, hT, hC] of subLevels) {
                  if (visIndices.length > 1) {
                    addCutFlatPath(
                      toCutIntPos(wFirst - 0.35, midLane, d, hC),
                      toCutIntPos(wLast + 0.35, midLane, d, hC),
                      selLoc.type === 'medical' ? 0.32 : 0.24,
                      corridorMat
                    );
                  }
                  for (const wi of visIndices) {
                    addCutWall(wi - 0.4, lStart - 0.4, wi - 0.4, midLane - 0.16, d, hB, hT);
                    addCutWall(wi - 0.4, midLane + 0.16, wi - 0.4, lEnd + 0.4, d, hB, hT);
                  }
                }
              } else if (selLoc.type === 'athletics') {
                addCutFloorLine(wFirst - 0.38, lStart - 0.32, wLast + 0.38, lStart - 0.32, d);
                addCutFloorLine(wFirst - 0.38, lEnd + 0.32, wLast + 0.38, lEnd + 0.32, d);
                addCutFloorLine(midIdx, lStart - 0.32, midIdx, lEnd + 0.32, d);
              } else if (selLoc.type === 'industrial' || selLoc.type === 'utility') {
                const plantMat = new THREE.MeshStandardMaterial({
                  color: isDark ? 0x64748b : 0x475569,
                  transparent: true,
                  opacity: 0.72,
                  roughness: 0.5,
                });
                for (const wi of visIndices) {
                  for (const ln of lanes) {
                    addCutBoxPrism(
                      toCutIntPos(wi, laneIndex(ln), d, 0.12),
                      toCutIntPos(wi, laneIndex(ln), d, 0.85),
                      0.44,
                      plantMat
                    );
                  }
                }
              }
            }

            if (cutPartPts.length > 0) {
              const partGeo = new THREE.BufferGeometry().setFromPoints(cutPartPts);
              const partLines = new THREE.LineSegments(
                partGeo,
                new THREE.LineBasicMaterial({
                  color: isDark ? 0xe2e8f0 : 0x1e293b,
                  transparent: true,
                  opacity: isDark ? 0.5 : 0.42,
                })
              );
              partLines.renderOrder = 2;
              group.add(partLines);
            }

            // 3. Flat floor-level internal hallways linking the central core seamlessly into each exterior connector
            const selConns = connections.filter(
              (c) => c.fromId === selLoc.id || c.toId === selLoc.id
            );
            const seenEntries = new Set<string>();
            for (const c of selConns) {
              if (!decks.includes(c.deck)) continue;
              const isFrom = c.fromId === selLoc.id;
              const entryPt = isFrom ? c.path[0] : c.path[c.path.length - 1];
              const nextPt = isFrom ? c.path[1] : c.path[c.path.length - 2];
              if (!entryPt) continue;
              const eIdx = windowSectors.indexOf(entryPt.sector);
              if (eIdx < 0) continue;
              const key = `${c.deck}:${eIdx}:${entryPt.laneIdx}:${nextPt?.sector ?? ''}:${nextPt?.laneIdx ?? ''}`;
              if (seenEntries.has(key)) continue;
              seenEntries.add(key);

              const hubPos = toCutIntPos(midIdx, midLane, c.deck, 0.06);
              const cornerPos = toCutIntPos(midIdx, entryPt.laneIdx, c.deck, 0.06);
              const entPos = toCutIntPos(eIdx, entryPt.laneIdx, c.deck, 0.06);
              addCutFlatPath(hubPos, cornerPos, 0.24, corridorMat);
              addCutFlatPath(cornerPos, entPos, 0.24, corridorMat);

              if (nextPt && c.kind === 'direct') {
                const nIdx = windowSectors.indexOf(nextPt.sector);
                if (nIdx >= 0) {
                  const extPos = toCutIntPos(nIdx, nextPt.laneIdx, c.deck, 0.06);
                  const wallMid = entPos.clone().add(extPos).multiplyScalar(0.5);
                  addCutFlatPath(entPos, wallMid, 0.24, corridorMat);
                }
              }
            }
          }
        }
      }

      // Glowing 3D POI marker nodes positioned directly inside their cutaway cell
      const cutMarkers = locations.filter(
        (l) => l.zone === 'ring' && (l.layer === 'marker' || l.type === 'marker')
      );
      for (const m of cutMarkers) {
        if (m.sectorStart == null) continue;
        const wIdx = windowSectors.indexOf(m.sectorStart);
        if (wIdx < 0) continue;
        const lIdx = laneIndex(m.laneStart);
        if (lIdx < 0) continue;
        const deck: Deck = m.deckStart ?? 1;
        if (activeDeck !== 'all' && deck !== activeDeck) continue;

        const xCenter = -totalX / 2 + (wIdx + 0.5) * (secW + sectorExplodeX);
        const zCenter = -totalZ / 2 + (lIdx + 0.5) * (laneD + laneExplodeZ);
        const yCenter = (deck - 1) * (deckH + explodeY) + deckH / 2;

        const style = LOCATION_TYPE_STYLES[m.type];
        const isSel = m.id === selectedLocationId;
        addGlowingNode(
          group,
          clickableMeshesRef.current,
          glowTex,
          new THREE.Vector3(xCenter, yCenter, zCenter),
          isSel ? 0.42 : 0.32,
          style.color3d,
          isSel ? highlightColor : style.color3d,
          isSel,
          { locationId: m.id, sector: m.sectorStart, isMarker: true }
        );
        const shortLabel = getShortLabel(m, 13);
        nextAnchors.push({
          id: m.id,
          shortLabel,
          fullName: m.name,
          coords: formatCoordSummary(m),
          color: style.fill,
          sector: m.sectorStart,
          isMarker: true,
          pillW: Math.max(36, shortLabel.length * 6.0 + 14),
          localPos: new THREE.Vector3(xCenter, yCenter, zCenter),
        });
      }
      // Create InstancedMeshes for animated pedestrians & trams (Cutaway mode)
      {
        const pedGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.2, 6);
        const pedMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const pedMesh = new THREE.InstancedMesh(pedGeo, pedMat, Math.max(1, sim.pedestrians.length));
        const extColor = new THREE.Color(isDark ? 0xfbbf24 : 0xd97706);
        const intColor = new THREE.Color(isDark ? 0x38bdf8 : 0x0284c7);
        for (let i = 0; i < sim.pedestrians.length; i++) {
          pedMesh.setColorAt(i, sim.pedestrians[i].isInterior ? intColor : extColor);
        }
        if (pedMesh.instanceColor) pedMesh.instanceColor.needsUpdate = true;
        pedMesh.renderOrder = 3;
        pedMesh.frustumCulled = false;
        group.add(pedMesh);

        const tramGeo = new THREE.BoxGeometry(0.24, 0.65, 0.24);
        const tramMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.35,
        });
        const tramMesh = new THREE.InstancedMesh(tramGeo, tramMat, sim.trams.length * 2);
        {
          let tci = 0;
          const cPass = new THREE.Color(0xef4444);
          const cCargo = new THREE.Color(0xf97316);
          const cSec = new THREE.Color(0x0ea5e9);
          for (const tram of sim.trams) {
            const col = tram.kind === 'secondary' ? cSec : tram.kind === 'cargo' ? cCargo : cPass;
            tramMesh.setColorAt(tci++, col);
            tramMesh.setColorAt(tci++, col);
          }
          if (tramMesh.instanceColor) tramMesh.instanceColor.needsUpdate = true;
        }
        tramMesh.renderOrder = 3;
        tramMesh.frustumCulled = false;
        group.add(tramMesh);

        simMeshesRef.current = { pedMesh, tramMesh, elevMesh: null };
      }
    }

    labelAnchorsRef.current = nextAnchors;
    rimMarkersRef.current = nextRimMarkers;
    setOverlayItems(nextAnchors);
    setRimMarkers(nextRimMarkers);
    needsRenderRef.current = true;
    overlayDirtyRef.current = true;
  }, [
    locations,
    activeDeck,
    cutawaySectorKey,
    selectedLocationId,
    mode,
    explodeDecks,
    explodeLanes,
    explodeSectors,
    showArteries,
    editArteries,
    showConnections,
    connections,
    trafficSim.version,
    typeFilter,
    theme,
  ]);

  return (
    <div className="ortho3d-container">
      <div className="ortho3d-toolbar">
        <div className="segmented">
          <button
            type="button"
            className={mode === 'ring' ? 'active' : ''}
            onClick={() => setMode('ring')}
          >
            Full Ring
          </button>
          <button
            type="button"
            className={mode === 'cutaway' ? 'active' : ''}
            onClick={() => setMode('cutaway')}
          >
            Sector S{String(pinnedSector).padStart(2, '0')} Cutaway
          </button>
        </div>

        {mode === 'ring' && (
          <div className="ortho3d-focus-controls">
            <label className="explode-control" title="Spin wheel to bring any sector to the bottom floor">
              <span>Spin S{String(Math.round(spinSector)).padStart(2, '0')}</span>
              <input
                type="range"
                min={1}
                max={SECTORS_COUNT}
                step={0.25}
                value={spinSector}
                onChange={(e) => {
                  setFollowActiveSector(false);
                  setManualSpinSector(Number(e.target.value));
                }}
              />
            </label>
            <button
              type="button"
              className={`tiny-btn ${followActiveSector ? 'active' : ''}`}
              onClick={() => setFollowActiveSector((v) => !v)}
              title="Auto-spin wheel to follow the active sector"
            >
              Sync
            </button>
            <label className="explode-control" title="Move camera focus vertically from Ring Floor up to Transfer Ring / Hub">
              <span>Elev</span>
              <input
                type="range"
                min={-22}
                max={22}
                step={0.5}
                value={camTargetY}
                onChange={(e) => setCamTargetY(Number(e.target.value))}
              />
            </label>
            <div className="preset-btns">
              <button
                type="button"
                onClick={() => {
                  setCamTargetY(-RING_R_OUTER + 2.2);
                  setPresetTick((p) => ({ preset: 'iso', n: p.n + 1 }));
                }}
                title="Focus bottom habited ring floor"
              >
                Floor
              </button>
              <button
                type="button"
                onClick={() => {
                  setCamTargetY(0);
                  setPresetTick((p) => ({ preset: 'top', n: p.n + 1 }));
                }}
                title="Focus center hub & transfer ring"
              >
                Hub
              </button>
            </div>
          </div>
        )}

        <div className="ortho3d-explode-row">
          <label className="explode-control">
            <span>Decks</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(explodeDecks * 100)}
              onChange={(e) => setExplodeDecks(Number(e.target.value) / 100)}
            />
          </label>
          <label className="explode-control">
            <span>Lanes</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(explodeLanes * 100)}
              onChange={(e) => setExplodeLanes(Number(e.target.value) / 100)}
            />
          </label>
          <label className="explode-control">
            <span>Sectors</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(explodeSectors * 100)}
              onChange={(e) => setExplodeSectors(Number(e.target.value) / 100)}
            />
          </label>
        </div>

        {labelMode === 'balloons' && (
          <div className="segmented" title="Filter 3D callout balloons">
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

        <div className="segmented" title="Live pedestrian, tram & spoke elevator simulation (synced across all views)">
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

        <div className="preset-btns">
          <button
            type="button"
            onClick={() => setPresetTick((p) => ({ preset: 'iso', n: p.n + 1 }))}
          >
            Iso
          </button>
          <button
            type="button"
            onClick={() => setPresetTick((p) => ({ preset: 'top', n: p.n + 1 }))}
          >
            {mode === 'ring' ? 'Front' : 'Top'}
          </button>
          <button
            type="button"
            onClick={() => setPresetTick((p) => ({ preset: 'side', n: p.n + 1 }))}
          >
            Side
          </button>
        </div>
      </div>

      <div className="ortho3d-stage">
        <div ref={mountRef} className="ortho3d-canvas" />
        <svg
          ref={overlaySvgRef}
          className="ortho3d-overlay"
          aria-label="3D Orientation and Callout Labels"
        >
          {/* Minimal 3D rim orientation markers (always shown, culled off-screen) */}
          {rimMarkers.map((rm) => (
            <text
              key={rm.id}
              data-rim-id={rm.id}
              x={-999}
              y={-999}
              textAnchor="middle"
              className={`svg-rim-marker kind-${rm.kind}`}
              pointerEvents="none"
            >
              {rm.text}
            </text>
          ))}

          {/* Viewport-culled, faded stick-and-balloon callouts (active sorted last for top z-order) */}
          {labelMode === 'balloons' &&
            [...overlayItems]
              .sort((a, b) => {
                const aAct = a.id === selectedLocationId || a.id === hoveredBalloonId ? 1 : 0;
                const bAct = b.id === selectedLocationId || b.id === hoveredBalloonId ? 1 : 0;
                return aAct - bAct;
              })
              .map((item) => {
              const active = item.id === selectedLocationId || item.id === hoveredBalloonId;
              return (
                <g
                  key={item.id}
                  data-anchor-id={item.id}
                  className={`svg-balloon ${active ? 'is-active' : ''}`}
                  style={{ pointerEvents: 'auto' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectLocation(item.id);
                    onPinSector(item.sector);
                  }}
                  onMouseEnter={() => setHoveredBalloonId(item.id)}
                  onMouseLeave={() => setHoveredBalloonId(null)}
                >
                  <polyline
                    points="0,0 0,0 0,0"
                    fill="none"
                    stroke={active ? '#f59e0b' : item.color}
                    strokeWidth={active ? 2.2 : 1.0}
                    strokeOpacity={active ? 1 : selectedLocationId ? 0.16 : 0.28}
                    pointerEvents="none"
                  />
                  <circle
                    cx={0}
                    cy={0}
                    r={item.isMarker ? 2.6 : active ? 2.8 : 2.1}
                    fill={active ? '#f59e0b' : item.color}
                    fillOpacity={active ? 1 : selectedLocationId ? 0.35 : 0.7}
                    pointerEvents="none"
                  />
                  <g
                    data-pill="true"
                    transform="translate(0, 0)"
                    opacity={selectedLocationId && !active ? 0.48 : 1}
                  >
                    <rect
                      x={0}
                      y={0}
                      width={item.pillW}
                      height={OVERLAY_PILL_H}
                      rx={8}
                      fill={active ? item.color : 'var(--bg-panel)'}
                      fillOpacity={active ? 0.98 : 0.88}
                      stroke={active ? '#f59e0b' : item.color}
                      strokeWidth={active ? 2.0 : 1.15}
                    />
                    <text
                      x={item.pillW / 2}
                      y={OVERLAY_PILL_H / 2 + 3}
                      textAnchor="middle"
                      fill={active ? '#ffffff' : 'var(--ink)'}
                      className="svg-balloon-num"
                      pointerEvents="none"
                    >
                      {item.shortLabel}
                    </text>
                  </g>
                  <title>{`${item.fullName} (${item.coords})`}</title>
                </g>
              );
            })}
        </svg>
        <div ref={scaleBarRef} className="ortho3d-scale-bar" aria-label="3D Orthographic Scale Bar">
          <div className="ortho3d-scale-track">
            <div ref={scaleBarFillRef} className="ortho3d-scale-rule" />
          </div>
          <div className="ortho3d-scale-labels">
            <span>0</span>
            <span ref={scaleBarLabelRef}>100 m</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export const Ortho3DView = React.memo(Ortho3DViewInner);
