import * as THREE from 'three';
import { SECTORS_COUNT, type StationLocation } from '../types/station';
import { expandLanes, expandSectors, isOpenSpace, laneIndex } from './geometry';

export interface OrbitExternalHitEntry {
  id: string;
  parent: THREE.Group;
  center: THREE.Vector3;
  size: THREE.Vector3;
  anchor: THREE.Vector3;
}

export interface OrbitStationRig {
  root: THREE.Group;
  rotatingRing: THREE.Group;
  despunCore: THREE.Group;
  trrjMast: THREE.Group;
  /** Inertial sky backdrop (Ross 128 b planet, haze/atmosphere, starfield, solar halo) — counter-rotates with despun axis in Ring-locked mode! */
  inertialBackdrop: THREE.Group;
  /** Lightweight invisible proxy meshes for fast pointer raycasting (includes ring hull occluder) */
  externalPickTargets: THREE.Object3D[];
  /** Lookup of each pickable external station structure's parent group, local bounds, and callout anchor */
  externalPickMap: Map<string, OrbitExternalHitEntry>;
  shuttles: Array<{ group: THREE.Group; plume: THREE.Sprite; phaseOffset: number }>;
  boomTug: { group: THREE.Group; plume: THREE.Sprite };
  tramLightPool: Array<{ mesh: THREE.Mesh; glow: THREE.Sprite }>;
  strobes: Array<{ sprite: THREE.Sprite; phase: number; baseScale: number }>;
  planetMesh: THREE.Mesh;
  atmoUniforms: { uSunDir: { value: THREE.Vector3 } };
  hazeUniforms: { uSunDir: { value: THREE.Vector3 } };
  sunGlow: THREE.Sprite;
  disposables: {
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
    textures: THREE.Texture[];
  };
  /** Cancels any pending texture load waiters and disposes all GPU geometries, InstancedMeshes, materials, and cloned/canvas textures */
  dispose: () => void;
}

// Rev. 4.1 Exterior Armored Envelope (1 unit = 10 m):
// - Habitable D1-D4 core: R = 20.56..22.36 (447.1 m D1 dia = exact 1.00 g at 2.00 RPM), W = 7.4 (74 m)
// - Outer D0 bilge (2.5 m) + outer bulk shield (2.5 m) + beveled exoskeleton keel (3.44 m) -> R_OUT = 23.2 (464.0 m ext. dia)
// - Inner roof/skylight plane (2.2 m) + Partial D5 48-bay coffered gallery (7.36 m) -> R_IN = 19.6 (392.0 m inner rim)
// - Total exterior cross-section: 36.0 m radial × 80.0 m axial (48 chunky flat-beveled modular hull segments!)
export const ORBIT_RING_R_OUT = 23.2;
export const ORBIT_RING_R_IN = 19.6;
export const ORBIT_RING_HAB_R_OUT = 22.36;
export const ORBIT_RING_HAB_R_IN = 20.56;
export const ORBIT_RING_COFFER_FLOOR_R = 20.34;
export const ORBIT_RING_WIDTH = 8.0;
export const ORBIT_RING_INTERIOR_WIDTH = 7.4;
export const ORBIT_TRANSFER_R = 3.25;
export const ORBIT_TRANSFER_X = 4.8;
export const ORBIT_TRANSFER_AIRLOCK_X = 5.45;

/**
 * Helper to create a soft radial glow texture (for sun halo, nav strobes, skylights, tram lights, plumes).
 */
export function createSoftGlowTexture(innerRgba: string, midRgba: string): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([255, 255, 255, 255]);
    const fallback = new THREE.DataTexture(data, 1, 1);
    fallback.needsUpdate = true;
    return fallback;
  }
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const h = size / 2;
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0.0, innerRgba);
    g.addColorStop(0.24, midRgba);
    g.addColorStop(0.62, 'rgba(255, 255, 255, 0.03)');
    g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export interface SpaceEnvironmentHandle {
  texture: THREE.Texture;
  dispose: () => void;
}

/**
 * White-balanced procedural space reflection environment via PMREMGenerator:
 * crisp neutral-white solar specular highlights + cool steel-blue Ross 128 b planetshine bounce
 * (eliminates yellow/sepia ACES color cast on silver-white titanium hulls).
 * Returns both the texture and a `dispose()` handle that frees the underlying WebGLRenderTarget.
 */
export function createSpaceEnvironment(renderer: THREE.WebGLRenderer): SpaceEnvironmentHandle {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const skyGeo = new THREE.SphereGeometry(50, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {},
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = vec3(0.006, 0.010, 0.018);
        // Cool steel-blue Ross 128 b planetshine bounce from below (-Y)
        float planet = smoothstep(-0.10, -0.90, d.y);
        col += vec3(0.14, 0.28, 0.54) * planet * 0.95;
        // White-balanced crisp solar reflection highlight (slight warm rim only at core)
        vec3 sunDir = normalize(vec3(0.76, 0.44, -0.48));
        float sunDot = max(0.0, dot(d, sunDir));
        col += vec3(0.98, 0.95, 0.92) * pow(sunDot, 20.0) * 1.3;
        col += vec3(1.0, 0.97, 0.92) * pow(sunDot, 180.0) * 7.5;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const rt = pmrem.fromScene(envScene, 0.03);
  skyGeo.dispose();
  skyMat.dispose();
  pmrem.dispose();
  return {
    texture: rt.texture,
    dispose: () => rt.dispose(),
  };
}

/**
 * Builds ONE chunky, flat-beveled Rev. 4.1 modular habitat ring segment (1/48th of the ring,
 * spanning ~91.5% of a 7.5° sector so adjacent segments leave deep 2.4 m recessed shadow joints).
 * Features flat-beveled Stellar (+X) & Boom (-X) sidewalls with true radial UVs, chunky beveled
 * outer keel cap, and Partial-D5 coffered inner-gallery shoulders framing the 46 m central bay.
 */
function createRingModuleGeometry(
  rOut: number,
  rIn: number,
  rCofferFloor: number,
  width: number,
  cofferHalfW: number,
  halfArcRad: number
): THREE.BufferGeometry {
  const hw = width / 2;
  const ch = 0.28; // crisp 2.8 m 45° armor corner chamfer
  const cw = cofferHalfW;

  // 12-vertex cross-section contour (CCW in (x, r) plane)
  const profile: Array<[number, number]> = [
    [hw - ch, rIn],
    [cw, rIn],
    [cw, rCofferFloor],
    [-cw, rCofferFloor],
    [-cw, rIn],
    [-hw + ch, rIn],
    [-hw, rIn + ch],
    [-hw, rOut - ch],
    [-hw + ch, rOut],
    [hw - ch, rOut],
    [hw, rOut - ch],
    [hw, rIn + ch],
  ];

  const pt = (x: number, r: number, a: number): [number, number, number] => [
    x,
    -Math.cos(a) * r,
    Math.sin(a) * r,
  ];

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const addQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number]
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  // Perimeter faces (separate vertices per face for razor-sharp hard-surface bevel normals!)
  const n = profile.length;
  for (let i = 0; i < n; i++) {
    const [x0, r0] = profile[i];
    const [x1, r1] = profile[(i + 1) % n];
    const q0 = pt(x0, r0, -halfArcRad);
    const q1 = pt(x1, r1, -halfArcRad);
    const q2 = pt(x1, r1, halfArcRad);
    const q3 = pt(x0, r0, halfArcRad);

    const isSidewall = Math.abs(x1 - x0) < 0.05;
    if (isSidewall) {
      // Radial UVs on Stellar (+X) & Boom (-X) faces so panel seams radiate cleanly from hub!
      const u0 = (r0 - rIn) / (rOut - rIn);
      const u1 = (r1 - rIn) / (rOut - rIn);
      addQuad(q0, q1, q2, q3, [u0, 0.05], [u1, 0.05], [u1, 0.42], [u0, 0.42]);
    } else {
      const u0 = (x0 + hw) / width;
      const u1 = (x1 + hw) / width;
      addQuad(q0, q1, q2, q3, [u0, 0.05], [u1, 0.05], [u1, 0.42], [u0, 0.42]);
    }
  }

  // Solid front & back radial end-cap bulkhead walls inside the deep inter-module expansion joints
  const contour2D = profile.map(([x, r]) => new THREE.Vector2(x, r));
  const capTris = THREE.ShapeUtils.triangulateShape(contour2D, []);
  for (const [a, flip] of [
    [-halfArcRad, false],
    [halfArcRad, true],
  ] as Array<[number, boolean]>) {
    const base = positions.length / 3;
    for (const [x, r] of profile) {
      positions.push(...pt(x, r, a));
      uvs.push((x + hw) / width, (r - rIn) / (rOut - rIn));
    }
    for (const [i0, i1, i2] of capTris) {
      if (flip) indices.push(base + i0, base + i2, base + i1);
      else indices.push(base + i0, base + i1, base + i2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Custom tapered 2-sided panel geometry in the XY plane with clean planar UVs [0..1].
 */
function createTaperedFinGeometry(
  x0: number,
  x1: number,
  yRoot: number,
  yTip0: number,
  yTip1: number,
  thickness = 0.26
): THREE.BufferGeometry {
  const hz = thickness / 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const addQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    u0 = 0,
    v0 = 0,
    u1 = 1,
    v1 = 1
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const sign = yTip0 >= yRoot ? 1 : -1;
  if (sign > 0) {
    addQuad([x0, yRoot, hz], [x1, yRoot, hz], [x1, yTip1, hz], [x0, yTip0, hz], 0, 0, 1, 1);
    addQuad([x1, yRoot, -hz], [x0, yRoot, -hz], [x0, yTip0, -hz], [x1, yTip1, -hz], 0, 0, 1, 1);
    addQuad([x0, yTip0, hz], [x1, yTip1, hz], [x1, yTip1, -hz], [x0, yTip0, -hz], 0, 1, 1, 1);
    addQuad([x0, yRoot, -hz], [x0, yRoot, hz], [x0, yTip0, hz], [x0, yTip0, -hz], 0, 0, 0, 1);
    addQuad([x1, yRoot, hz], [x1, yRoot, -hz], [x1, yTip1, -hz], [x1, yTip1, hz], 1, 0, 1, 1);
  } else {
    addQuad([x1, yRoot, hz], [x0, yRoot, hz], [x0, yTip0, hz], [x1, yTip1, hz], 0, 0, 1, 1);
    addQuad([x0, yRoot, -hz], [x1, yRoot, -hz], [x1, yTip1, -hz], [x0, yTip0, -hz], 0, 0, 1, 1);
    addQuad([x1, yTip1, hz], [x0, yTip0, hz], [x0, yTip0, -hz], [x1, yTip1, -hz], 0, 1, 1, 1);
    addQuad([x0, yRoot, hz], [x0, yRoot, -hz], [x0, yTip0, -hz], [x0, yTip0, hz], 0, 0, 0, 1);
    addQuad([x1, yRoot, -hz], [x1, yRoot, hz], [x1, yTip1, hz], [x1, yTip1, -hz], 1, 0, 1, 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Converts a ring coordinate (sectorFloat 1..48, laneFloat 0..5, radius) into
 * `rotatingRing` local 3D coordinates (X = spin axis +Stellar/-Boom, Y/Z = ring plane,
 * matching Ortho3DView + AxialRingView handedness: Spoke A = -Y / 6 o'clock,
 * Spoke B = +Z / 3 o'clock, Spoke C = +Y / 12 o'clock, Spoke D = -Z / 9 o'clock).
 */
export function ringCoordToOrbitLocal(
  sectorFloat: number,
  laneFloat: number,
  radius: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const phi = ((sectorFloat - 0.5) / SECTORS_COUNT) * Math.PI * 2;
  const x = ORBIT_RING_INTERIOR_WIDTH / 2 - (laneFloat + 0.5) * (ORBIT_RING_INTERIOR_WIDTH / 6);
  return out.set(x, -Math.cos(phi) * radius, Math.sin(phi) * radius);
}

// Module-level texture cache so switching to Orbit 3D is instant and avoids redundant decodes
const ORBIT_TEXTURE_FILES: Array<{ file: string; isColor: boolean }> = [
  { file: 'ring_hull_color.jpg', isColor: true },
  { file: 'ring_hull_normal.jpg', isColor: false },
  { file: 'ring_hull_roughness.jpg', isColor: false },
  { file: 'ring_hull_emissive.jpg', isColor: true },
  { file: 'hull_white_color.jpg', isColor: true },
  { file: 'hull_white_normal.jpg', isColor: false },
  { file: 'hull_white_roughness.jpg', isColor: false },
  { file: 'hull_dark_color.jpg', isColor: true },
  { file: 'hull_dark_normal.jpg', isColor: false },
  { file: 'hull_dark_roughness.jpg', isColor: false },
  { file: 'rad_loop2_color.jpg', isColor: true },
  { file: 'rad_loop2_normal.jpg', isColor: false },
  { file: 'rad_loop2_roughness.jpg', isColor: false },
  { file: 'rad_loop1_color.jpg', isColor: true },
  { file: 'rad_loop1_normal.jpg', isColor: false },
  { file: 'rad_loop1_roughness.jpg', isColor: false },
  { file: 'rad_loop3_color.jpg', isColor: true },
  { file: 'rad_loop3_normal.jpg', isColor: false },
  { file: 'rad_loop3_emissive.jpg', isColor: true },
  { file: 'skylight_pane.jpg', isColor: true },
  { file: 'ross128b_surface.jpg', isColor: true },
  { file: 'ross128b_roughness.jpg', isColor: false },
];

const sharedTexLoader = new THREE.TextureLoader();
const sharedTexCache = new Map<string, THREE.Texture>();
const sharedTexLoaded = new Set<string>();
const sharedTexWaiters = new Map<string, Set<() => void>>();

function getCachedTexture(
  url: string,
  isColor: boolean,
  onLoad?: () => void,
  registerCancel?: (cancel: () => void) => void
): THREE.Texture {
  const existing = sharedTexCache.get(url);
  if (existing) {
    if (onLoad) {
      if (sharedTexLoaded.has(url)) {
        onLoad();
      } else {
        let set = sharedTexWaiters.get(url);
        if (!set) {
          set = new Set();
          sharedTexWaiters.set(url, set);
        }
        set.add(onLoad);
        registerCancel?.(() => set?.delete(onLoad));
      }
    }
    return existing;
  }
  if (typeof document === 'undefined') {
    const data = new Uint8Array([200, 200, 200, 255]);
    const tex = new THREE.DataTexture(data, 1, 1);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    sharedTexCache.set(url, tex);
    sharedTexLoaded.add(url);
    onLoad?.();
    return tex;
  }
  if (onLoad) {
    const set = new Set<() => void>([onLoad]);
    sharedTexWaiters.set(url, set);
    registerCancel?.(() => set.delete(onLoad));
  }
  const tex = sharedTexLoader.load(url, () => {
    sharedTexLoaded.add(url);
    const waiters = sharedTexWaiters.get(url);
    if (waiters) {
      waiters.forEach((fn) => fn());
      waiters.clear();
      sharedTexWaiters.delete(url);
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  sharedTexCache.set(url, tex);
  return tex;
}

/**
 * Preloads all Orbit 3D PBR textures into the shared cache in the background
 * so switching into the Orbit 3D tab renders immediately with zero pop-in.
 */
export function preloadOrbitTextures(textureBaseUrl = './textures/station'): void {
  for (const entry of ORBIT_TEXTURE_FILES) {
    getCachedTexture(`${textureBaseUrl}/${entry.file}`, entry.isColor);
  }
}

/**
 * Builds the Rev. 4 Synthesis 3D exterior station model with substantial armored habitat ring,
 * white-balanced cool silver-white titanium & gunmetal steel PBR materials, skeletal truss bays
 * (zero plain dark boxes), framed & mullioned CSV-driven D4 skylights, live outer-rim tram lights,
 * quad external coolant trunks, and bright hub bearing + spoke socket collars.
 */
export function buildOrbitStationRig(
  locations: StationLocation[],
  textureBaseUrl = './textures/station',
  onTextureLoad?: () => void
): OrbitStationRig {
  const disposables = {
    geometries: [] as THREE.BufferGeometry[],
    materials: [] as THREE.Material[],
    textures: [] as THREE.Texture[],
  };
  const cancelWaiters: Array<() => void> = [];
  const registerCancel = (fn: () => void) => {
    cancelWaiters.push(fn);
  };
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.materials.push(m);
    return m;
  };
  const enableShadow = <T extends THREE.Object3D>(obj: T, cast = true, receive = true): T => {
    obj.castShadow = cast;
    obj.receiveShadow = receive;
    return obj;
  };

  const loadTex = (
    file: string,
    repeatX = 1,
    repeatY = 1,
    isColor = false,
    clamp = false
  ): THREE.Texture => {
    const url = `${textureBaseUrl}/${file}`;
    const needsClone = repeatX !== 1 || repeatY !== 1 || clamp;
    if (!needsClone) {
      return getCachedTexture(url, isColor, onTextureLoad, registerCancel);
    }
    let cloned: THREE.Texture | null = null;
    const base = getCachedTexture(
      url,
      isColor,
      () => {
        if (cloned) {
          cloned.source = base.source;
          cloned.needsUpdate = true;
        }
        onTextureLoad?.();
      },
      registerCancel
    );
    cloned = base.clone();
    cloned.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    cloned.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    cloned.repeat.set(repeatX, repeatY);
    cloned.needsUpdate = true;
    disposables.textures.push(cloned);
    return cloned;
  };

  // =========================================================================
  // WHITE-BALANCED AEROSPACE PBR MATERIALS
  // =========================================================================
  const ringHullMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('ring_hull_color.jpg', 1, 1, true),
      normalMap: loadTex('ring_hull_normal.jpg', 1, 1, false),
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: loadTex('ring_hull_roughness.jpg', 1, 1, false),
      emissiveMap: loadTex('ring_hull_emissive.jpg', 1, 1, true),
      emissive: new THREE.Color(0xfff0d4),
      emissiveIntensity: 0.48,
      metalness: 0.22,
      roughness: 0.56,
      envMapIntensity: 0.95,
    })
  );

  const whiteHullMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('hull_white_color.jpg', 2, 2, true),
      normalMap: loadTex('hull_white_normal.jpg', 2, 2, false),
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: loadTex('hull_white_roughness.jpg', 2, 2, false),
      metalness: 0.22,
      roughness: 0.52,
      envMapIntensity: 0.95,
    })
  );

  const cryoSphereMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('hull_white_color.jpg', 2, 1, true),
      normalMap: loadTex('hull_white_normal.jpg', 2, 1, false),
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughnessMap: loadTex('hull_white_roughness.jpg', 2, 1, false),
      color: new THREE.Color(0xf0f4fa),
      metalness: 0.22,
      roughness: 0.40,
      envMapIntensity: 1.0,
    })
  );

  // Lifted weathered gunmetal steel (metallic speculars remain legible instead of pitch-black!)
  const darkHullMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('hull_dark_color.jpg', 2, 2, true),
      normalMap: loadTex('hull_dark_normal.jpg', 2, 2, false),
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: loadTex('hull_dark_roughness.jpg', 2, 2, false),
      metalness: 0.58,
      roughness: 0.48,
      envMapIntensity: 1.15,
    })
  );

  const trussMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xa6b1bf),
      roughness: 0.38,
      metalness: 0.72,
      envMapIntensity: 1.15,
    })
  );

  const finFrameMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xd0d8e4),
      roughness: 0.30,
      metalness: 0.68,
      envMapIntensity: 1.25,
    })
  );

  const loop2Mat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('rad_loop2_color.jpg', 3, 5, true),
      normalMap: loadTex('rad_loop2_normal.jpg', 3, 5, false),
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughnessMap: loadTex('rad_loop2_roughness.jpg', 3, 5, false),
      metalness: 0.44,
      roughness: 0.46,
      envMapIntensity: 1.15,
    })
  );

  const loop1Mat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('rad_loop1_color.jpg', 2, 5, true),
      normalMap: loadTex('rad_loop1_normal.jpg', 2, 5, false),
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: loadTex('rad_loop1_roughness.jpg', 2, 5, false),
      metalness: 0.24,
      roughness: 0.42,
      envMapIntensity: 1.05,
    })
  );

  const loop3Mat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('rad_loop3_color.jpg', 4, 2, true),
      normalMap: loadTex('rad_loop3_normal.jpg', 4, 2, false),
      normalScale: new THREE.Vector2(1.15, 1.15),
      emissiveMap: loadTex('rad_loop3_emissive.jpg', 4, 1, true),
      emissive: new THREE.Color(0x8c3418),
      emissiveIntensity: 0.16,
      metalness: 0.46,
      roughness: 0.48,
      envMapIntensity: 1.15,
    })
  );

  // Framed, mullioned D4 skylight glass material (replaces flat white sticker slabs!)
  const skylightTex = loadTex('skylight_pane.jpg', 1, 1, true, true);
  const skylightMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: skylightTex,
      emissiveMap: skylightTex,
      emissive: new THREE.Color(0xffe8c2),
      emissiveIntensity: 0.95,
      roughness: 0.25,
      metalness: 0.2,
    })
  );

  const redGlowTex = createSoftGlowTexture('rgba(255, 95, 70, 1.0)', 'rgba(255, 35, 15, 0.38)');
  const cyanGlowTex = createSoftGlowTexture('rgba(130, 235, 255, 1.0)', 'rgba(40, 185, 255, 0.35)');
  const warmGlowTex = createSoftGlowTexture('rgba(255, 230, 185, 0.82)', 'rgba(255, 188, 105, 0.22)');
  const amberGlowTex = createSoftGlowTexture('rgba(255, 185, 70, 1.0)', 'rgba(255, 120, 20, 0.35)');
  disposables.textures.push(redGlowTex, cyanGlowTex, warmGlowTex, amberGlowTex);

  const strobes: Array<{ sprite: THREE.Sprite; phase: number; baseScale: number }> = [];
  const addStrobe = (
    parent: THREE.Group,
    tex: THREE.Texture,
    x: number,
    y: number,
    z: number,
    scale: number,
    phase = 0
  ) => {
    const mat = trackMat(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const sp = new THREE.Sprite(mat);
    sp.position.set(x, y, z);
    sp.scale.set(scale, scale, 1);
    parent.add(sp);
    strobes.push({ sprite: sp, phase, baseScale: scale });
  };

  const root = new THREE.Group();
  const rotatingRing = new THREE.Group();
  const despunCore = new THREE.Group();
  const trrjMast = new THREE.Group();
  const inertialBackdrop = new THREE.Group();
  root.add(rotatingRing, despunCore, trrjMast, inertialBackdrop);

  // =========================================================================
  // INSTANCED STRUT COLLECTOR (batches 2,000+ trusses, pipes, cradles & cages into 3 draw calls!)
  // =========================================================================
  interface StrutDef {
    a: THREE.Vector3;
    b: THREE.Vector3;
    thick: number;
  }
  const makeStrutCollector = (mat: THREE.Material) => {
    const list: StrutDef[] = [];
    const add = (
      x1: number,
      y1: number,
      z1: number,
      x2: number,
      y2: number,
      z2: number,
      thick = 0.14
    ) => {
      list.push({ a: new THREE.Vector3(x1, y1, z1), b: new THREE.Vector3(x2, y2, z2), thick });
    };
    const addBoxTrussX = (x0: number, x1: number, hw: number, bays: number, thick = 0.13) => {
      for (const sy of [-hw, hw]) {
        for (const sz of [-hw, hw]) {
          add(x0, sy, sz, x1, sy, sz, thick * 1.3);
        }
      }
      for (let i = 0; i <= bays; i++) {
        const x = x0 + ((x1 - x0) * i) / bays;
        add(x, -hw, -hw, x, hw, -hw, thick);
        add(x, hw, -hw, x, hw, hw, thick);
        add(x, hw, hw, x, -hw, hw, thick);
        add(x, -hw, hw, x, -hw, -hw, thick);
        if (i < bays) {
          const xn = x0 + ((x1 - x0) * (i + 1)) / bays;
          for (const sy of [-hw, hw]) {
            add(x, sy, -hw, xn, sy, hw, thick * 0.82);
            add(x, sy, hw, xn, sy, -hw, thick * 0.82);
          }
          for (const sz of [-hw, hw]) {
            add(x, -hw, sz, xn, hw, sz, thick * 0.82);
            add(x, hw, sz, xn, -hw, sz, thick * 0.82);
          }
        }
      }
    };
    const addBoxTrussZ = (
      cx: number,
      cy: number,
      z0: number,
      z1: number,
      hx: number,
      hy: number,
      bays: number,
      thick = 0.11
    ) => {
      for (const sx of [-hx, hx]) {
        for (const sy of [-hy, hy]) {
          add(cx + sx, cy + sy, z0, cx + sx, cy + sy, z1, thick * 1.25);
        }
      }
      for (let i = 0; i <= bays; i++) {
        const z = z0 + ((z1 - z0) * i) / bays;
        add(cx - hx, cy - hy, z, cx + hx, cy - hy, z, thick);
        add(cx + hx, cy - hy, z, cx + hx, cy + hy, z, thick);
        add(cx + hx, cy + hy, z, cx - hx, cy + hy, z, thick);
        add(cx - hx, cy + hy, z, cx - hx, cy - hy, z, thick);
        if (i < bays) {
          const zn = z0 + ((z1 - z0) * (i + 1)) / bays;
          for (const sy of [-hy, hy]) {
            add(cx - hx, cy + sy, z, cx + hx, cy + sy, zn, thick * 0.8);
            add(cx + hx, cy + sy, z, cx - hx, cy + sy, zn, thick * 0.8);
          }
          for (const sx of [-hx, hx]) {
            add(cx + sx, cy - hy, z, cx + sx, cy + hy, zn, thick * 0.8);
            add(cx + sx, cy + hy, z, cx + sx, cy - hy, zn, thick * 0.8);
          }
        }
      }
    };
    const buildMesh = (target: THREE.Group) => {
      if (list.length === 0) return;
      const geo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
      const inst = enableShadow(new THREE.InstancedMesh(geo, mat, list.length), true, true);
      const dummy = new THREE.Object3D();
      const up = new THREE.Vector3(0, 1, 0);
      const dir = new THREE.Vector3();
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        dir.subVectors(s.b, s.a);
        const len = dir.length();
        if (len < 1e-4) continue;
        dummy.position.copy(s.a).add(s.b).multiplyScalar(0.5);
        dummy.quaternion.setFromUnitVectors(up, dir.normalize());
        dummy.scale.set(s.thick, len, s.thick);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      target.add(inst);
    };
    return { add, addBoxTrussX, addBoxTrussZ, buildMesh };
  };

  const ringStruts = makeStrutCollector(trussMat);
  const despunStruts = makeStrutCollector(trussMat);
  const trrjStruts = makeStrutCollector(finFrameMat);

  /** Banded cryo-sphere + optional anchor pipe cradle tying it solidly into parent structure. */
  const sphereBaseGeo = trackGeo(new THREE.SphereGeometry(1, 18, 14));
  const bandBaseGeo = trackGeo(new THREE.TorusGeometry(1.02, 0.055, 6, 20));
  const addBandedCryoSphere = (
    parent: THREE.Group,
    x: number,
    y: number,
    z: number,
    radius: number,
    strutTarget?: ReturnType<typeof makeStrutCollector>,
    anchor?: [number, number, number]
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.scale.setScalar(radius);
    grp.add(enableShadow(new THREE.Mesh(sphereBaseGeo, cryoSphereMat)));
    const b1 = new THREE.Mesh(bandBaseGeo, darkHullMat);
    const b2 = new THREE.Mesh(bandBaseGeo, darkHullMat);
    b2.rotation.y = Math.PI / 2;
    grp.add(b1, b2);
    parent.add(grp);

    if (strutTarget && anchor) {
      strutTarget.add(x, y, z, anchor[0], anchor[1], anchor[2], Math.max(0.16, radius * 0.14));
      strutTarget.add(x - radius * 0.55, y, z, anchor[0] - radius * 0.35, anchor[1], anchor[2], 0.11);
      strutTarget.add(x + radius * 0.55, y, z, anchor[0] + radius * 0.35, anchor[1], anchor[2], 0.11);
    }
  };

  const buildDetailedShip = (scaleLen: number, radius: number, hullMat: THREE.Material): THREE.Group => {
    const ship = new THREE.Group();
    const L = scaleLen;
    const R = radius;
    const pts = [
      new THREE.Vector2(0.05, -L * 0.5),
      new THREE.Vector2(R * 0.42, -L * 0.46),
      new THREE.Vector2(R * 0.46, -L * 0.39),
      new THREE.Vector2(R * 0.88, -L * 0.32),
      new THREE.Vector2(R * 1.0, -L * 0.28),
      new THREE.Vector2(R * 1.0, -L * 0.06),
      new THREE.Vector2(R * 0.84, -L * 0.04),
      new THREE.Vector2(R * 0.84, L * 0.16),
      new THREE.Vector2(R * 0.96, L * 0.19),
      new THREE.Vector2(R * 0.96, L * 0.26),
      new THREE.Vector2(R * 0.55, L * 0.30),
      new THREE.Vector2(R * 0.52, L * 0.38),
      new THREE.Vector2(R * 0.92, L * 0.50),
      new THREE.Vector2(R * 0.78, L * 0.50),
      new THREE.Vector2(R * 0.35, L * 0.38),
    ];
    const hullGeo = trackGeo(new THREE.LatheGeometry(pts, 18));
    hullGeo.rotateZ(-Math.PI / 2);
    ship.add(enableShadow(new THREE.Mesh(hullGeo, hullMat)));

    const bellGeo = trackGeo(new THREE.CylinderGeometry(R * 0.54, R * 0.96, L * 0.15, 16)).rotateZ(Math.PI / 2);
    const bell = enableShadow(new THREE.Mesh(bellGeo, darkHullMat));
    bell.position.x = L * 0.425;
    ship.add(bell);

    for (const cx of [-L * 0.22, -L * 0.10, L * 0.22]) {
      const collar = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(R * 1.03, R * 0.075, 6, 18)).rotateY(Math.PI / 2),
        darkHullMat
      );
      collar.position.x = cx;
      ship.add(collar);
    }

    // 4 longitudinal spine conduit rails along the spacecraft barrel
    const railGeo = trackGeo(new THREE.BoxGeometry(L * 0.52, R * 0.11, R * 0.11));
    for (const [ry, rz] of [
      [R * 0.96, 0],
      [-R * 0.96, 0],
      [0, R * 0.96],
      [0, -R * 0.96],
    ]) {
      const rail = new THREE.Mesh(railGeo, darkHullMat);
      rail.position.set(-L * 0.02, ry, rz);
      ship.add(rail);
    }

    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      addBandedCryoSphere(ship, L * 0.06, Math.cos(a) * R * 1.15, Math.sin(a) * R * 1.15, R * 0.44);
    }
    return ship;
  };

  const TAN_CONE = Math.tan((13.7 * Math.PI) / 180);

  // =========================================================================
  // 1. REV. 4.1 ARMORED HABITAT RING (R_OUT=23.2, R_IN=19.6, W=8.0 -> 36 m × 80 m):
  //    48 CHUNKY FLAT-BEVELED MODULAR HULL SEGMENTS, DEEP INTER-MODULE JOINTS,
  //    48-BAY COFFERED PARTIAL-D5 GALLERY, RECESSED CSV D4 SKYLIGHTS & SPOKE SOCKETS
  // =========================================================================
  {
    const R_OUT = ORBIT_RING_R_OUT;
    const R_IN = ORBIT_RING_R_IN;
    const R_COFFER = ORBIT_RING_COFFER_FLOOR_R;
    const W = ORBIT_RING_WIDTH;
    const COFFER_HW = 2.3; // 46 m wide central coffer bay (17 m Partial-D5 utility shoulders per side!)
    const sectorArc = (Math.PI * 2) / SECTORS_COUNT;

    // 1A. Recessed dark gunmetal structural spine core underneath the 48 modules (forms deep 2.4 m shadowed joints + coffer bay floors!)
    const coreW = W - 0.34;
    const coreProfile = [
      new THREE.Vector2(R_IN + 0.18, -coreW / 2),
      new THREE.Vector2(R_OUT - 0.28, -coreW / 2),
      new THREE.Vector2(R_OUT - 0.28, coreW / 2),
      new THREE.Vector2(R_IN + 0.18, coreW / 2),
      new THREE.Vector2(R_IN + 0.18, COFFER_HW - 0.04),
      new THREE.Vector2(R_COFFER + 0.04, COFFER_HW - 0.04),
      new THREE.Vector2(R_COFFER + 0.04, -COFFER_HW + 0.04),
      new THREE.Vector2(R_IN + 0.18, -COFFER_HW + 0.04),
      new THREE.Vector2(R_IN + 0.18, -coreW / 2),
    ];
    const coreGeo = trackGeo(new THREE.LatheGeometry(coreProfile, 96));
    coreGeo.rotateZ(-Math.PI / 2);
    rotatingRing.add(enableShadow(new THREE.Mesh(coreGeo, darkHullMat)));

    // 1B. 48 Chunky Flat-Beveled Modular Hull Segments (1 single InstancedMesh draw call, aligned 1:1 to Sectors 01..48!)
    const modGeo = trackGeo(
      createRingModuleGeometry(R_OUT, R_IN, R_COFFER, W, COFFER_HW, sectorArc * 0.458)
    );
    const modInst = enableShadow(new THREE.InstancedMesh(modGeo, ringHullMat, SECTORS_COUNT), true, true);
    modInst.name = 'habitat-ring-48-modules';

    // 1C. 48 Uniform Coffer Cross-Bulkhead Arches + Recessed Coffer Floor Ribs + Selective Flush Sidewall Utility Recesses
    const cofferArchGeo = trackGeo(new THREE.BoxGeometry(COFFER_HW * 2 + 0.14, R_COFFER - R_IN + 0.08, 0.36));
    const cofferArchInst = enableShadow(new THREE.InstancedMesh(cofferArchGeo, whiteHullMat, SECTORS_COUNT), true, true);

    const cofferFloorRibGeo = trackGeo(new THREE.BoxGeometry(COFFER_HW * 1.92, 0.14, 0.24));
    const cofferFloorRibInst = enableShadow(
      new THREE.InstancedMesh(cofferFloorRibGeo, darkHullMat, SECTORS_COUNT),
      false,
      true
    );

    // Selective flush dark equipment / airlock recesses on Stellar (+X) sidewall & outer rim (breaks repetition cleanly!)
    const recessGeo = trackGeo(new THREE.BoxGeometry(0.14, 1.35, 1.15));
    const recessInst = enableShadow(new THREE.InstancedMesh(recessGeo, darkHullMat, 32), false, true);
    let recessCount = 0;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < SECTORS_COUNT; i++) {
      // Sector (i+1) center angle phi matches ringCoordToOrbitLocal(i + 1, ...)
      const phiMid = ((i + 0.5) / SECTORS_COUNT) * Math.PI * 2;
      dummy.position.set(0, 0, 0);
      dummy.rotation.set(-phiMid, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      modInst.setMatrixAt(i, dummy.matrix);

      // Coffer cross-bulkhead arch at sector seam i -> creates 48 crisp uniform deep inner gallery bays!
      const phiSeam = (i / SECTORS_COUNT) * Math.PI * 2;
      const rArch = (R_IN + R_COFFER) * 0.5;
      dummy.position.set(0, -Math.cos(phiSeam) * rArch, Math.sin(phiSeam) * rArch);
      dummy.rotation.set(-phiSeam, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cofferArchInst.setMatrixAt(i, dummy.matrix);

      // Recessed dark architectural cross-rib at mid-bay floor (R_COFFER - 0.04)
      dummy.position.set(0, -Math.cos(phiMid) * (R_COFFER - 0.04), Math.sin(phiMid) * (R_COFFER - 0.04));
      dummy.rotation.set(-phiMid, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cofferFloorRibInst.setMatrixAt(i, dummy.matrix);

      // Varied recessed dark technical bays along the Stellar (+X) flat-beveled sidewall
      if (i % 3 !== 1 && recessCount < 32) {
        const rSlot = i % 2 === 0 ? (R_OUT + R_IN) * 0.5 + 0.35 : (R_OUT + R_IN) * 0.5 - 0.35;
        dummy.position.set(W / 2 - 0.02, -Math.cos(phiMid) * rSlot, Math.sin(phiMid) * rSlot);
        dummy.rotation.set(-phiMid, 0, 0);
        dummy.scale.set(1, i % 4 === 0 ? 1.15 : 0.78, i % 5 === 0 ? 1.25 : 0.82);
        dummy.updateMatrix();
        recessInst.setMatrixAt(recessCount++, dummy.matrix);
      }

      if (i % 8 === 0) {
        ringStruts.add(
          W * 0.36,
          -Math.cos(phiSeam) * R_OUT,
          Math.sin(phiSeam) * R_OUT,
          W * 0.36,
          -Math.cos(phiSeam) * (R_OUT + 1.05),
          Math.sin(phiSeam) * (R_OUT + 1.05),
          0.055
        );
      }
    }
    modInst.instanceMatrix.needsUpdate = true;
    cofferArchInst.instanceMatrix.needsUpdate = true;
    cofferFloorRibInst.instanceMatrix.needsUpdate = true;
    recessInst.count = recessCount;
    recessInst.instanceMatrix.needsUpdate = true;
    rotatingRing.add(modInst, cofferArchInst, cofferFloorRibInst, recessInst);

    // Twin continuous inner-rim Partial-D5 structural gallery girders + recessed coffer crane/service rails
    for (const sx of [-1, 1]) {
      const rimGirder = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(R_IN + 0.08, 0.11, 6, 96)).rotateY(Math.PI / 2),
        darkHullMat
      );
      rimGirder.position.x = sx * (COFFER_HW - 0.04);
      const floorRail = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(R_COFFER - 0.14, 0.06, 6, 96)).rotateY(Math.PI / 2),
        trussMat
      );
      floorRail.position.x = sx * 1.12;
      rotatingRing.add(rimGirder, floorRail);
    }

    // Subtle outer-rim Deck 1 Tramway telemetry track strip (Lane D on outer keel!)
    const tramTrackGeo = trackGeo(new THREE.TorusGeometry(R_OUT + 0.03, 0.045, 6, 96)).rotateY(Math.PI / 2);
    const tramTrack = new THREE.Mesh(tramTrackGeo, darkHullMat);
    tramTrack.position.x = ORBIT_RING_INTERIOR_WIDTH / 2 - 3.5 * (ORBIT_RING_INTERIOR_WIDTH / 6);
    rotatingRing.add(tramTrack);

    // CSV-Driven FRAMED & MULLIONED D4 Skylights recessed at the bottom of the matching Coffer Bays (R = R_COFFER!)
    const skylightLocs = locations.filter(
      (l) =>
        l.zone === 'ring' &&
        l.layer !== 'artery' &&
        l.layer !== 'marker' &&
        (l.deckEnd === 4 || l.deckStart === 4) &&
        (isOpenSpace(l) || l.layer === 'atrium')
    );
    const tmpPos = new THREE.Vector3();
    const skyGlassGeo = trackGeo(new THREE.PlaneGeometry(1, 1));
    skyGlassGeo.rotateX(Math.PI / 2); // face radially inward (+Y at phi=0 after Rx(π - phi))
    const skyFrameGeo = trackGeo(new THREE.BoxGeometry(1, 0.16, 1));

    for (const loc of skylightLocs) {
      const secs = expandSectors(loc.sectorStart, loc.sectorEnd);
      const lanes = expandLanes(loc.laneStart, loc.laneEnd);
      if (secs.length === 0 || lanes.length === 0) continue;
      const laneLo = laneIndex(lanes[0]);
      const laneHi = laneIndex(lanes[lanes.length - 1]);
      // Clamp skylight axial bounds cleanly inside the 46 m coffer bay width (±2.12)
      const laneW = ORBIT_RING_INTERIOR_WIDTH / 6;
      const rawXHi = ORBIT_RING_INTERIOR_WIDTH / 2 - laneLo * laneW;
      const rawXLo = ORBIT_RING_INTERIOR_WIDTH / 2 - (laneHi + 1) * laneW;
      const xLo = Math.max(-COFFER_HW + 0.18, rawXLo);
      const xHi = Math.min(COFFER_HW - 0.18, rawXHi);
      const midX = xHi > xLo + 0.35 ? (xLo + xHi) * 0.5 : Math.max(-COFFER_HW + 0.55, Math.min(COFFER_HW - 0.55, (rawXLo + rawXHi) * 0.5));
      const spanW = xHi > xLo + 0.35 ? Math.max(0.76, (xHi - xLo) * 0.86) : 0.86;
      const isMajor = loc.id === 'admin-plaza-park' || secs.length >= 2;

      for (const sec of secs) {
        const phi = ((sec - 0.5) / SECTORS_COUNT) * Math.PI * 2;
        const rBezel = R_COFFER - 0.02;
        const rPane = R_COFFER - 0.11;
        const rHalo = R_COFFER - 0.36;

        // Dark metallic recessed bezel frame seated right on the coffer bay floor
        tmpPos.set(midX, -Math.cos(phi) * rBezel, Math.sin(phi) * rBezel);
        const bezel = new THREE.Mesh(skyFrameGeo, darkHullMat);
        bezel.position.copy(tmpPos);
        bezel.rotation.set(Math.PI - phi, 0, 0);
        bezel.scale.set(spanW + 0.22, 1, 2.02);
        rotatingRing.add(bezel);

        // Mullioned glowing skylight pane flush inside bezel
        tmpPos.set(midX, -Math.cos(phi) * rPane, Math.sin(phi) * rPane);
        const pane = new THREE.Mesh(skyGlassGeo, skylightMat);
        pane.position.copy(tmpPos);
        pane.rotation.set(Math.PI - phi, 0, 0);
        pane.scale.set(spanW, 1, 1.82);
        rotatingRing.add(pane);

        // Subtle warm recessed coffer-bay glow halo
        const glowSp = new THREE.Sprite(
          trackMat(
            new THREE.SpriteMaterial({
              map: warmGlowTex,
              transparent: true,
              opacity: isMajor ? 0.42 : 0.30,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            })
          )
        );
        tmpPos.set(midX, -Math.cos(phi) * rHalo, Math.sin(phi) * rHalo);
        glowSp.position.copy(tmpPos);
        const gs = isMajor ? 2.6 : 1.9;
        glowSp.scale.set(gs, gs, 1);
        rotatingRing.add(glowSp);
      }
    }

    // 30 m Transfer Ring (crisp white-titanium torus + beveled cylindrical airlock collars!)
    const trGeo = trackGeo(new THREE.TorusGeometry(ORBIT_TRANSFER_R, 0.58, 14, 48)).rotateY(Math.PI / 2);
    const trMesh = enableShadow(new THREE.Mesh(trGeo, whiteHullMat));
    trMesh.position.set(ORBIT_TRANSFER_X, 0, 0);
    rotatingRing.add(trMesh);

    const trRim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(ORBIT_TRANSFER_R + 0.58, 0.12, 8, 48)).rotateY(Math.PI / 2),
      darkHullMat
    );
    trRim.position.set(ORBIT_TRANSFER_X, 0, 0);
    rotatingRing.add(trRim);

    // Bright White-Titanium & Gunmetal Central Hub Bearing Housing (no longer a pitch-black drum!)
    const hubProfile = [
      new THREE.Vector2(2.0, -3.9),
      new THREE.Vector2(2.9, -3.4),
      new THREE.Vector2(2.9, -1.6),
      new THREE.Vector2(3.3, -1.4),
      new THREE.Vector2(3.3, 1.4),
      new THREE.Vector2(2.9, 1.6),
      new THREE.Vector2(2.9, 3.8),
      new THREE.Vector2(2.2, 4.4),
    ];
    const hubGeo = trackGeo(new THREE.LatheGeometry(hubProfile, 28)).rotateZ(-Math.PI / 2);
    rotatingRing.add(enableShadow(new THREE.Mesh(hubGeo, whiteHullMat)));

    // Gunmetal rotary bearing bands + concentric Stellar-facing axial docking bore on Hub
    for (const hx of [-2.6, 0.0, 2.6]) {
      const band = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(hx === 0 ? 3.35 : 2.95, 0.18, 8, 28)).rotateY(Math.PI / 2),
        darkHullMat
      );
      band.position.x = hx;
      rotatingRing.add(band);
    }
    const hubFaceRim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(2.1, 0.22, 8, 24)).rotateY(Math.PI / 2),
      darkHullMat
    );
    hubFaceRim.position.x = 4.42;
    const hubBore = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.85, 1.85, 0.3, 24)).rotateZ(Math.PI / 2),
      darkHullMat
    );
    hubBore.position.x = 4.3;
    rotatingRing.add(hubFaceRim, hubBore);

    // 4 Open-Lattice Spokes matching Ortho3DView / AxialRingView handedness (A=-Y, B=+Z, C=+Y, D=-Z)
    const spokeAngles = [Math.PI, Math.PI / 2, 0, (3 * Math.PI) / 2];
    const airlockGeo = trackGeo(new THREE.CylinderGeometry(0.62, 0.78, 1.35, 8)).rotateZ(Math.PI / 2);
    const socketGeo = trackGeo(new THREE.CylinderGeometry(1.05, 1.35, 1.4, 8));
    const ringSocketRecessGeo = trackGeo(new THREE.BoxGeometry(2.8, 0.9, 2.4));
    const ringSocketFlangeGeo = trackGeo(new THREE.BoxGeometry(3.8, 0.55, 3.2));
    const trLinkGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.32, ORBIT_TRANSFER_X - 0.5, 10)).rotateZ(Math.PI / 2);

    for (let si = 0; si < 4; si++) {
      const a = spokeAngles[si];
      const cy = Math.cos(a);
      const cz = Math.sin(a);
      const py = -cz;
      const pz = cy;
      const isSpokeD = si === 3;
      const hw = isSpokeD ? 0.94 : 0.64;
      const bays = 10;
      const r0 = 3.1;
      const r1 = R_COFFER - 0.05;

      // Radial Hub-to-Spoke mounting socket collar + Recessed Dark Spoke Entry Socket framed by bright bulkhead flange
      const socket = enableShadow(new THREE.Mesh(socketGeo, darkHullMat));
      socket.position.set(0, cy * 3.35, cz * 3.35);
      socket.rotation.x = a;
      const sockFlange = enableShadow(new THREE.Mesh(ringSocketFlangeGeo, whiteHullMat));
      sockFlange.position.set(0, cy * (R_IN + 0.25), cz * (R_IN + 0.25));
      sockFlange.rotation.x = a;
      const sockRecess = enableShadow(new THREE.Mesh(ringSocketRecessGeo, darkHullMat));
      sockRecess.position.set(0, cy * (R_IN + 0.55), cz * (R_IN + 0.55));
      sockRecess.rotation.x = a;
      rotatingRing.add(socket, sockFlange, sockRecess);

      // Pressurized central elevator tube
      const tubeGeo = trackGeo(new THREE.CylinderGeometry(0.36, 0.36, r1 - r0, 12));
      const tube = enableShadow(new THREE.Mesh(tubeGeo, whiteHullMat));
      tube.position.set(0, cy * ((r0 + r1) / 2), cz * ((r0 + r1) / 2));
      tube.rotation.x = a;
      rotatingRing.add(tube);

      // Structural axial transfer link & diagonal truss braces tying Transfer Ring (x=+4.8) solidly into Hub & Spokes!
      const trLink = enableShadow(new THREE.Mesh(trLinkGeo, whiteHullMat));
      trLink.position.set((ORBIT_TRANSFER_X + 0.3) / 2, cy * ORBIT_TRANSFER_R, cz * ORBIT_TRANSFER_R);
      rotatingRing.add(trLink);
      ringStruts.add(
        0.4,
        cy * (ORBIT_TRANSFER_R + 1.25),
        cz * (ORBIT_TRANSFER_R + 1.25),
        ORBIT_TRANSFER_X - 0.3,
        cy * ORBIT_TRANSFER_R,
        cz * ORBIT_TRANSFER_R,
        0.13
      );
      ringStruts.add(
        ORBIT_TRANSFER_X - 0.2,
        cy * 2.1,
        cz * 2.1,
        ORBIT_TRANSFER_X,
        cy * ORBIT_TRANSFER_R,
        cz * ORBIT_TRANSFER_R,
        0.14
      );

      // Clean beveled octagonal pressurized shuttle airlock collar on Transfer Ring
      const airlock = enableShadow(new THREE.Mesh(airlockGeo, whiteHullMat));
      airlock.position.set(ORBIT_TRANSFER_AIRLOCK_X, cy * ORBIT_TRANSFER_R, cz * ORBIT_TRANSFER_R);
      const airlockRing = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.64, 0.09, 6, 12)).rotateY(Math.PI / 2),
        darkHullMat
      );
      airlockRing.position.set(6.1, cy * ORBIT_TRANSFER_R, cz * ORBIT_TRANSFER_R);
      rotatingRing.add(airlock, airlockRing);

      addStrobe(
        rotatingRing,
        isSpokeD ? amberGlowTex : cyanGlowTex,
        6.25,
        cy * ORBIT_TRANSFER_R,
        cz * ORBIT_TRANSFER_R,
        1.45,
        si * 1.4
      );

      for (const sx of [-hw, hw]) {
        for (const st of [-hw, hw]) {
          ringStruts.add(
            sx,
            cy * r0 + py * st,
            cz * r0 + pz * st,
            sx,
            cy * r1 + py * st,
            cz * r1 + pz * st,
            isSpokeD ? 0.145 : 0.11
          );
        }
      }
      for (let b = 0; b <= bays; b++) {
        const r = r0 + ((r1 - r0) * b) / bays;
        const rn = r0 + ((r1 - r0) * (b + 1)) / bays;
        ringStruts.add(-hw, cy * r - py * hw, cz * r - pz * hw, hw, cy * r - py * hw, cz * r - pz * hw, 0.1);
        ringStruts.add(hw, cy * r - py * hw, cz * r - pz * hw, hw, cy * r + py * hw, cz * r + pz * hw, 0.1);
        ringStruts.add(hw, cy * r + py * hw, cz * r + pz * hw, -hw, cy * r + py * hw, cz * r + pz * hw, 0.1);
        ringStruts.add(-hw, cy * r + py * hw, cz * r + pz * hw, -hw, cy * r - py * hw, cz * r - pz * hw, 0.1);
        if (b < bays) {
          for (const sx of [-hw, hw]) {
            ringStruts.add(sx, cy * r - py * hw, cz * r - pz * hw, sx, cy * rn + py * hw, cz * rn + pz * hw, 0.085);
            ringStruts.add(sx, cy * r + py * hw, cz * r + pz * hw, sx, cy * rn - py * hw, cz * rn - pz * hw, 0.085);
          }
        }
      }
    }

    // Spoke D (-Z) Lower-g Industrial & Fuel Complex (slimmed chamfered bays + skeletal gantry rails!)
    const cargoPlat = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.8, 3.2, 2.0)), darkHullMat));
    cargoPlat.position.set(1.2, 0, -4.5);
    rotatingRing.add(cargoPlat);
    ringStruts.addBoxTrussZ(0, 0, -5.4, -18.8, 1.05, 1.05, 7, 0.11);

    // Mid-Spoke Lower-g Cargo Transfer Bays (0.30–0.55 g, beveled octagonal pressurized cargo pods!)
    const whPodGeo = trackGeo(new THREE.CylinderGeometry(0.95, 0.95, 2.4, 8)).rotateZ(Math.PI / 2);
    const whCapGeo = trackGeo(new THREE.TorusGeometry(0.98, 0.1, 6, 8)).rotateY(Math.PI / 2);
    for (const zPos of [-7.4, -9.6, -11.8]) {
      for (const sy of [-1, 1]) {
        const pod = enableShadow(new THREE.Mesh(whPodGeo, whiteHullMat));
        pod.position.set(-0.25, sy * 1.95, zPos);
        const capA = new THREE.Mesh(whCapGeo, darkHullMat);
        capA.position.set(-1.15, sy * 1.95, zPos);
        const capB = new THREE.Mesh(whCapGeo, darkHullMat);
        capB.position.set(0.65, sy * 1.95, zPos);
        rotatingRing.add(pod, capA, capB);
        ringStruts.add(-0.25, sy * 1.0, zPos, -0.25, sy * 1.5, zPos, 0.18);
      }
    }

    // Outer-Spoke Banded Centrifugal D-T Cryo-Spheres & HVDC Pods (0.60–0.85 g)
    for (const zPos of [-14.0, -16.1, -18.1]) {
      for (const sy of [-1, 1]) {
        addBandedCryoSphere(rotatingRing, -0.45, sy * 2.0, zPos, 0.92, ringStruts, [-0.45, sy * 0.9, zPos]);
      }
    }
    const hvdcPod = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.3, 1.6, 5.4)), darkHullMat));
    hvdcPod.position.set(-1.9, 0, -16.1);
    rotatingRing.add(hvdcPod);

    // Opposite Spoke B (+Z) compact trim ballast pod
    const ballast = enableShadow(new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.62, 0.62, 2.8, 8)).rotateX(Math.PI / 2), darkHullMat));
    ballast.position.set(0, 1.25, 15.2);
    rotatingRing.add(ballast);
  }

  // Live Outer-Rim Tram Running Light Pool
  const tramLightPool: Array<{ mesh: THREE.Mesh; glow: THREE.Sprite }> = [];
  const tramDotGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.16, 0.45));
  for (let i = 0; i < 10; i++) {
    const mesh = new THREE.Mesh(
      tramDotGeo,
      trackMat(new THREE.MeshBasicMaterial({ color: 0xffc66b }))
    );
    const glow = new THREE.Sprite(
      trackMat(
        new THREE.SpriteMaterial({
          map: amberGlowTex,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      )
    );
    glow.scale.set(1.75, 1.75, 1);
    mesh.visible = false;
    glow.visible = false;
    rotatingRing.add(mesh, glow);
    tramLightPool.push({ mesh, glow });
  }

  // =========================================================================
  // 2. DESPUN CORE (Conical Reactor & Shadow Shield, 1,000 m Boom, Loop 3, Skeletal Zero-g Fuel Bay,
  //    165 m Clearance Drum, Stepped Inboard 0g Docking Hub w/ Quad Coolant Trunks & TRRJ)
  // =========================================================================
  {
    // Iconic Rev. 4 Flared Conical Radiation Shadow Shield & Armored Reactor Core (matching matte painting!)
    const reactorPts = [
      new THREE.Vector2(0.15, -100.0),
      new THREE.Vector2(2.2, -99.8),
      new THREE.Vector2(3.1, -99.2),
      new THREE.Vector2(3.35, -97.4),
      new THREE.Vector2(3.9, -96.0),
      new THREE.Vector2(4.65, -94.0),
      new THREE.Vector2(4.45, -93.6),
      new THREE.Vector2(1.9, -94.2),
      new THREE.Vector2(1.4, -95.0),
    ];
    const reactGeo = trackGeo(new THREE.LatheGeometry(reactorPts, 28)).rotateZ(-Math.PI / 2);
    despunCore.add(enableShadow(new THREE.Mesh(reactGeo, whiteHullMat)));

    // Dark recessed tungsten shadow-shield interior cone + forward rim collar
    const shieldInner = enableShadow(
      new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(4.45, 2.0, 1.3, 28)).rotateZ(Math.PI / 2), darkHullMat)
    );
    shieldInner.position.set(-94.3, 0, 0);
    const shieldRim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(4.65, 0.16, 8, 28)).rotateY(Math.PI / 2),
      finFrameMat
    );
    shieldRim.position.set(-93.85, 0, 0);
    despunCore.add(shieldInner, shieldRim);

    // 8 radial structural bracing struts tying the wide conical Shadow Shield rim solidly to the HVDC Boom!
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const ry = Math.cos(a) * 4.45;
      const rz = Math.sin(a) * 4.45;
      despunStruts.add(-93.9, ry, rz, -90.4, Math.cos(a) * 1.12, Math.sin(a) * 1.12, 0.14);
      despunStruts.add(-94.4, ry * 0.52, rz * 0.52, -93.9, ry, rz, 0.12);
    }
    addStrobe(despunCore, redGlowTex, -93.8, 4.72, 0, 1.75, 0.5);
    addStrobe(despunCore, redGlowTex, -93.8, -4.72, 0, 1.75, 3.6);

    // 1,000 m HVDC Boom Truss (x = -95.0 .. -3.8)
    despunStruts.addBoxTrussX(-95.0, -3.8, 1.08, 25, 0.145);

    // Loop 3 Fixed Boom Radiator Fins (350°C, dark oxidized bronze-copper + 3D perimeter & manifold pipes)
    const l3Tip0 = 24.5 * TAN_CONE - 0.5;
    const l3Tip1 = 66.5 * TAN_CONE - 0.7;
    despunCore.add(
      enableShadow(new THREE.Mesh(trackGeo(createTaperedFinGeometry(-75.5, -33.5, 1.45, l3Tip0, l3Tip1, 0.22)), loop3Mat)),
      enableShadow(new THREE.Mesh(trackGeo(createTaperedFinGeometry(-75.5, -33.5, -1.45, -l3Tip0, -l3Tip1, 0.22)), loop3Mat))
    );
    for (const s of [-1, 1]) {
      despunStruts.add(-75.5, s * 1.45, 0, -75.5, s * l3Tip0, 0, 0.22);
      despunStruts.add(-33.5, s * 1.45, 0, -33.5, s * l3Tip1, 0, 0.24);
      despunStruts.add(-75.5, s * l3Tip0, 0, -33.5, s * l3Tip1, 0, 0.22);
      // Root coolant supply manifold pipe along Boom
      despunStruts.add(-76.0, s * 1.52, 0.35, -32.0, s * 1.52, 0.35, 0.26);
    }

    // SKELETAL Zero-g D-T Fuel & Industrial Bay (replaces solid dark box with open truss cage + cylindrical refinery vessels!)
    despunStruts.addBoxTrussX(-30.0, -6.5, 2.25, 6, 0.16);
    const crackerGeo = trackGeo(new THREE.CylinderGeometry(1.15, 1.15, 19.5, 14)).rotateZ(Math.PI / 2);
    const crackerA = enableShadow(new THREE.Mesh(crackerGeo, whiteHullMat));
    crackerA.position.set(-18.2, 0.7, -0.7);
    const crackerB = enableShadow(new THREE.Mesh(crackerGeo, darkHullMat));
    crackerB.position.set(-18.2, -0.7, 0.7);
    despunCore.add(crackerA, crackerB);

    // Banded white D-T Cryo-Spheres solidly cradled into the skeletal Boom Industrial Bay!
    for (const [cx, cy, cz, r, ax, ay, az] of [
      [-12.2, 3.8, 1.8, 1.85, -12.2, 1.9, 1.2],
      [-16.6, 3.8, 1.8, 1.85, -16.6, 1.9, 1.2],
      [-21.0, 3.8, 1.8, 1.85, -21.0, 1.9, 1.2],
      [-14.4, 3.7, -2.1, 1.75, -14.4, 1.9, -1.2],
      [-19.0, 3.7, -2.1, 1.75, -19.0, 1.9, -1.2],
      [-15.2, -4.0, 0.0, 1.8, -15.2, -1.9, 0.0],
      [-20.2, -4.0, 0.0, 1.8, -20.2, -1.9, 0.0],
      [-25.2, -4.0, 0.0, 1.8, -25.2, -1.9, 0.0],
    ]) {
      addBandedCryoSphere(despunCore, cx, cy, cz, r, despunStruts, [ax, ay, az]);
    }
    despunStruts.add(-12.2, 3.8, 1.8, -21.0, 3.8, 1.8, 0.24);
    despunStruts.add(-15.2, -4.0, 0.0, -25.2, -4.0, 0.0, 0.24);

    // Berthed Heavy Bulk D-T Tanker + skeletal mooring umbilical arm
    const tanker = buildDetailedShip(14.5, 1.4, darkHullMat);
    tanker.position.set(-21.5, -7.4, 4.0);
    despunCore.add(tanker);
    despunStruts.add(-21.5, -2.1, 1.6, -21.5, -6.2, 3.6, 0.24);
    despunStruts.add(-19.5, -2.1, 1.6, -21.5, -6.2, 3.6, 0.14);
    addStrobe(despunCore, amberGlowTex, -21.5, -5.8, 3.4, 1.4, 2.2);

    // 165 m Unobstructed 360° Spin-Match Clearance Drum Spine (x = +5.0 .. +23.0)
    despunStruts.addBoxTrussX(5.0, 23.0, 0.68, 8, 0.13);

    // Stepped, Greebled Inboard 0g Passenger Docking Complex (x = +23.0 .. +38.5)
    const dockPts = [
      new THREE.Vector2(1.4, 22.8),
      new THREE.Vector2(3.4, 23.4),
      new THREE.Vector2(3.4, 25.4),
      new THREE.Vector2(2.6, 26.2),
      new THREE.Vector2(2.6, 28.4),
      new THREE.Vector2(3.1, 28.8),
      new THREE.Vector2(3.1, 31.4),
      new THREE.Vector2(2.5, 31.8),
      new THREE.Vector2(2.5, 33.8),
      new THREE.Vector2(3.1, 34.2),
      new THREE.Vector2(3.1, 36.8),
      new THREE.Vector2(2.4, 37.6),
      new THREE.Vector2(1.6, 38.6),
    ];
    const dockGeo = trackGeo(new THREE.LatheGeometry(dockPts, 24)).rotateZ(-Math.PI / 2);
    despunCore.add(enableShadow(new THREE.Mesh(dockGeo, whiteHullMat)));

    for (const cx of [25.6, 28.6, 31.6, 34.0, 37.0]) {
      const ring = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(2.95, 0.15, 8, 24)).rotateY(Math.PI / 2),
        darkHullMat
      );
      ring.position.x = cx;
      despunCore.add(ring);
    }

    // 4 External Quad-Redundant Armored Coolant Trunk Conduits running down Docking Hub into TRRJ!
    for (const [cy, cz] of [
      [2.55, 1.35],
      [2.55, -1.35],
      [-2.55, 1.35],
      [-2.55, -1.35],
    ]) {
      despunStruts.add(25.2, cy, cz, 40.4, cy * 0.85, cz * 0.85, 0.24);
    }

    // Aft Shuttle Launch Bay alignment micro-lights facing into the 165 m clearance drum
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      addStrobe(despunCore, cyanGlowTex, 23.0, Math.cos(a) * 3.1, Math.sin(a) * 3.1, 1.35, k * 1.1);
    }

    // Sensor / comms masts on dorsal & ventral faces of Docking Hub
    despunStruts.add(27.2, 2.5, 0, 27.2, 5.2, 0, 0.09);
    despunStruts.add(32.8, -2.5, 0, 32.8, -4.8, 0, 0.09);
    const hubDish = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.1, 0.28, 0.4, 14, 1, true)),
      finFrameMat
    );
    hubDish.position.set(27.2, 5.3, 0);
    hubDish.rotation.z = -0.35;
    despunCore.add(hubDish);

    // SKELETAL ±Z Radial Stand-Off Docking Pylons (open truss cage + bright pressurized transfer tube!)
    const pTubeGeo = trackGeo(new THREE.CylinderGeometry(0.58, 0.58, 16.4, 12)).rotateX(Math.PI / 2);
    for (const px of [30.1, 35.4]) {
      const pTube = enableShadow(new THREE.Mesh(pTubeGeo, whiteHullMat));
      pTube.position.set(px, 0, 0);
      despunCore.add(pTube);
      // Open skeletal truss cage wrapping each pylon along ±Z (zero plain black blocks!)
      despunStruts.addBoxTrussZ(px, 0, 2.8, 8.2, 0.78, 0.68, 4, 0.11);
      despunStruts.addBoxTrussZ(px, 0, -8.2, -2.8, 0.78, 0.68, 4, 0.11);

      for (const sz of [-1, 1]) {
        const collar = enableShadow(
          new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.05, 1.25, 1.2, 14)).rotateX(Math.PI / 2), whiteHullMat)
        );
        collar.position.set(px, 0, sz * 8.4);
        const rim = new THREE.Mesh(
          trackGeo(new THREE.TorusGeometry(1.12, 0.12, 6, 16)),
          darkHullMat
        );
        rim.position.set(px, 0, sz * 8.95);
        despunCore.add(collar, rim);
        addStrobe(despunCore, cyanGlowTex, px, 1.15, sz * 8.6, 1.15, px * 0.2 + sz);
      }
    }

    const liner1 = buildDetailedShip(16.0, 1.32, whiteHullMat);
    liner1.position.set(29.8, 0, 10.6);
    liner1.rotation.y = Math.PI;
    const liner2 = buildDetailedShip(13.8, 1.2, whiteHullMat);
    liner2.position.set(35.0, 0, -10.2);
    liner2.rotation.y = Math.PI;
    despunCore.add(liner1, liner2);

    // Thermal Standoff Plume Shield & TRRJ Rotary Collar (x = +38.5 .. +44.0)
    const baffle = enableShadow(
      new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(3.8, 3.8, 0.65, 24)).rotateZ(Math.PI / 2), darkHullMat)
    );
    baffle.position.set(39.4, 0, 0);
    const trrjPts = [
      new THREE.Vector2(1.8, 40.0),
      new THREE.Vector2(3.5, 40.4),
      new THREE.Vector2(3.5, 41.3),
      new THREE.Vector2(2.9, 41.5),
      new THREE.Vector2(2.9, 42.5),
      new THREE.Vector2(3.5, 42.7),
      new THREE.Vector2(3.5, 43.6),
      new THREE.Vector2(2.0, 44.0),
    ];
    const trrjGeo = trackGeo(new THREE.LatheGeometry(trrjPts, 24)).rotateZ(-Math.PI / 2);
    despunCore.add(baffle, enableShadow(new THREE.Mesh(trrjGeo, whiteHullMat)));
  }

  // =========================================================================
  // 3. TRRJ TRACKING SINGLE-PLANE RADIATOR MAST (Loop 2 & Loop 1, x = +44.0 .. +85.6)
  // =========================================================================
  {
    trrjStruts.addBoxTrussX(43.5, 83.2, 0.98, 12, 0.16);

    const addFramedWing = (
      x0: number,
      x1: number,
      yRoot: number,
      yTip0: number,
      yTip1: number,
      mat: THREE.Material,
      xDivs: number,
      yDivs: number
    ) => {
      for (const s of [-1, 1]) {
        trrjMast.add(
          enableShadow(
            new THREE.Mesh(trackGeo(createTaperedFinGeometry(x0, x1, s * yRoot, s * yTip0, s * yTip1, 0.28)), mat),
            true,
            true
          )
        );
        trrjStruts.add(x0, s * yRoot, 0, x1, s * yRoot, 0, 0.34);
        trrjStruts.add(x0, s * yTip0, 0, x1, s * yTip1, 0, 0.38);
        for (let i = 0; i <= xDivs; i++) {
          const u = i / xDivs;
          const x = x0 + (x1 - x0) * u;
          const yt = yTip0 + (yTip1 - yTip0) * u;
          trrjStruts.add(x, s * yRoot, 0, x, s * yt, 0, i === 0 || i === xDivs ? 0.42 : 0.26);
        }
        for (let j = 1; j < yDivs; j++) {
          const v = j / yDivs;
          const ya = yRoot + (yTip0 - yRoot) * v;
          const yb = yRoot + (yTip1 - yRoot) * v;
          trrjStruts.add(x0, s * ya, 0, x1, s * yb, 0, 0.22);
        }
      }
    };

    const l2Tip0 = 144.0 * TAN_CONE - 0.85;
    const l2Tip1 = 168.0 * TAN_CONE - 0.95;
    addFramedWing(44.0, 68.0, 1.85, l2Tip0, l2Tip1, loop2Mat, 3, 5);

    const l1Tip0 = 170.0 * TAN_CONE - 0.95;
    const l1Tip1 = 182.5 * TAN_CONE - 1.0;
    addFramedWing(70.0, 82.5, 1.85, l1Tip0, l1Tip1, loop1Mat, 2, 5);

    const tipMast = enableShadow(
      new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.55, 1.15, 3.6, 14)).rotateZ(Math.PI / 2), whiteHullMat)
    );
    tipMast.position.set(84.6, 0, 0);
    const tipCap = enableShadow(
      new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.55, 1.1, 14)).rotateZ(-Math.PI / 2), finFrameMat)
    );
    tipCap.position.set(86.9, 0, 0);
    trrjMast.add(tipMast, tipCap);

    // Cruciform comms / solar-flare sensor fins at forward tip (matching matte painting far-right mast!)
    const tipFinGeo = trackGeo(new THREE.BoxGeometry(0.85, 2.3, 0.12));
    for (let k = 0; k < 4; k++) {
      const fin = enableShadow(new THREE.Mesh(tipFinGeo, whiteHullMat));
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      fin.position.set(85.1, Math.cos(a) * 1.15, Math.sin(a) * 1.15);
      fin.rotation.x = a;
      trrjMast.add(fin);
    }

    const tips: Array<[number, number, number]> = [
      [44.1, l2Tip0 + 0.35, 0.0],
      [67.9, l2Tip1 + 0.35, 0.8],
      [44.1, -l2Tip0 - 0.35, 1.6],
      [67.9, -l2Tip1 - 0.35, 2.4],
      [82.4, l1Tip1 + 0.35, 3.2],
      [82.4, -l1Tip1 - 0.35, 4.0],
      [87.4, 0, 4.8],
    ];
    for (const [bx, by, ph] of tips) {
      addStrobe(trrjMast, redGlowTex, bx, by, 0, 1.85, ph);
    }
  }

  ringStruts.buildMesh(rotatingRing);
  despunStruts.buildMesh(despunCore);
  trrjStruts.buildMesh(trrjMast);

  // =========================================================================
  // 3B. INVISIBLE PICKING PROXIES FOR MAJOR EXTERNAL STRUCTURES (< 0.1 ms raycast)
  // =========================================================================
  const externalPickTargets: THREE.Object3D[] = [];
  const externalPickMap = new Map<string, OrbitExternalHitEntry>();
  {
    const pickMat = trackMat(
      new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        transparent: true,
        opacity: 0,
      })
    );

    const addBoxProxy = (
      id: string,
      parent: THREE.Group,
      x0: number,
      x1: number,
      y0: number,
      y1: number,
      z0: number,
      z1: number,
      registerEntry = true,
      anchor?: [number, number, number]
    ) => {
      const sx = x1 - x0;
      const sy = y1 - y0;
      const sz = z1 - z0;
      const cx = (x0 + x1) * 0.5;
      const cy = (y0 + y1) * 0.5;
      const cz = (z0 + z1) * 0.5;
      const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(sx, sy, sz)), pickMat);
      mesh.position.set(cx, cy, cz);
      mesh.userData.externalId = id;
      parent.add(mesh);
      externalPickTargets.push(mesh);
      if (registerEntry) {
        externalPickMap.set(id, {
          id,
          parent,
          center: new THREE.Vector3(cx, cy, cz),
          size: new THREE.Vector3(sx, sy, sz),
          anchor: anchor ? new THREE.Vector3(...anchor) : new THREE.Vector3(cx, y1, cz),
        });
      }
    };

    const l3Tip1 = 66.5 * TAN_CONE - 0.7;
    const l2Tip1 = 168.0 * TAN_CONE - 0.95;
    const l1Tip1 = 182.5 * TAN_CONE - 1.0;

    // Lightweight low-poly ring hull occluder so rays hitting the opaque Habitat Ring do not pick behind it
    const occProfile = [
      new THREE.Vector2(ORBIT_RING_R_IN, -ORBIT_RING_WIDTH / 2),
      new THREE.Vector2(ORBIT_RING_R_OUT, -ORBIT_RING_WIDTH / 2),
      new THREE.Vector2(ORBIT_RING_R_OUT, ORBIT_RING_WIDTH / 2),
      new THREE.Vector2(ORBIT_RING_R_IN, ORBIT_RING_WIDTH / 2),
      new THREE.Vector2(ORBIT_RING_R_IN, -ORBIT_RING_WIDTH / 2),
    ];
    const occGeo = trackGeo(new THREE.LatheGeometry(occProfile, 32)).rotateZ(-Math.PI / 2);
    const ringOccluder = new THREE.Mesh(occGeo, pickMat);
    ringOccluder.userData.isOccluder = true;
    rotatingRing.add(ringOccluder);
    externalPickTargets.push(ringOccluder);

    // Despun Core proxies
    addBoxProxy('ext-reactor', despunCore, -100.2, -95.2, -3.7, 3.7, -3.7, 3.7);
    addBoxProxy('ext-shield', despunCore, -95.2, -90.4, -4.9, 4.9, -4.9, 4.9, true, [-93.8, 4.9, 0]);
    addBoxProxy('ext-boom', despunCore, -90.4, -30.0, -1.75, 1.75, -1.75, 1.75, true, [-60.2, 1.85, 0]);

    // Loop 3 uses split upper/lower fin proxies so the central HVDC Boom remains cleanly pickable in between
    addBoxProxy('ext-loop3', despunCore, -75.5, -33.5, 1.85, l3Tip1 + 0.3, -0.9, 0.9, false);
    addBoxProxy('ext-loop3', despunCore, -75.5, -33.5, -(l3Tip1 + 0.3), -1.85, -0.9, 0.9, false);
    externalPickMap.set('ext-loop3', {
      id: 'ext-loop3',
      parent: despunCore,
      center: new THREE.Vector3(-54.5, 0, 0),
      size: new THREE.Vector3(42.4, (l3Tip1 + 0.35) * 2, 2.0),
      anchor: new THREE.Vector3(-54.5, l3Tip1 * 0.65, 0),
    });

    addBoxProxy('ext-indbay', despunCore, -30.0, -6.4, -9.2, 5.9, -4.1, 5.8, true, [-18.2, 5.9, 0.8]);
    addBoxProxy('ext-marshalling', despunCore, 6.4, 22.6, -2.1, 2.1, -2.1, 2.1, true, [14.5, 2.2, 0]);

    // Inboard 0g Docking Hub uses central barrel + transverse ±Z pylon/liner proxies for tight hover silhouette
    addBoxProxy('ext-dock', despunCore, 22.6, 38.8, -3.8, 5.5, -3.8, 3.8, false);
    addBoxProxy('ext-dock', despunCore, 22.6, 38.8, -2.4, 2.4, -12.2, 12.2, false);
    externalPickMap.set('ext-dock', {
      id: 'ext-dock',
      parent: despunCore,
      center: new THREE.Vector3(30.7, 0.5, 0),
      size: new THREE.Vector3(16.2, 9.8, 24.4),
      anchor: new THREE.Vector3(30.7, 5.5, 0),
    });

    addBoxProxy('ext-trrj', despunCore, 38.8, 44.0, -4.0, 4.0, -4.0, 4.0, true, [41.4, 4.0, 0]);

    // Rotating Ring assembly proxies (Central Hub, 30 m Transfer Ring, Spoke D Industrial Complex)
    addBoxProxy('ext-hub', rotatingRing, -4.1, 4.3, -3.5, 3.5, -3.5, 3.5, true, [0.1, 3.5, 0]);

    const trProxy = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(4.1, 4.1, 2.1, 16)).rotateZ(Math.PI / 2),
      pickMat
    );
    trProxy.position.set(5.35, 0, 0);
    trProxy.userData.externalId = 'ext-transfer';
    rotatingRing.add(trProxy);
    externalPickTargets.push(trProxy);
    externalPickMap.set('ext-transfer', {
      id: 'ext-transfer',
      parent: rotatingRing,
      center: new THREE.Vector3(5.35, 0, 0),
      size: new THREE.Vector3(2.2, 8.2, 8.2),
      anchor: new THREE.Vector3(5.35, 4.1, 0),
    });

    addBoxProxy('ext-spoke-d-ind', rotatingRing, -2.6, 2.6, -3.1, 3.1, -19.2, -3.8, true, [0, 3.1, -11.5]);

    // TRRJ Tracking Single-Plane Radiator Mast proxies
    addBoxProxy(
      'ext-loop2',
      trrjMast,
      44.0,
      68.2,
      -(l2Tip1 + 0.4),
      l2Tip1 + 0.4,
      -1.1,
      1.1,
      true,
      [56.1, 18.0, 0]
    );
    addBoxProxy(
      'ext-loop1',
      trrjMast,
      69.6,
      82.8,
      -(l1Tip1 + 0.4),
      l1Tip1 + 0.4,
      -1.1,
      1.1,
      true,
      [76.2, 20.0, 0]
    );
    addBoxProxy('ext-comms', trrjMast, 82.8, 87.6, -2.6, 2.6, -2.6, 2.6, true, [85.2, 2.7, 0]);
  }

  // =========================================================================
  // 4. TWIN ANIMATED DELTA-WING ORBITAL TRANSFER SHUTTLES + BOOM ORBITAL TUG
  // =========================================================================
  const plumeTex = createSoftGlowTexture('rgba(225, 245, 255, 0.92)', 'rgba(145, 205, 255, 0.28)');
  disposables.textures.push(plumeTex);

  const deltaWingShape = new THREE.Shape();
  deltaWingShape.moveTo(-1.1, 0.0);
  deltaWingShape.lineTo(1.05, 1.35);
  deltaWingShape.lineTo(1.18, 1.15);
  deltaWingShape.lineTo(1.18, -1.15);
  deltaWingShape.lineTo(1.05, -1.35);
  deltaWingShape.closePath();
  const deltaWingGeo = trackGeo(
    new THREE.ExtrudeGeometry(deltaWingShape, { depth: 0.12, bevelEnabled: false })
  );
  deltaWingGeo.rotateX(Math.PI / 2);

  const shuttles: Array<{ group: THREE.Group; plume: THREE.Sprite; phaseOffset: number }> = [];
  for (const phaseOffset of [0, 0.52]) {
    const sh = new THREE.Group();
    const sNose = enableShadow(
      new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.42, 1.55, 10)).rotateZ(Math.PI / 2), whiteHullMat)
    );
    sNose.position.x = -0.82;
    const sBody = enableShadow(
      new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.42, 0.48, 1.55, 10)).rotateZ(Math.PI / 2), whiteHullMat)
    );
    sBody.position.x = 0.55;
    const sCockpit = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.45, 0.22, 0.34)), darkHullMat);
    sCockpit.position.set(-0.55, 0.26, 0);
    const sWings = enableShadow(new THREE.Mesh(deltaWingGeo, whiteHullMat));
    sWings.position.set(0.18, -0.05, 0);
    const sTail = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.75, 0.85, 0.1)), whiteHullMat));
    sTail.position.set(0.95, 0.45, 0);
    const sBell = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.24, 0.34, 0.38, 10)).rotateZ(Math.PI / 2),
      darkHullMat
    );
    sBell.position.x = 1.45;
    const plume = new THREE.Sprite(
      trackMat(
        new THREE.SpriteMaterial({
          map: plumeTex,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      )
    );
    plume.position.set(2.15, 0, 0);
    plume.scale.set(3.2, 1.45, 1);
    sh.add(sNose, sBody, sCockpit, sWings, sTail, sBell, plume);
    despunCore.add(sh);
    shuttles.push({ group: sh, plume, phaseOffset });
  }

  const tugGrp = new THREE.Group();
  const tugBody = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.4, 0.65, 0.65)), darkHullMat));
  const tugNose = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.32, 0.55, 8)).rotateZ(Math.PI / 2), whiteHullMat);
  tugNose.position.x = -0.85;
  const tugPlume = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: amberGlowTex,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    )
  );
  tugPlume.position.set(1.05, 0, 0);
  tugPlume.scale.set(1.6, 1.0, 1);
  tugGrp.add(tugBody, tugNose, tugPlume);
  despunCore.add(tugGrp);

  // =========================================================================
  // 5. ROSS 128 b HORIZON SPHERE + RAYLEIGH HAZE + LIMB HALO + GALACTIC STARFIELD
  // =========================================================================
  const planetRadius = 620;
  const planetCenter = new THREE.Vector3(-120, -644, -170);

  const planetGeo = trackGeo(new THREE.SphereGeometry(planetRadius, 80, 56));
  const planetMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('ross128b_surface.jpg', 1, 1, true),
      roughnessMap: loadTex('ross128b_roughness.jpg', 1, 1, false),
      roughness: 0.95,
      metalness: 0.08,
      envMapIntensity: 0.42,
    })
  );
  const planetMesh = new THREE.Mesh(planetGeo, planetMat);
  planetMesh.position.copy(planetCenter);
  planetMesh.rotation.set(0.32, 0.65, -0.14);
  inertialBackdrop.add(planetMesh);

  const hazeUniforms = {
    uSunDir: { value: new THREE.Vector3(0.76, 0.44, -0.48).normalize() },
  };
  const hazeGeo = trackGeo(new THREE.SphereGeometry(planetRadius + 2.2, 64, 48));
  const hazeMat = trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: hazeUniforms,
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDirW = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          float ndotv = clamp(dot(normalize(vNormalW), normalize(vViewDirW)), 0.0, 1.0);
          float aerial = pow(1.0 - ndotv, 2.2);
          float daySide = smoothstep(-0.22, 0.45, dot(normalize(vNormalW), uSunDir));
          vec3 sky = mix(vec3(0.28, 0.56, 0.92), vec3(0.68, 0.86, 1.0), aerial);
          float alpha = aerial * 0.48 * daySide;
          gl_FragColor = vec4(sky, alpha);
        }
      `,
    })
  );
  const hazeMesh = new THREE.Mesh(hazeGeo, hazeMat);
  hazeMesh.position.copy(planetCenter);
  inertialBackdrop.add(hazeMesh);

  const atmoUniforms = {
    uSunDir: { value: new THREE.Vector3(0.76, 0.44, -0.48).normalize() },
  };
  const atmoGeo = trackGeo(new THREE.SphereGeometry(planetRadius + 11.0, 64, 48));
  const atmoMat = trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      uniforms: atmoUniforms,
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDirW = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          float ndotv = clamp(dot(normalize(vNormalW), normalize(vViewDirW)), 0.0, 1.0);
          float rim = pow(1.0 - ndotv, 5.4);
          float daySide = smoothstep(-0.3, 0.45, dot(normalize(vNormalW), uSunDir));
          vec3 col = mix(vec3(0.22, 0.54, 0.98), vec3(0.76, 0.92, 1.0), pow(1.0 - ndotv, 2.0));
          gl_FragColor = vec4(col * rim * (0.14 + 1.2 * daySide), rim * 0.95);
        }
      `,
    })
  );
  const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
  atmoMesh.position.copy(planetCenter);
  inertialBackdrop.add(atmoMesh);

  // Starfield with subtle tilted Galactic Dust Band
  {
    const starCount = 2600;
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const galQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.55, 0.2, 0.42));
    const v = new THREE.Vector3();
    for (let i = 0; i < starCount; i++) {
      const inBand = i < 950;
      const u = inBand ? (rand() + rand() + rand() - 1.5) * 0.24 : rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const r = 1150 + rand() * 320;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      v.set(r * s * Math.cos(theta), r * u, r * s * Math.sin(theta));
      if (inBand) v.applyQuaternion(galQuat);
      starPos[i * 3] = v.x;
      starPos[i * 3 + 1] = v.y;
      starPos[i * 3 + 2] = v.z;

      const bright = inBand ? 0.18 + Math.pow(rand(), 2.8) * 0.62 : 0.26 + Math.pow(rand(), 3.2) * 0.74;
      const tint = rand();
      starCol[i * 3] = bright * (tint < 0.25 ? 1.0 : tint > 0.75 ? 0.80 : 0.95);
      starCol[i * 3 + 1] = bright * (tint < 0.25 ? 0.84 : 0.93);
      starCol[i * 3 + 2] = bright * (tint < 0.25 ? 0.68 : 1.0);
    }
    const starGeo = trackGeo(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    const starMat = trackMat(
      new THREE.PointsMaterial({
        size: 1.55,
        sizeAttenuation: false,
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
    );
    inertialBackdrop.add(new THREE.Points(starGeo, starMat));
  }

  // Subtle warm M4V Ross 128 distant solar glare halo off upper-right (warmth stays in glare, not hull cast!)
  const sunTex = createSoftGlowTexture('rgba(255, 206, 158, 0.52)', 'rgba(255, 128, 58, 0.14)');
  disposables.textures.push(sunTex);
  const sunGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: sunTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    )
  );
  sunGlow.position.set(290, 175, -180);
  sunGlow.scale.set(440, 440, 1);
  inertialBackdrop.add(sunGlow);

  const dispose = () => {
    for (const cancel of cancelWaiters) cancel();
    cancelWaiters.length = 0;

    root.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        obj.dispose();
      }
    });
    const geos = new Set(disposables.geometries);
    const mats = new Set(disposables.materials);
    const texs = new Set(disposables.textures);
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    texs.forEach((t) => t.dispose());
  };

  return {
    root,
    rotatingRing,
    despunCore,
    trrjMast,
    inertialBackdrop,
    externalPickTargets,
    externalPickMap,
    shuttles,
    boomTug: { group: tugGrp, plume: tugPlume },
    tramLightPool,
    strobes,
    planetMesh,
    atmoUniforms,
    hazeUniforms,
    sunGlow,
    disposables,
    dispose,
  };
}
