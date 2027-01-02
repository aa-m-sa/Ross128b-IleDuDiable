import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SECTORS_COUNT, SPOKES, STATION_SPECS, type StationLocation } from '../types/station';
import {
  expandDecks,
  expandLanes,
  formatCoordSummary,
  getSectorSegments,
  getShortLabel,
  laneIndex,
} from '../utils/geometry';
import type { SharedTrafficSim } from '../hooks/useSharedTrafficSim';
import {
  buildOrbitStationRig,
  createSpaceEnvironment,
  ORBIT_RING_COFFER_FLOOR_R,
  ORBIT_RING_HAB_R_IN,
  ORBIT_RING_HAB_R_OUT,
  ORBIT_RING_INTERIOR_WIDTH,
  ORBIT_RING_R_OUT,
  ORBIT_TRANSFER_AIRLOCK_X,
  ORBIT_TRANSFER_R,
  ringCoordToOrbitLocal,
  type OrbitStationRig,
} from '../utils/orbit3dStation';
import {
  ORBIT_FOV_DEG,
  orbitToSharedView,
  sharedViewToOrbit,
  type SharedCameraView,
} from '../utils/cameraSync';
import { EXTERNAL_STRUCTURE_BY_ID } from '../data/externalStructures';

interface Orbit3DViewProps {
  locations: StationLocation[];
  trafficSim: SharedTrafficSim;
  selectedLocation?: StationLocation | null;
  selectedExternalId?: string | null;
  onSelectExternal?: (id: string | null) => void;
  sharedCameraRef?: React.MutableRefObject<SharedCameraView | null>;
  frameMode?: OrbitFrame;
  onChangeFrameMode?: (mode: OrbitFrame) => void;
}

/**
 * Builds a curved sector-arc wireframe LineSegments + translucent shell in `rotatingRing` local space
 * (X = spin axis +Stellar/-Boom, Y/Z = ring plane matching `ringCoordToOrbitLocal`).
 */
function buildOrbitArcBoxPoints(
  xMin: number,
  xMax: number,
  rIn: number,
  rOut: number,
  sStart: number,
  sEnd: number
): THREE.Vector3[] {
  const phi0 = ((sStart - 1) / SECTORS_COUNT) * Math.PI * 2;
  const phi1 = (sEnd / SECTORS_COUNT) * Math.PI * 2;
  const span = Math.max(0.01, phi1 - phi0);
  const segs = Math.max(2, Math.ceil((span / (Math.PI * 2)) * 48) * 2);

  const pt = (x: number, r: number, phi: number) =>
    new THREE.Vector3(x, -Math.cos(phi) * r, Math.sin(phi) * r);

  const out: THREE.Vector3[] = [];
  // 4 longitudinal curved arcs
  const corners: Array<[number, number]> = [
    [xMin, rIn],
    [xMax, rIn],
    [xMin, rOut],
    [xMax, rOut],
  ];
  for (const [x, r] of corners) {
    for (let i = 0; i < segs; i++) {
      const a0 = phi0 + (span * i) / segs;
      const a1 = phi0 + (span * (i + 1)) / segs;
      out.push(pt(x, r, a0), pt(x, r, a1));
    }
  }
  // 2 end-cap rectangles
  for (const phi of [phi0, phi1]) {
    const p00 = pt(xMin, rIn, phi);
    const p10 = pt(xMax, rIn, phi);
    const p11 = pt(xMax, rOut, phi);
    const p01 = pt(xMin, rOut, phi);
    out.push(p00, p10, p10, p11, p11, p01, p01, p00);
  }
  return out;
}

function disposeGroup(group: THREE.Group) {
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        obj.dispose();
      }
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Line) {
        if (!disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      } else if (obj instanceof THREE.Sprite) {
        if (!disposedMats.has(obj.material)) {
          disposedMats.add(obj.material);
          obj.material.dispose();
        }
      }
    });
  }
}

type OrbitPreset = 'hero' | 'ring' | 'docking' | 'reactor' | 'top';
type OrbitFrame = 'free' | 'ring';

const OMEGA_2RPM = (2 * Math.PI * STATION_SPECS.rpm) / 60;
const X_SPIN_AXIS = new THREE.Vector3(1, 0, 0);
const BASE_PLANET_FILL_POS = new THREE.Vector3(-25, -180, 18);

export const Orbit3DView: React.FC<Orbit3DViewProps> = ({
  locations,
  trafficSim,
  selectedLocation = null,
  selectedExternalId = null,
  onSelectExternal,
  sharedCameraRef,
  frameMode: controlledFrameMode,
  onChangeFrameMode,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const overlayGroupRef = useRef<SVGGElement | null>(null);
  const overlayLineRef = useRef<SVGPolylineElement | null>(null);
  const overlayDotRef = useRef<SVGCircleElement | null>(null);
  const overlayPillRef = useRef<SVGGElement | null>(null);
  const selectionGroupRef = useRef<THREE.Group | null>(null);
  const externalSelGroupRef = useRef<THREE.Group | null>(null);
  const selectionAnchorLocalRef = useRef<THREE.Vector3 | null>(null);
  const selectionAnchorParentRef = useRef<THREE.Object3D | null>(null);
  const tooltipElRef = useRef<HTMLDivElement | null>(null);
  const tooltipPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoveredExternalId, setHoveredExternalId] = useState<string | null>(null);
  const hoveredExternalIdRef = useRef<string | null>(null);
  const selectedExternalIdRef = useRef<string | null>(selectedExternalId);
  selectedExternalIdRef.current = selectedExternalId;
  const onSelectExternalRef = useRef<((id: string | null) => void) | undefined>(onSelectExternal);
  onSelectExternalRef.current = onSelectExternal;
  const [localFrameMode, setLocalFrameMode] = useState<OrbitFrame>('free');
  const frameMode = controlledFrameMode ?? localFrameMode;
  const setFrameMode = onChangeFrameMode ?? setLocalFrameMode;
  const [previewTrrj, setPreviewTrrj] = useState<boolean>(false);
  // Default -32° puts Ross 128 in dramatic 3/4 rim-lit position behind upper-right + crisp planet terminator
  const [sunAngleDeg, setSunAngleDeg] = useState<number>(-32);
  const [presetTick, setPresetTick] = useState<{ preset: OrbitPreset; n: number }>({
    preset: 'hero',
    n: 0,
  });

  const frameModeRef = useRef<OrbitFrame>(frameMode);
  frameModeRef.current = frameMode;
  const previewTrrjRef = useRef<boolean>(previewTrrj);
  previewTrrjRef.current = previewTrrj;
  const sunAngleRef = useRef<number>(sunAngleDeg);
  sunAngleRef.current = sunAngleDeg;
  const runningRef = useRef<boolean>(trafficSim.running);
  runningRef.current = trafficSim.running;
  const speedRef = useRef<number>(trafficSim.speed);
  speedRef.current = trafficSim.speed;
  const simRef = trafficSim.simRef;
  const locationsRef = useRef<StationLocation[]>(locations);
  locationsRef.current = locations;

  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rigRef = useRef<OrbitStationRig | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const planetFillRef = useRef<THREE.DirectionalLight | null>(null);
  const baseSunDirRef = useRef<THREE.Vector3>(new THREE.Vector3(0.76, 0.44, -0.48).normalize());
  const tmpWorldSunRef = useRef<THREE.Vector3>(new THREE.Vector3());
  const tmpWorldFillRef = useRef<THREE.Vector3>(new THREE.Vector3());
  const needsRenderRef = useRef<boolean>(true);

  const syncInertialLighting = (extAngle: number) => {
    const worldSun = tmpWorldSunRef.current
      .copy(baseSunDirRef.current)
      .applyAxisAngle(X_SPIN_AXIS, extAngle);
    if (sunLightRef.current) {
      sunLightRef.current.position.copy(worldSun).multiplyScalar(210);
    }
    if (planetFillRef.current) {
      planetFillRef.current.position
        .copy(tmpWorldFillRef.current.copy(BASE_PLANET_FILL_POS).applyAxisAngle(X_SPIN_AXIS, extAngle));
    }
    if (rigRef.current) {
      rigRef.current.atmoUniforms.uSunDir.value.copy(worldSun);
      rigRef.current.hazeUniforms.uSunDir.value.copy(worldSun);
    }
  };

  const applySunAngle = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    // Sweep sun around Ross 128 b's equatorial plane (90° off spin axis visually tuned for Hero view)
    baseSunDirRef.current.set(Math.cos(rad) * 0.85, 0.44, Math.sin(rad) * 0.85).normalize();
    if (rigRef.current) {
      // Sun halo lives inside inertialBackdrop, so it rotates automatically with inertialBackdrop.rotation.x
      rigRef.current.sunGlow.position.copy(baseSunDirRef.current).multiplyScalar(420);
    }
    syncInertialLighting(rigRef.current?.inertialBackdrop.rotation.x ?? 0);
    needsRenderRef.current = true;
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x020408);

    // Telephoto FOV compresses perspective between 815 m radiator wing & 447 m ring for monumental scale
    const camera = new THREE.PerspectiveCamera(ORBIT_FOV_DEG, width / height, 0.8, 3400);
    const restored = sharedCameraRef?.current ? sharedViewToOrbit(sharedCameraRef.current) : null;
    if (restored) {
      camera.position.set(...restored.position);
      camera.up.set(...restored.up);
    } else {
      camera.position.set(38, 26, 208);
    }
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'default',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.4));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    container.appendChild(renderer.domElement);

    const spaceEnv = createSpaceEnvironment(renderer);
    scene.environment = spaceEnv.texture;

    // 1) Crisp shadow-casting white-balanced key sun (tight core shadow frustum = 2x sharper shadows!)
    const sunLight = new THREE.DirectionalLight(0xfff6ec, 3.55);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 1024;
    sunLight.shadow.mapSize.height = 1024;
    sunLight.shadow.camera.near = 120;
    sunLight.shadow.camera.far = 310;
    sunLight.shadow.camera.left = -46;
    sunLight.shadow.camera.right = 46;
    sunLight.shadow.camera.top = 34;
    sunLight.shadow.camera.bottom = -34;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.06;
    scene.add(sunLight);
    sunLightRef.current = sunLight;

    // 2) Crisp cool ice-blue Ross 128 b planetshine bounce illuminating the ring's lower inner faces
    const planetFill = new THREE.DirectionalLight(0x549ef8, 0.76);
    planetFill.position.copy(BASE_PLANET_FILL_POS);
    scene.add(planetFill);
    planetFillRef.current = planetFill;

    // 3) Minimal cool deep-space ambient so shadowed faces retain crisp metallic detail
    const hemi = new THREE.HemisphereLight(0x82a8dc, 0x0a101d, 0.18);
    scene.add(hemi);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 16;
    controls.maxDistance = 460;
    if (restored) {
      controls.target.set(...restored.target);
    } else {
      controls.target.set(-6, -1, 0);
    }
    const syncSharedCamera = () => {
      if (sharedCameraRef) {
        sharedCameraRef.current = orbitToSharedView(
          camera.position,
          controls.target,
          camera.up,
          rigRef.current?.rotatingRing.rotation.x ?? restored?.ringSpinAngle ?? 0,
          rigRef.current?.despunCore.rotation.x ?? restored?.extSpinAngle ?? 0
        );
      }
    };
    controls.addEventListener('change', () => {
      syncSharedCamera();
      needsRenderRef.current = true;
    });
    controls.update();
    controlsRef.current = controls;

    // Build complete solid PBR Rev. 4 station (with cached textures + onLoad redraw trigger)
    const rig = buildOrbitStationRig(locationsRef.current, './textures/station', () => {
      needsRenderRef.current = true;
    });
    if (restored) {
      rig.rotatingRing.rotation.x = restored.ringSpinAngle;
      rig.despunCore.rotation.x = restored.extSpinAngle;
      rig.trrjMast.rotation.x = restored.extSpinAngle;
      rig.inertialBackdrop.rotation.x = restored.extSpinAngle;
    }
    scene.add(rig.root);
    rigRef.current = rig;
    syncSharedCamera();

    // Dedicated selection highlight group inside rotatingRing so it spins at 2.0 RPM automatically
    const selGroup = new THREE.Group();
    selGroup.renderOrder = 10;
    rig.rotatingRing.add(selGroup);
    selectionGroupRef.current = selGroup;

    applySunAngle(sunAngleRef.current);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      needsRenderRef.current = true;
    });
    resizeObserver.observe(container);

    // Lightweight pointer hover tooltip & click selection for major external station structures
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDownPos: { x: number; y: number } | null = null;
    let isDragging = false;

    const pickExternalAtClient = (clientX: number, clientY: number): string | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      rig.root.updateMatrixWorld(true);
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(rig.externalPickTargets, false);
      if (hits.length === 0) return null;
      const first = hits[0].object;
      if (first.userData?.isOccluder) return null;
      return typeof first.userData?.externalId === 'string' ? first.userData.externalId : null;
    };

    const setHoverId = (id: string | null) => {
      if (hoveredExternalIdRef.current !== id) {
        hoveredExternalIdRef.current = id;
        setHoveredExternalId(id);
        renderer.domElement.style.cursor = id ? 'pointer' : '';
      }
    };

    const updateTooltipPosition = (clientX: number, clientY: number) => {
      const rect = container.getBoundingClientRect();
      const lx = clientX - rect.left;
      const ly = clientY - rect.top;
      const tipW = 248;
      const tipH = 92;
      const tx = lx + 16 + tipW > rect.width ? Math.max(8, lx - tipW - 12) : lx + 16;
      const ty = ly + 14 + tipH > rect.height ? Math.max(8, ly - tipH - 10) : ly + 14;
      tooltipPosRef.current = { x: tx, y: ty };
      if (tooltipElRef.current) {
        tooltipElRef.current.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      pointerDownPos = { x: e.clientX, y: e.clientY };
      isDragging = false;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (pointerDownPos) {
        if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 5) {
          isDragging = true;
          setHoverId(null);
        }
        return;
      }
      if (e.buttons !== 0) {
        setHoverId(null);
        return;
      }
      const hitId = pickExternalAtClient(e.clientX, e.clientY);
      if (hitId) {
        updateTooltipPosition(e.clientX, e.clientY);
      }
      setHoverId(hitId);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 0 || !pointerDownPos) return;
      const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      pointerDownPos = null;
      const wasDrag = isDragging || moved > 5;
      isDragging = false;
      if (wasDrag) return;

      const hitId = pickExternalAtClient(e.clientX, e.clientY);
      if (hitId) {
        onSelectExternalRef.current?.(hitId);
      } else if (selectedExternalIdRef.current !== null) {
        onSelectExternalRef.current?.(null);
      }
    };

    const onPointerLeave = () => {
      pointerDownPos = null;
      isDragging = false;
      setHoverId(null);
    };

    const domEl = renderer.domElement;
    domEl.addEventListener('pointerdown', onPointerDown);
    domEl.addEventListener('pointermove', onPointerMove);
    domEl.addEventListener('pointerup', onPointerUp);
    domEl.addEventListener('pointerleave', onPointerLeave);

    let rafId = 0;
    let lastMs = performance.now();
    let elapsedS = 0;
    let shuttleBasePhase = 0.22;
    let trrjAngle = 0;
    const prevShuttlePos = new THREE.Vector3();
    const curShuttlePos = new THREE.Vector3();
    const shuttleDir = new THREE.Vector3();
    const shuttleNoseAxis = new THREE.Vector3(-1, 0, 0);
    const tramPos = new THREE.Vector3();

    const evalShuttlePos = (phase: number, out: THREE.Vector3): number => {
      const p = ((phase % 1) + 1) % 1;
      if (p < 0.72) {
        const u = p / 0.72;
        const r =
          u < 0.25
            ? 3.1 + (9.4 - 3.1) * (u / 0.25)
            : 9.4 + (ORBIT_TRANSFER_R + 0.2 - 9.4) * ((u - 0.25) / 0.75);
        const phi = u * Math.PI * 2.1;
        const x = 22.5 + (5.2 - 22.5) * u;
        out.set(x, Math.cos(phi) * r, Math.sin(phi) * r);
        return 0.75;
      }
      if (p < 0.84) {
        const u = (p - 0.72) / 0.12;
        const phi = Math.PI * 2.1 + u * Math.PI * 0.7;
        out.set(5.2, Math.cos(phi) * (ORBIT_TRANSFER_R + 0.2), Math.sin(phi) * (ORBIT_TRANSFER_R + 0.2));
        return 0.05;
      }
      const u = (p - 0.84) / 0.16;
      const phiRel = Math.PI * 2.8;
      const r0 = ORBIT_TRANSFER_R + 0.2;
      const y0 = Math.cos(phiRel) * r0;
      const z0 = Math.sin(phiRel) * r0;
      const ty = -Math.sin(phiRel);
      const tz = Math.cos(phiRel);
      const spread = Math.sin(u * Math.PI) * 9.5;
      const x = 5.2 + (22.5 - 5.2) * u;
      out.set(x, y0 * (1 - u) + ty * spread + 3.1 * u, z0 * (1 - u) + tz * spread);
      return 0.55;
    };

    const syncTramRunningLights = () => {
      const sim = simRef.current;
      if (!sim) return;
      const trams = sim.trams;
      for (let i = 0; i < rig.tramLightPool.length; i++) {
        const slot = rig.tramLightPool[i];
        if (i >= trams.length) {
          slot.mesh.visible = false;
          slot.glow.visible = false;
          continue;
        }
        const tram = trams[i];
        // D1 Main Public & Cargo Trams glow along the outer keel rim (r = R_OUT + 0.09);
        // D4 Secondary Trams glow faintly along the inner coffer gallery floor (r = COFFER_FLOOR_R - 0.14)
        const isOuter = tram.deck === 1;
        const r = isOuter ? ORBIT_RING_R_OUT + 0.09 : ORBIT_RING_COFFER_FLOOR_R - 0.14;
        const phi = ((tram.sector - 0.5) / SECTORS_COUNT) * Math.PI * 2;
        ringCoordToOrbitLocal(tram.sector, tram.lane + tram.laneOffset * 0.4, r, tramPos);
        slot.mesh.position.copy(tramPos);
        slot.mesh.rotation.set(phi, 0, 0);
        slot.glow.position.copy(tramPos);

        const colHex =
          tram.kind === 'cargo' ? 0xff7b29 : tram.kind === 'secondary' ? 0x5cd6ff : 0xffcf70;
        (slot.mesh.material as THREE.MeshBasicMaterial).color.setHex(colHex);
        slot.glow.material.color.setHex(colHex);
        slot.mesh.visible = true;
        slot.glow.visible = true;
      }
    };
    syncTramRunningLights();

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
      lastMs = now;

      controls.update();

      const active = runningRef.current;
      if (!active && !needsRenderRef.current) return;

      if (active) {
        const sp = speedRef.current;
        elapsedS += dt * sp;
        const dTheta = OMEGA_2RPM * dt * sp;

        if (frameModeRef.current === 'free') {
          rig.rotatingRing.rotation.x -= dTheta;
        } else {
          rig.despunCore.rotation.x += dTheta;
          rig.trrjMast.rotation.x += dTheta;
          rig.inertialBackdrop.rotation.x += dTheta;
          syncInertialLighting(rig.inertialBackdrop.rotation.x);
        }

        if (previewTrrjRef.current) {
          trrjAngle += 0.22 * dt * sp;
          rig.trrjMast.rotation.x = rig.despunCore.rotation.x + trrjAngle;
        } else if (Math.abs(trrjAngle) > 0.001) {
          trrjAngle *= 0.94;
          rig.trrjMast.rotation.x = rig.despunCore.rotation.x + trrjAngle;
        }

        if (sharedCameraRef?.current) {
          sharedCameraRef.current.ringSpinAngle = rig.rotatingRing.rotation.x;
          sharedCameraRef.current.extSpinAngle = rig.despunCore.rotation.x;
        }

        // Sync outer-rim tram running lights with live shared traffic simulation
        syncTramRunningLights();

        // Twin transfer shuttles inside 165 m unobstructed clearance drum
        shuttleBasePhase = (shuttleBasePhase + (dt * sp) / 28) % 1;
        for (const sh of rig.shuttles) {
          const ph = (shuttleBasePhase + sh.phaseOffset) % 1;
          evalShuttlePos(ph - 0.004, prevShuttlePos);
          const plumeAlpha = evalShuttlePos(ph, curShuttlePos);
          sh.group.position.copy(curShuttlePos);
          shuttleDir.subVectors(curShuttlePos, prevShuttlePos);
          if (shuttleDir.lengthSq() > 1e-8) {
            sh.group.quaternion.setFromUnitVectors(shuttleNoseAxis, shuttleDir.normalize());
          }
          sh.plume.material.opacity = plumeAlpha;
        }

        // Boom orbital tug gently patrolling around the Bulk Tanker berth
        const tugA = elapsedS * 0.28;
        const tx = -21.5 + Math.cos(tugA) * 8.5;
        const ty = -9.6 + Math.sin(tugA * 0.5) * 1.6;
        const tz = 4.2 + Math.sin(tugA) * 4.2;
        rig.boomTug.group.position.set(tx, ty, tz);
        rig.boomTug.group.rotation.set(0, -tugA + Math.PI / 2, 0);
        rig.boomTug.plume.material.opacity = 0.35 + 0.25 * Math.sin(elapsedS * 4.0);

        // Pulsing micro-strobe beacons (wingtips, Transfer Ring shuttle ports, docking bays)
        for (const st of rig.strobes) {
          const pulse = 0.52 + 0.48 * Math.pow(0.5 + 0.5 * Math.sin(elapsedS * 2.4 + st.phase), 3.0);
          st.sprite.material.opacity = pulse;
          const sc = st.baseScale * (0.82 + 0.26 * pulse);
          st.sprite.scale.set(sc, sc, 1);
        }

        // Subtle orbital drift of Ross 128 b surface
        rig.planetMesh.rotation.y += 0.0016 * dt * sp;
      }

      renderer.render(scene, camera);

      // Update selection stick-and-balloon SVG overlay in lockstep with its parent assembly
      const og = overlayGroupRef.current;
      const anchorLocal = selectionAnchorLocalRef.current;
      if (og) {
        if (!anchorLocal) {
          if (og.style.display !== 'none') og.style.display = 'none';
        } else {
          const anchorParent = selectionAnchorParentRef.current ?? rig.rotatingRing;
          anchorParent.updateMatrixWorld(true);
          tramPos.copy(anchorLocal).applyMatrix4(anchorParent.matrixWorld).project(camera);
          const cw = container.clientWidth;
          const ch = container.clientHeight;
          const inFront = tramPos.z >= -1 && tramPos.z <= 1;
          const ax = (tramPos.x * 0.5 + 0.5) * cw;
          const ay = (-tramPos.y * 0.5 + 0.5) * ch;
          if (!inFront || ax < -40 || ax > cw + 40 || ay < -40 || ay > ch + 40) {
            if (og.style.display !== 'none') og.style.display = 'none';
          } else {
            if (og.style.display !== '') og.style.display = '';
            const sideRight = ax < cw * 0.68;
            const pillW = Number(og.getAttribute('data-pill-w') || 110);
            const pillH = 22;
            const elbowX = sideRight ? Math.min(cw - pillW - 14, ax + 34) : Math.max(pillW + 14, ax - 34);
            const by = Math.max(24, Math.min(ch - 24, ay - 26));
            const pillX = sideRight ? elbowX : elbowX - pillW;
            overlayLineRef.current?.setAttribute(
              'points',
              `${ax.toFixed(1)},${ay.toFixed(1)} ${elbowX.toFixed(1)},${by.toFixed(1)} ${(sideRight ? pillX + 2 : pillX + pillW - 2).toFixed(1)},${by.toFixed(1)}`
            );
            overlayDotRef.current?.setAttribute('cx', ax.toFixed(1));
            overlayDotRef.current?.setAttribute('cy', ay.toFixed(1));
            overlayPillRef.current?.setAttribute(
              'transform',
              `translate(${pillX.toFixed(1)}, ${(by - pillH / 2).toFixed(1)})`
            );
          }
        }
      }

      needsRenderRef.current = false;
    };
    animate();

    return () => {
      syncSharedCamera();
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      domEl.removeEventListener('pointerdown', onPointerDown);
      domEl.removeEventListener('pointermove', onPointerMove);
      domEl.removeEventListener('pointerup', onPointerUp);
      domEl.removeEventListener('pointerleave', onPointerLeave);
      domEl.style.cursor = '';
      controls.dispose();
      spaceEnv.dispose();
      if (selectionGroupRef.current) {
        disposeGroup(selectionGroupRef.current);
        selectionGroupRef.current = null;
      }
      if (externalSelGroupRef.current) {
        disposeGroup(externalSelGroupRef.current);
        externalSelGroupRef.current.parent?.remove(externalSelGroupRef.current);
        externalSelGroupRef.current = null;
      }
      selectionAnchorParentRef.current = null;
      rig.dispose();
      rigRef.current = null;
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Rebuild dashed x-ray wireframe hint inside rotatingRing or external parent whenever selection changes
  useEffect(() => {
    const selGroup = selectionGroupRef.current;
    if (!selGroup) return;
    disposeGroup(selGroup);
    if (externalSelGroupRef.current) {
      disposeGroup(externalSelGroupRef.current);
      externalSelGroupRef.current.parent?.remove(externalSelGroupRef.current);
      externalSelGroupRef.current = null;
    }
    selectionAnchorLocalRef.current = null;
    selectionAnchorParentRef.current = null;

    if (!selectedLocation && !selectedExternalId) {
      needsRenderRef.current = true;
      return;
    }

    let frontDashedMat: THREE.LineDashedMaterial | null = null;
    let xrayDashedMat: THREE.LineDashedMaterial | null = null;

    const getSelectionMats = () => {
      if (!frontDashedMat) {
        frontDashedMat = new THREE.LineDashedMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.95,
          dashSize: 0.55,
          gapSize: 0.35,
          depthTest: true,
          depthWrite: false,
        });
      }
      if (!xrayDashedMat) {
        xrayDashedMat = new THREE.LineDashedMaterial({
          color: 0xf59e0b,
          transparent: true,
          opacity: 0.36,
          dashSize: 0.42,
          gapSize: 0.48,
          depthTest: false,
          depthWrite: false,
        });
      }
      return { frontDashedMat, xrayDashedMat };
    };

    const addDashedLines = (pts: THREE.Vector3[], targetGroup: THREE.Group = selGroup) => {
      if (pts.length === 0) return;
      const { frontDashedMat: frontMat, xrayDashedMat: xrayMat } = getSelectionMats();
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const front = new THREE.LineSegments(geo, frontMat);
      front.computeLineDistances();
      front.renderOrder = 11;
      targetGroup.add(front);

      const xray = new THREE.LineSegments(geo.clone(), xrayMat);
      xray.computeLineDistances();
      xray.renderOrder = 10;
      targetGroup.add(xray);
    };

    if (!selectedLocation && selectedExternalId) {
      const entry = rigRef.current?.externalPickMap.get(selectedExternalId);
      if (entry) {
        const extGroup = new THREE.Group();
        extGroup.renderOrder = 10;
        entry.parent.add(extGroup);
        externalSelGroupRef.current = extGroup;

        const { frontDashedMat: frontMat, xrayDashedMat: xrayMat } = getSelectionMats();
        const boxGeo = new THREE.BoxGeometry(entry.size.x, entry.size.y, entry.size.z);
        const edgeGeo = new THREE.EdgesGeometry(boxGeo);
        boxGeo.dispose();

        const front = new THREE.LineSegments(edgeGeo, frontMat);
        front.position.copy(entry.center);
        front.computeLineDistances();
        front.renderOrder = 11;
        extGroup.add(front);

        const xray = new THREE.LineSegments(edgeGeo.clone(), xrayMat);
        xray.position.copy(entry.center);
        xray.computeLineDistances();
        xray.renderOrder = 10;
        extGroup.add(xray);

        selectionAnchorParentRef.current = entry.parent;
        selectionAnchorLocalRef.current = entry.anchor.clone();
      }
      needsRenderRef.current = true;
      return;
    }

    if (!selectedLocation) {
      needsRenderRef.current = true;
      return;
    }

    selectionAnchorParentRef.current = rigRef.current?.rotatingRing ?? null;

    const isMarker = selectedLocation.layer === 'marker' || selectedLocation.type === 'marker';
    const laneW = ORBIT_RING_INTERIOR_WIDTH / 6;
    const deckDepth = (ORBIT_RING_HAB_R_OUT - ORBIT_RING_HAB_R_IN) / 4;

    if (selectedLocation.zone === 'ring' && selectedLocation.sectorStart != null) {
      const lanes = expandLanes(selectedLocation.laneStart, selectedLocation.laneEnd);
      const decks = expandDecks(selectedLocation.deckStart, selectedLocation.deckEnd);
      if (lanes.length > 0 && decks.length > 0) {
        const lStart = laneIndex(lanes[0]);
        const lEnd = laneIndex(lanes[lanes.length - 1]);
        const dLo = Math.min(...decks);
        const dHi = Math.max(...decks);
        const segs = getSectorSegments(selectedLocation.sectorStart, selectedLocation.sectorEnd);

        // Anchor selection wireframe precisely to the D1-D4 habitable core (R = 20.56..22.36) inside the armored 36 m hull
        const rOut = ORBIT_RING_HAB_R_OUT - (dLo - 1) * deckDepth + 0.14;
        const rIn = ORBIT_RING_HAB_R_OUT - dHi * deckDepth - 0.14;
        const xMax = ORBIT_RING_INTERIOR_WIDTH / 2 - lStart * laneW + 0.1;
        const xMin = ORBIT_RING_INTERIOR_WIDTH / 2 - (lEnd + 1) * laneW - 0.1;

        if (isMarker) {
          const anchor = new THREE.Vector3();
          ringCoordToOrbitLocal(
            selectedLocation.sectorStart,
            (lStart + lEnd) / 2,
            (rIn + rOut) / 2,
            anchor
          );
          const sGeo = new THREE.SphereGeometry(0.42, 14, 12);
          const sMat = new THREE.MeshBasicMaterial({
            color: 0xfbbf24,
            transparent: true,
            opacity: 0.72,
            depthTest: false,
            depthWrite: false,
          });
          const sphere = new THREE.Mesh(sGeo, sMat);
          sphere.position.copy(anchor);
          sphere.renderOrder = 12;
          selGroup.add(sphere);

          const cr = 1.1;
          addDashedLines([
            anchor.clone().add(new THREE.Vector3(-cr, 0, 0)),
            anchor.clone().add(new THREE.Vector3(cr, 0, 0)),
            anchor.clone().add(new THREE.Vector3(0, -cr, 0)),
            anchor.clone().add(new THREE.Vector3(0, cr, 0)),
            anchor.clone().add(new THREE.Vector3(0, 0, -cr)),
            anchor.clone().add(new THREE.Vector3(0, 0, cr)),
          ]);
          selectionAnchorLocalRef.current = anchor;
        } else {
          const allPts: THREE.Vector3[] = [];
          for (const [s0, s1] of segs) {
            allPts.push(...buildOrbitArcBoxPoints(xMin, xMax, rIn, rOut, s0, s1));
          }
          addDashedLines(allPts);

          // Center anchor on first segment outer face for crisp stick attachment
          const [as0, as1] = segs[0];
          const midSec = (as0 + as1) / 2;
          const midLane = (lStart + lEnd) / 2;
          const anchor = new THREE.Vector3();
          ringCoordToOrbitLocal(midSec, midLane, rOut, anchor);
          selectionAnchorLocalRef.current = anchor;
        }
      }
    } else if (selectedLocation.zone === 'transfer_ring' && selectedLocation.laneStart) {
      const sp = SPOKES.find((s) => s.id === selectedLocation.laneStart?.toUpperCase());
      if (sp) {
        const phi = (sp.angleDeg * Math.PI) / 180;
        const anchor = new THREE.Vector3(
          ORBIT_TRANSFER_AIRLOCK_X,
          -Math.cos(phi) * ORBIT_TRANSFER_R,
          Math.sin(phi) * ORBIT_TRANSFER_R
        );
        const ringPts: THREE.Vector3[] = [];
        const r = 1.45;
        // Frame the Stellar-facing octagonal shuttle airlock collar in the YZ plane
        for (let i = 0; i < 24; i++) {
          const a0 = (i / 24) * Math.PI * 2;
          const a1 = ((i + 1) / 24) * Math.PI * 2;
          ringPts.push(
            new THREE.Vector3(anchor.x, anchor.y + Math.cos(a0) * r, anchor.z + Math.sin(a0) * r),
            new THREE.Vector3(anchor.x, anchor.y + Math.cos(a1) * r, anchor.z + Math.sin(a1) * r)
          );
        }
        addDashedLines(ringPts);
        selectionAnchorLocalRef.current = anchor;
      }
    }

    needsRenderRef.current = true;
  }, [selectedLocation, selectedExternalId]);

  // Update sun direction & planet terminator live when Sun slider moves
  useEffect(() => {
    applySunAngle(sunAngleDeg);
  }, [sunAngleDeg]);

  // Camera presets (skip initial mount n === 0 so restored sharedCameraRef isn't overwritten)
  useEffect(() => {
    if (presetTick.n === 0) return;
    const cam = cameraRef.current;
    const ctrls = controlsRef.current;
    if (!cam || !ctrls) return;

    cam.up.set(0, 1, 0);
    if (presetTick.preset === 'hero') {
      cam.position.set(38, 26, 208);
      ctrls.target.set(-6, -1, 0);
    } else if (presetTick.preset === 'ring') {
      cam.position.set(36, 16, 54);
      ctrls.target.set(-2, 0, 0);
    } else if (presetTick.preset === 'docking') {
      cam.position.set(36, 12, 38);
      ctrls.target.set(22, 0, 0);
    } else if (presetTick.preset === 'reactor') {
      cam.position.set(-128, 20, 52);
      ctrls.target.set(-54, 0, 0);
    } else {
      cam.position.set(8, 198, 28);
      ctrls.target.set(-2, 0, 0);
    }
    ctrls.update();
    if (sharedCameraRef) {
      sharedCameraRef.current = orbitToSharedView(
        cam.position,
        ctrls.target,
        cam.up,
        rigRef.current?.rotatingRing.rotation.x ?? 0,
        rigRef.current?.despunCore.rotation.x ?? 0
      );
    }
    needsRenderRef.current = true;
  }, [presetTick, sharedCameraRef]);

  return (
    <div className="orbit3d-container">
      <div className="ortho3d-toolbar">
        <div className="preset-btns">
          <button
            type="button"
            onClick={() => setPresetTick((p) => ({ preset: 'hero', n: p.n + 1 }))}
            title="Telephoto Hero 3/4 perspective framing the entire Rev. 4 station over Ross 128 b"
          >
            Hero
          </button>
          <button
            type="button"
            onClick={() => setPresetTick((p) => ({ preset: 'ring', n: p.n + 1 }))}
            title="Close-up on 447.1 m Habitat Ring, D4 skylights, outer tram lights & Spoke-D modules"
          >
            Ring
          </button>
          <button
            type="button"
            onClick={() => setPresetTick((p) => ({ preset: 'docking', n: p.n + 1 }))}
            title="Inboard 0g Passenger Docking Complex, 165 m Clearance Drum & twin Transfer Shuttles"
          >
            Docking
          </button>
          <button
            type="button"
            onClick={() => setPresetTick((p) => ({ preset: 'reactor', n: p.n + 1 }))}
            title="1,333 MWth Reactor Core, Shadow Shield & 350°C Loop 3 boom fins"
          >
            Reactor
          </button>
          <button
            type="button"
            onClick={() => setPresetTick((p) => ({ preset: 'top', n: p.n + 1 }))}
            title="Top view showing single-plane Loop 2/1 radiator orthogonal to ±Z docked ships"
          >
            Top
          </button>
        </div>

        <div className="ortho3d-focus-controls">
          <label className="explode-control" title="Sweep Ross 128 sun azimuth across station & planet terminator">
            <span>Sun</span>
            <input
              type="range"
              min={-180}
              max={180}
              step={2}
              value={sunAngleDeg}
              onChange={(e) => setSunAngleDeg(Number(e.target.value))}
            />
          </label>

          <div className="segmented" title="2.0 RPM Rotation Reference Frame">
            <button
              type="button"
              className={frameMode === 'free' ? 'active' : ''}
              onClick={() => {
                setFrameMode('free');
                needsRenderRef.current = true;
              }}
            >
              Free
            </button>
            <button
              type="button"
              className={frameMode === 'ring' ? 'active' : ''}
              onClick={() => {
                setFrameMode('ring');
                needsRenderRef.current = true;
              }}
            >
              Ring
            </button>
          </div>

          <button
            type="button"
            className={`tiny-btn ${previewTrrj ? 'active' : ''}`}
            onClick={() => {
              setPreviewTrrj((v) => !v);
              needsRenderRef.current = true;
            }}
            title="Time-lapse preview of TRRJ Collar feathering the single-plane Loop 2/1 radiator mast (actual: 1 rev / 9.87 days)"
          >
            TRRJ
          </button>

          <div className="segmented">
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
            >
              {trafficSim.speed}×
            </button>
          </div>
        </div>

        <span className="mono-badge">
          White-Balanced PBR · Armored Rev. 4 Ring · Mullioned Skylights &amp; Live Tram Beacons
        </span>
      </div>

      <div className="orbit3d-stage">
        <div ref={mountRef} className="orbit3d-canvas" />
        {(() => {
          const hoveredExternal = hoveredExternalId
            ? EXTERNAL_STRUCTURE_BY_ID.get(hoveredExternalId) ?? null
            : null;
          if (!hoveredExternal) return null;
          const isAlreadySelected = hoveredExternal.id === selectedExternalId;
          return (
            <div
              ref={tooltipElRef}
              className="orbit3d-hover-tooltip"
              style={{
                transform: `translate3d(${tooltipPosRef.current.x}px, ${tooltipPosRef.current.y}px, 0)`,
              }}
              role="tooltip"
            >
              <div className="orbit3d-tooltip-head">
                <span
                  className="orbit3d-tooltip-dot"
                  style={{ background: hoveredExternal.color }}
                />
                <span className="orbit3d-tooltip-cat">{hoveredExternal.category}</span>
                <span className="orbit3d-tooltip-range">{hoveredExternal.axialRange}</span>
              </div>
              <div className="orbit3d-tooltip-title">{hoveredExternal.name}</div>
              <div className="orbit3d-tooltip-tag">{hoveredExternal.tagline}</div>
              <div className="orbit3d-tooltip-hint">
                {isAlreadySelected ? 'Selected · Click to deselect' : 'Click to inspect in Inspector'}
              </div>
            </div>
          );
        })()}
        {(() => {
          const selectedExternal =
            !selectedLocation && selectedExternalId
              ? EXTERNAL_STRUCTURE_BY_ID.get(selectedExternalId) ?? null
              : null;
          if (!selectedLocation && !selectedExternal) return null;
          const shortLbl = selectedLocation
            ? getShortLabel(selectedLocation, 18)
            : selectedExternal!.shortName;
          const coords = selectedLocation
            ? formatCoordSummary(selectedLocation)
            : selectedExternal!.axialRange;
          const pillW = Math.max(82, Math.max(shortLbl.length, coords.length * 0.85) * 6.5 + 18);
          return (
            <svg className="orbit3d-overlay-svg" aria-hidden="true">
              <g
                ref={overlayGroupRef}
                data-pill-w={pillW}
                style={{ display: 'none' }}
              >
                <polyline
                  ref={overlayLineRef}
                  points="0,0 0,0 0,0"
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={1.7}
                  strokeOpacity={0.92}
                />
                <circle
                  ref={overlayDotRef}
                  cx={0}
                  cy={0}
                  r={3.2}
                  fill="#fbbf24"
                  stroke="#0b1220"
                  strokeWidth={1.2}
                />
                <g ref={overlayPillRef} transform="translate(0, 0)">
                  <rect
                    x={0}
                    y={0}
                    width={pillW}
                    height={22}
                    rx={11}
                    fill="rgba(7, 11, 20, 0.86)"
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                  />
                  <text
                    x={pillW / 2}
                    y={10.5}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {shortLbl}
                  </text>
                  <text
                    x={pillW / 2}
                    y={18.5}
                    textAnchor="middle"
                    fill="#fbbf24"
                    fontSize="7.5"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {coords}
                  </text>
                </g>
              </g>
            </svg>
          );
        })()}
      </div>
    </div>
  );
};
