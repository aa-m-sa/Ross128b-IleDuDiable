import * as THREE from 'three';
import { SECTORS_COUNT, type StationLocation } from '../types/station';
import { expandLanes, expandSectors, isOpenSpace, laneIndex } from './geometry';

export interface OrbitStationRig {
  root: THREE.Group;
  rotatingRing: THREE.Group;
  despunCore: THREE.Group;
  trrjMast: THREE.Group;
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
}

export const ORBIT_RING_R_OUT = 22.4; // 224.0 m (true spec: 223.55 m)
export const ORBIT_RING_R_IN = 20.4;  // 204.0 m (true 1:1 hull depth: 18 m decks + ~2 m bulk shield)
export const ORBIT_RING_WIDTH = 7.4;  // 74.0 m (true 1:1 axial width: 6 lanes)
export const ORBIT_TRANSFER_R = 3.15; // ~31.5 m (true spec: 30.0 m radius)

/**
 * Helper to create a soft radial glow texture (for sun halo, nav strobes, skylights, tram lights, plumes).
 */
export function createSoftGlowTexture(innerRgba: string, midRgba: string): THREE.CanvasTexture {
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

/**
 * Lightweight high-contrast procedural space reflection environment via PMREMGenerator.
 */
export function createSpaceEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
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
        vec3 col = vec3(0.005, 0.008, 0.015);
        // Cool Ross 128 b planetshine bounce from below (-Y)
        float planet = smoothstep(-0.12, -0.92, d.y);
        col += vec3(0.09, 0.22, 0.45) * planet * 0.85;
        // Sharp warm M4V Ross 128 3/4 rim solar reflection
        vec3 sunDir = normalize(vec3(0.76, 0.44, -0.48));
        float sunDot = max(0.0, dot(d, sunDir));
        col += vec3(1.0, 0.65, 0.36) * pow(sunDot, 16.0) * 1.4;
        col += vec3(1.0, 0.90, 0.74) * pow(sunDot, 180.0) * 8.5;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const rt = pmrem.fromScene(envScene, 0.03);
  skyGeo.dispose();
  skyMat.dispose();
  pmrem.dispose();
  return rt.texture;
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
 * Spoke A = +Y, Spoke B = +Z, Spoke C = -Y, Spoke D = -Z).
 */
export function ringCoordToOrbitLocal(
  sectorFloat: number,
  laneFloat: number,
  radius: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const phi = ((sectorFloat - 0.5) / SECTORS_COUNT) * Math.PI * 2;
  const x = ORBIT_RING_WIDTH / 2 - (laneFloat + 0.5) * (ORBIT_RING_WIDTH / 6);
  return out.set(x, Math.cos(phi) * radius, Math.sin(phi) * radius);
}

/**
 * Builds the Rev. 4 Synthesis 3D exterior station model at true 1:1 physical scale
 * (447.1 m dia x 74 m wide x 20 m exterior hull depth, 30 m Transfer Ring, 1,850 m axial length),
 * complete with CSV-driven D4 Skylight glows, live outer-rim tram tracker lights, pulsing docking
 * strobes, cryo-sphere support cradles, twin transfer shuttles, and a boom orbital tug.
 */
export function buildOrbitStationRig(
  locations: StationLocation[],
  textureBaseUrl = './textures/station'
): OrbitStationRig {
  const disposables = {
    geometries: [] as THREE.BufferGeometry[],
    materials: [] as THREE.Material[],
    textures: [] as THREE.Texture[],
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

  const loader = new THREE.TextureLoader();
  const loadTex = (
    file: string,
    repeatX = 1,
    repeatY = 1,
    isColor = false
  ): THREE.Texture => {
    const tex = loader.load(`${textureBaseUrl}/${file}`);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 4;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    disposables.textures.push(tex);
    return tex;
  };

  // =========================================================================
  // HIGH-CONTRAST PBR MATERIALS (CC0 + Procedural Maps)
  // =========================================================================
  const ringHullMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('ring_hull_color.jpg', 12, 2, true),
      normalMap: loadTex('ring_hull_normal.jpg', 12, 2, false),
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: loadTex('ring_hull_roughness.jpg', 12, 2, false),
      emissiveMap: loadTex('ring_hull_emissive.jpg', 12, 2, true),
      emissive: new THREE.Color(0xffdfa8),
      emissiveIntensity: 0.78,
      metalness: 0.42,
      roughness: 0.68,
      envMapIntensity: 0.9,
    })
  );

  const whiteHullMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('hull_white_color.jpg', 2, 2, true),
      normalMap: loadTex('hull_white_normal.jpg', 2, 2, false),
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: loadTex('hull_white_roughness.jpg', 2, 2, false),
      metalness: 0.36,
      roughness: 0.62,
      envMapIntensity: 0.85,
    })
  );

  const cryoSphereMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('hull_white_color.jpg', 2, 1, true),
      normalMap: loadTex('hull_white_normal.jpg', 2, 1, false),
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: loadTex('hull_white_roughness.jpg', 2, 1, false),
      color: new THREE.Color(0xe6ecf4),
      metalness: 0.28,
      roughness: 0.44,
      envMapIntensity: 0.95,
    })
  );

  const darkHullMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('hull_dark_color.jpg', 2, 2, true),
      normalMap: loadTex('hull_dark_normal.jpg', 2, 2, false),
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughnessMap: loadTex('hull_dark_roughness.jpg', 2, 2, false),
      metalness: 0.68,
      roughness: 0.52,
      envMapIntensity: 1.0,
    })
  );

  const trussMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x8e98a6),
      roughness: 0.42,
      metalness: 0.78,
      envMapIntensity: 1.1,
    })
  );

  const finFrameMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xa6b0be),
      roughness: 0.36,
      metalness: 0.82,
      envMapIntensity: 1.2,
    })
  );

  const loop2Mat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('rad_loop2_color.jpg', 3, 5, true),
      normalMap: loadTex('rad_loop2_normal.jpg', 3, 5, false),
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughnessMap: loadTex('rad_loop2_roughness.jpg', 3, 5, false),
      metalness: 0.58,
      roughness: 0.52,
      envMapIntensity: 1.15,
    })
  );

  const loop1Mat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('rad_loop1_color.jpg', 2, 5, true),
      normalMap: loadTex('rad_loop1_normal.jpg', 2, 5, false),
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: loadTex('rad_loop1_roughness.jpg', 2, 5, false),
      metalness: 0.52,
      roughness: 0.38,
      envMapIntensity: 1.15,
    })
  );

  const loop3Mat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loadTex('rad_loop3_color.jpg', 4, 2, true),
      normalMap: loadTex('rad_loop3_normal.jpg', 4, 2, false),
      normalScale: new THREE.Vector2(1.2, 1.2),
      emissiveMap: loadTex('rad_loop3_emissive.jpg', 4, 1, true),
      emissive: new THREE.Color(0x9a3418),
      emissiveIntensity: 0.28,
      metalness: 0.56,
      roughness: 0.58,
      envMapIntensity: 0.9,
    })
  );

  const skylightMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffebd0),
    })
  );

  // Shared micro-light glow textures
  const redGlowTex = createSoftGlowTexture('rgba(255, 95, 70, 1.0)', 'rgba(255, 35, 15, 0.38)');
  const cyanGlowTex = createSoftGlowTexture('rgba(130, 235, 255, 1.0)', 'rgba(40, 185, 255, 0.35)');
  const warmGlowTex = createSoftGlowTexture('rgba(255, 224, 168, 0.95)', 'rgba(255, 175, 85, 0.28)');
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
  root.add(rotatingRing, despunCore, trrjMast);

  // =========================================================================
  // INSTANCED STRUT COLLECTOR (batches 1,800+ beams, cradles & antennas into 3 draw calls!)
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
    return { add, addBoxTrussX, buildMesh };
  };

  const ringStruts = makeStrutCollector(trussMat);
  const despunStruts = makeStrutCollector(trussMat);
  const trrjStruts = makeStrutCollector(finFrameMat);

  /** Banded cryo-sphere + optional anchor strut tying it solidly into its parent truss/core. */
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
      // Twin diagonal cradle struts + central propellant manifold pipe into main spine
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
        trackGeo(new THREE.TorusGeometry(R * 1.03, R * 0.08, 6, 18)).rotateY(Math.PI / 2),
        darkHullMat
      );
      collar.position.x = cx;
      ship.add(collar);
    }

    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      addBandedCryoSphere(ship, L * 0.06, Math.cos(a) * R * 1.15, Math.sin(a) * R * 1.15, R * 0.44);
    }
    return ship;
  };

  const TAN_CONE = Math.tan((13.3 * Math.PI) / 180);

  // =========================================================================
  // 1. ROTATING HABITAT RING (True 1:1: 447.1 m dia x 74 m wide x 20 m exterior depth),
  //    SPOKES A–D, SPOKE-D LOWER-G INDUSTRY, 30 m TRANSFER RING, CSV SKYLIGHTS & TRAM LIGHTS
  // =========================================================================
  {
    const R_OUT = ORBIT_RING_R_OUT;
    const R_IN = ORBIT_RING_R_IN;
    const W = ORBIT_RING_WIDTH;

    const ringProfile = [
      new THREE.Vector2(R_IN + 0.12, -W / 2 + 0.3),
      new THREE.Vector2(R_IN + 0.45, -W / 2),
      new THREE.Vector2(R_OUT - 0.45, -W / 2),
      new THREE.Vector2(R_OUT, -W / 2 + 0.32),
      new THREE.Vector2(R_OUT, -W * 0.18),
      new THREE.Vector2(R_OUT - 0.16, -W * 0.15),
      new THREE.Vector2(R_OUT - 0.16, W * 0.15),
      new THREE.Vector2(R_OUT, W * 0.18),
      new THREE.Vector2(R_OUT, W / 2 - 0.32),
      new THREE.Vector2(R_OUT - 0.45, W / 2),
      new THREE.Vector2(R_IN + 0.45, W / 2),
      new THREE.Vector2(R_IN + 0.12, W / 2 - 0.3),
      new THREE.Vector2(R_IN + 0.12, W * 0.24),
      new THREE.Vector2(R_IN + 0.34, W * 0.20),
      new THREE.Vector2(R_IN + 0.34, -W * 0.20),
      new THREE.Vector2(R_IN + 0.12, -W * 0.24),
      new THREE.Vector2(R_IN + 0.12, -W / 2 + 0.3),
    ];
    const ringGeo = trackGeo(new THREE.LatheGeometry(ringProfile, 96));
    ringGeo.rotateZ(-Math.PI / 2);
    rotatingRing.add(enableShadow(new THREE.Mesh(ringGeo, ringHullMat)));

    // 48 sleek exterior bulkhead rib collars + low-profile flush outer-hull hatches (toned down!)
    const ribGeo = trackGeo(new THREE.BoxGeometry(W + 0.16, 0.24, 2.12));
    const ribInst = enableShadow(new THREE.InstancedMesh(ribGeo, darkHullMat, 48), true, true);
    const hatchGeo = trackGeo(new THREE.BoxGeometry(1.5, 0.4, 0.16));
    const hatchInst = enableShadow(new THREE.InstancedMesh(hatchGeo, whiteHullMat, 48), true, true);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const rMid = (R_IN + R_OUT) / 2;
      dummy.position.set(0, Math.cos(a) * rMid, Math.sin(a) * rMid);
      dummy.rotation.set(a, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ribInst.setMatrixAt(i, dummy.matrix);

      // Flush, low-profile sensor/maintenance hatches (~0.8 m proud of armor)
      const aOff = ((i + 0.5) / 48) * Math.PI * 2;
      const xOff = ((i % 3) - 1) * 1.9;
      dummy.position.set(xOff, Math.cos(aOff) * (R_OUT + 0.04), Math.sin(aOff) * (R_OUT + 0.04));
      dummy.rotation.set(aOff, 0, 0);
      dummy.scale.set(i % 2 === 0 ? 1.0 : 0.72, 1, 1);
      dummy.updateMatrix();
      hatchInst.setMatrixAt(i, dummy.matrix);

      // Subtle slender telemetry whip antennas every 8 sectors (breaks silhouette cleanly!)
      if (i % 8 === 0) {
        const y0 = Math.cos(a) * R_OUT;
        const z0 = Math.sin(a) * R_OUT;
        const y1 = Math.cos(a) * (R_OUT + 1.15);
        const z1 = Math.sin(a) * (R_OUT + 1.15);
        ringStruts.add(W * 0.36, y0, z0, W * 0.36, y1, z1, 0.055);
      }
    }
    ribInst.instanceMatrix.needsUpdate = true;
    hatchInst.instanceMatrix.needsUpdate = true;
    rotatingRing.add(ribInst, hatchInst);

    // Subtle outer-rim Deck 1 Tramway telemetry track strip (Lane D on outer hull, r = R_OUT + 0.04)
    const tramTrackGeo = trackGeo(new THREE.TorusGeometry(R_OUT + 0.03, 0.045, 6, 96)).rotateY(Math.PI / 2);
    const tramTrack = new THREE.Mesh(tramTrackGeo, darkHullMat);
    tramTrack.position.x = W / 2 - 3.5 * (W / 6); // Lane D centerline
    rotatingRing.add(tramTrack);

    // CSV-Driven Glowing D4 Skylights & Scenic Atriums on the Inner Ceiling (r = R_IN + 0.16)
    const skylightLocs = locations.filter(
      (l) =>
        l.zone === 'ring' &&
        l.layer !== 'artery' &&
        l.layer !== 'marker' &&
        (l.deckEnd === 4 || l.deckStart === 4) &&
        (isOpenSpace(l) || l.layer === 'atrium')
    );
    const tmpPos = new THREE.Vector3();
    const skyPanelGeo = trackGeo(new THREE.BoxGeometry(1, 0.12, 1));
    for (const loc of skylightLocs) {
      const secs = expandSectors(loc.sectorStart, loc.sectorEnd);
      const lanes = expandLanes(loc.laneStart, loc.laneEnd);
      if (secs.length === 0 || lanes.length === 0) continue;
      const laneLo = laneIndex(lanes[0]);
      const laneHi = laneIndex(lanes[lanes.length - 1]);
      const midLane = (laneLo + laneHi) / 2;
      const laneSpanW = Math.max(0.75, (laneHi - laneLo + 1) * (W / 6) * 0.72);
      const isMajor = loc.id === 'admin-plaza-park' || secs.length >= 2;

      for (const sec of secs) {
        const phi = ((sec - 0.5) / SECTORS_COUNT) * Math.PI * 2;
        ringCoordToOrbitLocal(sec, midLane, R_IN + 0.18, tmpPos);
        const panel = new THREE.Mesh(skyPanelGeo, skylightMat);
        panel.position.copy(tmpPos);
        panel.rotation.set(phi, 0, 0);
        panel.scale.set(laneSpanW, 1, 1.95);
        rotatingRing.add(panel);

        // Soft warm backlit glow halo visible from orbit!
        const glowSp = new THREE.Sprite(
          trackMat(
            new THREE.SpriteMaterial({
              map: warmGlowTex,
              transparent: true,
              opacity: isMajor ? 0.82 : 0.62,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            })
          )
        );
        ringCoordToOrbitLocal(sec, midLane, R_IN - 0.12, tmpPos);
        glowSp.position.copy(tmpPos);
        const gs = isMajor ? 3.2 : 2.2;
        glowSp.scale.set(gs, gs, 1);
        rotatingRing.add(glowSp);
      }
    }

    // 30 m Transfer Ring (true 1:1 scale: r = 3.15 -> ~63 m dia) + 4 Spoke Dock Collars & Micro-Lights
    const trGeo = trackGeo(new THREE.TorusGeometry(ORBIT_TRANSFER_R, 0.62, 14, 48)).rotateY(Math.PI / 2);
    const trMesh = enableShadow(new THREE.Mesh(trGeo, whiteHullMat));
    trMesh.position.set(4.8, 0, 0);
    rotatingRing.add(trMesh);

    const trRim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(ORBIT_TRANSFER_R + 0.62, 0.14, 8, 48)).rotateY(Math.PI / 2),
      darkHullMat
    );
    trRim.position.set(4.8, 0, 0);
    rotatingRing.add(trRim);

    // Stepped Central Hub Drum (x = -3.8..+4.4)
    const hubProfile = [
      new THREE.Vector2(2.1, -3.8),
      new THREE.Vector2(2.8, -3.4),
      new THREE.Vector2(2.8, -1.5),
      new THREE.Vector2(3.15, -1.3),
      new THREE.Vector2(3.15, 1.3),
      new THREE.Vector2(2.8, 1.5),
      new THREE.Vector2(2.8, 3.8),
      new THREE.Vector2(2.2, 4.4),
    ];
    const hubGeo = trackGeo(new THREE.LatheGeometry(hubProfile, 28)).rotateZ(-Math.PI / 2);
    rotatingRing.add(enableShadow(new THREE.Mesh(hubGeo, darkHullMat)));

    // 4 Open-Lattice Spokes (A=+Y, B=+Z, C=-Y, D=-Z) + Transfer Ring Shuttle Port Beacons
    const spokeAngles = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
    for (let si = 0; si < 4; si++) {
      const a = spokeAngles[si];
      const cy = Math.cos(a);
      const cz = Math.sin(a);
      const py = -cz;
      const pz = cy;
      const isSpokeD = si === 3;
      const hw = isSpokeD ? 0.92 : 0.62;
      const bays = 10;
      const r0 = 2.8;
      const r1 = R_IN + 0.15;

      const tubeGeo = trackGeo(new THREE.CylinderGeometry(0.34, 0.34, r1 - r0, 12));
      const tube = enableShadow(new THREE.Mesh(tubeGeo, whiteHullMat));
      tube.position.set(0, cy * ((r0 + r1) / 2), cz * ((r0 + r1) / 2));
      tube.rotation.x = a;
      rotatingRing.add(tube);

      const dockNode = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.6, 1.15, 1.15)), darkHullMat));
      dockNode.position.set(5.3, cy * ORBIT_TRANSFER_R, cz * ORBIT_TRANSFER_R);
      dockNode.rotation.x = a;
      rotatingRing.add(dockNode);

      // Pulsing docking port micro-light (cyan for Passenger Spokes A–C, amber for Cargo Spoke D)
      addStrobe(
        rotatingRing,
        isSpokeD ? amberGlowTex : cyanGlowTex,
        6.2,
        cy * ORBIT_TRANSFER_R,
        cz * ORBIT_TRANSFER_R,
        1.5,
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

    // Spoke D (-Z) Lower-g Industrial & Fuel Complex (Rev. 4 spec, solidly cradled to Spoke D!):
    const cargoPlat = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.2, 3.6, 2.2)), darkHullMat));
    cargoPlat.position.set(1.2, 0, -4.4);
    rotatingRing.add(cargoPlat);

    // Mid-Spoke Lower-g Cargo Warehouses (0.30–0.55 g)
    const whGeo = trackGeo(new THREE.BoxGeometry(2.6, 1.8, 1.7));
    const whBandGeo = trackGeo(new THREE.BoxGeometry(2.72, 1.9, 0.24));
    for (const zPos of [-7.2, -9.4, -11.6]) {
      for (const sy of [-1, 1]) {
        const wh = enableShadow(new THREE.Mesh(whGeo, whiteHullMat));
        wh.position.set(-0.3, sy * 2.0, zPos);
        const wb = new THREE.Mesh(whBandGeo, darkHullMat);
        wb.position.copy(wh.position);
        rotatingRing.add(wh, wb);
        ringStruts.add(-0.3, sy * 0.9, zPos, -0.3, sy * 1.15, zPos, 0.22);
      }
    }

    // Outer-Spoke Banded Centrifugal D-T Cryo-Spheres & HVDC Pods (0.60–0.85 g, anchored via pipe cradles!)
    for (const zPos of [-14.2, -16.4, -18.5]) {
      for (const sy of [-1, 1]) {
        addBandedCryoSphere(rotatingRing, -0.45, sy * 2.05, zPos, 0.95, ringStruts, [-0.45, sy * 0.85, zPos]);
      }
    }
    const hvdcPod = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 1.9, 5.8)), darkHullMat));
    hvdcPod.position.set(-2.0, 0, -16.3);
    rotatingRing.add(hvdcPod);

    // Opposite Spoke B (+Z) compact trim ballast pod
    const ballast = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.4, 1.2, 3.0)), darkHullMat));
    ballast.position.set(0, 1.3, 15.6);
    rotatingRing.add(ballast);
  }

  // Live Outer-Rim Tram Running Light Pool (up to 10 trams synced live to trafficSim.trams!)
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
  // 2. DESPUN CORE (Reactor, Shadow Shield, 1,000 m Boom, Loop 3, Zero-g Fuel Bay,
  //    165 m Clearance Drum, Stepped Inboard 0g Docking Hub & TRRJ Collar)
  // =========================================================================
  {
    const reactorPts = [
      new THREE.Vector2(0.1, -100.0),
      new THREE.Vector2(1.6, -99.8),
      new THREE.Vector2(2.6, -99.2),
      new THREE.Vector2(2.6, -97.2),
      new THREE.Vector2(1.8, -96.7),
      new THREE.Vector2(1.8, -96.3),
      new THREE.Vector2(3.1, -95.2),
      new THREE.Vector2(2.7, -95.0),
      new THREE.Vector2(1.4, -95.0),
    ];
    const reactGeo = trackGeo(new THREE.LatheGeometry(reactorPts, 24)).rotateZ(-Math.PI / 2);
    despunCore.add(enableShadow(new THREE.Mesh(reactGeo, darkHullMat)));

    const shieldFace = enableShadow(
      new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(3.12, 2.35, 1.1, 24)).rotateZ(Math.PI / 2), whiteHullMat)
    );
    shieldFace.position.set(-95.6, 0, 0);
    despunCore.add(shieldFace);
    addStrobe(despunCore, redGlowTex, -95.1, 3.15, 0, 1.8, 0.5);
    addStrobe(despunCore, redGlowTex, -95.1, -3.15, 0, 1.8, 3.6);

    // 1,000 m HVDC Boom Truss (x = -95.0 .. -3.8)
    despunStruts.addBoxTrussX(-95.0, -3.8, 1.08, 25, 0.145);

    // Loop 3 Fixed Boom Radiator Fins (350°C, dark oxidized bronze-copper + 3D metallic perimeter)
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
    }

    // Zero-g D-T Fuel & Industrial Bay (350 MWe, x = -32.0 .. -5.0)
    const indCore = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(22.5, 4.0, 4.0)), darkHullMat));
    indCore.position.set(-18.5, 0, 0);
    despunCore.add(indCore);

    // Cluster of banded white D-T Cryo-Spheres SOLIDLY cradled with pipe manifolds into indCore!
    for (const [cx, cy, cz, r, ax, ay, az] of [
      [-12.2, 3.6, 1.8, 1.85, -12.2, 1.8, 1.2],
      [-16.6, 3.6, 1.8, 1.85, -16.6, 1.8, 1.2],
      [-21.0, 3.6, 1.8, 1.85, -21.0, 1.8, 1.2],
      [-14.4, 3.5, -2.1, 1.75, -14.4, 1.8, -1.2],
      [-19.0, 3.5, -2.1, 1.75, -19.0, 1.8, -1.2],
      [-15.2, -3.9, 0.0, 1.8, -15.2, -1.8, 0.0],
      [-20.2, -3.9, 0.0, 1.8, -20.2, -1.8, 0.0],
      [-25.2, -3.9, 0.0, 1.8, -25.2, -1.8, 0.0],
    ]) {
      addBandedCryoSphere(despunCore, cx, cy, cz, r, despunStruts, [ax, ay, az]);
    }
    // Longitudinal cryo-manifold header pipes tying sphere rows together
    despunStruts.add(-12.2, 3.6, 1.8, -21.0, 3.6, 1.8, 0.24);
    despunStruts.add(-15.2, -3.9, 0.0, -25.2, -3.9, 0.0, 0.24);

    // Berthed Heavy Bulk D-T Tanker + mooring umbilical arm into Boom Industrial Bay
    const tanker = buildDetailedShip(14.5, 1.4, darkHullMat);
    tanker.position.set(-21.5, -7.2, 4.0);
    despunCore.add(tanker);
    despunStruts.add(-21.5, -2.0, 1.6, -21.5, -6.2, 3.6, 0.28);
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
        trackGeo(new THREE.TorusGeometry(2.95, 0.16, 8, 24)).rotateY(Math.PI / 2),
        darkHullMat
      );
      ring.position.x = cx;
      despunCore.add(ring);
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

    // ±Z Radial Stand-Off Docking Pylons + docking collar guide lights
    for (const px of [30.1, 35.4]) {
      const coreBeam = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.7, 1.35, 16.4)), darkHullMat));
      coreBeam.position.set(px, 0, 0);
      despunCore.add(coreBeam);
      for (const sz of [-1, 1]) {
        const collar = enableShadow(
          new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.15, 1.3, 1.2, 14)).rotateX(Math.PI / 2), whiteHullMat)
        );
        collar.position.set(px, 0, sz * 8.4);
        despunCore.add(collar);
        despunStruts.add(px - 1.2, 0.9, sz * 2.8, px - 0.6, 0.5, sz * 7.8, 0.12);
        despunStruts.add(px + 1.2, -0.9, sz * 2.8, px + 0.6, -0.5, sz * 7.8, 0.12);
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
      new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.42, 1.15, 3.2, 12)).rotateZ(Math.PI / 2), whiteHullMat)
    );
    tipMast.position.set(84.2, 0, 0);
    const dish = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.5, 0.4, 0.55, 16, 1, true)).rotateZ(Math.PI / 2),
      finFrameMat
    );
    dish.position.set(85.2, 1.1, 0);
    trrjMast.add(tipMast, dish);

    // Pulsing red wingtip aviation strobes
    const tips: Array<[number, number, number]> = [
      [44.1, l2Tip0 + 0.35, 0.0],
      [67.9, l2Tip1 + 0.35, 0.8],
      [44.1, -l2Tip0 - 0.35, 1.6],
      [67.9, -l2Tip1 - 0.35, 2.4],
      [82.4, l1Tip1 + 0.35, 3.2],
      [82.4, -l1Tip1 - 0.35, 4.0],
      [85.8, 0, 4.8],
    ];
    for (const [bx, by, ph] of tips) {
      addStrobe(trrjMast, redGlowTex, bx, by, 0, 2.1, ph);
    }
  }

  ringStruts.buildMesh(rotatingRing);
  despunStruts.buildMesh(despunCore);
  trrjStruts.buildMesh(trrjMast);

  // =========================================================================
  // 4. TWIN ANIMATED TRANSFER SHUTTLES + BOOM ORBITAL TUG (micro-activity!)
  // =========================================================================
  const plumeTex = createSoftGlowTexture('rgba(210, 240, 255, 0.92)', 'rgba(130, 195, 255, 0.28)');
  disposables.textures.push(plumeTex);

  const shuttles: Array<{ group: THREE.Group; plume: THREE.Sprite; phaseOffset: number }> = [];
  for (const phaseOffset of [0, 0.52]) {
    const sh = new THREE.Group();
    const sFuselage = enableShadow(
      new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.4, 2.1, 10)).rotateZ(Math.PI / 2), whiteHullMat)
    );
    const sWings = enableShadow(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.95, 0.11, 1.85)), darkHullMat));
    sWings.position.set(0.35, 0, 0);
    const sTail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.5, 0.6, 0.09)), darkHullMat);
    sTail.position.set(0.62, 0.3, 0);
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
    plume.position.set(1.25, 0, 0);
    plume.scale.set(2.5, 1.2, 1);
    sh.add(sFuselage, sWings, sTail, plume);
    despunCore.add(sh);
    shuttles.push({ group: sh, plume, phaseOffset });
  }

  // Compact Orbital Fuel Tug maneuvering near Boom Tanker Berth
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
  // 5. ROSS 128 b HORIZON SPHERE + RAYLEIGH SURFACE HAZE + SHARP LIMB HALO + GALACTIC STARFIELD
  //    Slightly diagonally offset planet center creates a natural ~11° sweeping orbital horizon!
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
  root.add(planetMesh);

  // Inner Rayleigh Aerial Haze shell (subtly washes continents & clouds into blue toward the horizon!)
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
  root.add(hazeMesh);

  // Outer thin razor-sharp Rayleigh scattering limb halo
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
  root.add(atmoMesh);

  // Starfield with subtle tilted Galactic Dust Band concentration (1 Points draw call)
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
    root.add(new THREE.Points(starGeo, starMat));
  }

  // Warm M4V Ross 128 distant solar glare halo (tracks sun azimuth!)
  const sunTex = createSoftGlowTexture('rgba(255, 200, 145, 0.58)', 'rgba(255, 115, 45, 0.16)');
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
  root.add(sunGlow);

  return {
    root,
    rotatingRing,
    despunCore,
    trrjMast,
    shuttles,
    boomTug: { group: tugGrp, plume: tugPlume },
    tramLightPool,
    strobes,
    planetMesh,
    atmoUniforms,
    hazeUniforms,
    sunGlow,
    disposables,
  };
}
