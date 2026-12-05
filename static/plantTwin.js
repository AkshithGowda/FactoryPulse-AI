// Digital-twin plant floor: all machines in one illustrative 3D scene, live status, click to select.
import * as THREE from "three";
import { OrbitControls } from "/static/vendor/OrbitControls.js";
import { buildMachine, STATUS_HEX, webglAvailable, studioEnv } from "/static/machine3d.js";

const LAYOUT = { // x, z on the floor (metres-ish), line zones
  M1: [-5.2, -2.6], M2: [0, -2.6], M3: [5.2, -2.6],
  M5: [-5.2, 2.9], M4: [0, 2.9], M6: [5.2, 2.9],
};
const ZONES = [
  { name: "LINE A", z: -2.6, x0: -7.6, x1: 2.6, color: 0xc9f24a },
  { name: "LINE B", z: -2.6, x0: 2.6, x1: 7.6, color: 0xf9dc4a },
  { name: "LINE B", z: 2.9, x0: -7.6, x1: -2.6, color: 0xf9dc4a },
  { name: "UTILITIES", z: 2.9, x0: -2.6, x1: 7.6, color: 0x8a8a84 },
];

export function mountTwin(el, { onSelect } = {}) {
  if (!webglAvailable()) {
    el.innerHTML = `<div class="m3d-fallback">The 3D plant view needs WebGL, which this browser has turned off.</div>`;
    return { update() {}, select() {} };
  }
  const W = () => el.clientWidth || 600, H = () => el.clientHeight || 360;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  renderer.setSize(W(), H());
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.appendChild(renderer.domElement);
  const labels = document.createElement("div"); labels.className = "twin-labels"; el.appendChild(labels);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0a0a0a, 22, 40);
  scene.environment = studioEnv(renderer);
  const camera = new THREE.PerspectiveCamera(34, W() / H(), 0.1, 200);
  const fit = () => { const k = Math.max(1, 1.75 / (W() / H())); camera.position.set(0, 13.5 * k, 15.5 * k); };
  fit();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x0a0a0a, 0.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(6, 12, 8);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0005; key.shadow.normalBias = 0.03;
  Object.assign(key.shadow.camera, { left: -11, right: 11, top: 9, bottom: -9, near: 1, far: 40 });
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffffff, 0.45); rim.position.set(-8, 5, -6); scene.add(rim);

  // floor + grid + zones
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 12), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const grid = new THREE.GridHelper(18, 36, 0x2a2a2a, 0x1a1a1a); grid.position.y = 0.002; scene.add(grid);
  ZONES.forEach((z) => {
    const pts = [[z.x0 + 0.15, z.z - 2.1], [z.x1 - 0.15, z.z - 2.1], [z.x1 - 0.15, z.z + 2.1], [z.x0 + 0.15, z.z + 2.1], [z.x0 + 0.15, z.z - 2.1]]
      .map(([x, zz]) => new THREE.Vector3(x, 0.01, zz));
    const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: z.color, dashSize: 0.25, gapSize: 0.18, transparent: true, opacity: 0.55 }));
    ln.computeLineDistances(); scene.add(ln);
  });
  // walkway
  const walk = new THREE.Mesh(new THREE.PlaneGeometry(18, 0.9), new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.06 }));
  walk.rotation.x = -Math.PI / 2; walk.position.set(0, 0.004, 0.15); scene.add(walk);

  const units = {};
  Object.entries(LAYOUT).forEach(([id, [x, z]]) => {
    const m = buildMachine(id);
    const bb = new THREE.Box3().setFromObject(m.group);
    const size = bb.getSize(new THREE.Vector3()), ctr = bb.getCenter(new THREE.Vector3());
    const k = Math.min(3.4 / Math.max(size.x, size.z), 2.6 / size.y);
    const holder = new THREE.Group();
    m.group.position.set(-ctr.x, 0, -ctr.z);
    holder.add(m.group); holder.scale.setScalar(k); holder.position.set(x, 0, z);
    scene.add(holder);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.95, 2.08, 64), new THREE.MeshBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.02, z); scene.add(ring);
    const pad = new THREE.Mesh(new THREE.CircleGeometry(1.95, 64), new THREE.MeshBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.05 }));
    pad.rotation.x = -Math.PI / 2; pad.position.set(x, 0.015, z); scene.add(pad);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 4, 8, 1, true), new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0 }));
    beam.position.set(x, 2, z); scene.add(beam);
    const lab = document.createElement("button");
    lab.className = "twin-tag"; lab.dataset.id = id;
    lab.innerHTML = `<b>${id}</b><span class="n">–</span><span class="h">–</span>`;
    lab.onclick = () => onSelect && onSelect(id);
    labels.appendChild(lab);
    const hits = [];
    m.group.traverse((o) => { if (o.isMesh) { o.userData.mid = id; hits.push(o); } });
    pad.userData.mid = id; hits.push(pad);
    units[id] = { m, holder, ring, pad, beam, lab, hits, x, z, state: { status: "Healthy", fault: null, op: "Running" }, hl: [] };
  });

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.6, 0.2);
  controls.enableDamping = true; controls.enablePan = false;
  controls.minDistance = 9; controls.maxDistance = 60; controls.maxPolarAngle = 1.25;
  controls.autoRotate = true; controls.autoRotateSpeed = 0.25;
  controls.update();
  renderer.domElement.addEventListener("pointerdown", () => { controls.autoRotate = false; });

  // picking
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  let down = null;
  renderer.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const r = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(Object.values(units).flatMap((u) => u.hits), false)[0];
    if (hit && onSelect) onSelect(hit.object.userData.mid);
  });
  renderer.domElement.addEventListener("pointermove", (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    renderer.domElement.style.cursor = ray.intersectObjects(Object.values(units).flatMap((u) => u.hits), false).length ? "pointer" : "grab";
  });

  let selected = null;
  const clock = new THREE.Clock();
  const v = new THREE.Vector3();
  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
    Object.entries(units).forEach(([id, u]) => {
      const st = u.state, run = !["Breakdown", "Maintenance", "Offline", "Idle"].includes(st.op) ? 1 : 0;
      u.m.spin.forEach((s) => { s.obj.rotation[s.axis] += s.speed * dt * run; });
      if (u.m.move) u.m.move(t, run);
      const bad = ["Warning", "Critical"].includes(st.status);
      u.holder.position.y = bad && run && ["bearing", "imbalance", "misalignment"].includes(st.fault) ? Math.sin(t * 55) * 0.02 : 0;
      const pulse = 0.5 + 0.5 * Math.sin(t * 4.5);
      u.hl.forEach((o) => o.material.emissive && o.material.emissive.setRGB(pulse * 0.95, pulse * 0.08, pulse * 0.2));
      u.ring.material.opacity = id === selected ? 1 : 0.55 + (bad ? 0.4 * pulse : 0);
      u.ring.scale.setScalar(id === selected ? 1.06 : 1);
      u.pad.material.opacity = id === selected ? 0.16 : bad ? 0.06 + 0.08 * pulse : 0.04;
      u.beam.material.opacity = st.status === "Critical" ? 0.25 + 0.35 * pulse : 0;
      // label position
      v.set(u.x, 3.0, u.z).project(camera);
      const x = (v.x * 0.5 + 0.5) * W(), y = (-v.y * 0.5 + 0.5) * H();
      u.lab.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      u.lab.style.opacity = v.z > 1 ? 0 : 1;
    });
    controls.update();
    renderer.render(scene, camera);
  }
  frame();
  let lastW = W();
  new ResizeObserver(() => {
    renderer.setSize(W(), H()); camera.aspect = W() / H(); camera.updateProjectionMatrix();
    if (Math.abs(W() - lastW) > 80) { lastW = W(); fit(); controls.update(); }
  }).observe(el);

  return {
    update(list) {
      list.forEach((m) => {
        const u = units[m.id]; if (!u) return;
        const op = m.status === "Critical" && m.injected ? "Breakdown" : "Running";
        const prev = u.state;
        u.state = { status: m.status, fault: m.injected, op };
        if (prev.fault !== m.injected) {
          u.hl.forEach((o) => o.material.emissive && o.material.emissive.setHex(0));
          u.hl = m.injected && u.m.parts[m.injected] ? u.m.parts[m.injected] : [];
        }
        const col = STATUS_HEX[m.status] ?? 0x14b8a6;
        if (u.m.status) u.m.status(op === "Breakdown" ? "Critical" : m.status);
        u.ring.material.color.setHex(col); u.pad.material.color.setHex(col);
        u.lab.querySelector(".n").textContent = m.name;
        u.lab.querySelector(".h").textContent = Math.round(m.health);
        u.lab.dataset.status = m.status;
      });
    },
    select(id) {
      selected = id;
      Object.values(units).forEach((u) => u.lab.classList.toggle("sel", u.lab.dataset.id === id));
    },
  };
}
