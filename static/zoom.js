/* Click-to-zoom for charts.
   Any element registered with FPZoom.set(el, getSpec) becomes clickable. Clicking opens a large panel with
   the same data drawn bigger, a crosshair readout of exact values, min / max / average / latest per series,
   the full data table and a CSV download. Live charts (spec.live) refresh every second while open.

   spec = {
     title, sub,                      // header text (title defaults to the card's label)
     kind: "line" | "bar" | "hbar",   // line/bar share an x axis; hbar is a ranked category list
     x: { label, values: [...] },     // x labels (times, frequencies, categories)
     series: [{ name, color, values: [...], type: "line"|"bar", unit, fmt }],
     y: { min, max, label },          // optional fixed y range
     bands: [{ from, to, color, label }], marks: [{ x, label }],  // optional shading and vertical markers
     live: bool, stack: bool, note: string
   } */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const num = (v, d) => (v == null || Number.isNaN(v) ? "–" : Math.abs(v) >= 10000 ? Math.round(v).toLocaleString() : (+v).toFixed(d ?? (Math.abs(v) >= 100 ? 1 : Math.abs(v) >= 1 ? 2 : 3)));
  const fmtOf = (s) => s.fmt || ((v) => num(v) + (s.unit ? ` ${s.unit}` : ""));
  const niceStep = (rough) => { const p = Math.pow(10, Math.floor(Math.log10(rough || 1))), r = rough / p; return (r <= 1.5 ? 1 : r <= 3 ? 2 : r <= 7 ? 5 : 10) * p; };

  let open = null; // { el, get, spec, timer, hover }

  function ensureModal() {
    let bg = document.getElementById("zoomBg");
    if (bg) return bg;
    bg = document.createElement("div");
    bg.id = "zoomBg"; bg.className = "zoom-bg"; bg.hidden = true;
    bg.innerHTML = `<section class="zoom" role="dialog" aria-modal="true" aria-labelledby="zTitle">
      <header class="zoom-h"><div><span class="eyebrow" id="zEyebrow">CHART</span><h2 id="zTitle"></h2><span class="muted small" id="zSub"></span></div>
        <div class="zoom-tools"><span class="chip" id="zLive" hidden><i class="dot live"></i>live</span>
        <button class="btn sm" id="zCsv" type="button">download csv</button>
        <button class="iconbtn" id="zClose" type="button" aria-label="Close"><svg class="ic"><use href="#i-x"/></svg></button></div></header>
      <div class="zoom-stats" id="zStats"></div>
      <div class="zoom-chart" id="zChart"><svg id="zSvg"></svg><div class="zoom-read" id="zRead" hidden></div></div>
      <p class="muted small" id="zNote"></p>
      <div class="zoom-table"><table class="tbl" id="zTable"></table></div>
    </section>`;
    document.body.appendChild(bg);
    bg.addEventListener("click", (e) => { if (e.target === bg) close(); });
    bg.querySelector("#zClose").onclick = close;
    bg.querySelector("#zCsv").onclick = csv;
    document.addEventListener("keydown", (e) => {
      if (!open) return;
      if (e.key === "Escape") { close(); return; }
      if (open.spec.kind !== "hbar" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const n = open.spec.x.values.length, i = open.hover ?? n - 1;
        setHover(Math.max(0, Math.min(n - 1, i + (e.key === "ArrowLeft" ? -1 : 1)))); e.preventDefault();
      }
    });
    window.addEventListener("resize", () => open && draw());
    return bg;
  }

  function titleFor(el) {
    const card = el.closest(".card, .box, .panel, .sec");
    const ct = card && card.querySelector(".ct, h2");
    if (!ct) return "Chart";
    const c = ct.cloneNode(true); c.querySelectorAll(".legend, .leg").forEach((n) => n.remove());
    return c.textContent.trim();
  }

  function stats(s) {
    const v = s.values.filter((x) => x != null && !Number.isNaN(x));
    if (!v.length) return null;
    let mi = -1, ma = -1; s.values.forEach((x, i) => { if (x == null || Number.isNaN(x)) return; if (mi < 0 || x < s.values[mi]) mi = i; if (ma < 0 || x > s.values[ma]) ma = i; });
    return { min: s.values[mi], max: s.values[ma], minAt: mi, maxAt: ma, avg: v.reduce((a, b) => a + b, 0) / v.length, last: v[v.length - 1], first: v[0], n: v.length };
  }

  function renderStats() {
    const { spec } = open;
    const f = (s) => fmtOf(s);
    document.getElementById("zStats").innerHTML = spec.series.map((s) => {
      const st = stats(s); if (!st) return "";
      const series = spec.kind !== "hbar" && spec.timeseries !== false && /time|period|date|day|week|month|hour/i.test(spec.x.label || "");
      const chg = series && st.n > 1 ? st.last - st.first : null;
      const at = (i) => `<small>at ${esc(spec.x.values[i])}</small>`;
      return `<div class="zs"><div class="zs-n"><i style="background:${typeof s.color === "function" ? (s.legend || "#0A0A0A") : s.color}"></i>${esc(s.name)}</div>
        <div class="zs-g">${spec.kind === "hbar" ? `<div><span>total</span><b>${f(s)(s.values.reduce((a, b) => a + (b || 0), 0))}</b></div>` : series ? `<div><span>latest</span><b>${f(s)(st.last)}</b></div>` : ""}
        <div><span>min</span><b>${f(s)(st.min)}</b>${at(st.minAt)}</div><div><span>${spec.kind === "hbar" ? "largest" : "peak"}</span><b>${f(s)(st.max)}</b>${at(st.maxAt)}</div><div><span>average</span><b>${f(s)(st.avg)}</b></div>
        ${chg != null ? `<div><span>change</span><b class="${chg > 0 ? "up" : chg < 0 ? "down" : ""}">${chg > 0 ? "+" : ""}${f(s)(chg)}</b></div>` : ""}</div></div>`;
    }).join("");
  }

  function renderTable() {
    const { spec } = open;
    const xs = spec.x.values;
    const head = `<thead><tr><th>${esc(spec.x.label || "")}</th>${spec.series.map((s) => `<th class="num">${esc(s.name)}${s.unit ? ` (${esc(s.unit)})` : ""}</th>`).join("")}</tr></thead>`;
    const order = spec.kind === "hbar" ? xs.map((_, i) => i) : xs.map((_, i) => xs.length - 1 - i); // newest first for series
    const body = order.map((i) => `<tr data-i="${i}"><td>${esc(xs[i])}</td>${spec.series.map((s) => `<td class="num">${s.values[i] == null ? "–" : (s.fmt ? s.fmt(s.values[i]) : num(s.values[i]))}</td>`).join("")}</tr>`).join("");
    const t = document.getElementById("zTable");
    t.innerHTML = head + `<tbody>${body}</tbody>`;
    t.querySelectorAll("tbody tr").forEach((r) => r.addEventListener("mouseenter", () => setHover(+r.dataset.i, false)));
  }

  function draw() {
    const { spec } = open;
    const box = document.getElementById("zChart");
    const svg = document.getElementById("zSvg");
    const W = Math.max(320, box.clientWidth), xs = spec.x.values, n = xs.length;
    if (spec.kind === "hbar") return drawH(svg, W);
    const H = Math.min(440, Math.max(300, Math.round(W * 0.42))), L = 60, R = 18, T = 16, B = 40, iw = W - L - R, ih = H - T - B;
    let lo = spec.y?.min, hi = spec.y?.max;
    const all = spec.series.flatMap((s) => s.values).filter((v) => v != null);
    if (spec.stack) { const tot = xs.map((_, i) => spec.series.reduce((a, s) => a + (s.values[i] || 0), 0)); all.push(...tot); }
    if (lo == null) lo = Math.min(0, ...all);
    if (hi == null) hi = Math.max(...all) * 1.06 || 1;
    if (hi === lo) hi = lo + 1;
    const step = niceStep((hi - lo) / 5);
    lo = spec.y?.min ?? Math.floor(lo / step) * step; hi = spec.y?.max ?? Math.ceil(hi / step) * step;
    const bars = spec.series.filter((s) => s.type === "bar"), anyBar = bars.length > 0;
    const xAt = (i) => anyBar ? L + (iw / n) * (i + 0.5) : L + (n > 1 ? (i / (n - 1)) * iw : iw / 2);
    const yAt = (v) => T + ih - ((v - lo) / (hi - lo)) * ih;
    let g = "";
    (spec.bands || []).forEach((b) => { g += `<rect x="${L}" y="${yAt(Math.min(hi, b.to))}" width="${iw}" height="${Math.max(0, yAt(Math.max(lo, b.from)) - yAt(Math.min(hi, b.to)))}" fill="${b.color}" opacity=".07"/>`; if (b.label) g += `<text x="${W - R - 4}" y="${yAt(Math.min(hi, b.to)) + 12}" fill="${b.color}" font-size="10" text-anchor="end" opacity=".9">${esc(b.label)}</text>`; });
    for (let v = lo; v <= hi + step / 2; v += step) {
      g += `<line x1="${L}" x2="${W - R}" y1="${yAt(v)}" y2="${yAt(v)}" stroke="#E4E4E0" ${Math.abs(v - lo) > 1e-9 ? 'stroke-dasharray="2 4"' : ""}/><text x="${L - 8}" y="${yAt(v) + 4}" fill="#7A7A75" font-size="11" text-anchor="end">${num(v, step < 1 ? (step < 0.1 ? 2 : 1) : 0)}</text>`;
    }
    if (spec.y?.label) g += `<text x="14" y="${T + ih / 2}" fill="#7A7A75" font-size="11" text-anchor="middle" transform="rotate(-90 14 ${T + ih / 2})">${esc(spec.y.label)}</text>`;
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 80))));
    xs.forEach((x, i) => { if (i % every === 0 || i === n - 1) g += `<text x="${xAt(i)}" y="${H - 18}" fill="#7A7A75" font-size="11" text-anchor="middle">${esc(x)}</text>`; });
    if (spec.x.label) g += `<text x="${L + iw / 2}" y="${H - 3}" fill="#7A7A75" font-size="11" text-anchor="middle" letter-spacing="1">${esc(spec.x.label.toUpperCase())}</text>`;
    (spec.marks || []).forEach((m, k) => { const xi = m.i ?? m.x; if (xi == null || xi < 0 || xi > n - 1) return; const xx = xAt(xi); g += `<line x1="${xx}" x2="${xx}" y1="${T}" y2="${T + ih}" stroke="#7A7A75" stroke-dasharray="3 3"/><rect x="${xx + 2}" y="${T + 2 + k * 16}" width="${m.label.length * 6.4 + 8}" height="14" fill="#fff" opacity=".9"/><text x="${xx + 6}" y="${T + 13 + k * 16}" fill="#0A0A0A" font-size="11">${esc(m.label)}</text>`; });
    if (anyBar) {
      const slot = iw / n, bw = Math.max(1.5, Math.min(40, slot * 0.7));
      xs.forEach((_, i) => {
        let acc = 0;
        bars.forEach((s, k) => {
          const v = s.values[i]; if (v == null) return;
          const col = typeof s.color === "function" ? s.color(i) : s.color;
          if (spec.stack) { g += `<rect x="${xAt(i) - bw / 2}" y="${yAt(acc + v)}" width="${bw}" height="${Math.max(0, yAt(acc) - yAt(acc + v))}" fill="${col}"/>`; acc += v; }
          else { const sw = bw / bars.length; g += `<rect x="${xAt(i) - bw / 2 + k * sw}" y="${yAt(Math.max(lo, v))}" width="${Math.max(1, sw - 1)}" height="${Math.max(0, yAt(lo) - yAt(Math.max(lo, v)))}" fill="${col}"/>`; }
        });
      });
    }
    spec.series.filter((s) => s.type !== "bar").forEach((s, k) => {
      const pts = s.values.map((v, i) => (v == null ? null : [xAt(i), yAt(v)])).filter(Boolean);
      if (!pts.length) return;
      const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1)).join("");
      if (k === 0 && s.fill) g += `<path d="${d}L${pts[pts.length - 1][0]},${T + ih}L${pts[0][0]},${T + ih}Z" fill="${s.fill}"/>`;
      g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width || 1.8}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ""} stroke-linejoin="round" opacity="${s.opacity ?? 1}"/>`;
    });
    g += `<g id="zCross" visibility="hidden"><line id="zCx" y1="${T}" y2="${T + ih}" stroke="#0A0A0A" stroke-width="1"/>${spec.series.map((s, k) => `<circle id="zDot${k}" r="4.5" fill="#fff" stroke="${typeof s.color === "function" ? "#0A0A0A" : s.color}" stroke-width="2.2"/>`).join("")}</g>`;
    g += `<rect id="zHit" x="${L}" y="${T}" width="${iw}" height="${ih}" fill="transparent" style="cursor:crosshair"/>`;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("width", W); svg.setAttribute("height", H);
    svg.innerHTML = g;
    open.geom = { xAt, yAt, L, iw, n, anyBar, T, ih };
    const hit = svg.querySelector("#zHit");
    hit.addEventListener("mousemove", (e) => {
      const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W;
      const f = (px - L) / iw, i = anyBar ? Math.floor(f * n) : Math.round(f * (n - 1));
      setHover(Math.max(0, Math.min(n - 1, i)));
    });
    hit.addEventListener("mouseleave", () => { if (!open.pinned) setHover(null); });
    hit.addEventListener("click", () => { open.pinned = !open.pinned; });
    if (open.hover != null) setHover(Math.min(open.hover, n - 1), false);
  }

  function drawH(svg, W) {
    const { spec } = open, xs = spec.x.values, rowH = 30, lw = Math.min(220, W * 0.3), vw = 110;
    const H = xs.length * rowH + 8, iw = W - lw - vw - 12;
    const tot = xs.map((_, i) => spec.series.reduce((a, s) => a + (s.values[i] || 0), 0));
    const max = Math.max(...tot) || 1, grand = tot.reduce((a, b) => a + b, 0) || 1;
    let g = "";
    xs.forEach((x, i) => {
      const y = i * rowH + 4;
      g += `<rect class="zrow" data-i="${i}" x="0" y="${y}" width="${W}" height="${rowH}" fill="transparent"/>`;
      g += `<text x="0" y="${y + rowH / 2 + 4}" fill="#0A0A0A" font-size="13">${esc(x)}</text><rect x="${lw}" y="${y + 7}" width="${iw}" height="${rowH - 14}" fill="#F1F1EE"/>`;
      let acc = 0;
      spec.series.forEach((s) => { const v = s.values[i] || 0, w = (v / max) * iw; g += `<rect x="${lw + acc}" y="${y + 7}" width="${w}" height="${rowH - 14}" fill="${typeof s.color === "function" ? s.color(i) : s.color}"/>`; acc += w; });
      g += `<text x="${W}" y="${y + rowH / 2 + 4}" fill="#0A0A0A" font-size="13" text-anchor="end" font-weight="600">${fmtOf(spec.series[0])(tot[i])} <tspan fill="#7A7A75" font-weight="400" font-size="11">${((tot[i] / grand) * 100).toFixed(1)}%</tspan></text>`;
    });
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("width", W); svg.setAttribute("height", H);
    svg.innerHTML = g;
    svg.querySelectorAll(".zrow").forEach((r) => { r.addEventListener("mouseenter", () => setHover(+r.dataset.i)); r.addEventListener("mouseleave", () => setHover(null)); });
  }

  function setHover(i, scrollRow = true) {
    if (!open) return;
    open.hover = i;
    const { spec } = open, read = document.getElementById("zRead");
    document.querySelectorAll("#zTable tr.on").forEach((r) => r.classList.remove("on"));
    if (i == null) { read.hidden = true; const c = document.getElementById("zCross"); if (c) c.setAttribute("visibility", "hidden"); return; }
    const row = document.querySelector(`#zTable tr[data-i="${i}"]`);
    if (row) { row.classList.add("on"); if (scrollRow) { const box = row.closest(".zoom-table"); const top = row.offsetTop - box.querySelector("thead").offsetHeight; if (top < box.scrollTop || row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top - box.clientHeight / 2; } }
    read.innerHTML = `<b>${esc(spec.x.label ? `${spec.x.label}: ` : "")}${esc(spec.x.values[i])}</b>` + spec.series.map((s) => `<div><span><i style="background:${typeof s.color === "function" ? s.color(i) : s.color}"></i>${esc(s.name)}</span><b>${s.values[i] == null ? "–" : fmtOf(s)(s.values[i])}</b></div>`).join("");
    read.hidden = false;
    if (spec.kind === "hbar") { read.hidden = true; return; }
    const g = open.geom; if (!g) return;
    const svg = document.getElementById("zSvg"), sc = svg.getBoundingClientRect().width / +svg.getAttribute("width");
    const x = g.xAt(i);
    document.getElementById("zCross").setAttribute("visibility", "visible");
    const cx = document.getElementById("zCx"); cx.setAttribute("x1", x); cx.setAttribute("x2", x);
    spec.series.forEach((s, k) => { const d = document.getElementById(`zDot${k}`), v = s.values[i]; if (!d) return; if (v == null) { d.setAttribute("visibility", "hidden"); return; } d.setAttribute("visibility", "visible"); d.setAttribute("cx", x); d.setAttribute("cy", spec.stack ? g.yAt(spec.series.slice(0, k + 1).reduce((a, t) => a + (t.values[i] || 0), 0)) : g.yAt(v)); });
    const left = x * sc, boxW = 220;
    read.style.right = "auto"; read.style.top = `${(g.T + 6) * sc}px`;
    read.style.left = `${left + 14 + boxW > svg.getBoundingClientRect().width ? left - boxW - 14 : left + 14}px`;
  }

  function refresh() {
    if (!open) return;
    let spec; try { spec = open.get(); } catch { return; }
    if (!spec) return;
    open.spec = spec;
    document.getElementById("zTitle").textContent = spec.title || titleFor(open.el);
    document.getElementById("zEyebrow").textContent = spec.eyebrow || (spec.kind === "hbar" ? "BREAKDOWN" : "DETAIL VIEW");
    document.getElementById("zSub").textContent = spec.sub || `${spec.x.values.length} points · hover for exact values${spec.kind !== "hbar" ? " · ← → to step · click to pin" : ""}`;
    document.getElementById("zNote").textContent = spec.note || "";
    document.getElementById("zLive").hidden = !spec.live;
    renderStats(); draw(); renderTable();
    if (open.hover != null) setHover(open.hover, false);
  }

  function show(el) {
    const get = el._zoom; if (!get) return;
    ensureModal();
    open = { el, get, hover: null, pinned: false, last: document.activeElement };
    document.getElementById("zoomBg").hidden = false;
    document.body.classList.add("zoom-open");
    refresh();
    if (!open) return;
    if (open.spec.live) open.timer = setInterval(refresh, 1000);
    document.getElementById("zClose").focus();
  }

  function close() {
    if (!open) return;
    clearInterval(open.timer);
    document.getElementById("zoomBg").hidden = true;
    document.body.classList.remove("zoom-open");
    const last = open.last; open = null;
    if (last && last.focus) last.focus();
  }

  function csv() {
    if (!open) return;
    const { spec } = open, q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [[spec.x.label || "x", ...spec.series.map((s) => s.name + (s.unit ? ` (${s.unit})` : ""))].map(q).join(",")];
    spec.x.values.forEach((x, i) => lines.push([q(x), ...spec.series.map((s) => s.values[i] ?? "")].join(",")));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `${(spec.title || titleFor(open.el)).replace(/[^\w]+/g, "_").toLowerCase()}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function set(el, get) {
    if (!el) return;
    el._zoom = get;
    if (el._zoomBound) return;
    el._zoomBound = true;
    el.classList.add("zoomable");
    el.setAttribute("tabindex", "0");
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", "Open detailed view");
    el.addEventListener("click", (e) => { if (e.target.closest("[data-click]")) return; show(el); });
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); show(el); } });
  }

  window.FPZoom = { set, show, close };
})();
