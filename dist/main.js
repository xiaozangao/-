// ═══════════════════════════════════════════════════════════════════
// Shared State & Utils
// ═══════════════════════════════════════════════════════════════════

const PAGES = ["trapezoid", "hoof", "butterfly", "triangle", "wind", "clock"];
let currentMode = "trapezoid";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// Tauri invoke
async function invokeTauri(cmd, args) {
  if (window.__TAURI__) {
    return window.__TAURI__.core.invoke(cmd, args);
  }
  throw new Error("Tauri API not available.");
}

// Toast
const toastEl = $("#toast");
let toastTimer = null;
function showToast(msg, type = "") {
  toastEl.textContent = msg;
  toastEl.className = "toast " + type;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.className = "toast hidden";
  }, 2500);
}

// Math helpers
function midPt(p1, p2) {
  return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
}
function normVec(dx, dy) {
  const len = Math.hypot(dx, dy);
  return len > 0 ? { nx: dx / len, ny: dy / len } : { nx: 0, ny: 0 };
}
function offsetFromCenter(p, eStart, eEnd, center, dist) {
  const { nx, ny } = normVec(eEnd.x - eStart.x, eEnd.y - eStart.y);
  const px = -ny, py = nx;
  const t1x = p.x + px * dist - center.x, t1y = p.y + py * dist - center.y;
  const t2x = p.x - px * dist - center.x, t2y = p.y - py * dist - center.y;
  return t1x * t1x + t1y * t1y > t2x * t2x + t2y * t2y
    ? { x: p.x + px * dist, y: p.y + py * dist }
    : { x: p.x - px * dist, y: p.y - py * dist };
}
function vertexLabelOff(v, center, d = 16) {
  const { nx, ny } = normVec(v.x - center.x, v.y - center.y);
  return { x: v.x + nx * d, y: v.y + ny * d };
}

// ═══════════════════════════════════════════════════════════════════
// Sidebar
// ═══════════════════════════════════════════════════════════════════

const sidebar = $("#sidebar");
const sidebarOverlay = $("#sidebar-overlay");
const btnMenu = $("#btn-menu");
const topbarTitle = $("#topbar-title");

const TITLE_MAP = {
  trapezoid: "梯形求解器",
  hoof: "猪蹄形求解器",
  butterfly: "蝴蝶型求解器",
  triangle: "三角形航向",
  wind: "风向计算",
  clock: "时钟航向",
};

function openSidebar() {
  sidebar.classList.remove("hidden");
  sidebarOverlay.classList.remove("hidden");
}
function closeSidebar() {
  sidebar.classList.add("hidden");
  sidebarOverlay.classList.add("hidden");
}

function switchToMode(mode) {
  if (mode === currentMode) { closeSidebar(); return; }
  currentMode = mode;
  $$(".sidebar-item").forEach((i) => i.classList.remove("active"));
  const item = document.querySelector(`.sidebar-item[data-mode="${mode}"]`);
  if (item) item.classList.add("active");

  PAGES.forEach((p) => {
    const el = $(`#page-${p}`);
    if (el) el.classList.toggle("hidden", p !== mode);
  });

  topbarTitle.textContent = TITLE_MAP[mode] || mode;
  closeSidebar();

  // Auto-trigger page-specific init
  if (mode === "hoof") {
    if (hoofResult) renderHoofSVG();
    else hoofSolve();
  }
  if (mode === "butterfly") {
    bfFitToView();
    bfLayout();
  }
  if (mode === "clock") {
    clockCalc();
  }
}

btnMenu.addEventListener("click", () => {
  if (sidebar.classList.contains("hidden")) openSidebar();
  else closeSidebar();
});
sidebarOverlay.addEventListener("click", closeSidebar);

$$(".sidebar-item").forEach((item) => {
  item.addEventListener("click", () => {
    switchToMode(item.dataset.mode);
  });
});

// Cycle page (End key via Tauri event)
// BUG FIX: Do NOT cycle pages if in disguise mode
function cyclePage() {
  if (disguised) return; // ← FIX: ignore End key during disguise
  const idx = PAGES.indexOf(currentMode);
  const next = PAGES[(idx + 1) % PAGES.length];
  switchToMode(next);
}

// Listen for cycle-page event from Tauri backend
if (window.__TAURI__ && window.__TAURI__.event) {
  window.__TAURI__.event.listen("cycle-page", () => {
    cyclePage();
  });
}

// ═══════════════════════════════════════════════════════════════════
// Trapezoid Calculator
// ═══════════════════════════════════════════════════════════════════

let tResult = null;
let tFlipH = false;
let tFlipV = false;

const tFields = ["a", "b", "h", "c", "delta", "gamma"];
const tInputs = {};
tFields.forEach((k) => (tInputs[k] = $(`#t-${k}`)));

const tSvg = $("#t-svg");
const tCanvas = $("#t-canvas");

// Solve
async function trapezoidSolve() {
  const input = {};
  tFields.forEach((k) => {
    const v = tInputs[k].value.trim();
    input[k] = v === "" ? null : parseFloat(v);
  });
  try {
    const resp = await invokeTauri("solve_trapezoid", { input });
    tResult = resp;
    tFields.forEach((k) => (tInputs[k].value = tResult[k].toFixed(4)));
    $("#t-flipH").disabled = false;
    $("#t-flipV").disabled = false;
    showToast("求解成功", "success");
    renderTrapezoidSVG();
  } catch (e) {
    showToast(String(e), "error");
  }
}

// Clear
function trapezoidClear() {
  tFields.forEach((k) => (tInputs[k].value = ""));
  tResult = null;
  tFlipH = false;
  tFlipV = false;
  $("#t-flipH").disabled = true;
  $("#t-flipV").disabled = true;
  $("#t-flipH").classList.remove("active");
  $("#t-flipV").classList.remove("active");
  renderTrapezoidEmpty();
}

// SVG rendering
function renderTrapezoidEmpty() {
  const w = tCanvas.clientWidth;
  const h = tCanvas.clientHeight;
  tSvg.innerHTML = `<text class="empty-text" x="${w / 2}" y="${h / 2}" text-anchor="middle" dominant-baseline="central">求解后将在此显示梯形图示</text>`;
}

function renderTrapezoidSVG() {
  if (!tResult) return renderTrapezoidEmpty();
  const { a, b, h, c: cVal, delta, gamma, x } = tResult;
  const W = tCanvas.clientWidth, H = tCanvas.clientHeight;
  if (W < 10 || H < 10) return;

  const canA = { x: 0, y: h }, canB = { x: 0, y: 0 };
  const canC = { x: a, y: 0 }, canD = { x: b, y: h };
  const mX = Math.max(a, b), mY = h, mW = mX, mH = mY;

  function flip(p) {
    let { x: fx, y: fy } = p;
    if (tFlipH) fx = mX - fx;
    if (tFlipV) fy = mY - fy;
    return { x: fx, y: fy };
  }

  const vA = flip(canA), vB = flip(canB), vC = flip(canC), vD = flip(canD);
  const pad = 50;
  const scale = mW > 0 && mH > 0 ? Math.min((W - pad * 2) / mW, (H - pad * 2) / mH) : 1;
  const ox = (W - mW * scale) / 2, oy = (H - mH * scale) / 2;
  function toSVG(p) { return { x: ox + p.x * scale, y: oy + p.y * scale }; }

  const sA = toSVG(vA), sB = toSVG(vB), sC = toSVG(vC), sD = toSVG(vD);
  const center = midPt(midPt(sA, sC), midPt(sB, sD));
  const isRect = x < 1e-6;

  let s = "";
  s += `<polygon points="${sA.x},${sA.y} ${sB.x},${sB.y} ${sC.x},${sC.y} ${sD.x},${sD.y}" fill="rgba(200,220,255,0.35)" stroke="#1e5ac8" stroke-width="2" stroke-linejoin="round"/>`;
  s += rightAngleMark(sA, sB, sD);
  s += rightAngleMark(sB, sA, sC);
  s += angleArc(sC, sB, sD, gamma, `γ=${gamma.toFixed(1)}°`, center);
  s += angleArc(sD, sC, sA, delta, `δ=${delta.toFixed(1)}°`, center);
  s += edgeLabel(sB, sC, `a=${a.toFixed(2)}m`, center);
  s += edgeLabel(sA, sD, `b=${b.toFixed(2)}m`, center);
  s += edgeLabel(sA, sB, `h=${h.toFixed(2)}m`, center);
  s += edgeLabel(sC, sD, isRect ? `h=${h.toFixed(2)}m` : `c=${cVal.toFixed(2)}m`, center);
  ["A","B","C","D"].forEach((name, i) => {
    const v = [sA, sB, sC, sD][i];
    const lp = vertexLabelOff(v, center, 16);
    s += `<text x="${lp.x}" y="${lp.y}" text-anchor="middle" dominant-baseline="central" fill="#282828" font-size="13" font-weight="bold" font-family="system-ui,sans-serif">${name}</text>`;
  });
  tSvg.innerHTML = s;
}

// SVG helpers (shared)
function rightAngleMark(vertex, p1, p2) {
  const ms = 7;
  const { nx: n1x, ny: n1y } = normVec(p1.x - vertex.x, p1.y - vertex.y);
  const { nx: n2x, ny: n2y } = normVec(p2.x - vertex.x, p2.y - vertex.y);
  const c1 = { x: vertex.x + n1x * ms, y: vertex.y + n1y * ms };
  const c2 = { x: vertex.x + n1x * ms + n2x * ms, y: vertex.y + n1y * ms + n2y * ms };
  const c3 = { x: vertex.x + n2x * ms, y: vertex.y + n2y * ms };
  return `<polyline points="${c1.x},${c1.y} ${c2.x},${c2.y} ${c3.x},${c3.y}" fill="none" stroke="#1e5ac8" stroke-width="1.5"/>`;
}

function angleArc(vertex, p1, p2, angleDeg, label, center) {
  const arcR = 20;
  const v1 = { x: p1.x - vertex.x, y: p1.y - vertex.y };
  const v2 = { x: p2.x - vertex.x, y: p2.y - vertex.y };
  const startRad = Math.atan2(-v1.y, v1.x);
  const endRad = Math.atan2(-v2.y, v2.x);
  let spanCCW = ((endRad - startRad) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  let spanCW = ((startRad - endRad) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  const midCCW = { x: vertex.x + arcR * Math.cos(startRad + spanCCW / 2), y: vertex.y - arcR * Math.sin(startRad + spanCCW / 2) };
  const midCW = { x: vertex.x + arcR * Math.cos(startRad - spanCW / 2), y: vertex.y - arcR * Math.sin(startRad - spanCW / 2) };
  const dCCW = (midCCW.x - center.x) ** 2 + (midCCW.y - center.y) ** 2;
  const dCW = (midCW.x - center.x) ** 2 + (midCW.y - center.y) ** 2;
  const spanRad = dCCW < dCW ? spanCCW : -spanCW;
  const numSteps = Math.max(Math.round(Math.abs(angleDeg) / 5), 2);
  const pts = [];
  for (let i = 0; i <= numSteps; i++) {
    const r = startRad + spanRad * (i / numSteps);
    pts.push(`${vertex.x + arcR * Math.cos(r)},${vertex.y - arcR * Math.sin(r)}`);
  }
  const biR = startRad + spanRad / 2;
  const td = arcR + 14;
  const tx = vertex.x + td * Math.cos(biR);
  const ty = vertex.y - td * Math.sin(biR);
  return `<polyline points="${pts.join(" ")}" fill="none" stroke="#dc5020" stroke-width="1.5"/>
    <text x="${tx}" y="${ty}" text-anchor="middle" dominant-baseline="central" fill="#dc5020" font-size="10" font-family="Consolas,monospace">${label}</text>`;
}

function edgeLabel(p1, p2, label, center) {
  const m = midPt(p1, p2);
  const pos = offsetFromCenter(m, p1, p2, center, 16);
  let angle = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
  if (angle > 90) angle -= 180;
  if (angle < -90) angle += 180;
  return `<text x="${pos.x}" y="${pos.y}" text-anchor="middle" dominant-baseline="central" fill="#282828" font-size="10" font-family="Consolas,monospace" transform="rotate(${angle},${pos.x},${pos.y})">${label}</text>`;
}

// Trapezoid event handlers
$("#t-solve").addEventListener("click", trapezoidSolve);
$("#t-clear").addEventListener("click", trapezoidClear);
$("#t-flipH").addEventListener("click", () => { tFlipH = !tFlipH; $("#t-flipH").classList.toggle("active", tFlipH); renderTrapezoidSVG(); });
$("#t-flipV").addEventListener("click", () => { tFlipV = !tFlipV; $("#t-flipV").classList.toggle("active", tFlipV); renderTrapezoidSVG(); });

// ═══════════════════════════════════════════════════════════════════
// Hoof (猪蹄形) Calculator
// ═══════════════════════════════════════════════════════════════════

let hoofResult = null;
let hoofSelectedStart = null;
let hoofSelectedEnd = null;
let hoofScreenPts = {};
let hoofMathPts = {};

const hSvg = $("#h-svg");
const hCanvas = $("#h-canvas");
const hInfo = $("#h-info");

const hInputIds = ["W", "L12", "H", "L34", "L24", "a3", "a4", "a2"];
const hInputs = {};
hInputIds.forEach((k) => (hInputs[k] = $(`#h-${k}`)));

// Parse value (strip m, °, 度)
function hParse(text) {
  try {
    const clean = text.replace(/m|°|度/g, "").trim();
    if (clean === "" || clean === ".") return null;
    return parseFloat(clean);
  } catch { return null; }
}

function hFormat(val, isAngle = false) {
  if (val === null || val === undefined) return "";
  return isAngle ? `${val.toFixed(2)}°` : `${val.toFixed(2)}m`;
}

// Solve
async function hoofSolve() {
  const input = {
    w: hParse(hInputs.W.value),
    l12: hParse(hInputs.L12.value),
    h: hParse(hInputs.H.value),
    l34: hParse(hInputs.L34.value),
    l24: hParse(hInputs.L24.value),
    a3: hParse(hInputs.a3.value),
    a4: hParse(hInputs.a4.value),
    a2: hParse(hInputs.a2.value),
  };
  try {
    const resp = await invokeTauri("solve_hoof", { input });
    hoofResult = resp;

    // Update inputs
    hInputs.W.value = hFormat(resp.w);
    hInputs.L12.value = hFormat(resp.l12);
    hInputs.H.value = hFormat(resp.h);
    hInputs.L34.value = hFormat(resp.l34);
    hInputs.L24.value = hFormat(resp.l24);
    hInputs.a3.value = hFormat(resp.a3, true);
    hInputs.a4.value = hFormat(resp.a4, true);
    hInputs.a2.value = hFormat(resp.a2, true);

    showToast("求解成功", "success");
    renderHoofSVG();
  } catch (e) {
    showToast(String(e), "error");
  }
}

// Render SVG
function renderHoofSVG() {
  if (!hoofResult) {
    const w = hCanvas.clientWidth, h = hCanvas.clientHeight;
    hSvg.innerHTML = `<text class="empty-text" x="${w / 2}" y="${h / 2}" text-anchor="middle" dominant-baseline="central">点击「一键计算」显示猪蹄形</text>`;
    return;
  }

  const { w, l12, h, x4, y4 } = hoofResult;
  const W = hCanvas.clientWidth, H = hCanvas.clientHeight;
  if (W < 10 || H < 10) return;

  // Math coords (y-up):
  //   1=(0,0), 2=(L12,0), 5=(0,H), 3=(W,H), 4=(x4,y4)
  // Left side 1→5 is vertical (right angle at 1 and 5)
  // When L12=W, reduces to rectangular case
  const mathPts = {
    "1": { x: 0, y: 0 },
    "2": { x: l12, y: 0 },
    "3": { x: w, y: h },
    "4": { x: x4, y: y4 },
    "5": { x: 0, y: h },
  };
  hoofMathPts = mathPts;

  // Scale to fit (y-up to SVG y-down)
  const maxW = Math.max(w, l12, x4, 0.01);
  const leftPad = 75, rightPad = 80, topPad = 35, bottomPad = 65;
  const availW = W - leftPad - rightPad;
  const availH = H - topPad - bottomPad;
  const scale = Math.min(availW / maxW, availH / Math.max(h, 0.01), 80);
  const offsetX = leftPad + (availW - maxW * scale) / 2;
  const offsetY = topPad + (availH - h * scale) / 2 + h * scale;

  function toScreen(x, y) {
    return { x: offsetX + x * scale, y: offsetY - y * scale };
  }

  const screenPts = {};
  for (const [name, pt] of Object.entries(mathPts)) {
    screenPts[name] = toScreen(pt.x, pt.y);
  }
  hoofScreenPts = screenPts;

  const p1 = screenPts["1"], p2 = screenPts["2"], p3 = screenPts["3"];
  const p4 = screenPts["4"], p5 = screenPts["5"];

  let s = "";

  // Filled shape: 5→3→4→2→1 (closed)
  s += `<polygon points="${p5.x},${p5.y} ${p3.x},${p3.y} ${p4.x},${p4.y} ${p2.x},${p2.y} ${p1.x},${p1.y}" fill="rgba(200,220,255,0.35)" stroke="#1e5ac8" stroke-width="2" stroke-linejoin="round"/>`;

  // Right angle marks at vertex 5 (between 5→3 and 5→1) and vertex 1 (between 1→5 and 1→2)
  s += rightAngleMark(p5, p3, p1);
  s += rightAngleMark(p1, p5, p2);

  // Selection line
  if (hoofSelectedStart && hoofSelectedEnd && hoofSelectedStart !== hoofSelectedEnd) {
    const ps = screenPts[hoofSelectedStart];
    const pe = screenPts[hoofSelectedEnd];
    s += `<line x1="${ps.x}" y1="${ps.y}" x2="${pe.x}" y2="${pe.y}" stroke="#ff5a14" stroke-width="2.5"/>`;
    // Arrow
    const ang = Math.atan2(pe.y - ps.y, pe.x - ps.x);
    const as = 10;
    const ap1 = { x: pe.x - Math.cos(ang - Math.PI / 6) * as, y: pe.y - Math.sin(ang - Math.PI / 6) * as };
    const ap2 = { x: pe.x - Math.cos(ang + Math.PI / 6) * as, y: pe.y - Math.sin(ang + Math.PI / 6) * as };
    s += `<polygon points="${pe.x},${pe.y} ${ap1.x},${ap1.y} ${ap2.x},${ap2.y}" fill="#ff5a14"/>`;
  }

  // Vertex dots and labels
  const offsets = {
    "1": { dx: -18, dy: 10 },
    "2": { dx: 12, dy: 10 },
    "3": { dx: 12, dy: -10 },
    "4": { dx: 12, dy: 0 },
    "5": { dx: -18, dy: -10 },
  };
  for (const [name, pt] of Object.entries(screenPts)) {
    const isSelected = name === hoofSelectedStart || name === hoofSelectedEnd;
    const r = isSelected ? 6 : 4;
    const fill = isSelected ? "#ff5a14" : "#3278e6";
    s += `<circle cx="${pt.x}" cy="${pt.y}" r="${r}" fill="${fill}" stroke="#fff" stroke-width="1"/>`;
    const off = offsets[name] || { dx: 8, dy: -8 };
    s += `<text x="${pt.x + off.dx}" y="${pt.y + off.dy}" fill="#282828" font-size="11" font-weight="bold" font-family="system-ui,sans-serif">${name}</text>`;
  }

  hSvg.innerHTML = s;

  // Position floating inputs
  positionHoofInputs(p1, p2, p3, p4, p5);
}

function positionHoofInputs(p1, p2, p3, p4, p5) {
  function moveCenter(el, x, y) {
    el.style.left = (x - 30) + "px";
    el.style.top = (y - 10) + "px";
  }

  // W (top width): between p5 and p3, above
  const wMid = midPt(p5, p3);
  moveCenter(hInputs.W, wMid.x, wMid.y - 22);

  // L12 (bottom width): between p1 and p2, below
  const l12Mid = midPt(p1, p2);
  moveCenter(hInputs.L12, l12Mid.x, l12Mid.y + 22);

  // H: left side between p5 and p1, left offset
  const hMid = midPt(p5, p1);
  moveCenter(hInputs.H, hMid.x - 48, hMid.y);

  // L34: between p3 and p4
  const l34Mid = midPt(p3, p4);
  moveCenter(hInputs.L34, l34Mid.x + 42, l34Mid.y);

  // L24: between p4 and p2
  const l24Mid = midPt(p4, p2);
  moveCenter(hInputs.L24, l24Mid.x + 42, l24Mid.y);

  // a3: near vertex 3
  moveCenter(hInputs.a3, p3.x + 38, p3.y - 22);

  // a4: near vertex 4
  moveCenter(hInputs.a4, p4.x + 42, p4.y);

  // a2: near vertex 2
  moveCenter(hInputs.a2, p2.x + 38, p2.y + 22);
}

// Mouse interaction for hoof
hCanvas.addEventListener("click", (e) => {
  if (!hoofScreenPts || Object.keys(hoofScreenPts).length === 0) return;
  // Check if click was on an input
  if (e.target.classList.contains("hoof-input")) return;

  const rect = hCanvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;

  // Find nearest vertex
  let minDist = 25;
  let best = null;
  for (const [name, pt] of Object.entries(hoofScreenPts)) {
    const d = Math.hypot(mx - pt.x, my - pt.y);
    if (d < minDist) { minDist = d; best = name; }
  }

  if (best === null) return;

  if (hoofSelectedStart === null) {
    hoofSelectedStart = best;
    hoofSelectedEnd = null;
  } else if (hoofSelectedEnd === null) {
    if (best !== hoofSelectedStart) hoofSelectedEnd = best;
  } else {
    hoofSelectedStart = best;
    hoofSelectedEnd = null;
  }

  updateHoofSelectionInfo();
  renderHoofSVG();
});

hCanvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  hoofSelectedStart = null;
  hoofSelectedEnd = null;
  updateHoofSelectionInfo();
  renderHoofSVG();
});

function updateHoofSelectionInfo() {
  if (hoofSelectedStart === null) {
    hInfo.textContent = "提示：点击两点看航向 (右键清空)";
  } else if (hoofSelectedEnd && hoofSelectedStart !== hoofSelectedEnd) {
    const p1 = hoofMathPts[hoofSelectedStart];
    const p2 = hoofMathPts[hoofSelectedEnd];
    const dx = p2.x - p1.x, dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy);
    const bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    hInfo.textContent = `${hoofSelectedStart}→${hoofSelectedEnd}: ${dist.toFixed(1)}m, ${bearing.toFixed(1)}°`;
  } else {
    hInfo.textContent = `起点: ${hoofSelectedStart} (选终点)`;
  }
}

// Hoof event handlers
$("#h-solve").addEventListener("click", hoofSolve);

// Hoof clear function
function hoofClear() {
  hInputIds.forEach((k) => (hInputs[k].value = ""));
  hoofResult = null;
  hoofSelectedStart = null;
  hoofSelectedEnd = null;
  renderHoofSVG();
  hInfo.textContent = "提示：点击两点看航向 (右键清空)";
}
$("#h-clear").addEventListener("click", hoofClear);

// ═══════════════════════════════════════════════════════════════════
// Butterfly (蝴蝶型) Calculator — Matches original GitHub project
// ═══════════════════════════════════════════════════════════════════

const BF_FIELD_LABELS = {
  edge41: '边41', edge23: '边23', edge43: '边43', edge12: '边12',
  edge13_full: '边13全',
  angle1: '角1', angle2: '角2', angle3: '角3', angle4: '角4',
  angleC: '中C',
  seg4C: '4C', seg2C: '2C', seg1C: '1C', seg3C: '3C',
};
const BF_FIELD_NAMES = Object.keys(BF_FIELD_LABELS);
const BF_ANGLE_FIELDS = new Set(['angle1','angle2','angle3','angle4','angleC']);
const BF_VERTEX_NAMES = ['1', '2', '3', '4', 'C'];

const bfState = {
  geometry: null,       // { w, x4, y4, x2, y2 } from solve result
  values: {},           // { fieldName: '100' } raw number string
  autoFilled: new Set(),
  axisAligned: true,
  locked: false,
  view: { scale: 1, cx: 0, cy: 0 },
  selectedStart: null,
  selectedEnd: null,
  panLast: null,
};
let bfMathPts = {};
let bfScreenPts = {};

const bfSvg = $("#bf-svg");
const bfCanvas = $("#bf-canvas");
const bfOverlay = $("#bf-inputs-overlay");
const bfInfo = $("#bf-info");
const bfAxisCheck = $("#bf-axis");
const bfTip = $("#bf-tip");
const bfStatus = $("#bf-status");

// Build input elements dynamically (matching original app.js)
const bfInputEls = {};
const bfWrapEls = {};

function bfBuildInputs() {
  for (const f of BF_FIELD_NAMES) {
    const wrap = document.createElement('div');
    wrap.className = 'bf-input-wrap';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.placeholder = BF_FIELD_LABELS[f];
    inp.dataset.field = f;
    inp.addEventListener('mousedown', bfOnInputMouseDown);
    inp.addEventListener('dblclick', bfOnInputDblClick);
    inp.addEventListener('focus', bfOnInputFocus);
    inp.addEventListener('blur', bfOnInputBlur);
    inp.addEventListener('input', bfOnInputChange);
    wrap.appendChild(inp);
    bfOverlay.appendChild(wrap);
    bfInputEls[f] = inp;
    bfWrapEls[f] = wrap;
  }
}

function bfOnInputMouseDown(e) {
  if (bfState.locked) e.preventDefault();
}
function bfOnInputDblClick(e) {
  if (bfState.locked) {
    e.target.focus();
    e.target.select();
  }
}
function bfOnInputFocus(e) {
  const f = e.target.dataset.field;
  if (bfState.values[f]) {
    e.target.value = bfState.values[f];
    setTimeout(() => e.target.select(), 0);
  }
}
function bfOnInputBlur(e) {
  const f = e.target.dataset.field;
  const m = (e.target.value || '').match(/[-+]?\d*\.?\d+/);
  if (m) {
    bfState.values[f] = m[0];
    e.target.value = bfFormatWithUnit(f, parseFloat(m[0]));
  } else {
    bfState.values[f] = '';
    e.target.value = '';
  }
}
function bfOnInputChange(e) {
  const f = e.target.dataset.field;
  if (bfState.autoFilled.has(f)) {
    bfState.autoFilled.delete(f);
    e.target.classList.remove('auto-filled');
  }
}

function bfFormatWithUnit(field, v) {
  const isAngle = BF_ANGLE_FIELDS.has(field);
  return (isAngle ? v.toFixed(2) : v.toFixed(3)) + (isAngle ? '°' : 'm');
}

// Parse value (strip m, °, 度)
function bfParse(text) {
  try {
    const clean = text.replace(/m|°|度/g, "").trim();
    if (clean === "" || clean === ".") return null;
    return parseFloat(clean);
  } catch { return null; }
}

// Vertex scene coordinates
function bfVertexScene(name) {
  const g = bfState.geometry;
  if (g) {
    if (name === '1') return { x: 0, y: 0 };
    if (name === '2') return { x: g.x2, y: g.y2 };
    if (name === '3') return { x: g.w, y: 0 };
    if (name === '4') return { x: g.x4, y: g.y4 };
    if (name === 'C') {
      const denom = g.x2 + g.y2 * (g.w - g.x4) / g.y4;
      const t = g.w / denom;
      return { x: t * g.x2, y: t * g.y2 };
    }
  }
  // Placeholder shape
  const ph = { '1': {x:0,y:0}, '2': {x:100,y:100}, '3': {x:100,y:0}, '4': {x:0,y:100}, 'C': {x:50,y:50} };
  return ph[name];
}

// View transform
function bfSceneToScreen(p) {
  const w = bfCanvas.clientWidth, h = bfCanvas.clientHeight;
  return { x: w/2 + (p.x - bfState.view.cx) * bfState.view.scale, y: h/2 - (p.y - bfState.view.cy) * bfState.view.scale };
}
function bfScreenToScene(p) {
  const w = bfCanvas.clientWidth, h = bfCanvas.clientHeight;
  return { x: bfState.view.cx + (p.x - w/2) / bfState.view.scale, y: bfState.view.cy - (p.y - h/2) / bfState.view.scale };
}

function bfFitToView() {
  if (!bfCanvas.clientWidth) return;
  const verts = ['1','2','3','4'].map(bfVertexScene);
  const xs = verts.map(p => p.x), ys = verts.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const bbW = Math.max(maxX - minX, 1), bbH = Math.max(maxY - minY, 1);
  const w = bfCanvas.clientWidth, h = bfCanvas.clientHeight;
  const margin = 0.18;
  bfState.view.scale = Math.min((1-2*margin)*w/bbW, (1-2*margin)*h/bbH);
  bfState.view.cx = (minX+maxX)/2;
  bfState.view.cy = (minY+maxY)/2;
}

// Layout (SVG + input positions)
function bfLayout() {
  if (!bfCanvas.clientWidth) return;
  const v = {};
  for (const n of BF_VERTEX_NAMES) v[n] = bfSceneToScreen(bfVertexScene(n));

  // SVG rendering
  let s = '';
  if (bfState.geometry) {
    const g = bfState.geometry;
    // Real edges
    s += `<line x1="${v['1'].x}" y1="${v['1'].y}" x2="${v['4'].x}" y2="${v['4'].y}" stroke="#285ac8" stroke-width="2" stroke-linecap="round"/>`;
    s += `<line x1="${v['2'].x}" y1="${v['2'].y}" x2="${v['3'].x}" y2="${v['3'].y}" stroke="#285ac8" stroke-width="2" stroke-linecap="round"/>`;
    s += `<line x1="${v['4'].x}" y1="${v['4'].y}" x2="${v['3'].x}" y2="${v['3'].y}" stroke="#285ac8" stroke-width="2" stroke-linecap="round"/>`;
    s += `<line x1="${v['1'].x}" y1="${v['1'].y}" x2="${v['2'].x}" y2="${v['2'].y}" stroke="#285ac8" stroke-width="2" stroke-linecap="round"/>`;
    // Dashed lines
    s += `<line x1="${v['4'].x}" y1="${v['4'].y}" x2="${v['2'].x}" y2="${v['2'].y}" stroke="#a0a0a0" stroke-width="1.2" stroke-dasharray="5,4"/>`;
    s += `<line x1="${v['1'].x}" y1="${v['1'].y}" x2="${v['3'].x}" y2="${v['3'].y}" stroke="#a0a0a0" stroke-width="1.2" stroke-dasharray="5,4"/>`;
  } else {
    // Placeholder dashed shape
    s += `<line x1="${v['1'].x}" y1="${v['1'].y}" x2="${v['4'].x}" y2="${v['4'].y}" stroke="#c0c0c0" stroke-width="1.5" stroke-dasharray="6,4"/>`;
    s += `<line x1="${v['4'].x}" y1="${v['4'].y}" x2="${v['3'].x}" y2="${v['3'].y}" stroke="#c0c0c0" stroke-width="1.5" stroke-dasharray="6,4"/>`;
    s += `<line x1="${v['3'].x}" y1="${v['3'].y}" x2="${v['2'].x}" y2="${v['2'].y}" stroke="#c0c0c0" stroke-width="1.5" stroke-dasharray="6,4"/>`;
    s += `<line x1="${v['2'].x}" y1="${v['2'].y}" x2="${v['1'].x}" y2="${v['1'].y}" stroke="#c0c0c0" stroke-width="1.5" stroke-dasharray="6,4"/>`;
  }

  // Selection line
  if (bfState.selectedStart && bfState.selectedEnd) {
    const ps = v[bfState.selectedStart], pe = v[bfState.selectedEnd];
    if (ps && pe) {
      s += `<line x1="${ps.x}" y1="${ps.y}" x2="${pe.x}" y2="${pe.y}" stroke="#f58220" stroke-width="2" stroke-dasharray="5,3"/>`;
    }
  }

  // C dot
  const vc = v['C'];
  s += `<circle cx="${vc.x}" cy="${vc.y}" r="${bfState.geometry ? 2.5 : 1.5}" fill="#dc4646"/>`;

  // Vertex labels
  const labelOff = { '1': [-10,12], '2': [10,-10], '3': [10,12], '4': [-10,-10], 'C': [-12,-2] };
  for (const n of BF_VERTEX_NAMES) {
    const off = labelOff[n] || [8,-8];
    const sz = n === 'C' ? 10 : 12;
    s += `<text x="${v[n].x+off[0]}" y="${v[n].y+off[1]}" font-family="Arial,sans-serif" font-size="${sz}" font-weight="bold" fill="#1e1e1e" text-anchor="middle" dominant-baseline="middle">${n}</text>`;
  }

  bfSvg.innerHTML = s;

  // Position inputs
  bfPositionInputAlong('edge41',      v['1'], v['4']);
  bfPositionInputAlong('edge23',      v['3'], v['2']);
  bfPositionInputAlong('edge43',      v['4'], v['3'], 14);
  bfPositionInputAlong('edge12',      v['1'], v['2'], -14);
  bfPositionInputAlong('edge13_full', v['1'], v['3'], 14);
  bfPositionInputAlong('seg4C',       v['4'], v['C']);
  bfPositionInputAlong('seg2C',       v['C'], v['2']);
  bfPositionInputAlong('seg1C',       v['1'], v['C']);
  bfPositionInputAlong('seg3C',       v['C'], v['3']);
  bfPositionInputAtCorner('angle1', v['1'], -1, +1);
  bfPositionInputAtCorner('angle2', v['2'], +1, -1);
  bfPositionInputAtCorner('angle3', v['3'], +1, +1);
  bfPositionInputAtCorner('angle4', v['4'], -1, -1);
  bfPositionInputAtCorner('angleC', v['C'], +1, +1, 24);
}

function bfPositionInputAlong(field, pa, pb, perpOffset = 0) {
  const wrap = bfWrapEls[field];
  const dx = pb.x - pa.x, dy = pb.y - pa.y;
  const L = Math.hypot(dx, dy);
  if (L < 1e-6) return;
  let angle = Math.atan2(dy, dx) * 180 / Math.PI;
  if (angle > 90) angle -= 180;
  else if (angle <= -90) angle += 180;
  let mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
  if (perpOffset) { mx += -dy/L*perpOffset; my += dx/L*perpOffset; }
  wrap.style.left = `${mx}px`;
  wrap.style.top  = `${my}px`;
  wrap.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
}

function bfPositionInputAtCorner(field, pv, dx, dy, dist = 22) {
  const wrap = bfWrapEls[field];
  const norm = Math.hypot(dx, dy);
  wrap.style.left = `${pv.x + dx/norm*dist}px`;
  wrap.style.top  = `${pv.y + dy/norm*dist}px`;
  wrap.style.transform = `translate(-50%, -50%)`;
}

// Lock mode
function bfSetLocked(lk) {
  bfState.locked = lk;
  for (const f of BF_FIELD_NAMES) bfWrapEls[f].classList.toggle('locked', lk);
}

// Update tip
function bfUpdateTip() {
  bfTip.textContent = bfState.axisAligned
    ? '💡 轴对齐模式: 最少 3 项。注意 角1=角2、角3=角4 自动成立。'
    : '💡 一般四边形: 最少 5 项。注意 角1+角4+中C ≡ 180°。';
}

// Default info text
function bfDefaultInfo() {
  return bfState.geometry
    ? '滚轮缩放 · 中键拖动 · 双击输入框编辑 · 点 2 顶点测距/航向'
    : '滚轮缩放 · 中键拖动 · 单击输入框编辑';
}

// Selection info
function bfUpdateSelectionInfo() {
  if (bfState.selectedStart === null) {
    bfInfo.textContent = bfDefaultInfo();
    return;
  }
  if (bfState.selectedEnd === null) {
    bfInfo.textContent = `已选 ${bfState.selectedStart}, 再点一个顶点`;
    return;
  }
  const a = bfVertexScene(bfState.selectedStart);
  const b = bfVertexScene(bfState.selectedEnd);
  const dx = b.x - a.x, dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const bearing = ((Math.atan2(dx, dy) * 180 / Math.PI) + 360) % 360;
  bfInfo.textContent = `${bfState.selectedStart} → ${bfState.selectedEnd}    距离 ${dist.toFixed(3)} m    航向 ${bearing.toFixed(2)}°`;
}

// Solve
async function bfSolve() {
  const input = {};
  for (const f of BF_FIELD_NAMES) {
    if (bfState.autoFilled.has(f)) { input[f] = null; continue; }
    const v = bfParse(bfInputEls[f].value);
    input[f] = v;
  }
  // Map field names to Tauri command format
  const tauriInput = {
    edge41: bfParse(bfInputEls.edge41.value),
    edge23: bfParse(bfInputEls.edge23.value),
    edge43: bfParse(bfInputEls.edge43.value),
    edge12: bfParse(bfInputEls.edge12.value),
    edge13_full: bfParse(bfInputEls.edge13_full.value),
    angle1: bfParse(bfInputEls.angle1.value),
    angle2: bfParse(bfInputEls.angle2.value),
    angle3: bfParse(bfInputEls.angle3.value),
    angle4: bfParse(bfInputEls.angle4.value),
    angle_c: bfParse(bfInputEls.angleC.value),
    seg4c: bfParse(bfInputEls.seg4C.value),
    seg2c: bfParse(bfInputEls.seg2C.value),
    seg1c: bfParse(bfInputEls.seg1C.value),
    seg3c: bfParse(bfInputEls.seg3C.value),
    axis_aligned: bfAxisCheck.checked,
  };

  // Count user-provided knowns
  const knowns = {};
  for (const f of BF_FIELD_NAMES) {
    if (bfState.autoFilled.has(f)) continue;
    const v = parseFloat(bfState.values[f] || '');
    if (isNaN(v) || v <= 0) continue;
    if (BF_ANGLE_FIELDS.has(f) && v >= 180) {
      bfSetStatus(`❌ ${BF_FIELD_LABELS[f]} 必须 < 180°`, 'err');
      return;
    }
    knowns[f] = v;
  }
  const needed = bfState.axisAligned ? 3 : 5;
  if (Object.keys(knowns).length < needed) {
    const mode = bfState.axisAligned ? '轴对齐' : '一般';
    bfSetStatus(`❌ ${mode}模式需要至少 ${needed} 项, 当前 ${Object.keys(knowns).length} 项`, 'err');
    return;
  }

  try {
    const resp = await invokeTauri("solve_butterfly", { input: tauriInput });
    bfState.geometry = { w: resp.w, x4: resp.x4, y4: resp.y4, x2: resp.x2, y2: resp.y2 };

    // Fill in solved values
    bfState.autoFilled.clear();
    const fieldMap = {
      edge41: resp.edge41, edge23: resp.edge23, edge43: resp.edge43,
      edge12: resp.edge12, edge13_full: resp.edge13_full,
      angle1: resp.angle1, angle2: resp.angle2, angle3: resp.angle3, angle4: resp.angle4,
      angleC: resp.angle_c,
      seg4C: resp.seg4c, seg2C: resp.seg2c, seg1C: resp.seg1c, seg3C: resp.seg3c,
    };
    for (const [f, val] of Object.entries(fieldMap)) {
      const inp = bfInputEls[f];
      if (f in knowns) {
        inp.classList.remove('auto-filled');
        continue;
      }
      const isAngle = BF_ANGLE_FIELDS.has(f);
      bfState.values[f] = isAngle ? val.toFixed(2) : val.toFixed(3);
      inp.value = bfFormatWithUnit(f, val);
      inp.classList.add('auto-filled');
      bfState.autoFilled.add(f);
    }

    bfSetLocked(true);
    bfState.selectedStart = null;
    bfState.selectedEnd = null;
    bfFitToView();
    bfLayout();
    bfUpdateSelectionInfo();
    const total = BF_FIELD_NAMES.length;
    bfSetStatus(`✓ 推算完成 (用户输入 ${Object.keys(knowns).length} 项, 其余 ${total - Object.keys(knowns).length} 项已推算)`, 'ok');
  } catch (e) {
    bfSetStatus(`❌ ${e}`, 'err');
  }
}

function bfClear() {
  for (const f of BF_FIELD_NAMES) {
    bfState.values[f] = '';
    bfInputEls[f].value = '';
    bfInputEls[f].classList.remove('auto-filled');
  }
  bfState.autoFilled.clear();
  bfState.geometry = null;
  bfState.selectedStart = null;
  bfState.selectedEnd = null;
  bfSetLocked(false);
  bfFitToView();
  bfLayout();
  bfUpdateSelectionInfo();
  bfSetStatus('数据已清空', 'normal');
}

function bfSetStatus(text, kind = 'normal') {
  bfStatus.textContent = text;
  bfStatus.style.color = kind === 'ok' ? '#16a34a' : kind === 'err' ? '#dc2626' : '#2563eb';
}

// Mouse events
bfCanvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
  const rect = bfCanvas.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  const sceneAtMouse = bfScreenToScene({ x: mx, y: my });
  bfState.view.scale *= factor;
  const w = bfCanvas.clientWidth, h = bfCanvas.clientHeight;
  bfState.view.cx = sceneAtMouse.x - (mx - w/2) / bfState.view.scale;
  bfState.view.cy = sceneAtMouse.y + (my - h/2) / bfState.view.scale;
  bfLayout();
}, { passive: false });

bfCanvas.addEventListener("mousedown", (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.button === 1) {
    e.preventDefault();
    bfState.panLast = { x: e.clientX, y: e.clientY };
    bfCanvas.classList.add('panning');
    return;
  }
  if (e.button === 2) {
    e.preventDefault();
    bfState.selectedStart = null;
    bfState.selectedEnd = null;
    bfUpdateSelectionInfo();
    bfLayout();
    return;
  }
  if (e.button === 0 && bfState.geometry) {
    const rect = bfCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    let best = null, bestD = 22;
    for (const n of BF_VERTEX_NAMES) {
      const p = bfSceneToScreen(bfVertexScene(n));
      const d = Math.hypot(mx - p.x, my - p.y);
      if (d < bestD) { best = n; bestD = d; }
    }
    if (best) {
      if (bfState.selectedStart === null || bfState.selectedEnd !== null) {
        bfState.selectedStart = best;
        bfState.selectedEnd = null;
      } else if (best === bfState.selectedStart) {
        bfState.selectedStart = null;
      } else {
        bfState.selectedEnd = best;
      }
      bfUpdateSelectionInfo();
      bfLayout();
    }
  }
});

document.addEventListener("mousemove", (e) => {
  if (!bfState.panLast) return;
  const dx = e.clientX - bfState.panLast.x;
  const dy = e.clientY - bfState.panLast.y;
  bfState.view.cx -= dx / bfState.view.scale;
  bfState.view.cy += dy / bfState.view.scale;
  bfState.panLast = { x: e.clientX, y: e.clientY };
  bfLayout();
});

document.addEventListener("mouseup", () => {
  if (bfState.panLast) {
    bfState.panLast = null;
    bfCanvas.classList.remove('panning');
  }
});

bfCanvas.addEventListener("contextmenu", (e) => e.preventDefault());

// Axis aligned toggle
bfAxisCheck.addEventListener("change", () => {
  bfState.axisAligned = bfAxisCheck.checked;
  bfUpdateTip();
});

// Butterfly event handlers
$("#bf-solve").addEventListener("click", bfSolve);
$("#bf-clear").addEventListener("click", bfClear);

// Initialize butterfly
bfBuildInputs();
bfFitToView();
bfLayout();

// ═══════════════════════════════════════════════════════════════════
// Triangle Nav Calculator - Improved Layout
// ═══════════════════════════════════════════════════════════════════

let triResult = null;
let triSolutionIdx = 0;
let triSelectedStart = null;
let triSelectedEnd = null;
let triScreenPts = {};
let triMathPts = {};

const triSvg = $("#tri-svg");
const triCanvas = $("#tri-canvas");
const triInfo = $("#tri-info");

// Mirror toggle
let triMirror = "left";
$("#tri-left").addEventListener("click", () => {
  triMirror = "left";
  $("#tri-left").classList.add("active");
  $("#tri-right").classList.remove("active");
  if (triResult) triangleSolve();
});
$("#tri-right").addEventListener("click", () => {
  triMirror = "right";
  $("#tri-right").classList.add("active");
  $("#tri-left").classList.remove("active");
  if (triResult) triangleSolve();
});

async function triangleSolve() {
  const l12v = $("#tri-l12").value.trim();
  const l23v = $("#tri-l23").value.trim();
  const l13v = $("#tri-l13").value.trim();
  const a1v = $("#tri-a1").value.trim();
  const a2v = $("#tri-a2").value.trim();
  const a3v = $("#tri-a3").value.trim();

  const input = {
    l12: l12v === "" ? null : parseFloat(l12v),
    l23: l23v === "" ? null : parseFloat(l23v),
    l13: l13v === "" ? null : parseFloat(l13v),
    angle1: a1v === "" ? null : parseFloat(a1v),
    angle2: a2v === "" ? null : parseFloat(a2v),
    angle3: a3v === "" ? null : parseFloat(a3v),
    directed_side: ($("#tri-edge").value || "23").trim(),
    bearing: parseFloat($("#tri-bearing").value) || 0,
    mirror: triMirror,
  };

  try {
    const resp = await invokeTauri("solve_triangle_nav", { input });
    triResult = resp;
    triSolutionIdx = 0;

    // Fill in solved values
    const sol = resp.solutions[0];
    $("#tri-l12").value = sol.l12.toFixed(2);
    $("#tri-l23").value = sol.l23.toFixed(2);
    $("#tri-l13").value = sol.l13.toFixed(2);
    $("#tri-a1").value = sol.angle1.toFixed(2);
    $("#tri-a2").value = sol.angle2.toFixed(2);
    $("#tri-a3").value = sol.angle3.toFixed(2);

    showToast(resp.solutions.length > 1 ? "求解成功 (有2组解)" : "求解成功", "success");
    renderTriSVG();
  } catch (e) {
    showToast(String(e), "error");
  }
}

function vectorToBearing(dx, dy) {
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

function renderTriSVG() {
  if (!triResult || !triResult.solutions.length) {
    const w = triCanvas.clientWidth, h = triCanvas.clientHeight;
    triSvg.innerHTML = `<text class="empty-text" x="${w / 2}" y="${h / 2}" text-anchor="middle" dominant-baseline="central">点击「计算」显示三角形</text>`;
    return;
  }

  const sol = triResult.solutions[triSolutionIdx];
  const W = triCanvas.clientWidth, H = triCanvas.clientHeight;
  if (W < 10 || H < 10) return;

  // Math coords (y-up): use p1, p2, p3 from result
  const mathPts = {
    "1": { x: sol.p1.x, y: sol.p1.y },
    "2": { x: sol.p2.x, y: sol.p2.y },
    "3": { x: sol.p3.x, y: sol.p3.y },
  };
  triMathPts = mathPts;

  // Convert to SVG coords (y-down)
  const leftPad = 40, rightPad = 40, topPad = 30, bottomPad = 30;
  const availW = W - leftPad - rightPad;
  const availH = H - topPad - bottomPad;

  // Find bounds
  const xs = [mathPts["1"].x, mathPts["2"].x, mathPts["3"].x];
  const ys = [mathPts["1"].y, mathPts["2"].y, mathPts["3"].y];
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const rangeX = Math.max(maxX - minX, 0.01);
  const rangeY = Math.max(maxY - minY, 0.01);
  const scale = Math.min(availW / rangeX, availH / rangeY) * 0.85;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const svgCx = W / 2;
  const svgCy = H / 2;

  function toScreen(x, y) {
    return {
      x: svgCx + (x - cx) * scale,
      y: svgCy - (y - cy) * scale,
    };
  }

  const screenPts = {};
  for (const [name, pt] of Object.entries(mathPts)) {
    screenPts[name] = toScreen(pt.x, pt.y);
  }
  triScreenPts = screenPts;

  const s1 = screenPts["1"], s2 = screenPts["2"], s3 = screenPts["3"];
  const center = midPt(midPt(s1, s2), s3);

  let s = "";

  // Triangle fill
  s += `<polygon points="${s1.x},${s1.y} ${s2.x},${s2.y} ${s3.x},${s3.y}" fill="rgba(200,220,255,0.35)" stroke="#3278e6" stroke-width="1.5" stroke-linejoin="round"/>`;

  // Selection line (orange highlight)
  if (triSelectedStart && triSelectedEnd && triSelectedStart !== triSelectedEnd) {
    const ps = screenPts[triSelectedStart];
    const pe = screenPts[triSelectedEnd];
    s += `<line x1="${ps.x}" y1="${ps.y}" x2="${pe.x}" y2="${pe.y}" stroke="#ff5a14" stroke-width="2.5"/>`;
    const ang = Math.atan2(pe.y - ps.y, pe.x - ps.x);
    const as = 10;
    const ap1 = { x: pe.x - Math.cos(ang - Math.PI / 6) * as, y: pe.y - Math.sin(ang - Math.PI / 6) * as };
    const ap2 = { x: pe.x - Math.cos(ang + Math.PI / 6) * as, y: pe.y - Math.sin(ang + Math.PI / 6) * as };
    s += `<polygon points="${pe.x},${pe.y} ${ap1.x},${ap1.y} ${ap2.x},${ap2.y}" fill="#ff5a14"/>`;
  }

  // Edge labels with length and bearing
  const edges = [["1", "2"], ["1", "3"], ["2", "3"]];
  const edgeLabels = { "12": sol.l12, "23": sol.l23, "13": sol.l13 };
  for (const [a, b] of edges) {
    const key = [a, b].sort().join("");
    const length = edgeLabels[key];
    const mp1 = mathPts[a], mp2 = mathPts[b];
    const dx = mp2.x - mp1.x, dy = mp2.y - mp1.y;
    const bearing = vectorToBearing(dx, dy);
    const label = `${length.toFixed(1)}m ${bearing.toFixed(1)}°`;
    s += edgeLabel(screenPts[a], screenPts[b], label, center);
  }

  // Vertex dots, labels, and angle annotations
  const angleMap = { "1": sol.angle1, "2": sol.angle2, "3": sol.angle3 };
  for (const name of ["1", "2", "3"]) {
    const pt = screenPts[name];
    const isSelected = name === triSelectedStart || name === triSelectedEnd;
    const r = isSelected ? 6 : 4;
    const fill = isSelected ? "#ff5a14" : "#3278e6";
    s += `<circle cx="${pt.x}" cy="${pt.y}" r="${r}" fill="${fill}" stroke="#fff" stroke-width="1"/>`;

    // Vertex label offset
    const off = vertexLabelOff(pt, center, 16);
    s += `<text x="${off.x}" y="${off.y}" text-anchor="middle" dominant-baseline="central" fill="#282828" font-size="12" font-weight="bold" font-family="system-ui,sans-serif">${name}</text>`;

    // Angle annotation below
    const angOff = vertexLabelOff(pt, center, -20);
    s += `<text x="${angOff.x}" y="${angOff.y}" text-anchor="middle" dominant-baseline="central" fill="#666" font-size="8" font-family="Consolas,monospace">∠${name} ${angleMap[name].toFixed(1)}°</text>`;
  }

  triSvg.innerHTML = s;
}

// Click interaction for triangle
triCanvas.addEventListener("click", (e) => {
  if (!triScreenPts || Object.keys(triScreenPts).length === 0) return;

  const rect = triCanvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;

  let minDist = 25;
  let best = null;
  for (const [name, pt] of Object.entries(triScreenPts)) {
    const d = Math.hypot(mx - pt.x, my - pt.y);
    if (d < minDist) { minDist = d; best = name; }
  }

  if (best === null) return;

  if (triSelectedStart === null) {
    triSelectedStart = best;
    triSelectedEnd = null;
  } else if (triSelectedEnd === null) {
    if (best !== triSelectedStart) triSelectedEnd = best;
  } else {
    triSelectedStart = best;
    triSelectedEnd = null;
  }

  updateTriSelectionInfo();
  renderTriSVG();
});

triCanvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  triSelectedStart = null;
  triSelectedEnd = null;
  updateTriSelectionInfo();
  renderTriSVG();
});

function updateTriSelectionInfo() {
  if (triSelectedStart === null) {
    triInfo.textContent = "提示：点击两点看航向 (右键清空)";
  } else if (triSelectedEnd && triSelectedStart !== triSelectedEnd) {
    const p1 = triMathPts[triSelectedStart];
    const p2 = triMathPts[triSelectedEnd];
    const dx = p2.x - p1.x, dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy);
    const bearing = vectorToBearing(dx, dy);
    triInfo.textContent = `${triSelectedStart}→${triSelectedEnd}: ${dist.toFixed(1)}m, ${bearing.toFixed(1)}°`;
  } else {
    triInfo.textContent = `起点: ${triSelectedStart} (选终点)`;
  }
}

$("#tri-solve").addEventListener("click", triangleSolve);

// Triangle clear
function triangleClear() {
  ["tri-l12","tri-l23","tri-l13","tri-a1","tri-a2","tri-a3"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  $("#tri-edge").value = "23";
  $("#tri-bearing").value = "315";
  triResult = null;
  triSolutionIdx = 0;
  triSelectedStart = null;
  triSelectedEnd = null;
  renderTriSVG();
  triInfo.textContent = "提示：点击两点看航向 (右键清空)";
}
$("#tri-clear").addEventListener("click", triangleClear);

// ═══════════════════════════════════════════════════════════════════
// Wind Calculator
// ═══════════════════════════════════════════════════════════════════

let windDirAngle = null;
let windDirName = "";
let windOffset = null;
let windIsLeft = null;
let activeDirBtn = null;
let activeNatureBtn = null;

const windHint = $("#wind-hint");
const windResultValue = $("#wind-result-value");
const windFormula = $("#wind-formula");
const windCustomInput = $("#wind-custom");

// Direction buttons
$$(".wind-dir-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (activeDirBtn) activeDirBtn.classList.remove("active");
    btn.classList.add("active");
    activeDirBtn = btn;
    windCustomInput.value = "";
    windDirAngle = parseInt(btn.dataset.angle);
    windDirName = btn.dataset.dir;
    windHint.textContent = `当地风向：${windDirName} (${windDirAngle}°)`;
    windCalcResult();
  });
});

// Custom direction input
windCustomInput.addEventListener("input", () => {
  const val = parseFloat(windCustomInput.value);
  if (!isNaN(val) && val >= 0 && val <= 360) {
    if (activeDirBtn) {
      activeDirBtn.classList.remove("active");
      activeDirBtn = null;
    }
    windDirAngle = val;
    windDirName = `${val}°`;
    windHint.textContent = `当地风向：自定义 ${val}°`;
    windCalcResult();
  } else if (windCustomInput.value.trim() === "") {
    windDirAngle = null;
    windDirName = "";
    windHint.textContent = "请选择风向";
    windResultValue.textContent = "—";
    windFormula.textContent = "";
  }
});

// Wind nature buttons
$$(".wind-nature-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (activeNatureBtn) activeNatureBtn.classList.remove("active");
    btn.classList.add("active");
    activeNatureBtn = btn;
    windOffset = parseInt(btn.dataset.offset);
    windIsLeft = btn.dataset.left === "true";
    windCalcResult();
  });
});

function windCalcResult() {
  if (windDirAngle === null) {
    windResultValue.textContent = "—";
    windFormula.textContent = "请先选择风向";
    return;
  }
  if (windOffset === null) {
    windResultValue.textContent = "—";
    windFormula.textContent = "请选择风向性质";
    return;
  }

  let result;
  let sign;
  if (windIsLeft) {
    result = windDirAngle + windOffset;
    sign = "+";
  } else {
    result = windDirAngle - windOffset;
    sign = "-";
  }
  result = ((result % 360) + 360) % 360;

  windResultValue.textContent = `${result}°`;
  windFormula.textContent = `${windDirAngle}° ${sign} ${windOffset}° = ${result}°`;
}

// ═══════════════════════════════════════════════════════════════════
// Clock Calculator
// ═══════════════════════════════════════════════════════════════════

const clockHourInput = $("#clock-hour");
const clockMinInput = $("#clock-min");

function clockCalc() {
  let hour = parseInt(clockHourInput.value) || 0;
  let minute = parseInt(clockMinInput.value) || 0;

  hour = Math.max(0, Math.min(11, hour));
  minute = Math.max(0, Math.min(59, minute));

  const hourAngle = hour * 30 + minute * 0.5;
  const minAngle = minute * 6;
  const rawGap = Math.abs(minAngle - hourAngle);
  const gap = Math.min(rawGap, 360 - rawGap);

  $("#clock-hour-res").textContent = `${hourAngle.toFixed(1)}°`;
  $("#clock-min-res").textContent = `${minAngle.toFixed(1)}°`;
  $("#clock-gap-res").textContent = `${gap.toFixed(1)}°`;
  $("#clock-formula").textContent = `${hour}×30 + ${minute}×0.5 = ${hourAngle.toFixed(1)}° | ${minute}×6 = ${minAngle.toFixed(1)}° → ${gap.toFixed(1)}°`;
}

clockHourInput.addEventListener("input", clockCalc);
clockMinInput.addEventListener("input", clockCalc);

// ═══════════════════════════════════════════════════════════════════
// Disguise: Win11 Calculator (1:1 pixel-perfect clone)
// ═══════════════════════════════════════════════════════════════════

let disguised = true;
let savedMode = "trapezoid";

// Win11 Calculator state
let w11 = {
  display: "0",
  expression: "",
  firstOperand: null,
  operator: null,
  waitingForSecondOperand: false,
  memory: 0,
  justEvaluated: false,
};

const w11ResultEl = $("#win11-result");
const w11ExprEl = $("#win11-expr");

function w11UpdateDisplay() {
  let displayStr = w11.display;
  const formattedDisplay = w11FormatDisplayValue(displayStr);
  // Auto-size: shrink font based on digit count (matches Win11 Calculator behavior)
  // Win11 Calc uses Segoe UI Variable SemiBold at 46px, auto-shrinks to fit
  const len = formattedDisplay.replace(/,/g, "").length;
  if (len > 16) {
    w11ResultEl.style.fontSize = "18px";
  } else if (len > 13) {
    w11ResultEl.style.fontSize = "22px";
  } else if (len > 10) {
    w11ResultEl.style.fontSize = "28px";
  } else if (len > 7) {
    w11ResultEl.style.fontSize = "36px";
  } else {
    w11ResultEl.style.fontSize = "46px";
  }
  w11ResultEl.textContent = formattedDisplay;
  w11ExprEl.textContent = w11.expression;
}

function w11FormatDisplayValue(displayStr) {
  if (displayStr === "溢出" || displayStr === "错误" || displayStr === "无效输入") return displayStr;
  const isNeg = displayStr.startsWith("-");
  let work = isNeg ? displayStr.slice(1) : displayStr;
  
  if (work.includes(".")) {
    const parts = work.split(".");
    const intPart = parseInt(parts[0]).toLocaleString("en-US");
    return (isNeg ? "-" : "") + intPart + "." + parts[1];
  } else if (work === "") {
    return isNeg ? "-" : "0";
  } else {
    const num = parseInt(work);
    if (isNaN(num)) return displayStr;
    return (isNeg ? "-" : "") + num.toLocaleString("en-US");
  }
}

function w11FormatNumber(num) {
  if (num === Infinity || num === -Infinity) return "溢出";
  if (isNaN(num)) return "错误";
  if (Number.isInteger(num) && Math.abs(num) < 1e15) return num.toLocaleString("en-US");
  if (Math.abs(num) >= 1e15 || (Math.abs(num) < 1e-10 && num !== 0)) {
    return num.toExponential(6);
  }
  let str = parseFloat(num.toPrecision(12)).toString();
  if (str.length > 16) str = num.toExponential(6);
  const parts = str.split(".");
  parts[0] = parseInt(parts[0]).toLocaleString("en-US");
  return parts.join(".");
}

function w11InputDigit(digit) {
  if (w11.waitingForSecondOperand) {
    w11.display = digit;
    w11.waitingForSecondOperand = false;
  } else if (w11.justEvaluated) {
    w11.display = digit;
    w11.expression = "";
    w11.justEvaluated = false;
  } else {
    w11.display = w11.display === "0" ? digit : w11.display + digit;
  }
  w11UpdateDisplay();
}

function w11InputDecimal() {
  if (w11.waitingForSecondOperand || w11.justEvaluated) {
    w11.display = "0.";
    w11.waitingForSecondOperand = false;
    w11.justEvaluated = false;
    w11.expression = "";
  } else if (!w11.display.includes(".")) {
    w11.display += ".";
  }
  w11UpdateDisplay();
}

function w11HandleOperator(nextOp) {
  const inputValue = parseFloat(w11.display);

  if (w11.operator && w11.waitingForSecondOperand) {
    w11.operator = nextOp;
    w11.expression = w11FormatNumber(w11.firstOperand) + " " + nextOp;
    w11UpdateDisplay();
    w11HighlightOperator(nextOp);
    return;
  }

  if (w11.firstOperand === null || !w11.operator) {
    w11.firstOperand = inputValue;
  } else {
    const result = w11Calculate(w11.firstOperand, inputValue, w11.operator);
    w11.display = w11FormatNumber(result);
    w11.firstOperand = result;
  }

  w11.justEvaluated = false;
  w11.waitingForSecondOperand = true;
  w11.operator = nextOp;
  w11.expression = w11FormatNumber(w11.firstOperand) + " " + nextOp;
  w11UpdateDisplay();
  w11HighlightOperator(nextOp);
}

// Highlight the active operator button (matches Win11 Calculator behavior)
function w11HighlightOperator(op) {
  $$(".win11-op").forEach(btn => btn.classList.remove("active-op"));
  if (op) {
    const activeBtn = document.querySelector(`.win11-op[data-act="${op}"]`);
    if (activeBtn) activeBtn.classList.add("active-op");
  }
}

function w11Calculate(first, second, op) {
  switch (op) {
    case "+": return first + second;
    case "-": return first - second;
    case "×": return first * second;
    case "÷": return second !== 0 ? first / second : Infinity;
    default: return second;
  }
}

function w11HandleEquals() {
  if (w11.operator === null || w11.waitingForSecondOperand) return;

  const inputValue = parseFloat(w11.display);
  const result = w11Calculate(w11.firstOperand, inputValue, w11.operator);

  w11.expression = w11FormatNumber(w11.firstOperand) + " " + w11.operator + " " + w11FormatNumber(inputValue) + " =";
  w11.display = w11FormatNumber(result);
  w11.firstOperand = null;
  w11.operator = null;
  w11.waitingForSecondOperand = false;
  w11.justEvaluated = true;
  w11UpdateDisplay();
  w11HighlightOperator(null); // Clear operator highlight after equals
}

function w11HandlePercent() {
  const current = parseFloat(w11.display);
  if (w11.firstOperand !== null && w11.operator) {
    const pct = w11.firstOperand * (current / 100);
    w11.display = w11FormatNumber(pct);
  } else {
    w11.display = w11FormatNumber(current / 100);
  }
  w11UpdateDisplay();
}

function w11HandleNegate() {
  if (w11.display !== "0" && w11.display !== "错误" && w11.display !== "溢出") {
    if (w11.display.startsWith("-")) {
      w11.display = w11.display.slice(1);
    } else {
      w11.display = "-" + w11.display;
    }
    w11UpdateDisplay();
  }
}

function w11HandleBackspace() {
  if (w11.justEvaluated || w11.waitingForSecondOperand) return;
  if (w11.display.length > 1) {
    w11.display = w11.display.slice(0, -1);
    if (w11.display === "-") w11.display = "0";
  } else {
    w11.display = "0";
  }
  w11UpdateDisplay();
}

function w11HandleClear() {
  w11.display = "0";
  w11.expression = "";
  w11.firstOperand = null;
  w11.operator = null;
  w11.waitingForSecondOperand = false;
  w11.justEvaluated = false;
  w11UpdateDisplay();
  w11HighlightOperator(null); // Clear operator highlight on clear
}

function w11HandleCE() {
  w11.display = "0";
  w11.justEvaluated = false;
  w11UpdateDisplay();
}

function w11HandleReciprocal() {
  const current = parseFloat(w11.display);
  if (current === 0) {
    w11.display = "溢出";
  } else {
    const result = 1 / current;
    w11.expression = "1/(" + w11FormatNumber(current) + ")";
    w11.display = w11FormatNumber(result);
    w11.justEvaluated = true;
  }
  w11UpdateDisplay();
}

function w11HandleSquare() {
  const current = parseFloat(w11.display);
  const result = current * current;
  w11.expression = "sqr(" + w11FormatNumber(current) + ")";
  w11.display = w11FormatNumber(result);
  w11.justEvaluated = true;
  w11UpdateDisplay();
}

function w11HandleSqrt() {
  const current = parseFloat(w11.display);
  if (current < 0) {
    w11.display = "无效输入";
  } else {
    const result = Math.sqrt(current);
    w11.expression = "√(" + w11FormatNumber(current) + ")";
    w11.display = w11FormatNumber(result);
  }
  w11.justEvaluated = true;
  w11UpdateDisplay();
}

function w11HandleMem(action) {
  const current = parseFloat(w11.display) || 0;
  switch (action) {
    case "MC": w11.memory = 0; break;
    case "MR": w11.display = w11FormatNumber(w11.memory); w11.justEvaluated = true; break;
    case "M+": w11.memory += current; break;
    case "M-": w11.memory -= current; break;
    case "MS": w11.memory = current; break;
    case "M▼": break;
  }
  w11UpdateDisplay();
}

// Wire up Win11 buttons
$$(".win11-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const act = btn.dataset.act;
    if (act >= "0" && act <= "9") {
      w11InputDigit(act);
    } else {
      switch (act) {
        case ".": w11InputDecimal(); break;
        case "+": case "-": case "×": case "÷":
          w11HandleOperator(act); break;
        case "=": w11HandleEquals(); break;
        case "%": w11HandlePercent(); break;
        case "negate": w11HandleNegate(); break;
        case "BS": w11HandleBackspace(); break;
        case "C": w11HandleClear(); break;
        case "CE": w11HandleCE(); break;
        case "1/x": w11HandleReciprocal(); break;
        case "x2": w11HandleSquare(); break;
        case "sqrt": w11HandleSqrt(); break;
      }
    }
  });
});

$$(".win11-mem-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    w11HandleMem(btn.dataset.mem);
  });
});

// ─── Disguise toggle ───
// KEY FIX: Also hide the title bar text by changing window title
function toggleDisguise() {
  if (!disguised) {
    // Enter disguise mode
    savedMode = currentMode;
    disguised = true;

    // Hide topbar and sidebar completely
    $(".topbar").style.display = "none";
    sidebar.classList.add("hidden");
    sidebarOverlay.classList.add("hidden");

    // Hide all pages, show disguise
    PAGES.forEach(p => {
      const el = $(`#page-${p}`);
      if (el) el.classList.add("hidden");
    });
    $("#page-disguise").classList.remove("hidden");

    // FIX: Change window title to exactly match Win11 Calculator
    // Win11 Calculator title bar just says "Calculator" (or "计算器" in Chinese)
    if (window.__TAURI__) {
      window.__TAURI__.window.getCurrent().setTitle("计算器");
    }

    // Reset win11 display
    w11UpdateDisplay();

    // Focus the container so keyboard events are captured
    // Use window.focus() first to ensure the WebView has OS-level focus
    setTimeout(() => { window.focus(); focusDisguiseContainer(); }, 50);
    setTimeout(() => { window.focus(); focusDisguiseContainer(); }, 300);
  } else {
    // Exit disguise mode
    disguised = false;

    // Restore topbar
    $(".topbar").style.display = "";

    // Hide disguise, restore previous page
    $("#page-disguise").classList.add("hidden");
    const el = $(`#page-${savedMode}`);
    if (el) el.classList.remove("hidden");
    currentMode = savedMode;

    // Update topbar title
    topbarTitle.textContent = TITLE_MAP[currentMode] || currentMode;

    // FIX: Restore original window title
    if (window.__TAURI__) {
      window.__TAURI__.window.getCurrent().setTitle("计算器");
    }

    // Update sidebar active
    $$(".sidebar-item").forEach(i => i.classList.remove("active"));
    const item = document.querySelector(`.sidebar-item[data-mode="${currentMode}"]`);
    if (item) item.classList.add("active");
  }
}

// Listen for toggle-disguise event from Tauri backend (Home key)
if (window.__TAURI__ && window.__TAURI__.event) {
  window.__TAURI__.event.listen("toggle-disguise", () => {
    toggleDisguise();
  });
}

renderTrapezoidEmpty();

// Init hoof with default values
hInputs.W.value = "100m";
hInputs.H.value = "100m";
hInputs.a3.value = "60°";
hInputs.a4.value = "90°";
hInputs.a2.value = "30°";

// Init clock
clockCalc();

// ─── START IN DISGUISE MODE ───
// Hide topbar and sidebar, show disguise page
$(".topbar").style.display = "none";
sidebar.classList.add("hidden");
sidebarOverlay.classList.add("hidden");
PAGES.forEach(p => {
  const el = $(`#page-${p}`);
  if (el) el.classList.add("hidden");
});
$("#page-disguise").classList.remove("hidden");
if (window.__TAURI__) {
  window.__TAURI__.window.getCurrent().setTitle("计算器");
}
w11UpdateDisplay();
// Focus the disguise container so keyboard input works immediately
setTimeout(focusDisguiseContainer, 100);

// ─── Unified keyboard handler with robust focus management ───

const disguiseEl = $("#page-disguise");

function focusDisguiseContainer() {
  if (disguised) {
    // Ensure the window/page has focus so keyboard events are received
    window.focus();
    const keySink = document.getElementById("w11-key-sink");
    if (keySink) {
      keySink.focus();
    } else if (disguiseEl) {
      disguiseEl.focus();
    }
  }
}

// When user clicks anywhere on the disguise page, re-focus the container
// so keyboard events are captured (buttons steal focus on click).
disguiseEl.addEventListener("mousedown", () => {
  setTimeout(focusDisguiseContainer, 0);
});

// Blur buttons after click so they don't trap focus
$$(".win11-btn").forEach(btn => {
  btn.addEventListener("mouseup", () => { btn.blur(); });
  btn.addEventListener("click", () => { setTimeout(() => { btn.blur(); focusDisguiseContainer(); }, 0); });
});
$$(".win11-mem-btn").forEach(btn => {
  btn.addEventListener("mouseup", () => { btn.blur(); });
  btn.addEventListener("click", () => { setTimeout(() => { btn.blur(); focusDisguiseContainer(); }, 0); });
});

// Visual feedback: flash the button when a keyboard key triggers it
function w11FlashButton(selector) {
  const btn = document.querySelector(`#page-disguise ${selector}`);
  if (!btn) return;
  btn.classList.add("key-pressed");
  setTimeout(() => btn.classList.remove("key-pressed"), 120);
}

// Central keyboard dispatcher for disguise mode.
// Uses e.key for character matching and e.code for numpad detection.
// GUARD: _w11KeyTime prevents double-processing when the same keydown
// event is caught by multiple listeners (e.g. container + document).
let _w11KeyTime = 0;

function w11HandleKeydown(e) {
  if (!disguised) return false;

  // Prevent the same keydown event from being processed twice
  // (e.g. when it fires on the container AND bubbles to document)
  const now = e.timeStamp || 0;
  if (now && now === _w11KeyTime) return true;
  _w11KeyTime = now || (_w11KeyTime + 1);

  const key = e.key;
  const code = e.code;

  // Ctrl+key shortcuts for memory operations (check first)
  if (e.ctrlKey) {
    if (key === "l" || key === "L") { w11HandleMem("MC"); w11FlashButton('.win11-mem-btn[data-mem="MC"]'); e.preventDefault(); return true; }
    if (key === "r" || key === "R") { w11HandleMem("MR"); w11FlashButton('.win11-mem-btn[data-mem="MR"]'); e.preventDefault(); return true; }
    if (key === "p" || key === "P") { w11HandleMem("M+"); w11FlashButton('.win11-mem-btn[data-mem="M+"]'); e.preventDefault(); return true; }
    if (key === "q" || key === "Q") { w11HandleMem("M-"); w11FlashButton('.win11-mem-btn[data-mem="M-"]'); e.preventDefault(); return true; }
    if (key === "m" || key === "M") { w11HandleMem("MS"); w11FlashButton('.win11-mem-btn[data-mem="MS"]'); e.preventDefault(); return true; }
    return true; // ignore other Ctrl combos in disguise mode
  }

  // Digit keys 0-9 — check both e.key (number row) and e.code (numpad)
  const isDigitKey = (key >= "0" && key <= "9");
  const isNumpadDigit = (code >= "Numpad0" && code <= "Numpad9");
  if (isDigitKey || isNumpadDigit) {
    const digit = isDigitKey ? key : code.replace("Numpad", "");
    w11InputDigit(digit);
    w11FlashButton(`.win11-btn[data-act="${digit}"]`);
    e.preventDefault(); return true;
  }

  // Decimal point — main keyboard or numpad
  if (key === "." || code === "NumpadDecimal") {
    w11InputDecimal();
    w11FlashButton('.win11-btn[data-act="."]');
    e.preventDefault(); return true;
  }

  // Operators
  if (key === "+" || code === "NumpadAdd") {
    w11HandleOperator("+"); w11FlashButton('.win11-op[data-act="+"]'); e.preventDefault(); return true;
  }
  if (key === "-" || code === "NumpadSubtract") {
    w11HandleOperator("-"); w11FlashButton('.win11-op[data-act="-"]'); e.preventDefault(); return true;
  }
  if (key === "*" || code === "NumpadMultiply") {
    w11HandleOperator("×"); w11FlashButton('.win11-op[data-act="×"]'); e.preventDefault(); return true;
  }
  if (key === "/" || code === "NumpadDivide") {
    w11HandleOperator("÷"); w11FlashButton('.win11-op[data-act="÷"]'); e.preventDefault(); return true;
  }

  // Equals (Enter or =) — also NumpadEnter
  if (key === "Enter" || code === "NumpadEnter" || (key === "=" && !e.shiftKey)) {
    w11HandleEquals(); w11FlashButton('.win11-btn[data-act="="]'); e.preventDefault(); return true;
  }

  // Backspace
  if (key === "Backspace") { w11HandleBackspace(); w11FlashButton('.win11-btn[data-act="BS"]'); e.preventDefault(); return true; }

  // Escape → Clear (C)
  if (key === "Escape") { w11HandleClear(); w11FlashButton('.win11-btn[data-act="C"]'); e.preventDefault(); return true; }

  // Delete → Clear Entry (CE)
  if (key === "Delete") { w11HandleCE(); w11FlashButton('.win11-btn[data-act="CE"]'); e.preventDefault(); return true; }

  // Percent
  if (key === "%") { w11HandlePercent(); w11FlashButton('.win11-btn[data-act="%"]'); e.preventDefault(); return true; }

  // F9 → Negate (±)
  if (key === "F9") { w11HandleNegate(); w11FlashButton('.win11-btn[data-act="negate"]'); e.preventDefault(); return true; }

  // @ → Square root (√x)
  if (key === "@") { w11HandleSqrt(); w11FlashButton('.win11-btn[data-act="sqrt"]'); e.preventDefault(); return true; }

  // Q → Square (x²)
  if (key === "q" || key === "Q") { w11HandleSquare(); w11FlashButton('.win11-btn[data-act="x2"]'); e.preventDefault(); return true; }

  // R → Reciprocal (1/x)
  if (key === "r" || key === "R") { w11HandleReciprocal(); w11FlashButton('.win11-btn[data-act="1/x"]'); e.preventDefault(); return true; }

  return true; // In disguise mode, consume all keys
}

// ─── Register keyboard listener ───
// On Windows WebView2 (Chromium), document.addEventListener("keydown")
// reliably captures ALL keyboard events. This is the simplest and most
// reliable approach. The double-processing guard (_w11KeyTime) ensures
// we don't process the same event twice if it also fires on the container.
document.addEventListener("keydown", (e) => {
  if (disguised) {
    w11HandleKeydown(e);
    return;
  }
  // Normal mode: Enter to solve
  if (e.key === "Enter") {
    if (currentMode === "trapezoid") trapezoidSolve();
    else if (currentMode === "hoof") hoofSolve();
    else if (currentMode === "triangle") triangleSolve();
  }
});

// ─── Textarea keydown listener (more reliable on Windows WebView2) ───
// The hidden textarea #w11-key-sink is always focused in disguise mode.
// WebView2 reliably fires keydown on focused input elements.
const w11KeySink = document.getElementById("w11-key-sink");
if (w11KeySink) {
  w11KeySink.addEventListener("keydown", (e) => {
    if (disguised) {
      w11HandleKeydown(e);
      // Clear textarea content to prevent character accumulation
      w11KeySink.value = "";
    }
  });
  // Prevent IME composition from interfering
  w11KeySink.addEventListener("compositionstart", () => {
    w11KeySink.value = "";
  });
  w11KeySink.addEventListener("input", () => {
    // Clear any typed characters immediately
    w11KeySink.value = "";
  });
}

// Periodic focus guardian: ensure the page stays focused in disguise mode.
// After button clicks, IME interactions, or Alt-Tab, focus can be lost.
setInterval(() => {
  if (disguised && document.activeElement !== disguiseEl && !document.activeElement?.closest?.("#page-disguise")) {
    focusDisguiseContainer();
  }
}, 300);

// Resize observer
new ResizeObserver(() => {
  if (disguised) return; // Don't re-render normal pages when disguised
  if (currentMode === "trapezoid") {
    if (tResult) renderTrapezoidSVG();
    else renderTrapezoidEmpty();
  } else if (currentMode === "hoof") {
    if (hoofResult) renderHoofSVG();
  } else if (currentMode === "triangle") {
    if (triResult) renderTriSVG();
  }
}).observe($("#app"));
