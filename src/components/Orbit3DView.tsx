import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SECTORS_COUNT, STATION_SPECS, type StationLocation } from '../types/station';
import type { SharedTrafficSim } from '../hooks/useSharedTrafficSim';
import {
  buildOrbitStationRig,
  createSpaceEnvironment,
  ORBIT_RING_R_IN,
  ORBIT_RING_R_OUT,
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

interface Orbit3DViewProps {
  locations: StationLocation[];
  trafficSim: SharedTrafficSim;
  sharedCameraRef?: React.MutableRefObject<SharedCameraView | null>;
}

type OrbitPreset = 'hero' | 'ring' | 'docking' | 'reactor' | 'top';
type OrbitFrame = 'free' | 'ring';

const OMEGA_2RPM = (2 * Math.PI * STATION_SPECS.rpm) / 60;

export const Orbit3DView: React.FC<Orbit3DViewProps> = ({
  locations,
  trafficSim,
  sharedCameraRef,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [frameMode, setFrameMode] = useState<OrbitFrame>('free');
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
  const needsRenderRef = useRef<boolean>(true);

  const applySunAngle = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    // Sweep sun around Ross 128 b's equatorial plane (90° off spin axis visually tuned for Hero view)
    const dir = new THREE.Vector3(Math.cos(rad) * 0.85, 0.44, Math.sin(rad) * 0.85).normalize();
    if (sunLightRef.current) {
      sunLightRef.current.position.copy(dir).multiplyScalar(210);
    }
    if (rigRef.current) {
      rigRef.current.atmoUniforms.uSunDir.value.copy(dir);
      rigRef.current.hazeUniforms.uSunDir.value.copy(dir);
      rigRef.current.sunGlow.position.copy(dir).multiplyScalar(420);
    }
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
    } else {
      camera.position.set(20, 28, 206);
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

    const envTex = createSpaceEnvironment(renderer);
    scene.environment = envTex;

    // 1) Crisp shadow-casting warm M4V Ross 128 key sun (default 3/4 rim light!)
    const sunLight = new THREE.DirectionalLight(0xffcda0, 3.7);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 1024;
    sunLight.shadow.mapSize.height = 1024;
    sunLight.shadow.camera.near = 40;
    sunLight.shadow.camera.far = 380;
    sunLight.shadow.camera.left = -112;
    sunLight.shadow.camera.right = 96;
    sunLight.shadow.camera.top = 56;
    sunLight.shadow.camera.bottom = -56;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.08;
    scene.add(sunLight);
    sunLightRef.current = sunLight;

    // 2) Subtle cool blue Ross 128 b planetshine bounce from below
    const planetFill = new THREE.DirectionalLight(0x4d8fe8, 0.52);
    planetFill.position.set(-55, -165, -25);
    scene.add(planetFill);

    // 3) Minimal deep-space ambient for dramatic shadow contrast
    const hemi = new THREE.HemisphereLight(0x6389bd, 0x070b14, 0.14);
    scene.add(hemi);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 16;
    controls.maxDistance = 460;
    if (restored) {
      controls.target.set(...restored.target);
    } else {
      controls.target.set(-6, -3, 0);
    }
    const syncSharedCamera = () => {
      if (sharedCameraRef) {
        sharedCameraRef.current = orbitToSharedView(camera.position, controls.target, camera.up);
      }
    };
    controls.addEventListener('change', () => {
      syncSharedCamera();
      needsRenderRef.current = true;
    });
    controls.update();
    syncSharedCamera();
    controlsRef.current = controls;

    // Build complete solid PBR Rev. 4 station (with CSV-driven D4 skylights & live tram tracker lights!)
    const rig = buildOrbitStationRig(locationsRef.current, './textures/station');
    scene.add(rig.root);
    rigRef.current = rig;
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
        // D1 Main Public & Cargo Trams glow along the outer hull rim (r = R_OUT + 0.09);
        // D4 Secondary Trams glow faintly along the inner ceiling spine (r = R_IN - 0.06)
        const isOuter = tram.deck === 1;
        const r = isOuter ? ORBIT_RING_R_OUT + 0.09 : ORBIT_RING_R_IN - 0.06;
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
          rig.rotatingRing.rotation.x += dTheta;
        } else {
          rig.despunCore.rotation.x -= dTheta;
          rig.trrjMast.rotation.x -= dTheta;
        }

        if (previewTrrjRef.current) {
          trrjAngle += 0.22 * dt * sp;
          rig.trrjMast.rotation.x =
            frameModeRef.current === 'free' ? trrjAngle : rig.despunCore.rotation.x + trrjAngle;
        } else if (frameModeRef.current === 'free' && Math.abs(trrjAngle) > 0.001) {
          trrjAngle *= 0.94;
          rig.trrjMast.rotation.x = trrjAngle;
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
      needsRenderRef.current = false;
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.dispose();
      envTex.dispose();
      rig.disposables.geometries.forEach((g) => g.dispose());
      rig.disposables.materials.forEach((m) => m.dispose());
      rig.disposables.textures.forEach((t) => t.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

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

    if (presetTick.preset === 'hero') {
      cam.position.set(20, 28, 206);
      ctrls.target.set(-6, -3, 0);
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
      sharedCameraRef.current = orbitToSharedView(cam.position, ctrls.target, cam.up);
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
          True 1:1 Scale (447.1 m × 74 m × 20 m) · Live CSV Skylights &amp; Outer Tram Beacons
        </span>
      </div>

      <div className="orbit3d-stage">
        <div ref={mountRef} className="orbit3d-canvas" />
      </div>
    </div>
  );
};
