// Illustrative 3D machine models (procedural, not to scale). Three.js r160, vendored.
import * as THREE from "three";
import { OrbitControls } from "/static/vendor/OrbitControls.js";

const STATUS_HEX = { Healthy: 0x14b8a6, Watch: 0xf59e0b, Warning: 0xf97316, Critical: 0xf43f5e,
  Running: 0x14b8a6, Idle: 0x8b9bb4, Maintenance: 0xf59e0b, Breakdown: 0xf43f5e, Offline: 0x475569 };

const mat = {
  body: () => new THREE.MeshStandardMaterial({ color: 0x5b6b86, metalness: 0.55, roughness: 0.42 }),
  dark: () => new THREE.MeshStandardMaterial({ color: 0x27324a, metalness: 0.4, roughness: 0.6 }),
  steel: () => new THREE.MeshStandardMaterial({ color: 0xb8c4d6, metalness: 0.9, roughness: 0.25 }),
  accent: () => new THREE.MeshStandardMaterial({ color: 0x22d3ee, metalness: 0.3, roughness: 0.4 }),
  paint: (c) => new THREE.MeshStandardMaterial({ color: c, metalness: 0.35, roughness: 0.5 }),
};

function box(w, h, d, m) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); }
function cyl(rt, rb, h, m, seg = 32) { return new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); }
function at(o, x, y, z) { o.position.set(x, y, z); return o; }
function rotZ(o, a) { o.rotation.z = a; return o; }
function rotX(o, a) { o.rotation.x = a; return o; }

// Each builder returns { group, spin: [{obj, axis, speed}], move: fn(t), parts: {name: [meshes]} }
const BUILDERS = {
  M1() { // CNC spindle
    const g = new THREE.Group(), parts = {};
    g.add(at(box(3.2, 0.5, 2, mat.dark()), 0, 0.25, 0));
    const body = at(box(0.9, 2.6, 0.9, mat.paint(0x3b82f6)), -1, 1.8, -0.4);
    const head = at(box(1.0, 0.8, 1.1, mat.body()), -0.4, 2.6, 0.1);
    const housing = at(cyl(0.32, 0.32, 0.5, mat.steel()), -0.4, 2.0, 0.25);
    const tool = at(cyl(0.06, 0.02, 0.6, mat.accent(), 12), -0.4, 1.45, 0.25);
    const table = at(box(2.2, 0.15, 1.4, mat.steel()), 0.2, 0.75, 0.2);
    const part = at(box(0.6, 0.35, 0.5, mat.paint(0x94a3b8)), -0.4, 1.0, 0.25);
    g.add(body, head, housing, tool, table, part);
    parts.bearing = [housing]; parts.imbalance = [housing, tool]; parts.misalignment = [head];
    parts.crack = [body]; parts.corrosion = [body, table]; parts.leak = [head];
    return { group: g, spin: [{ obj: tool, axis: "y", speed: 30 }], parts,
      move: (t, k) => { table.position.x = 0.2 + Math.sin(t * 0.6) * 0.5 * k; part.position.x = table.position.x - 0.6; } };
  },
  M2() { // coolant pump: motor + coupling + volute
    const g = new THREE.Group(), parts = {};
    g.add(at(box(3.4, 0.25, 1.4, mat.dark()), 0, 0.12, 0));
    const motor = at(rotZ(cyl(0.55, 0.55, 1.6, mat.paint(0x2563eb)), Math.PI / 2), -0.8, 0.85, 0);
    const fins = at(rotZ(cyl(0.6, 0.6, 1.2, new THREE.MeshStandardMaterial({ color: 0x1e40af, wireframe: true })), Math.PI / 2), -0.8, 0.85, 0);
    const shaft = at(rotZ(cyl(0.08, 0.08, 1.0, mat.steel()), Math.PI / 2), 0.3, 0.85, 0);
    const coupling = at(rotZ(cyl(0.2, 0.2, 0.25, mat.accent()), Math.PI / 2), 0.25, 0.85, 0);
    const bearing = at(rotZ(cyl(0.28, 0.28, 0.22, mat.steel()), Math.PI / 2), 0.62, 0.85, 0);
    const volute = at(rotZ(cyl(0.7, 0.7, 0.5, mat.body()), Math.PI / 2), 1.15, 0.85, 0);
    const outlet = at(cyl(0.16, 0.16, 0.9, mat.steel()), 1.15, 1.7, 0);
    const inlet = at(rotZ(cyl(0.18, 0.18, 0.6, mat.steel()), Math.PI / 2), 1.65, 0.85, 0);
    g.add(motor, fins, shaft, coupling, bearing, volute, outlet, inlet);
    parts.bearing = [bearing]; parts.imbalance = [volute, coupling]; parts.misalignment = [coupling, shaft];
    parts.leak = [outlet, inlet]; parts.crack = [volute]; parts.corrosion = [volute, outlet];
    return { group: g, spin: [{ obj: coupling, axis: "y", speed: 12 }, { obj: shaft, axis: "y", speed: 12 }], parts };
  },
  M3() { // conveyor with drive motor
    const g = new THREE.Group(), parts = {};
    const belt = at(box(4, 0.12, 1.1, mat.dark()), 0, 0.9, 0);
    g.add(belt);
    const rollers = [];
    for (let i = -2; i <= 2; i += 1) {
      const r = at(rotX(cyl(0.12, 0.12, 1.2, mat.steel(), 16), Math.PI / 2), i * 0.95, 0.78, 0);
      rollers.push(r); g.add(r);
    }
    [-1.8, 1.8].forEach((x) => [-0.5, 0.5].forEach((z) => g.add(at(box(0.1, 0.8, 0.1, mat.body()), x, 0.4, z))));
    const motor = at(rotX(cyl(0.32, 0.32, 0.7, mat.paint(0x2563eb)), Math.PI / 2), 2.0, 0.6, 0.9);
    const gearbox = at(box(0.45, 0.5, 0.35, mat.body()), 2.0, 0.6, 0.4);
    g.add(motor, gearbox);
    const items = [];
    for (let i = 0; i < 4; i++) { const b = at(box(0.4, 0.3, 0.4, mat.paint(0xd6a35c)), -2 + i, 1.11, 0); items.push(b); g.add(b); }
    parts.bearing = [gearbox]; parts.imbalance = [motor]; parts.misalignment = [gearbox, motor];
    parts.leak = [gearbox]; parts.crack = [belt]; parts.corrosion = rollers;
    return { group: g, spin: rollers.map((r) => ({ obj: r, axis: "y", speed: 5 })), parts,
      move: (t, k) => items.forEach((b, i) => { b.position.x = ((i + t * 0.4 * k) % 4) - 2; }) };
  },
  M4() { // air compressor: horizontal receiver tank + motor/pump on top
    const g = new THREE.Group(), parts = {};
    const tank = at(rotZ(cyl(0.7, 0.7, 2.6, mat.paint(0x475569)), Math.PI / 2), 0, 0.85, 0);
    const capA = at(new THREE.Mesh(new THREE.SphereGeometry(0.7, 32, 16), tank.material), 1.3, 0.85, 0);
    const capB = at(new THREE.Mesh(new THREE.SphereGeometry(0.7, 32, 16), tank.material), -1.3, 0.85, 0);
    [-0.9, 0.9].forEach((x) => g.add(at(box(0.25, 0.3, 1.0, mat.dark()), x, 0.15, 0)));
    const motor = at(rotZ(cyl(0.3, 0.3, 0.8, mat.paint(0x2563eb)), Math.PI / 2), -0.5, 1.85, 0);
    const pump = at(box(0.6, 0.6, 0.6, mat.body()), 0.45, 1.85, 0);
    const wheel = at(rotZ(cyl(0.38, 0.38, 0.08, mat.accent()), Math.PI / 2), 0.05, 1.85, 0.38);
    const valve = at(cyl(0.08, 0.08, 0.35, mat.steel(), 12), 1.0, 1.65, 0);
    const gauge = at(rotX(cyl(0.14, 0.14, 0.05, mat.steel(), 24), Math.PI / 2), 1.0, 1.9, 0);
    g.add(tank, capA, capB, motor, pump, wheel, valve, gauge);
    parts.bearing = [pump]; parts.imbalance = [wheel]; parts.misalignment = [wheel, motor];
    parts.leak = [valve, gauge, capA]; parts.crack = [tank]; parts.corrosion = [tank, capB];
    wheel.rotation.order = "ZXY";
    return { group: g, spin: [{ obj: wheel, axis: "y", speed: 10 }], parts };
  },
  M5() { // hydraulic press
    const g = new THREE.Group(), parts = {};
    g.add(at(box(2.4, 0.5, 1.6, mat.dark()), 0, 0.25, 0));
    const bed = at(box(1.8, 0.2, 1.2, mat.steel()), 0, 0.6, 0);
    const colL = at(cyl(0.12, 0.12, 2.6, mat.steel()), -0.8, 1.8, 0);
    const colR = at(cyl(0.12, 0.12, 2.6, mat.steel()), 0.8, 1.8, 0);
    const crown = at(box(2.1, 0.55, 1.2, mat.paint(0xea580c)), 0, 3.25, 0);
    const cylinder = at(cyl(0.3, 0.3, 0.6, mat.body()), 0, 3.7, 0);
    const ram = at(box(1.4, 0.3, 1.0, mat.body()), 0, 2.2, 0);
    const rod = at(cyl(0.12, 0.12, 0.8, mat.steel()), 0, 2.6, 0);
    const hose = at(rotZ(cyl(0.05, 0.05, 1.4, mat.dark(), 10), 0.9), 1.25, 3.3, 0.3);
    g.add(bed, colL, colR, crown, cylinder, ram, rod, hose);
    parts.bearing = [rod]; parts.imbalance = [ram]; parts.misalignment = [colL, colR];
    parts.leak = [cylinder, hose]; parts.crack = [crown, bed]; parts.corrosion = [colL, colR, bed];
    return { group: g, spin: [], parts,
      move: (t, k) => { const y = 2.2 - (k ? (Math.sin(t * 1.4) * 0.5 + 0.5) * 1.2 : 0); ram.position.y = y; rod.position.y = y + 0.45; } };
  },
  M6() { // exhaust fan
    const g = new THREE.Group(), parts = {};
    g.add(at(box(1.6, 0.2, 1.2, mat.dark()), 0, 0.1, 0));
    g.add(at(box(0.25, 1.3, 0.25, mat.body()), 0, 0.85, 0));
    const ring = at(new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.12, 16, 48), mat.paint(0x475569)), 0, 2.2, 0);
    const shroud = at(rotX(cyl(1.1, 1.1, 0.5, new THREE.MeshStandardMaterial({ color: 0x334155, side: THREE.DoubleSide, metalness: 0.4, roughness: 0.5, transparent: true, opacity: 0.35 }), 48), Math.PI / 2), 0, 2.2, 0);
    const hub = at(rotX(cyl(0.22, 0.22, 0.35, mat.steel()), Math.PI / 2), 0, 2.2, 0);
    const rotor = at(new THREE.Group(), 0, 2.2, 0.05);
    for (let i = 0; i < 5; i++) {
      const b = box(0.85, 0.05, 0.3, mat.accent());
      b.position.set(0.5, 0, 0); b.rotation.x = 0.4;
      const arm = new THREE.Group(); arm.rotation.z = (i / 5) * Math.PI * 2; arm.add(b); rotor.add(arm);
    }
    const motor = at(rotX(cyl(0.3, 0.3, 0.6, mat.paint(0x2563eb)), Math.PI / 2), 0, 2.2, -0.5);
    g.add(ring, shroud, hub, rotor, motor);
    const blades = rotor.children.map((a) => a.children[0]);
    parts.bearing = [hub]; parts.imbalance = blades; parts.misalignment = [hub, motor];
    parts.leak = [shroud]; parts.crack = [ring]; parts.corrosion = [ring];
    return { group: g, spin: [{ obj: rotor, axis: "z", speed: 9 }], parts };
  },
};

export { STATUS_HEX };

/** Build one machine model: { group, spin, move, parts } with private materials. */
export function buildMachine(id) {
  const m = (BUILDERS[id] || BUILDERS.M1)();
  m.group.traverse((o) => { if (o.isMesh) o.material = o.material.clone(); });
  return m;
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
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, W() / H(), 0.1, 100);
  camera.position.set(4.3, 3.1, 5.0);
  scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x0a1120, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(4, 8, 5); scene.add(key);
  const rim = new THREE.DirectionalLight(0x22d3ee, 0.6); rim.position.set(-5, 3, -4); scene.add(rim);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(2.8, 64), new THREE.MeshStandardMaterial({ color: 0x15213a, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);
  const grid = new THREE.PolarGridHelper(2.8, 8, 4, 64, 0x22304d, 0x22304d); grid.position.y = 0.005; scene.add(grid);
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.7, 2.8, 64), new THREE.MeshBasicMaterial({ color: 0x14b8a6, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; scene.add(ring);

  const m = (BUILDERS[machineId] || BUILDERS.M1)();
  const bb = new THREE.Box3().setFromObject(m.group);
  const ctr = bb.getCenter(new THREE.Vector3());
  m.group.position.x -= ctr.x; m.group.position.z -= ctr.z;
  scene.add(m.group);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, (bb.max.y - bb.min.y) / 2.2, 0);
  controls.enableDamping = true; controls.enablePan = false;
  controls.minDistance = 3; controls.maxDistance = 14;
  controls.autoRotate = opts.autoRotate !== false; controls.autoRotateSpeed = 0.8;
  controls.update();

  // remember base emissive so highlights can be cleared
  const all = [];
  m.group.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); all.push(o); } });
  let state = { status: "Healthy", fault: null, op: "Running" };
  let highlighted = [];

  function applyHighlight() {
    highlighted.forEach((o) => o.material.emissive && o.material.emissive.setHex(0));
    highlighted = state.fault && m.parts[state.fault] ? m.parts[state.fault] : [];
    ring.material.color.setHex(STATUS_HEX[state.op === "Running" ? state.status : state.op] ?? 0x14b8a6);
  }

  const clock = new THREE.Clock();
  let raf = 0, alive = true;
  function frame() {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
    const running = !["Breakdown", "Maintenance", "Offline", "Idle"].includes(state.op);
    const k = running ? 1 : 0;
    m.spin.forEach((s) => { s.obj.rotation[s.axis] += s.speed * dt * k; });
    if (m.move) m.move(t, k);
    // shake when the fault is severe (vibration-type faults)
    const shake = running && ["Warning", "Critical"].includes(state.status) && ["bearing", "imbalance", "misalignment"].includes(state.fault);
    m.group.position.y = shake ? Math.sin(t * 60) * 0.012 : 0;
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
      renderer.dispose(); el.innerHTML = "";
    },
  };
}
