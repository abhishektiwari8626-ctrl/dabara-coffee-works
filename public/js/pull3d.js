import * as THREE from '/vendor/three/three.bundle.js';

/**
 * The pull, in real-time 3D. One restrained product moment on the dark ground of the stage: a roast drum with tumbling
 * beans, a mill, a filter dripping into the steel tumbler, then the long pour into the dabara. Procedural geometry only
 * (lathes, a tube, instanced beans and froth), brushed-steel physical materials lit by a generated studio room, soft
 * contact shadows and a little fog. No models, no textures, no downloads.
 *
 * It is a pure function of the pull progress (0 to 1, the same value that drives the four steps), so scrubbing back
 * and forth is always right. Only the steam also drifts with the clock.
 *
 * createPullScene({ host, getProgress }) puts a canvas in `host` and returns { start, stop, dispose, onLost, onRestored }.
 * It throws when WebGL is not available; the caller then keeps the SVG scene.
 */

const { MathUtils: M } = THREE;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const ramp = (t, a, b) => clamp01((t - a) / (b - a));
const smooth = (x) => x * x * (3 - 2 * x);
const inOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const outCubic = (x) => 1 - Math.pow(1 - x, 3);
const inQuad = (x) => x * x;
const lerp = M.lerp;

// The design tokens, as three.js colours.
const COLORS = {
  ground: 0x25160f, // --decoction: the stage background
  crema: 0xc98a45,
  steel: 0xa4b0b3,
  steelDark: 0x6f8084,
  coffee: 0x3b1f10,
  froth: 0xf0e2c6,
  beanGreen: 0x8fa56b,
  beanRoast: 0x7a4a26,
  beanDark: 0x3a2113,
  grain: 0x4a2a15,
};

function rng(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const lathe = (points, segments = 80) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), segments);

/** A soft round blob as a canvas texture, for shadows and the pool of light on the floor. */
function blobTexture(stops) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, colour] of stops) grad.addColorStop(at, colour);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createPullScene({ host, getProgress }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'pull-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  const maxDpr = window.innerWidth < 860 ? 1.5 : 2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.localClippingEnabled = true;
  host.append(canvas);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(COLORS.ground, 17, 34);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new THREE.RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.5;
  room.dispose?.();
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(27, 1, 0.1, 80);
  const key = new THREE.DirectionalLight(0xffd9ae, 1.1);
  key.position.set(-5, 7, 6);
  const rim = new THREE.DirectionalLight(0xa9c8d4, 1.4);
  rim.position.set(6, 4, -6);
  scene.add(key, rim);

  // ---------- materials ----------
  const steel = new THREE.MeshPhysicalMaterial({
    color: COLORS.steel,
    metalness: 1,
    roughness: 0.26,
    clearcoat: 0.55,
    clearcoatRoughness: 0.2,
    side: THREE.DoubleSide,
  });
  const steelDark = steel.clone();
  steelDark.color.set(COLORS.steelDark);
  steelDark.roughness = 0.42;
  const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 10);
  const coffee = new THREE.MeshPhysicalMaterial({
    color: COLORS.coffee,
    emissive: 0x100702,
    roughness: 0.16,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    side: THREE.DoubleSide,
  });
  const liquid = coffee.clone();
  liquid.clippingPlanes = [clip];
  const frothMat = new THREE.MeshPhysicalMaterial({ color: COLORS.froth, roughness: 0.4, clearcoat: 0.4, clearcoatRoughness: 0.35 });
  const beanMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.45, clearcoat: 0.3, clearcoatRoughness: 0.4 });
  const grainMat = new THREE.MeshPhysicalMaterial({ color: COLORS.grain, roughness: 0.8 });

  // ---------- floor: a pool of warm light and soft contact shadows ----------
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: blobTexture([[0, 'rgba(201,138,69,0.26)'], [0.5, 'rgba(201,138,69,0.09)'], [0.85, 'rgba(201,138,69,0.01)'], [1, 'rgba(201,138,69,0)']]),
      transparent: true,
      depthWrite: false,
      fog: false,
    }),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.scale.set(9.5, 4.6, 1);
  pool.position.set(0, 0.002, 0.2);
  scene.add(pool);
  const shadowTex = blobTexture([[0, 'rgba(0,0,0,0.85)'], [0.5, 'rgba(0,0,0,0.4)'], [1, 'rgba(0,0,0,0)']]);
  const shadow = (x, z, w, d) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, fog: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.006, z);
    m.scale.set(w, d, 1);
    m.userData = { w, d };
    scene.add(m);
    return m;
  };

  // ---------- layout (world units; the floor is y = 0) ----------
  const LEFT = -2.5;
  const BOWL = { x: 2.45, z: 0.15 };
  const H = 2.0; // tumbler height

  // ---------- roast drum with beans ----------
  const drum = new THREE.Group();
  drum.position.set(LEFT, 1.2, -0.2);
  const DR = 1.05;
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(DR, DR, 1.1, 64, 1, true), steelDark);
  shell.rotation.x = Math.PI / 2;
  const back = new THREE.Mesh(new THREE.CircleGeometry(DR, 64), steelDark);
  back.position.z = -0.55;
  back.material = new THREE.MeshPhysicalMaterial({ color: 0x2c1c14, roughness: 0.7, metalness: 0.3 });
  const frontRim = new THREE.Mesh(new THREE.TorusGeometry(DR, 0.055, 20, 96), steel);
  frontRim.position.z = 0.55;
  const backRim = frontRim.clone();
  backRim.position.z = -0.55;
  const ribs = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const rib = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.1, 8), steel);
    rib.rotation.x = Math.PI / 2;
    const a = (i / 6) * Math.PI * 2;
    rib.position.set(Math.cos(a) * (DR - 0.03), Math.sin(a) * (DR - 0.03), 0);
    ribs.add(rib);
  }
  const drumSpin = new THREE.Group();
  drumSpin.add(shell, ribs);
  drum.add(drumSpin, back, frontRim, backRim);
  scene.add(drum);

  const R = rng(7);
  const BEANS = 30;
  const beans = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 3), beanMat, BEANS);
  const beanSeed = Array.from({ length: BEANS }, () => ({ r: 0.3 + R() * 0.55, phase: R() * 6.28, swing: 0.8 + R() * 0.7, z: (R() - 0.5) * 0.7, spin: R() * 6, size: 0.15 + R() * 0.035 }));
  drum.add(beans);
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const green = new THREE.Color(COLORS.beanGreen);
  const roast = new THREE.Color(COLORS.beanRoast);
  const dark = new THREE.Color(COLORS.beanDark);
  const drumShadow = shadow(LEFT, -0.2, 3.1, 2.1);

  // ---------- mill with crank, grains and a pile ----------
  const mill = new THREE.Group();
  mill.position.set(LEFT, 0, -0.1);
  const millBody = new THREE.Mesh(
    lathe([[0, 0], [0.62, 0], [0.68, 0.05], [0.64, 0.9], [0.5, 0.96], [0.5, 1.02], [0.82, 1.7], [0.86, 1.76], [0.83, 1.78], [0.78, 1.7], [0.44, 1.04], [0.0, 1.04]]),
    steel,
  );
  const window_ = new THREE.Mesh(new THREE.TorusGeometry(0.655, 0.03, 16, 96), steelDark);
  window_.rotation.x = Math.PI / 2;
  window_.position.set(0, 0.42, 0);
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.3, 24), steel);
  spout.rotation.x = Math.PI / 2;
  spout.position.set(0, 0.74, 0.7);
  const crank = new THREE.Group();
  crank.position.set(0, 1.78, 0);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 16), steel);
  rod.position.y = 0.2;
  const arm = new THREE.Group();
  arm.position.y = 0.5;
  const armBar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.9, 16), steel);
  armBar.rotation.z = Math.PI / 2;
  armBar.position.x = 0.4;
  const knob = new THREE.Mesh(new THREE.IcosahedronGeometry(0.09, 3), steel);
  knob.position.set(0.86, 0.06, 0);
  const knobStem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.14, 12), steel);
  knobStem.position.set(0.86, 0, 0);
  arm.add(armBar, knob, knobStem);
  crank.add(rod, arm);
  const pile = new THREE.Mesh(lathe([[0, 0], [0.52, 0], [0.34, 0.12], [0.12, 0.3], [0, 0.34]], 40), grainMat);
  pile.position.set(0, 0, 0.98);
  mill.add(millBody, window_, spout, crank, pile);
  scene.add(mill);
  const GRAINS = 34;
  const grains = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), grainMat, GRAINS);
  grains.frustumCulled = false;
  mill.add(grains);
  const millShadow = shadow(LEFT, -0.05, 2.3, 2.0);

  // ---------- the tumbler, its filter and the liquid inside ----------
  const tumbler = new THREE.Group();
  const rOf = (y) => lerp(0.45, 0.565, y / H);
  const tumblerProfile = [[0, 0], [0.37, 0], [0.43, 0.035], [rOf(0.12), 0.12]];
  for (let y = 0.4; y < H - 0.1; y += 0.3) tumblerProfile.push([rOf(y), y]);
  tumblerProfile.push([rOf(H - 0.34) - 0.012, H - 0.34], [rOf(H - 0.31), H - 0.31]); // a groove, as on the drawn one
  tumblerProfile.push([rOf(H - 0.1), H - 0.1], [0.578, H - 0.03], [0.585, H], [0.572, H + 0.015], [0.552, H + 0.005], [0.545, H - 0.03]);
  tumblerProfile.push([rOf(H - 0.1) - 0.04, H - 0.1], [0.43, 0.2], [0.0, 0.2]);
  const body = new THREE.Mesh(lathe(tumblerProfile, 96), steel);
  const inner = [[0, 0.2], [0.425, 0.2]];
  for (let y = 0.3; y <= H + 0.2; y += 0.3) inner.push([rOf(Math.min(y, H)) - 0.045, y]);
  const liquidBody = new THREE.Mesh(lathe(inner, 64), liquid);
  tumbler.add(body, liquidBody);
  scene.add(tumbler);
  const tumblerShadow = shadow(0, 0, 1.9, 1.5);

  const filter = new THREE.Group();
  const filterBody = new THREE.Mesh(
    lathe([[0, 0], [0.5, 0], [0.62, 0.06], [0.62, 0.52], [0.54, 0.58], [0.54, 1.0], [0.5, 1.06], [0.12, 1.08], [0.085, 1.1], [0.085, 1.38], [0.15, 1.44], [0.15, 1.5], [0.08, 1.52], [0, 1.52]], 80),
    steel,
  );
  filter.add(filterBody);
  scene.add(filter);
  const dripMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), coffee, 3);
  dripMesh.frustumCulled = false;
  scene.add(dripMesh);

  // ---------- the dabara ----------
  const bowl = new THREE.Mesh(
    lathe([[0, 0], [0.55, 0], [0.62, 0.04], [0.9, 0.1], [1.25, 0.27], [1.46, 0.5], [1.5, 0.62], [1.48, 0.65], [1.44, 0.62], [1.4, 0.55], [1.2, 0.36], [0.85, 0.2], [0.0, 0.16]], 120),
    steel,
  );
  bowl.position.set(BOWL.x, 0, BOWL.z);
  scene.add(bowl);
  const surface = new THREE.Mesh(new THREE.CircleGeometry(1.2, 64), coffee);
  surface.rotation.x = -Math.PI / 2;
  surface.position.set(BOWL.x, 0.5, BOWL.z);
  scene.add(surface);
  const bowlShadow = shadow(BOWL.x, BOWL.z, 4.2, 3.0);

  const FROTH = 150;
  const froth = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), frothMat, FROTH);
  froth.frustumCulled = false;
  const frothSeed = Array.from({ length: FROTH }, () => {
    const a = R() * 6.28;
    const r = Math.sqrt(R()) * 1.02;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r * 0.92, s: 0.04 + R() * R() * 0.13, at: R() };
  });
  scene.add(froth);
  const cap = new THREE.Mesh(new THREE.CircleGeometry(1.06, 64), new THREE.MeshPhysicalMaterial({ color: 0xd8c29a, roughness: 0.5, clearcoat: 0.3 }));
  cap.rotation.x = -Math.PI / 2;
  cap.position.set(BOWL.x, 0.512, BOWL.z);
  scene.add(cap);
  const ripples = [0, 1].map(() => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 8, 64), new THREE.MeshBasicMaterial({ color: COLORS.froth, transparent: true, opacity: 0, fog: false }));
    m.rotation.x = Math.PI / 2;
    scene.add(m);
    return m;
  });

  // steam: soft sprites drifting up from the cup
  const STEAM = 34;
  const steamGeo = new THREE.BufferGeometry();
  steamGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(STEAM * 3), 3));
  const steamSeed = Array.from({ length: STEAM }, () => ({ x: (R() - 0.5) * 1.3, z: (R() - 0.5) * 0.9, speed: 0.5 + R() * 0.5, off: R() }));
  const steamMat = new THREE.PointsMaterial({
    map: blobTexture([[0, 'rgba(240,226,198,0.55)'], [0.5, 'rgba(240,226,198,0.18)'], [1, 'rgba(240,226,198,0)']]),
    size: 0.9,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const steam = new THREE.Points(steamGeo, steamMat);
  steam.frustumCulled = false;
  scene.add(steam);

  // the stream: a tube that is redrawn from the lip while the tumbler moves, revealed from its start
  const streamMat = coffee.clone();
  streamMat.emissive.set(0x24110a);
  let stream = null;
  const lip = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const buildStream = (reveal) => {
    if (stream) {
      stream.geometry.dispose();
      scene.remove(stream);
      stream = null;
    }
    if (reveal <= 0.001) return;
    const end = new THREE.Vector3(BOWL.x + 0.1, 0.52, BOWL.z);
    const curve = new THREE.CubicBezierCurve3(lip.clone(), lip.clone().add(tmp.set(0.55, 0.05, 0)), new THREE.Vector3(end.x - 0.05, lip.y - 1.3, BOWL.z), end);
    const geo = new THREE.TubeGeometry(curve, 56, 0.062, 10, false);
    const perRing = 10 * 6;
    geo.setDrawRange(0, Math.max(6, Math.floor(56 * reveal)) * perRing);
    stream = new THREE.Mesh(geo, streamMat);
    stream.frustumCulled = false;
    scene.add(stream);
  };

  // ---------- the state of everything at time t (0 to 4, one unit per step) ----------
  const state = { stage: 'idle' };
  let clock = 0;
  function pose(p, seconds) {
    const t = clamp01(p) * 4;

    // 01 roast: the drum turns, the beans ride up the wall and tumble back, green to brown to dark
    const roastT = ramp(t, 0.1, 1.0);
    drumSpin.rotation.z = -t * 1.6;
    for (let i = 0; i < BEANS; i++) {
      const b = beanSeed[i];
      const angle = -Math.PI / 2 + Math.sin(t * 4.2 * b.swing + b.phase) * 1.15;
      const r = b.r * (DR - 0.2);
      dummy.position.set(Math.cos(angle) * r, Math.sin(angle) * r * 0.9 - 0.12, b.z);
      dummy.rotation.set(t * b.spin, t * b.spin * 0.7 + b.phase, t * b.spin * 0.4);
      dummy.scale.set(b.size, b.size * 0.66, b.size * 0.78);
      dummy.updateMatrix();
      beans.setMatrixAt(i, dummy.matrix);
      const k = clamp01(roastT * 1.15 - b.phase / 40);
      tint.copy(green).lerp(roast, smooth(clamp01(k * 1.6))).lerp(dark, smooth(clamp01(k * 1.6 - 0.9)));
      beans.setColorAt(i, tint);
    }
    beans.instanceMatrix.needsUpdate = true;
    beans.instanceColor.needsUpdate = true;
    const drumOut = inOut(ramp(t, 1.0, 1.32));
    drum.scale.setScalar(Math.max(0.0001, 1 - drumOut));
    drum.visible = drumOut < 0.999;
    drum.rotation.y = drumOut * -0.8;
    drumShadow.material.opacity = 1 - drumOut;
    drumShadow.visible = drumShadow.material.opacity > 0.01;

    // 02 grind: the mill rises where the drum was, the crank swings, grains fall and pile up
    const millIn = outCubic(ramp(t, 1.0, 1.4));
    const millOut = inOut(ramp(t, 2.0, 2.4));
    mill.visible = millIn > 0.001 && millOut < 0.999;
    mill.scale.setScalar(Math.max(0.0001, millIn * (1 - millOut)));
    mill.position.x = LEFT - millOut * 1.4;
    arm.rotation.y = -ramp(t, 1.1, 2.0) * Math.PI * 14;
    millShadow.material.opacity = millIn * (1 - millOut);
    millShadow.visible = mill.visible;
    pile.scale.set(1, Math.max(0.001, ramp(t, 1.4, 1.95)), 1);
    for (let i = 0; i < GRAINS; i++) {
      const start = 1.25 + i * 0.022;
      const u = clamp01((t - start) / 0.3);
      const falling = u > 0 && u < 1 && t < 2.1;
      const y = lerp(0.72, 0.1 + 0.2 * ramp(t, 1.4, 1.95), inQuad(u));
      dummy.position.set(Math.sin(i * 12.9) * 0.03, y, 0.98 + Math.sin(i * 7.1) * 0.05);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(falling ? 0.034 : 0.0001);
      dummy.updateMatrix();
      grains.setMatrixAt(i, dummy.matrix);
    }
    grains.instanceMatrix.needsUpdate = true;

    // 03 decoct: the filter hovers over the tumbler and drips; the level in the tumbler rises
    const fIn = outCubic(ramp(t, 2.0, 2.4));
    const fOut = inOut(ramp(t, 3.0, 3.35));
    filter.visible = fIn > 0.001 && fOut < 0.999;
    filter.scale.setScalar(Math.max(0.0001, fIn * (1 - fOut)));
    filter.position.set(0, 2.5 + (1 - fIn) * 1.6 + fOut * 2.2, 0);
    const fill = ramp(t, 2.15, 2.93) * 0.78 - ramp(t, 3.5, 4.0) * 0.4;
    const dripOn = t > 2.25 && t < 3.0;
    const levelNow = 0.2 + fill * 1.75;
    for (let i = 0; i < 3; i++) {
      const u = (((t - 2.2) * 5.5 + i / 3) % 1 + 1) % 1;
      dummy.position.set((i - 1) * 0.12, lerp(2.42, Math.max(levelNow, 1.5), inQuad(u)), (i - 1) * 0.05);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.05, 0.075, 0.05);
      if (!dripOn) dummy.scale.setScalar(0.0001);
      dummy.updateMatrix();
      dripMesh.setMatrixAt(i, dummy.matrix);
    }
    dripMesh.instanceMatrix.needsUpdate = true;

    // 04 pull: the tumbler is lifted, tilted and pours in a long arc; froth forms in the dabara
    const lift = inOut(ramp(t, 3.05, 3.6));
    const tilt = lift * 1.08; // radians, toward the dabara
    tumbler.position.set(lerp(0, -0.35, lift), lift * 2.55, 0);
    tumbler.rotation.z = -tilt;
    tumbler.updateMatrixWorld(true);
    lip.set(0.585, H, 0);
    tumbler.localToWorld(lip);
    lip.x += 0.03;
    lip.y -= 0.01;
    // the level is flat in the world: it follows the fill, but can never stand above the lowest point of the rim
    const lowRim = tumbler.localToWorld(new THREE.Vector3(0.585, H, 0)).y;
    const base = tumbler.localToWorld(new THREE.Vector3(0, 0.2, 0)).y;
    const natural = base + (fill * 1.75) * Math.cos(tilt);
    clip.constant = Math.min(natural, lowRim - 0.015);
    liquidBody.visible = fill > 0.004;
    tumblerShadow.position.set(tumbler.position.x * 0.8, 0.006, 0);
    const grow = 1 + lift * 1.1;
    tumblerShadow.scale.set(tumblerShadow.userData.w * grow, tumblerShadow.userData.d * grow, 1);
    tumblerShadow.material.opacity = 1 - lift * 0.65;

    buildStream(ramp(t, 3.42, 3.8));

    const surf = inOut(ramp(t, 3.68, 4.0));
    surface.visible = surf > 0.002;
    surface.scale.setScalar(Math.max(0.0001, 0.15 + surf * 0.85));
    const capK = outCubic(ramp(t, 3.78, 4.0));
    cap.visible = capK > 0.003;
    cap.scale.setScalar(Math.max(0.0001, capK));
    for (let i = 0; i < FROTH; i++) {
      const f = frothSeed[i];
      const grow = outCubic(ramp(t, 3.74 + f.at * 0.2, 3.96 + f.at * 0.06));
      dummy.position.set(BOWL.x + f.x * surf, 0.52 + f.s * 0.3 * grow, BOWL.z + f.z * surf);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(f.s * grow, f.s * grow * 0.8, f.s * grow);
      dummy.updateMatrix();
      froth.setMatrixAt(i, dummy.matrix);
    }
    froth.instanceMatrix.needsUpdate = true;
    ripples.forEach((rm, i) => {
      const on = ramp(t, 3.8, 3.86);
      const u = (((t - 3.8) * 2.6 + i * 0.5) % 1 + 1) % 1;
      rm.position.set(BOWL.x + 0.1, 0.52, BOWL.z);
      rm.scale.setScalar(0.1 + u * 0.75);
      rm.material.opacity = on * (1 - u) * 0.55;
    });
    bowlShadow.material.opacity = 1;

    // steam over the cup, the only thing that follows the clock
    const sOn = ramp(t, 3.82, 4.0);
    steamMat.opacity = sOn * 0.9;
    const pos = steamGeo.attributes.position;
    for (let i = 0; i < STEAM; i++) {
      const s = steamSeed[i];
      const u = (seconds * 0.1 * s.speed + s.off) % 1;
      pos.setXYZ(i, BOWL.x + s.x + Math.sin(u * 6 + i) * 0.12, 0.8 + u * 1.9, BOWL.z + s.z);
    }
    pos.needsUpdate = true;
    steam.visible = sOn > 0.01;
    return t;
  }

  // ---------- camera: a slow orbit tied to the pour, fitted to whatever box it is given ----------
  const target = new THREE.Vector3();
  function frame(p, seconds) {
    const t = clamp01(p) * 4;
    const aspect = camera.aspect;
    const halfFov = M.degToRad(camera.fov / 2);
    const needW = 8.7;
    const needH = 5.2;
    const dist = Math.max(needW / 2 / (Math.tan(halfFov) * aspect), needH / 2 / Math.tan(halfFov));
    const az = lerp(-0.2, 0.22, smooth(p)) + Math.sin(seconds * 0.35) * 0.012;
    const el = lerp(0.2, 0.3, smooth(ramp(t, 1.8, 3.6))) + Math.sin(seconds * 0.27) * 0.008;
    // the view rises a little when the tumbler is lifted so the whole pour stays in frame
    const ty = lerp(aspect < 1 ? 2.5 : 1.55, aspect < 1 ? 3.0 : 2.0, ramp(t, 3.0, 3.6));
    target.set(0.05, ty, 0);
    camera.position.set(target.x + Math.sin(az) * Math.cos(el) * dist, target.y + Math.sin(el) * dist, target.z + Math.cos(az) * Math.cos(el) * dist);
    camera.lookAt(target);
    camera.fov = 27;
  }

  // ---------- size, loop, context loss ----------
  const resize = () => {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  const t0 = performance.now();
  let raf = 0;
  let running = false;
  let lost = false;
  const draw = () => {
    if (lost) return;
    const seconds = (performance.now() - t0) / 1000;
    const p = getProgress();
    pose(p, seconds);
    frame(p, seconds);
    renderer.render(scene, camera);
  };
  const loop = () => {
    raf = 0;
    if (!running) return;
    draw();
    raf = requestAnimationFrame(loop);
  };

  const listeners = { lost: [], restored: [] };
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
    listeners.lost.forEach((fn) => fn());
  });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    draw();
    listeners.restored.forEach((fn) => fn());
  });

  draw(); // compiles the shaders now, while the section is still off screen
  return {
    canvas,
    draw,
    start() {
      running = true;
      if (!raf) raf = requestAnimationFrame(loop);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
      raf = 0;
    },
    onLost: (fn) => listeners.lost.push(fn),
    onRestored: (fn) => listeners.restored.push(fn),
    dispose() {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        const m = o.material;
        if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.map?.dispose?.(), x.dispose()));
      });
      scene.environment?.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
