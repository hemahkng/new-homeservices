import * as T from 'three';

/** Places in the house a label can point at: trade code → point. */
export type Spot = 'electrician' | 'plumbing' | 'painting' | 'carpentry' | 'ac' | 'cleaning' | 'appliance';
export interface Scene3D {
  /** Where a spot is now, in pixels of the canvas. */
  at(spot: Spot): { x: number; y: number };
  size(w: number, h: number): void;
  /** Pointer from -1 to 1 in both directions: the house turns a little towards it. */
  look(x: number, y: number): void;
  frame(seconds: number): void;
  dispose(): void;
}

const mat = (color: number, o: T.MeshStandardMaterialParameters = {}) => new T.MeshStandardMaterial({ color, roughness: 0.78, ...o });
const glow = (color: number, k = 1.6) => new T.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: k });

/**
 * A South Indian house at dusk, cut open like a doll's house: flat terrace with a water tank, a kolam at the door,
 * a coconut palm, and in every room something we repair. Built from simple shapes, so no model file is loaded.
 */
export function houseScene(canvas: HTMLCanvasElement, o: { ratio?: number; shadows?: boolean } = {}): Scene3D {
  const r = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  r.setPixelRatio(o.ratio ?? 1);
  r.shadowMap.enabled = o.shadows ?? true;
  r.shadowMap.type = T.PCFShadowMap;
  r.toneMapping = T.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.18;
  const scene = new T.Scene();
  const cam = new T.PerspectiveCamera(26, 1, 0.1, 100);
  const world = new T.Group();
  scene.add(world);

  const add = (geo: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0, into: T.Object3D = world, cast = true) => {
    const q = new T.Mesh(geo, m);
    q.position.set(x, y, z);
    q.castShadow = cast;
    q.receiveShadow = true;
    into.add(q);
    return q;
  };
  const box = (w: number, h: number, d: number, m: T.Material, x: number, y: number, z: number, into?: T.Object3D) => add(new T.BoxGeometry(w, h, d), m, x, y + h / 2, z, into);
  const rod = (rad: number, h: number, m: T.Material, x: number, y: number, z: number, into?: T.Object3D, top = rad) => add(new T.CylinderGeometry(top, rad, h, 24), m, x, y + h / 2, z, into);
  const ball = (rad: number, m: T.Material, x: number, y: number, z: number, into?: T.Object3D) => add(new T.SphereGeometry(rad, 24, 16), m, x, y, z, into);

  /* light: a blue evening outside, warm lamps inside */
  scene.add(new T.HemisphereLight(0x8fa8ff, 0x2a2350, 1.5));
  const moon = new T.DirectionalLight(0xc9d6ff, 2.3);
  moon.position.set(5, 9, 8);
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  moon.shadow.camera.left = moon.shadow.camera.bottom = -7;
  moon.shadow.camera.right = moon.shadow.camera.top = 7;
  moon.shadow.bias = -0.0006;
  moon.shadow.normalBias = 0.03;
  scene.add(moon);
  const lamp = (x: number, y: number, z: number, k: number, c = 0xffc27a) => {
    const l = new T.PointLight(c, k, 4.2, 1.6);
    l.position.set(x, y, z);
    world.add(l);
    return l;
  };

  /* materials */
  const wall = mat(0xf6ead9);
  const outer = mat(0x5f7cff);
  const slab = mat(0xffffff, { roughness: 0.6 });
  const wood = mat(0xb87345);
  const dark = mat(0x27304f);
  const steel = mat(0xd5dcea, { metalness: 0.75, roughness: 0.28 });
  const teal = mat(0x17b3a3);
  const coral = mat(0xff7a59);
  const cream = mat(0xfff7ea);
  const leaf = mat(0x2fae6b);

  /* ground */
  const base = add(new T.CylinderGeometry(5.1, 5.3, 0.34, 72), mat(0x2b3a86), 0, -0.17, 0.35);
  base.castShadow = false;
  add(new T.CylinderGeometry(4.95, 4.95, 0.04, 72), mat(0x3fa877), 0, 0.02, 0.35, world, false);
  const road = add(new T.RingGeometry(3.95, 4.8, 72, 1, Math.PI * 1.08, Math.PI * 0.84), mat(0x3a4470), 0, 0.05, 0.35, world, false);
  road.rotation.x = -Math.PI / 2;
  for (let n = 0; n < 9; n++) {
    const a = Math.PI * (1.13 + n * 0.092);
    const dash = add(new T.PlaneGeometry(0.26, 0.05), mat(0xe9edff), Math.cos(a) * 4.38, 0.06, 0.35 - Math.sin(a) * 4.38, world, false);
    dash.rotation.set(-Math.PI / 2, 0, a + Math.PI / 2);
  }

  /* house: two floors, open to the front */
  const W = 4.6, D = 2.5, H = 1.62, Z = -0.55;
  box(W + 0.36, 0.18, D + 0.36, slab, 0, 0.03, Z);
  for (const f of [0, 1]) {
    const y = 0.21 + f * (H + 0.14);
    box(W, H, 0.12, wall, 0, y, Z - D / 2);
    box(0.12, H, D, outer, -W / 2, y, Z);
    box(0.12, H, D * 0.42, outer, W / 2, y, Z - D * 0.29);
    box(0.1, H, D * 0.96, wall, f ? 0.25 : -0.2, y, Z);
    box(W + 0.2, 0.14, D + 0.16, slab, 0, y + H, Z);
  }
  // Floors of the rooms
  box(2.02, 0.03, D - 0.14, mat(0xdfe7f5), -1.23, 0.21, Z);
  box(2.36, 0.03, D - 0.14, wood, 1.04, 0.21, Z);
  box(2.44, 0.03, D - 0.14, mat(0xc98a5b), -1.02, 1.97, Z);
  box(1.92, 0.03, D - 0.14, mat(0xe8ecf6), 1.28, 1.97, Z);

  /* terrace: parapet, tank, solar water heater, stairs head */
  const top = 3.87;
  box(W + 0.2, 0.3, 0.1, outer, 0, top, Z - D / 2 - 0.02);
  box(0.1, 0.3, D + 0.16, outer, -W / 2 - 0.05, top, Z);
  box(0.1, 0.3, D + 0.16, outer, W / 2 + 0.05, top, Z);
  box(W + 0.2, 0.12, 0.08, outer, 0, top, Z + D / 2 + 0.04);
  for (const x of [-1.86, -1.14]) for (const z of [-1.3, -0.7]) rod(0.035, 0.3, dark, x, top, z);
  box(0.95, 0.06, 0.85, slab, -1.5, top + 0.3, -1);
  const black = mat(0x1d2337, { roughness: 0.45 });
  rod(0.42, 0.62, black, -1.5, top + 0.36, -1);
  for (const n of [0.12, 0.28, 0.44]) { const g = add(new T.TorusGeometry(0.42, 0.022, 8, 40), black, -1.5, top + 0.36 + n, -1); g.rotation.x = Math.PI / 2; }
  rod(0.42, 0.13, black, -1.5, top + 0.98, -1, world, 0.16);
  rod(0.13, 0.05, coral, -1.5, top + 1.11, -1);
  const sun = new T.Group();
  sun.position.set(0.35, top + 0.08, -0.75);
  world.add(sun);
  const pane = add(new T.BoxGeometry(1.15, 0.05, 0.85), mat(0x23419f, { metalness: 0.5, roughness: 0.18 }), 0, 0.3, 0, sun);
  pane.rotation.x = 0.55;
  for (const x of [-0.28, 0, 0.28]) { const l = add(new T.BoxGeometry(0.02, 0.06, 0.85), steel, x, 0.302, 0, sun); l.rotation.x = 0.55; }
  const barrel = add(new T.CylinderGeometry(0.13, 0.13, 1.2, 24), steel, 0, 0.6, -0.38, sun);
  barrel.rotation.z = Math.PI / 2;
  box(0.95, 0.78, 0.95, wall, 1.75, top, -1.12);
  box(1.1, 0.08, 1.1, slab, 1.75, top + 0.78, -1.12);
  box(0.42, 0.58, 0.04, teal, 1.75, top, -0.63);

  /* kitchen: counter, sink, tap, fridge */
  box(1.24, 0.5, 0.52, teal, -1.55, 0.24, -1.45);
  box(1.3, 0.05, 0.58, cream, -1.55, 0.74, -1.44);
  box(0.5, 0.03, 0.34, steel, -1.72, 0.775, -1.4);
  for (const x of [-1.95, -1.55, -1.15]) box(0.025, 0.12, 0.02, steel, x, 0.52, -1.18);
  rod(0.028, 0.34, steel, -1.72, 0.79, -1.6);
  const spout = add(new T.TorusGeometry(0.1, 0.027, 10, 24, Math.PI), steel, -1.72, 1.13, -1.5);
  spout.rotation.y = Math.PI / 2;
  const drops = [0, 1, 2].map(() => ball(0.032, new T.MeshStandardMaterial({ color: 0x7fd0ff, emissive: 0x2f8fff, emissiveIntensity: 0.9, roughness: 0.1 }), -1.72, 1, -1.4));
  box(1.24, 0.34, 0.24, coral, -1.55, 1.32, -1.62);
  box(0.5, 1.12, 0.5, mat(0xe8eefb, { metalness: 0.25, roughness: 0.35 }), -0.62, 0.24, -1.42);
  box(0.51, 0.018, 0.02, dark, -0.62, 1.0, -1.165);
  box(0.025, 0.2, 0.03, dark, -0.8, 1.06, -1.15);
  box(0.025, 0.3, 0.03, dark, -0.8, 0.62, -1.15);
  // washing machine
  box(0.52, 0.6, 0.46, cream, -1.93, 0.24, -0.55);
  const drum = add(new T.TorusGeometry(0.15, 0.03, 12, 32), steel, -1.93, 0.52, -0.31);
  const eye = add(new T.CircleGeometry(0.14, 32), mat(0x6fb6ff, { roughness: 0.1 }), -1.93, 0.52, -0.312);
  eye.castShadow = false;

  /* living room: sofa, lamp, picture, shelf, door */
  box(1.05, 0.22, 0.5, coral, 0.62, 0.3, -1.3);
  box(1.05, 0.34, 0.14, coral, 0.62, 0.44, -1.52);
  for (const x of [0.12, 1.12]) box(0.14, 0.34, 0.5, coral, x, 0.3, -1.3);
  box(0.28, 0.22, 0.09, cream, 0.4, 0.53, -1.38);
  box(0.28, 0.22, 0.09, teal, 0.84, 0.53, -1.38);
  box(0.75, 0.05, 0.4, wood, 0.62, 0.45, -0.55);
  for (const x of [0.32, 0.92]) box(0.05, 0.22, 0.32, wood, x, 0.24, -0.55);
  box(0.62, 0.42, 0.03, dark, 0.62, 1.1, -1.72);
  box(0.54, 0.34, 0.035, glow(0x4f8cff, 0.55), 0.62, 1.14, -1.715);
  rod(0.12, 0.03, dark, 1.42, 0.24, -1.45);
  rod(0.016, 0.8, dark, 1.42, 0.26, -1.45);
  rod(0.17, 0.2, glow(0xffd08a, 1.4), 1.42, 1.02, -1.45, world, 0.1);
  box(0.62, 1.2, 0.06, wood, 1.9, 0.24, -1.7);
  ball(0.03, steel, 1.7, 0.84, -1.65);

  /* bedroom: bed, ceiling fan, air conditioner, window */
  box(1.25, 0.2, 1.05, wood, -1.45, 2.0, -1.12);
  box(1.2, 0.16, 1.0, cream, -1.45, 2.2, -1.1);
  box(1.22, 0.05, 0.62, mat(0x5f7cff), -1.45, 2.34, -0.9);
  box(1.25, 0.5, 0.08, wood, -1.45, 2.0, -1.66);
  for (const x of [-1.75, -1.15]) box(0.42, 0.1, 0.24, slab, x, 2.36, -1.42);
  box(0.8, 0.24, 0.18, slab, -0.35, 3.05, -1.66);
  box(0.66, 0.03, 0.02, mat(0x7fd0ff, { emissive: 0x4fb0ff, emissiveIntensity: 1 }), -0.35, 3.08, -1.56);
  const airs = [0, 1, 2].map((n) => {
    const l = add(new T.TubeGeometry(new T.CatmullRomCurve3([new T.Vector3(0, 0, 0), new T.Vector3(0.03, -0.12, 0.08), new T.Vector3(-0.03, -0.26, 0.13), new T.Vector3(0.02, -0.4, 0.2)]), 16, 0.011, 6), new T.MeshBasicMaterial({ color: 0xaee0ff, transparent: true }), -0.58 + n * 0.23, 3.02, -1.55, world, false);
    return l;
  });
  const fan = new T.Group();
  fan.position.set(-1.05, 3.27, -0.5);
  world.add(fan);
  rod(0.02, 0.3, dark, -1.05, 3.3, -0.5);
  rod(0.12, 0.09, mat(0xffb84d), 0, -0.05, 0, fan);
  for (let n = 0; n < 3; n++) {
    const arm = new T.Group();
    arm.rotation.y = (n * Math.PI * 2) / 3;
    fan.add(arm);
    const b = add(new T.BoxGeometry(0.62, 0.02, 0.17), mat(0xffb84d), 0.42, 0, 0, arm);
    b.rotation.x = 0.18;
  }

  /* room being painted: half blue wall, ladder, roller, bucket */
  box(1.02, H - 0.08, 0.02, mat(0x8a5cff), 0.82, 2.0, -1.735);
  const edge = box(0.3, 0.9, 0.022, mat(0x8a5cff), 1.44, 2.5, -1.734);
  const roller = new T.Group();
  roller.position.set(1.45, 2.75, -1.6);
  world.add(roller);
  const roll = add(new T.CylinderGeometry(0.07, 0.07, 0.34, 20), mat(0xa889ff), 0, 0, 0, roller);
  roll.rotation.z = Math.PI / 2;
  box(0.02, 0.02, 0.14, steel, 0.2, -0.02, 0.04, roller);
  box(0.02, 0.26, 0.02, steel, 0.2, -0.26, 0.11, roller);
  box(0.05, 0.26, 0.05, coral, 0.2, -0.5, 0.11, roller);
  const ladder = new T.Group();
  ladder.position.set(1.95, 2, -1.0);
  ladder.rotation.y = -0.35;
  world.add(ladder);
  for (const s of [-1, 1]) for (const x of [-0.18, 0.18]) { const l = box(0.04, 1.1, 0.04, mat(0xffb84d), x, 0, s * 0.17, ladder); l.rotation.x = -s * 0.16; }
  for (const y of [0.25, 0.5, 0.75]) box(0.36, 0.035, 0.05, mat(0xffb84d), 0, y, 0.17 - y * 0.15, ladder);
  rod(0.13, 0.22, steel, 1.1, 2.0, -0.75, world, 0.15);
  add(new T.CylinderGeometry(0.135, 0.135, 0.02, 24), mat(0x8a5cff), 1.1, 2.215, -0.75);

  /* steps and kolam */
  box(1.0, 0.1, 0.32, slab, 1.2, 0.03, 0.98);
  const kolam = new T.Group();
  kolam.position.set(1.2, 0.055, 1.85);
  kolam.rotation.x = -Math.PI / 2;
  world.add(kolam);
  const chalk = new T.MeshBasicMaterial({ color: 0xffffff });
  for (let n = 0; n < 8; n++) {
    const a = (n * Math.PI) / 4;
    const p = new T.Mesh(new T.TorusGeometry(0.17, 0.014, 6, 32), chalk);
    p.scale.y = 0.55;
    p.position.set(Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0);
    p.rotation.z = a;
    kolam.add(p);
    const dot = new T.Mesh(new T.CircleGeometry(0.022, 12), chalk);
    dot.position.set(Math.cos(a + 0.39) * 0.44, Math.sin(a + 0.39) * 0.44, 0);
    kolam.add(dot);
  }

  /* palms and bushes */
  const palm = (x: number, z: number, h: number, lean: number) => {
    const g = new T.Group();
    g.position.set(x, 0, z);
    world.add(g);
    const curve = new T.CatmullRomCurve3([new T.Vector3(0, 0, 0), new T.Vector3(lean * 0.25, h * 0.5, 0), new T.Vector3(lean, h, 0)]);
    add(new T.TubeGeometry(curve, 20, 0.085, 10), mat(0x9a6b4b), 0, 0, 0, g);
    const crown = new T.Group();
    crown.position.set(lean, h, 0);
    g.add(crown);
    for (let n = 0; n < 9; n++) {
      const a = (n * Math.PI * 2) / 9;
      const f = new T.TubeGeometry(new T.CatmullRomCurve3([new T.Vector3(0, 0, 0), new T.Vector3(0.42, 0.2, 0), new T.Vector3(0.86, 0.02, 0), new T.Vector3(1.1, -0.38, 0)]), 16, 0.09, 6);
      f.scale(1, 1, 1.5);
      const q = add(f, n % 2 ? leaf : mat(0x24945a), 0, 0, 0, crown);
      q.scale.y = 0.75 + (n % 3) * 0.12;
      q.rotation.y = a;
    }
    for (const a of [0, 2, 4]) ball(0.1, mat(0x7a4a2c), Math.cos(a) * 0.13, -0.08, Math.sin(a) * 0.13, crown);
    return crown;
  };
  const crowns = [palm(-3.55, -0.7, 3.5, -0.35), palm(3.45, -1.5, 2.7, 0.35)];
  for (const [x, z, s] of [[-2.85, 0.75, 0.3], [-3.2, 1.1, 0.22], [2.9, -0.2, 0.28], [3.2, 0.15, 0.2], [-0.55, 1.05, 0.17], [2.05, 1.05, 0.17]]) { const b = ball(s, leaf, x, s * 0.75, z); b.scale.y = 0.85; }

  /* the vendor's scooter with a tool box */
  const bike = new T.Group();
  world.add(bike);
  const tyre = mat(0x161b2e);
  const wheels = [-0.36, 0.36].map((x) => add(new T.TorusGeometry(0.135, 0.05, 12, 28), tyre, x, 0.185, 0, bike));
  box(0.5, 0.07, 0.2, mat(0xffb84d), 0, 0.2, 0, bike);
  box(0.36, 0.26, 0.22, mat(0xffb84d), -0.24, 0.24, 0, bike);
  box(0.42, 0.07, 0.2, dark, -0.2, 0.5, 0, bike);
  const front = box(0.08, 0.48, 0.24, mat(0xffb84d), 0.3, 0.22, 0, bike);
  front.rotation.z = 0.22;
  box(0.05, 0.04, 0.42, dark, 0.24, 0.72, 0, bike);
  ball(0.05, glow(0xfff0c2, 3), 0.33, 0.6, 0, bike);
  box(0.28, 0.24, 0.28, coral, -0.46, 0.57, 0, bike);
  box(0.29, 0.04, 0.29, slab, -0.46, 0.67, 0, bike);
  // rider
  box(0.2, 0.32, 0.22, teal, -0.12, 0.57, 0, bike);
  ball(0.125, mat(0x24305e, { roughness: 0.3 }), -0.1, 1.0, 0, bike);
  for (const z of [-0.12, 0.12]) { const a = box(0.34, 0.06, 0.06, teal, 0.07, 0.75, z, bike); a.rotation.z = -0.25; const l = box(0.26, 0.08, 0.08, dark, 0.02, 0.5, z * 0.8, bike); l.rotation.z = -0.3; }

  const lamps = [lamp(-1.3, 1.5, -0.6, 7), lamp(1.1, 1.45, -0.7, 8), lamp(-1.05, 3.0, -0.4, 8), lamp(1.3, 3.2, -0.6, 7, 0xffe2b8)];

  const SPOTS: Record<Spot, T.Vector3> = {
    electrician: new T.Vector3(-1.05, 3.3, -0.5), plumbing: new T.Vector3(-1.72, 1.12, -1.4), painting: new T.Vector3(1.35, 2.95, -1.6), carpentry: new T.Vector3(1.9, 1.1, -1.6),
    ac: new T.Vector3(-0.35, 3.1, -1.5), cleaning: new T.Vector3(0.62, 0.6, -0.55), appliance: new T.Vector3(-0.62, 1.1, -1.15),
  };

  let [tx, ty, x, y] = [0, 0, 0, 0];
  let [w, h] = [1, 1];
  const v = new T.Vector3();
  const place = () => {
    const wide = Math.max(1, 1.12 / cam.aspect);
    const d = 22.6 * wide;
    cam.position.set(Math.sin(0.42) * d * 0.94, 5.6 * wide, Math.cos(0.42) * d * 0.94);
    cam.lookAt(0, 2.12, 0);
  };
  return {
    at(spot) {
      v.copy(SPOTS[spot]).applyMatrix4(world.matrixWorld).project(cam);
      return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
    },
    size(nw, nh) {
      [w, h] = [nw, nh];
      r.setSize(w, h, false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      place();
    },
    look(nx, ny) {
      [tx, ty] = [nx, ny];
    },
    frame(t) {
      x += (tx - x) * 0.06;
      y += (ty - y) * 0.06;
      world.rotation.y = Math.sin(t * 0.22) * 0.09 + x * 0.22;
      world.rotation.x = y * 0.05;
      fan.rotation.y = -t * 7;
      drops.forEach((d, n) => {
        const k = (t * 0.9 + n / 3) % 1;
        d.position.y = 1.1 - k * k * 0.3;
        d.scale.setScalar(k < 0.12 ? k / 0.12 : 1);
      });
      airs.forEach((a, n) => ((a.material as T.MeshBasicMaterial).opacity = 0.25 + 0.55 * Math.abs(Math.sin(t * 1.6 + n))));
      roller.position.y = 2.72 + Math.sin(t * 1.5) * 0.24;
      roll.rotation.x = t * 3;
      edge.scale.y = 1;
      drum.rotation.z = t;
      crowns.forEach((c, n) => (c.rotation.z = Math.sin(t * 0.9 + n * 2) * 0.035));
      lamps[1].intensity = 8 + Math.sin(t * 2.1) * 0.4;
      // Rides in along the road, waits at the gate, rides on
      const k = (t % 16) / 16;
      const ease = (q: number) => 1 - (1 - q) ** 3;
      const p = k < 0.3 ? 0.62 * ease(k / 0.3) : k < 0.8 ? 0.62 : 0.62 + 0.38 * ((k - 0.8) / 0.2) ** 2;
      const a = Math.PI * (1.12 + p * 0.76);
      bike.position.set(Math.cos(a) * 4.38, 0.05, 0.35 - Math.sin(a) * 4.38);
      bike.rotation.y = a + Math.PI / 2;
      bike.scale.setScalar(Math.min(1, p / 0.05, (1 - p) / 0.05 + 0.001));
      if (k < 0.3 || k > 0.8) for (const q of wheels) q.rotation.z = -t * 9;
      r.render(scene, cam);
    },
    dispose() {
      scene.traverse((q) => {
        const m = q as T.Mesh;
        m.geometry?.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x?.dispose());
      });
      r.dispose();
      r.forceContextLoss();
    },
  };
}
