// Factory Statistics view. Data: /api/stats, /api/stats/records, /api/stats/meta (see fp/production.py).
import { mountMachine } from "/static/machine3d.js";

const C = { cyan: "#0A0A0A", teal: "#5E8A00", tgt: "#8DBF1F", good: "#15803D", bad: "#D7263D", warn: "#C27C00",
  orange: "#E5590F", violet: "#5E8A00", muted: "#8A8A84", grid: "#E4E4E0", slate: "#BDBDB6" };
const SHIFT_COL = { A: "#0A0A0A", B: "#8DBF1F", C: "#BDBDB6" };
const STATUSES = ["Running", "Idle", "Maintenance", "Breakdown", "Offline"];
const KPI_LABEL = { total_production: "Total production", target_achievement: "Target achievement", oee: "OEE",
  efficiency: "Production efficiency", utilization: "Machine utilization", defect_rate: "Defect rate",
  downtime_h: "Downtime", active_machines: "Active machines" };
const KPI_HINT = { oee: "Availability × performance × quality", efficiency: "Actual vs ideal rate during run time",
  utilization: "Run time ÷ scheduled time", target_achievement: "Actual ÷ target output" };

const root = document.getElementById("statsView");
const tip = document.getElementById("tip");
const S = {
  meta: null, data: null, loading: false, error: null, updated: null, seq: 0,
  f: { preset: "30", start: "", end: "", line: "", shift: "", grain: "day" },
  t: { q: "", status: "", machine: "", sort: "date", order: "desc", page: 1, size: 25, data: null, loading: false, error: null },
};
let drawer = null, refreshTimer = null, booted = false;

// ---------------------------------------------------------------- utils
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const n = (v, d = 0) => (v == null || Number.isNaN(v) ? "–" : Number(v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const compact = (v) => (v == null ? "–" : Math.abs(v) >= 1e5 ? (v / 1e3).toFixed(0) + "k" : Math.abs(v) >= 1e4 ? (v / 1e3).toFixed(1) + "k" : n(v));
const addDays = (iso, k) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function bucketLabel(b, grain, long = false) {
  const d = new Date(b + "T00:00:00");
  if (grain === "month") return `${MON[d.getMonth()]}${long ? " " + d.getFullYear() : ""}`;
  const s = `${MON[d.getMonth()]} ${d.getDate()}`;
  return grain === "week" ? (long ? `Week of ${s}` : s) : s;
}
async function api(path, params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v != null));
  const r = await fetch(`${path}?${qs}`);
  if (r.status === 401) { location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`); throw new Error("Please sign in"); }
  if (!r.ok) { let m = `${r.status}`; try { m = (await r.json()).detail || m; } catch { /* keep */ } throw new Error(m); }
  return r.json();
}
const qp = () => ({ start: S.f.start, end: S.f.end, line: S.f.line, shift: S.f.shift });

// ---------------------------------------------------------------- tooltip
document.addEventListener("mousemove", (e) => {
  const t = e.target.closest && e.target.closest("[data-tip]");
  if (!t) { tip.hidden = true; return; }
  tip.innerHTML = t.getAttribute("data-tip");
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + 14, y = e.clientY + 14;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (y + h > innerHeight - 8) y = e.clientY - h - 14;
  tip.style.left = x + "px"; tip.style.top = y + "px";
});
document.addEventListener("scroll", () => { tip.hidden = true; }, true);

// ---------------------------------------------------------------- charts (SVG, sized to container)
function niceMax(v) { if (!v || v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; }
const tipRow = (col, name, val, line = false) => `<div class="r"><span><i style="background:${col};${line ? "height:2px;vertical-align:3px" : ""}"></i>${esc(name)}</span><b>${val}</b></div>`;

/** Bars (grouped or stacked) + lines over buckets. rows: [{label, long, ...}] */
function combo(el, rows, o) {
  const W = Math.max(280, el.clientWidth), H = o.height || 240;
  const L = 46, R = 10, T = 12, B = 26, iw = W - L - R, ih = H - T - B;
  if (!rows.length) { el.innerHTML = `<div class="emptybox"><b>No data</b>No records in this range.</div>`; return; }
  const bars = o.bars || [], lines = o.lines || [];
  const barTotals = rows.map((r) => o.stack ? bars.reduce((s, b) => s + (r[b.key] || 0), 0) : Math.max(0, ...bars.map((b) => r[b.key] || 0)));
  const lineMax = Math.max(0, ...rows.flatMap((r) => lines.map((l) => r[l.key] || 0)));
  const yMin = o.yMin ?? 0;
  const yMax = o.yMax ?? niceMax(Math.max(...barTotals, lineMax) * 1.08);
  const y = (v) => T + ih - ((v - yMin) / (yMax - yMin)) * ih;
  const step = iw / rows.length, bw = Math.max(2, Math.min(34, step * 0.66));
  const fmt = o.fmt || compact;
  let g = "";
  for (let i = 0; i <= 4; i++) {
    const v = yMin + ((yMax - yMin) * i) / 4;
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.grid}" ${i ? 'stroke-dasharray="2 4"' : ""}/>`;
    g += `<text x="${L - 6}" y="${y(v) + 4}" fill="${C.muted}" font-size="10" text-anchor="end">${fmt(v)}</text>`;
  }
  if (o.yLabel) g += `<text x="10" y="${T + ih / 2}" fill="${C.muted}" font-size="10" text-anchor="middle" transform="rotate(-90 10 ${T + ih / 2})">${esc(o.yLabel)}</text>`;
  const every = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(iw / 64))));
  rows.forEach((r, i) => {
    const cx = L + step * i + step / 2;
    if (i % every === 0) g += `<text x="${cx}" y="${H - 8}" fill="${C.muted}" font-size="10" text-anchor="middle">${esc(r.label)}</text>`;
    if (o.stack) {
      let acc = 0;
      bars.forEach((b) => { const v = r[b.key] || 0; if (v > 0) g += `<rect x="${cx - bw / 2}" y="${y(acc + v)}" width="${bw}" height="${Math.max(0, y(acc) - y(acc + v))}" fill="${b.color}" rx="1.5"/>`; acc += v; });
    } else {
      const sub = bw / bars.length;
      bars.forEach((b, k) => { const v = r[b.key] || 0; g += `<rect x="${cx - bw / 2 + k * sub}" y="${y(v)}" width="${Math.max(1, sub - 1)}" height="${Math.max(0, y(yMin) - y(v))}" fill="${typeof b.color === "function" ? b.color(r) : b.color}" rx="2"/>`; });
    }
  });
  lines.forEach((l) => {
    const pts = rows.map((r, i) => (r[l.key] == null ? null : [L + step * i + step / 2, y(r[l.key])])).filter(Boolean);
    if (!pts.length) return;
    g += `<path d="${pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1)).join("")}" fill="none" stroke="${l.color}" stroke-width="${l.width || 2}" ${l.dash ? `stroke-dasharray="${l.dash}"` : ""} stroke-linejoin="round"/>`;
    if (rows.length <= 40) pts.forEach((p) => { g += `<circle cx="${p[0]}" cy="${p[1]}" r="2.4" fill="${l.color}"/>`; });
  });
  if (o.ref != null) g += `<line x1="${L}" x2="${W - R}" y1="${y(o.ref)}" y2="${y(o.ref)}" stroke="${C.warn}" stroke-dasharray="5 4"/><text x="${W - R}" y="${y(o.ref) - 4}" fill="${C.warn}" font-size="10" text-anchor="end">${esc(o.refLabel || "")}</text>`;
  // hover targets
  rows.forEach((r, i) => {
    const x = L + step * i;
    const body = [...bars.map((b) => tipRow(typeof b.color === "function" ? C.cyan : b.color, b.label, (b.tfmt || fmt)(r[b.key]))),
      ...lines.map((l) => tipRow(l.color, l.label, r[l.key] == null ? "–" : (l.tfmt || fmt)(r[l.key]), true)),
      ...(o.extraTip ? [o.extraTip(r)] : [])].join("");
    g += `<rect class="hov" x="${x}" y="${T}" width="${step}" height="${ih}" fill="transparent" data-tip="${esc(`<b>${esc(r.long || r.label)}</b>${body}`)}"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(o.aria || "chart")}">${g}</svg>`;
  if (window.FPZoom) FPZoom.set(el, () => ({
    kind: "bar", stack: !!o.stack, title: o.zoomTitle, y: { label: o.yLabel, min: o.yMin },
    x: { label: o.xLabel || "Period", values: rows.map((r) => r.long || r.label) },
    series: [
      ...bars.map((b) => ({ name: b.label, type: "bar", color: typeof b.color === "function" ? (i) => b.color(rows[i]) : b.color, legend: C.cyan, values: rows.map((r) => r[b.key] ?? null), fmt: b.tfmt || fmt })),
      ...lines.map((l) => ({ name: l.label, color: l.color, dash: l.dash, width: (l.width || 2) + 0.4, values: rows.map((r) => r[l.key] ?? null), fmt: l.tfmt || fmt })),
    ],
    note: o.ref != null ? `Dashed line: ${o.refLabel || "reference"} (${fmt(o.ref)}).` : "",
  }));
}

/** Horizontal bars. items: [{label, sub, segs:[{v, color, name}], note}] */
function hbars(el, items, o = {}) {
  if (!items.length) { el.innerHTML = `<div class="emptybox"><b>No data</b></div>`; return; }
  const W = Math.max(240, el.clientWidth), rowH = o.rowH || 26, lw = o.labelW || 118, vw = o.valueW || 64;
  const H = items.length * rowH + 4, iw = W - lw - vw - 8;
  const max = o.max || niceMax(Math.max(...items.map((it) => it.segs.reduce((s, x) => s + (x.v || 0), 0))));
  const fmt = o.fmt || compact;
  let g = "";
  items.forEach((it, i) => {
    const yy = i * rowH + 2, total = it.segs.reduce((s, x) => s + (x.v || 0), 0);
    g += `<text x="0" y="${yy + rowH / 2 + 4}" fill="${it.hl ? "#0A0A0A" : "#555550"}" font-size="12" ${it.hl ? 'font-weight="700"' : ""}>${esc(it.label.length > 17 ? it.label.slice(0, 16) + "…" : it.label)}</text>`;
    g += `<rect x="${lw}" y="${yy + 6}" width="${iw}" height="${rowH - 12}" fill="#F1F1EE" rx="0"/>`;
    let acc = 0;
    it.segs.forEach((s) => { const w = (Math.max(0, s.v || 0) / max) * iw; g += `<rect x="${lw + acc}" y="${yy + 6}" width="${w}" height="${rowH - 12}" fill="${s.color}" rx="0"/>`; acc += w; });
    if (o.marker != null) { const mx = lw + (o.marker / max) * iw; g += `<line x1="${mx}" x2="${mx}" y1="${yy + 3}" y2="${yy + rowH - 3}" stroke="${C.tgt}" stroke-width="1.5"/>`; }
    g += `<text x="${W}" y="${yy + rowH / 2 + 4}" fill="#0A0A0A" font-size="12" text-anchor="end" font-weight="600">${(o.vfmt || fmt)(total, it)}</text>`;
    const body = it.segs.map((s) => tipRow(s.color, s.name, fmt(s.v))).join("") + (it.note ? `<div style="margin-top:4px">${it.note}</div>` : "");
    g += `<rect x="0" y="${yy}" width="${W}" height="${rowH}" fill="transparent" data-tip="${esc(`<b>${esc(it.label)}</b>${body}`)}" ${it.click ? `data-click="${esc(it.click)}" style="cursor:pointer"` : ""}/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img">${g}</svg>`;
  if (window.FPZoom) FPZoom.set(el, () => {
    const names = [...new Set(items.flatMap((it) => it.segs.map((x) => x.name)))];
    return { kind: "hbar", title: o.zoomTitle, x: { label: o.xLabel || "Item", values: items.map((it) => it.label) },
      series: names.map((nm) => ({ name: nm, color: (i) => (items[i].segs.find((x) => x.name === nm) || {}).color || C.slate,
        legend: (items.flatMap((it) => it.segs).find((x) => x.name === nm) || {}).color, values: items.map((it) => { const sg = it.segs.find((x) => x.name === nm); return sg ? sg.v : null; }), fmt })),
      note: o.marker != null ? `Target marker at ${fmt(o.marker)}.` : "" };
  });
  el.querySelectorAll("[data-click]").forEach((r) => r.addEventListener("click", () => openDrawer(r.dataset.click)));
}

function spark(vals, color) {
  const v = vals.filter((x) => x != null);
  if (v.length < 2) return "";
  const lo = Math.min(...v), hi = Math.max(...v), w = 96, h = 34, p = 3;
  const pts = v.map((x, i) => `${(i / (v.length - 1)) * w},${h - p - ((x - lo) / (hi - lo || 1)) * (h - 2 * p)}`);
  return `<svg class="ks" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="0,${h} ${pts.join(" ")} ${w},${h}" fill="${color}" opacity=".12" stroke="none"/><polyline points="${pts.join(" ")}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}

// ---------------------------------------------------------------- shell
function shell() {
  const m = S.meta;
  root.innerHTML = `
  <div class="sv-head">
    <div><h1>Factory statistics</h1><p>Production, machine performance, quality and downtime across lines and shifts. Machine status is live from the health monitor.</p></div>
    <div class="sv-meta"><span class="srcbadge" title="No MES connected in this prototype. Records are generated by fp/production.py.">SIMULATED PRODUCTION DATA</span><span id="svUpdated">–</span></div>
  </div>
  <div class="sv-meta-bar"><span class="muted small">Production, machine performance, quality and downtime across lines and shifts. Machine status is live from the health monitor.</span><span class="sv-meta"><span class="srcbadge" title="No MES connected in this prototype. Records are generated by fp/production.py.">SIMULATED PRODUCTION DATA</span><span id="svUpdated2" class="mono">–</span></span></div>
  <div class="filters">
    <label class="fld"><span>Range</span><div class="seg" id="fPreset">${[["7", "7D"], ["30", "30D"], ["90", "90D"], ["custom", "Custom"]].map(([v, l]) => `<button data-v="${v}">${l}</button>`).join("")}</div></label>
    <label class="fld"><span>From</span><input type="date" id="fStart" min="${m.min_date}" max="${m.max_date}"></label>
    <label class="fld"><span>To</span><input type="date" id="fEnd" min="${m.min_date}" max="${m.max_date}"></label>
    <label class="fld"><span>Production line</span><select id="fLine"><option value="">All lines</option>${m.lines.map((l) => `<option>${esc(l)}</option>`).join("")}</select></label>
    <label class="fld"><span>Shift</span><select id="fShift"><option value="">All shifts</option>${m.shifts.map((s) => `<option value="${s.id}">Shift ${s.id} · ${s.hours}</option>`).join("")}</select></label>
    <label class="fld"><span>Group by</span><div class="seg" id="fGrain">${[["day", "Day"], ["week", "Week"], ["month", "Month"]].map(([v, l]) => `<button data-v="${v}">${l}</button>`).join("")}</div></label>
    <div class="spacer"></div>
    <button class="btn ghost" id="fReset">Reset</button>
    <button class="btn primary" id="fRefresh"><svg class="ic" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5"/></svg>Refresh</button>
  </div>
  <div id="svError"></div>
  <section class="kgrid" id="svKpis"></section>

  <section class="sec"><header><h2>Production analytics</h2><span class="muted" id="prodNote"></span></header>
    <div class="g g-21">
      <div class="box"><div class="ct">Output vs target <span class="leg"><span><i style="background:${C.cyan}"></i>Actual</span><span><i class="ln" style="background:${C.tgt}"></i>Target</span><span><i style="background:${C.warn}"></i>Below 90% of target</span></span></div><div class="cbox" id="cOutput"></div></div>
      <div class="g">
        <div class="box"><div class="ct">Output by shift <span class="leg">bar = actual · tick = target</span></div><div class="cbox" id="cShift"></div></div>
        <div class="box"><div class="ct">Output by product</div><div class="cbox" id="cProduct"></div></div>
      </div>
    </div>
    <div class="box" style="margin-top:12px"><div class="ct">Shift contribution over time <span class="leg">${Object.entries(SHIFT_COL).map(([k, c]) => `<span><i style="background:${c}"></i>Shift ${k}</span>`).join("")}</span></div><div class="cbox" id="cShiftTrend"></div></div>
  </section>

  <section class="sec"><header><h2>Machine performance</h2><span class="muted">Click a machine for its drill-down · status is live</span></header>
    <div class="statusbar" id="mStatus"></div>
    <div class="g g-21">
      <div class="tablewrap" style="max-height:none"><table class="tbl" id="mTable"></table></div>
      <div class="box"><div class="ct">Utilization by machine <span class="leg">run time ÷ scheduled time</span></div><div class="cbox" id="cUtil"></div><div id="mAttn"></div></div>
    </div>
  </section>

  <section class="sec"><header><h2>Quality analytics</h2><span class="muted">Every produced unit is inspected (100% inspection assumed)</span></header>
    <div class="mini" id="qMini"></div>
    <div class="g g-111">
      <div class="box"><div class="ct">Defect rate trend <span class="leg"><span><i class="ln" style="background:${C.orange}"></i>Defect %</span><span><i class="ln" style="background:${C.warn}"></i>2.5% limit</span></span></div><div class="cbox" id="cDefTrend"></div></div>
      <div class="box"><div class="ct">Defect categories (Pareto)</div><div class="cbox" id="cDefCat"></div></div>
      <div class="box"><div class="ct">Defect rate by shift</div><div class="cbox" id="cDefShift"></div><div id="qCallout"></div></div>
    </div>
  </section>

  <section class="sec"><header><h2>Downtime analytics</h2><span class="muted">Planned = maintenance, changeover, cleaning · Unplanned = failures and stoppages</span></header>
    <div class="mini c3" id="dMini"></div>
    <div class="g g-111">
      <div class="box"><div class="ct">Downtime trend (h) <span class="leg"><span><i style="background:${C.slate}"></i>Planned</span><span><i style="background:${C.bad}"></i>Unplanned</span></span></div><div class="cbox" id="cDownTrend"></div></div>
      <div class="box"><div class="ct">Downtime by machine (h)</div><div class="cbox" id="cDownMachine"></div></div>
      <div class="box"><div class="ct">Downtime reasons (h)</div><div class="cbox" id="cDownReason"></div><div id="dCallout"></div></div>
    </div>
  </section>

  <section class="sec"><header><h2>Production summary</h2><span class="muted">One row per machine per shift</span></header>
    <div class="tbar">
      <input type="search" id="tQ" placeholder="Search machine, line, product, date…" aria-label="Search records">
      <select id="tStatus" aria-label="Status filter"><option value="">All statuses</option>${m.statuses.map((s) => `<option>${s}</option>`).join("")}</select>
      <select id="tMachine" aria-label="Machine filter"><option value="">All machines</option>${m.machines.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select>
      <select id="tSize" aria-label="Rows per page">${[10, 25, 50, 100].map((v) => `<option value="${v}" ${v === 25 ? "selected" : ""}>${v} / page</option>`).join("")}</select>
      <div class="spacer" style="flex:1"></div>
      <a class="btn ghost" id="tExport" download>Export CSV</a>
    </div>
    <div class="tablewrap"><table class="tbl" id="rTable"></table></div>
    <div class="tfoot"><span id="tInfo"></span><div class="pager"><button class="btn ghost sm" id="tPrev">Previous</button><span id="tPage"></span><button class="btn ghost sm" id="tNext">Next</button></div></div>
  </section>`;
  bind();
  syncControls();
}

function syncControls() {
  root.querySelectorAll("#fPreset button").forEach((b) => b.classList.toggle("on", b.dataset.v === S.f.preset));
  root.querySelectorAll("#fGrain button").forEach((b) => b.classList.toggle("on", b.dataset.v === S.f.grain));
  root.querySelector("#fStart").value = S.f.start;
  root.querySelector("#fEnd").value = S.f.end;
  root.querySelector("#fLine").value = S.f.line;
  root.querySelector("#fShift").value = S.f.shift;
}

function setPreset(p) {
  S.f.preset = p;
  if (p !== "custom") { S.f.end = S.meta.max_date; S.f.start = addDays(S.meta.max_date, -(Number(p) - 1)); }
  if (p === "90" && S.f.grain === "day") S.f.grain = "week";
}

function bind() {
  const $ = (s) => root.querySelector(s);
  root.querySelectorAll("#fPreset button").forEach((b) => b.onclick = () => { setPreset(b.dataset.v); syncControls(); reload(); });
  root.querySelectorAll("#fGrain button").forEach((b) => b.onclick = () => { S.f.grain = b.dataset.v; syncControls(); reload(); });
  const dateChange = () => {
    const s = $("#fStart").value, e = $("#fEnd").value;
    if (!s || !e) return;
    if (s > e) { showError("Start date must be on or before the end date."); return; }
    S.f.start = s; S.f.end = e; S.f.preset = "custom"; syncControls(); reload();
  };
  $("#fStart").onchange = dateChange; $("#fEnd").onchange = dateChange;
  $("#fLine").onchange = (e) => { S.f.line = e.target.value; reload(); };
  $("#fShift").onchange = (e) => { S.f.shift = e.target.value; reload(); };
  $("#fRefresh").onclick = () => reload();
  $("#fReset").onclick = () => { S.f = { preset: "30", start: "", end: "", line: "", shift: "", grain: "day" }; setPreset("30"); syncControls(); reload(); };
  let deb;
  $("#tQ").oninput = (e) => { clearTimeout(deb); deb = setTimeout(() => { S.t.q = e.target.value.trim(); S.t.page = 1; loadTable(); }, 250); };
  $("#tStatus").onchange = (e) => { S.t.status = e.target.value; S.t.page = 1; loadTable(); };
  $("#tMachine").onchange = (e) => { S.t.machine = e.target.value; S.t.page = 1; loadTable(); };
  $("#tSize").onchange = (e) => { S.t.size = Number(e.target.value); S.t.page = 1; loadTable(); };
  $("#tPrev").onclick = () => { if (S.t.page > 1) { S.t.page--; loadTable(); } };
  $("#tNext").onclick = () => { if (S.t.data && S.t.page < S.t.data.pages) { S.t.page++; loadTable(); } };
  let rz;
  window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (!root.hidden && S.data) render(); }, 150); });
}

// ---------------------------------------------------------------- loading
function skeletons() {
  root.querySelector("#svKpis").innerHTML = Array.from({ length: 8 }, () => `<div class="k"><div class="skel" style="height:86px;grid-column:1/-1"></div></div>`).join("");
  ["#cOutput", "#cShiftTrend", "#cDefTrend", "#cDownTrend"].forEach((id) => { root.querySelector(id).innerHTML = `<div class="skel" style="height:200px"></div>`; });
  ["#cShift", "#cProduct", "#cUtil", "#cDefCat", "#cDefShift", "#cDownMachine", "#cDownReason"].forEach((id) => { root.querySelector(id).innerHTML = `<div class="skel" style="height:90px"></div>`; });
  root.querySelector("#mTable").innerHTML = `<tr><td><div class="skel" style="height:180px"></div></td></tr>`;
}
function showError(msg) {
  root.querySelector("#svError").innerHTML = msg ? `<div class="err"><span><b>Could not load statistics.</b> ${esc(msg)}</span><button class="btn sm" id="svRetry">Retry</button></div>` : "";
  const b = root.querySelector("#svRetry"); if (b) b.onclick = () => reload();
}

async function reload(silent = false) {
  const my = ++S.seq;
  if (!silent) skeletons();
  showError(null);
  try {
    const d = await api("/api/stats", { ...qp(), grain: S.f.grain });
    if (my !== S.seq) return;
    S.data = d; S.updated = new Date();
    render();
  } catch (e) {
    if (my !== S.seq) return;
    showError(e.message === "Failed to fetch" ? "The API is not reachable. Is app.py running?" : e.message);
  }
  S.t.page = silent ? S.t.page : 1;
  loadTable();
}

// ---------------------------------------------------------------- render
function kpiCard(k, primary) {
  const good = k.better === "up" ? (k.change_pct > 0) : k.better === "down" ? (k.change_pct < 0) : null;
  const cls = k.change_pct == null || Math.abs(k.change_pct) < 0.5 || good === null ? "flat" : good ? "good" : "bad";
  const arrow = k.change_pct == null ? "" : k.change_pct > 0 ? "▲" : k.change_pct < 0 ? "▼" : "■";
  const warnMap = { oee: (v) => v < 65, target_achievement: (v) => v < 90, defect_rate: (v) => v > 2.5, utilization: (v) => v < 80 };
  const warn = warnMap[k.key] && k.value != null && warnMap[k.key](k.value);
  const sparkCol = cls === "bad" ? C.bad : cls === "good" ? C.good : C.cyan;
  let val, unit = k.unit;
  if (k.key === "total_production") val = n(k.value);
  else if (k.key === "active_machines") { val = `${n(k.value)}<small>/ ${k.of}</small>`; unit = "running now"; }
  else val = n(k.value, k.unit === "%" && k.key === "defect_rate" ? 2 : 1);
  const days = S.data.range.days;
  const cmp = k.change_pct == null
    ? (k.key === "active_machines" ? "Live from health monitor" : "No previous-period data")
    : `<span class="chg ${cls}">${arrow} ${Math.abs(k.change_pct).toFixed(1)}%</span> vs prev ${days} d (${k.key === "total_production" ? compact(k.previous) : n(k.previous, k.key === "defect_rate" ? 2 : 1)})`;
  return `<div class="k ${primary ? "primary" : ""}" title="${esc(KPI_HINT[k.key] || "")}">
    <div class="kl"><span>${KPI_LABEL[k.key]}</span>${warn ? `<span style="color:${C.warn}">● watch</span>` : ""}</div>
    <div class="kv" style="${warn ? `color:${C.warn}` : ""}">${val}${k.key !== "active_machines" && unit !== "%" ? `<small>${esc(unit)}</small>` : k.unit === "%" ? "<small>%</small>" : ""}</div>
    ${spark(k.spark, sparkCol)}
    <div class="kc">${cmp}</div>
  </div>`;
}

function render() {
  const d = S.data, $ = (s) => root.querySelector(s);
  $("#svUpdated").textContent = `Updated ${S.updated.toLocaleTimeString()}`;
  $("#svUpdated2").textContent = `Updated ${S.updated.toLocaleTimeString()}`;
  $("#tExport").href = `/api/stats/export.csv?${new URLSearchParams(Object.entries({ ...qp(), q: S.t.q, status: S.t.status, machine: S.t.machine, sort: S.t.sort, order: S.t.order }).filter(([, v]) => v))}`;
  if (!d.record_count) {
    $("#svKpis").innerHTML = `<div class="sec" style="grid-column:1/-1"><div class="emptybox"><b>No production records for this selection</b>Data exists from ${S.meta.min_date} to ${S.meta.max_date}. Widen the date range or clear the line and shift filters.</div></div>`;
    ["#cOutput", "#cShiftTrend", "#cShift", "#cProduct", "#cUtil", "#cDefTrend", "#cDefCat", "#cDefShift", "#cDownTrend", "#cDownMachine", "#cDownReason"].forEach((id) => { $(id).innerHTML = `<div class="emptybox">No data</div>`; });
    ["#mStatus", "#mAttn", "#qMini", "#dMini", "#qCallout", "#dCallout"].forEach((id) => { $(id).innerHTML = ""; });
    $("#mTable").innerHTML = "";
    return;
  }
  const g = d.grain;
  $("#svKpis").innerHTML = d.kpis.map((k, i) => kpiCard(k, i < 4)).join("");
  const rows = d.series.map((s) => ({ ...s, label: bucketLabel(s.bucket, g), long: bucketLabel(s.bucket, g, true) }));
  const tot = d.kpis[0].value, target = d.series.reduce((a, s) => a + s.target, 0);
  $("#prodNote").textContent = `${n(tot)} of ${n(target)} target units · ${d.range.start} to ${d.range.end}${S.f.line ? " · " + S.f.line : ""}${S.f.shift ? " · Shift " + S.f.shift : ""}`;

  // production
  combo($("#cOutput"), rows, {
    height: 250, yLabel: "units", aria: "Output vs target",
    bars: [{ key: "actual", label: "Actual", color: (r) => (r.target && r.actual / r.target < 0.9 ? C.warn : C.cyan) }],
    lines: [{ key: "target", label: "Target", color: C.tgt, dash: "5 4", width: 1.6 }],
    extraTip: (r) => tipRow("transparent", "Achievement", r.achievement == null ? "–" : r.achievement.toFixed(1) + "%"),
  });
  hbars($("#cShift"), d.by_shift.map((s) => ({ label: `Shift ${s.shift}`, segs: [{ v: s.actual, color: SHIFT_COL[s.shift], name: "Actual" }],
    note: `${s.hours} · target ${n(s.target)} · ${(s.actual / s.target * 100).toFixed(1)}% achieved` })),
  { vfmt: (v, it) => compact(v), max: niceMax(Math.max(...d.by_shift.map((s) => Math.max(s.actual, s.target)))) });
  // target ticks for shifts: overlay via second pass
  overlayTargets($("#cShift"), d.by_shift.map((s) => s.target), niceMax(Math.max(...d.by_shift.map((s) => Math.max(s.actual, s.target)))));
  hbars($("#cProduct"), d.by_product.map((p) => ({ label: p.product, segs: [{ v: p.actual, color: C.teal, name: "Actual" }],
    note: `Target ${n(p.target)} · ${(p.actual / p.target * 100).toFixed(1)}% achieved · ${n(p.defective)} defective` })),
  { max: niceMax(Math.max(1, ...d.by_product.map((p) => Math.max(p.actual, p.target)))) });
  overlayTargets($("#cProduct"), d.by_product.map((p) => p.target), niceMax(Math.max(1, ...d.by_product.map((p) => Math.max(p.actual, p.target)))));
  combo($("#cShiftTrend"), rows, { height: 190, stack: true, yLabel: "units",
    bars: Object.keys(SHIFT_COL).map((k) => ({ key: `shift_${k}`, label: `Shift ${k}`, color: SHIFT_COL[k] })) });

  // machines
  const counts = Object.fromEntries(STATUSES.map((s) => [s, d.machines.filter((m) => m.status === s).length]));
  $("#mStatus").innerHTML = STATUSES.map((s) => `<div class="sb ${counts[s] ? "" : "zero"}"><span class="st st-${s}">${s}</span><b>${counts[s]}</b></div>`).join("");
  const bar = (v, col) => `<div class="barcell"><span>${n(v, 1)}%</span><div class="t"><div class="f" style="width:${Math.min(100, v || 0)}%;background:${col}"></div></div></div>`;
  $("#mTable").innerHTML = `<thead><tr><th>Machine</th><th>Status</th><th class="num">Health</th><th class="num">Utilization</th><th class="num">Efficiency</th><th class="num">OEE</th><th class="num">Downtime</th><th>Needs attention</th></tr></thead><tbody>` +
    d.machines.map((m) => `<tr class="click" data-m="${m.id}" tabindex="0">
      <td><b>${esc(m.name)}</b><div class="sub">${m.id} · ${esc(m.line)}${m.product !== "-" ? " · " + esc(m.product) : ""}</div></td>
      <td><span class="st st-${m.status}">${m.status}</span></td>
      <td class="num" style="color:${m.health == null ? C.muted : m.health < 35 ? C.bad : m.health < 60 ? C.orange : m.health < 85 ? C.warn : C.good}">${m.health == null ? "–" : Math.round(m.health)}</td>
      <td class="num">${bar(m.utilization, m.utilization < 80 ? C.warn : C.cyan)}</td>
      <td class="num ${m.efficiency == null ? "dim" : ""}">${m.efficiency == null ? "n/a" : n(m.efficiency, 1) + "%"}</td>
      <td class="num ${m.oee == null ? "dim" : ""}" style="${m.oee != null && m.oee < 65 ? `color:${C.warn}` : ""}">${m.oee == null ? "n/a" : n(m.oee, 1) + "%"}</td>
      <td class="num">${n(m.downtime_h, 1)} h<div class="sub">${n(m.unplanned_h, 1)} h unplanned</div></td>
      <td>${m.attention.length ? m.attention.map((a) => `<span class="attn">${esc(a)}</span>`).join("") : `<span class="sub">–</span>`}</td></tr>`).join("") + `</tbody>`;
  root.querySelectorAll("#mTable tr[data-m]").forEach((tr) => { tr.onclick = () => openDrawer(tr.dataset.m); tr.onkeydown = (e) => { if (e.key === "Enter") openDrawer(tr.dataset.m); }; });
  const util = [...d.machines].sort((a, b) => a.utilization - b.utilization);
  hbars($("#cUtil"), util.map((m) => ({ label: m.name, click: m.id, hl: m.utilization < 80,
    segs: [{ v: m.utilization, color: m.utilization < 80 ? C.warn : C.cyan, name: "Utilization %" }],
    note: `Status: ${m.status} · downtime ${n(m.downtime_h, 1)} h` })), { max: 100, fmt: (v) => n(v, 1) + "%", labelW: 130 });
  const attn = d.machines.filter((m) => m.attention.length);
  $("#mAttn").innerHTML = attn.length ? `<div class="callout"><b>${attn.length} machine${attn.length > 1 ? "s" : ""} need attention:</b> ${attn.map((m) => `${esc(m.name)} (${esc(m.attention.join(", "))})`).join("; ")}</div>` : `<div class="callout" style="border-color:rgba(34,197,94,.35);background:rgba(34,197,94,.07)">No machine needs attention in this selection.</div>`;

  // quality
  const q = d.quality;
  $("#qMini").innerHTML = [["Inspected", n(q.inspected)], ["Defective", n(q.defective)], ["Defect rate", n(q.defect_pct, 2) + "%"], ["First-pass yield", n(q.fpy, 2) + "%"]].map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join("");
  combo($("#cDefTrend"), rows, { height: 200, yMax: Math.max(4, Math.ceil(Math.max(...rows.map((r) => r.defect_rate || 0)) * 1.1 / 2) * 2), fmt: (v) => v.toFixed(1) + "%", ref: 2.5, refLabel: "limit 2.5%",
    lines: [{ key: "defect_rate", label: "Defect rate", color: C.orange, tfmt: (v) => v.toFixed(2) + "%" }],
    extraTip: (r) => tipRow("transparent", "Defective units", n(r.defective)) });
  const catTotal = q.categories.reduce((s, c) => s + c.count, 0);
  let cum = 0;
  hbars($("#cDefCat"), q.categories.map((c, i) => { cum += c.count; return { label: c.name, hl: i === 0, segs: [{ v: c.count, color: i === 0 ? C.orange : "#F4A37A", name: "Defects" }],
    note: `${(c.count / catTotal * 100).toFixed(1)}% of defects · cumulative ${(cum / catTotal * 100).toFixed(0)}%` }; }),
  { vfmt: (v) => `${n(v)} · ${(v / catTotal * 100).toFixed(0)}%`, valueW: 90 });
  const qs = Object.entries(q.by_shift).filter(([, v]) => v != null);
  hbars($("#cDefShift"), qs.map(([s, v]) => ({ label: `Shift ${s}`, hl: v > 2.5, segs: [{ v, color: v > 2.5 ? C.bad : SHIFT_COL[s], name: "Defect rate %" }] })), { max: Math.max(4, niceMax(Math.max(...qs.map(([, v]) => v)))), fmt: (v) => v.toFixed(2) + "%", marker: 2.5 });
  if (qs.length > 1) {
    const worst = qs.reduce((a, b) => (b[1] > a[1] ? b : a)), best = qs.reduce((a, b) => (b[1] < a[1] ? b : a));
    $("#qCallout").innerHTML = worst[1] / best[1] > 1.3 ? `<div class="callout">Shift ${worst[0]} defect rate is <b>${(worst[1] / best[1]).toFixed(1)}×</b> shift ${best[0]}. Top category: <b>${esc(q.categories[0]?.name || "–")}</b>.</div>` : "";
  } else $("#qCallout").innerHTML = "";

  // downtime
  const dt = d.downtime;
  $("#dMini").innerHTML = [["Total downtime", n(dt.total_h, 1) + " h"], ["Planned", n(dt.planned_h, 1) + " h"], ["Unplanned", `${n(dt.unplanned_h, 1)} h <small class="muted" style="font-size:12px">(${dt.total_h ? (dt.unplanned_h / dt.total_h * 100).toFixed(0) : 0}%)</small>`]].map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join("");
  combo($("#cDownTrend"), rows, { height: 200, stack: true, fmt: (v) => n(v, v < 10 ? 1 : 0), bars: [{ key: "planned_h", label: "Planned (h)", color: C.slate }, { key: "unplanned_h", label: "Unplanned (h)", color: C.bad }] });
  hbars($("#cDownMachine"), dt.by_machine.map((m, i) => ({ label: m.name, click: m.id, hl: i === 0, segs: [{ v: m.unplanned_h, color: C.bad, name: "Unplanned h" }, { v: m.planned_h, color: C.slate, name: "Planned h" }] })), { fmt: (v) => n(v, 1), labelW: 130 });
  hbars($("#cDownReason"), dt.by_reason.map((r) => ({ label: r.reason, hl: r === dt.by_reason.find((x) => x.type === "unplanned"), segs: [{ v: r.hours, color: r.type === "planned" ? C.slate : C.bad, name: r.type === "planned" ? "Planned h" : "Unplanned h" }] })), { fmt: (v) => n(v, 1), labelW: 136 });
  const topU = [...dt.by_machine].sort((a, b) => b.unplanned_h - a.unplanned_h)[0];
  const topR = dt.by_reason.find((r) => r.type === "unplanned");
  $("#dCallout").innerHTML = topU && topR ? `<div class="callout">Largest unplanned loss: <b>${esc(topU.name)}</b> (${n(topU.unplanned_h, 1)} h). Top unplanned reason: <b>${esc(topR.reason)}</b> (${n(topR.hours, 1)} h, ${(topR.hours / dt.unplanned_h * 100).toFixed(0)}% of unplanned).</div>` : "";
}

function overlayTargets(el, targets, max) {
  const svg = el.querySelector("svg"); if (!svg) return;
  const W = svg.viewBox.baseVal.width, lw = 118, vw = 64, iw = W - lw - vw - 8, rowH = 26;
  targets.forEach((t, i) => {
    const x = lw + (t / max) * iw, y = i * rowH + 2;
    svg.insertAdjacentHTML("beforeend", `<line x1="${x}" x2="${x}" y1="${y + 3}" y2="${y + rowH - 3}" stroke="${C.tgt}" stroke-width="2" pointer-events="none"/>`);
  });
}

// ---------------------------------------------------------------- table
const COLS = [["date", "Date"], ["shift", "Shift"], ["line", "Line"], ["machine", "Machine"], ["target", "Target", 1], ["actual", "Actual", 1], ["efficiency", "Efficiency", 1], ["defective", "Defective", 1], ["downtime", "Downtime (min)", 1], ["status", "Status"]];
async function loadTable() {
  const t = S.t, el = root.querySelector("#rTable");
  t.loading = true;
  if (!t.data) el.innerHTML = `<tbody><tr><td><div class="skel" style="height:220px"></div></td></tr></tbody>`;
  else el.style.opacity = ".55";
  try {
    t.data = await api("/api/stats/records", { ...qp(), q: t.q, status: t.status, machine: t.machine, sort: t.sort, order: t.order, page: t.page, size: t.size });
    t.error = null;
  } catch (e) { t.error = e.message; }
  t.loading = false; el.style.opacity = "";
  renderTable();
  if (S.data) root.querySelector("#tExport").href = `/api/stats/export.csv?${new URLSearchParams(Object.entries({ ...qp(), q: t.q, status: t.status, machine: t.machine, sort: t.sort, order: t.order }).filter(([, v]) => v))}`;
}
function renderTable() {
  const t = S.t, el = root.querySelector("#rTable");
  const head = `<thead><tr>${COLS.map(([k, l, num]) => `<th class="sortable ${num ? "num" : ""}" data-k="${k}" aria-sort="${t.sort === k ? (t.order === "asc" ? "ascending" : "descending") : "none"}">${l}${t.sort === k ? `<span class="arr">${t.order === "asc" ? "↑" : "↓"}</span>` : ""}</th>`).join("")}</tr></thead>`;
  if (t.error) { el.innerHTML = head + `<tbody><tr><td colspan="${COLS.length}"><div class="emptybox"><b>Could not load records</b>${esc(t.error)}</div></td></tr></tbody>`; }
  else if (!t.data.rows.length) { el.innerHTML = head + `<tbody><tr><td colspan="${COLS.length}"><div class="emptybox"><b>No matching records</b>${t.q ? `Nothing matches “${esc(t.q)}”. ` : ""}Try clearing the search or filters.</div></td></tr></tbody>`; }
  else {
    const stCls = { "On target": "ontarget", "Below target": "below", Disrupted: "disrupted", "Normal (utility)": "normal" };
    el.innerHTML = head + `<tbody>${t.data.rows.map((r) => `<tr class="click" data-m="${r.machine_id}">
      <td>${r.date}</td><td>${r.shift}</td><td>${esc(r.line)}</td><td>${esc(r.machine)}<div class="sub">${esc(r.product)}</div></td>
      <td class="num ${r.target == null ? "dim" : ""}">${r.target == null ? "n/a" : n(r.target)}</td>
      <td class="num ${r.actual == null ? "dim" : ""}">${r.actual == null ? "n/a" : n(r.actual)}</td>
      <td class="num ${r.efficiency == null ? "dim" : ""}" style="${r.efficiency != null && r.efficiency < 85 ? `color:${C.warn}` : ""}">${r.efficiency == null ? "n/a" : n(r.efficiency, 1) + "%"}</td>
      <td class="num ${r.defective == null ? "dim" : ""}">${r.defective == null ? "n/a" : n(r.defective)}</td>
      <td class="num" style="${r.downtime >= 60 ? `color:${C.bad}` : ""}">${n(r.downtime)}</td>
      <td><span class="st st-${stCls[r.status]}">${r.status}</span></td></tr>`).join("")}</tbody>`;
    el.querySelectorAll("tbody tr[data-m]").forEach((tr) => { tr.onclick = () => openDrawer(tr.dataset.m); });
  }
  el.querySelectorAll("th[data-k]").forEach((th) => th.onclick = () => {
    const k = th.dataset.k;
    if (t.sort === k) t.order = t.order === "asc" ? "desc" : "asc"; else { t.sort = k; t.order = ["date", "downtime", "defective"].includes(k) ? "desc" : "asc"; }
    t.page = 1; loadTable();
  });
  const d = t.data;
  root.querySelector("#tInfo").textContent = d ? (d.total ? `Showing ${(d.page - 1) * d.size + 1}–${Math.min(d.total, d.page * d.size)} of ${n(d.total)} records` : "0 records") : "";
  root.querySelector("#tPage").textContent = d ? `Page ${d.page} of ${d.pages}` : "";
  root.querySelector("#tPrev").disabled = !d || d.page <= 1;
  root.querySelector("#tNext").disabled = !d || d.page >= d.pages;
}

// ---------------------------------------------------------------- drill-down drawer
async function openDrawer(mid) {
  closeDrawer();
  const bg = document.createElement("div"); bg.className = "drawer-bg";
  const dr = document.createElement("aside"); dr.className = "drawer"; dr.setAttribute("role", "dialog"); dr.setAttribute("aria-modal", "true");
  const m0 = S.meta.machines.find((m) => m.id === mid);
  dr.innerHTML = `<header><div><h2>${esc(m0?.name || mid)}</h2><span class="muted">${mid} · ${esc(m0?.line || "")} · ${S.f.start} to ${S.f.end}${S.f.shift ? " · Shift " + S.f.shift : ""}</span></div>
    <div style="display:flex;gap:8px"><button class="btn ghost sm" id="dLive">Open live monitor</button><button class="btn ghost sm" id="dClose" aria-label="Close">Close ✕</button></div></header>
    <div class="m3d" id="dM3d"></div>
    <div class="kgrid" id="dK">${Array.from({ length: 6 }, () => `<div class="k"><div class="skel" style="height:70px;grid-column:1/-1"></div></div>`).join("")}</div>
    <div class="box"><div class="ct">Output vs target</div><div class="cbox" id="dOut"><div class="skel" style="height:180px"></div></div></div>
    <div class="g g-11"><div class="box"><div class="ct">Downtime reasons (h)</div><div class="cbox" id="dRsn"></div></div><div class="box"><div class="ct">Defect categories</div><div class="cbox" id="dDef"></div></div></div>`;
  document.body.append(bg, dr);
  drawer = { bg, dr, viewer: mountMachine(dr.querySelector("#dM3d"), mid) };
  bg.onclick = closeDrawer;
  dr.querySelector("#dClose").onclick = closeDrawer;
  dr.querySelector("#dLive").onclick = () => { closeDrawer(); location.href = `/?view=plant&m=${mid}`; };
  dr.querySelector("#dClose").focus();
  try {
    const d = await api("/api/stats", { ...qp(), grain: S.f.grain, machine: mid, line: "" });
    if (!drawer || drawer.dr !== dr) return;
    const mm = d.machines[0];
    if (mm) drawer.viewer.update({ status: mm.health_status, op: mm.status, fault: null });
    const want = ["total_production", "target_achievement", "oee", "utilization", "downtime_h", "defect_rate"];
    const prevData = S.data; S.data = d;
    dr.querySelector("#dK").innerHTML = want.map((k) => kpiCard(d.kpis.find((x) => x.key === k), false)).join("");
    S.data = prevData;
    const rows = d.series.map((s) => ({ ...s, label: bucketLabel(s.bucket, d.grain), long: bucketLabel(s.bucket, d.grain, true) }));
    if (d.by_product.length) {
      combo(dr.querySelector("#dOut"), rows, { height: 200, yLabel: "units", bars: [{ key: "actual", label: "Actual", color: (r) => (r.target && r.actual / r.target < 0.9 ? C.warn : C.cyan) }], lines: [{ key: "target", label: "Target", color: C.tgt, dash: "5 4", width: 1.6 }] });
    } else {
      dr.querySelector("#dOut").innerHTML = `<div class="emptybox"><b>No unit output</b>This is a utility machine. Output, efficiency and OEE do not apply; utilization and downtime do.</div>`;
    }
    hbars(dr.querySelector("#dRsn"), d.downtime.by_reason.map((r) => ({ label: r.reason, segs: [{ v: r.hours, color: r.type === "planned" ? C.slate : C.bad, name: r.type }] })), { fmt: (v) => n(v, 1), labelW: 136 });
    hbars(dr.querySelector("#dDef"), d.quality.categories.map((c) => ({ label: c.name, segs: [{ v: c.count, color: C.orange, name: "Defects" }] })), {});
  } catch (e) {
    dr.querySelector("#dK").innerHTML = `<div class="err" style="grid-column:1/-1">${esc(e.message)}</div>`;
  }
}
function closeDrawer() {
  if (!drawer) return;
  drawer.viewer.dispose(); drawer.bg.remove(); drawer.dr.remove(); drawer = null;
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });

// ---------------------------------------------------------------- boot
async function boot() {
  if (booted) return;
  booted = true;
  root.innerHTML = `<div class="skel" style="height:60px"></div><div class="kgrid">${Array.from({ length: 8 }, () => `<div class="k"><div class="skel" style="height:86px;grid-column:1/-1"></div></div>`).join("")}</div>`;
  try { S.meta = await api("/api/stats/meta"); }
  catch (e) { booted = false; root.innerHTML = `<div class="err"><span><b>Could not load statistics.</b> ${esc(e.message)}</span><button class="btn sm" onclick="location.reload()">Retry</button></div>`; return; }
  setPreset("30");
  shell();
  await reload();
  const drill = new URLSearchParams(location.search).get("drill");
  if (drill && S.meta.machines.some((m) => m.id === drill)) openDrawer(drill);
}
window.addEventListener("fp:view", (e) => {
  clearInterval(refreshTimer);
  if (e.detail === "stats") {
    boot();
    if (S.data) reload(true);
    refreshTimer = setInterval(() => { if (!root.hidden && !document.hidden) reload(true); }, 30000);
  } else closeDrawer();
});
window.addEventListener("fp:drill", (e) => { if (S.meta) openDrawer(e.detail); /* else boot() opens it from ?drill= */ });
if (new URLSearchParams(location.search).get("view") === "stats") boot();
