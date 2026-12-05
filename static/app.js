// FactoryPulse AI · operations console (live monitor, alerts, work orders, model page)
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const COL = { vibration: "#6B6B66", acoustic: "#5E8A00", visual: "#D4A900" };
const LABEL = { vibration: "Vibration", acoustic: "Acoustic", visual: "Visual" };
const STATUS_COL = { Healthy: "#15803D", Watch: "#C27C00", Warning: "#E5590F", Critical: "#D7263D" };
const KIND_COL = { alert: "#E5590F", escalated: "#D7263D", acknowledged: "#0A0A0A", resolved: "#15803D", work_order: "#5E8A00", repair: "#15803D", demo: "#C27C00" };
const VIEW_TITLE = { plant: "Operations", wo: "Work orders", stats: "Factory statistics", model: "Model validation" };
const qs = new URLSearchParams(location.search);

const S = { selected: qs.get("m") || "M2", view: "plant", machines: [], alerts: [], wos: [], team: [], alertFilter: "active", twin: null, health: null };

// ------------------------------------------------------------------ utils
async function api(url, opts) {
  const r = await fetch(url, opts);
  if (r.status === 401) { location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`); throw new Error("Please sign in"); }
  if (!r.ok) { let m = `Request failed (${r.status})`; try { m = (await r.json()).detail || m; } catch { /* keep */ } throw new Error(m); }
  return r.json();
}
const post = (url, body) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ago = (t) => { const s = Math.max(0, Math.round(Date.now() / 1000 - t)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`; };
const hhmm = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const woId = (id) => `WO-${String(id).padStart(4, "0")}`;
const icon = (n) => `<svg class="ic"><use href="#i-${n}"/></svg>`;
const healthCol = (h) => (h < 35 ? STATUS_COL.Critical : h < 60 ? STATUS_COL.Warning : h < 85 ? STATUS_COL.Watch : STATUS_COL.Healthy);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function toast(msg, kind = "") {
  const t = document.createElement("div");
  t.className = `toast ${kind}`; t.innerHTML = `<i></i><span>${msg}</span>`;
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 3800);
}
async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg, "ok"); await refresh(); }
  catch (e) { toast(esc(e.message === "Failed to fetch" ? "API not reachable. Is app.py running?" : e.message), "err"); }
}

function gauge(v, size = 56, stroke = 5, col) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, pct = Math.max(0, Math.min(100, v)) / 100;
  col = col || healthCol(v);
  return `<svg class="gauge" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Health ${Math.round(v)}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#EDEDE9" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${col}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${(c * pct).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="50%" dy=".35em" text-anchor="middle" fill="#0A0A0A" font-family="Space Grotesk, sans-serif" font-weight="400" font-size="${size * 0.3}">${Math.round(v)}</text></svg>`;
}
function path(vals, w, h, lo, hi, pad = 4) {
  if (!vals.length) return "";
  const n = vals.length;
  return vals.map((v, i) => {
    const x = n === 1 ? 0 : (i / (n - 1)) * w;
    const y = pad + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (h - 2 * pad);
    return (i ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1);
  }).join("");
}

// ------------------------------------------------------------------ navigation
function setView(v, push = true) {
  S.view = v;
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === v));
  ["plant", "wo", "stats", "model"].forEach((k) => { $(`#${k}View`).hidden = k !== v; });
  $("#viewTitle").textContent = VIEW_TITLE[v];
  if (push) { const u = new URL(location); u.searchParams.set("view", v); if (v !== "stats") u.searchParams.delete("drill"); history.replaceState(null, "", u); }
  window.dispatchEvent(new CustomEvent("fp:view", { detail: v }));
  if (v === "model") renderEval();
  if (v === "wo") renderBoard();
  if (push) scrollTo({ top: 0 });
}
$$(".tab").forEach((t) => t.onclick = () => setView(t.dataset.view));
const toAlerts = () => { setView("plant"); setTimeout(() => $("#alertsPanel").scrollIntoView({ behavior: "smooth", block: "center" }), 50); };
$("#bellBtn").onclick = toAlerts;
$("#newWoBtn").onclick = () => openWo({ machine_id: S.selected });
setInterval(() => { $("#clock").textContent = new Date().toLocaleTimeString([], { hour12: false }); }, 1000);

function select(id) {
  S.selected = id;
  const u = new URL(location); u.searchParams.set("m", id); history.replaceState(null, "", u);
  S.twin?.select(id);
  renderMachines(); renderDetail();
}

// ------------------------------------------------------------------ operations view
function renderKpis() {
  const ms = S.machines;
  if (!ms.length) return;
  const c = (s) => ms.filter((m) => m.status === s).length;
  const avg = ms.reduce((a, m) => a + m.health, 0) / ms.length;
  const openA = S.alerts.filter((a) => a.state === "open").length;
  const live = (w) => !["done", "cancelled"].includes(w.status);
  const openW = S.wos.filter(live).length;
  const p1 = S.wos.filter((w) => w.priority === "P1" && live(w)).length;
  const tiles = [
    { l: "Fleet health", v: `${Math.round(avg)}<small>/100</small>`, s: `${ms.length} machines monitored`, g: gauge(avg, 58), a: healthCol(avg) },
    { l: "Healthy", v: c("Healthy"), s: "within normal pattern", a: STATUS_COL.Healthy },
    { l: "At risk", v: c("Watch") + c("Warning"), s: `${c("Watch")} watch · ${c("Warning")} warning`, a: STATUS_COL.Warning },
    { l: "Critical", v: c("Critical"), s: c("Critical") ? "action required" : "none", a: STATUS_COL.Critical },
    { l: "Open alerts", v: openA, s: `${S.alerts.filter((a) => a.escalated && a.state !== "resolved").length} escalated`, a: "#0A0A0A", click: "alerts" },
    { l: "Open work orders", v: openW, s: `${p1} urgent (P1)`, a: "#5E8A00", click: "wo" },
  ];
  $("#kpis").innerHTML = tiles.map((t) => `<div class="tile ${t.click ? "clickable" : ""}" style="--accent:${t.a}" ${t.click ? `data-go="${t.click}" tabindex="0" role="button"` : ""}>
    ${t.g || ""}<div><div class="l">${t.l}</div><div class="v" style="color:${t.g ? "#0A0A0A" : t.a}">${t.v}</div><div class="s">${t.s}</div></div></div>`).join("");
  $$("#kpis [data-go]").forEach((el) => el.onclick = () => (el.dataset.go === "wo" ? setView("wo") : toAlerts()));
  $("#bellCount").textContent = openA; $("#bellBtn").classList.toggle("hot", openA > 0);
  const wb = $("#woBadge"); wb.hidden = !p1; wb.textContent = p1;
}

function renderMachines() {
  $("#machines").innerHTML = S.machines.map((m) => {
    const col = STATUS_COL[m.status];
    const bars = Object.entries(m.modalities).map(([k, v]) =>
      `<div class="bar"><span>${LABEL[k]}</span><div class="t"><div class="f" style="width:${(v * 100).toFixed(0)}%;background:${COL[k]};box-shadow:0 0 8px ${COL[k]}"></div></div><span class="n">${v.toFixed(2)}</span></div>`).join("");
    return `<div class="m ${m.id === S.selected ? "sel" : ""} ${m.status === "Critical" ? "crit" : ""}" data-id="${m.id}" tabindex="0" role="button" aria-label="${esc(m.name)}, ${m.status}">
      <div class="top1"><div><div class="nm">${esc(m.name)}</div><div class="ln">${m.id} · ${esc(m.line)}${m.injected ? ` · <span class="demo-f">demo ${m.injected} ${(m.severity * 100).toFixed(0)}%</span>` : ""}</div></div><span class="badge s-${m.status}">${m.status}</span></div>
      <div class="mid">${gauge(m.health, 52, 4.5)}
        <svg class="spark" viewBox="0 0 200 40" preserveAspectRatio="none"><defs><linearGradient id="sg${m.id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".35"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
        <path d="${path(m.trend, 200, 40, 0, 100, 3)}L200,40L0,40Z" fill="url(#sg${m.id})"/><path d="${path(m.trend, 200, 40, 0, 100, 3)}" fill="none" stroke="${col}" stroke-width="1.8"/></svg></div>
      <div class="bars">${bars}</div></div>`;
  }).join("");
  $$("#machines .m").forEach((el) => { el.onclick = () => select(el.dataset.id); el.onkeydown = (e) => { if (e.key === "Enter") select(el.dataset.id); }; });
}

function renderAlerts() {
  const list = S.alertFilter === "active" ? S.alerts.filter((a) => a.state !== "resolved") : S.alerts;
  $("#alertCount").textContent = `${S.alerts.filter((a) => a.state !== "resolved").length} active`;
  $("#alerts").innerHTML = list.length ? list.map((a) => `
    <div class="al ${a.level} ${a.state}">
      <div class="h"><b data-sel="${a.machine_id}" title="Show machine">${esc(a.machine)}</b><span class="meta">#${a.id} · ${a.level.toUpperCase()} · ${ago(a.updated)}</span></div>
      <div class="adv">${esc(a.advice)}</div>
      <div class="ft"><span style="color:${COL[a.modality]}">${LABEL[a.modality]}</span> · ${esc(a.features)}</div>
      <div class="tags"><span class="tagx">${a.state.toUpperCase()}</span>${a.escalated ? `<span class="tagx esc">ESCALATED</span>` : ""}${a.wo_id ? `<button class="tagx wo" data-gowo="1">${woId(a.wo_id)}</button>` : ""}</div>
      ${a.state === "resolved" ? "" : `<div class="act">
        ${a.state === "open" ? `<button class="btn sm" data-a="ack" data-id="${a.id}">${icon("check")}Acknowledge</button>` : ""}
        ${a.wo_id ? "" : `<button class="btn sm primary" data-a="wo" data-id="${a.id}">${icon("wrench")}Work order</button>`}
        ${a.escalated ? "" : `<button class="btn sm danger" data-a="esc" data-id="${a.id}">${icon("up")}Escalate</button>`}
        <button class="btn sm ghost" data-a="res" data-id="${a.id}">Resolve</button></div>`}
    </div>`).join("") : `<div class="empty"><b>All clear</b>No active alerts. Every machine is within its normal pattern.</div>`;
  $$("#alerts [data-a]").forEach((b) => b.onclick = () => {
    const a = S.alerts.find((x) => x.id === Number(b.dataset.id));
    if (b.dataset.a === "ack") act(() => post(`/api/alerts/${a.id}/ack`), `Alert #${a.id} acknowledged`);
    if (b.dataset.a === "esc") act(() => post(`/api/alerts/${a.id}/escalate`), `Alert #${a.id} escalated to maintenance lead`);
    if (b.dataset.a === "res") act(() => post(`/api/alerts/${a.id}/resolve`), `Alert #${a.id} resolved`);
    if (b.dataset.a === "wo") openWo({ machine_id: a.machine_id, alert_id: a.id, title: `${a.advice.split(":")[0]} · ${a.machine}`, priority: a.level === "Critical" ? "P1" : "P2", kind: "corrective", notes: `From alert #${a.id} (${a.level}). Signal: ${LABEL[a.modality]}. ${a.features}` });
  });
  $$("#alerts [data-sel]").forEach((b) => b.onclick = () => select(b.dataset.sel));
  $$("#alerts [data-gowo]").forEach((b) => b.onclick = () => setView("wo"));
}
$$("#alertFilter button").forEach((b) => b.onclick = () => { S.alertFilter = b.dataset.v; $$("#alertFilter button").forEach((x) => x.classList.toggle("on", x === b)); renderAlerts(); });

async function renderActivity() {
  try {
    const ev = await api("/api/events?limit=40");
    $("#activity").innerHTML = ev.length ? ev.map((e) => `<li style="--k:${KIND_COL[e.kind] || "#8A8A84"}"><time>${hhmm(e.ts)} · ${e.kind.replace("_", " ").toUpperCase()}</time>${esc(e.text)}</li>`).join("")
      : `<li style="--k:#15803D"><time>${hhmm(Date.now() / 1000)}</time>Monitoring started. Events will appear here.</li>`;
  } catch { /* keep last */ }
}

// ---- detail charts
function renderTrend(h) {
  const W = 760, H = 300, svg = $("#trend");
  const y = (v) => 14 + (1 - v / 100) * (H - 20);
  const bands = [[85, 100, "#15803D"], [60, 85, "#C27C00"], [35, 60, "#E5590F"], [0, 35, "#D7263D"]]
    .map(([a, b, c]) => `<rect x="0" y="${y(b)}" width="${W}" height="${y(a) - y(b)}" fill="${c}" opacity=".06"/>`).join("");
  const grid = [0, 35, 60, 85, 100].map((v) => `<line x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="#E4E4E0" stroke-dasharray="3 4"/><text x="4" y="${y(v) - 3}" fill="#8A8A84" font-size="10">${v}</text>`).join("");
  const lines = ["vibration", "acoustic", "visual"].map((k) => `<path d="${path(h.map((p) => p[k] * 100), W, H - 6, 0, 100, 14)}" fill="none" stroke="${COL[k]}" stroke-width="1.2" opacity=".7"/>`).join("");
  const hp = path(h.map((p) => p.health), W, H - 6, 0, 100, 14);
  svg.innerHTML = `<defs><linearGradient id="hg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#C9F24A" stop-opacity=".55"/><stop offset="1" stop-color="#F9DC4A" stop-opacity="0"/></linearGradient></defs>` +
    bands + grid + lines + `<path d="${hp}L${W},${H}L0,${H}Z" fill="url(#hg)"/><path d="${hp}" fill="none" stroke="#0A0A0A" stroke-width="2.4"/>`;
}
function renderWave(v) {
  const m = Math.max(3, ...v.map(Math.abs));
  $("#wave").innerHTML = `<line x1="0" x2="400" y1="65" y2="65" stroke="#E4E4E0"/><path d="${path(v, 400, 130, -m, m, 6)}" fill="none" stroke="${COL.vibration}" stroke-width="1.2"/>`;
}
function renderVSpec(s, shaft) {
  const W = 400, H = 130, n = s.length, top = Math.max(1.2, ...s), fx = (f) => (f / 1000) * W;
  const marks = [[shaft, "1x"], [2 * shaft, "2x"], [3.58 * shaft, "BPFO"]].map(([f, l]) => `<line x1="${fx(f)}" x2="${fx(f)}" y1="14" y2="${H}" stroke="#8A8A84" stroke-dasharray="2 3"/><text x="${fx(f) + 3}" y="12" fill="#8A8A84" font-size="10">${l}</text>`).join("");
  const pts = s.map((v, i) => `${(i / (n - 1)) * W},${H - 2 - (v / top) * (H - 20)}`).join(" ");
  $("#vspec").innerHTML = marks + `<polyline points="0,${H - 2} ${pts} ${W},${H - 2}" fill="rgba(107,107,102,.10)" stroke="${COL.vibration}" stroke-width="1.2"/>` +
    `<line x1="${fx(400)}" x2="${fx(800)}" y1="${H - 1}" y2="${H - 1}" stroke="#F59E0B" stroke-width="3"/><text x="${fx(560)}" y="${H - 6}" fill="#F59E0B" font-size="10">bearing band</text>`;
}
function renderASpec(s) {
  const W = 400, H = 130, lo = Math.min(...s), hi = Math.max(...s) + 0.3;
  const pts = s.map((v, i) => `${(i / (s.length - 1)) * W},${H - 2 - ((v - lo) / (hi - lo)) * (H - 12)}`).join(" ");
  $("#aspec").innerHTML = `<rect x="${W / 2}" y="0" width="${W / 2}" height="${H}" fill="#C9F24A" opacity=".18"/><text x="${W / 2 + 4}" y="12" fill="#8A8A84" font-size="10">&gt; 2 kHz (leak hiss)</text>` +
    `<polyline points="0,${H - 2} ${pts} ${W},${H - 2}" fill="rgba(94,138,0,.12)" stroke="${COL.acoustic}" stroke-width="1.2"/>`;
}
function renderImage(img) {
  const ctx = $("#img").getContext("2d"), d = ctx.createImageData(64, 64);
  img.flat().forEach((v, i) => { const g = v * 255; d.data[i * 4] = g * 0.9; d.data[i * 4 + 1] = g * 0.97; d.data[i * 4 + 2] = g; d.data[i * 4 + 3] = 255; });
  ctx.putImageData(d, 0, 0);
}
function renderWhy(d) {
  const mods = Object.entries(d.modalities).map(([k, v]) => `<li><span><b style="color:${COL[k]}">●</b> ${LABEL[k]} score</span><b>${v.toFixed(2)}</b></li>`).join("");
  const feats = d.contrib.map((c) => `<li><span>${esc(c.feature)}</span><span>${c.z > 0 ? "+" : ""}${c.z}σ</span></li>`).join("");
  $("#why").innerHTML = `<div class="row2" style="display:flex;gap:10px;align-items:center;margin-bottom:6px"><span class="badge s-${d.status}">${d.status}</span><span class="muted small mono">fused ${d.fused.toFixed(2)}</span></div>
    <ul>${mods}</ul><div class="ct" style="margin:10px 0 0">Top deviations · ${LABEL[d.dominant]}</div><ul>${feats}</ul>
    ${d.status !== "Healthy" ? `<div class="adv"><b>Suggested check ›</b> ${esc(d.advice)}</div>` : `<div class="adv">Within normal operating pattern.</div>`}
    <div class="note">Decision support, not a diagnosis.</div>`;
}
function renderMachineWos() {
  const list = S.wos.filter((w) => w.machine_id === S.selected).slice(0, 6);
  $("#dWo").innerHTML = list.length ? list.map((w) => `<div class="wol"><span class="id">${woId(w.id)}</span><span class="prio ${w.priority}">${w.priority}</span><span class="grow">${esc(w.title)}</span>
    <span class="muted small">${esc(w.assignee || "Unassigned")}</span><span class="wst ${w.status}">${w.status.replace("_", " ")}</span>${woButtons(w, true)}</div>`).join("")
    : `<div class="muted small">No work orders for this machine yet. Use <b>Create work order</b> or <b>Schedule maintenance</b> above.</div>`;
  bindWoButtons($("#dWo"));
}
async function renderDetail() {
  let d;
  try { d = await api(`/api/machines/${S.selected}`); } catch { return; }
  if (!d.history || !d.history.length) return;
  $("#dName").textContent = d.name;
  $("#dEyebrow").textContent = `${d.id} · ${d.line.toUpperCase()}`;
  $("#dSub").textContent = `Shaft ${d.shaft_hz} Hz · ${d.injected ? `demo fault: ${d.injected}` : "no simulated fault"}`;
  $("#dGauge").innerHTML = gauge(d.health, 64, 5);
  LAST_D = d;
  renderTrend(d.history); renderWave(d.vibration_wave); renderVSpec(d.vibration_spectrum, d.shaft_hz); renderASpec(d.acoustic_spectrum); renderImage(d.image); renderWhy(d);
  renderMachineWos();
  window.dispatchEvent(new CustomEvent("fp:detail", { detail: d }));
}
$("#actWo").onclick = () => { const m = S.machines.find((x) => x.id === S.selected); openWo({ machine_id: S.selected, kind: "corrective", priority: m && m.status === "Critical" ? "P1" : "P2", title: m && m.advice && m.status !== "Healthy" ? `${m.advice.split(":")[0]} · ${m.name}` : "" }); };
$("#actPm").onclick = () => { const m = S.machines.find((x) => x.id === S.selected); const d = new Date(); d.setDate(d.getDate() + 7); openWo({ machine_id: S.selected, kind: "preventive", priority: "P3", title: `Planned maintenance · ${m ? m.name : S.selected}`, due: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }); };
$("#actStats").onclick = () => { const u = new URL(location); u.searchParams.set("drill", S.selected); history.replaceState(null, "", u); setView("stats", false); window.dispatchEvent(new CustomEvent("fp:drill", { detail: S.selected })); };
$("#injectBtn").onclick = () => act(() => post(`/api/machines/${S.selected}/inject`, { fault: $("#faultSel").value, severity: 0.1, rate: 0.02 }), `Demo: ${$("#faultSel").value} fault developing on ${S.selected}`);
$("#resetBtn").onclick = () => act(() => post(`/api/machines/${S.selected}/reset`), `${S.selected} reset to normal`);


// ---- click-to-zoom on the detail charts (live: the panel re-reads LAST_D every second)
let LAST_D = null;
const tlabel = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const pct = (v) => `${v.toFixed(1)}`;
if (window.FPZoom) {
  FPZoom.set($("#trend"), () => LAST_D && {
    title: `Health trend · ${LAST_D.name}`, eyebrow: `${LAST_D.id} · LIVE HEALTH`, live: true,
    x: { label: "Time", values: LAST_D.history.map((p) => tlabel(p.t)) },
    y: { min: 0, max: 100, label: "score (0–100)" },
    bands: [{ from: 85, to: 100, color: "#15803D", label: "Healthy ≥ 85" }, { from: 60, to: 85, color: "#C27C00", label: "Watch 60–85" }, { from: 35, to: 60, color: "#E5590F", label: "Warning 35–60" }, { from: 0, to: 35, color: "#D7263D", label: "Critical < 35" }],
    series: [
      { name: "Health", color: "#0A0A0A", width: 2.6, values: LAST_D.history.map((p) => p.health), fmt: pct, fill: "rgba(201,242,74,.25)" },
      { name: "Vibration anomaly", color: COL.vibration, values: LAST_D.history.map((p) => p.vibration * 100), fmt: pct, opacity: .85 },
      { name: "Acoustic anomaly", color: COL.acoustic, values: LAST_D.history.map((p) => p.acoustic * 100), fmt: pct, opacity: .85 },
      { name: "Visual anomaly", color: COL.visual, values: LAST_D.history.map((p) => p.visual * 100), fmt: pct, opacity: .85 },
    ],
    note: "Health = 100 − fused anomaly score (smoothed). Signal lines are each detector's anomaly score scaled to 0–100; higher means less normal.",
  });
  FPZoom.set($("#wave"), () => LAST_D && {
    title: `Vibration waveform · ${LAST_D.name}`, eyebrow: `${LAST_D.id} · RAW SIGNAL`, live: true,
    x: { label: "Time (ms)", values: LAST_D.vibration_wave.map((_, i, a) => (i / a.length * 200).toFixed(1)) },
    y: { label: "acceleration (g)" },
    series: [{ name: "Acceleration", color: COL.vibration, unit: "g", values: LAST_D.vibration_wave, width: 1.3 }],
    note: "Latest 0.2 s of the accelerometer signal. Sharp spikes that repeat at a steady rate point to bearing impacts.",
  });
  FPZoom.set($("#vspec"), () => {
    if (!LAST_D) return null;
    const s = LAST_D.vibration_spectrum, n = s.length, hz = (i) => (i / (n - 1)) * 1000, sh = LAST_D.shaft_hz;
    const near = (f) => Math.round((f / 1000) * (n - 1));
    return { title: `Vibration spectrum · ${LAST_D.name}`, eyebrow: `${LAST_D.id} · FREQUENCY`, live: true,
      x: { label: "Frequency (Hz)", values: s.map((_, i) => hz(i).toFixed(0)) }, y: { label: "amplitude (g)" },
      marks: [{ i: near(sh), label: `1× ${sh} Hz` }, { i: near(2 * sh), label: "2×" }, { i: near(3.58 * sh), label: "BPFO" }],
      series: [{ name: "Amplitude", color: COL.vibration, unit: "g", values: s, fill: "rgba(107,107,102,.12)", width: 1.4 }],
      note: "Peaks at 1× shaft speed suggest imbalance, 2× misalignment, and BPFO (ball-pass outer race) a bearing fault. The 400–800 Hz bearing band is where early wear shows." };
  });
  FPZoom.set($("#aspec"), () => LAST_D && {
    title: `Acoustic spectrum · ${LAST_D.name}`, eyebrow: `${LAST_D.id} · SOUND`, live: true,
    x: { label: "Frequency (Hz)", values: LAST_D.acoustic_spectrum.map((_, i) => (i * 25 + 12.5).toFixed(0)) }, y: { label: "log power" },
    marks: [{ i: 80, label: "2 kHz · leak hiss above" }],
    series: [{ name: "Log power", color: COL.acoustic, values: LAST_D.acoustic_spectrum, fill: "rgba(94,138,0,.14)", width: 1.4 }],
    note: "160 bands of 25 Hz each. Broadband energy above 2 kHz is typical of an air or fluid leak.",
  });
}

// ------------------------------------------------------------------ work orders
function woButtons(w, compact = false) {
  const b = (a, label, cls = "", ic = "") => `<button class="btn sm ${cls}" data-wo="${w.id}" data-st="${a}">${ic ? icon(ic) : ""}${label}</button>`;
  if (w.status === "open") return b("in_progress", "Start", "primary", "play") + (compact ? "" : b("cancelled", "Cancel", "ghost"));
  if (w.status === "in_progress") return b("done", "Complete", "ok", "check") + (compact ? "" : b("open", "Pause", "ghost"));
  return compact ? "" : b("open", "Reopen", "ghost", "reset");
}
function bindWoButtons(root) {
  $$("[data-wo]", root).forEach((btn) => btn.onclick = () => {
    const w = S.wos.find((x) => x.id === Number(btn.dataset.wo)), st = btn.dataset.st;
    const msg = { in_progress: `${woId(w.id)} started`, done: w.kind === "corrective" ? `${woId(w.id)} completed · ${esc(w.machine)} repaired` : `${woId(w.id)} completed`, cancelled: `${woId(w.id)} cancelled`, open: `${woId(w.id)} reopened` }[st];
    act(() => post(`/api/workorders/${w.id}/status`, { status: st }), msg);
  });
}
function renderBoard() {
  const f = { m: $("#woMachine").value, p: $("#woPrio").value, a: $("#woAssignee").value };
  const live = (w) => !["done", "cancelled"].includes(w.status);
  const list = S.wos.filter((w) => (!f.m || w.machine_id === f.m) && (!f.p || w.priority === f.p) && (!f.a || w.assignee === f.a));
  const all = S.wos;
  const tiles = [
    { l: "Open", v: all.filter((w) => w.status === "open").length, a: "#F59E0B", s: "waiting to start" },
    { l: "In progress", v: all.filter((w) => w.status === "in_progress").length, a: "#0A0A0A", s: "being worked on" },
    { l: "Urgent (P1)", v: all.filter((w) => w.priority === "P1" && live(w)).length, a: "#F43F5E", s: "open or in progress" },
    { l: "Overdue", v: all.filter((w) => w.due && w.due < today() && live(w)).length, a: "#F97316", s: "past due date" },
    { l: "Completed", v: all.filter((w) => w.status === "done").length, a: "#22C55E", s: "since server start" },
    { l: "Technicians", v: S.team.length, a: "#5E8A00", s: "demo roster" },
  ];
  $("#woKpis").innerHTML = tiles.map((t) => `<div class="tile" style="--accent:${t.a}"><div><div class="l">${t.l}</div><div class="v" style="color:${t.a}">${t.v}</div><div class="s">${t.s}</div></div></div>`).join("");
  const cols = [["open", "Open", "#C27C00"], ["in_progress", "In progress", "#0A0A0A"], ["done", "Done / cancelled", "#15803D"]];
  $("#board").innerHTML = cols.map(([st, label, k]) => {
    const items = list.filter((w) => (st === "done" ? !live(w) : w.status === st));
    return `<div class="col hud" style="--k:${k}"><header><b>${label}</b><span class="count">${items.length}</span></header><div class="stack">${items.length ? items.map((w) => `
      <article class="wo ${w.priority} ${w.due && w.due < today() && live(w) ? "overdue" : ""}">
        <div class="r1"><span class="id">${woId(w.id)}</span><span style="display:flex;gap:6px;align-items:center"><span class="wst ${w.status}">${w.status.replace("_", " ")}</span><span class="prio ${w.priority}">${w.priority}</span></span></div>
        <h3>${esc(w.title)}</h3>
        <div class="meta"><span>Machine <b>${esc(w.machine)}</b></span><span>Type <b>${w.kind}</b></span><span>Assignee <b>${esc(w.assignee || "Unassigned")}</b></span>${w.due ? `<span class="due">Due <b>${w.due}</b></span>` : ""}${w.alert_id ? `<span>From alert <b>#${w.alert_id}</b></span>` : ""}</div>
        ${w.notes ? `<div class="notes">${esc(w.notes)}</div>` : ""}
        <div class="act">${woButtons(w)}${live(w) ? `<select data-assign="${w.id}" aria-label="Reassign ${woId(w.id)}"><option value="">Reassign…</option>${S.team.map((t) => `<option ${t.name === w.assignee ? "disabled" : ""}>${esc(t.name)}</option>`).join("")}</select>` : ""}</div>
      </article>`).join("") : `<div class="empty">${st === "open" ? "<b>No open work orders</b>Create one from an alert or a machine." : "Nothing here yet."}</div>`}</div></div>`;
  }).join("");
  bindWoButtons($("#board"));
  $$("#board [data-assign]").forEach((s) => s.onchange = () => {
    const w = S.wos.find((x) => x.id === Number(s.dataset.assign));
    if (s.value) act(() => post(`/api/workorders/${w.id}/assign`, { assignee: s.value }), `${woId(w.id)} assigned to ${esc(s.value)}`);
  });
}
["#woMachine", "#woPrio", "#woAssignee"].forEach((id) => { $(id).onchange = renderBoard; });
$("#woNew").onclick = () => openWo({ machine_id: $("#woMachine").value || S.selected });

// ---- modal
let lastFocus = null;
function openWo(pre = {}) {
  lastFocus = document.activeElement;
  $("#fTitle").value = pre.title || "";
  $("#fMachine").value = pre.machine_id || S.selected;
  $("#fKind").value = pre.kind || "corrective";
  $$("#fPrio button").forEach((b) => b.classList.toggle("on", b.dataset.v === (pre.priority || "P2")));
  $("#fAssignee").value = pre.assignee || "";
  $("#fDue").value = pre.due || "";
  $("#fNotes").value = pre.notes || "";
  $("#fAlert").value = pre.alert_id || "";
  $("#woEyebrow").textContent = pre.alert_id ? `FROM ALERT #${pre.alert_id}` : pre.kind === "preventive" ? "SCHEDULE MAINTENANCE" : "NEW WORK ORDER";
  $("#woErr").hidden = true;
  $("#woModal").hidden = false;
  setTimeout(() => $("#fTitle").focus(), 30);
}
function closeWo() { $("#woModal").hidden = true; if (lastFocus) lastFocus.focus(); }
$$("#fPrio button").forEach((b) => b.onclick = () => $$("#fPrio button").forEach((x) => x.classList.toggle("on", x === b)));
$("#woClose").onclick = closeWo; $("#woCancel").onclick = closeWo;
$("#woModal").onclick = (e) => { if (e.target.id === "woModal") closeWo(); };
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#woModal").hidden) closeWo(); });
$("#woForm").onsubmit = async (e) => {
  e.preventDefault();
  const body = { machine_id: $("#fMachine").value, title: $("#fTitle").value.trim(), kind: $("#fKind").value,
    priority: $("#fPrio .on").dataset.v, assignee: $("#fAssignee").value || null, due: $("#fDue").value || null,
    notes: $("#fNotes").value.trim(), alert_id: $("#fAlert").value ? Number($("#fAlert").value) : null };
  if (!body.title) { $("#woErr").textContent = "Give the work order a title."; $("#woErr").hidden = false; $("#fTitle").focus(); return; }
  $("#woSubmit").disabled = true;
  try {
    const r = await post("/api/workorders", body);
    closeWo(); toast(`${woId(r.id)} created${body.assignee ? ` · assigned to ${esc(body.assignee)}` : ""}`, "ok");
    await refresh();
  } catch (err) { $("#woErr").textContent = err.message; $("#woErr").hidden = false; }
  finally { $("#woSubmit").disabled = false; }
};

// ------------------------------------------------------------------ model view
async function renderEval() {
  let r;
  try { r = await api("/api/evaluation"); } catch { return; }
  if (!r.test_results) { $("#evalNote").textContent = "Run train.py first."; return; }
  const rows = Object.entries(r.test_results);
  const best = rows.reduce((a, b) => (b[1].pr_auc > a[1].pr_auc ? b : a))[0];
  $("#evalNote").textContent = `Test set: ${r.sizes.test.normal} normal + ${r.sizes.test.fault} faulty windows · chosen fusion: ${r.chosen_fusion}`;
  $("#evalTable").innerHTML = `<thead><tr><th>Detector</th><th class="num">PR-AUC</th><th class="num">ROC-AUC</th><th class="num">Recall</th><th class="num">False alarms</th></tr></thead><tbody>` +
    rows.map(([k, v]) => `<tr class="${k === best ? "best" : ""}"><td>${k}</td><td class="num">${v.pr_auc.toFixed(3)}</td><td class="num">${v.roc_auc.toFixed(3)}</td><td class="num">${(v.recall * 100).toFixed(1)}%</td><td class="num">${(v.false_alarm_rate * 100).toFixed(2)}%</td></tr>`).join("") + "</tbody>";
  $("#faultTable").innerHTML = `<thead><tr><th>Fault</th><th class="num">Vib.</th><th class="num">Acou.</th><th class="num">Visual</th><th class="num">Fused</th></tr></thead><tbody>` +
    Object.entries(r.test_recall_by_fault).map(([f, v]) => `<tr><td>${f}</td>${["vibration", "acoustic", "visual", "fused"].map((k) => `<td class="num" style="${k === "fused" ? "color:#0A0A0A;font-weight:700" : v[k] < 0.5 ? "color:#4B5A75" : ""}">${Math.round(v[k] * 100)}%</td>`).join("")}</tr>`).join("") + "</tbody>";
  const W = 760, H = 210, bw = W / rows.length;
  $("#evalBars").innerHTML = `<defs><linearGradient id="eb" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#C9F24A"/><stop offset="1" stop-color="#F9DC4A"/></linearGradient></defs>` + rows.map(([k, v], i) => {
    const h = v.pr_auc * (H - 50), c = k === best ? "url(#eb)" : k.startsWith("fusion") ? "#0A0A0A" : "#D6D6D0";
    return `<rect x="${i * bw + 16}" y="${H - 28 - h}" width="${bw - 32}" height="${h}" rx="0" fill="${c}"/><text x="${i * bw + bw / 2}" y="${H - 34 - h}" fill="#0A0A0A" font-size="13" font-family="JB Mono, monospace" text-anchor="middle">${v.pr_auc.toFixed(2)}</text><text x="${i * bw + bw / 2}" y="${H - 10}" fill="#B6C2D6" font-size="12" text-anchor="middle">${k}</text>`;
  }).join("");
  if (window.FPZoom) FPZoom.set($("#evalBars"), () => ({
    title: "Detector comparison on the held-out test set", eyebrow: "MODEL VALIDATION",
    x: { label: "Detector", values: rows.map(([k]) => k) }, y: { min: 0, max: 100, label: "percent" },
    series: [
      { name: "PR-AUC", type: "bar", color: (i) => (rows[i][0] === best ? "#C9F24A" : "#0A0A0A"), legend: "#0A0A0A", values: rows.map(([, v]) => v.pr_auc * 100), fmt: (v) => (v / 100).toFixed(3) },
      { name: "ROC-AUC", type: "bar", color: "#8DBF1F", values: rows.map(([, v]) => v.roc_auc * 100), fmt: (v) => (v / 100).toFixed(3) },
      { name: "Recall", type: "bar", color: "#BDBDB6", values: rows.map(([, v]) => v.recall * 100), fmt: (v) => v.toFixed(1) + "%" },
      { name: "False alarms", type: "bar", color: "#D7263D", values: rows.map(([, v]) => v.false_alarm_rate * 100), fmt: (v) => v.toFixed(2) + "%" },
    ],
    note: `Best detector (lime): ${best}. PR-AUC and ROC-AUC shown ×100 on the axis; exact values in the table.`,
  }));
  renderCwru();
  $("#evalFoot").textContent = `Data: ${r.data}. Fault severity ${r.fault_severity_range.join("–")}. Detectors trained on normal data only; fusion rule picked on validation PR-AUC; the test set was never used for training or tuning.`;
}

async function renderCwru() {
  let r;
  try { r = await api("/api/evaluation/cwru"); } catch { return; }
  if (!r.approaches) { $("#cwruNote").textContent = "Not run yet: python validation/download_cwru.py, then python validation/cwru_eval.py"; return; }
  const A = r.approaches, pct = (v, d = 1) => `${(v * 100).toFixed(d)}%`;
  const names = { A1_app_model_as_shipped: "Simulation-trained model, unchanged", A2_app_features_retrained: "App features, retrained on real normal data", B_adapted_features: "Adapted bearing features (best)" };
  $("#cwruNote").textContent = "12 kHz drive-end accelerometer · seeded inner-race, ball and outer-race faults";
  $("#cwruTable").innerHTML = `<thead><tr><th>Approach</th><th class="num">Faults caught</th><th class="num">False alarms</th><th class="num">Test windows</th></tr></thead><tbody>` +
    Object.entries(A).map(([k, v]) => `<tr class="${k.startsWith("B_") ? "best" : ""}"><td>${names[k] || k}</td><td class="num">${pct(v.recall_all_faults)}</td><td class="num" style="${v.false_alarm_rate > 0.05 ? "color:#F97316" : ""}">${pct(v.false_alarm_rate)}</td><td class="num">${v.test_windows.normal} + ${v.test_windows.fault}</td></tr>`).join("") + "</tbody>";
  $("#cwruLoad").innerHTML = `<thead><tr><th>Held-out load</th><th class="num">False alarms</th><th class="num">Faults caught</th></tr></thead><tbody>` +
    Object.entries(r.robustness.leave_one_load_out).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num" style="${v.false_alarm_rate_on_unseen_load > 0.05 ? "color:#F97316" : ""}">${pct(v.false_alarm_rate_on_unseen_load)}</td><td class="num">${pct(v.faults_caught, 0)}</td></tr>`).join("") + "</tbody>";
  $("#cwruLessons").innerHTML = `<div class="ct" style="margin-top:14px">What real data taught us</div><ul class="lessons">
    <li><b>Retrain on each machine.</b> The simulation-trained model flagged every real window, normal ones included.</li>
    <li><b>Cover every operating load.</b> Normal data from an unseen load (0 hp) raised ${pct(r.robustness.leave_one_load_out["0 hp (file 97)"].false_alarm_rate_on_unseen_load, 0)} false alarms.</li>
    <li><b>This dataset is easy.</b> Vibration level (RMS) alone separates these seeded faults, so 100% caught is not proof for faults that develop slowly in service.</li></ul>`;
}

// ------------------------------------------------------------------ refresh loop
async function refresh() {
  try {
    const [ms, alerts, wos] = await Promise.all([api("/api/machines"), api("/api/alerts?limit=40"), api("/api/workorders")]);
    S.machines = ms; S.alerts = alerts; S.wos = wos;
    renderKpis();
    if (S.view === "plant") { renderMachines(); renderAlerts(); S.twin?.update(ms); await renderDetail(); }
    if (S.view === "wo" && !document.activeElement?.matches?.("#board select")) renderBoard();
    $("#modelState").textContent = `Model online · fusion ${S.health?.model?.fusion || "–"}`;
  } catch {
    $("#modelState").textContent = "API offline";
  }
}
let tick = 0;
async function loop() {
  await refresh();
  if (S.view === "plant" && tick % 2 === 0) renderActivity();
  if (tick % 3 === 0) { try { S.health = await api("/api/health"); $("#latency").textContent = `${S.health.latency_ms_per_machine} ms/machine`; } catch { /* offline */ } }
  tick++;
  setTimeout(loop, 1000);
}

$("#logoutBtn").onclick = async () => { try { await post("/api/auth/logout"); } finally { location.replace("/login"); } };
(async () => {
  try {
    const u = await api("/api/auth/me"); S.user = u;
    document.body.dataset.role = u.role;
    $("#uAv").textContent = u.name.split(/[\s.]+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
    $("#uName").textContent = u.name; $("#uRole").textContent = u.role_label; $("#userBox").title = `Signed in as ${u.username}`;
  } catch { return; }
  try {
    const [h, team, ms] = await Promise.all([api("/api/health"), api("/api/team"), api("/api/machines")]);
    S.health = h; S.team = team;
    $("#faultSel").innerHTML = h.faults.map((f) => `<option value="${f}">${f}</option>`).join("");
    $("#fAssignee").innerHTML = `<option value="">Unassigned</option>` + team.map((t) => `<option value="${esc(t.name)}">${esc(t.name)} · ${esc(t.role)} (shift ${t.shift})</option>`).join("");
    $("#woAssignee").innerHTML = `<option value="">Anyone</option>` + team.map((t) => `<option>${esc(t.name)}</option>`).join("");
    const opts = ms.map((m) => `<option value="${m.id}">${m.id} · ${esc(m.name)}</option>`).join("");
    $("#fMachine").innerHTML = opts; $("#woMachine").innerHTML = `<option value="">All machines</option>` + opts;
  } catch { /* loop retries */ }
  const v0 = qs.get("view");
  setView(["plant", "wo", "stats", "model"].includes(v0) ? v0 : "plant", false);
  try {
    const { mountTwin } = await import("/static/plantTwin.js");
    S.twin = mountTwin($("#twin"), { onSelect: select });
    S.twin.select(S.selected);
  } catch (e) { $("#twin").innerHTML = `<div class="m3d-fallback">3D plant view failed to load: ${esc(e.message)}</div>`; }
  loop();
})();
