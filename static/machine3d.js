// Illustrative 3D machine models (procedural, not to scale). Three.js r160, vendored.
import * as THREE from "three";
import { OrbitControls } from "/static/vendor/OrbitControls.js";

const STATUS_HEX = { Healthy: 0x14b8a6, Watch: 0xf59e0b, Warning: 0xf97316, Critical: 0xf43f5e,
  Running: 0x14b8a6, Idle: 0x8b9bb4, Maintenance: 0xf59e0b, Breakdown: 0xf43f5e, Offline: 0x475569 };

// ---------- materials and textures ----------
const M = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
const TEX = {};
function canvasTex(key, w, h, draw) {
  if (TEX[key]) return TEX[key];
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return (TEX[key] = t);
}
const hazardTex = () => canvasTex("haz", 256, 32, (g, w, h) => {
  g.fillStyle = "#f2b705"; g.fillRect(0, 0, w, h); g.fillStyle = "#111";
  for (let x = -h; x < w + h; x += 32) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 16, h); g.lineTo(x + 16 + h, 0); g.lineTo(x + h, 0); g.fill(); }
});
const hmiTex = () => canvasTex("hmi", 256, 160, (g) => {
  g.fillStyle = "#06101f"; g.fillRect(0, 0, 256, 160);
  g.fillStyle = "#22d3ee"; g.fillRect(0, 0, 256, 14);
  g.fillStyle = "#10263f"; for (let i = 0; i < 3; i++) g.fillRect(10 + i * 82, 24, 72, 42);
  [["#14b8a6", 44], ["#f59e0b", 30], ["#22d3ee", 56]].forEach(([c, wd], i) => { g.fillStyle = c; g.fillRect(16 + i * 82, 50, wd, 8); });
  g.strokeStyle = "#22d3ee"; g.lineWidth = 2; g.beginPath();
  for (let x = 0; x <= 236; x += 4) { const y = 116 + Math.sin(x * 0.08) * 14 + Math.sin(x * 0.23) * 5; x ? g.lineTo(10 + x, y) : g.moveTo(10, y); }
  g.stroke();
});
const gaugeTex = () => canvasTex("gauge", 128, 128, (g) => {
  g.fillStyle = "#f1f5f9"; g.beginPath(); g.arc(64, 64, 63, 0, 7); g.fill();
  g.strokeStyle = "#0f172a"; g.lineWidth = 3;
  for (let i = 0; i <= 10; i++) { const a = Math.PI * 0.75 + i * Math.PI * 0.15; g.beginPath(); g.moveTo(64 + Math.cos(a) * 48, 64 + Math.sin(a) * 48); g.lineTo(64 + Math.cos(a) * 58, 64 + Math.sin(a) * 58); g.stroke(); }
  g.strokeStyle = "#e11d48"; g.lineWidth = 7; g.beginPath(); g.arc(64, 64, 53, Math.PI * 1.95, Math.PI * 2.25); g.stroke();
  g.strokeStyle = "#111"; g.lineWidth = 4; g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + Math.cos(Math.PI * 1.6) * 44, 64 + Math.sin(Math.PI * 1.6) * 44); g.stroke();
  g.fillStyle = "#111"; g.beginPath(); g.arc(64, 64, 6, 0, 7); g.fill();
});

const mat = {
  frame: () => M(0x9aa7b8, 0.35, 0.48),      // light machine paint
  base: () => M(0x2b3546, 0.5, 0.55),
  dark: () => M(0x1c2433, 0.45, 0.6),
  steel: () => M(0xd5dce6, 0.95, 0.22),
  rubber: () => M(0x15181d, 0.05, 0.9),
  motor: () => M(0x1f5fa8, 0.45, 0.36),
  yellow: () => M(0xf2b705, 0.25, 0.45),
  orange: () => M(0xe0621b, 0.35, 0.45),
  copper: () => M(0xc07a45, 0.9, 0.3),
  brass: () => M(0xc9a646, 0.9, 0.3),
  card: () => M(0xc89a5b, 0.0, 0.9),
  hazard: () => M(0xffffff, 0.2, 0.6, { map: hazardTex() }),
  screen: () => M(0x05080f, 0.2, 0.3, { emissive: 0xffffff, emissiveMap: hmiTex(), emissiveIntensity: 0.9 }),
  glow: (c, k = 1.2) => M(c, 0.1, 0.4, { emissive: c, emissiveIntensity: k }),
};

// ---------- geometry helpers ----------
function mesh(geo, m) { const o = new THREE.Mesh(geo, m); o.castShadow = true; o.receiveShadow = true; return o; }
function at(o, x, y, z) { o.position.set(x, y, z); return o; }
function group(...kids) { const g = new THREE.Group(); kids.forEach((k) => g.add(k)); return g; }
function box(w, h, d, m) { return mesh(new THREE.BoxGeometry(w, h, d), m); }
/** Box with rounded edges (extruded rounded rectangle with a bevel). */
function rbox(w, h, d, r, m) {
  r = Math.max(0.004, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
  const b = r * 0.5, sw = w - 2 * b, sh = h - 2 * b, cr = r - b, x0 = -sw / 2, y0 = -sh / 2;
  const s = new THREE.Shape();
  s.moveTo(x0 + cr, y0); s.lineTo(x0 + sw - cr, y0); s.quadraticCurveTo(x0 + sw, y0, x0 + sw, y0 + cr);
  s.lineTo(x0 + sw, y0 + sh - cr); s.quadraticCurveTo(x0 + sw, y0 + sh, x0 + sw - cr, y0 + sh);
  s.lineTo(x0 + cr, y0 + sh); s.quadraticCurveTo(x0, y0 + sh, x0, y0 + sh - cr);
  s.lineTo(x0, y0 + cr); s.quadraticCurveTo(x0, y0, x0 + cr, y0);
  const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 2, curveSegments: 4 });
  g.center();
  return mesh(g, m);
}
/** Cylinder along an axis ("y" default; "x"/"z" bake the rotation into the geometry so it spins on that axis). */
function cyl(rt, rb, h, m, seg = 32, axis = "y", open = false, t0 = 0, tl = Math.PI * 2) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open, t0, tl);
  if (axis === "x") g.rotateZ(-Math.PI / 2);
  if (axis === "z") g.rotateX(Math.PI / 2);
  return mesh(g, m);
}
function torus(R, r, m, axis = "z", arc = Math.PI * 2) {
  const g = new THREE.TorusGeometry(R, r, 12, 48, arc);
  if (axis === "x") g.rotateY(Math.PI / 2);
  if (axis === "y") g.rotateX(Math.PI / 2);
  return mesh(g, m);
}
function tube(points, r, m) {
  const c = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return mesh(new THREE.TubeGeometry(c, 48, r, 10, false), m);
}
/** A thin bar between two points in the XY plane (belts, struts). */
function link([x1, y1], [x2, y2], t, d, z, m) {
  const b = box(Math.hypot(x2 - x1, y2 - y1), t, d, m);
  b.position.set((x1 + x2) / 2, (y1 + y2) / 2, z); b.rotation.z = Math.atan2(y2 - y1, x2 - x1);
  return b;
}
function boltRing(r, n, axis, br = 0.025, len = 0.05) {
  const g = new THREE.Group(), m = mat.steel();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r, b = cyl(br, br, len, m, 6, axis);
    if (axis === "x") b.position.set(0, c, s); else if (axis === "z") b.position.set(c, s, 0); else b.position.set(c, 0, s);
    g.add(b);
  }
  return g;
}
function flange(r, axis, n = 8) { return group(cyl(r, r, 0.06, mat.steel(), 32, axis), boltRing(r * 0.8, n, axis, r * 0.09, 0.09)); }
/** Pressure gauge facing +z. */
function gauge(r = 0.1) {
  const face = at(mesh(new THREE.CircleGeometry(r * 0.86, 32), M(0xffffff, 0, 0.5, { map: gaugeTex() })), 0, 0, 0.031);
  return group(cyl(r, r, 0.06, mat.steel(), 32, "z"), face, at(cyl(0.02, 0.02, 0.12, mat.brass(), 8), 0, -r - 0.05, 0));
}
/** The FactoryPulse sensor puck: accelerometer with a cyan status LED. */
function sensor() {
  return group(cyl(0.055, 0.06, 0.07, M(0x0f172a, 0.4, 0.5), 20),
    at(cyl(0.058, 0.058, 0.014, mat.glow(0x22d3ee, 1.4), 20), 0, 0.03, 0),
    at(tube([[0, 0.03, 0], [0.04, 0.1, 0], [0.14, 0.12, -0.05]], 0.01, M(0x0f172a, 0.2, 0.8)), 0, 0, 0));
}
/** Status light tower; set(status) lights the matching lamp. */
function tower(h = 0.55) {
  const g = group(at(cyl(0.028, 0.028, h * 0.4, mat.steel(), 12), 0, h * 0.2, 0));
  const lamps = {};
  [["red", 0xf43f5e], ["amber", 0xf59e0b], ["green", 0x22c55e]].forEach(([k, c], i) => {
    const l = at(cyl(0.07, 0.07, h * 0.17, M(c, 0.1, 0.3, { emissive: c, emissiveIntensity: 0.06 }), 24), 0, h * 0.4 + h * 0.18 * (2 - i) + h * 0.09, 0);
    lamps[k] = l; g.add(l);
  });
  g.add(at(cyl(0.06, 0.075, 0.04, mat.dark(), 24), 0, h * 0.4 + h * 0.54 + 0.02, 0));
  const set = (status) => {
    const on = status === "Critical" ? "red" : ["Watch", "Warning"].includes(status) ? "amber" : "green";
    Object.entries(lamps).forEach(([k, l]) => { l.material.emissiveIntensity = k === on ? 1.8 : 0.05; });
  };
  set("Healthy");
  return { group: g, set };
}
/** Electric motor with cooling fins, fan cover, terminal box and feet. Shaft points +x. */
function motor(len, r, paint = mat.motor(), feet = true) {
  const g = new THREE.Group();
  const body = cyl(r, r, len, paint, 40, "x"); g.add(body);
  const n = Math.max(4, Math.round(len / 0.09));
  for (let i = 0; i < n; i++) g.add(at(cyl(r * 1.09, r * 1.09, 0.022, paint, 40, "x"), -len / 2 + 0.05 + (i * (len - 0.1)) / (n - 1), 0, 0));
  g.add(at(cyl(r * 0.9, r, 0.12, paint, 40, "x"), len / 2 + 0.06, 0, 0));
  const cover = at(cyl(r * 1.04, r * 0.96, len * 0.26, mat.dark(), 40, "x"), -len / 2 - len * 0.13, 0, 0); g.add(cover);
  for (let i = 1; i <= 3; i++) g.add(at(torus(r * 0.25 * i, 0.008, mat.steel(), "x"), -len / 2 - len * 0.26 - 0.004, 0, 0));
  g.add(at(rbox(r * 0.9, r * 0.45, r * 0.8, 0.04, paint), 0, r * 1.12, 0));
  g.add(at(box(r * 0.7, r * 0.32, 0.01, mat.steel()), len * 0.15, 0, r * 1.1));
  if (feet) [-1, 1].forEach((s) => g.add(at(box(0.12, r * 0.55, r * 1.7, paint), s * len * 0.3, -r * 0.83, 0)));
  const shaft = at(cyl(r * 0.18, r * 0.18, 0.35, mat.steel(), 20, "x"), len / 2 + 0.12 + 0.175, 0, 0); g.add(shaft);
  return { group: g, body, cover, shaft, end: len / 2 + 0.47, bottom: -r * 1.1 };
}

// Each builder returns { group, spin: [{obj, axis, speed}], move: fn(t, k), parts: {fault: [objects]}, status?: fn(status) }
const BUILDERS = {
  M1() { // CNC vertical machining centre
    const g = new THREE.Group();
    g.add(at(rbox(3.4, 0.55, 2.2, 0.08, mat.base()), 0, 0.275, 0));
    g.add(at(box(3.0, 0.08, 0.012, mat.hazard()), 0, 0.42, 1.106));
    [-0.45, 0.45].forEach((z) => g.add(at(box(2.9, 0.07, 0.12, mat.steel()), 0.3, 0.585, z + 0.15)));
    g.add(at(rbox(1.5, 0.16, 1.3, 0.04, mat.frame()), 0.3, 0.7, 0.15));
    const table = at(new THREE.Group(), 0.3, 0.85, 0.15);
    table.add(rbox(2.2, 0.14, 1.0, 0.03, mat.steel()));
    [-0.3, -0.1, 0.1, 0.3].forEach((z) => table.add(at(box(2.2, 0.02, 0.04, mat.dark()), 0, 0.065, z)));
    const vise = at(group(rbox(0.6, 0.12, 0.45, 0.02, mat.dark()), at(rbox(0.12, 0.14, 0.45, 0.02, mat.dark()), 0.26, 0.12, 0)), -0.9, 0.13, 0.25);
    const part = at(rbox(0.36, 0.14, 0.34, 0.015, M(0xb9c2cf, 0.8, 0.35)), -0.95, 0.27, 0.25);
    table.add(vise, part); g.add(table);
    const column = at(rbox(1.1, 3.0, 1.0, 0.08, mat.frame()), -0.9, 2.05, -0.55);
    [-0.25, 0.25].forEach((dx) => g.add(at(box(0.08, 2.4, 0.06, mat.steel()), -0.9 + dx, 2.1, -0.03)));
    const head = at(rbox(1.0, 0.9, 1.15, 0.08, mat.frame()), -0.65, 2.8, 0.3);
    const housing = at(cyl(0.26, 0.26, 0.5, mat.steel()), -0.6, 2.1, 0.55);
    const nose = at(cyl(0.15, 0.2, 0.12, mat.dark()), -0.6, 1.79, 0.55);
    const spindle = at(group(cyl(0.09, 0.06, 0.15, mat.steel(), 20), at(cyl(0.035, 0.028, 0.28, mat.copper(), 12), 0, -0.21, 0)), -0.6, 1.66, 0.55);
    const spMotor = at(cyl(0.24, 0.24, 0.5, mat.motor()), -0.6, 3.5, 0.45);
    const nozzle = at(tube([[-0.2, 2.3, 0.85], [-0.25, 2.0, 0.85], [-0.45, 1.6, 0.68]], 0.02, mat.steel()), 0, 0, 0);
    g.add(column, head, housing, nose, spindle, spMotor, nozzle);
    // swing-arm pendant with a live screen
    g.add(at(box(0.06, 0.06, 1.0, mat.dark()), -0.3, 3.1, -0.1), at(box(1.1, 0.06, 0.06, mat.dark()), 0.25, 3.1, 0.4),
      at(box(0.05, 0.6, 0.05, mat.dark()), 0.8, 2.8, 0.4));
    const pendant = at(rbox(0.62, 0.48, 0.12, 0.03, mat.frame()), 0.8, 2.35, 0.45); pendant.rotation.y = -0.35;
    const scr = at(mesh(new THREE.PlaneGeometry(0.48, 0.3), mat.screen()), 0, 0.04, 0.062); pendant.add(scr);
    pendant.add(at(cyl(0.035, 0.035, 0.03, mat.glow(0xf43f5e, 0.4), 16, "z"), 0.2, -0.17, 0.065));
    g.add(pendant);
    const tw = tower(); at(tw.group, -1.25, 3.55, -0.85); g.add(tw.group);
    g.add(at(sensor(), -0.3, 3.25, 0.55));
    return { group: g, status: tw.set, spin: [{ obj: spindle, axis: "y", speed: 30 }],
      parts: { bearing: [housing], imbalance: [housing, spindle], misalignment: [head], crack: [column], corrosion: [column, table], leak: [nozzle, head] },
      move: (t, k) => { table.position.x = 0.3 + Math.sin(t * 0.6) * 0.5 * k; } };
  },

  M2() { // end-suction coolant pump: motor + guarded coupling + bearing frame + volute
    const g = new THREE.Group(), H = 0.9;
    g.add(at(rbox(3.7, 0.18, 1.3, 0.03, mat.base()), 0.05, 0.09, 0));
    [[-1.7, -0.55], [-1.7, 0.55], [1.8, -0.55], [1.8, 0.55]].forEach(([x, z]) => g.add(at(cyl(0.04, 0.04, 0.06, mat.steel(), 6), x, 0.21, z)));
    g.add(at(rbox(1.3, 0.22, 0.95, 0.03, mat.base()), -0.85, 0.29, 0));
    const mo = motor(1.5, 0.45); at(mo.group, -0.85, H, 0); g.add(mo.group);
    const coupling = at(group(cyl(0.17, 0.17, 0.12, mat.steel(), 32, "x"), at(cyl(0.15, 0.15, 0.05, mat.rubber(), 32, "x"), 0.085, 0, 0),
      at(cyl(0.17, 0.17, 0.12, mat.steel(), 32, "x"), 0.17, 0, 0), at(cyl(0.07, 0.07, 1.1, mat.steel(), 20, "x"), 0.6, 0, 0)), 0.45, H, 0);
    g.add(coupling);
    const guard = at(cyl(0.3, 0.3, 0.55, M(0xf2b705, 0.25, 0.45, { side: THREE.DoubleSide }), 32, "x", true, Math.PI, Math.PI), 0.53, H, 0);
    g.add(guard, at(box(0.05, H - 0.18, 0.05, mat.yellow()), 0.53, (H + 0.18) / 2 - 0.15, 0.29), at(box(0.05, H - 0.18, 0.05, mat.yellow()), 0.53, (H + 0.18) / 2 - 0.15, -0.29));
    g.add(at(rbox(0.5, H - 0.25, 0.7, 0.04, mat.frame()), 1.0, 0.18 + (H - 0.25) / 2, 0));
    const bearing = at(cyl(0.26, 0.26, 0.4, mat.frame(), 32, "x"), 1.0, H, 0);
    const casing = at(cyl(0.5, 0.5, 0.36, mat.frame(), 40, "x"), 1.48, H, 0);
    const volute = at(torus(0.5, 0.13, mat.frame(), "x"), 1.48, H, 0);
    g.add(bearing, casing, volute, at(rbox(0.45, 0.2, 0.6, 0.03, mat.frame()), 1.48, 0.28, 0));
    g.add(at(boltRing(0.43, 10, "x", 0.025, 0.42), 1.48, H, 0));
    const discharge = at(cyl(0.13, 0.13, 0.75, mat.frame()), 1.48, H + 0.85, 0.3);
    const dFl = at(flange(0.22, "y"), 1.48, H + 1.24, 0.3);
    const suction = at(cyl(0.15, 0.15, 0.45, mat.frame(), 32, "x"), 1.88, H, 0);
    const sFl = at(flange(0.24, "x"), 2.1, H, 0);
    const gg = at(gauge(0.1), 1.48, H + 0.95, 0.52);
    g.add(discharge, dFl, suction, sFl, gg, at(cyl(0.02, 0.02, 0.12, mat.brass(), 8, "z"), 1.48, H + 0.8, 0.46));
    g.add(at(sensor(), 1.0, H + 0.26, 0));
    return { group: g, spin: [{ obj: coupling, axis: "x", speed: 14 }],
      parts: { bearing: [bearing], imbalance: [casing, volute], misalignment: [coupling, guard], leak: [discharge, suction, dFl, sFl, gg], crack: [casing], corrosion: [volute, discharge] } };
  },

  M3() { // belt conveyor with geared drive
    const g = new THREE.Group(), L = 4.2, W = 1.1, Y = 0.9;
    const frames = [-1, 1].map((s) => at(rbox(L, 0.22, 0.08, 0.02, mat.frame()), 0, Y, s * (W / 2 + 0.04)));
    g.add(...frames);
    [-1.8, 0, 1.8].forEach((x) => {
      [-1, 1].forEach((s) => g.add(at(box(0.1, Y - 0.1, 0.1, mat.frame()), x, (Y - 0.1) / 2, s * (W / 2 + 0.04)), at(box(0.22, 0.03, 0.22, mat.dark()), x, 0.015, s * (W / 2 + 0.04))));
      g.add(at(box(0.06, 0.06, W, mat.frame()), x, 0.28, 0));
    });
    const rollers = [];
    for (let x = -L / 2 + 0.35; x <= L / 2 - 0.3; x += 0.42) { const r = at(cyl(0.055, 0.055, W, mat.steel(), 16, "z"), x, Y + 0.03, 0); rollers.push(r); g.add(r); }
    [-L / 2, L / 2].forEach((x) => g.add(at(cyl(0.11, 0.11, W - 0.04, mat.rubber(), 32, "z"), x, Y - 0.005, 0), at(cyl(0.035, 0.035, W + 0.2, mat.steel(), 12, "z"), x, Y - 0.005, 0)));
    const belt = at(box(L, 0.022, W - 0.04, mat.rubber()), 0, Y + 0.105, 0);
    g.add(belt, at(box(L, 0.02, W - 0.04, mat.rubber()), 0, Y - 0.11, 0));
    [-1, 1].forEach((s) => {
      g.add(at(box(L - 0.2, 0.04, 0.03, mat.steel()), 0, Y + 0.32, s * (W / 2 - 0.02)));
      [-1.5, 0, 1.5].forEach((x) => g.add(at(box(0.03, 0.2, 0.03, mat.steel()), x, Y + 0.2, s * (W / 2 + 0.01))));
    });
    // drive: motor -> gearbox -> head pulley, on a bracket
    const Z = W / 2 + 0.36;
    g.add(at(box(1.2, 0.04, 0.45, mat.base()), 1.55, Y - 0.24, Z));
    const gearbox = at(rbox(0.4, 0.46, 0.36, 0.05, mat.frame()), L / 2, Y - 0.01, Z);
    const mo = motor(0.6, 0.2); at(mo.group, L / 2 - 0.2 - mo.end + 0.1, Y - 0.01, Z);
    g.add(gearbox, mo.group, at(cyl(0.045, 0.045, 0.34, mat.steel(), 12, "z"), L / 2, Y - 0.005, W / 2 + 0.16));
    g.add(at(sensor(), L / 2, Y + 0.255, Z));
    // e-stop
    g.add(at(rbox(0.14, 0.16, 0.12, 0.02, mat.yellow()), -1.8, 0.72, W / 2 + 0.16), at(cyl(0.04, 0.045, 0.05, mat.glow(0xe11d48, 0.3), 16, "z"), -1.8, 0.72, W / 2 + 0.24));
    const tw = tower(0.45); at(tw.group, L / 2 + 0.05, Y + 0.24, Z - 0.14); g.add(tw.group);
    const items = [];
    for (let i = 0; i < 4; i++) {
      const b = group(rbox(0.42, 0.3, 0.42, 0.02, mat.card()), at(box(0.43, 0.006, 0.09, M(0xa67c45, 0, 0.8)), 0, 0.151, 0));
      at(b, 0, Y + 0.266, 0); items.push(b); g.add(b);
    }
    return { group: g, status: tw.set, spin: rollers.map((r) => ({ obj: r, axis: "z", speed: -7 })),
      parts: { bearing: [gearbox], imbalance: [mo.body], misalignment: [gearbox, mo.shaft], leak: [gearbox], crack: [belt], corrosion: [...rollers, ...frames] },
      move: (t, k) => items.forEach((b, i) => { b.position.x = ((i * 0.95 + t * 0.4 * k) % 3.8) - 1.9; }) };
  },

  M4() { // piston air compressor on a receiver tank
    const g = new THREE.Group(), TY = 0.95, paint = M(0x56657a, 0.45, 0.42);
    const tank = at(cyl(0.62, 0.62, 2.4, paint, 48, "x"), 0, TY, 0);
    const capA = at(mesh(new THREE.SphereGeometry(0.62, 40, 20), paint), 1.2, TY, 0); capA.scale.x = 0.45;
    const capB = at(mesh(new THREE.SphereGeometry(0.62, 40, 20), paint), -1.2, TY, 0); capB.scale.x = 0.45;
    g.add(tank, capA, capB, at(torus(0.622, 0.012, M(0x3f4b5c, 0.6, 0.4), "x"), 0.6, TY, 0), at(torus(0.622, 0.012, M(0x3f4b5c, 0.6, 0.4), "x"), -0.6, TY, 0));
    [-0.8, 0.8].forEach((x) => g.add(at(rbox(0.25, 0.5, 1.0, 0.03, mat.dark()), x, 0.25, 0), at(box(0.4, 0.03, 1.15, mat.dark()), x, 0.015, 0)));
    g.add(at(box(2.0, 0.05, 0.95, mat.base()), 0, 1.6, 0));
    // motor with pulley, belt to flywheel
    const mo = motor(0.8, 0.28); mo.group.rotation.y = -Math.PI / 2; at(mo.group, -0.5, 1.625 + 0.308, -0.12); g.add(mo.group);
    const pulley = at(group(cyl(0.12, 0.12, 0.08, mat.steel(), 32, "z"), at(torus(0.12, 0.012, mat.dark()), 0, 0, 0)), -0.5, 1.933, 0.5);
    const crank = at(rbox(0.62, 0.4, 0.55, 0.05, mat.frame()), 0.5, 1.825, 0);
    const cyls = [-1, 1].map((s) => {
      const c = group(cyl(0.15, 0.15, 0.45, mat.frame(), 24));
      for (let i = 0; i < 7; i++) c.add(at(cyl(0.21, 0.21, 0.018, mat.frame(), 24), 0, -0.18 + i * 0.06, 0));
      c.add(at(rbox(0.34, 0.1, 0.34, 0.03, mat.dark()), 0, 0.27, 0));
      c.position.set(0.5 + s * 0.2, 2.2, 0); c.rotation.z = -s * 0.5; return c;
    });
    const fly = at(group(torus(0.36, 0.05, mat.dark()), cyl(0.07, 0.07, 0.12, mat.steel(), 20, "z")), 0.5, 1.85, 0.5);
    for (let i = 0; i < 4; i++) { const sp = box(0.68, 0.05, 0.04, mat.dark()); sp.rotation.z = (i * Math.PI) / 4; fly.add(sp); }
    g.add(crank, ...cyls, fly, pulley, at(cyl(0.05, 0.05, 0.25, mat.steel(), 12, "z"), 0.5, 1.85, 0.38));
    const beltT = link([-0.5, 1.933 + 0.12], [0.5, 1.85 + 0.36], 0.025, 0.06, 0.5, mat.rubber());
    const beltB = link([-0.5, 1.933 - 0.12], [0.5, 1.85 - 0.36], 0.025, 0.06, 0.5, mat.rubber());
    g.add(beltT, beltB);
    const pipe = tube([[0.75, 2.42, 0], [1.0, 2.3, 0.05], [1.08, 1.9, 0.15], [1.0, 1.62, 0.25]], 0.03, mat.copper());
    const gg = at(gauge(0.11), 0.95, 1.3, 0.66);
    const valve = at(group(cyl(0.05, 0.05, 0.2, mat.brass(), 12), at(torus(0.05, 0.008, mat.steel(), "z"), 0, 0.15, 0)), -1.0, 1.72, 0.25);
    g.add(pipe, gg, valve, at(cyl(0.04, 0.04, 0.12, mat.brass(), 10), 0, 0.28, 0));
    g.add(at(rbox(0.22, 0.2, 0.14, 0.02, mat.frame()), -1.0, 1.72, -0.25), at(cyl(0.035, 0.035, 0.03, mat.glow(0xe11d48, 0.3), 16, "z"), -1.0, 1.72, -0.165));
    g.add(at(sensor(), 0.5, 2.06, -0.18));
    return { group: g, spin: [{ obj: fly, axis: "z", speed: 10 }, { obj: pulley, axis: "z", speed: 26 }],
      parts: { bearing: [crank], imbalance: [fly], misalignment: [beltT, beltB, pulley], leak: [valve, gg, pipe], crack: [tank], corrosion: [tank, capB] } };
  },

  M5() { // hydraulic press with light curtains and power unit
    const g = new THREE.Group();
    g.add(at(rbox(2.6, 0.5, 1.7, 0.06, mat.base()), 0, 0.25, 0));
    const bolster = at(rbox(2.0, 0.18, 1.3, 0.03, mat.steel()), 0, 0.59, 0);
    g.add(bolster, at(rbox(1.0, 0.16, 0.7, 0.03, mat.dark()), 0, 0.76, 0), at(box(0.6, 0.02, 0.4, M(0xb9c2cf, 0.8, 0.35)), 0, 0.85, 0));
    const ups = [-1, 1].map((s) => at(rbox(0.38, 3.0, 1.3, 0.06, mat.frame()), s * 1.1, 2.0, 0));
    const gibs = [];
    [-1, 1].forEach((s) => [-0.4, 0.4].forEach((z) => { const gb = at(box(0.06, 2.0, 0.18, mat.steel()), s * 0.88, 2.0, z); gibs.push(gb); g.add(gb); }));
    const crown = at(rbox(2.6, 0.7, 1.5, 0.08, mat.orange()), 0, 3.85, 0);
    const cylinder = at(cyl(0.38, 0.38, 0.7, mat.frame()), 0, 4.55, 0);
    g.add(...ups, crown, cylinder, at(cyl(0.44, 0.44, 0.1, mat.dark()), 0, 4.95, 0), at(boltRing(0.33, 8, "y", 0.03, 0.06), 0, 5.02, 0));
    const ram = new THREE.Group();
    const ramBody = rbox(1.7, 0.45, 1.1, 0.04, mat.frame());
    ram.add(ramBody, at(rbox(1.0, 0.16, 0.7, 0.03, mat.dark()), 0, -0.3, 0), at(box(1.6, 0.12, 0.01, mat.hazard()), 0, 0, 0.555));
    const rod = cyl(0.14, 0.14, 2.4, mat.steel());
    g.add(ram, rod);
    [-0.9, 0.9].forEach((x) => g.add(at(box(0.07, 1.4, 0.07, mat.dark()), x, 1.3, 0.85), at(box(0.014, 1.25, 0.014, mat.glow(0xf43f5e, 0.8)), x - Math.sign(x) * 0.04, 1.3, 0.85)));
    // hydraulic power unit + hoses
    const hpu = at(rbox(0.7, 0.55, 0.55, 0.04, mat.frame()), 1.75, 0.275, -0.35);
    const hm = motor(0.45, 0.14, mat.motor()); at(hm.group, 1.7, 0.55 + 0.155, -0.35);
    const hoses = [0, 0.12].map((dz) => tube([[1.65, 0.6, -0.5 + dz], [1.7, 2.4, -0.62 + dz], [1.2, 4.45, -0.5 + dz], [0.38, 4.6, -0.2 + dz]], 0.03, mat.rubber()));
    g.add(hpu, hm.group, ...hoses);
    // two-hand control stand
    g.add(at(box(0.08, 1.0, 0.08, mat.dark()), -1.65, 0.5, 1.05));
    const con = at(rbox(0.55, 0.16, 0.32, 0.03, mat.yellow()), -1.65, 1.05, 1.05);
    con.add(at(cyl(0.04, 0.04, 0.04, mat.glow(0x22c55e, 0.4), 16), -0.17, 0.09, 0), at(cyl(0.04, 0.04, 0.04, mat.glow(0x22c55e, 0.4), 16), 0.17, 0.09, 0), at(cyl(0.055, 0.05, 0.05, mat.glow(0xe11d48, 0.4), 16), 0, 0.09, 0));
    g.add(con);
    const tw = tower(); at(tw.group, 0.95, 4.2, -0.5); g.add(tw.group);
    g.add(at(sensor(), -0.7, 4.24, 0.3));
    const place = (k, t) => { const y = 2.3 - (k ? (Math.sin(t * 1.4) * 0.5 + 0.5) * 1.0 : 0); ram.position.y = y; rod.position.y = y + 0.225 + 1.2; };
    place(0, 0);
    return { group: g, status: tw.set, spin: [],
      parts: { bearing: [rod], imbalance: [ramBody], misalignment: [...ups, ...gibs], leak: [cylinder, ...hoses], crack: [crown, bolster], corrosion: [...ups, bolster] },
      move: (t, k) => place(k, t) };
  },

  M6() { // axial exhaust fan on a stand
    const g = new THREE.Group(), C = 2.05, housingM = M(0x8794a6, 0.45, 0.45, { side: THREE.DoubleSide });
    g.add(at(rbox(1.8, 0.15, 1.3, 0.03, mat.base()), 0, 0.075, 0));
    [-1, 1].forEach((s) => [-1, 1].forEach((t) => { const l = at(box(0.1, 1.05, 0.1, mat.frame()), s * 0.65, 0.6, t * 0.32); l.rotation.x = -t * 0.32; g.add(l); }));
    g.add(at(box(1.5, 0.08, 0.7, mat.frame()), 0, 1.08, 0));
    const housing = at(cyl(1.0, 1.0, 0.9, housingM, 64, "z", true), 0, C, 0);
    const rims = [-0.45, 0.45].map((z) => { const r = at(torus(1.06, 0.07, mat.frame()), 0, C, z); r.scale.z = 0.6; return r; });
    g.add(housing, ...rims, at(boltRing(1.08, 16, "z", 0.02, 0.1), 0, C, 0.45), at(boltRing(1.08, 16, "z", 0.02, 0.1), 0, C, -0.45));
    // inlet guard (back)
    [0.3, 0.55, 0.8].forEach((r) => g.add(at(torus(r, 0.012, mat.steel()), 0, C, -0.46)));
    for (let i = 0; i < 8; i++) { const sp = at(box(1.9, 0.02, 0.02, mat.steel()), 0, C, -0.46); sp.rotation.z = (i * Math.PI) / 8; g.add(sp); }
    // motor on struts, shaft +z
    const mo = motor(0.7, 0.28, mat.motor(), false); mo.group.rotation.y = -Math.PI / 2; at(mo.group, 0, C, -0.3); g.add(mo.group);
    for (let i = 0; i < 3; i++) { const a = Math.PI / 2 + (i * Math.PI * 2) / 3, st = at(box(0.05, 0.7, 0.05, mat.frame()), Math.cos(a) * 0.65, C + Math.sin(a) * 0.65, -0.3); st.rotation.z = a - Math.PI / 2; g.add(st); }
    const rotor = at(new THREE.Group(), 0, C, 0.2);
    const hub = cyl(0.2, 0.2, 0.22, mat.steel(), 32, "z");
    const cone = mesh(new THREE.SphereGeometry(0.2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat.steel()); cone.rotation.x = Math.PI / 2; cone.position.z = 0.11;
    rotor.add(hub, cone);
    const bladeShape = new THREE.Shape([[0.16, -0.07], [0.9, -0.17], [0.95, -0.02], [0.9, 0.14], [0.16, 0.07]].map(([x, y]) => new THREE.Vector2(x, y)));
    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.02, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1 });
    const blades = [];
    for (let i = 0; i < 6; i++) {
      const b = mesh(bladeGeo, M(0xb3bfcc, 0.8, 0.3)); b.rotation.x = 0.45;
      const arm = new THREE.Group(); arm.rotation.z = (i / 6) * Math.PI * 2; arm.add(b); rotor.add(arm); blades.push(b);
    }
    g.add(rotor);
    g.add(at(sensor(), 0, C + 1.04, 0.1));
    return { group: g, spin: [{ obj: rotor, axis: "z", speed: 9 }],
      parts: { bearing: [hub, mo.body], imbalance: blades, misalignment: [hub, mo.shaft], leak: [housing], crack: rims, corrosion: [...rims, housing] } };
  },
};

export { STATUS_HEX };

function meshesOf(o) { const out = []; o.traverse((c) => c.isMesh && out.push(c)); return out; }

/** Build one machine model: { group, spin, move, parts (meshes), status } with private materials. */
export function buildMachine(id) {
  const m = (BUILDERS[id] || BUILDERS.M1)();
  m.group.traverse((o) => { if (o.isMesh) o.material = o.material.clone(); });
  for (const k in m.parts) m.parts[k] = m.parts[k].flatMap(meshesOf);
  return m;
}

/** Soft studio reflections so metal parts read as metal. */
export function studioEnv(renderer) {
  const pm = new THREE.PMREMGenerator(renderer), s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.BoxGeometry(20, 12, 20), new THREE.MeshBasicMaterial({ color: 0x1b2638, side: THREE.BackSide })));
  const panel = (w, h, c, x, y, z, rx, ry) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })); p.position.set(x, y, z); p.rotation.set(rx, ry, 0); s.add(p); };
  panel(12, 3, 0xffffff, 0, 5.9, 0, Math.PI / 2, 0);
  panel(6, 3, 0xdfefff, -9.9, 3, 0, 0, Math.PI / 2);
  panel(6, 3, 0x9fe6ff, 9.9, 2, 3, 0, -Math.PI / 2);
  panel(8, 2, 0xffffff, 0, 3, -9.9, 0, 0);
  const env = pm.fromScene(s, 0.04).texture; pm.dispose();
  return env;
}

export function webglAvailable() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}

/** Mount a viewer into `el`. Call .update({status, fault}) as live data arrives, .dispose() to remove. */
export function mountMachine(el, machineId, opts = {}) {
  el.innerHTML = "";
  if (!webglAvailable()) {
    el.innerHTML = `<div class="m3d-fallback">3D view needs WebGL, which this browser has turned off.</div>`;
    return { update() {}, dispose() {} };
  }
  const W = () => el.clientWidth || 300, H = () => el.clientHeight || 240;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(W(), H());
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.environment = studioEnv(renderer);
  const camera = new THREE.PerspectiveCamera(38, W() / H(), 0.1, 100);
  camera.position.set(4.6, 3.3, 5.4);
  scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x0a1120, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.7); key.position.set(4, 8, 5);
  key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0005; key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 20 });
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x22d3ee, 0.5); rim.position.set(-5, 3, -4); scene.add(rim);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(3.0, 64), new THREE.MeshStandardMaterial({ color: 0x15213a, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const grid = new THREE.PolarGridHelper(3.0, 8, 4, 64, 0x22304d, 0x22304d); grid.position.y = 0.005; scene.add(grid);
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.9, 3.0, 64), new THREE.MeshBasicMaterial({ color: 0x14b8a6, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; scene.add(ring);

  const m = buildMachine(machineId);
  const bb = new THREE.Box3().setFromObject(m.group);
  const size = bb.getSize(new THREE.Vector3()), ctr = bb.getCenter(new THREE.Vector3());
  const holder = new THREE.Group(), k = Math.min(3.6 / Math.max(size.x, size.z), 3.0 / size.y);
  m.group.position.set(-ctr.x, 0, -ctr.z); holder.add(m.group); holder.scale.setScalar(k); scene.add(holder);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, (size.y * k) / 2.3, 0);
  controls.enableDamping = true; controls.enablePan = false;
  controls.minDistance = 3; controls.maxDistance = 14;
  controls.autoRotate = opts.autoRotate !== false; controls.autoRotateSpeed = 0.8;
  controls.update();

  const all = meshesOf(m.group);
  let state = { status: "Healthy", fault: null, op: "Running" };
  let highlighted = [];

  function applyHighlight() {
    highlighted.forEach((o) => o.material.emissive && o.material.emissive.setHex(0));
    highlighted = state.fault && m.parts[state.fault] ? m.parts[state.fault] : [];
    ring.material.color.setHex(STATUS_HEX[state.op === "Running" ? state.status : state.op] ?? 0x14b8a6);
    m.status && m.status(state.op === "Running" ? state.status : state.op === "Breakdown" ? "Critical" : "Watch");
  }

  const clock = new THREE.Clock();
  let raf = 0, alive = true;
  function frame() {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
    const running = !["Breakdown", "Maintenance", "Offline", "Idle"].includes(state.op);
    const kr = running ? 1 : 0;
    m.spin.forEach((s) => { s.obj.rotation[s.axis] += s.speed * dt * kr; });
    if (m.move) m.move(t, kr);
    // shake when the fault is severe (vibration-type faults)
    const shake = running && ["Warning", "Critical"].includes(state.status) && ["bearing", "imbalance", "misalignment"].includes(state.fault);
    holder.position.y = shake ? Math.sin(t * 60) * 0.012 : 0;
    const pulse = 0.45 + 0.4 * Math.sin(t * 5);
    highlighted.forEach((o) => o.material.emissive && o.material.emissive.setRGB(pulse * 0.95, pulse * 0.1, pulse * 0.2));
    controls.update();
    renderer.render(scene, camera);
  }
  frame();

  const ro = new ResizeObserver(() => { renderer.setSize(W(), H()); camera.aspect = W() / H(); camera.updateProjectionMatrix(); });
  ro.observe(el);

  return {
    update(s) {
      const next = { status: s.status ?? state.status, fault: s.fault ?? null, op: s.op ?? "Running" };
      const changed = next.fault !== state.fault || next.status !== state.status || next.op !== state.op;
      state = next;
      if (changed) applyHighlight();
    },
    dispose() {
      alive = false; cancelAnimationFrame(raf); ro.disconnect(); controls.dispose();
      all.forEach((o) => { o.geometry.dispose(); o.material.dispose(); });
      scene.environment && scene.environment.dispose();
      renderer.dispose(); el.innerHTML = "";
    },
  };
}
