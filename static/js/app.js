/* Crypto Pulse dashboard — vanilla JS + Chart.js, fed by the Flask API. */
(() => {
  "use strict";

  // ------------------------------------------------------------------ state
  const LS = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem("cp:" + k)) ?? d; } catch { return d; } },
    set: (k, v) => localStorage.setItem("cp:" + k, JSON.stringify(v)),
  };
  const S = {
    coins: [], byId: new Map(), market: null, status: null, run: null,
    selected: LS.get("selected", null),
    rangeH: 24,
    perfIds: LS.get("perf", null),        // ordered list of coin ids
    perfSlots: LS.get("perfSlots", {}),   // id -> palette slot (colour follows the entity)
    perfView: "chart",
    watch: new Set(LS.get("watch", [])),
    sort: { key: "rank", dir: 1 },
    filter: "all", search: "",
    heatKey: "pct_24h",
    drawerId: null,
    nextRunAt: 0,
  };
  const charts = {};
  const MAX_PERF = 6;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  // ------------------------------------------------------------- formatting
  const fmtUSD = (v) => {
    if (v == null || isNaN(v)) return "—";
    const a = Math.abs(v);
    const d = a >= 1000 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 4 : a >= 0.0001 ? 6 : 8;
    return "$" + v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  };
  const fmtBig = (v) => {
    if (v == null || isNaN(v)) return "—";
    const a = Math.abs(v);
    for (const [n, s] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]])
      if (a >= n) return "$" + (v / n).toFixed(2) + s;
    return "$" + v.toFixed(2);
  };
  const fmtNum = (v) => v == null ? "—" : Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(v);
  const fmtPct = (v, d = 2) => v == null || isNaN(v) ? "—" : (v > 0 ? "▲ " : v < 0 ? "▼ " : "") + Math.abs(v).toFixed(d) + "%";
  const pctCls = (v) => v > 0 ? "up" : v < 0 ? "down" : "muted";
  const fmtTime = (ts) => new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const ago = (ts) => {
    const s = Math.max(0, Date.now() / 1000 - ts);
    return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${(s / 3600).toFixed(1)}h ago`;
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function iconHTML(c, cls = "") {
    if (c.logo) return `<span class="coin-ico ${cls}" style="background-image:url('${esc(c.logo)}')"></span>`;
    let h = 0; for (const ch of c.symbol) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `<span class="coin-ico ${cls}" style="background:hsl(${h} 55% 45%)">${esc(c.symbol.slice(0, 4))}</span>`;
  }

  // -------------------------------------------------------------------- API
  const api = async (path, opts) => {
    const r = await fetch(path, opts);
    if (!r.ok) throw new Error(`${path} → ${r.status}`);
    return r.json();
  };

  async function loadLatest() {
    const d = await api("/api/latest");
    const prev = S.byId;
    S.coins = d.coins; S.market = d.market; S.run = d.run;
    S.byId = new Map(d.coins.map((c) => [c.id, c]));
    if (!S.coins.length) return;
    if (!S.selected || !S.byId.has(S.selected)) S.selected = S.coins[0].id;
    if (!S.perfIds) S.perfIds = S.coins.filter((c) => !/^USD|USDT|USDC|DAI$/.test(c.symbol)).slice(0, 4).map((c) => c.id);
    S.perfIds = S.perfIds.filter((id) => S.byId.has(id));
    renderAll(prev);
  }

  async function loadStatus() {
    const st = await api("/api/status");
    S.status = st;
    S.nextRunAt = Date.now() / 1000 + st.next_run_in;
    renderStatus();
  }

  // ---------------------------------------------------------------- render
  function renderAll(prev) {
    renderKPIs();
    renderTicker();
    renderMovers();
    renderDominance();
    renderConverter();
    renderHeatmap();
    renderTable(prev);
    renderMainHeader(prev);
    loadPriceChart();
    renderPerfChips();
    loadPerf();
    if (S.drawerId) openDrawer(S.drawerId, true);
  }

  function renderKPIs() {
    const m = S.market; if (!m) return;
    $("#kpiMcap").textContent = fmtBig(m.total_market_cap);
    $("#kpiMcapChg").innerHTML = `<span class="${pctCls(m.weighted_change_24h)}">${fmtPct(m.weighted_change_24h)}</span> <span class="muted">cap-weighted 24h</span>`;
    $("#kpiVol").textContent = fmtBig(m.total_volume_24h);
    $("#kpiVolFoot").textContent = `${(m.total_volume_24h / m.total_market_cap * 100).toFixed(1)}% turnover · ${S.coins.length} coins`;
    const btc = m.dominance.find((d) => d.symbol === "BTC") || m.dominance[0];
    $("#kpiDom").textContent = btc ? btc.share.toFixed(1) + "%" : "—";
    $("#kpiDomFoot").textContent = btc ? `${btc.name} share of tracked cap` : "";
    $("#kpiBreadth").innerHTML = `${m.breadth_up}<span class="muted" style="font-size:16px"> / ${m.breadth_total} up</span>`;
    $("#breadthFill").style.width = (m.breadth_up / Math.max(1, m.breadth_total) * 100) + "%";
  }

  function renderTicker() {
    const track = $("#tickerTrack");
    const items = S.coins.slice(0, 25);
    const html = items.map((c) => `<span class="tick" data-id="${esc(c.id)}">${iconHTML(c, "sm")}<b>${esc(c.symbol)}</b><span class="p">${fmtUSD(c.price)}</span><span class="${pctCls(c.pct_24h)}">${fmtPct(c.pct_24h)}</span></span>`).join("");
    const ticks = $$(".tick", track);
    if (ticks.length === items.length * 2 && ticks.every((t, i) => t.dataset.id === items[i % items.length].id)) {
      // update in place so the scroll animation doesn't jump
      ticks.forEach((t, i) => {
        const c = items[i % items.length];
        t.querySelector(".p").textContent = fmtUSD(c.price);
        const p = t.lastElementChild; p.className = pctCls(c.pct_24h); p.textContent = fmtPct(c.pct_24h);
      });
    } else track.innerHTML = html + html;
  }

  function renderMovers() {
    const li = (x) => {
      const c = S.byId.get(x.id) || x;
      return `<li data-id="${esc(x.id)}">${iconHTML(c, "sm")}<b>${esc(x.symbol)}</b><span class="pct ${pctCls(x.pct_24h)}">${fmtPct(x.pct_24h)}</span></li>`;
    };
    $("#gainers").innerHTML = S.market.top_gainers.map(li).join("");
    $("#losers").innerHTML = S.market.top_losers.map(li).join("");
  }

  function renderDominance() {
    const d = S.market.dominance;
    const other = Math.max(0, 100 - d.reduce((a, x) => a + x.share, 0));
    const rows = [...d.map((x, i) => ({ label: x.symbol, share: x.share, color: `var(--s${i + 1})` })),
                  { label: "Other", share: other, color: "var(--ink-3)" }];
    $("#domBar").innerHTML = rows.map((r) => `<span style="width:${r.share}%;background:${r.color}" title="${r.label}: ${r.share.toFixed(2)}%"></span>`).join("");
    $("#domLegend").innerHTML = rows.map((r) => `<li><i style="background:${r.color}"></i>${r.label}<b>${r.share.toFixed(1)}%</b></li>`).join("");
  }

  function renderConverter() {
    const sel = $("#convCoin");
    const cur = sel.value || S.selected;
    if (sel.options.length !== S.coins.length) {
      sel.innerHTML = S.coins.map((c) => `<option value="${esc(c.id)}">${esc(c.symbol)} · ${esc(c.name)}</option>`).join("");
    }
    if (S.byId.has(cur)) sel.value = cur;
    updateConverter();
  }
  function updateConverter() {
    const c = S.byId.get($("#convCoin").value);
    const amt = parseFloat($("#convAmount").value) || 0;
    $("#convOut").textContent = c ? fmtUSD(amt * c.price) : "—";
  }

  // --- heatmap (squarified treemap) ---------------------------------------
  function squarify(items, x, y, w, h) {
    const out = [];
    const total = items.reduce((a, b) => a + b.v, 0);
    const scale = (w * h) / total;
    let rest = items.map((i) => ({ ...i, a: i.v * scale }));
    const worst = (row, side) => {
      const s = row.reduce((a, b) => a + b.a, 0);
      const mx = Math.max(...row.map((r) => r.a)), mn = Math.min(...row.map((r) => r.a));
      return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
    };
    while (rest.length) {
      const side = Math.min(w, h);
      let row = [rest[0]], i = 1;
      while (i < rest.length && worst([...row, rest[i]], side) <= worst(row, side)) row.push(rest[i++]);
      rest = rest.slice(i);
      const s = row.reduce((a, b) => a + b.a, 0);
      if (w >= h) { // lay the row out as a column on the left
        const cw = s / h; let cy = y;
        for (const r of row) { const rh = r.a / cw; out.push({ ...r, x, y: cy, w: cw, h: rh }); cy += rh; }
        x += cw; w -= cw;
      } else {
        const rh = s / w; let cx = x;
        for (const r of row) { const rw = r.a / rh; out.push({ ...r, x: cx, y, w: rw, h: rh }); cx += rw; }
        y += rh; h -= rh;
      }
    }
    return out;
  }
  const hex2rgb = (h) => { h = h.replace("#", ""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const HEAT_RANGE = { pct_1h: 2, pct_24h: 8, pct_7d: 20, pct_30d: 40 };
  function heatColor(v) {
    const mid = hex2rgb(css("--mid")), pos = hex2rgb(css("--pos")), neg = hex2rgb(css("--neg"));
    if (v == null) return { bg: `rgb(${mid})`, ink: css("--ink") };
    const t = Math.max(-1, Math.min(1, v / HEAT_RANGE[S.heatKey]));
    const rgb = mix(mid, t >= 0 ? pos : neg, Math.pow(Math.abs(t), 0.75));
    const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
    return { bg: `rgb(${rgb})`, ink: lum > 0.6 ? "#161a22" : "#ffffff" };
  }
  function renderHeatmap() {
    const box = $("#heatmap");
    const W = box.clientWidth, H = box.clientHeight;
    if (!W) return;
    const items = S.coins.filter((c) => c.market_cap > 0).slice(0, 40).map((c) => ({ id: c.id, v: c.market_cap, c }));
    const rects = squarify(items, 0, 0, W, H);
    const existing = new Map($$(".heat-tile", box).map((el) => [el.dataset.id, el]));
    for (const r of rects) {
      let el = existing.get(r.id);
      if (!el) { el = document.createElement("div"); el.className = "heat-tile"; el.dataset.id = r.id; box.appendChild(el); }
      existing.delete(r.id);
      const v = r.c[S.heatKey];
      const { bg, ink } = heatColor(v);
      Object.assign(el.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px", background: bg, color: ink });
      const area = r.w * r.h;
      el.className = "heat-tile" + (area < 2600 ? " xs" : "") + (area < 1100 ? " xxs" : "");
      el.title = `${r.c.name} (${r.c.symbol})\nPrice ${fmtUSD(r.c.price)}\nMarket cap ${fmtBig(r.c.market_cap)}\n${S.heatKey.replace("pct_", "")} change ${fmtPct(v)}`;
      el.innerHTML = area < 500 ? "" : `<b>${esc(r.c.symbol)}</b><span>${v == null ? "n/a" : (v > 0 ? "+" : "") + v.toFixed(2) + "%"}</span>`;
    }
    existing.forEach((el) => el.remove());
    const rng = HEAT_RANGE[S.heatKey];
    $("#heatMin").textContent = `≤ −${rng}%`; $("#heatMax").textContent = `≥ +${rng}%`;
  }

  // --- markets table --------------------------------------------------------
  function sparkSVG(arr) {
    if (!arr || arr.length < 2) return `<span class="muted small">collecting…</span>`;
    const mn = Math.min(...arr), mx = Math.max(...arr), rg = mx - mn || 1;
    const pts = arr.map((v, i) => `${(i / (arr.length - 1) * 118 + 1).toFixed(1)},${(31 - (v - mn) / rg * 28).toFixed(1)}`).join(" ");
    const col = arr[arr.length - 1] >= arr[0] ? "var(--up)" : "var(--down)";
    return `<svg class="spark" viewBox="0 0 120 34" preserveAspectRatio="none"><polyline points="${pts}" stroke="${col}" stroke-width="1.6" fill="none" vector-effect="non-scaling-stroke"/></svg>`;
  }
  function renderTable(prev) {
    const q = S.search.toLowerCase();
    let rows = S.coins.filter((c) =>
      (!q || c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q)) &&
      (S.filter === "all" || (S.filter === "watch" && S.watch.has(c.id)) ||
       (S.filter === "gain" && c.pct_24h > 0) || (S.filter === "lose" && c.pct_24h < 0)));
    const { key, dir } = S.sort;
    rows.sort((a, b) => {
      const x = a[key], y = b[key];
      if (typeof x === "string") return x.localeCompare(y) * dir;
      return ((x ?? -Infinity) - (y ?? -Infinity)) * dir;
    });
    $("#marketsBody").innerHTML = rows.map((c) => {
      const old = prev?.get(c.id);
      const flash = old && old.price !== c.price ? (c.price > old.price ? "flash-up" : "flash-down") : "";
      return `<tr data-id="${esc(c.id)}" class="${flash}">
        <td class="star ${S.watch.has(c.id) ? "on" : ""}" data-star="${esc(c.id)}" title="Watchlist">${S.watch.has(c.id) ? "★" : "☆"}</td>
        <td class="num muted">${c.rank ?? ""}</td>
        <td><div class="coin-cell">${iconHTML(c)}<div><b>${esc(c.name)}</b><br><small>${esc(c.symbol)}</small></div></div></td>
        <td class="num price"><b>${fmtUSD(c.price)}</b></td>
        <td class="num ${pctCls(c.pct_1h)}">${fmtPct(c.pct_1h)}</td>
        <td class="num ${pctCls(c.pct_24h)}">${fmtPct(c.pct_24h)}</td>
        <td class="num ${pctCls(c.pct_7d)}">${fmtPct(c.pct_7d)}</td>
        <td class="num">${fmtBig(c.market_cap)}</td>
        <td class="num">${fmtBig(c.volume_24h)}</td>
        <td>${sparkSVG(c.sparkline)}</td></tr>`;
    }).join("");
    $("#marketsEmpty").hidden = rows.length > 0;
    $$("#markets th").forEach((th) => {
      th.classList.toggle("sorted", th.dataset.s === key);
      th.classList.toggle("asc", th.dataset.s === key && dir === 1);
    });
  }

  // --- main price chart ------------------------------------------------------
  function renderMainHeader(prev) {
    const c = S.byId.get(S.selected); if (!c) return;
    $("#mainCoinIcon").outerHTML = iconHTML(c).replace('class="coin-ico ', 'id="mainCoinIcon" class="coin-ico ');
    $("#mainCoinName").textContent = c.name;
    $("#mainCoinSym").textContent = c.symbol;
    const el = $("#mainPrice");
    el.textContent = fmtUSD(c.price);
    const old = prev?.get(c.id);
    if (old && old.price !== c.price) {
      el.classList.remove("flash-up", "flash-down"); void el.offsetWidth;
      el.classList.add(c.price > old.price ? "flash-up" : "flash-down");
      setTimeout(() => el.classList.remove("flash-up", "flash-down"), 900);
    }
  }

  function chartTheme() {
    return { ink: css("--ink"), ink2: css("--ink-2"), grid: css("--grid"), axis: css("--axis"), surface: css("--surface"), surface2: css("--surface-3") };
  }
  const crosshair = {
    id: "crosshair",
    afterDraw(chart) {
      const a = chart.tooltip?.getActiveElements?.();
      if (!a || !a.length) return;
      const x = a[0].element.x, { top, bottom } = chart.chartArea, ctx = chart.ctx;
      ctx.save(); ctx.strokeStyle = css("--axis"); ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke(); ctx.restore();
    },
  };
  function tooltipOpts(t) {
    return { backgroundColor: t.surface2, titleColor: t.ink, bodyColor: t.ink, borderColor: t.axis, borderWidth: 1,
             padding: 10, cornerRadius: 8, displayColors: true, boxPadding: 4, usePointStyle: true };
  }
  function timeTick(ms, spanH) {
    const d = new Date(ms);
    return spanH > 36 ? d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                      : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  function lineChart(canvas, pts, existing) {
    const t = chartTheme();
    const data = pts.map((p) => ({ x: p.ts * 1000, y: p.price }));
    const col = css("--s1");
    const spanH = data.length > 1 ? (data[data.length - 1].x - data[0].x) / 3.6e6 : 1;
    if (existing) existing.destroy();
    return new Chart(canvas, {
      type: "line",
      data: { datasets: [{ data, borderColor: col, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, pointHoverBorderWidth: 2,
        pointHoverBackgroundColor: col, pointHoverBorderColor: t.surface, tension: 0.25, fill: true,
        backgroundColor: (ctx) => {
          const { chartArea, ctx: c } = ctx.chart; if (!chartArea) return "transparent";
          const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
          g.addColorStop(0, col + "55"); g.addColorStop(1, col + "00"); return g;
        } }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 500 },
        interaction: { mode: "index", intersect: false },
        plugins: { legend: { display: false },
          tooltip: { ...tooltipOpts(t), displayColors: false,
            callbacks: { title: (i) => new Date(i[0].parsed.x).toLocaleString(), label: (i) => fmtUSD(i.parsed.y) } } },
        scales: {
          x: { type: "linear", min: data[0]?.x, max: data[data.length - 1]?.x, grid: { display: false }, border: { color: t.axis }, ticks: { color: t.ink2, maxTicksLimit: 7, maxRotation: 0, callback: (v) => timeTick(v, spanH) } },
          y: { position: "right", grid: { color: t.grid }, border: { display: false }, ticks: { color: t.ink2, maxTicksLimit: 6, callback: (v) => fmtUSD(v) } },
        },
      },
      plugins: [crosshair],
    });
  }

  async function loadPriceChart() {
    const id = S.selected; if (!id) return;
    const d = await api(`/api/history/${encodeURIComponent(id)}?hours=${S.rangeH}`);
    if (id !== S.selected) return;
    const pts = d.points;
    $("#priceEmpty").hidden = pts.length > 1;
    charts.price = lineChart($("#priceChart"), pts, charts.price);
    const delta = $("#mainDelta");
    if (pts.length > 1) {
      const ch = (pts[pts.length - 1].price / pts[0].price - 1) * 100;
      delta.className = "delta " + pctCls(ch); delta.textContent = fmtPct(ch);
      const span = (pts[pts.length - 1].ts - pts[0].ts) / 3600;
      $("#mainRangeNote").textContent = `over the last ${span < 1 ? Math.round(span * 60) + " min" : span.toFixed(1) + " h"} collected · ${pts.length} points`;
    } else { delta.textContent = ""; $("#mainRangeNote").textContent = ""; }
  }

  // --- coin picker ---------------------------------------------------------
  function renderPicker() {
    const q = $("#coinPickerSearch").value.toLowerCase();
    $("#coinPickerList").innerHTML = S.coins
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q))
      .map((c) => `<li data-id="${esc(c.id)}" class="${c.id === S.selected ? "on" : ""}">${iconHTML(c, "sm")}<b>${esc(c.symbol)}</b><span class="muted">${esc(c.name)}</span></li>`).join("");
  }
  function selectCoin(id) {
    S.selected = id; LS.set("selected", id);
    renderMainHeader(); loadPriceChart();
  }

  // --- performance across horizons (the notebook's seaborn catplot) ---------
  function slotFor(id) {
    if (S.perfSlots[id]) return S.perfSlots[id];
    const used = new Set(S.perfIds.filter((x) => x !== id).map((x) => S.perfSlots[x]));
    for (let s = 1; s <= MAX_PERF; s++) if (!used.has(s)) { S.perfSlots[id] = s; return s; }
    return 1;
  }
  function renderPerfChips() {
    $("#perfChips").innerHTML = S.coins.slice(0, 20).map((c) => {
      const on = S.perfIds.includes(c.id);
      const color = on ? `var(--s${slotFor(c.id)})` : "var(--ink-3)";
      return `<button class="chip-btn ${on ? "on" : ""}" data-id="${esc(c.id)}" style="--c:${color}" aria-pressed="${on}"><i></i>${esc(c.symbol)}</button>`;
    }).join("") + `<span class="muted small" style="align-self:center;margin-left:6px">pick up to ${MAX_PERF}</span>`;
  }
  async function loadPerf() {
    if (!S.perfIds.length) { charts.perf?.destroy(); charts.perf = null; $("#perfTable").innerHTML = ""; return; }
    const d = await api(`/api/changes?ids=${S.perfIds.map(encodeURIComponent).join(",")}`);
    const t = chartTheme();
    const keys = d.horizons;
    const byId = new Map(d.coins.map((c) => [c.id, c]));
    const series = S.perfIds.filter((id) => byId.has(id)).map((id) => ({ c: byId.get(id), color: css(`--s${slotFor(id)}`) }));
    LS.set("perf", S.perfIds); LS.set("perfSlots", S.perfSlots);
    charts.perf?.destroy();
    charts.perf = new Chart($("#perfChart"), {
      type: "line",
      data: { labels: keys, datasets: series.map(({ c, color }) => ({
        label: c.symbol, data: keys.map((k) => c["pct_" + k]), borderColor: color, backgroundColor: color,
        borderWidth: 2, pointRadius: 4, pointHoverRadius: 7, pointBorderColor: t.surface, pointBorderWidth: 2, spanGaps: true, tension: 0.2 })) },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 600 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: { ...tooltipOpts(t), itemSort: (a, b) => b.parsed.y - a.parsed.y,
            callbacks: { title: (i) => `Change over ${i[0].label}`, label: (i) => ` ${i.dataset.label}  ${i.parsed.y > 0 ? "+" : ""}${i.parsed.y.toFixed(2)}%` } },
        },
        scales: {
          x: { grid: { display: false }, border: { color: t.axis }, ticks: { color: t.ink2 } },
          y: { grid: { color: (c) => c.tick.value === 0 ? t.axis : t.grid, lineWidth: (c) => c.tick.value === 0 ? 1.5 : 1 }, border: { display: false },
               ticks: { color: t.ink2, callback: (v) => v + "%" } },
        },
      },
      plugins: [crosshair],
    });
    // accessible table view of the same numbers
    $("#perfTable").innerHTML = `<thead><tr><th>Coin</th>${keys.map((k) => `<th class="num">${k}</th>`).join("")}<th class="num">Samples</th></tr></thead><tbody>` +
      series.map(({ c }) => `<tr><td><b>${esc(c.symbol)}</b> <span class="muted">${esc(c.name)}</span></td>${keys.map((k) => `<td class="num ${pctCls(c["pct_" + k])}">${fmtPct(c["pct_" + k])}</td>`).join("")}<td class="num muted">${c.samples}</td></tr>`).join("") + "</tbody>";
  }

  // --- drawer -------------------------------------------------------------
  async function openDrawer(id, refresh = false) {
    const c = S.byId.get(id); if (!c) return;
    S.drawerId = id;
    const dr = $("#drawer");
    if (!refresh) { $("#scrim").hidden = false; dr.classList.add("open"); dr.setAttribute("aria-hidden", "false"); }
    $("#dIcon").outerHTML = iconHTML(c, "lg").replace('class="coin-ico ', 'id="dIcon" class="coin-ico ');
    $("#dName").textContent = c.name;
    $("#dSym").textContent = `${c.symbol} · rank #${c.rank}`;
    $("#dPrice").textContent = fmtUSD(c.price);
    const dd = $("#dDelta"); dd.className = "delta " + pctCls(c.pct_24h); dd.textContent = fmtPct(c.pct_24h) + " 24h";
    const star = $("#dStar"); star.textContent = S.watch.has(id) ? "★" : "☆"; star.classList.toggle("on", S.watch.has(id));
    const stats = [
      ["Market cap", fmtBig(c.market_cap)], ["Volume 24h", fmtBig(c.volume_24h)],
      ["Vol / Mcap", c.market_cap ? (c.volume_24h / c.market_cap * 100).toFixed(2) + "%" : "—"],
      ["Circulating", fmtNum(c.circulating_supply) + " " + c.symbol],
      ["Share of tracked cap", S.market ? (c.market_cap / S.market.total_market_cap * 100).toFixed(2) + "%" : "—"],
      ["Last update", c.ts ? fmtTime(c.ts) : "—"],
    ];
    $("#dStats").innerHTML = stats.map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join("");
    const hz = [["1h", c.pct_1h], ["24h", c.pct_24h], ["7d", c.pct_7d], ["30d", c.pct_30d], ["60d", c.pct_60d], ["90d", c.pct_90d]].filter(([, v]) => v != null);
    const mx = Math.max(1, ...hz.map(([, v]) => Math.abs(v)));
    $("#dBars").innerHTML = hz.map(([k, v]) => {
      const w = Math.abs(v) / mx * 50;
      return `<div class="hbar"><span class="muted">${k}</span><div class="track"><span class="fill" style="${v >= 0 ? `left:50%` : `left:${50 - w}%`};width:${w}%;background:var(${v >= 0 ? "--up" : "--down"})"></span></div><span class="v ${pctCls(v)}">${fmtPct(v)}</span></div>`;
    }).join("");
    $("#dSupply").innerHTML = c.max_supply
      ? `<div class="track"><span style="width:${Math.min(100, c.circulating_supply / c.max_supply * 100)}%"></span></div><p>${fmtNum(c.circulating_supply)} of ${fmtNum(c.max_supply)} ${esc(c.symbol)} in circulation (${(c.circulating_supply / c.max_supply * 100).toFixed(1)}%)</p>`
      : `<p>${fmtNum(c.circulating_supply)} ${esc(c.symbol)} circulating · no fixed max supply</p>`;
    const d = await api(`/api/history/${encodeURIComponent(id)}?hours=0`);
    if (S.drawerId !== id) return;
    charts.drawer = lineChart($("#dChart"), d.points, charts.drawer);
  }
  function closeDrawer() {
    S.drawerId = null;
    $("#drawer").classList.remove("open"); $("#drawer").setAttribute("aria-hidden", "true");
    $("#scrim").hidden = true;
  }
  function toggleWatch(id) {
    S.watch.has(id) ? S.watch.delete(id) : S.watch.add(id);
    LS.set("watch", [...S.watch]);
    toast(S.watch.has(id) ? `★ Added ${S.byId.get(id)?.symbol} to watchlist` : `Removed ${S.byId.get(id)?.symbol} from watchlist`);
    renderTable();
    if (S.drawerId === id) { const s = $("#dStar"); s.textContent = S.watch.has(id) ? "★" : "☆"; s.classList.toggle("on", S.watch.has(id)); }
  }

  // --- status / pipeline -----------------------------------------------------
  function renderStatus() {
    const st = S.status; if (!st) return;
    $("#providerChip").textContent = "Source: " + st.provider_label;
    $("#kpiRows").textContent = (st.stats.rows || 0).toLocaleString() + " rows";
    $("#kpiRuns").textContent = `${st.stats.ok || 0} runs ok · ${st.stats.errors || 0} failed · every ${st.interval}s`;
    $("#pipeMeta").textContent = st.last_run ? `last success ${ago(st.last_run.ts)} · avg ${Math.round(st.stats.avg_ms || 0)} ms` : "waiting for first run";
    $("#pauseIcon").innerHTML = st.paused ? '<path d="M7 5l12 7-12 7z"/>' : '<path d="M9 5v14M15 5v14"/>';
    $("#pauseBtn").title = st.paused ? "Resume scheduled runs" : "Pause scheduled runs";
    const body = $("#runLog tbody");
    const lastShown = +body.dataset.last || 0;
    body.innerHTML = st.runs.slice(0, 10).map((r) => `<tr class="${r.id > lastShown && lastShown ? "new" : ""}">
      <td>#${r.id}</td><td>${fmtTime(r.ts)}</td><td><span class="muted">${r.trigger}</span></td>
      <td>${r.status === "ok" ? '<span class="badge ok">✓ ok</span>' : `<span class="badge err" title="${esc(r.error)}">✕ error</span>`}</td>
      <td class="num">${r.coins}</td><td class="num">${r.duration_ms} ms</td></tr>`).join("");
    body.dataset.last = st.runs[0]?.id || 0;
    setLive(st.paused ? "paused" : "on");
  }
  function setLive(mode, text) {
    const p = $("#livePill");
    p.className = "live-pill " + ({ on: "on", busy: "busy", err: "err", paused: "" }[mode] || "");
    $("#liveText").textContent = text || ({ on: "Live", busy: "Fetching…", err: "Disconnected", paused: "Paused" }[mode]);
  }
  function tickCountdown() {
    const st = S.status; if (!st) return;
    const left = Math.max(0, S.nextRunAt - Date.now() / 1000);
    $("#countdownText").textContent = st.paused ? "II" : Math.ceil(left);
    const frac = st.paused ? 0 : left / st.interval;
    $("#countdownRing").style.strokeDashoffset = (94.25 * (1 - frac)).toFixed(2);
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function animatePipeline(upTo) {
    const stages = $$(".stage");
    const pipe = $("#pipeline");
    pipe.classList.add("go");
    for (let i = 0; i < stages.length; i++) {
      if (upTo != null && i > upTo) break;
      stages.forEach((s, j) => { s.classList.toggle("active", j === i); s.classList.toggle("done", j < i); });
      await sleep(380);
    }
    if (upTo == null) {
      stages.forEach((s) => { s.classList.remove("active"); s.classList.add("done"); });
      pipe.classList.remove("go");
      setTimeout(() => stages.forEach((s) => s.classList.remove("done")), 2500);
    }
  }

  // --- toasts --------------------------------------------------------------
  function toast(msg, kind = "") {
    const el = document.createElement("div");
    el.className = "toast " + kind; el.innerHTML = msg;
    $("#toasts").appendChild(el);
    setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 300); }, 3200);
  }

  // --- live updates (Server-Sent Events) -----------------------------------
  function connectStream() {
    const es = new EventSource("/api/stream");
    es.onopen = () => setLive(S.status?.paused ? "paused" : "on");
    es.onerror = () => setLive("err");
    es.onmessage = async (m) => {
      const ev = JSON.parse(m.data);
      if (ev.type === "run_started") {
        setLive("busy"); $("#fetchBtn").classList.add("spinning");
        animatePipeline(0);
      } else if (ev.type === "run_finished") {
        $("#fetchBtn").classList.remove("spinning");
        if (ev.status === "ok") {
          animatePipeline();
          await Promise.all([loadLatest(), loadStatus()]);
          toast(`<span class="up">✓</span> Run #${ev.run_id}: ${ev.coins} coins loaded in ${ev.duration_ms} ms`);
        } else {
          $("#pipeline").classList.remove("go"); $$(".stage").forEach((s) => s.classList.remove("active"));
          await loadStatus();
          toast(`<span class="down">✕</span> Pipeline run failed: ${esc(ev.error)}`, "err");
        }
      } else if (ev.type === "status") {
        loadStatus();
      }
    };
  }

  // --- events -------------------------------------------------------------
  function bind() {
    $("#fetchBtn").onclick = () => { $("#fetchBtn").classList.add("spinning"); api("/api/fetch", { method: "POST" }); };
    $("#pauseBtn").onclick = async () => {
      await api("/api/pause", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused: !S.status?.paused }) });
      await loadStatus(); toast(S.status.paused ? "Scheduled runs paused" : "Scheduled runs resumed");
    };
    $("#themeBtn").onclick = () => {
      const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = t; LS.set("theme", t);
      renderHeatmap(); loadPriceChart(); loadPerf(); if (S.drawerId) openDrawer(S.drawerId, true);
    };
    // range + heat + filter + view segments
    $("#rangeSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; segOn(b); S.rangeH = +b.dataset.h; loadPriceChart(); };
    $("#heatSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; segOn(b); S.heatKey = b.dataset.k; renderHeatmap(); };
    $("#filterSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; segOn(b); S.filter = b.dataset.f; renderTable(); };
    $("#perfView").onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return; segOn(b);
      $("#perfChartBox").hidden = b.dataset.v !== "chart"; $("#perfTableBox").hidden = b.dataset.v !== "table";
    };
    $("#perfChips").onclick = (e) => {
      const b = e.target.closest(".chip-btn"); if (!b) return;
      const id = b.dataset.id;
      if (S.perfIds.includes(id)) { S.perfIds = S.perfIds.filter((x) => x !== id); delete S.perfSlots[id]; }
      else if (S.perfIds.length >= MAX_PERF) { toast(`Compare up to ${MAX_PERF} coins at once`); return; }
      else { S.perfIds.push(id); slotFor(id); }
      renderPerfChips(); loadPerf();
    };
    // table
    $("#markets thead").onclick = (e) => {
      const th = e.target.closest("th[data-s]"); if (!th) return;
      const k = th.dataset.s;
      S.sort = S.sort.key === k ? { key: k, dir: -S.sort.dir } : { key: k, dir: ["rank", "name"].includes(k) ? 1 : -1 };
      renderTable();
    };
    $("#marketsBody").onclick = (e) => {
      const star = e.target.closest("[data-star]");
      if (star) { toggleWatch(star.dataset.star); return; }
      const tr = e.target.closest("tr[data-id]"); if (tr) openDrawer(tr.dataset.id);
    };
    $("#search").oninput = (e) => { S.search = e.target.value; renderTable(); };
    // click-through from movers / ticker / heatmap
    for (const sel of ["#gainers", "#losers", "#tickerTrack", "#heatmap"])
      $(sel).addEventListener("click", (e) => { const el = e.target.closest("[data-id]"); if (el) openDrawer(el.dataset.id); });
    // picker
    $("#coinPickerBtn").onclick = (e) => {
      e.stopPropagation(); const m = $("#coinPickerMenu"); m.hidden = !m.hidden;
      if (!m.hidden) { $("#coinPickerSearch").value = ""; renderPicker(); $("#coinPickerSearch").focus(); }
    };
    $("#coinPickerSearch").oninput = renderPicker;
    $("#coinPickerList").onclick = (e) => { const li = e.target.closest("li"); if (!li) return; selectCoin(li.dataset.id); $("#coinPickerMenu").hidden = true; };
    document.addEventListener("click", (e) => { if (!e.target.closest(".coin-select")) $("#coinPickerMenu").hidden = true; });
    // converter
    $("#convAmount").oninput = updateConverter; $("#convCoin").onchange = updateConverter;
    // drawer
    $("#dClose").onclick = closeDrawer; $("#scrim").onclick = closeDrawer;
    $("#dStar").onclick = () => S.drawerId && toggleWatch(S.drawerId);
    // keyboard
    document.addEventListener("keydown", (e) => {
      const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
      if (e.key === "Escape") { closeDrawer(); $("#coinPickerMenu").hidden = true; document.activeElement.blur(); }
      if (typing) return;
      if (e.key === "/") { e.preventDefault(); $("#search").focus(); }
      if (e.key.toLowerCase() === "r") $("#fetchBtn").click();
    });
    let rt; window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(renderHeatmap, 150); });
  }
  const segOn = (b) => { $$("button", b.parentElement).forEach((x) => x.classList.toggle("on", x === b)); };

  // --- boot -------------------------------------------------------------
  async function boot() {
    document.documentElement.dataset.theme = LS.get("theme", "dark");
    Chart.defaults.font.family = css("--font");
    Chart.defaults.font.size = 12;
    bind();
    try { await Promise.all([loadStatus(), loadLatest()]); }
    catch (e) { setLive("err"); toast("Could not reach the API: " + esc(e.message), "err"); }
    if (!S.coins.length) toast("Waiting for the first pipeline run…");
    connectStream();
    setInterval(tickCountdown, 1000);
    setInterval(() => loadStatus().catch(() => {}), 20000);
  }
  boot();
})();
